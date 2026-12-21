import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { isAdminRole, useAuth } from "@/contexts/AuthContext";
import { Navbar } from "@/components/Navbar";
import { supabase } from "@/lib/supabase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Loader2, Plus, RefreshCw, Search, UserCheck, KeyRound, Upload } from "lucide-react";
import { toast } from "sonner";

type Organization = { id: string; name: string; code: string };
type Member = {
  id: string;
  organization_id: string;
  role: "organization_admin" | "teacher" | "student";
  active: boolean;
  profiles: { id: string; full_name: string | null; email: string | null; active: boolean } | null;
};

async function getFunctionErrorMessage(error: { message: string; context?: unknown }) {
  const context = error.context;
  if (context instanceof Response) {
    const body = await context.clone().text();
    if (body) {
      try {
        const parsed: unknown = JSON.parse(body);
        if (typeof parsed === "object" && parsed !== null) {
          if ("error" in parsed && typeof parsed.error === "string") return parsed.error;
          if ("message" in parsed && typeof parsed.message === "string") return parsed.message;
        }
      } catch {
        return body;
      }
      return body;
    }
  }
  return error.message;
}

export default function OrganizationUsers() {
  const { user, isAuthenticated } = useAuth();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [organizationId, setOrganizationId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "student" as Member["role"] });
  const isSuperAdmin = user?.role === "super_admin" || user?.role === "admin";

  const fetchOrganizations = async () => {
    const { data, error } = await supabase
      .from("organizations")
      .select("id,name,code")
      .eq("status", "active")
      .order("name");
    if (error) toast.error(error.message);
    setOrganizations(data || []);
    if (!organizationId && data?.length) {
      setOrganizationId(isSuperAdmin ? data[0].id : (user?.organizationId || data[0].id));
    }
  };

  const fetchMembers = async (selectedId = organizationId) => {
    if (!selectedId) return;
    setLoading(true);
    const { data, error } = await supabase
      .from("organization_members")
      .select("id,organization_id,role,active,profiles(id,full_name,email,active)")
      .eq("organization_id", selectedId)
      .order("created_at", { ascending: false });
    if (error) toast.error(error.message);
    setMembers((data || []) as unknown as Member[]);
    setLoading(false);
  };

  useEffect(() => {
    if (isAuthenticated && isAdminRole(user?.role)) {
      fetchOrganizations();
    }
  }, [isAuthenticated, user?.role]);

  useEffect(() => {
    if (organizationId) fetchMembers(organizationId);
  }, [organizationId]);

  if (!isAuthenticated || !isAdminRole(user?.role)) return <Navigate to="/login" />;

  const createUser = async () => {
    if (!organizationId) return toast.error("Select an organization");
    if (!form.name.trim() || !form.email.trim() || !form.password) return toast.error("Fill name, email and password");
    setSaving(true);

    const { data, error } = await supabase.functions.invoke("create-organization-user", {
      body: {
      organization_id: organizationId,
      name: form.name.trim(),
      email: form.email.trim(),
      password: form.password,
      role: form.role,
      },
    });
    if (error) {
      setSaving(false);
      return toast.error(await getFunctionErrorMessage(error));
    }
    toast.success("User created and assigned");
    setDialogOpen(false);
    setForm({ name: "", email: "", password: "", role: "student" });
    setSaving(false);
    fetchMembers();
  };

  const toggleMember = async (member: Member) => {
    const active = !member.active;
    const { error: memberError } = await supabase
      .from("organization_members")
      .update({ active })
      .eq("id", member.id);
    if (memberError) return toast.error(memberError.message);
    if (member.profiles) {
      await supabase.from("profiles").update({ active }).eq("id", member.profiles.id);
    }
    toast.success(active ? "User activated" : "User deactivated");
    fetchMembers();
  };

  const resetPassword = async (email: string | null) => {
    if (!email) return toast.error("No email is available for this user");
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login`,
    });
    if (error) return toast.error(error.message);
    toast.success("Password reset email sent");
  };

  const importCSV = async (file: File) => {
    if (!organizationId) return toast.error("Select an organization");
    const text = await file.text();
    const rows = text.split(/\r?\n/).map((row) => row.trim()).filter(Boolean).slice(1);
    if (!rows.length) return toast.error("CSV contains no student rows");
    let imported = 0;
    for (const row of rows) {
      const [name, email, password = `SEEP-${Math.random().toString(36).slice(2, 10)}!`] = row.split(",").map((value) => value.trim());
      if (!name || !email) continue;
      const { error } = await supabase.functions.invoke("create-organization-user", {
        body: {
          organization_id: organizationId,
          name,
          email,
          password,
          role: "student",
        },
      });
      if (!error) imported += 1;
    }
    toast.success(`${imported} students imported`);
    fetchMembers();
  };

  const filtered = members.filter((member) =>
    `${member.profiles?.full_name || ""} ${member.profiles?.email || ""} ${member.role}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container py-8">
        <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div><h1 className="text-3xl font-bold">Organization Users</h1><p className="mt-1 text-muted-foreground">Create and assign organization members</p></div>
          <div className="flex flex-wrap gap-2">
            <Select value={organizationId} onValueChange={setOrganizationId}>
              <SelectTrigger className="w-full sm:w-64"><SelectValue placeholder="Select organization" /></SelectTrigger>
              <SelectContent>{organizations.map((org) => <SelectItem key={org.id} value={org.id}>{org.name} ({org.code})</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="outline" onClick={() => fetchMembers()} className="gap-2"><RefreshCw className="h-4 w-4" /> Refresh</Button>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border px-3 text-sm">
              <Upload className="h-4 w-4" /> Import CSV
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={(event) => event.target.files?.[0] && importCSV(event.target.files[0])} />
            </label>
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild><Button className="gap-2"><Plus className="h-4 w-4" /> Add User</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Create Organization User</DialogTitle></DialogHeader>
                <div className="space-y-4 py-2">
                  <div className="space-y-2"><Label>Full Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                  <div className="space-y-2"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                  <div className="space-y-2"><Label>Temporary Password</Label><Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
                  <div className="space-y-2"><Label>Role</Label><Select value={form.role} onValueChange={(value) => setForm({ ...form, role: value as Member["role"] })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="organization_admin">Organization Admin</SelectItem><SelectItem value="teacher">Teacher / Exam Manager</SelectItem><SelectItem value="student">Student</SelectItem></SelectContent></Select></div>
                </div>
                <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button disabled={saving} onClick={createUser}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create User"}</Button></DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        <div className="mb-4 relative max-w-md"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input className="pl-10" placeholder="Search users..." value={search} onChange={(e) => setSearch(e.target.value)} /></div>

        <Card>
          <CardHeader><CardTitle className="text-lg">Members</CardTitle></CardHeader>
          <CardContent className="p-0">
            {loading ? <div className="flex h-48 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div> : (
              <div className="overflow-x-auto"><table className="w-full">
                <thead><tr className="border-b bg-muted/20"><th className="p-4 text-left text-xs uppercase text-muted-foreground">Name</th><th className="p-4 text-left text-xs uppercase text-muted-foreground">Email</th><th className="p-4 text-left text-xs uppercase text-muted-foreground">Role</th><th className="p-4 text-left text-xs uppercase text-muted-foreground">Status</th><th className="p-4 text-right text-xs uppercase text-muted-foreground">Actions</th></tr></thead>
                <tbody>{filtered.map((member) => (
                  <tr key={member.id} className="border-b last:border-0">
                    <td className="p-4 font-medium">{member.profiles?.full_name || "Unnamed"}</td>
                    <td className="p-4 text-muted-foreground">{member.profiles?.email || "-"}</td>
                    <td className="p-4"><Badge variant="outline">{member.role}</Badge></td>
                    <td className="p-4"><Badge variant={member.active ? "default" : "secondary"}>{member.active ? "Active" : "Inactive"}</Badge></td>
                    <td className="p-4 text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => resetPassword(member.profiles?.email || null)} className="gap-1"><KeyRound className="h-3 w-3" /> Reset</Button>
                        <Button size="sm" variant="ghost" onClick={() => toggleMember(member)}><UserCheck className="h-3 w-3" /> {member.active ? "Deactivate" : "Activate"}</Button>
                      </div>
                    </td>
                  </tr>
                ))}{filtered.length === 0 && <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No users found.</td></tr>}</tbody>
              </table></div>
            )}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
