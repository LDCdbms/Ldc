-- LDC email dispatcher schedule (run once after storing the three secrets below in Vault).
-- Supabase Cron uses UTC. 04:05 UTC = 05:05 Africa/Lagos.
-- Required Vault secret names: ldc_project_url, ldc_publishable_key,
-- ldc_event_reminder_cron_secret.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $ldc_schedule$
declare
  v_project_url text;
  v_publishable_key text;
  v_cron_secret text;
  v_existing_job bigint;
begin
  select decrypted_secret into v_project_url from vault.decrypted_secrets where name = 'ldc_project_url' limit 1;
  select decrypted_secret into v_publishable_key from vault.decrypted_secrets where name = 'ldc_publishable_key' limit 1;
  select decrypted_secret into v_cron_secret from vault.decrypted_secrets where name = 'ldc_event_reminder_cron_secret' limit 1;

  if coalesce(v_project_url,'') = '' or coalesce(v_publishable_key,'') = '' or coalesce(v_cron_secret,'') = '' then
    raise exception 'Missing Vault secrets. Create ldc_project_url, ldc_publishable_key and ldc_event_reminder_cron_secret first.';
  end if;

  select jobid into v_existing_job from cron.job where jobname = 'ldc-daily-email-dispatch' limit 1;
  if v_existing_job is not null then perform cron.unschedule(v_existing_job); end if;

  perform cron.schedule(
    'ldc-daily-email-dispatch',
    '5 4 * * *',
    $job$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'ldc_project_url' limit 1) || '/functions/v1/event-reminders',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'ldc_publishable_key' limit 1),
          'x-event-reminder-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'ldc_event_reminder_cron_secret' limit 1)
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 10000
      ) as request_id;
    $job$
  );
end;
$ldc_schedule$;
