// Admin Owner 1-only worker lifecycle endpoint.
// Actions: set_status, reassign, archive, restore, permanently_delete.
// Deploy: supabase functions deploy worker-admin-management
// Never expose SUPABASE_SERVICE_ROLE_KEY to the browser.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const allowedStatuses = new Set(["active", "suspended", "inactive", "transferred", "retired", "sacked", "resigned", "terminated", "on_leave", "under_review"]);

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

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");
  if (!url || !anonKey || !serviceKey) return response(500, { error: "Supabase function secrets are not configured." });
  if (!authorization?.startsWith("Bearer ")) return response(401, { error: "A signed-in owner session is required." });

  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return response(401, { error: "Session is invalid or expired." });
  const actorId = authData.user.id;

  const { data: owner, error: ownerError } = await admin.from("admin_members")
    .select("user_id,is_owner,is_active").eq("user_id", actorId).eq("is_owner", true).eq("is_active", true).maybeSingle();
  if (ownerError || !owner) return response(403, { error: "Only Admin Owner 1 can manage worker lifecycle actions." });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return response(400, { error: "Request body must be valid JSON." }); }
  const action = body.action;
  const targetId = body.worker_id;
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
    auditAction = "worker_status_changed";
    auditDetails = { worker_id: targetId, previous_status: worker.approval_status, new_status: status, reason: body.reason ?? null };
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
      if (authDeleteError) return response(500, { error: "The account could not be permanently deleted from Supabase Auth." });
    }
    const { error } = await admin.from("deleted_workers_archive").delete().eq("id", archive.id);
    if (error) return response(500, { error: "The user was deleted but the archive entry could not be removed." });
    result = { permanently_deleted: true, archive_id: archive.id };
    auditAction = "worker_permanently_deleted";
    auditDetails = { archive_id: archive.id, worker_id: archive.original_worker_id };
  } else {
    return response(400, { error: "Unsupported action." });
  }

  const { error: auditError } = await admin.from("admin_audit_log").insert({ actor_id: actorId, action: auditAction, details: auditDetails });
  if (auditError) return response(500, { error: "The operation completed, but its audit event could not be recorded." });
  return response(200, { success: true, data: result });
});
