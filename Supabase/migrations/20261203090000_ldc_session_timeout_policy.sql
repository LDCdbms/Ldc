-- LDC shared inactivity-based session timeout policy.
-- Only the active LDC General Overseer can change the timeout. All signed-in
-- administrators and workers can read it through the SECURITY DEFINER getter.

begin;

create table if not exists public.ldc_security_settings (
  setting_key text primary key check (setting_key = 'session_timeout_minutes'),
  setting_value integer not null check (setting_value in (15, 30, 60)),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

insert into public.ldc_security_settings(setting_key, setting_value)
values ('session_timeout_minutes', 30)
on conflict (setting_key) do nothing;

alter table public.ldc_security_settings enable row level security;
revoke all on public.ldc_security_settings from anon, authenticated;

create or replace function public.ldc_get_session_timeout_minutes()
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select setting_value
  from public.ldc_security_settings
  where setting_key = 'session_timeout_minutes';
$$;

revoke all on function public.ldc_get_session_timeout_minutes() from public, anon;
grant execute on function public.ldc_get_session_timeout_minutes() to authenticated;

create or replace function public.ldc_set_session_timeout_minutes(p_minutes integer)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_minutes integer := p_minutes;
begin
  if auth.uid() is null then
    raise exception 'Sign in before changing the session expiration policy.';
  end if;
  if not public.is_admin_owner() then
    raise exception 'Only the active LDC General Overseer can change the session expiration policy.';
  end if;
  if v_minutes not in (15, 30, 60) then
    raise exception 'Choose 15 minutes, 30 minutes or 1 hour.';
  end if;

  insert into public.ldc_security_settings(setting_key, setting_value, updated_by, updated_at)
  values ('session_timeout_minutes', v_minutes, auth.uid(), now())
  on conflict (setting_key) do update
    set setting_value = excluded.setting_value,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

  insert into public.admin_audit_log(actor_id, action, details)
  values (
    auth.uid(),
    'Session expiration policy updated',
    jsonb_build_object('session_timeout_minutes', v_minutes, 'applies_to', 'administrators_and_workers')
  );

  return v_minutes;
end;
$$;

revoke all on function public.ldc_set_session_timeout_minutes(integer) from public, anon;
grant execute on function public.ldc_set_session_timeout_minutes(integer) to authenticated;

commit;
