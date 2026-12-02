// LDC worker lifecycle and live account provisioning endpoint.
// Actions: provision_worker, set_status, reassign, archive, restore, permanently_delete.
// Deploy: supabase functions deploy worker-admin-management
// Never expose SUPABASE_SERVICE_ROLE_KEY to the browser.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const allowedStatuses = new Set(["active", "suspended", "inactive", "transferred", "retired", "sacked", "resigned", "terminated", "on_leave", "under_review"]);
const dbWorkerStatuses = new Set(["pending", "active", "suspended", "inactive", "transferred", "retired", "sacked", "resigned", "terminated", "on_leave", "under_review"]);

function response(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
function str(value: unknown, max = 500): string {
  return String(value ?? "").trim().slice(0, max);
}
function statusForDatabase(value: unknown): string {
  const status = str(value, 40).toLowerCase();
  if (dbWorkerStatuses.has(status)) return status;
  if (status === "terminated" || status === "sacked" || status === "resigned") return "inactive";
  return "pending";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response(405, { error: "Method not allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");
  if (!url || !anonKey || !serviceKey) return response(500, { error: "Supabase function secrets are not configured." });
  if (!authorization?.startsWith("Bearer ")) return response(401, { error: "A signed-in administrator session is required." });

  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return response(401, { error: "Session is invalid or expired." });
  const actorId = authData.user.id;

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return response(400, { error: "Request body must be valid JSON." }); }
  const action = body.action;
  const targetId = body.worker_id;

  // Resolve administrator access without embedding admin_roles. This avoids PostgREST
  // ambiguity where admin_members has multiple foreign keys to admin_roles.
  const { data: actorMembership, error: actorMembershipError } = await admin.from("admin_members")
    .select("user_id,is_owner,is_active,admin_role_id,assigned_branch_id").eq("user_id", actorId).maybeSingle();
  if (actorMembershipError) return response(500, { error: "Could not verify administrator membership." });
  if (!actorMembership?.is_active) return response(403, { error: "An active administrator account is required." });
  const isOwner = actorMembership.is_owner === true;
  let administratorPermissions: string[] = [];
  let canCreateWorkers = isOwner;
  let canManageWorkers = isOwner;
  let canApproveProfileChanges = isOwner;
  if (!isOwner) {
    const assignedRoleIds = new Set<string>();
    if (isUuid(actorMembership.admin_role_id)) assignedRoleIds.add(actorMembership.admin_role_id);
    const { data: assignments, error: assignmentError } = await admin.from("admin_role_assignments")
      .select("role_id").eq("admin_user_id", actorId);
    if (assignmentError) return response(500, { error: "Could not load the administrator's assigned roles." });
    for (const assignment of assignments || []) if (isUuid(assignment.role_id)) assignedRoleIds.add(assignment.role_id);
    if (assignedRoleIds.size) {
      const { data: roles, error: roleError } = await admin.from("admin_roles")
        .select("permissions").in("id", [...assignedRoleIds]);
      if (roleError) return response(500, { error: "Could not load the administrator permissions." });
      administratorPermissions = (roles || []).flatMap((role: any) => Array.isArray(role.permissions) ? role.permissions : []);
    }
    canCreateWorkers = administratorPermissions.includes("create_workers");
    canManageWorkers = administratorPermissions.includes("manage_workers");
    canApproveProfileChanges = administratorPermissions.includes("approve_profile_changes");
  }

  if (action === "provision_worker") {
    if (!canCreateWorkers) return response(403, { error: "Only the G.O. or an administrator with Create Worker Accounts permission can provision worker logins." });
    const worker = (body.worker && typeof body.worker === "object" ? body.worker : {}) as Record<string, unknown>;
    const email = str(worker.email, 254).toLowerCase();
    const username = str(worker.username, 80);
    const fullName = str(worker.full_name ?? worker.fullName, 160);
    const phone = str(worker.phone, 32);
    const password = String(body.password ?? "");
    const roleName = str(worker.role ?? worker.role_name, 160);
    const departmentName = str(worker.department ?? worker.department_name, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response(400, { error: "Enter a valid worker email address." });
    if (username.length < 3 || !fullName || phone.length < 7 || !roleName || !departmentName) {
      return response(400, { error: "Worker username, full name, phone, role and department are required." });
    }
    if (password.length < 8) return response(400, { error: "Temporary password must contain at least 8 characters." });

    const { data: roleRow, error: workerRoleError } = await admin.from("worker_roles")
      .select("id").eq("role_name", roleName).maybeSingle();
    if (workerRoleError) return response(500, { error: "Could not verify the selected worker role." });
    if (!roleRow) return response(400, { error: `The worker role '${roleName}' is not available in Supabase. Ask the G.O. to synchronize the worker role catalogue first.` });

    let { data: departmentRow, error: departmentError } = await admin.from("departments")
      .select("id").eq("department_name", departmentName).maybeSingle();
    if (departmentError) return response(500, { error: "Could not verify the selected department." });
    if (!departmentRow) {
      const createdDepartment = await admin.from("departments").insert({ department_name: departmentName, is_active: true }).select("id").single();
      if (createdDepartment.error || !createdDepartment.data) return response(400, { error: "The selected department is not available in Supabase. Add it to the Departments catalogue and try again." });
      departmentRow = createdDepartment.data;
    }

    let branchId: string | null = null;
    const requestedBranchId = worker.branch_id ?? worker.branchId;
    if (isUuid(requestedBranchId)) {
      const { data: branch, error: branchError } = await admin.from("church_branches")
        .select("id").eq("id", requestedBranchId).eq("branch_status", "active").maybeSingle();
      if (branchError) return response(500, { error: "Could not verify the selected church branch." });
      if (branch) branchId = branch.id;
    }

    // An email already belonging to an administrator must never be converted to a worker.
    const { data: authList, error: listError } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (listError) return response(500, { error: "Could not check existing authentication accounts." });
    const existingAuth = (authList?.users || []).find((u: any) => String(u.email || "").toLowerCase() === email);
    let authUser: any = null;
    let createdAuthUser = false;
    if (existingAuth) {
      const { data: existingAdmin, error: existingAdminError } = await admin.from("admin_members")
        .select("user_id,is_active").eq("user_id", existingAuth.id).maybeSingle();
      if (existingAdminError) return response(500, { error: "Could not verify the existing account type." });
      if (existingAdmin) return response(409, { error: "This email is already assigned to an administrator account and cannot be provisioned as a worker." });
      // Re-setting an existing account's password is deliberately G.O.-only.
      if (!isOwner) return response(403, { error: "Only LDC G.O. can repair or reset an existing worker login." });
      const updated = await admin.auth.admin.updateUserById(existingAuth.id, {
        password,
        email_confirm: true,
        user_metadata: { ...(existingAuth.user_metadata || {}), username, full_name: fullName },
      });
      if (updated.error || !updated.data?.user) return response(400, { error: updated.error?.message || "Could not update the existing worker login." });
      authUser = updated.data.user;
    } else {
      const created = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { username, full_name: fullName, account_type: "worker" },
      });
      if (created.error || !created.data?.user) return response(400, { error: created.error?.message || "Could not create the worker authentication account." });
      authUser = created.data.user;
      createdAuthUser = true;
    }

    const { data: duplicateEmailWorker, error: duplicateWorkerError } = await admin.from("workers")
      .select("id").eq("email", email).maybeSingle();
    if (duplicateWorkerError) return response(500, { error: "Could not check for an existing worker profile." });
    if (duplicateEmailWorker && duplicateEmailWorker.id !== authUser.id) {
      if (createdAuthUser) await admin.auth.admin.deleteUser(authUser.id);
      return response(409, { error: "This email is already linked to another worker profile. Ask the G.O. to resolve the duplicate before continuing." });
    }

    const dbStatus = statusForDatabase(worker.approval_status ?? worker.status);
    const latitude = worker.latitude === null || worker.latitude === undefined || worker.latitude === "" ? null : Number(worker.latitude);
    const longitude = worker.longitude === null || worker.longitude === undefined || worker.longitude === "" ? null : Number(worker.longitude);
    const hasCoordinatePair = Number.isFinite(latitude) && Number.isFinite(longitude) && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
    const profile: Record<string, unknown> = {
      id: authUser.id,
      username,
      full_name: fullName,
      email,
      phone,
      worker_role_id: roleRow.id,
      department_id: departmentRow.id,
      branch_id: branchId,
      approval_status: dbStatus,
      updated_at: new Date().toISOString(),
    };
    // Only overwrite optional profile fields when a value is supplied. This keeps
    // an existing cloud profile intact when repairing an older browser-only record.
    const optionalFields: Record<string, string> = {
      date_of_birth: str(worker.date_of_birth ?? worker.dateOfBirth, 20),
      marital_status: str(worker.marital_status ?? worker.maritalStatus, 40),
      address: str(worker.address, 500),
      emergency_contact: str(worker.emergency_contact ?? worker.emergencyContact, 120),
      country: str(worker.country, 100),
      state_or_region: str(worker.state ?? worker.state_or_region, 120),
      local_government: str(worker.local_government ?? worker.localGovernment ?? worker.lga, 120),
      town_or_village: str(worker.town ?? worker.town_or_village, 120),
      street_address: str(worker.street ?? worker.street_address, 250),
      postal_code: str(worker.postal_code ?? worker.postalCode, 30),
    };
    for (const [key, value] of Object.entries(optionalFields)) if (value) profile[key] = value;
    if (branchId) profile.branch_id = branchId;
    if (hasCoordinatePair) { profile.latitude = latitude; profile.longitude = longitude; }
    const { data: workerRow, error: profileError } = await admin.from("workers")
      .upsert(profile, { onConflict: "id" }).select("id,worker_code,username,full_name,email,phone,approval_status,worker_role_id,department_id,branch_id").single();
    if (profileError || !workerRow) {
      if (createdAuthUser) await admin.auth.admin.deleteUser(authUser.id);
      return response(400, { error: `Authentication account was prepared, but the worker profile could not be saved: ${profileError?.message || "Unknown database error"}` });
    }

    await admin.from("admin_audit_log").insert({
      actor_id: actorId,
      action: existingAuth ? "worker_login_repaired" : "worker_account_provisioned",
      details: { worker_id: workerRow.id, worker_code: workerRow.worker_code, email, created_auth_user: createdAuthUser },
    });
    return response(200, { success: true, data: { worker: workerRow, created_auth_user: createdAuthUser, repaired_existing_auth_user: !!existingAuth } });
  }

  if (action === "update_profile") {
    if (!canManageWorkers && !canApproveProfileChanges) return response(403, { error: "Only LDC G.O. or an administrator with Manage Workers / Approve Profile Changes permission can edit worker profiles." });
    if (!isUuid(targetId)) return response(400, { error: "A valid worker_id is required." });
    const username = str(body.username, 80);
    const fullName = str(body.full_name, 160);
    const email = str(body.email, 254).toLowerCase();
    const phone = str(body.phone, 32);
    if (username.length < 3 || !fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || phone.length < 7) {
      return response(400, { error: "Enter a valid username, full name, email address, and phone number." });
    }
    const { data: existing, error: existingError } = await admin.from("workers")
      .select("id,username,full_name,email,phone,branch_id").eq("id", targetId).maybeSingle();
    if (existingError || !existing) return response(404, { error: "Worker profile was not found." });
    // Enforce the administrator's assigned branch at the trusted server boundary.
    // The browser-side approval screen performs the same check, but it is not a security boundary.
    const assignedBranchId = actorMembership.assigned_branch_id;
    if (!isOwner && assignedBranchId && existing.branch_id !== assignedBranchId) {
      const { data: activeAssignment, error: assignmentScopeError } = await admin.from("worker_assignments")
        .select("id").eq("worker_id", targetId).eq("branch_id", assignedBranchId).eq("assignment_status", "active").maybeSingle();
      if (assignmentScopeError) return response(500, { error: "Could not verify the worker's assigned branch." });
      if (!activeAssignment) return response(403, { error: "This worker is outside your assigned branch scope." });
    }
    const { data: otherRows, error: duplicateError } = await admin.from("workers")
      .select("id,username,email,phone").neq("id", targetId).limit(5000);
    if (duplicateError) return response(500, { error: "Could not validate duplicate worker details." });
    const duplicate = (otherRows || []).find((row: any) =>
      String(row.username || "").toLowerCase() === username.toLowerCase() ||
      String(row.email || "").toLowerCase() === email ||
      String(row.phone || "").replace(/\s+/g, "") === phone.replace(/\s+/g, "")
    );
    if (duplicate) return response(409, { error: "That username, email, or phone number is already assigned to another worker." });

    const { data: authLookup, error: authLookupError } = await admin.auth.admin.getUserById(targetId);
    if (authLookupError || !authLookup?.user) return response(404, { error: "The worker's Supabase sign-in account was not found." });
    const oldEmail = String(authLookup.user.email || existing.email || "").toLowerCase();
    const authUpdate = await admin.auth.admin.updateUserById(targetId, {
      email,
      email_confirm: true,
      user_metadata: { ...(authLookup.user.user_metadata || {}), username, full_name: fullName },
    });
    if (authUpdate.error) return response(400, { error: `Could not update the worker sign-in email: ${authUpdate.error.message}` });

    const { data: updated, error: updateError } = await admin.from("workers").update({
      username, full_name: fullName, email, phone, updated_at: new Date().toISOString(),
    }).eq("id", targetId).select("id,worker_code,username,full_name,email,phone,approval_status,worker_role_id,department_id,branch_id,updated_at").single();
    if (updateError || !updated) {
      if (email !== oldEmail) await admin.auth.admin.updateUserById(targetId, { email: oldEmail, email_confirm: true });
      return response(400, { error: `The worker profile could not be updated: ${updateError?.message || "Unknown database error"}` });
    }
    await admin.from("admin_audit_log").insert({ actor_id: actorId, action: "worker_profile_updated", details: { worker_id: targetId, username, email } });
    return response(200, { success: true, data: { worker: updated } });
  }

  // Existing worker lifecycle actions remain G.O.-only.
  if (!isOwner) return response(403, { error: "Only LDC G.O. can manage worker lifecycle actions." });
  if (action !== "restore" && !isUuid(targetId)) return response(400, { error: "A valid worker_id is required." });

  let result: unknown = null;
  let auditAction = "";
  let auditDetails: Record<string, unknown> = {};

  if (action === "set_status") {
    const status = body.status;
    if (typeof status !== "string" || !allowedStatuses.has(status)) return response(400, { error: "Unsupported worker status." });
    const { data: worker, error: workerError } = await admin.from("workers").select("id,approval_status,archived_at").eq("id", targetId).maybeSingle();
    if (workerError || !worker || worker.archived_at) return response(404, { error: "Active worker was not found." });
    const { data, error } = await caller.from("workers").update({ approval_status: status, updated_at: new Date().toISOString() }).eq("id", targetId).select().single();
    if (error) return response(400, { error: error.message });
    result = data;
    // Keep the official Google mailbox aligned with the staff lifecycle. Workspace
    // errors are recorded as a warning; they never roll back the worker status change.
    let mailboxSync: Record<string, unknown> | null = null;
    try {
      const { data: emailAccount } = await admin.from("staff_email_accounts").select("provider_user_id,status").eq("user_id", targetId).maybeSingle();
      const emailAction = status === "active"
        ? (emailAccount?.provider_user_id && emailAccount.status === "suspended" ? "restore" : emailAccount?.provider_user_id && emailAccount.status === "active" ? null : "provision")
        : ["suspended","inactive","retired","sacked","resigned","terminated","under_review"].includes(status) ? "suspend" : null;
      if (emailAction) {
        const syncResponse = await fetch(`${url}/functions/v1/ldc-work-email`, { method: "POST", headers: { Authorization: authorization, apikey: anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ action: emailAction, user_id: targetId }) });
        const syncPayload = await syncResponse.json().catch(() => ({}));
        mailboxSync = { action: emailAction, success: syncResponse.ok, message: syncPayload.error || syncPayload.message || null };
      }
    } catch (syncError) { mailboxSync = { success: false, message: syncError instanceof Error ? syncError.message : String(syncError) }; }
    let staffNotice: Record<string, unknown> | null = null;
    try {
      const noticeResponse = await fetch(`${url}/functions/v1/ldc-work-email`, { method: "POST", headers: { Authorization: authorization, apikey: anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ action: "send_user_notice", user_id: targetId, title: "LDC worker account status update", message: `Your LDC worker account status has been changed to: ${status}.\n${body.reason ? `Reason: ${String(body.reason).slice(0, 1000)}\n` : ""}Please contact church administration if you need clarification.\n\nThe Latter Day Church of Jesus Christ`, source_type: "worker_status_change", source_id: `${targetId}:${status}:${new Date().toISOString().slice(0,10)}` }) });
      const noticePayload = await noticeResponse.json().catch(() => ({}));
      staffNotice = { success: noticeResponse.ok, queued: noticePayload.newly_queued || 0, message: noticePayload.error || null };
    } catch (noticeError) { staffNotice = { success: false, message: noticeError instanceof Error ? noticeError.message : String(noticeError) }; }
    result = { worker: data, work_email_sync: mailboxSync, email_notice: staffNotice };
    auditAction = "worker_status_changed";
    auditDetails = { worker_id: targetId, previous_status: worker.approval_status, new_status: status, reason: body.reason ?? null, work_email_sync: mailboxSync, email_notice: staffNotice };
  } else if (action === "reassign") {
    const changes: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.worker_role_id !== undefined) {
      if (body.worker_role_id !== null && !isUuid(body.worker_role_id)) return response(400, { error: "worker_role_id must be a UUID or null." });
      changes.worker_role_id = body.worker_role_id;
    }
    if (body.department_id !== undefined) {
      if (body.department_id !== null && !isUuid(body.department_id)) return response(400, { error: "department_id must be a UUID or null." });
      changes.department_id = body.department_id;
    }
    if (body.branch_id !== undefined) {
      if (body.branch_id !== null && !isUuid(body.branch_id)) return response(400, { error: "branch_id must be a UUID or null." });
      changes.branch_id = body.branch_id;
    }
    if (Object.keys(changes).length === 1) return response(400, { error: "No reassignment fields were provided." });
    const { data, error } = await caller.from("workers").update(changes).eq("id", targetId).is("archived_at", null).select().single();
    if (error) return response(400, { error: error.message });
    result = data;
    auditAction = "worker_reassigned";
    auditDetails = { worker_id: targetId, changes };
  } else if (action === "archive") {
    const { data: worker, error: workerError } = await admin.from("workers").select("*").eq("id", targetId).is("archived_at", null).maybeSingle();
    if (workerError || !worker) return response(404, { error: "Worker was not found or is already archived." });
    const { data: membership, error: membershipError } = await admin.from("admin_members").select("user_id,is_owner,is_active").eq("user_id", targetId).eq("is_active", true).maybeSingle();
    if (membershipError) return response(500, { error: "Could not verify administrator appointment." });
    if (membership) return response(409, { error: "Remove this person's administrator appointment before archiving the worker account." });
    const now = new Date().toISOString();
    const { data: archive, error: archiveError } = await admin.from("deleted_workers_archive").insert({
      original_worker_id: targetId,
      worker_snapshot: worker,
      deletion_reason: typeof body.reason === "string" ? body.reason.slice(0, 1000) : null,
      deleted_by: actorId,
      deleted_at: now,
    }).select().single();
    if (archiveError || !archive) return response(500, { error: "Could not create the deleted-worker archive record." });
    const { error: banError } = await admin.auth.admin.updateUserById(targetId, { ban_duration: "876000h" });
    if (banError) {
      await admin.from("deleted_workers_archive").delete().eq("id", archive.id);
      return response(500, { error: "Archive was rolled back because the account could not be blocked." });
    }
    const { data, error } = await caller.from("workers").update({ archived_at: now, archived_by: actorId, approval_status: "inactive" }).eq("id", targetId).select().single();
    if (error) {
      await admin.auth.admin.updateUserById(targetId, { ban_duration: "none" });
      await admin.from("deleted_workers_archive").delete().eq("id", archive.id);
      return response(500, { error: "Archive operation was rolled back because the worker profile could not be updated." });
    }
    result = { archive_id: archive.id, worker: data };
    auditAction = "worker_archived";
    auditDetails = { worker_id: targetId, archive_id: archive.id, reason: body.reason ?? null };
  } else if (action === "restore") {
    if (!isUuid(body.archive_id)) return response(400, { error: "A valid archive_id is required." });
    const { data: archive, error: archiveError } = await admin.from("deleted_workers_archive").select("*").eq("id", body.archive_id).is("restored_at", null).maybeSingle();
    if (archiveError || !archive || !isUuid(archive.original_worker_id)) return response(404, { error: "Unrestored archive entry was not found." });
    const { error: unbanError } = await admin.auth.admin.updateUserById(archive.original_worker_id, { ban_duration: "none" });
    if (unbanError) return response(500, { error: "The account could not be reactivated in Supabase Auth." });
    const { data: worker, error: workerError } = await caller.from("workers").update({ archived_at: null, archived_by: null, approval_status: "active", updated_at: new Date().toISOString() }).eq("id", archive.original_worker_id).select().single();
    if (workerError) return response(500, { error: "Account unblocked, but worker profile could not be restored. Contact the database administrator." });
    await admin.from("deleted_workers_archive").update({ restored_at: new Date().toISOString(), restored_by: actorId }).eq("id", archive.id);
    result = worker;
    auditAction = "worker_restored";
    auditDetails = { worker_id: archive.original_worker_id, archive_id: archive.id };
  } else if (action === "permanently_delete") {
    if (!isUuid(body.archive_id)) return response(400, { error: "A valid archive_id is required." });
    const { data: archive, error: archiveError } = await admin.from("deleted_workers_archive").select("id,original_worker_id,restored_at").eq("id", body.archive_id).maybeSingle();
    if (archiveError || !archive) return response(404, { error: "Archive entry was not found." });
    if (!archive.restored_at) {
      const { error: authDeleteError } = await admin.auth.admin.deleteUser(archive.original_worker_id);
      if (authDeleteError) return response(500, { error: "The user could not be permanently deleted from Supabase Auth." });
    }
    const { error } = await admin.from("deleted_workers_archive").delete().eq("id", archive.id);
    if (error) return response(500, { error: "The user was deleted but the archive entry could not be removed." });
    result = { permanently_deleted: true, archive_id: archive.id };
    auditAction = "worker_permanently_deleted";
    auditDetails = { archive_id: archive.id, worker_id: archive.original_worker_id };
  } else {
    return response(400, { error: "Unsupported action." });
  }

  if (["worker_archived", "worker_restored"].includes(auditAction)) {
    const lifecycleUserId = auditAction === "worker_archived" ? targetId : (result as any)?.id || (result as any)?.worker?.id;
    if (isUuid(lifecycleUserId)) {
      try {
        const emailAction = auditAction === "worker_archived" ? "suspend" : "restore";
        const syncResponse = await fetch(`${url}/functions/v1/ldc-work-email`, { method: "POST", headers: { Authorization: authorization, apikey: anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ action: emailAction, user_id: lifecycleUserId }) });
        const syncPayload = await syncResponse.json().catch(() => ({}));
        (auditDetails as any).work_email_sync = { success: syncResponse.ok, action: emailAction, message: syncPayload.error || null };
      } catch (syncError) { (auditDetails as any).work_email_sync = { success: false, message: syncError instanceof Error ? syncError.message : String(syncError) }; }
    }
  }
  const { error: auditError } = await admin.from("admin_audit_log").insert({ actor_id: actorId, action: auditAction, details: auditDetails });
  if (auditError) return response(500, { error: "The operation completed, but its audit event could not be recorded." });
  return response(200, { success: true, data: result });
});
