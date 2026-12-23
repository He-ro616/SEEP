import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import Editor from "@monaco-editor/react";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/lib/supabase";
import { getLanguages, submitCode, JudgeLanguage } from "@/lib/judge0";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Play, Search, RotateCcw } from "lucide-react";
import { toast } from "sonner";

interface Question {
  id: string;
  title: string;
  slug: string | null;
  description: string;
  difficulty: "Easy" | "Medium" | "Hard";
  constraints: string | null;
  examples: Array<{ input: string; output: string; explanation?: string }>;
  starter_code: Record<string, string>;
  marks: number;
  time_limit_ms: number;
  memory_limit_mb: number;
}

export default function Practice() {
  const { questionId } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading: authLoading, user } = useAuth();
  const [questions, setQuestions] = useState<Question[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const [languages, setLanguages] = useState<JudgeLanguage[]>([]);
  const [languageId, setLanguageId] = useState("");
  const [code, setCode] = useState("");
  const [search, setSearch] = useState("");
  const [difficulty, setDifficulty] = useState("All");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submission, setSubmission] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);

  useEffect(() => {
    if (!isAuthenticated) return;
    Promise.all([
      supabase.from("coding_questions").select("*").eq("status", "active").order("created_at"),
      getLanguages(),
    ]).then(([questionsResult, languageItems]) => {
      if (questionsResult.error) throw questionsResult.error;
      setQuestions(questionsResult.data || []);
      setLanguages(languageItems);
      if (!languageId && languageItems[0]) setLanguageId(String(languageItems[0].id));
    }).catch((error) => toast.error(error.message || "Could not load practice data"))
      .finally(() => setLoading(false));
  }, [isAuthenticated]);

  useEffect(() => {
    if (!questionId || !isAuthenticated) return;
    const loadQuestion = async () => {
      try {
        const { data, error } = await supabase
          .from("coding_questions")
          .select("*")
          .eq("id", questionId)
          .eq("status", "active")
          .single();
        if (error) throw error;
        setQuestion(data);
        const saved = localStorage.getItem(`seep.practice.code.${questionId}.${languageId}`);
        setCode(saved || data.starter_code?.[languages.find((item) => String(item.id) === languageId)?.monacoId || ""] || "");
        const historyResult = await supabase
          .from("coding_submissions")
          .select("id,status,score,max_score,test_cases_passed,test_cases_total,submitted_at")
          .eq("question_id", questionId)
          .eq("user_id", user?.id)
          .order("submitted_at", { ascending: false })
          .limit(20);
        setHistory(historyResult.data || []);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Question not found");
      }
    };
    void loadQuestion();
  }, [questionId, isAuthenticated, languageId]);

  useEffect(() => {
    if (!questionId || !languageId) return;
    const timer = window.setTimeout(() => {
      localStorage.setItem(`seep.practice.code.${questionId}.${languageId}`, code);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [code, questionId, languageId]);

  const filteredQuestions = useMemo(() => questions.filter((item) =>
    (difficulty === "All" || item.difficulty === difficulty) &&
    item.title.toLowerCase().includes(search.toLowerCase())
  ), [questions, search, difficulty]);

  const selectedLanguage = languages.find((item) => String(item.id) === languageId);

  const handleSubmit = async () => {
    if (!question || !selectedLanguage || submitting) return;
    setSubmitting(true);
    setSubmission(null);
    try {
      const result = await submitCode(question.id, selectedLanguage.id, code);
      setSubmission(result);
      setHistory((items) => [{
        id: result.submission_id,
        status: result.status,
        score: result.score,
        max_score: result.max_score,
        test_cases_passed: result.test_cases_passed,
        test_cases_total: result.test_cases_total,
        submitted_at: new Date().toISOString(),
      }, ...items]);
      toast.success(result.status);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Submission failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  if (!isAuthenticated) return <Navigate to="/login" />;

  if (!questionId) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <main className="container py-8">
          <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-3xl font-bold">Coding Practice</h1>
              <p className="mt-1 text-muted-foreground">Solve curated problems and track accepted solutions.</p>
            </div>
            <div className="flex gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search problems" className="pl-9 w-full sm:w-64" />
              </div>
              <Select value={difficulty} onValueChange={setDifficulty}>
                <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["All", "Easy", "Medium", "Hard"].map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          {loading ? (
            <div className="flex h-64 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>
          ) : (
            <div className="grid gap-3">
              {filteredQuestions.map((item) => (
                <button key={item.id} onClick={() => navigate(`/practice/${item.id}`)}
                  className="flex items-center justify-between rounded-lg border p-4 text-left transition-colors hover:bg-muted/40">
                  <div>
                    <h2 className="font-semibold">{item.title}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{item.marks} marks • {item.time_limit_ms} ms</p>
                  </div>
                  <Badge variant={item.difficulty === "Easy" ? "secondary" : "outline"}>{item.difficulty}</Badge>
                </button>
              ))}
              {!filteredQuestions.length && <p className="py-16 text-center text-muted-foreground">No coding problems match your filters.</p>}
            </div>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container py-6">
        {!question ? (
          <div className="flex h-64 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>
        ) : (
          <div className="grid gap-4 xl:grid-cols-[minmax(320px,.75fr)_minmax(500px,1.25fr)]">
            <div className="space-y-4">
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-3">
                    <CardTitle>{question.title}</CardTitle>
                    <Badge>{question.difficulty}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5">
                  <p className="whitespace-pre-wrap text-sm leading-6">{question.description}</p>
                  {question.constraints && (
                    <div><h3 className="mb-2 font-semibold">Constraints</h3><p className="whitespace-pre-wrap text-sm text-muted-foreground">{question.constraints}</p></div>
                  )}
                  {question.examples?.length > 0 && (
                    <div><h3 className="mb-2 font-semibold">Examples</h3>
                      {question.examples.map((example, index) => (
                        <div key={index} className="mb-3 rounded-md border p-3 text-sm">
                          <p><strong>Input:</strong> <code>{example.input}</code></p>
                          <p><strong>Output:</strong> <code>{example.output}</code></p>
                          {example.explanation && <p className="mt-1 text-muted-foreground">{example.explanation}</p>}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle className="text-sm">Submission history</CardTitle></CardHeader>
                <CardContent className="space-y-2">
                  {history.map((item) => (
                    <div key={item.id} className="flex items-center justify-between rounded-md border p-3 text-sm">
                      <Badge variant="outline">{item.status}</Badge>
                      <span>{item.test_cases_passed}/{item.test_cases_total} • {item.score}/{item.max_score}</span>
                    </div>
                  ))}
                  {!history.length && <p className="text-sm text-muted-foreground">No submissions yet.</p>}
                </CardContent>
              </Card>
            </div>
            <Card className="overflow-hidden">
              <CardHeader className="flex-row items-center justify-between border-b py-3">
                <Select value={languageId} onValueChange={setLanguageId}>
                  <SelectTrigger className="w-48"><SelectValue placeholder="Language" /></SelectTrigger>
                  <SelectContent>{languages.map((language) => <SelectItem key={language.id} value={String(language.id)}>{language.name}</SelectItem>)}</SelectContent>
                </Select>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setCode("")} className="gap-2"><RotateCcw className="h-4 w-4" /> Reset</Button>
                  <Button size="sm" onClick={handleSubmit} disabled={submitting} className="gap-2 gradient-accent border-0">
                    {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Submit
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="h-[560px]">
                  <Editor
                    height="100%"
                    language={selectedLanguage?.monacoId || "plaintext"}
                    value={code}
                    onChange={(value) => setCode(value || "")}
                    theme="vs-dark"
                    options={{ fontSize: 14, minimap: { enabled: false }, automaticLayout: true, wordWrap: "on" }}
                  />
                </div>
              </CardContent>
              {submission && (
                <div className="border-t p-4">
                  <div className="mb-2 flex items-center justify-between">
                    <Badge>{submission.status}</Badge>
                    <span className="text-sm">{submission.test_cases_passed}/{submission.test_cases_total} passed • {submission.score}/{submission.max_score}</span>
                  </div>
                  {submission.feedback.results.filter((result: any) => !result.is_hidden).map((result: any, index: number) => (
                    <div key={index} className="mt-2 rounded-md bg-muted p-3 text-xs">
                      <strong>Case {index + 1}: {result.status}</strong>
                      {result.compile_output && <pre className="mt-1 whitespace-pre-wrap">{result.compile_output}</pre>}
                      {result.stderr && <pre className="mt-1 whitespace-pre-wrap">{result.stderr}</pre>}
                      {result.stdout && <pre className="mt-1 whitespace-pre-wrap">{result.stdout}</pre>}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}
      </main>
    </div>
  );
}
