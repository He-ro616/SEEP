import { useEffect, useMemo, useState } from "react";
import { useLocation, Navigate, Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Navbar } from "@/components/Navbar";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { supabase } from "@/lib/supabase";
import { CheckCircle2, XCircle, ArrowLeft, Trophy, Target, Loader2 } from "lucide-react";
import { motion } from "framer-motion";
import { toast } from "sonner";

type ReviewQuestion = {
  id: string;
  question: string;
  options?: string[];
  points: number;
  type?: string;
};

type ReviewAnswer = {
  question_id: string;
  answer: number | string | null;
  correct_answer?: number | null;
  is_correct: boolean;
  points: number;
};

type Review = {
  score: number;
  total: number;
  answers: Record<string, number>;
  questions: ReviewQuestion[];
  examTitle: string;
  detailed_answers: ReviewAnswer[];
};

export default function Results() {
  const { state } = useLocation();
  const { resultId } = useParams();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  const [savedReview, setSavedReview] = useState<Review | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(resultId));

  useEffect(() => {
    if (!resultId || !isAuthenticated) return;
    let active = true;
    const loadReview = async () => {
      setIsLoading(true);
      const { data, error } = await supabase.rpc("get_user_result_review", {
        p_result_id: resultId,
      });
      if (!active) return;
      if (error || !data) {
        toast.error(error?.message || "Could not load this exam review");
        navigate("/dashboard", { replace: true });
        return;
      }

      const detailedAnswers = (data.answers || []) as ReviewAnswer[];
      const answerMap = Object.fromEntries(
        detailedAnswers
          .filter((answer) => typeof answer.answer === "number")
          .map((answer) => [answer.question_id, answer.answer as number])
      );
      setSavedReview({
        score: data.score,
        total: data.total_points,
        answers: answerMap,
        questions: data.questions || [],
        examTitle: data.exam_title,
        detailed_answers: detailedAnswers,
      });
      setIsLoading(false);
    };
    void loadReview();
    return () => { active = false; };
  }, [resultId, isAuthenticated, navigate]);

  const review = useMemo<Review | null>(() => {
    if (resultId) return savedReview;
    if (!state) return null;
    return {
      score: state.score,
      total: state.total,
      answers: state.answers || {},
      questions: state.questions || [],
      examTitle: state.examTitle || "Exam",
      detailed_answers: state.detailed_answers || [],
    };
  }, [resultId, savedReview, state]);

  if (!isAuthenticated) return <Navigate to="/login" />;
  if (!resultId && !state) return <Navigate to="/dashboard" />;
  if (isLoading || !review) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-accent" />
      </div>
    );
  }

  const { score, total, answers, questions, examTitle, detailed_answers } = review;
  const percentage = total > 0 ? Math.round((score / total) * 100) : 0;
  const passed = percentage >= 40;

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container max-w-3xl py-8">
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.5 }}
        >
          <Card className="mb-8 overflow-hidden shadow-elevated border-border/50">
            <div className={`p-8 text-center ${passed ? "gradient-accent" : "bg-destructive text-destructive-foreground"}`}>
              <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-background/20">
                {passed
                  ? <Trophy className="h-10 w-10 text-accent-foreground" />
                  : <Target className="h-10 w-10 text-destructive-foreground" />}
              </div>
              <h1 className="text-3xl font-bold">{passed ? "Congratulations!" : "Keep Trying!"}</h1>
              <p className="mt-1 opacity-80">{examTitle}</p>
            </div>
            <CardContent className="p-6">
              <div className="grid grid-cols-3 gap-4 text-center">
                <div><p className="text-3xl font-bold">{score}</p><p className="text-sm text-muted-foreground">Score</p></div>
                <div><p className="text-3xl font-bold">{percentage}%</p><p className="text-sm text-muted-foreground">Percentage</p></div>
                <div><p className="text-3xl font-bold">{Object.keys(answers).length}/{questions.length}</p><p className="text-sm text-muted-foreground">Attempted</p></div>
              </div>
              <Progress value={percentage} className="mt-4 h-3" />
            </CardContent>
          </Card>

          <h2 className="mb-4 text-xl font-semibold">Your Answers</h2>
          {questions.length === 0 ? (
            <Card><CardContent className="py-8 text-center text-muted-foreground">Question review is unavailable for this exam.</CardContent></Card>
          ) : (
            <div className="space-y-4">
              {questions.map((question, index) => {
                const detail = detailed_answers.find((answer) => answer.question_id === question.id);
                const userAnswer = detail?.answer ?? answers[question.id];
                const isCorrect = detail?.is_correct ?? false;
                return (
                  <motion.div
                    key={question.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: index * 0.05 }}
                  >
                    <Card className={`shadow-soft border-2 ${
                      userAnswer === undefined || userAnswer === null
                        ? "border-border/50"
                        : isCorrect ? "border-success/30" : "border-destructive/30"
                    }`}>
                      <CardContent className="p-5">
                        <div className="mb-3 flex items-center justify-between">
                          <span className="text-sm font-medium text-muted-foreground">Q{index + 1}</span>
                          {userAnswer === undefined || userAnswer === null
                            ? <Badge variant="outline">Skipped</Badge>
                            : isCorrect
                              ? <Badge className="gap-1 bg-success text-success-foreground border-0"><CheckCircle2 className="h-3 w-3" /> Correct</Badge>
                              : <Badge variant="destructive" className="gap-1"><XCircle className="h-3 w-3" /> Wrong</Badge>}
                        </div>
                        <p className="whitespace-pre-wrap font-medium">{question.question}</p>
                        {question.options?.length ? (
                          <div className="mt-3 space-y-2">
                            {question.options.map((option, optionIndex) => (
                              <div
                                key={optionIndex}
                                className={`rounded-lg border p-3 text-sm ${
                                  optionIndex === detail?.correct_answer
                                    ? "border-success/50 bg-success/5 font-medium"
                                    : optionIndex === userAnswer && !isCorrect
                                      ? "border-destructive/50 bg-destructive/5"
                                      : "border-border/30"
                                }`}
                              >
                                <span className="mr-2 font-semibold">{String.fromCharCode(65 + optionIndex)}.</span>
                                {option}
                                {optionIndex === detail?.correct_answer && <span className="ml-2 text-success">Correct answer</span>}
                                {optionIndex === userAnswer && <span className="ml-2 text-accent">Your answer</span>}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="mt-3 rounded-lg border border-border/50 bg-muted/30 p-3 text-sm">
                            <p className="text-xs font-semibold uppercase text-muted-foreground">Your submitted answer</p>
                            <pre className="mt-1 whitespace-pre-wrap break-words font-sans">
                              {userAnswer === undefined || userAnswer === null ? "No answer submitted" : String(userAnswer)}
                            </pre>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </motion.div>
                );
              })}
            </div>
          )}

          <div className="mt-8 flex justify-center">
            <Link to="/dashboard">
              <Button className="gap-2 gradient-accent text-accent-foreground border-0">
                <ArrowLeft className="h-4 w-4" /> Back to Dashboard
              </Button>
            </Link>
          </div>
        </motion.div>
      </main>
    </div>
  );
}
