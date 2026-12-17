import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { rateLimiter } from "@/lib/rateLimiter";

interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: "super_admin" | "organization_admin" | "teacher" | "student" | "user" | "admin";
  avatar?: string;
  organizationId?: string;
}

interface AuthContextType {
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  register: (name: string, email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  loginWithGoogle: () => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const hydrateUser = async (authUser: any) => {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name, avatar_url, role, platform_role, active")
      .eq("id", authUser.id)
      .maybeSingle();

    const { data: membership } = await supabase
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", authUser.id)
      .eq("active", true)
      .limit(1)
      .maybeSingle();

    const legacyRole = profile?.role === "admin" ? "super_admin" : "student";
    const role = profile?.platform_role || legacyRole;
    setUser({
      id: authUser.id,
      name: profile?.full_name || authUser.user_metadata?.name || authUser.email?.split("@")[0] || "User",
      email: authUser.email || "",
      role: role as AuthUser["role"],
      avatar: profile?.avatar_url || authUser.user_metadata?.avatar_url,
      organizationId: membership?.organization_id,
    });
  };

  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (mounted && data?.session?.user) {
          const u = data.session.user;
          await hydrateUser(u);
        }
      } catch (err) {
        console.error("Auth init error:", err);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) {
        if (session?.user) {
          void hydrateUser(session.user);
        } else {
          setUser(null);
        }
        setIsLoading(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const login = async (email: string, password: string) => {
    try {
      // Use rate limiter to prevent exceeding Supabase limits
      // Login has higher priority (1) than other requests
      const { error } = await rateLimiter.execute(
        () => supabase.auth.signInWithPassword({ email, password }),
        1 // High priority for auth
      );

      if (error) {
        // Check if it's a rate limiting error
        if (error.message?.includes('too many') || error.message?.includes('rate')) {
          return { 
            success: false, 
            error: 'Too many login attempts. Please wait a moment and try again.' 
          };
        }
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (err: any) {
      console.error('Login error:', err);
      return { success: false, error: err.message || 'Login failed. Please try again.' };
    }
  };

  const register = async (name: string, email: string, password: string) => {
    try {
      // Use rate limiter for registration
      const { error } = await rateLimiter.execute(
        () => supabase.auth.signUp({
          email, password,
          options: { data: { name, role: 'user' } }
        }),
        1 // High priority for auth
      );

      if (error) {
        if (error.message?.includes('too many') || error.message?.includes('rate')) {
          return { 
            success: false, 
            error: 'Too many registration attempts. Please wait a moment and try again.' 
          };
        }
        return { success: false, error: error.message };
      }
      return { success: true };
    } catch (err: any) {
      console.error('Registration error:', err);
      return { success: false, error: err.message || 'Registration failed. Please try again.' };
    }
  };

  const logout = async () => {
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.error(err);
    } finally {
      setUser(null);
    }
  };

  const loginWithGoogle = async () => {
    try {
      const { error } = await rateLimiter.execute(
        () => supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: `${window.location.origin}/dashboard`,
            queryParams: { access_type: 'offline', prompt: 'consent' }
          }
        }),
        1 // High priority for auth
      );

      if (error) {
        console.error('Google login error:', error);
        return { success: false, error: error.message || 'Google login failed' };
      }
      return { success: true };
    } catch (err: any) {
      console.error('Google login error:', err);
      return { success: false, error: err.message || 'Google login failed' };
    }
  };

  return (
    <AuthContext.Provider value={{ 
      user, login, register, loginWithGoogle, logout, 
      isAuthenticated: !!user, isLoading 
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function isAdminRole(role?: AuthUser["role"] | null) {
  return role === "super_admin" || role === "organization_admin" || role === "teacher" || role === "admin";
}
