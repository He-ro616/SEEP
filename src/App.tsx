import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import Index from "./pages/Index";
import Login from "./pages/Login";
import UserDashboard from "./pages/UserDashboard";
import AdminDashboard from "./pages/AdminDashboard";
import ExamInterface from "./pages/ExamInterface";
import Results from "./pages/Results";
import CreateExam from "./pages/CreateExam";
import EditExam from "./pages/EditExam";
import NotFound from "./pages/NotFound";
import ExamAnalytics from "./pages/ExamAnalytics";
import Organizations from "./pages/Organizations";
import OrganizationUsers from "./pages/OrganizationUsers";
import Compiler from "./pages/Compiler";
import Practice from "./pages/Practice";
import AdminCoding from "./pages/AdminCoding";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      gcTime: 1000 * 60 * 10,
      refetchOnWindowFocus: false,
      retry: (failureCount, error: any) => {
        if (error?.status === 401 || error?.status === 403) return false;
        return failureCount < 2;
      },
    },
    mutations: {
      retry: false,
    },
  },
});

const App = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <AuthProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/login" element={<Login />} />
              <Route path="/dashboard" element={<UserDashboard />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/organizations" element={<Organizations />} />
              <Route path="/admin/organization-users" element={<OrganizationUsers />} />
              <Route path="/admin/coding" element={<AdminCoding />} />
              <Route path="/compiler" element={<Compiler />} />
              <Route path="/practice" element={<Practice />} />
              <Route path="/practice/:questionId" element={<Practice />} />
              <Route path="/exam/:examId" element={<ExamInterface />} />
              <Route path="/results" element={<Results />} />
              <Route path="/results/:resultId" element={<Results />} />
              <Route path="/admin/create-exam" element={<CreateExam />} />
              <Route path="/admin/edit-exam/:examId" element={<EditExam />} />
              <Route path="/admin/exam-analytics/:examId" element={<ExamAnalytics />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
};

export default App;
