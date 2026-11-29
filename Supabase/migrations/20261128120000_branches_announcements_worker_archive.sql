-- Branches, announcements, worker reassignment/status history, and deleted-worker archive.
-- Apply only after the initial schema migration. Validate RLS in a staging Supabase project.

create table if not exists public.church_branches (
  id uuid primary key default gen_random_uuid(),
  branch_name text not null unique,
  location_description text,
  country text not null,
  state_or_region text not null,
  local_government text not null,
  town_or_village text not null,
  street_address text not null,
  latitude numeric(10,7),
  longitude numeric(10,7),
  branch_status text not null default 'active' check (branch_status in ('active','inactive')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (latitude is null or latitude between -90 and 90),
  check (longitude is null or longitude between -180 and 180),
  check ((latitude is null) = (longitude is null))
);

alter table public.workers
  add column if not exists branch_id uuid references public.church_branches(id) on delete set null;
alter table public.workers add column if not exists archived_at timestamptz;
alter table public.workers add column if not exists archived_by uuid references auth.users(id);
alter table public.workers
  drop constraint if exists workers_approval_status_check;
alter table public.workers
  add constraint workers_approval_status_check
  check (approval_status in ('pending','active','suspended','inactive','transferred','retired','sacked'));

create table if not exists public.worker_status_history (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  previous_status text,
  new_status text not null check (new_status in ('pending','active','suspended','inactive','transferred','retired','sacked')),
  reason text,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);

-- Archive the worker's profile snapshot before the live account/profile is removed.
-- Keep this table owner-only because snapshots may contain personal data.
create table if not exists public.deleted_workers_archive (
  id uuid primary key default gen_random_uuid(),
  original_worker_id uuid,
  worker_snapshot jsonb not null,
  deletion_reason text,
  deleted_by uuid references auth.users(id),
  deleted_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid references auth.users(id)
);

create table if not exists public.church_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  audience text not null default 'all' check (audience in ('all','workers','admins')),
  branch_id uuid references public.church_branches(id) on delete set null,
  is_published boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.announcement_reads (
  announcement_id uuid not null references public.church_announcements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id,user_id)
);

create index if not exists idx_workers_branch_id on public.workers(branch_id);
create index if not exists idx_worker_status_history_worker on public.worker_status_history(worker_id,changed_at desc);
create index if not exists idx_church_announcements_created on public.church_announcements(created_at desc);
create index if not exists idx_church_announcements_branch on public.church_announcements(branch_id);

-- Permissions are granted through admin_roles.permissions JSONB using the permission keys
-- added by the web application: view_branches, manage_branches, view_announcements,
-- manage_announcements, delete_workers, manage_worker_status.

alter table public.church_branches enable row level security;
alter table public.worker_status_history enable row level security;
alter table public.deleted_workers_archive enable row level security;
alter table public.church_announcements enable row level security;
alter table public.announcement_reads enable row level security;

-- Branch addresses and coordinates are visible to authenticated church accounts.
drop policy if exists "authenticated users read church branches" on public.church_branches;
drop policy if exists "public reads active church branches" on public.church_branches;
create policy "public reads active church branches"
  on public.church_branches for select using (branch_status='active');
drop policy if exists "branch managers create branches" on public.church_branches;
create policy "branch managers create branches"
  on public.church_branches for insert to authenticated
  with check (public.has_admin_permission('manage_branches') and created_by=auth.uid());
drop policy if exists "branch managers update branches" on public.church_branches;
create policy "branch managers update branches"
  on public.church_branches for update to authenticated
  using (public.has_admin_permission('manage_branches'))
  with check (public.has_admin_permission('manage_branches'));
drop policy if exists "owner deletes branches" on public.church_branches;
create policy "owner deletes branches"
  on public.church_branches for delete to authenticated using (public.is_admin_owner());

-- Workers and authorized administrators can view status history; owner can perform status changes.
drop policy if exists "workers or authorized admins view status history" on public.worker_status_history;
create policy "workers or authorized admins view status history"
  on public.worker_status_history for select to authenticated
  using (worker_id=auth.uid() or public.has_admin_permission('view_workers'));
drop policy if exists "owner inserts worker status history" on public.worker_status_history;
create policy "owner inserts worker status history"
  on public.worker_status_history for insert to authenticated
  with check (public.is_admin_owner() and changed_by=auth.uid());

-- Only Admin Owner 1 can view/manage deleted worker snapshots.
drop policy if exists "owner manages deleted worker archive" on public.deleted_workers_archive;
create policy "owner manages deleted worker archive"
  on public.deleted_workers_archive for all to authenticated
  using (public.is_admin_owner()) with check (public.is_admin_owner());

