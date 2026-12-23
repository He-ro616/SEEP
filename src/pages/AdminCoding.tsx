import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { isAdminRole, useAuth } from "@/contexts/AuthContext";
import { Navbar } from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Edit, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

interface CodingQuestion {
  id: string;
  title: string;
  description: string;
  difficulty: "Easy" | "Medium" | "Hard";
  constraints: string;
  marks: number;
  time_limit_ms: number;
  memory_limit_mb: number;
  status: "draft" | "active" | "archived";
  organization_id: string;
}

export default function AdminCoding() {
  const { user, isAuthenticated } = useAuth();
  const [questions, setQuestions] = useState<CodingQuestion[]>([]);
  const [organizations, setOrganizations] = useState<Array<{ id: string; name: string }>>([]);
  const [exams, setExams] = useState<Array<{ id: string; title: string }>>([]);
  const [selectedExam, setSelectedExam] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    title: "", description: "", difficulty: "Easy" as "Easy" | "Medium" | "Hard",
    constraints: "", marks: 100, timeLimit: 2000, memoryLimit: 256,
    status: "draft" as "draft" | "active" | "archived", organizationId: "",
  });
  const [testCases, setTestCases] = useState<Array<{ input: string; output: string; hidden: boolean }>>([
    { input: "", output: "", hidden: false },
  ]);

  const fetchData = async () => {
    setLoading(true);
    const [questionsResult, organizationsResult, examsResult] = await Promise.all([
      supabase.from("coding_questions").select("*").order("created_at", { ascending: false }),
      supabase.from("organizations").select("id,name").eq("status", "active").order("name"),
      supabase.from("exams").select("id,title").order("title"),
    ]);
    if (questionsResult.error) toast.error(questionsResult.error.message);
    else setQuestions(questionsResult.data || []);
    if (!organizationsResult.error) {
      setOrganizations(organizationsResult.data || []);
      if (!form.organizationId && (organizationsResult.data?.length === 1 || user?.organizationId)) {
        setForm((current) => ({
          ...current,
          organizationId: organizationsResult.data?.find((item) => item.id === user?.organizationId)?.id ||
            organizationsResult.data?.[0]?.id || "",
        }));
      }
    }
    if (!examsResult.error) setExams(examsResult.data || []);
    setLoading(false);
  };

  useEffect(() => {
    if (isAuthenticated && isAdminRole(user?.role)) void fetchData();
  }, [isAuthenticated, user]);

  if (!isAuthenticated || !isAdminRole(user?.role)) return <Navigate to="/login" />;

  const saveQuestion = async () => {
    if (!form.title.trim() || !form.description.trim() || !form.organizationId) {
      toast.error("Title, description, and organization are required");
      return;
    }
    const payload = {
      organization_id: form.organizationId,
      title: form.title.trim(),
      description: form.description.trim(),
      difficulty: form.difficulty,
      constraints: form.constraints.trim() || null,
      marks: form.marks,
      time_limit_ms: form.timeLimit,
      memory_limit_mb: form.memoryLimit,
      status: form.status,
      created_by: user?.id,
      examples: [],
      starter_code: {},
    };
    let questionId = editingId;
    if (editingId) {
      const { error } = await supabase.from("coding_questions").update(payload).eq("id", editingId);
      if (error) return toast.error(error.message);
      await supabase.from("coding_test_cases").delete().eq("question_id", editingId);
    } else {
      const { data, error } = await supabase.from("coding_questions").insert(payload).select("id").single();
      if (error) return toast.error(error.message);
      questionId = data.id;
    }

    const cases = testCases.filter((testCase) => testCase.output.length > 0);
    if (cases.length && questionId) {
      const { error: casesError } = await supabase.from("coding_test_cases").insert(
        cases.map((testCase, index) => ({
          question_id: questionId,
          input: testCase.input,
          expected_output: testCase.output,
          is_hidden: testCase.hidden,
          weight: 1,
          order_index: index,
        })),
      );
      if (casesError) toast.error(casesError.message);
    }
    setOpen(false);
    setForm({
      title: "", description: "", difficulty: "Easy", constraints: "",
      marks: 100, timeLimit: 2000, memoryLimit: 256, status: "draft", organizationId: form.organizationId,
    });
    setTestCases([{ input: "", output: "", hidden: false }]);
    setEditingId(null);
    toast.success("Coding question saved");
    await fetchData();
  };

  const deleteQuestion = async (id: string) => {
    if (!confirm("Delete this coding question and its test cases?")) return;
    const { error } = await supabase.from("coding_questions").delete().eq("id", id);
    if (error) toast.error(error.message);
    else {
      toast.success("Question deleted");
      await fetchData();
    }
  };

  const editQuestion = async (question: CodingQuestion) => {
    setEditingId(question.id);
    setForm({
      title: question.title,
      description: question.description,
      difficulty: question.difficulty,
      constraints: question.constraints || "",
      marks: question.marks,
      timeLimit: question.time_limit_ms,
      memoryLimit: question.memory_limit_mb,
      status: question.status,
      organizationId: question.organization_id,
    });
    const { data } = await supabase
      .from("coding_test_cases")
      .select("input,expected_output,is_hidden")
      .eq("question_id", question.id)
      .order("order_index");
    setTestCases((data || []).map((testCase) => ({
      input: testCase.input,
      output: testCase.expected_output,
      hidden: testCase.is_hidden,
    })));
    setOpen(true);
  };

  const attachToExam = async (question: CodingQuestion) => {
    const examId = selectedExam[question.id];
    if (!examId) return toast.error("Select an examination first");
    const { error } = await supabase.from("coding_exam_questions").upsert({
      exam_id: examId,
      question_id: question.id,
      marks: question.marks,
      time_limit_ms: question.time_limit_ms,
      memory_limit_mb: question.memory_limit_mb,
    }, { onConflict: "exam_id,question_id" });
    if (error) toast.error(error.message);
    else toast.success("Question attached to examination");
  };

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container py-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold">Coding Questions</h1>
            <p className="mt-1 text-muted-foreground">Create practice and examination problems.</p>
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild><Button className="gap-2"><Plus className="h-4 w-4" /> New question</Button></DialogTrigger>
            <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
              <DialogHeader><DialogTitle>Create coding question</DialogTitle></DialogHeader>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2 sm:col-span-2"><Label>Title</Label><Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></div>
                <div className="space-y-2 sm:col-span-2"><Label>Organization</Label>
                  <Select value={form.organizationId} onValueChange={(value) => setForm({ ...form, organizationId: value })}>
                    <SelectTrigger><SelectValue placeholder="Select organization" /></SelectTrigger>
                    <SelectContent>{organizations.map((organization) => <SelectItem key={organization.id} value={organization.id}>{organization.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 sm:col-span-2"><Label>Description</Label><Textarea rows={5} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></div>
                <div className="space-y-2 sm:col-span-2"><Label>Constraints</Label><Textarea rows={3} value={form.constraints} onChange={(event) => setForm({ ...form, constraints: event.target.value })} /></div>
                <div className="space-y-2"><Label>Difficulty</Label><Select value={form.difficulty} onValueChange={(value) => setForm({ ...form, difficulty: value as any })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["Easy", "Medium", "Hard"].map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                <div className="space-y-2"><Label>Status</Label><Select value={form.status} onValueChange={(value) => setForm({ ...form, status: value as any })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{["draft", "active", "archived"].map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
                <div className="space-y-2"><Label>Marks</Label><Input type="number" min="1" value={form.marks} onChange={(event) => setForm({ ...form, marks: Number(event.target.value) })} /></div>
                <div className="space-y-2"><Label>Time limit (ms)</Label><Input type="number" min="100" value={form.timeLimit} onChange={(event) => setForm({ ...form, timeLimit: Number(event.target.value) })} /></div>
                <div className="space-y-2"><Label>Memory limit (MB)</Label><Input type="number" min="16" value={form.memoryLimit} onChange={(event) => setForm({ ...form, memoryLimit: Number(event.target.value) })} /></div>
                <div className="space-y-3 sm:col-span-2">
                  <Label>Test cases</Label>
                  {testCases.map((testCase, index) => (
                    <div key={index} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_1fr_100px_32px]">
                      <Input placeholder="Input" value={testCase.input} onChange={(event) => setTestCases(testCases.map((item, i) => i === index ? { ...item, input: event.target.value } : item))} />
                      <Input placeholder="Expected output" value={testCase.output} onChange={(event) => setTestCases(testCases.map((item, i) => i === index ? { ...item, output: event.target.value } : item))} />
                      <Select value={testCase.hidden ? "hidden" : "sample"} onValueChange={(value) => setTestCases(testCases.map((item, i) => i === index ? { ...item, hidden: value === "hidden" } : item))}>
                        <SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="sample">Sample</SelectItem><SelectItem value="hidden">Hidden</SelectItem></SelectContent>
                      </Select>
                      <Button variant="ghost" size="icon" onClick={() => setTestCases(testCases.filter((_, i) => i !== index))} disabled={testCases.length === 1}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  ))}
                  <Button type="button" variant="outline" size="sm" onClick={() => setTestCases([...testCases, { input: "", output: "", hidden: true }])}>Add test case</Button>
                </div>
              </div>
              <DialogFooter><Button onClick={saveQuestion}>Save question</Button></DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
        {loading ? (
          <div className="flex h-64 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>
        ) : (
          <div className="grid gap-3">
            {questions.map((question) => (
              <Card key={question.id}>
                <CardContent className="flex items-center justify-between p-4">
                  <div><h2 className="font-semibold">{question.title}</h2><p className="mt-1 text-xs text-muted-foreground">{question.difficulty} • {question.marks} marks • {question.time_limit_ms} ms</p></div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Badge variant="outline">{question.status}</Badge>
                    <Select value={selectedExam[question.id] || ""} onValueChange={(value) => setSelectedExam((current) => ({ ...current, [question.id]: value }))}>
                      <SelectTrigger className="w-44"><SelectValue placeholder="Attach to exam" /></SelectTrigger>
                      <SelectContent>{exams.map((exam) => <SelectItem key={exam.id} value={exam.id}>{exam.title}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button variant="outline" size="sm" onClick={() => attachToExam(question)}>Attach</Button>
                    <Button variant="ghost" size="icon" onClick={() => editQuestion(question)} title="Edit question"><Edit className="h-4 w-4" /></Button>
                    <Button variant="ghost" size="icon" className="text-destructive" onClick={() => deleteQuestion(question.id)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                </CardContent>
              </Card>
            ))}
            {!questions.length && <p className="py-16 text-center text-muted-foreground">No coding questions created yet.</p>}
          </div>
        )}
      </main>
    </div>
  );
}
