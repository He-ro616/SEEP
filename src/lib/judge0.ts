import { supabase } from "@/lib/supabase";

export interface JudgeLanguage {
  id: number;
  name: string;
  monacoId: string;
}

export interface ExecutionResult {
  status: string;
  finished: boolean;
  stdout: string;
  stderr: string;
  compile_output: string;
  message: string;
  time: number | null;
  memory: number | null;
}

export interface SubmissionResult {
  submission_id: string;
  status: string;
  score: number;
  max_score: number;
  test_cases_total: number;
  test_cases_passed: number;
  runtime_ms: number | null;
  memory_kb: number | null;
  feedback: {
    results: Array<{
      passed: boolean;
      status: string;
      is_hidden: boolean;
      weight: number;
      stdout?: string;
      stderr?: string;
      compile_output?: string;
    }>;
  };
}

export async function getLanguages(): Promise<JudgeLanguage[]> {
  const { data, error } = await supabase.functions.invoke("compiler-languages", {
    method: "GET",
  });
  if (error) throw error;
  return data?.languages || [];
}

export async function runCode(languageId: number, sourceCode: string, stdin: string) {
  const { data, error } = await supabase.functions.invoke("compiler-run", {
    body: { language_id: languageId, source_code: sourceCode, stdin },
  });
  if (error) throw error;
  return data as { token: string };
}

export async function pollExecution(token: string): Promise<ExecutionResult> {
  const { data, error } = await supabase.functions.invoke("compiler-poll", {
    body: { token },
  });
  if (error) throw error;
  return data as ExecutionResult;
}

export async function submitCode(
  questionId: string,
  languageId: number,
  sourceCode: string,
  examId?: string,
) {
  const { data, error } = await supabase.functions.invoke("compiler-submit", {
    body: {
      question_id: questionId,
      language_id: languageId,
      source_code: sourceCode,
      exam_id: examId || null,
    },
  });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data as SubmissionResult;
}
