import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const authHeader = request.headers.get("Authorization");
  if (!authHeader) return new Response("Missing authorization", { status: 401 });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return new Response("Server configuration is incomplete", { status: 500 });
  }

  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: callerData, error: callerError } = await caller.auth.getUser();
  if (callerError || !callerData.user) {
    return new Response("Unauthorized", { status: 401 });
  }

  const body = await request.json();
  const organizationId = String(body.organization_id || "");
  const name = String(body.name || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const role = String(body.role || "student");
  if (!organizationId || !name || !email || !password) {
    return new Response("Missing required fields", { status: 400 });
  }
  if (!["organization_admin", "teacher", "student"].includes(role)) {
    return new Response("Invalid role", { status: 400 });
  }

  const { data: callerProfile } = await caller
    .from("profiles")
    .select("platform_role,role")
    .eq("id", callerData.user.id)
    .maybeSingle();
  const canManagePlatform = callerProfile?.platform_role === "super_admin"
    || callerProfile?.role === "admin";

  let canManageOrganization = false;
  if (!canManagePlatform) {
    const { data: membership } = await caller
      .from("organization_members")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("user_id", callerData.user.id)
      .eq("role", "organization_admin")
      .eq("active", true)
      .maybeSingle();
    canManageOrganization = Boolean(membership);
  }
  if (!canManagePlatform && !canManageOrganization) {
    return new Response("Forbidden", { status: 403 });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { name, role: role === "student" ? "user" : "admin" },
  });
  if (createError || !created.user) {
    return new Response(createError?.message || "Could not create user", { status: 400 });
  }

  const { error: profileError } = await admin
    .from("profiles")
    .update({
      full_name: name,
      email,
      role: role === "organization_admin" ? "admin" : "user",
      platform_role: role,
      active: true,
    })
    .eq("id", created.user.id);
  if (profileError) {
    return new Response(profileError.message, { status: 400 });
  }

  const { error: memberError } = await admin
    .from("organization_members")
    .upsert({
      organization_id: organizationId,
      user_id: created.user.id,
      role,
      active: true,
    }, { onConflict: "organization_id,user_id" });
  if (memberError) {
    return new Response(memberError.message, { status: 400 });
  }

  return new Response(JSON.stringify({ id: created.user.id, email }), {
    headers: { "Content-Type": "application/json" },
  });
});
