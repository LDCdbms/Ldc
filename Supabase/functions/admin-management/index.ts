// Owner-only Supabase Edge Function for administrator appointments and admin-role templates.
// Deploy with: supabase functions deploy admin-management
// Required secrets: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
// Never expose the service-role key in browser JavaScript.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const ALLOWED_PERMISSIONS = new Set([
  "view_workers",
  "manage_workers",
  "approve_workers",
  "view_roles",
  "manage_roles",
  "view_departments",
  "manage_departments",
  "view_salary",
  "manage_salary",
  "manage_attendance",
  "view_reports",
  "view_audit",
  "view_branches",
  "manage_branches",
  "view_announcements",
  "manage_announcements",
  "delete_workers",
  "manage_worker_status",
  "create_workers",
  "approve_profile_changes",
  "view_worker_monitoring",
  "manage_worker_monitoring",
  "manage_assignments",
  "verify_branch_workers",
  "view_branch_reports",
  "manage_branch_reports",
  "record_branch_attendance",
  "review_performance",
  "view_employment_records",
  "manage_employment_records",
  "view_payroll_verification",
  "manage_payroll_verification",
]);

function response(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response(405, { error: "Method not allowed" });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return response(500, { error: "Supabase function secrets are not configured." });
  }
  if (!authorization?.startsWith("Bearer ")) {
    return response(401, { error: "A valid signed-in session is required." });
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const serviceClient = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await callerClient.auth.getUser();
  if (authError || !authData.user) return response(401, { error: "Session is invalid or expired." });
  const actorId = authData.user.id;

  // Verify owner status from the database. The browser cannot assert or pass owner status.
  const { data: owner, error: ownerError } = await serviceClient
    .from("admin_members")
    .select("user_id,is_owner,is_active")
    .eq("user_id", actorId)
    .eq("is_owner", true)
    .eq("is_active", true)
    .maybeSingle();
  if (ownerError || !owner) return response(403, { error: "Only Admin Owner 1 can perform this action." });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return response(400, { error: "Request body must be valid JSON." });
  }

  const action = body.action;
  let result: unknown;
  let auditAction = "";
  let auditDetails: Record<string, unknown> = {};

  if (action === "appoint") {
    const targetId = body.user_id;
    const roleId = body.admin_role_id;
    if (!isUuid(targetId) || !isUuid(roleId)) return response(400, { error: "Valid user_id and admin_role_id are required." });
    const { data: worker, error: workerError } = await serviceClient
      .from("workers").select("id,approval_status").eq("id", targetId).maybeSingle();
    if (workerError || !worker) return response(404, { error: "Worker account was not found." });
    if (worker.approval_status !== "active") return response(409, { error: "Only approved active workers can be appointed as administrators." });
    const { data: role, error: roleError } = await serviceClient
      .from("admin_roles").select("id,role_name,permissions").eq("id", roleId).maybeSingle();
    if (roleError || !role) return response(404, { error: "Administrator role was not found." });
    let assignedBranchId: string | null = null;
    if (body.assigned_branch_id !== undefined && body.assigned_branch_id !== null) {
      if (!isUuid(body.assigned_branch_id)) return response(400, { error: "assigned_branch_id must be a UUID or null." });
      const { data: branch } = await serviceClient.from("church_branches").select("id").eq("id", body.assigned_branch_id).eq("branch_status", "active").maybeSingle();
      if (!branch) return response(404, { error: "The assigned church branch was not found or is inactive." });
      assignedBranchId = body.assigned_branch_id;
    }
    const rolePermissions = Array.isArray(role.permissions) ? role.permissions : [];
    if (rolePermissions.includes("verify_branch_workers") && !assignedBranchId) {
      return response(400, { error: "A Branch Supervisor must be assigned to one active church branch." });
    }
    const { data: existing, error: existingError } = await serviceClient
      .from("admin_members").select("user_id,is_owner,assigned_branch_id,admin_role_id").eq("user_id", targetId).maybeSingle();
    if (existingError) return response(500, { error: "Could not verify existing administrator membership." });
    if (existing?.is_owner) return response(409, { error: "Admin Owner 1 cannot be replaced or changed through this function." });
    const record = {
      user_id: targetId,
      admin_role_id: roleId,
      is_owner: false,
      appointed_by: actorId,
      appointed_at: new Date().toISOString(),
      is_active: true,
      assigned_branch_id: assignedBranchId,
    };
    const write = existing
      ? await serviceClient.from("admin_members").update(record).eq("user_id", targetId).eq("is_owner", false).select().single()
      : await serviceClient.from("admin_members").insert(record).select().single();
    if (write.error) return response(400, { error: write.error.message });
    result = write.data;
    auditAction = "administrator_appointed";
    auditDetails = { target_user_id: targetId, admin_role_id: roleId, assigned_branch_id: assignedBranchId };
  } else if (action === "update") {
    const targetId = body.user_id;
    if (!isUuid(targetId)) return response(400, { error: "A valid user_id is required." });
    const { data: current, error: currentError } = await serviceClient
      .from("admin_members").select("user_id,is_owner,assigned_branch_id,admin_role_id").eq("user_id", targetId).maybeSingle();
    if (currentError) return response(500, { error: "Could not verify administrator membership." });
    if (!current) return response(404, { error: "Administrator membership was not found." });
    if (current.is_owner) return response(409, { error: "Admin Owner 1 cannot be modified." });
    const changes: Record<string, unknown> = {};
    if (body.admin_role_id !== undefined) {
      if (!isUuid(body.admin_role_id)) return response(400, { error: "A valid admin_role_id is required." });
      const { data: role } = await serviceClient.from("admin_roles").select("id").eq("id", body.admin_role_id).maybeSingle();
      if (!role) return response(404, { error: "Administrator role was not found." });
      changes.admin_role_id = body.admin_role_id;
    }
    if (typeof body.is_active === "boolean") changes.is_active = body.is_active;
    if (body.assigned_branch_id !== undefined) {
      if (body.assigned_branch_id !== null && !isUuid(body.assigned_branch_id)) return response(400, { error: "assigned_branch_id must be a UUID or null." });
      if (body.assigned_branch_id) {
        const { data: branch } = await serviceClient.from("church_branches").select("id").eq("id", body.assigned_branch_id).eq("branch_status", "active").maybeSingle();
        if (!branch) return response(404, { error: "The assigned church branch was not found or is inactive." });
      }
      changes.assigned_branch_id = body.assigned_branch_id;
    }
    const effectiveRoleId = (changes.admin_role_id as string | undefined) || current.admin_role_id;
    if (effectiveRoleId) {
      const { data: effectiveRole } = await serviceClient.from("admin_roles").select("permissions").eq("id", effectiveRoleId).maybeSingle();
      const rolePermissions = Array.isArray(effectiveRole?.permissions) ? effectiveRole.permissions : [];
      const effectiveBranch = Object.prototype.hasOwnProperty.call(changes, "assigned_branch_id") ? changes.assigned_branch_id : current.assigned_branch_id;
      if (rolePermissions.includes("verify_branch_workers") && !effectiveBranch) return response(400, { error: "A Branch Supervisor must have an assigned active branch." });
    }
    if (!Object.keys(changes).length) return response(400, { error: "No supported administrator changes were supplied." });
    const { data, error } = await serviceClient.from("admin_members").update(changes)
      .eq("user_id", targetId).eq("is_owner", false).select().single();
    if (error) return response(400, { error: error.message });
    result = data;
    auditAction = "administrator_updated";
    auditDetails = { target_user_id: targetId, changes };
  } else if (action === "remove") {
    const targetId = body.user_id;
    if (!isUuid(targetId)) return response(400, { error: "A valid user_id is required." });
    const { data: current, error: currentError } = await serviceClient
      .from("admin_members").select("user_id,is_owner").eq("user_id", targetId).maybeSingle();
    if (currentError) return response(500, { error: "Could not verify administrator membership." });
    if (!current) return response(404, { error: "Administrator membership was not found." });
    if (current.is_owner) return response(409, { error: "Admin Owner 1 cannot be removed." });
    const { error } = await serviceClient.from("admin_members").delete()
      .eq("user_id", targetId).eq("is_owner", false);
    if (error) return response(400, { error: error.message });
    result = { removed: true, user_id: targetId };
    auditAction = "administrator_removed";
    auditDetails = { target_user_id: targetId };
  } else if (action === "create_role" || action === "update_role") {
    const roleName = typeof body.role_name === "string" ? body.role_name.trim() : "";
    const description = typeof body.job_description === "string" ? body.job_description.trim() : "";
    const duties = Array.isArray(body.duties) ? body.duties.filter((x) => typeof x === "string") : [];
    const standards = typeof body.standards === "string" ? body.standards.trim() : "";
    const permissions = Array.isArray(body.permissions) ? body.permissions : [];
    if (!roleName || !description || !standards || duties.length === 0) {
      return response(400, { error: "Role name, job description, at least one duty, and standards are required." });
    }
    if (!permissions.every((p) => typeof p === "string" && ALLOWED_PERMISSIONS.has(p))) {
      return response(400, { error: "One or more permissions are not supported." });
    }
    const roleData = { role_name: roleName, job_description: description, duties, standards, permissions, created_by: actorId };
    if (action === "create_role") {
      const { data, error } = await serviceClient.from("admin_roles").insert(roleData).select().single();
      if (error) return response(400, { error: error.message });
      result = data;
      auditAction = "administrator_role_created";
      auditDetails = { role_id: data.id, role_name: roleName };
    } else {
      if (!isUuid(body.role_id)) return response(400, { error: "A valid role_id is required for updates." });
      const { data, error } = await serviceClient.from("admin_roles").update({
        role_name: roleName, job_description: description, duties, standards, permissions,
      }).eq("id", body.role_id).select().single();
      if (error) return response(400, { error: error.message });
      result = data;
      auditAction = "administrator_role_updated";
      auditDetails = { role_id: body.role_id, role_name: roleName };
    }
  } else if (action === "delete_role") {
    if (!isUuid(body.role_id)) return response(400, { error: "A valid role_id is required." });
    const { error } = await serviceClient.from("admin_roles").delete().eq("id", body.role_id);
    if (error) return response(409, { error: "Role could not be deleted. It may still be assigned to an administrator." });
    result = { deleted: true, role_id: body.role_id };
    auditAction = "administrator_role_deleted";
    auditDetails = { role_id: body.role_id };
  } else {
    return response(400, { error: "Unsupported action." });
  }

  const { error: auditError } = await serviceClient.from("admin_audit_log").insert({
    actor_id: actorId,
    action: auditAction,
    details: auditDetails,
  });
  if (auditError) {
    // The privileged action succeeded, but the missing audit event is reported explicitly.
    return response(500, { error: "The change was saved, but its audit event could not be recorded. Contact the database administrator." });
  }

  return response(200, { success: true, data: result });
});
