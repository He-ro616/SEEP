import { Link, useNavigate } from "react-router-dom";
import { isAdminRole, useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { LogOut, User, Shield, BookOpen, Code2, Terminal } from "lucide-react";

export function Navbar() {
  const { user, logout, isAuthenticated } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate("/");
  };

  return (
    <header className="sticky top-0 z-50 border-b border-border/50 bg-card/80 backdrop-blur-md">
      <div className="container flex h-16 items-center justify-between">
        <Link to="/" className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg gradient-accent">
            <BookOpen className="h-5 w-5 text-accent-foreground" />
          </div>
          <span className="text-xl font-bold tracking-tight">SEEP</span>
        </Link>

        <nav className="flex items-center gap-2">
          {isAuthenticated ? (
            <>
              <Link to="/practice" className="hidden md:block">
                <Button variant="ghost" size="sm" className="gap-2"><Code2 className="h-4 w-4" />Practice</Button>
              </Link>
              <Link to="/compiler" className="hidden md:block">
                <Button variant="ghost" size="sm" className="gap-2"><Terminal className="h-4 w-4" />Compiler</Button>
              </Link>
              <Link to={isAdminRole(user?.role) ? "/admin" : "/dashboard"}>
                <Button variant="ghost" size="sm" className="gap-2">
                  {isAdminRole(user?.role) ? <Shield className="h-4 w-4" /> : <User className="h-4 w-4" />}
                  {user?.name}
                </Button>
              </Link>
              <Button variant="ghost" size="sm" onClick={handleLogout} className="gap-2 text-muted-foreground">
                <LogOut className="h-4 w-4" />
                Logout
              </Button>
            </>
          ) : (
            <>
              <Link to="/login">
                <Button variant="ghost" size="sm">Sign In</Button>
              </Link>
              <Link to="/login?tab=register">
                <Button size="sm" className="gradient-accent text-accent-foreground border-0">
                  Get Started
                </Button>
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
