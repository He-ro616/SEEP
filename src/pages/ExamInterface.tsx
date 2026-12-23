import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate, Navigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useSupabaseRateLimit } from "@/hooks/useSupabaseRateLimit";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { supabase } from "@/lib/supabase";
import { Exam, ExamQuestion } from "@/types/exam";
import { Clock, ChevronLeft, ChevronRight, Flag, Loader2, AlertTriangle, Maximize, ShieldAlert, CheckCircle2, Timer } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import Editor from "@monaco-editor/react";
import { getLanguages, submitCode, JudgeLanguage } from "@/lib/judge0";

export default function ExamInterface() {
  const { examId } = useParams();
  const navigate = useNavigate();
  const { user, isAuthenticated } = useAuth();
  const { execute: rateLimitedQuery } = useSupabaseRateLimit();

  const [exam, setExam] = useState<Exam | null>(null);
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [codingQuestions, setCodingQuestions] = useState<any[]>([]);
  const [codingCurrent, setCodingCurrent] = useState(0);
  const [codingAnswers, setCodingAnswers] = useState<Record<string, string>>({});
  const [codingStatuses, setCodingStatuses] = useState<Record<string, any>>({});
  const [codingSubmitting, setCodingSubmitting] = useState(false);
  const [codingLanguages, setCodingLanguages] = useState<JudgeLanguage[]>([]);
  const [codingLanguageId, setCodingLanguageId] = useState("");

  // Security: Out of fullscreen timer
  const [fsViolationTime, setFsViolationTime] = useState<number>(10);
  const violationTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (isAuthenticated && examId) {
      fetchExamData();
    }

    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };

    handleFsChange();
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
      if (violationTimerRef.current) clearInterval(violationTimerRef.current);
    };
  }, [isAuthenticated, examId]);

  // Handle Fullscreen Violation Logic
  useEffect(() => {
    if (!hasStarted || submitted) return;

    if (!isFullscreen) {
      // Start 10s countdown
      setFsViolationTime(10);
      violationTimerRef.current = setInterval(() => {
        setFsViolationTime(prev => {
          if (prev <= 1) {
            if (violationTimerRef.current) clearInterval(violationTimerRef.current);
            handleSecurityAutoSubmit();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      // Clear countdown if they return
      if (violationTimerRef.current) {
        clearInterval(violationTimerRef.current);
        violationTimerRef.current = null;
      }
    }

    return () => {
      if (violationTimerRef.current) clearInterval(violationTimerRef.current);
    };
  }, [isFullscreen, hasStarted, submitted]);

  const fetchExamData = async () => {
    setIsLoading(true);
    try {
      // Fetch exam + questions concurrently to reduce round trips.
      const [examResult, questionResult] = await Promise.all([
        rateLimitedQuery(() =>
          supabase
            .from('exams')
            .select('*')
            .eq('id', examId)
            .single()
        ),
        rateLimitedQuery(() =>
          supabase
            .from('questions')
            .select('*')
            .eq('exam_id', examId)
        )
      ]);

      const { data: examData, error: examError } = examResult;
      const { data: qData, error: qError } = questionResult;

      if (examError) throw examError;
      if (qError) throw qError;

      setExam({
        id: examData.id,
        title: examData.title,
        description: examData.description,
        category: examData.category,
        duration: examData.duration,
        totalQuestions: examData.total_questions,
        totalPoints: examData.total_points,
        difficulty: examData.difficulty,
        status: examData.status,
        createdAt: examData.created_at
      });

      setQuestions((qData || []).map((q: any) => ({
        id: q.id,
        type: q.type,
        question: q.question,
        options: q.options,
        points: q.points,
        codeTemplate: q.code_template
      })));

      const [codingResult, languageResult] = await Promise.all([
        supabase
          .from("coding_exam_questions")
          .select("question_id,marks,time_limit_ms,memory_limit_mb,coding_questions(*)")
          .eq("exam_id", examId)
          .order("order_index"),
        getLanguages(),
      ]);
      if (!codingResult.error) setCodingQuestions(codingResult.data || []);
      setCodingLanguages(languageResult);
      if (languageResult[0]) setCodingLanguageId((current) => current || String(languageResult[0].id));

    } catch (error: any) {
      toast.error("Failed to load exam: " + error.message);
      navigate("/dashboard");
    } finally {
      setIsLoading(false);
    }
  };

  const startExam = async () => {
    let fullscreenEntered = false;
    try {
      if (!document.fullscreenElement) {
        if (!document.documentElement.requestFullscreen) {
          throw new Error("Fullscreen is not supported by this browser. Try a current desktop browser.");
        }
        await document.documentElement.requestFullscreen();
      }
      fullscreenEntered = Boolean(document.fullscreenElement);
      setIsFullscreen(fullscreenEntered);
      if (!fullscreenEntered) {
        throw new Error("The browser did not enter fullscreen. Allow fullscreen and try again.");
      }

      const { data, error } = await supabase.rpc("start_exam", { p_exam_id: examId });
      if (error) throw error;
      const remaining = Math.max(0, Math.floor((new Date(data.deadline_at).getTime() - Date.now()) / 1000));

      if (remaining <= 0) {
        toast.error("Time has already expired.");
        navigate("/dashboard");
        return;
      }

      setTimeLeft(remaining);
      setHasStarted(true);
      setIsFullscreen(true);
    } catch (err: unknown) {
      if (document.fullscreenElement) {
        await document.exitFullscreen().catch(() => undefined);
      }
      setIsFullscreen(false);
      const message = getErrorMessage(err);
      toast.error(fullscreenEntered
        ? `Fullscreen is active, but the exam could not start: ${message}`
        : message);
    }
  };

  const resumeFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        if (!document.documentElement.requestFullscreen) {
          throw new Error("Fullscreen is not supported by this browser.");
        }
        await document.documentElement.requestFullscreen();
      }
      setIsFullscreen(Boolean(document.fullscreenElement));
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      toast.error(message);
    }
  };

  const getErrorMessage = (error: unknown) => {
    if (error instanceof Error) return error.message;
    if (typeof error === "object" && error !== null && "message" in error) {
      const details = "details" in error && error.details ? ` ${String(error.details)}` : "";
      const hint = "hint" in error && error.hint ? ` ${String(error.hint)}` : "";
      return `${String(error.message)}${details}${hint}`;
    }
    return "Could not start the exam. Please try again.";
  };

  const submitCodingSolution = async () => {
    const current = codingQuestions[codingCurrent];
    if (!current || !codingLanguageId || codingSubmitting) return;
    setCodingSubmitting(true);
    try {
      const result = await submitCode(
        current.question_id,
        Number(codingLanguageId),
        codingAnswers[current.question_id] || current.coding_questions?.starter_code?.[codingLanguages.find((item) => item.id === Number(codingLanguageId))?.monacoId || ""] || "",
        examId,
      );
      setCodingStatuses((currentStatuses) => ({
        ...currentStatuses,
        [current.question_id]: result,
      }));
      toast.success(result.status);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Submission failed");
    } finally {
      setCodingSubmitting(false);
    }
  };

  const handleSecurityAutoSubmit = () => {
    toast.error("Security Violation: You remained out of fullscreen for too long. Submitting exam...");
    handleSubmit(true);
  };

  const handleSubmit = useCallback(async (isAutoSubmit = false) => {
    if (submitted || !exam || !user) return;
    setSubmitted(true);

    if (violationTimerRef.current) clearInterval(violationTimerRef.current);
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }

    if (isAutoSubmit && timeLeft && timeLeft > 0) {
      toast.info("Submitting your exam automatically...");
    }

    try {
      const { data, error } = await rateLimitedQuery(() =>
        supabase.rpc('submit_exam', {
          p_exam_id: exam.id,
          p_answers: answers,
          p_time_taken: Math.max(0, (exam.duration * 60) - (timeLeft || 0))
        }),
        2
      );

      if (error) throw error;

      navigate(`/results/${data.result_id}`, {
        state: {
          score: data.score,
          total: data.total_points,
          answers,
          questions,
          examTitle: exam.title,
          percentage: data.percentage,
          status: data.status,
          detailed_answers: data.detailed_answers
        },
      });
    } catch (error: any) {
      toast.error("Submission failed: " + error.message);
      setSubmitted(false);
    }
  }, [answers, questions, submitted, navigate, exam, user, timeLeft, rateLimitedQuery]);

  useEffect(() => {
    if (!hasStarted || timeLeft === null || submitted) return;

    if (timeLeft <= 0) {
      handleSubmit(true);
      return;
    }

    const timer = setInterval(() => setTimeLeft(prev => (prev && prev > 0 ? prev - 1 : 0)), 1000);
    return () => clearInterval(timer);
  }, [timeLeft, submitted, hasStarted, handleSubmit]);

  const handleFinishClick = () => {
    setShowConfirmDialog(true);
  };

  if (!isAuthenticated) return <Navigate to="/login" />;
  if (isLoading) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-10 w-10 animate-spin text-accent" /></div>;
  if (!exam) return <Navigate to="/dashboard" />;

  // Disclaimer Screen
  if (!hasStarted) {
    return (
      <div className="min-h-screen bg-muted/30 flex items-center justify-center p-4">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="max-w-2xl w-full">
          <Card className="shadow-elevated border-border/50">
            <CardHeader className="bg-accent/5 border-b border-border/50 p-6">
              <div className="flex items-center gap-3 mb-2">
                <ShieldAlert className="h-6 w-6 text-accent" />
                <CardTitle className="text-2xl">Exam Instructions</CardTitle>
              </div>
              <p className="text-muted-foreground">Please read carefully before starting the examination.</p>
            </CardHeader>
            <CardContent className="p-8 space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50 border border-border/30">
                  <Clock className="h-5 w-5 text-accent" />
                  <div><p className="text-xs text-muted-foreground uppercase font-semibold">Duration</p><p className="font-bold">{exam.duration} Minutes</p></div>
                </div>
                <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/50 border border-border/30">
                  <CheckCircle2 className="h-5 w-5 text-success" />
                  <div><p className="text-xs text-muted-foreground uppercase font-semibold">Total Questions</p><p className="font-bold">{exam.totalQuestions} Questions</p></div>
                </div>
              </div>

              <div className="space-y-4">
                <h4 className="font-bold flex items-center gap-2 text-foreground"><AlertTriangle className="h-4 w-4 text-warning" /> Security Protocols:</h4>
                <ul className="space-y-3 text-sm text-muted-foreground list-disc pl-5">
                  <li><strong>Fullscreen Lockdown:</strong> The exam requires continuous full-screen.</li>
                  <li><strong>10-Second Warning:</strong> If you exit full-screen, you have <strong>10 seconds</strong> to return before automatic submission.</li>
                  <li><strong>No Switching:</strong> Tab switching or minimizing will trigger the security blocker.</li>
                  <li><strong>Proctoring:</strong> All session interruptions are logged for administrative review.</li>
                </ul>
              </div>

              <div className="pt-4 flex flex-col gap-3">
                <Button size="lg" className="w-full gradient-accent text-accent-foreground font-bold h-12 text-lg shadow-lg" onClick={startExam}>
                  <Maximize className="mr-2 h-5 w-5" /> Agree & Start Exam
                </Button>
                <Button variant="ghost" className="w-full" onClick={() => navigate("/dashboard")}>Cancel and Go Back</Button>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    );
  }

  // Fullscreen Warning Overlay
  const showFsBlocker = !isFullscreen && hasStarted && !submitted;

  return (
    <div className="min-h-screen bg-background select-none">
      <AnimatePresence>
        {showFsBlocker && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] bg-background/95 backdrop-blur-md flex items-center justify-center p-4">
            <div className="max-w-md space-y-6 text-center">
              <div className="mx-auto h-24 w-24 rounded-full bg-destructive/10 flex items-center justify-center relative">
                <ShieldAlert className="h-12 w-12 text-destructive animate-pulse" />
                <div className="absolute -top-1 -right-1 bg-destructive text-destructive-foreground h-10 w-10 rounded-full flex items-center justify-center font-bold text-xl border-4 border-background">
                  {fsViolationTime}
                </div>
              </div>
              <h2 className="text-3xl font-bold text-foreground">Security Alert!</h2>
              <p className="text-muted-foreground text-lg">
                You have exited full-screen mode. Return within <strong>{fsViolationTime} seconds</strong> or your exam will be automatically submitted.
              </p>
              <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
                <motion.div initial={{ width: "100%" }} animate={{ width: `${(fsViolationTime / 10) * 100}%` }} transition={{ duration: 1, ease: "linear" }} className="bg-destructive h-full" />
              </div>
              <Button size="lg" className="w-full gradient-accent h-14 text-xl shadow-xl" onClick={resumeFullscreen}>
                <Maximize className="mr-2 h-6 w-6" /> Resume Exam Now
              </Button>
              <p className="text-xs text-muted-foreground italic flex items-center justify-center gap-1">
                <Timer className="h-3 w-3" /> Automatic submission in progress...
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Confirmation Dialog */}
      <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-accent" />
              Submit Exam?
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-3 pt-2">
              <div>Are you sure you want to finish and submit your exam?</div>
              <div className="bg-muted/50 p-3 rounded-lg text-sm space-y-1">
                <p><strong>Questions Answered:</strong> {Object.keys(answers).length} / {questions.length}</p>
                <p><strong>Time Remaining:</strong> {timeLeft !== null && Math.floor(timeLeft / 60)}:{(timeLeft || 0) % 60 < 10 ? "0" : ""}{(timeLeft || 0) % 60}</p>
              </div>
              <p className="text-xs text-muted-foreground">This action cannot be undone. You will be redirected to results after submission.</p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex gap-3 justify-end pt-4">
            <AlertDialogCancel>Continue Exam</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowConfirmDialog(false);
                handleSubmit(false);
              }}
              className="bg-accent hover:bg-accent/90"
            >
              Submit Exam
            </AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>

      <header className="sticky top-0 z-50 border-b border-border/50 bg-card/90 backdrop-blur-md">
        <div className="container flex h-14 items-center justify-between">
          <div className="flex items-center gap-3">
            <h1 className="text-sm font-semibold sm:text-base line-clamp-1">{exam.title}</h1>
            <Badge variant="outline" className="hidden sm:inline-flex">{exam.category}</Badge>
          </div>
          <div className="flex items-center gap-4">
            <div className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-mono font-semibold ${
              (timeLeft || 0) < 60 ? "bg-destructive/10 text-destructive animate-pulse" : "bg-muted text-foreground"
            }`}>
              <Clock className="h-4 w-4" />
              {timeLeft !== null && Math.floor(timeLeft / 60)}:{(timeLeft || 0) % 60 < 10 ? "0" : ""}{(timeLeft || 0) % 60}
            </div>
            <Button size="sm" variant="destructive" onClick={() => setShowConfirmDialog(true)} className="gap-1">
              <Flag className="h-3 w-3" /> Submit
            </Button>
          </div>
        </div>
      </header>

      <main className={codingQuestions.length ? "container py-8" : "container max-w-3xl py-8"}>
        {codingQuestions.length ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(320px,.75fr)_minmax(500px,1.25fr)]">
            <Card className="h-fit">
              <CardHeader>
                <CardTitle className="text-lg">Coding questions</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {codingQuestions.map((item, index) => (
                  <button
                    key={item.question_id}
                    onClick={() => setCodingCurrent(index)}
                    className={`w-full rounded-md border p-3 text-left ${codingCurrent === index ? "border-accent bg-accent/5" : ""}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{item.coding_questions?.title || `Problem ${index + 1}`}</span>
                      <Badge variant="outline">{item.coding_questions?.difficulty}</Badge>
                    </div>
                    {codingStatuses[item.question_id] && (
                      <p className="mt-1 text-xs text-muted-foreground">{codingStatuses[item.question_id].status}</p>
                    )}
                  </button>
                ))}
              </CardContent>
            </Card>
            {codingQuestions[codingCurrent] && (
              <Card className="overflow-hidden">
                <CardHeader className="border-b">
                  <CardTitle>{codingQuestions[codingCurrent].coding_questions?.title}</CardTitle>
                  <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                    {codingQuestions[codingCurrent].coding_questions?.description}
                  </p>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="flex items-center justify-between border-b px-3 py-2">
                    <select
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                      value={codingLanguageId}
                      onChange={(event) => setCodingLanguageId(event.target.value)}
                    >
                      {codingLanguages.map((language) => (
                        <option key={language.id} value={language.id}>{language.name}</option>
                      ))}
                    </select>
                    <Button size="sm" onClick={submitCodingSolution} disabled={codingSubmitting}>
                      {codingSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      Submit solution
                    </Button>
                  </div>
                  <div className="h-[480px]">
                    <Editor
                      height="100%"
                      language={codingLanguages.find((language) => String(language.id) === codingLanguageId)?.monacoId || "plaintext"}
                      value={codingAnswers[codingQuestions[codingCurrent].question_id] || ""}
                      onChange={(value) => setCodingAnswers((answers) => ({
                        ...answers,
                        [codingQuestions[codingCurrent].question_id]: value || "",
                      }))}
                      theme="vs-dark"
                      options={{ fontSize: 14, minimap: { enabled: false }, automaticLayout: true, wordWrap: "on" }}
                    />
                  </div>
                  {codingStatuses[codingQuestions[codingCurrent].question_id] && (
                    <div className="border-t p-4">
                      <div className="flex justify-between text-sm">
                        <Badge>{codingStatuses[codingQuestions[codingCurrent].question_id].status}</Badge>
                        <span>
                          {codingStatuses[codingQuestions[codingCurrent].question_id].test_cases_passed}/
                          {codingStatuses[codingQuestions[codingCurrent].question_id].test_cases_total} passed
                        </span>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        ) : (
        <>
        <div className="mb-6">
          <div className="mb-2 flex justify-between text-sm text-muted-foreground">
            <span>Question {currentQ + 1} of {questions.length}</span>
            <span>{Object.keys(answers).length} answered</span>
          </div>
          <Progress value={questions.length ? ((currentQ + 1) / questions.length) * 100 : 0} className="h-2" />
        </div>

        <AnimatePresence mode="wait">
          <motion.div key={currentQ} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.2 }}>
            <Card className="shadow-card border-border/50 mb-6">
              <CardContent className="p-6">
                <h2 className="text-xl font-bold mb-6 whitespace-pre-wrap">{questions[currentQ]?.question}</h2>
                <div className="grid gap-3">
                  {questions[currentQ]?.options?.map((option, idx) => (
                    <button key={idx} onClick={() => setAnswers(prev => ({ ...prev, [questions[currentQ].id]: idx }))}
                      className={`flex items-center gap-3 rounded-xl border-2 p-4 text-left transition-all ${
                        answers[questions[currentQ].id] === idx ? "border-accent bg-accent/5 ring-1 ring-accent" : "border-border/50 hover:border-accent/30 hover:bg-muted/50"
                      }`}>
                      <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                        answers[questions[currentQ].id] === idx ? "border-accent bg-accent text-accent-foreground" : "border-border text-muted-foreground"
                      }`}>{String.fromCharCode(65 + idx)}</div>
                      <span className="font-medium">{option}</span>
                    </button>
                  ))}
                </div>
              </CardContent>
            </Card>
          </motion.div>
        </AnimatePresence>

        <div className="flex items-center justify-between">
          <Button variant="outline" onClick={() => setCurrentQ(c => Math.max(0, c - 1))} disabled={currentQ === 0} className="gap-2"><ChevronLeft className="h-4 w-4" /> Previous</Button>
          <div className="hidden gap-1.5 sm:flex">
            {questions.map((_, i) => (
              <button key={i} onClick={() => setCurrentQ(i)} className={`h-2.5 w-2.5 rounded-full transition-all ${currentQ === i ? "bg-accent scale-125" : answers[questions[i].id] !== undefined ? "bg-accent/70" : "bg-muted-foreground/30"}`} />
            ))}
          </div>
          <Button onClick={() => currentQ < questions.length - 1 ? setCurrentQ(c => c + 1) : handleFinishClick()} className="gap-2 gradient-accent border-0 text-accent-foreground font-semibold">
            {currentQ === questions.length - 1 ? "Finish" : "Next"} <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        </>
        )}
      </main>
    </div>
  );
}
