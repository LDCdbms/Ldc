import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const expected = Deno.env.get("EVENT_REMINDER_CRON_SECRET");
  const supplied = request.headers.get("x-event-reminder-secret");
  if (!expected || supplied !== expected) return new Response("Unauthorized", { status: 401 });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return new Response("Missing Supabase environment variables", { status: 500 });

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.rpc("refresh_church_event_reminders");
  if (error) return Response.json({ ok: false, error: error.message }, { status: 500 });
  const internalSecret = Deno.env.get("LDC_EMAIL_INTERNAL_SECRET");
  let emailResult: any = { configured: false, note: "Set LDC_EMAIL_INTERNAL_SECRET to enable official email dispatch." };
  if (internalSecret) {
    const dispatch = await fetch(`${url}/functions/v1/ldc-work-email`, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "Content-Type": "application/json", "x-ldc-internal-secret": internalSecret },
      body: JSON.stringify({ action: "cron_dispatch" }),
    });
    emailResult = await dispatch.json().catch(() => ({ error: "The email dispatch response was not valid JSON." }));
    if (!dispatch.ok) return Response.json({ ok: false, notifications_created: Number(data || 0), email_error: emailResult.error || dispatch.statusText }, { status: 502 });
  }
  return Response.json({ ok: true, notifications_created: Number(data || 0), email: emailResult, generated_at: new Date().toISOString() });
});
