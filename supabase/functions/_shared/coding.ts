import { createClient } from "npm:@supabase/supabase-js@2";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

export function getConfig() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const judgeUrl = Deno.env.get("JUDGE0_URL")?.replace(/\/$/, "") ||
    "https://ce.judge0.com";
  const judgeApiKey = Deno.env.get("JUDGE0_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    throw new Error("Server configuration is incomplete");
  }
  return { supabaseUrl, anonKey, serviceRoleKey, judgeUrl, judgeApiKey };
}

export async function authenticate(request: Request) {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader) return { error: "Missing authorization", status: 401 };
  const config = getConfig();
  const caller = createClient(config.supabaseUrl, config.anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data, error } = await caller.auth.getUser();
  if (error || !data.user) return { error: "Unauthorized", status: 401 };
  const admin = createClient(config.supabaseUrl, config.serviceRoleKey);
  return { caller, admin, user: data.user, config };
}

export function judgeHeaders(config: ReturnType<typeof getConfig>) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.judgeApiKey) {
    headers["X-RapidAPI-Key"] = config.judgeApiKey;
  }
  return headers;
}

export function encode(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => binary += String.fromCharCode(byte));
  return btoa(binary);
}

export function decode(value: string | null) {
  if (!value) return "";
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return value;
  }
}

export async function consumeQuota(
  admin: ReturnType<typeof createClient>,
  key: string,
  limit: number,
  windowSeconds: number,
) {
  const { data, error } = await admin.rpc("consume_coding_quota", {
    p_key: key,
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });
  if (error) throw error;
  return data === true;
}

export function validateExecution(sourceCode: unknown, input: unknown) {
  const source = typeof sourceCode === "string" ? sourceCode : "";
  const stdin = typeof input === "string" ? input : "";
  if (!source.trim()) throw new Error("Source code is required");
  if (source.length > 200_000) throw new Error("Source code exceeds 200 KB");
  if (stdin.length > 20_000) throw new Error("Custom input exceeds 20 KB");
  return { source, stdin };
}

export function statusFromJudge(statusId: number, statusDescription?: string) {
  if (statusId === 3) return { status: "Accepted", passed: true };
  if (statusId === 4) return { status: "Wrong Answer", passed: false };
  if (statusId === 6) return { status: "Compilation Error", passed: false };
  if (statusId === 5) return { status: "Time Limit Exceeded", passed: false };
  if (statusId === 4 || statusId === 7 || statusId === 8 ||
      statusId === 9 || statusId === 10 || statusId === 11 || statusId === 12) {
    return { status: "Runtime Error", passed: false };
  }
  if (statusId === 13 || statusId === 14 || statusId === 15) {
    return { status: "Internal Error", passed: false };
  }
  if ((statusDescription || "").toLowerCase().includes("memory")) {
    return { status: "Memory Limit Exceeded", passed: false };
  }
  return { status: "Processing", passed: false };
}