-- Published announcements are visible according to audience and branch assignment.
drop policy if exists "recipients read published announcements" on public.church_announcements;
create policy "recipients read published announcements"
  on public.church_announcements for select to authenticated using (
    is_published=true
    and (branch_id is null or public.is_admin_owner() or exists(select 1 from public.workers w where w.id=auth.uid() and w.branch_id=church_announcements.branch_id))
    and (
      audience='all'
      or (audience='workers' and not exists(select 1 from public.admin_members am where am.user_id=auth.uid() and am.is_active=true))
      or (audience='admins' and exists(select 1 from public.admin_members am where am.user_id=auth.uid() and am.is_active=true))
    )
  );
drop policy if exists "authorized admins publish announcements" on public.church_announcements;
create policy "authorized admins publish announcements"
  on public.church_announcements for insert to authenticated
  with check (public.has_admin_permission('manage_announcements') and created_by=auth.uid());
drop policy if exists "authorized admins update announcements" on public.church_announcements;
create policy "authorized admins update announcements"
  on public.church_announcements for update to authenticated
  using (public.has_admin_permission('manage_announcements'))
  with check (public.has_admin_permission('manage_announcements'));
drop policy if exists "owner removes announcements" on public.church_announcements;
create policy "owner removes announcements"
  on public.church_announcements for delete to authenticated using (public.is_admin_owner());

-- A user may mark an announcement read only for their own account.
drop policy if exists "users read own announcement receipts" on public.announcement_reads;
create policy "users read own announcement receipts"
  on public.announcement_reads for select to authenticated using (user_id=auth.uid());
drop policy if exists "users mark own announcements read" on public.announcement_reads;
create policy "users mark own announcements read"
  on public.announcement_reads for insert to authenticated with check (user_id=auth.uid());

-- NOTE: production worker sack/reactivate/reassign/archive operations must be performed by
-- trusted server-side functions that verify public.is_admin_owner(); do not trust browser flags.

-- Extend the Supabase administrator role catalogue for the new sections.
insert into public.admin_roles(role_name,job_description,duties,standards,permissions)
values
('Branch & Location Administrator','Maintains the church branch directory, verified addresses, map coordinates, and branch status. This role does not appoint administrators or change owner-level settings.','["Create approved church branch records with the branch name and complete postal address.","Select and verify each branch map location and keep coordinates accurate.","Update branch details when the church relocates or changes its local address.","Coordinate branch details with church leadership before publishing changes.","Do not alter worker salaries or appoint administrators."]'::jsonb,'Demonstrates accuracy, location awareness, recordkeeping, and respect for delegated authority.','["view_branches","manage_branches","view_departments"]'::jsonb),
('Church Communications Administrator','Publishes approved church announcements to the correct audiences and maintains a clear record of official messages.','["Draft clear announcements for workers and administrators using approved information.","Choose the correct audience: all workers and administrators, workers only, or administrators only.","Use branch targeting only when the announcement applies to a specific church location.","Correct or withdraw outdated announcements when authorized.","Protect confidential information and never publish private salary or personal records."]'::jsonb,'Demonstrates clear communication, accuracy, discretion, timeliness, and responsible handling of official church messages.','["view_announcements","manage_announcements","view_branches"]'::jsonb)
on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;

-- Prevent non-owner updates to sensitive worker lifecycle fields at database level.
create or replace function public.guard_owner_worker_lifecycle()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.branch_id is distinct from old.branch_id and not public.is_admin_owner() then
    raise exception 'Only Admin Owner 1 may reassign a worker to another church branch.';
  end if;
  if new.approval_status is distinct from old.approval_status then
    if (new.approval_status in ('suspended','sacked') or
        (old.approval_status in ('suspended','sacked','inactive','transferred','retired') and new.approval_status='active'))
       and not public.is_admin_owner() then
      raise exception 'Only Admin Owner 1 may suspend, sack, or reactivate a worker.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_owner_worker_lifecycle_trigger on public.workers;
create trigger guard_owner_worker_lifecycle_trigger
before update on public.workers
for each row execute function public.guard_owner_worker_lifecycle();


create or replace function public.capture_worker_status_history()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.approval_status is distinct from old.approval_status then
    insert into public.worker_status_history(worker_id,previous_status,new_status,reason,changed_by)
    values (new.id,old.approval_status,new.approval_status,null,auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists capture_worker_status_history_trigger on public.workers;
create trigger capture_worker_status_history_trigger
after update of approval_status on public.workers
for each row execute function public.capture_worker_status_history();

-- Explicit API grants for branch, archive, announcement, and status-history tables.
-- Row-level security still decides which authenticated users may access each row.
grant select on public.church_branches to anon, authenticated;
grant select, insert, update, delete on
  public.church_branches, public.worker_status_history,
  public.deleted_workers_archive, public.church_announcements,
  public.announcement_reads
  to authenticated;
