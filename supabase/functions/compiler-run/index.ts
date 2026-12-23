import {
  authenticate,
  corsHeaders,
  jsonResponse,
  judgeHeaders,
  encode,
  validateExecution,
  consumeQuota,
} from "../_shared/coding.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const auth = await authenticate(request);
    if ("error" in auth) return jsonResponse({ error: auth.error }, auth.status);
    if (!await consumeQuota(auth.admin, `run:${auth.user.id}`, 30, 60)) {
      return jsonResponse({ error: "Execution rate limit exceeded" }, 429);
    }

    const body = await request.json();
    const languageId = Number(body.language_id);
    if (!Number.isInteger(languageId) || languageId < 1 || languageId > 1_000_000) {
      return jsonResponse({ error: "Invalid language ID" }, 400);
    }
    const { source, stdin } = validateExecution(body.source_code, body.stdin);

    const response = await fetch(`${auth.config.judgeUrl}/submissions?base64_encoded=true&wait=false`, {
      method: "POST",
      headers: judgeHeaders(auth.config),
      body: JSON.stringify({
        source_code: encode(source),
        language_id: languageId,
        stdin: encode(stdin),
        cpu_time_limit: 2,
        wall_time_limit: 5,
        memory_limit: 262144,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Judge0 returned ${response.status}`);
    const result = await response.json();
    if (!result.token) throw new Error("Judge0 did not return a submission token");

    await auth.admin.from("coding_execution_tokens").upsert({
      token: result.token,
      user_id: auth.user.id,
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });

    return jsonResponse({ token: result.token });
  } catch (error) {
    console.error("compiler-run failed:", error);
    return jsonResponse({
      error: error instanceof Error ? error.message : "Execution failed",
    }, 502);
  }
});
