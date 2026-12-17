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
import { Building2, Loader2, Plus, Search, Edit, Trash2, Users, FileText, RefreshCw } from "lucide-react";
import { toast } from "sonner";

type Organization = {
  id: string;
  name: string;
  code: string;
  organization_type: "College" | "School" | "Institute" | "Other";
  email: string | null;
  contact_info: string | null;
  logo_url: string | null;
  timezone: string;
  status: "active" | "inactive";
  created_at: string;
};

const emptyOrganization = {
  name: "",
  code: "",
  organization_type: "College" as Organization["organization_type"],
  email: "",
  contact_info: "",
  logo_url: "",
  timezone: "UTC",
  status: "active" as Organization["status"],
};

export default function Organizations() {
  const { user, isAuthenticated } = useAuth();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyOrganization);

  const isSuperAdmin = user?.role === "super_admin" || user?.role === "admin";

  const fetchOrganizations = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("organizations")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) toast.error(error.message);
    setOrganizations(data || []);
    setLoading(false);
  };

  useEffect(() => {
    if (isAuthenticated && isAdminRole(user?.role)) fetchOrganizations();
  }, [isAuthenticated, user?.role]);

  if (!isAuthenticated || !isAdminRole(user?.role)) return <Navigate to="/login" />;

  const openCreate = () => {
    setEditingId(null);
    setForm({
      ...emptyOrganization,
      code: `ORG-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    });
    setDialogOpen(true);
  };

  const openEdit = (organization: Organization) => {
    setEditingId(organization.id);
    setForm({
      name: organization.name,
      code: organization.code,
      organization_type: organization.organization_type,
      email: organization.email || "",
      contact_info: organization.contact_info || "",
      logo_url: organization.logo_url || "",
      timezone: organization.timezone,
      status: organization.status,
    });
    setDialogOpen(true);
  };

  const saveOrganization = async () => {
    if (!isSuperAdmin) return toast.error("Only Super Admins can manage organizations");
    if (!form.name.trim() || !form.code.trim()) return toast.error("Name and code are required");

    const payload = {
      name: form.name.trim(),
      code: form.code.trim().toUpperCase(),
      organization_type: form.organization_type,
      email: form.email.trim() || null,
      contact_info: form.contact_info.trim() || null,
      logo_url: form.logo_url.trim() || null,
      timezone: form.timezone.trim() || "UTC",
      status: form.status,
    };

    const { error } = editingId
      ? await supabase.from("organizations").update(payload).eq("id", editingId)
      : await supabase.from("organizations").insert(payload);

    if (error) return toast.error(error.message);
    toast.success(editingId ? "Organization updated" : "Organization created");
    setDialogOpen(false);
    fetchOrganizations();
  };

  const toggleStatus = async (organization: Organization) => {
    if (!isSuperAdmin) return;
    const status = organization.status === "active" ? "inactive" : "active";
    const { error } = await supabase.from("organizations").update({ status }).eq("id", organization.id);
    if (error) return toast.error(error.message);
    toast.success(`Organization ${status}`);
    fetchOrganizations();
  };

  const deleteOrganization = async (organization: Organization) => {
    if (!isSuperAdmin) return;
    if (!confirm(`Delete ${organization.name}? This is only allowed when the organization has no users or exams.`)) return;
    const { count: memberCount } = await supabase
      .from("organization_members")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organization.id);
    const { count: examCount } = await supabase
      .from("exams")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organization.id);
    if ((memberCount || 0) > 0 || (examCount || 0) > 0) {
      return toast.error("Deactivate this organization instead. It still has users or examinations.");
    }
    const { error } = await supabase.from("organizations").delete().eq("id", organization.id);
    if (error) return toast.error(error.message);
    toast.success("Organization deleted");
    fetchOrganizations();
  };

  const filtered = organizations.filter((organization) =>
    `${organization.name} ${organization.code} ${organization.organization_type}`
      .toLowerCase()
      .includes(search.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main className="container py-8">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold">Organizations</h1>
            <p className="mt-1 text-muted-foreground">Manage tenant organizations and availability</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" onClick={fetchOrganizations} className="gap-2">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
            {isSuperAdmin && (
              <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogTrigger asChild>
                  <Button onClick={openCreate} className="gap-2"><Plus className="h-4 w-4" /> Add Organization</Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader><DialogTitle>{editingId ? "Edit Organization" : "Create Organization"}</DialogTitle></DialogHeader>
                  <div className="grid gap-4 py-2 sm:grid-cols-2">
                    <div className="space-y-2 sm:col-span-2"><Label>Organization Name</Label><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
                    <div className="space-y-2"><Label>Organization Code</Label><Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} /></div>
                    <div className="space-y-2"><Label>Type</Label><Select value={form.organization_type} onValueChange={(value) => setForm({ ...form, organization_type: value as Organization["organization_type"] })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="College">College</SelectItem><SelectItem value="School">School</SelectItem><SelectItem value="Institute">Institute</SelectItem><SelectItem value="Other">Other</SelectItem></SelectContent></Select></div>
                    <div className="space-y-2"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
                    <div className="space-y-2"><Label>Timezone</Label><Input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} placeholder="Asia/Kolkata" /></div>
                    <div className="space-y-2 sm:col-span-2"><Label>Contact Information</Label><Input value={form.contact_info} onChange={(e) => setForm({ ...form, contact_info: e.target.value })} /></div>
                    <div className="space-y-2 sm:col-span-2"><Label>Logo URL</Label><Input value={form.logo_url} onChange={(e) => setForm({ ...form, logo_url: e.target.value })} placeholder="https://..." /></div>
                    <div className="space-y-2"><Label>Status</Label><Select value={form.status} onValueChange={(value) => setForm({ ...form, status: value as Organization["status"] })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="active">Active</SelectItem><SelectItem value="inactive">Inactive</SelectItem></SelectContent></Select></div>
                  </div>
                  <DialogFooter><Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button><Button onClick={saveOrganization}>Save Organization</Button></DialogFooter>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </div>

        <div className="mb-6 relative max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-10" placeholder="Search organizations..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>

        {loading ? (
          <div className="flex h-48 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin" /></div>
        ) : filtered.length === 0 ? (
          <Card><CardContent className="py-12 text-center text-muted-foreground">No organizations found.</CardContent></Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((organization) => (
              <Card key={organization.id}>
                <CardHeader className="flex-row items-start justify-between space-y-0">
                  <div className="flex items-center gap-3">
                    {organization.logo_url ? (
                      <img src={organization.logo_url} alt="" className="h-10 w-10 rounded-lg object-contain" />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent/10"><Building2 className="h-5 w-5 text-accent" /></div>
                    )}
                    <div><CardTitle className="text-base">{organization.name}</CardTitle><p className="text-xs text-muted-foreground">{organization.code}</p></div>
                  </div>
                  <Badge variant={organization.status === "active" ? "default" : "secondary"}>{organization.status}</Badge>
                </CardHeader>
                <CardContent>
                  <div className="mb-4 grid grid-cols-2 gap-2 text-sm">
                    <div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Type</p><p>{organization.organization_type}</p></div>
                    <div className="rounded-lg bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Timezone</p><p>{organization.timezone}</p></div>
                  </div>
                  {isSuperAdmin && (
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => openEdit(organization)} className="gap-1"><Edit className="h-3 w-3" /> Edit</Button>
                      <Button size="sm" variant="outline" onClick={() => toggleStatus(organization)}>{organization.status === "active" ? "Deactivate" : "Activate"}</Button>
                      <Button size="sm" variant="ghost" className="text-destructive" onClick={() => deleteOrganization(organization)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
