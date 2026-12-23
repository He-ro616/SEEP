import {
  authenticate,
  corsHeaders,
  jsonResponse,
  judgeHeaders,
  encode,
  decode,
  validateExecution,
  statusFromJudge,
  consumeQuota,
} from "../_shared/coding.ts";

async function runSubmission(
  judgeUrl: string,
  headers: Record<string, string>,
  sourceCode: string,
  languageId: number,
  stdin: string,
  cpuLimit: number,
  memoryLimitMb: number,
) {
  const create = await fetch(`${judgeUrl}/submissions?base64_encoded=true&wait=false`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      source_code: encode(sourceCode),
      language_id: languageId,
      stdin: encode(stdin),
      cpu_time_limit: Math.max(0.1, cpuLimit / 1000),
      wall_time_limit: Math.max(1, cpuLimit / 1000 * 2),
      memory_limit: memoryLimitMb * 1024,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!create.ok) throw new Error(`Judge0 returned ${create.status}`);
  const created = await create.json();
  if (!created.token) throw new Error("Judge0 did not return a submission token");

  for (let attempt = 0; attempt < 24; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const poll = await fetch(
      `${judgeUrl}/submissions/${encodeURIComponent(created.token)}?base64_encoded=true`,
      { headers, signal: AbortSignal.timeout(10_000) },
    );
    if (!poll.ok) throw new Error(`Judge0 polling returned ${poll.status}`);
    const result = await poll.json();
    const statusId = Number(result.status?.id ?? 1);
    if (![1, 2].includes(statusId)) {
      return {
        ...statusFromJudge(statusId, result.status?.description),
        stdout: decode(result.stdout),
        stderr: decode(result.stderr),
        compile_output: decode(result.compile_output),
        message: decode(result.message),
        time: result.time ? Number(result.time) : null,
        memory: result.memory ? Number(result.memory) : null,
      };
    }
  }
  return { status: "Time Limit Exceeded", passed: false, stdout: "", stderr: "", compile_output: "", message: "Polling timeout", time: null, memory: null };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const auth = await authenticate(request);
    if ("error" in auth) return jsonResponse({ error: auth.error }, auth.status);
    if (!await consumeQuota(auth.admin, `submit:${auth.user.id}`, 10, 60)) {
      return jsonResponse({ error: "Submission rate limit exceeded" }, 429);
    }

    const body = await request.json();
    const questionId = typeof body.question_id === "string" ? body.question_id : null;
    const examId = typeof body.exam_id === "string" ? body.exam_id : null;
    const languageId = Number(body.language_id);
    if (!questionId || !Number.isInteger(languageId) || languageId < 1) {
      return jsonResponse({ error: "question_id and language_id are required" }, 400);
    }
    const { source } = validateExecution(body.source_code, "");

    let examAttemptId: string | null = null;
    let timeLimitMs = 2000;
    let memoryLimitMb = 256;
    let maxScore = 100;

    const questionResult = await auth.admin
      .from("coding_questions")
      .select("id, organization_id, status, marks, time_limit_ms, memory_limit_mb")
      .eq("id", questionId)
      .maybeSingle();
    if (questionResult.error) throw questionResult.error;
    if (!questionResult.data) return jsonResponse({ error: "Question not found" }, 404);
    if (questionResult.data.status !== "active") {
      return jsonResponse({ error: "Question is not active" }, 403);
    }

    if (examId) {
      const examResult = await auth.admin
        .from("exams")
        .select("id, organization_id, status, exam_status")
        .eq("id", examId)
        .maybeSingle();
      if (!examResult.data || examResult.data.status !== "active" ||
          examResult.data.exam_status !== "live") {
        return jsonResponse({ error: "Exam is not active" }, 403);
      }

      const attemptResult = await auth.admin
        .from("exam_attempts")
        .select("id, status, deadline_at")
        .eq("exam_id", examId)
        .eq("user_id", auth.user.id)
        .in("status", ["in_progress", "submitted"])
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (attemptResult.error) throw attemptResult.error;
      if (!attemptResult.data || attemptResult.data.status !== "in_progress" ||
          (attemptResult.data.deadline_at && new Date(attemptResult.data.deadline_at).getTime() <= Date.now())) {
        return jsonResponse({ error: "No active eligible exam attempt" }, 403);
      }
      examAttemptId = attemptResult.data.id;

      const linkResult = await auth.admin
        .from("coding_exam_questions")
        .select("marks, time_limit_ms, memory_limit_mb")
        .eq("exam_id", examId)
        .eq("question_id", questionId)
        .maybeSingle();
      if (!linkResult.data) return jsonResponse({ error: "Question is not assigned to this exam" }, 403);
      maxScore = linkResult.data.marks ?? questionResult.data.marks;
      timeLimitMs = linkResult.data.time_limit_ms ?? questionResult.data.time_limit_ms;
      memoryLimitMb = linkResult.data.memory_limit_mb ?? questionResult.data.memory_limit_mb;
    } else {
      maxScore = questionResult.data.marks;
      timeLimitMs = questionResult.data.time_limit_ms;
      memoryLimitMb = questionResult.data.memory_limit_mb;
    }

    const testCasesResult = await auth.admin
      .from("coding_test_cases")
      .select("input, expected_output, is_hidden, weight")
      .eq("question_id", questionId)
      .order("order_index");
    if (testCasesResult.error) throw testCasesResult.error;
    if (!testCasesResult.data?.length) {
      return jsonResponse({ error: "Question has no test cases" }, 400);
    }

    const results: Array<Record<string, unknown>> = [];
    for (const testCase of testCasesResult.data) {
      const result = await runSubmission(
        auth.config.judgeUrl,
        judgeHeaders(auth.config),
        source,
        languageId,
        testCase.input,
        timeLimitMs,
        memoryLimitMb,
      );
      let passed = result.passed;
      if (passed) {
        const actual = String(result.stdout).replace(/\r\n/g, "\n").trim();
        const expected = String(testCase.expected_output).replace(/\r\n/g, "\n").trim();
        passed = actual === expected;
        if (!passed) result.status = "Wrong Answer";
      }
      results.push({
        passed,
        status: result.status,
        is_hidden: testCase.is_hidden,
        weight: testCase.weight,
        time: result.time,
        memory: result.memory,
        ...(testCase.is_hidden ? {} : {
          stdout: result.stdout,
          stderr: result.stderr,
          compile_output: result.compile_output,
        }),
      });
    }

    const totalWeight = testCasesResult.data.reduce((sum, testCase) => sum + testCase.weight, 0);
    const passedWeight = results.reduce((sum, result, index) =>
      sum + (result.passed ? testCasesResult.data[index].weight : 0), 0);
    let status = passedWeight === totalWeight ? "Accepted"
      : passedWeight > 0 ? "Partial Accepted"
      : results[0]?.status || "Wrong Answer";
    if (!["Accepted", "Wrong Answer", "Compilation Error", "Runtime Error",
      "Time Limit Exceeded", "Memory Limit Exceeded", "Partial Accepted"].includes(status)) {
      status = "Wrong Answer";
    }
    const score = totalWeight ? Math.round(maxScore * passedWeight / totalWeight) : 0;
    const totalPassed = results.filter((result) => result.passed).length;
    const maxRuntime = Math.max(...results.map((result) => Number(result.time ?? 0)), 0);
    const maxMemory = Math.max(...results.map((result) => Number(result.memory ?? 0)), 0);

    const { data: submission, error: submissionError } = await auth.admin
      .from("coding_submissions")
      .insert({
        user_id: auth.user.id,
        question_id: questionId,
        exam_id: examId,
        exam_attempt_id: examAttemptId,
        language_id: languageId,
        source_code: source,
        status,
        score,
        max_score: maxScore,
        test_cases_total: testCasesResult.data.length,
        test_cases_passed: totalPassed,
        runtime_ms: maxRuntime ? Math.round(maxRuntime * 1000) : null,
        memory_kb: maxMemory || null,
        feedback: { results },
        is_practice: !examId,
      })
      .select("id")
      .single();
    if (submissionError) throw submissionError;

    if (!examId) {
      await auth.admin.from("coding_practice_history").upsert({
        user_id: auth.user.id,
        question_id: questionId,
        language_id: languageId,
        source_code: source,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id,question_id,language_id" });
    }

    return jsonResponse({
      submission_id: submission.id,
      status,
      score,
      max_score: maxScore,
      test_cases_total: testCasesResult.data.length,
      test_cases_passed: totalPassed,
      runtime_ms: maxRuntime ? Math.round(maxRuntime * 1000) : null,
      memory_kb: maxMemory || null,
      feedback: { results },
    });
  } catch (error) {
    console.error("compiler-submit failed:", error);
    return jsonResponse({
      error: error instanceof Error ? error.message : "Submission failed",
    }, 502);
  }
});
