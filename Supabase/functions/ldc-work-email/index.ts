// LDC Official Staff Email Provisioner — Google Workspace Directory + Gmail API.
// Required secrets are documented in LDC-STAFF-EMAIL-SETUP.md.
// Service-account credentials are server-side only and must never be placed in browser code.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ldc-internal-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DOMAIN = (Deno.env.get("LDC_EMAIL_DOMAIN") || "latterdaychurch.com").toLowerCase().replace(/^@/, "");
const DIRECTORY_SCOPE = "https://www.googleapis.com/auth/admin.directory.user";
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const encoder = new TextEncoder();
let cachedToken: { value: string; expiresAt: number } | null = null;

function response(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function str(v: unknown, max = 400): string { return String(v ?? "").trim().slice(0, max); }
function isUuid(v: unknown): v is string { return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v); }
function isEmail(v: string): boolean { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && !/[\r\n]/.test(v); }
function b64url(bytes: Uint8Array): string {
  let binary = ""; for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function jsonB64(value: unknown): string { return b64url(encoder.encode(JSON.stringify(value))); }
function pemBytes(pem: string): ArrayBuffer {
  const clean = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(clean); const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
async function googleAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  const rawService = Deno.env.get("GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON");
  const adminEmail = str(Deno.env.get("GOOGLE_WORKSPACE_ADMIN_EMAIL"), 254).toLowerCase();
  if (!rawService || !adminEmail || !isEmail(adminEmail)) throw new Error("Google Workspace service-account secrets are not configured.");
  let account: any;
  try { account = JSON.parse(rawService); } catch { throw new Error("GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON is not valid JSON."); }
  if (!account.client_email || !account.private_key) throw new Error("Google service-account JSON must contain client_email and private_key.");
  const tokenUri = account.token_uri || "https://oauth2.googleapis.com/token";
  const now = Math.floor(Date.now() / 1000);
  const header = jsonB64({ alg: "RS256", typ: "JWT" });
  const claim = jsonB64({
    iss: account.client_email,
    sub: adminEmail,
    scope: `${DIRECTORY_SCOPE} ${GMAIL_SCOPE}`,
    aud: tokenUri,
    iat: now,
    exp: now + 3600,
  });
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey("pkcs8", pemBytes(String(account.private_key).replace(/\\n/g, "\n")),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(signingInput)));
  const assertion = `${signingInput}.${b64url(signature)}`;
  const tokenResponse = await fetch(tokenUri, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  const tokenData: any = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokenData.access_token) throw new Error(`Google OAuth token exchange failed: ${tokenData.error_description || tokenData.error || tokenResponse.status}`);
  cachedToken = { value: tokenData.access_token, expiresAt: Date.now() + Number(tokenData.expires_in || 3600) * 1000 };
  return tokenData.access_token;
}
async function googleApi(path: string, init: RequestInit = {}): Promise<any> {
  const token = await googleAccessToken();
  const headers = new Headers(init.headers || {}); headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(`https://admin.googleapis.com${path}`, { ...init, headers });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Workspace API ${res.status}: ${data.error?.message || data.error_description || res.statusText}`);
  return data;
}
function makePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_";
  const bytes = new Uint8Array(24); crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, b => alphabet[b % alphabet.length]);
  chars[0] = "A"; chars[1] = "a"; chars[2] = "7"; chars[3] = "!";
  return chars.join("");
}
function splitName(value: string): { givenName: string; familyName: string } {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { givenName: "LDC", familyName: "Staff" };
  if (parts.length === 1) return { givenName: parts[0], familyName: "Staff" };
  return { givenName: parts[0], familyName: parts.slice(1).join(" ") };
}
function htmlEscape(v: string): string { return v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)); }
async function sendActivationEmail(to: string, name: string, email: string, password: string): Promise<void> {
  const sender = str(Deno.env.get("GOOGLE_WORKSPACE_ADMIN_EMAIL"), 254).toLowerCase();
  if (!isEmail(to) || !isEmail(sender)) throw new Error("A valid personal delivery email and Workspace sender are required.");
  const safeName = htmlEscape(name);
  const subject = "Your official LDC work email account";
  const text = `Hello ${name},\n\nThe Latter Day Church of Jesus Christ has created your official work email account.\n\nWork email: ${email}\nTemporary password: ${password}\n\nSign in at https://mail.google.com/ using the work email above. Google will require you to change the temporary password at first sign-in.\n\nYou can add the same Google account to the Gmail app on Android or iPhone. For Microsoft Outlook or Apple Mail, use the Google sign-in/OAuth option. Do not share your password.\n\nLDC Administration`;
  const html = `<p>Hello ${safeName},</p><p>The Latter Day Church of Jesus Christ has created your official work email account.</p><p><b>Work email:</b> ${htmlEscape(email)}<br><b>Temporary password:</b> ${htmlEscape(password)}</p><p>Sign in at <a href="https://mail.google.com/">Gmail</a>. Google will require you to change this temporary password at first sign-in.</p><p>Add the same Google account to the Gmail app on Android or iPhone. For Microsoft Outlook or Apple Mail, select Google sign-in. Never share your password.</p><p>LDC Administration</p>`;
  const mime = [
    `From: The Latter Day Church of Jesus Christ <${sender}>`, `To: ${to}`,
    `Subject: ${subject}`, "MIME-Version: 1.0", "Content-Type: multipart/alternative; boundary=ldc-email-boundary", "",
    "--ldc-email-boundary", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: 8bit", "", text,
    "--ldc-email-boundary", "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: 8bit", "", html,
    "--ldc-email-boundary--", "",
  ].join("\r\n");
  const raw = b64url(encoder.encode(mime));
  const token = await googleAccessToken();
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw }),
  });
  const result: any = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Activation email could not be delivered: ${result.error?.message || response.statusText}`);
}
function logEvent(admin: any, data: Record<string, unknown>) {
  return admin.from("staff_email_events").insert(data).then(() => undefined).catch(() => undefined);
}
async function provisionOne(admin: any, account: any, actorId: string): Promise<Record<string, unknown>> {
  const { data: workerProfile, error: workerLookupError } = await admin.from("workers")
    .select("approval_status,archived_at").eq("id", account.user_id).maybeSingle();
  if (workerLookupError) throw new Error(`Could not verify worker approval before mailbox creation: ${workerLookupError.message}`);
  if (workerProfile && (workerProfile.approval_status !== "active" || workerProfile.archived_at)) {
    throw new Error("LDC_PENDING_APPROVAL: The work email is reserved, but the real mailbox will be created only after the worker is approved and active.");
  }
  const workEmail = String(account.work_email || "").toLowerCase();
  const alternate = String(account.alternate_email || "").toLowerCase();
  if (!workEmail.endsWith(`@${DOMAIN}`)) throw new Error(`Generated email domain does not match configured domain ${DOMAIN}. Re-run the migration only after reviewing the email domain setting.`);
  if (!isEmail(alternate)) throw new Error("No valid personal email is recorded for activation delivery. Update the worker's personal contact email first.");
  const password = makePassword();
  const name = splitName(String(account.display_name || "LDC Staff"));
  const orgUnitPath = str(Deno.env.get("GOOGLE_WORKSPACE_ORG_UNIT_PATH"), 200) || "/";
  let remote: any;
  try {
    remote = await googleApi("/admin/directory/v1/users?fields=id,primaryEmail,creationTime,isSuspended", {
      method: "POST", body: JSON.stringify({
        primaryEmail: workEmail,
        name,
        password,
        changePasswordAtNextLogin: true,
        suspended: false,
        orgUnitPath,
        includeInGlobalAddressList: true,
      }),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!message.includes("Google Workspace API 409")) throw err;
    // Never take over a pre-existing Workspace identity unless this exact LDC record
    // already stores the provider ID from an earlier successful create operation.
    if (!account.provider_user_id) throw new Error(`Google Workspace already contains ${workEmail}, but LDC has no matching provider record. No existing mailbox was changed. Ask LDC G.O. to verify the collision in Google Admin Console.`);
    remote = await googleApi(`/admin/directory/v1/users/${encodeURIComponent(workEmail)}?fields=id,primaryEmail,isSuspended`, { method: "GET" });
    if (String(remote.id) !== String(account.provider_user_id)) {
      throw new Error(`Workspace identity verification failed for ${workEmail}. No existing mailbox was changed.`);
    }
    await googleApi(`/admin/directory/v1/users/${encodeURIComponent(workEmail)}`, {
      method: "PATCH", body: JSON.stringify({ password, changePasswordAtNextLogin: true, suspended: false }),
    });
  }
  await admin.from("staff_email_accounts").update({
    provider_user_id: remote.id || workEmail, status: "pending_provision", last_error: null,
    updated_at: new Date().toISOString(), updated_by: actorId,
  }).eq("user_id", account.user_id);
  try {
    await sendActivationEmail(alternate, String(account.display_name || "LDC Staff"), workEmail, password);
  } catch (deliveryError) {
    const reason = deliveryError instanceof Error ? deliveryError.message : String(deliveryError);
    await admin.from("staff_email_accounts").update({ status: "delivery_failed", last_error: reason, updated_at: new Date().toISOString(), updated_by: actorId }).eq("user_id", account.user_id);
    await logEvent(admin, { user_id: account.user_id, work_email: workEmail, event_type: "mailbox_provisioned_activation_delivery_failed", outcome: "failure", details: { error: reason }, actor_id: actorId });
    throw new Error(`The mailbox exists, but the activation message was not delivered. Use Retry activation to issue a fresh temporary password. ${reason}`);
  }
  const { data: updated, error } = await admin.from("staff_email_accounts").update({
    provider_user_id: remote.id || workEmail, status: "active", last_error: null,
    provisioned_at: new Date().toISOString(), updated_at: new Date().toISOString(), updated_by: actorId,
  }).eq("user_id", account.user_id).select("user_id,staff_number,work_email,status,account_type,provisioned_at").single();
  if (error) throw new Error(`Mailbox was created and activation sent, but LDC status could not be updated: ${error.message}`);
  await logEvent(admin, { user_id: account.user_id, work_email: workEmail, event_type: "mailbox_provisioned", outcome: "success", details: { provider: "google_workspace" }, actor_id: actorId });
  return updated;
}


function safeHeader(value: string): string { return value.replace(/[\r\n]+/g, " ").slice(0, 180); }
function base64Text(value: string): string {
  const bytes = encoder.encode(value); let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
async function sendNoticeEmail(to: string, subject: string, message: string): Promise<void> {
  const sender = str(Deno.env.get("GOOGLE_WORKSPACE_ADMIN_EMAIL"), 254).toLowerCase();
  if (!isEmail(to) || !isEmail(sender)) throw new Error("A valid recipient and configured Workspace sender are required.");
  const safeSubject = safeHeader(subject || "Official LDC notice");
  const mime = [
    `From: The Latter Day Church of Jesus Christ <${sender}>`, `To: ${to}`,
    `Subject: =?UTF-8?B?${base64Text(safeSubject)}?=`, "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    base64Text(message || "You have a new official LDC notification."), "",
  ].join("\r\n");
  const raw = b64url(encoder.encode(mime));
  const token = await googleAccessToken();
  const sent = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });
  const result: any = await sent.json().catch(() => ({}));
  if (!sent.ok) throw new Error(`Gmail delivery failed: ${result.error?.message || sent.statusText}`);
}
function workspaceConfigured(): boolean {
  return !!Deno.env.get("GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON") && !!Deno.env.get("GOOGLE_WORKSPACE_ADMIN_EMAIL");
}
async function queueMessages(admin: any, recipients: any[], subject: string, message: string, sourceType: string, sourceId: string): Promise<number> {
  const rows = recipients.filter(r => isEmail(String(r.recipient_email || ""))).map(r => ({
    user_id: r.user_id, recipient_email: String(r.recipient_email).toLowerCase(), subject: safeHeader(subject),
    message_text: message.slice(0, 12000), source_type: sourceType, source_id: sourceId,
    dedupe_key: `${sourceType}:${sourceId}:${r.user_id}`,
  }));
  if (!rows.length) return 0;
  const { data, error } = await admin.from("staff_email_outbox").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true }).select("id");
  if (error) throw new Error(`Could not queue official email notices: ${error.message}`);
  return (data || []).length;
}
async function resolveNoticeRecipients(admin: any, audience: string, branchId: string | null): Promise<any[]> {
  const [{ data: workerRows, error: workerError }, { data: adminRows, error: adminError }, { data: emailRows, error: emailError }] = await Promise.all([
    admin.from("workers").select("id,branch_id").eq("approval_status", "active").is("archived_at", null).limit(5000),
    admin.from("admin_members").select("user_id,assigned_branch_id,is_owner").eq("is_active", true).limit(2000),
    admin.from("staff_email_accounts").select("user_id,work_email,alternate_email,status,account_type").limit(7000),
  ]);
  if (workerError || adminError || emailError) throw new Error(`Could not resolve LDC email recipients: ${workerError?.message || adminError?.message || emailError?.message}`);
  const eligible = new Set<string>();
  if (audience !== "admins") for (const row of workerRows || []) if (!branchId || row.branch_id === branchId) eligible.add(row.id);
  if (audience !== "workers") for (const row of adminRows || []) {
    if (!branchId || row.is_owner || row.assigned_branch_id === branchId) eligible.add(row.user_id);
  }
  const rows = (emailRows || []).filter((row: any) => eligible.has(row.user_id));
  return rows.map((row: any) => ({
    user_id: row.user_id,
    recipient_email: row.status === "active" ? row.work_email : (row.alternate_email || ""),
  })).filter((row: any) => isEmail(String(row.recipient_email || "")));
}
async function dispatchOutbox(admin: any, limit = 100): Promise<{ sent: number; failed: number; remaining: number }> {
  if (!workspaceConfigured()) {
    const { count } = await admin.from("staff_email_outbox").select("id", { count: "exact", head: true }).eq("status", "queued");
    return { sent: 0, failed: 0, remaining: Number(count || 0) };
  }
  const { data: queued, error } = await admin.from("staff_email_outbox").select("id,user_id,recipient_email,subject,message_text,source_type,source_id,attempts").eq("status", "queued").order("created_at", { ascending: true }).limit(limit);
  if (error) throw new Error(`Could not read the email outbox: ${error.message}`);
  let sent = 0, failed = 0;
  for (const row of queued || []) {
    try {
      await sendNoticeEmail(row.recipient_email, row.subject, row.message_text);
      const { error: updateError } = await admin.from("staff_email_outbox").update({ status: "sent", attempts: Number(row.attempts || 0) + 1, sent_at: new Date().toISOString(), last_error: null }).eq("id", row.id);
      if (updateError) throw new Error(`Message sent but queue status could not be saved: ${updateError.message}`);
      await logEvent(admin, { user_id: row.user_id, event_type: "official_notice_sent", outcome: "success", details: { source_type: row.source_type, source_id: row.source_id }, actor_id: null });
      sent++;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await admin.from("staff_email_outbox").update({ status: "failed", attempts: Number(row.attempts || 0) + 1, last_error: reason }).eq("id", row.id);
      await logEvent(admin, { user_id: row.user_id, event_type: "official_notice_failed", outcome: "failure", details: { source_type: row.source_type, source_id: row.source_id, error: reason }, actor_id: null });
      failed++;
    }
  }
  const { count } = await admin.from("staff_email_outbox").select("id", { count: "exact", head: true }).eq("status", "queued");
  return { sent, failed, remaining: Number(count || 0) };
}
function lagosDatePlus(days: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()).split("-").map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}
async function queueThreeDayEventReminders(admin: any): Promise<number> {
  const reminderDate = lagosDatePlus(3);
  const { data: events, error } = await admin.from("church_events_calendar")
    .select("id,title,description,start_date,start_time,venue,audience").eq("status", "published").eq("start_date", reminderDate).limit(300);
  if (error) throw new Error(`Could not load upcoming church events: ${error.message}`);
  let queued = 0;
  const recipients = (events || []).length ? await resolveNoticeRecipients(admin, "all", null) : [];
  for (const event of events || []) {
    const detail = [
      `This is an automatic three-day reminder for a published church event.`,
      `Event: ${event.title}`, `Date: ${event.start_date}`, event.start_time ? `Time: ${event.start_time}` : "",
      event.venue ? `Venue: ${event.venue}` : "", event.description ? `Details: ${event.description}` : "",
      "Please check your LDC dashboard for the complete event information.", "The Latter Day Church of Jesus Christ",
    ].filter(Boolean).join("\n");
    queued += await queueMessages(admin, recipients, `Reminder in 3 days: ${event.title}`, detail, "church_event_three_day_reminder", String(event.id));
  }
  return queued;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response(405, { error: "Method not allowed" });
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");
  if (!supabaseUrl || !anonKey || !serviceKey) return response(500, { error: "Supabase function secrets are not configured." });
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  let body: any; try { body = await req.json(); } catch { return response(400, { error: "Request body must be valid JSON." }); }
  const action = str(body.action, 40);
  // Scheduled worker uses the service-role gateway JWT plus an independent secret.
  // No public client can invoke the cron path using a normal user session.
  if (action === "cron_dispatch") {
    const expected = Deno.env.get("LDC_EMAIL_INTERNAL_SECRET");
    if (!expected || req.headers.get("x-ldc-internal-secret") !== expected || authorization !== `Bearer ${serviceKey}`) return response(401, { error: "Internal scheduler authentication failed." });
    try {
      const queued = await queueThreeDayEventReminders(admin);
      const delivery = await dispatchOutbox(admin, 100);
      return response(200, { success: true, reminder_messages_queued: queued, ...delivery, workspace_configured: workspaceConfigured() });
    } catch (err) { return response(500, { error: err instanceof Error ? err.message : String(err) }); }
  }
  if (!authorization?.startsWith("Bearer ")) return response(401, { error: "A signed-in LDC session is required." });
  const caller = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await caller.auth.getUser();
  if (authError || !authData.user) return response(401, { error: "Session is invalid or expired." });
  const actorId = authData.user.id;
  const { data: membership, error: membershipError } = await admin.from("admin_members")
    .select("user_id,is_owner,is_active,admin_role_id").eq("user_id", actorId).maybeSingle();
  if (membershipError || !membership?.is_active) return response(403, { error: "An active LDC administrator account is required." });
  const owner = membership.is_owner === true;
  let permissions: string[] = [];
  if (!owner) {
    const roleIds = new Set<string>();
    if (isUuid(membership.admin_role_id)) roleIds.add(membership.admin_role_id);
    const { data: assignments, error: assignmentError } = await admin.from("admin_role_assignments").select("role_id").eq("admin_user_id", actorId);
    if (assignmentError) return response(500, { error: "Could not verify assigned administrator roles." });
    for (const assignment of assignments || []) if (isUuid(assignment.role_id)) roleIds.add(assignment.role_id);
    if (roleIds.size) {
      const { data: roles, error } = await admin.from("admin_roles").select("permissions").in("id", [...roleIds]);
      if (error) return response(500, { error: "Could not verify administrator permissions." });
      permissions = (roles || []).flatMap((role: any) => Array.isArray(role.permissions) ? role.permissions : []);
    }
  }
  const canProvision = owner || permissions.includes("create_workers") || permissions.includes("manage_workers");
  if (action === "provision") {
    if (!canProvision) return response(403, { error: "You do not have permission to provision LDC staff email accounts." });
    if (!isUuid(body.user_id)) return response(400, { error: "A valid user_id is required." });
    const { data: account, error } = await admin.from("staff_email_accounts").select("*").eq("user_id", body.user_id).maybeSingle();
    if (error || !account) return response(404, { error: "The staff email identity does not exist. Apply the staff email database migration first." });
    const { data: workerProfile, error: workerLookupError } = await admin.from("workers").select("approval_status,archived_at").eq("id", body.user_id).maybeSingle();
    if (workerLookupError) return response(500, { error: `Could not verify staff approval status: ${workerLookupError.message}` });
    if (workerProfile && (workerProfile.approval_status !== "active" || workerProfile.archived_at)) {
      await admin.from("staff_email_accounts").update({ status: "pending_approval", updated_at: new Date().toISOString(), updated_by: actorId }).eq("user_id", body.user_id);
      return response(200, { success: true, status: "pending_approval", work_email: account.work_email, message: "The official LDC email address is reserved. Google Workspace mailbox creation will run after the worker is approved and activated." });
    }
    if (account.status === "active" && account.provider_user_id) {
      return response(200, { success: true, status: "active", work_email: account.work_email, data: account, message: "This staff member already has an active official LDC mailbox." });
    }
    if (!Deno.env.get("GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON") || !Deno.env.get("GOOGLE_WORKSPACE_ADMIN_EMAIL")) {
      await admin.from("staff_email_accounts").update({ status: "pending_configuration", updated_at: new Date().toISOString(), updated_by: actorId }).eq("user_id", body.user_id);
      return response(200, { success: true, status: "pending_configuration", work_email: account.work_email, message: "The official email address has been assigned. Configure Google Workspace service-account secrets to create the real Gmail mailbox." });
    }
    try { const result = await provisionOne(admin, account, actorId); return response(200, { success: true, data: result }); }
    catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      await admin.from("staff_email_accounts").update({ status: reason.includes("mailbox exists") ? "delivery_failed" : "failed", last_error: reason, updated_at: new Date().toISOString(), updated_by: actorId }).eq("user_id", account.user_id);
      await logEvent(admin, { user_id: account.user_id, work_email: account.work_email, event_type: "mailbox_provision_failed", outcome: "failure", details: { error: reason }, actor_id: actorId });
      return response(502, { error: reason, work_email: account.work_email });
    }
  }
  if (action === "send_notice") {
    const sourceType = str(body.source_type, 80) || "church_announcement";
    const isEventNotice = sourceType === "church_event_published" || sourceType === "church_event_three_day_reminder";
    const canSendAnnouncement = owner || permissions.includes("manage_announcements");
    const canSendEvent = owner || permissions.includes("publish_events_calendar") || permissions.includes("manage_events_calendar");
    if (!(isEventNotice ? canSendEvent : canSendAnnouncement)) return response(403, { error: "You do not have permission to send this official church notice." });
    const title = str(body.title, 180); const message = str(body.message, 12000);
    if (!title || !message) return response(400, { error: "A notice title and message are required." });
    const audience = ["all", "workers", "admins"].includes(body.audience) ? body.audience : "all";
    const branchId = body.branch_id ? str(body.branch_id, 60) : null;
    if (branchId && !isUuid(branchId)) return response(400, { error: "branch_id must be a valid church branch UUID." });
    const sourceId = str(body.source_id, 120) || crypto.randomUUID();
    try {
      const recipients = await resolveNoticeRecipients(admin, audience, branchId);
      const queued = await queueMessages(admin, recipients, title, message, sourceType, sourceId);
      const delivery = await dispatchOutbox(admin, 100);
      return response(200, { success: true, recipients: recipients.length, newly_queued: queued, ...delivery, workspace_configured: workspaceConfigured() });
    } catch (err) { return response(500, { error: err instanceof Error ? err.message : String(err) }); }
  }
  if (action === "send_user_notice") {
    if (!owner) return response(403, { error: "Only LDC G.O can send individual HR and staff decision notices." });
    if (!isUuid(body.user_id)) return response(400, { error: "A valid user_id is required." });
    const title = str(body.title, 180), message = str(body.message, 12000);
    if (!title || !message) return response(400, { error: "A notice title and message are required." });
    const { data: account, error } = await admin.from("staff_email_accounts").select("user_id,work_email,alternate_email,status").eq("user_id", body.user_id).maybeSingle();
    if (error || !account) return response(404, { error: "The staff email identity was not found." });
    const destination = account.status === "active" ? account.work_email : account.alternate_email;
    if (!isEmail(String(destination || ""))) return response(409, { error: "No usable work or personal contact email is recorded for this staff member." });
    try {
      const queued = await queueMessages(admin, [{ user_id: account.user_id, recipient_email: destination }], title, message, str(body.source_type, 80) || "staff_decision", str(body.source_id, 120) || crypto.randomUUID());
      const delivery = await dispatchOutbox(admin, 100);
      return response(200, { success: true, newly_queued: queued, ...delivery, workspace_configured: workspaceConfigured() });
    } catch (err) { return response(500, { error: err instanceof Error ? err.message : String(err) }); }
  }
  if (!owner) return response(403, { error: "Only LDC G.O can view the complete email directory or manage existing mailboxes." });

  if (action === "list") {
    const { data, error } = await admin.from("staff_email_accounts").select("id,user_id,staff_number,email_local_part,work_email,display_name,alternate_email,account_type,status,last_error,created_at,provisioned_at,suspended_at").order("staff_number", { ascending: true }).limit(5000);
    if (error) return response(500, { error: `Could not load staff email directory: ${error.message}` });
    return response(200, { success: true, accounts: data || [], domain: DOMAIN, configured: !!Deno.env.get("GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON") && !!Deno.env.get("GOOGLE_WORKSPACE_ADMIN_EMAIL") });
  }
  if (action === "bulk_provision") {
    const { data: rows, error } = await admin.from("staff_email_accounts").select("*").in("status", ["pending_configuration", "pending_provision", "failed", "delivery_failed"]).order("staff_number", { ascending: true }).limit(20);
    if (error) return response(500, { error: error.message });
    const results: Array<Record<string, unknown>> = [];
    for (const account of rows || []) {
      try { results.push({ work_email: account.work_email, status: "active", data: await provisionOne(admin, account, actorId) }); }
      catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        results.push({ work_email: account.work_email, status: message.startsWith("LDC_PENDING_APPROVAL:") ? "pending_approval" : "failed", error: message.replace(/^LDC_PENDING_APPROVAL:\s*/, "") });
      }
    }
    return response(200, { success: true, processed: results.length, results, note: "Bulk processing is limited to 20 accounts per request to respect Google Workspace API quotas." });
  }
  if (["suspend", "restore"].includes(action)) {
    if (!isUuid(body.user_id)) return response(400, { error: "A valid user_id is required." });
    const { data: account, error } = await admin.from("staff_email_accounts").select("*").eq("user_id", body.user_id).maybeSingle();
    if (error || !account) return response(404, { error: "Staff email account was not found." });
    if (!Deno.env.get("GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON") || !Deno.env.get("GOOGLE_WORKSPACE_ADMIN_EMAIL")) return response(409, { error: "Google Workspace is not configured yet. The account remains in LDC only." });
    try {
      await googleApi(`/admin/directory/v1/users/${encodeURIComponent(account.work_email)}`, { method: "PATCH", body: JSON.stringify({ suspended: action === "suspend" }) });
      const now = new Date().toISOString();
      const patch = action === "suspend" ? { status: "suspended", suspended_at: now } : { status: "active", suspended_at: null };
      const { data, error: updateError } = await admin.from("staff_email_accounts").update({ ...patch, last_error: null, updated_at: now, updated_by: actorId }).eq("user_id", body.user_id).select("user_id,work_email,status,suspended_at").single();
      if (updateError) throw new Error(updateError.message);
      await logEvent(admin, { user_id: body.user_id, work_email: account.work_email, event_type: `mailbox_${action}d`, outcome: "success", details: {}, actor_id: actorId });
      return response(200, { success: true, data });
    } catch (err) { return response(502, { error: err instanceof Error ? err.message : String(err) }); }
  }
  if (action === "events") {
    const { data, error } = await admin.from("staff_email_events").select("*").order("created_at", { ascending: false }).limit(200);
    if (error) return response(500, { error: error.message });
    const { data: outbox, error: outboxError } = await admin.from("staff_email_outbox").select("id,user_id,recipient_email,subject,source_type,status,attempts,last_error,created_at,sent_at").order("created_at", { ascending: false }).limit(200);
    if (outboxError) return response(500, { error: outboxError.message });
    return response(200, { success: true, events: data || [], outbox: outbox || [] });
  }
  if (action === "retry_failed_notices") {
    const { error } = await admin.from("staff_email_outbox").update({ status: "queued", last_error: null }).eq("status", "failed");
    if (error) return response(500, { error: error.message });
    const delivery = await dispatchOutbox(admin, 100);
    return response(200, { success: true, ...delivery, workspace_configured: workspaceConfigured() });
  }
  return response(400, { error: "Unsupported staff email action." });
});
