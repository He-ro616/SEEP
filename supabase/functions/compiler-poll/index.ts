import {
  authenticate,
  corsHeaders,
  jsonResponse,
  judgeHeaders,
  decode,
  statusFromJudge,
  consumeQuota,
} from "../_shared/coding.ts";

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);

  try {
    const auth = await authenticate(request);
    if ("error" in auth) return jsonResponse({ error: auth.error }, auth.status);
    if (!await consumeQuota(auth.admin, `poll:${auth.user.id}`, 120, 60)) {
      return jsonResponse({ error: "Polling rate limit exceeded" }, 429);
    }

    const body = await request.json();
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (!token || token.length > 128) {
      return jsonResponse({ error: "Invalid execution token" }, 400);
    }

    const ownership = await auth.admin
      .from("coding_execution_tokens")
      .select("user_id, expires_at")
      .eq("token", token)
      .maybeSingle();
    if (ownership.error) throw ownership.error;
    if (!ownership.data ||
        ownership.data.user_id !== auth.user.id ||
        new Date(ownership.data.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: "Execution token not found" }, 404);
    }

    const response = await fetch(
      `${auth.config.judgeUrl}/submissions/${encodeURIComponent(token)}?base64_encoded=true`,
      { headers: judgeHeaders(auth.config), signal: AbortSignal.timeout(10_000) },
    );
    if (!response.ok) throw new Error(`Judge0 returned ${response.status}`);
    const result = await response.json();
    const statusId = Number(result.status?.id ?? 1);
    const normalized = statusFromJudge(statusId, result.status?.description);
    const isFinished = ![1, 2].includes(statusId);

    return jsonResponse({
      status: normalized.status,
      finished: isFinished,
      stdout: decode(result.stdout),
      stderr: decode(result.stderr),
      compile_output: decode(result.compile_output),
      message: decode(result.message),
      time: result.time ? Number(result.time) : null,
      memory: result.memory ? Number(result.memory) : null,
    });
  } catch (error) {
    console.error("compiler-poll failed:", error);
    return jsonResponse({
      error: error instanceof Error ? error.message : "Polling failed",
    }, 502);
  }
});
