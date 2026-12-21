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
  organizationName?: string;
  organizationLogo?: string;
}

interface AuthContextType {
  user: AuthUser | null;
  login: (email: string, password: string, organizationCode: string, platformAdmin?: boolean) => Promise<{ success: boolean; error?: string; role?: AuthUser["role"] }>;
  register: (name: string, email: string, password: string, organizationCode: string) => Promise<{ success: boolean; error?: string; requiresConfirmation?: boolean }>;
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

    const { data: organization } = membership?.organization_id
      ? await supabase
        .from("organizations")
        .select("name,logo_url")
        .eq("id", membership.organization_id)
        .maybeSingle()
      : { data: null };

    const legacyRole = profile?.role === "admin" ? "super_admin" : "student";
    const role = profile?.platform_role || legacyRole;
    setUser({
      id: authUser.id,
      name: profile?.full_name || authUser.user_metadata?.name || authUser.email?.split("@")[0] || "User",
      email: authUser.email || "",
      role: role as AuthUser["role"],
      avatar: profile?.avatar_url || authUser.user_metadata?.avatar_url,
      organizationId: membership?.organization_id,
      organizationName: organization?.name,
      organizationLogo: organization?.logo_url,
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

  const login = async (email: string, password: string, organizationCode: string, platformAdmin = false) => {
    let credentialsAccepted = false;
    try {
      const { data, error } = await rateLimiter.execute(
        () => supabase.auth.signInWithPassword({ email, password }),
        1
      );

      if (error) {
        if (error.message?.includes('too many') || error.message?.includes('rate')) {
          return { success: false, error: 'Too many login attempts. Please wait a moment and try again.' };
        }
        return { success: false, error: error.message };
      }
      credentialsAccepted = true;

      const verification = platformAdmin
        ? await supabase.rpc("verify_super_admin_login")
        : await supabase.rpc("verify_organization_login", { p_code: organizationCode.trim() });

      const authorized = platformAdmin
        ? verification.data === true
        : Array.isArray(verification.data) && verification.data.length === 1;

      if (verification.error || !authorized) {
        await supabase.auth.signOut();
        return {
          success: false,
          error: platformAdmin
            ? "This account is not authorized for Super Admin access."
            : "The organization code is invalid, inactive, or this account is not a member.",
        };
      }

      const role = platformAdmin
        ? "super_admin"
        : verification.data[0].member_role as AuthUser["role"];
      if (data.user) await hydrateUser(data.user);
      return { success: true, role };
    } catch (err: any) {
      if (credentialsAccepted) await supabase.auth.signOut();
      console.error('Login error:', err);
      return { success: false, error: err.message || 'Login failed. Please try again.' };
    }
  };

  const register = async (name: string, email: string, password: string, organizationCode: string) => {
    try {
      const { data: organization, error: codeError } = await supabase
        .rpc("validate_organization_code", { p_code: organizationCode.trim() });
      if (codeError) return { success: false, error: codeError.message };
      if (!Array.isArray(organization) || organization.length !== 1) {
        return { success: false, error: "Enter a valid active organization code." };
      }

      const { error } = await rateLimiter.execute(
        () => supabase.auth.signUp({
          email, password,
          options: { data: { name, role: 'user', organization_code: organizationCode.trim() } }
        }),
        1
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
      const { data: sessionData } = await supabase.auth.getSession();
      return { success: true, requiresConfirmation: !sessionData.session };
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

  return (
    <AuthContext.Provider value={{ 
      user, login, register, logout,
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
