-- LDC Official Staff Email & Communication System
-- Creates stable @latterdaychurch.com addresses for existing and future workers/admins.
-- Does NOT change Supabase Auth login emails. It only adds a separate Google Workspace identity.
-- Safe to re-run; no existing worker/admin records are deleted.

begin;

create sequence if not exists public.ldc_staff_email_number_seq start 1;

create or replace function public.ldc_email_name_slug(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
  select left(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]', '', 'g'), 48);
$$;

create table if not exists public.staff_email_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  staff_number bigint not null unique default nextval('public.ldc_staff_email_number_seq'),
  email_local_part text not null,
  work_email text not null unique,
  display_name text not null,
  alternate_email text,
  account_type text not null default 'worker'
    check (account_type in ('worker','administrator','both','owner')),
  provider text not null default 'google_workspace'
    check (provider in ('google_workspace')),
  provider_user_id text,
  status text not null default 'pending_configuration'
    check (status in ('pending_approval','pending_configuration','pending_provision','active','suspended','delivery_failed','failed','conflict','deprovisioned')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  provisioned_at timestamptz,
  suspended_at timestamptz,
  created_by uuid references auth.users(id),
  updated_by uuid references auth.users(id)
);
alter table public.staff_email_accounts drop constraint if exists staff_email_accounts_status_check;
alter table public.staff_email_accounts add constraint staff_email_accounts_status_check
  check (status in ('pending_approval','pending_configuration','pending_provision','active','suspended','delivery_failed','failed','conflict','deprovisioned'));

create index if not exists staff_email_accounts_status_idx on public.staff_email_accounts(status, created_at desc);
create index if not exists staff_email_accounts_name_idx on public.staff_email_accounts(display_name);
create index if not exists staff_email_accounts_type_idx on public.staff_email_accounts(account_type);

create table if not exists public.staff_email_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  work_email text,
  event_type text not null,
  outcome text not null check (outcome in ('success','warning','failure')),
  details jsonb not null default '{}'::jsonb,
  actor_id uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists staff_email_events_created_idx on public.staff_email_events(created_at desc);
create index if not exists staff_email_events_user_idx on public.staff_email_events(user_id, created_at desc);

-- Durable outbound queue: application notices remain queued while Google Workspace
-- is being configured and can be retried without losing announcements/reminders.
create table if not exists public.staff_email_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  recipient_email text not null,
  subject text not null,
  message_text text not null,
  source_type text not null,
  source_id text,
  dedupe_key text not null unique,
  status text not null default 'queued' check (status in ('queued','sent','failed')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists staff_email_outbox_status_idx on public.staff_email_outbox(status, created_at);
create index if not exists staff_email_outbox_user_idx on public.staff_email_outbox(user_id, created_at desc);

alter table public.staff_email_accounts enable row level security;
alter table public.staff_email_events enable row level security;
alter table public.staff_email_outbox enable row level security;

drop policy if exists "staff view own official email or authorized directory" on public.staff_email_accounts;
create policy "staff view own official email or owner directory"
  on public.staff_email_accounts for select to authenticated
  using (user_id = auth.uid() or public.is_admin_owner());

drop policy if exists "owner views staff email events" on public.staff_email_events;
create policy "owner views staff email events"
  on public.staff_email_events for select to authenticated
  using (public.is_admin_owner());

drop policy if exists "staff view own email delivery history" on public.staff_email_outbox;
create policy "staff view own email delivery history"
  on public.staff_email_outbox for select to authenticated
  using (user_id = auth.uid() or public.is_admin_owner());

revoke all on public.staff_email_accounts, public.staff_email_events, public.staff_email_outbox from anon;
revoke insert, update, delete on public.staff_email_accounts, public.staff_email_events, public.staff_email_outbox from authenticated;
grant select on public.staff_email_accounts, public.staff_email_events, public.staff_email_outbox to authenticated;

-- The current admin UI loads the complete permission union. Allow an administrator
-- to read each role explicitly assigned to their own account, not just the legacy
-- primary role. This retains owner-only visibility into the full role catalogue.
drop policy if exists "admins read their role templates" on public.admin_roles;
create policy "admins read their role templates"
  on public.admin_roles for select to authenticated
  using (
    public.is_admin_owner()
    or exists (
      select 1 from public.admin_members am
       where am.user_id = auth.uid() and am.is_active = true
         and am.admin_role_id = admin_roles.id
    )
    or exists (
      select 1 from public.admin_role_assignments ara
       where ara.admin_user_id = auth.uid() and ara.role_id = admin_roles.id
    )
  );

-- Create a permanent address on first worker registration. Later name changes do not
-- change the address; this avoids breaking staff identity and historical correspondence.
create or replace function public.ldc_assign_worker_email_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_number bigint;
  v_slug text;
  v_local text;
  v_type text;
  v_status text;
begin
  if tg_op = 'INSERT' then
    v_number := nextval('public.ldc_staff_email_number_seq');
    v_slug := public.ldc_email_name_slug(new.full_name);
    if v_slug = '' then v_slug := 'staff' || right(replace(new.id::text, '-', ''), 8); end if;
    v_local := 'ldc' || lpad(v_number::text, 4, '0') || v_slug;
    v_type := case when exists(select 1 from public.admin_members am where am.user_id = new.id and am.is_active) then 'both' else 'worker' end;
    v_status := case when new.approval_status = 'active' and new.archived_at is null then 'pending_configuration' else 'pending_approval' end;
    insert into public.staff_email_accounts(user_id, staff_number, email_local_part, work_email, display_name, alternate_email, account_type, status)
    values (new.id, v_number, v_local, v_local || '@latterdaychurch.com', coalesce(nullif(new.full_name,''), new.username, 'LDC Worker'), new.email, v_type, v_status)
    on conflict (user_id) do update set
      display_name = excluded.display_name,
      alternate_email = excluded.alternate_email,
      account_type = case when public.staff_email_accounts.account_type = 'owner' then 'owner'
                          when public.staff_email_accounts.account_type = 'administrator' then 'both'
                          else public.staff_email_accounts.account_type end,
      status = case when public.staff_email_accounts.status = 'pending_approval' and new.approval_status = 'active' and new.archived_at is null then 'pending_configuration'
                    when public.staff_email_accounts.status in ('pending_configuration','pending_provision','failed','delivery_failed') and (new.approval_status <> 'active' or new.archived_at is not null) then 'pending_approval'
                    else public.staff_email_accounts.status end,
      updated_at = now();
  else
    update public.staff_email_accounts
       set display_name = coalesce(nullif(new.full_name,''), new.username, display_name),
           alternate_email = new.email,
           account_type = case when account_type = 'owner' then 'owner'
                               when exists(select 1 from public.admin_members am where am.user_id = new.id and am.is_active) then 'both'
                               else 'worker' end,
           status = case when status = 'pending_approval' and new.approval_status = 'active' and new.archived_at is null then 'pending_configuration'
                         when status in ('pending_configuration','pending_provision','failed','delivery_failed') and (new.approval_status <> 'active' or new.archived_at is not null) then 'pending_approval'
                         else status end,
           updated_at = now()
     where user_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.ldc_assign_worker_email_identity() from public, anon, authenticated;

drop trigger if exists ldc_worker_email_identity_trigger on public.workers;
drop trigger if exists ldc_worker_email_identity_insert_trigger on public.workers;
drop trigger if exists ldc_worker_email_identity_update_trigger on public.workers;
create trigger ldc_worker_email_identity_insert_trigger
after insert on public.workers
for each row execute function public.ldc_assign_worker_email_identity();
create trigger ldc_worker_email_identity_update_trigger
after update of full_name, email, username, approval_status, archived_at on public.workers
for each row execute function public.ldc_assign_worker_email_identity();

-- Administrators normally originate from active workers. The owner account can be
-- created here even when it has no worker record.
create or replace function public.ldc_assign_admin_email_identity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_number bigint;
  v_name text;
  v_alt text;
  v_slug text;
  v_local text;
  v_type text;
begin
  select coalesce(nullif(w.full_name,''), nullif(u.raw_user_meta_data->>'full_name',''), case when new.is_owner then 'LDC G.O' else 'LDC Administrator' end),
         coalesce(nullif(w.email,''), u.email)
    into v_name, v_alt
    from auth.users u left join public.workers w on w.id = u.id
   where u.id = new.user_id;
  v_type := case when new.is_owner then 'owner'
                 when exists(select 1 from public.workers w where w.id = new.user_id) then 'both'
                 else 'administrator' end;
  if exists(select 1 from public.staff_email_accounts where user_id = new.user_id) then
    update public.staff_email_accounts
       set display_name = coalesce(v_name, display_name),
           alternate_email = coalesce(v_alt, alternate_email),
           account_type = v_type,
           updated_at = now()
     where user_id = new.user_id;
  else
    v_number := nextval('public.ldc_staff_email_number_seq');
    v_slug := public.ldc_email_name_slug(v_name);
    if v_slug = '' then v_slug := 'staff' || right(replace(new.user_id::text, '-', ''), 8); end if;
    v_local := 'ldc' || lpad(v_number::text, 4, '0') || v_slug;
    insert into public.staff_email_accounts(user_id, staff_number, email_local_part, work_email, display_name, alternate_email, account_type, status)
    values (new.user_id, v_number, v_local, v_local || '@latterdaychurch.com', coalesce(v_name,'LDC Staff'), v_alt, v_type, 'pending_configuration');
  end if;
  return new;
end;
$$;
revoke all on function public.ldc_assign_admin_email_identity() from public, anon, authenticated;

drop trigger if exists ldc_admin_email_identity_trigger on public.admin_members;
create trigger ldc_admin_email_identity_trigger
after insert or update of is_owner, is_active on public.admin_members
for each row execute function public.ldc_assign_admin_email_identity();

-- Backfill every current worker with a new staff email identity.
do $$
declare r record; v_number bigint; v_slug text; v_local text; v_type text;
begin
  for r in select w.id, w.full_name, w.username, w.email, w.approval_status, w.archived_at from public.workers w
           left join public.staff_email_accounts e on e.user_id = w.id
           where e.user_id is null order by w.created_at, w.id
  loop
    v_number := nextval('public.ldc_staff_email_number_seq');
    v_slug := public.ldc_email_name_slug(coalesce(nullif(r.full_name,''),r.username,''));
    if v_slug = '' then v_slug := 'staff' || right(replace(r.id::text, '-', ''), 8); end if;
    v_local := 'ldc' || lpad(v_number::text, 4, '0') || v_slug;
    v_type := case when exists(select 1 from public.admin_members am where am.user_id = r.id and am.is_active) then 'both' else 'worker' end;
    insert into public.staff_email_accounts(user_id,staff_number,email_local_part,work_email,display_name,alternate_email,account_type,status)
    values(r.id,v_number,v_local,v_local || '@latterdaychurch.com',coalesce(nullif(r.full_name,''),r.username,'LDC Worker'),r.email,v_type,case when r.approval_status='active' and r.archived_at is null then 'pending_configuration' else 'pending_approval' end)
    on conflict(user_id) do nothing;
  end loop;
  for r in select am.user_id, am.is_owner, u.email, u.raw_user_meta_data
             from public.admin_members am join auth.users u on u.id = am.user_id
             left join public.staff_email_accounts e on e.user_id = am.user_id
            where e.user_id is null order by am.appointed_at, am.user_id
  loop
    v_number := nextval('public.ldc_staff_email_number_seq');
    v_slug := public.ldc_email_name_slug(coalesce(nullif(r.raw_user_meta_data->>'full_name',''), case when r.is_owner then 'LDC G.O' else 'LDC Administrator' end));
    if v_slug = '' then v_slug := 'staff' || right(replace(r.user_id::text, '-', ''), 8); end if;
    v_local := 'ldc' || lpad(v_number::text, 4, '0') || v_slug;
    insert into public.staff_email_accounts(user_id,staff_number,email_local_part,work_email,display_name,alternate_email,account_type,status)
    values(r.user_id,v_number,v_local,v_local || '@latterdaychurch.com',coalesce(nullif(r.raw_user_meta_data->>'full_name',''),case when r.is_owner then 'LDC G.O' else 'LDC Administrator' end),r.email,case when r.is_owner then 'owner' else 'administrator' end,'pending_configuration')
    on conflict(user_id) do nothing;
  end loop;
end;
$$;

-- Keep reserved identities clearly marked while workers await approval. This also
-- repairs a prior partial application without changing already-provisioned mailboxes.
update public.staff_email_accounts e
   set status = case when w.approval_status='active' and w.archived_at is null then 'pending_configuration' else 'pending_approval' end,
       updated_at = now()
  from public.workers w
 where w.id=e.user_id
   and e.status in ('pending_approval','pending_configuration','pending_provision','failed','delivery_failed');

-- Correctly classify pre-existing administrators who were backfilled first through
-- their worker record, so their email identity reflects the current appointment.
update public.staff_email_accounts e
   set account_type = case
     when am.is_owner then 'owner'
     when exists (select 1 from public.workers w where w.id = am.user_id) then 'both'
     else 'administrator'
   end,
   updated_at = now()
  from public.admin_members am
 where am.user_id = e.user_id
   and (am.is_owner = true or am.is_active = true);

commit;
