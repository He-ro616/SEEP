import {
  authenticate,
  corsHeaders,
  jsonResponse,
  judgeHeaders,
  consumeQuota,
} from "../_shared/coding.ts";

const languageMap: Record<string, string> = {
  "c": "c",
  "c++": "cpp",
  "python": "python",
  "java": "java",
  "javascript": "javascript",
  "typescript": "typescript",
  "c#": "csharp",
  "go": "go",
  "rust": "rust",
  "php": "php",
  "ruby": "ruby",
  "kotlin": "kotlin",
  "swift": "swift",
  "r": "r",
  "sql": "sql",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const auth = await authenticate(request);
    if ("error" in auth) return jsonResponse({ error: auth.error }, auth.status);
    if (!await consumeQuota(auth.admin, `languages:${auth.user.id}`, 60, 60)) {
      return jsonResponse({ error: "Rate limit exceeded" }, 429);
    }

    const response = await fetch(`${auth.config.judgeUrl}/languages`, {
      headers: judgeHeaders(auth.config),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Judge0 returned ${response.status}`);

    const raw = await response.json();
    const languages = (raw as Array<{ id: number; name: string }>)
      .map((language) => {
        const normalized = language.name.toLowerCase();
        const key = Object.keys(languageMap).sort((a, b) => b.length - a.length).find((name) =>
          normalized.startsWith(name)
        );
        if (!key) return null;
        return {
          id: language.id,
          name: language.name,
          monacoId: languageMap[key],
        };
      })
      .filter((language): language is { id: number; name: string; monacoId: string } =>
        language !== null
      );

    return jsonResponse({ languages });
  } catch (error) {
    console.error("compiler-languages failed:", error);
    return jsonResponse({
      error: error instanceof Error ? error.message : "Could not load languages",
    }, 502);
  }
});
