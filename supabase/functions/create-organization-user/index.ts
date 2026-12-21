import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const response = (body: string, status: number, contentType = "text/plain") =>
  new Response(body, {
    status,
    headers: { ...corsHeaders, "Content-Type": contentType },
  });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") return response("Method not allowed", 405);

  try {
      const authHeader = request.headers.get("Authorization");
      if (!authHeader) return response("Missing authorization", 401);

      const supabaseUrl = Deno.env.get("SUPABASE_URL");
      const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      if (!supabaseUrl || !anonKey || !serviceRoleKey) {
        return response("Server configuration is incomplete", 500);
      }

      const caller = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: callerData, error: callerError } = await caller.auth.getUser();
      if (callerError || !callerData.user) {
        return response("Unauthorized", 401);
      }

      const body = await request.json();
      const organizationId = String(body.organization_id || "");
      const name = String(body.name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const role = String(body.role || "student");
      if (!organizationId || !name || !email || !password) {
        return response("Missing required fields", 400);
      }
      if (!["organization_admin", "teacher", "student"].includes(role)) {
        return response("Invalid role", 400);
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
        return response("Forbidden", 403);
      }

      const admin = createClient(supabaseUrl, serviceRoleKey);
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { name, role: role === "student" ? "user" : "admin" },
      });
      if (createError || !created.user) {
        return response(createError?.message || "Could not create user", 400);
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
        return response(profileError.message, 400);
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
        return response(memberError.message, 400);
      }

      return response(JSON.stringify({ id: created.user.id, email }), 200, "application/json");
    } catch (error) {
      console.error("create-organization-user failed:", error);
      return response(error instanceof Error ? error.message : "Unexpected server error", 500);
    }
});
