import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import Editor from "@monaco-editor/react";
import { Navbar } from "@/components/Navbar";
import { useAuth } from "@/contexts/AuthContext";
import { getLanguages, pollExecution, runCode, JudgeLanguage } from "@/lib/judge0";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Play, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

const starterCode: Record<string, string> = {
  c: "#include <stdio.h>\n\nint main(void) {\n    // Write your code here\n    return 0;\n}\n",
  cpp: "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your code here\n    return 0;\n}\n",
  python: "# Write your code here\n",
  java: "public class Main {\n    public static void main(String[] args) {\n        // Write your code here\n    }\n}\n",
  javascript: "// Write your code here\n",
  typescript: "// Write your code here\n",
};

export default function Compiler() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [languages, setLanguages] = useState<JudgeLanguage[]>([]);
  const [languageId, setLanguageId] = useState("");
  const [code, setCode] = useState("");
  const [stdin, setStdin] = useState("");
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState("");
  const [metrics, setMetrics] = useState<{ time: number | null; memory: number | null }>({ time: null, memory: null });
  const [running, setRunning] = useState(false);
  const saveTimer = useRef<number | null>(null);

  const selectedLanguage = languages.find((language) => String(language.id) === languageId);

  useEffect(() => {
    if (!isAuthenticated) return;
    getLanguages()
      .then((items) => {
        setLanguages(items);
        const saved = localStorage.getItem("seep.compiler.language");
        const initial = items.find((item) => String(item.id) === saved) || items[0];
        if (initial) {
          setLanguageId(String(initial.id));
          setCode(localStorage.getItem(`seep.compiler.code.${initial.id}`) ||
            starterCode[initial.monacoId] || "// Write your code here\n");
        }
      })
      .catch((error) => toast.error(error.message || "Could not load languages"));
  }, [isAuthenticated]);

  useEffect(() => {
    if (!selectedLanguage) return;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      localStorage.setItem(`seep.compiler.code.${selectedLanguage.id}`, code);
      localStorage.setItem("seep.compiler.language", String(selectedLanguage.id));
    }, 500);
  }, [code, selectedLanguage]);

  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
  }, []);

  const changeLanguage = (value: string) => {
    setLanguageId(value);
    const language = languages.find((item) => String(item.id) === value);
    if (!language) return;
    setCode(localStorage.getItem(`seep.compiler.code.${value}`) ||
      starterCode[language.monacoId] || "// Write your code here\n");
  };

  const resetCode = () => {
    if (!selectedLanguage) return;
    setCode(starterCode[selectedLanguage.monacoId] || "// Write your code here\n");
  };

  const clearOutput = () => {
    setOutput("");
    setStatus("");
    setMetrics({ time: null, memory: null });
  };

  const handleRun = async () => {
    if (!selectedLanguage || running) return;
    setRunning(true);
    setStatus("Submitting...");
    setOutput("");
    try {
      const { token } = await runCode(selectedLanguage.id, code, stdin);
      for (let attempt = 0; attempt < 24; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const result = await pollExecution(token);
        if (result.finished) {
          setStatus(result.status);
          setMetrics({ time: result.time, memory: result.memory });
          setOutput([
            result.stdout,
            result.compile_output,
            result.stderr,
            result.message,
          ].filter(Boolean).join("\n"));
          break;
        }
        setStatus(attempt < 4 ? "In Queue" : "Processing");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Execution failed";
      setStatus("Execution Error");
      setOutput(message);
      toast.error(message);
    } finally {
      setRunning(false);
    }
  };

  if (authLoading) {
    return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>;
  }
  if (!isAuthenticated) return <Navigate to="/login" />;

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Practice Compiler</h1>
            <p className="text-sm text-muted-foreground">Write, run, and debug code in your browser.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={languageId} onValueChange={changeLanguage}>
              <SelectTrigger className="w-48"><SelectValue placeholder="Language" /></SelectTrigger>
              <SelectContent>
                {languages.map((language) => (
                  <SelectItem key={language.id} value={String(language.id)}>
                    {language.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={resetCode} className="gap-2">
              <RotateCcw className="h-4 w-4" /> Reset
            </Button>
            <Button onClick={handleRun} disabled={running || !selectedLanguage} className="gap-2 gradient-accent border-0">
              {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              Run Code
            </Button>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(280px,.8fr)]">
          <Card className="overflow-hidden">
            <CardHeader className="border-b py-3">
              <CardTitle className="text-sm">Editor</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="h-[520px] max-h-[70vh]">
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
          </Card>

          <div className="grid gap-4 content-start">
            <Card>
              <CardHeader className="border-b py-3">
                <CardTitle className="text-sm">Custom input</CardTitle>
              </CardHeader>
              <CardContent className="p-3">
                <Textarea
                  value={stdin}
                  onChange={(event) => setStdin(event.target.value)}
                  placeholder="Enter standard input..."
                  className="min-h-32 font-mono text-sm"
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex-row items-center justify-between border-b py-3">
                <CardTitle className="text-sm">Output</CardTitle>
                <div className="flex items-center gap-2">
                  {status && <Badge variant="outline">{status}</Badge>}
                  <Button variant="ghost" size="icon" onClick={clearOutput} title="Clear output">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-3">
                <pre className="min-h-44 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-sm">
                  {output || "Run code to see output."}
                </pre>
                {(metrics.time !== null || metrics.memory !== null) && (
                  <div className="mt-3 flex gap-4 text-xs text-muted-foreground">
                    {metrics.time !== null && <span>Time: {metrics.time}s</span>}
                    {metrics.memory !== null && <span>Memory: {metrics.memory} KB</span>}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
