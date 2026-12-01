-- LDC shared worker directory and global footer configuration.
-- Additive and re-runnable. Existing worker records are preserved.

-- Workers already live in public.workers. Ensure profile synchronization can
-- safely filter archived records and sort by last update.
create index if not exists workers_active_updated_at_idx
  on public.workers (updated_at desc)
  where archived_at is null;

-- One public-facing configuration row controls the footer everywhere.
create table if not exists public.church_site_settings (
  setting_key text primary key check (setting_key = 'global'),
  settings jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.church_site_settings enable row level security;

drop policy if exists "public reads global church footer settings" on public.church_site_settings;
create policy "public reads global church footer settings"
  on public.church_site_settings for select
  using (setting_key = 'global');

drop policy if exists "authorized admins insert global church footer settings" on public.church_site_settings;
create policy "authorized admins insert global church footer settings"
  on public.church_site_settings for insert to authenticated
  with check (
    setting_key = 'global'
    and updated_by = auth.uid()
    and (public.is_admin_owner() or public.has_admin_permission('manage_footer'))
  );

drop policy if exists "authorized admins update global church footer settings" on public.church_site_settings;
create policy "authorized admins update global church footer settings"
  on public.church_site_settings for update to authenticated
  using (setting_key = 'global' and (public.is_admin_owner() or public.has_admin_permission('manage_footer')))
  with check (
    setting_key = 'global'
    and updated_by = auth.uid()
    and (public.is_admin_owner() or public.has_admin_permission('manage_footer'))
  );

grant select on public.church_site_settings to anon, authenticated;
grant insert, update on public.church_site_settings to authenticated;

insert into public.church_site_settings(setting_key, settings)
values ('global', jsonb_build_object(
  'churchName', 'The Latter Day Church of Christ',
  'footerSubtitle', 'Workers & Ministry Database',
  'contactEmail', '',
  'contactPhone', '',
  'mainChurchWebsite', '',
  'facebookUrl', '',
  'whatsappNumber', '',
  'instagramUrl', '',
  'developerName', 'Kodemaster Coperation',
  'developerUrl', ''
))
on conflict (setting_key) do nothing;

-- Enable Realtime delivery when the publication exists. Polling remains as a fallback.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'church_site_settings'
     ) then
    alter publication supabase_realtime add table public.church_site_settings;
  end if;
end $$;


-- Atomic shared worker assignment update. The function writes the assignment
-- history trigger and the worker's canonical branch/role/department fields in
-- one database transaction. Only an owner or an authorized assignment manager
-- can call it, and branch-scoped administrators remain restricted by the
-- existing accountability scope helper.
create or replace function public.ldc_assign_worker(
  p_worker_id uuid,
  p_branch_id uuid,
  p_role_name text,
  p_department_name text,
  p_start_date date,
  p_expected_services_per_month integer default 4,
  p_assignment_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role_id uuid;
  v_department_id uuid;
  v_assignment public.worker_assignments%rowtype;
  v_previous public.worker_assignments%rowtype;
begin
  if auth.uid() is null then
    raise exception 'A signed-in administrator session is required.';
  end if;
  if not (public.is_admin_owner() or public.has_admin_permission('manage_assignments')) then
    raise exception 'You do not have permission to manage worker assignments.';
  end if;
  if not public.can_access_accountability_branch(p_branch_id) then
    raise exception 'You cannot assign workers to the selected branch.';
  end if;
  if p_expected_services_per_month is null or p_expected_services_per_month < 0 or p_expected_services_per_month > 60 then
    raise exception 'Expected services per month must be between 0 and 60.';
  end if;
  if p_start_date is null then
    raise exception 'An assignment start date is required.';
  end if;
  if not exists (select 1 from public.workers w where w.id=p_worker_id and coalesce(w.archived_at is null,true)) then
    raise exception 'The selected worker was not found or is archived.';
  end if;
  if not exists (select 1 from public.church_branches b where b.id=p_branch_id and coalesce(b.branch_status,'active')='active') then
    raise exception 'The selected church branch is not active in the shared directory.';
  end if;
  select id into v_role_id from public.worker_roles
    where lower(role_name)=lower(trim(coalesce(p_role_name,''))) and is_active=true limit 1;
  if v_role_id is null then
    raise exception 'The selected worker role is not available in the shared role catalogue. Add/sync it first.';
  end if;
  select id into v_department_id from public.departments
    where lower(department_name)=lower(trim(coalesce(p_department_name,''))) and is_active=true limit 1;
  if v_department_id is null then
    raise exception 'The selected department is not available in the shared directory. Add/sync it first.';
  end if;

  select * into v_previous from public.worker_assignments
    where worker_id=p_worker_id and assignment_status='active'
    order by start_date desc, created_at desc limit 1 for update;
  if found then
    if p_start_date < v_previous.start_date then
      raise exception 'The new assignment start date cannot be earlier than the current assignment start date (%).', v_previous.start_date;
    end if;
    update public.worker_assignments
      set assignment_status='closed', end_date=p_start_date, updated_at=now()
      where id=v_previous.id;
  end if;

  insert into public.worker_assignments(
    worker_id,branch_id,worker_role_id,role_name_snapshot,department_name_snapshot,
    start_date,expected_services_per_month,assignment_notes,assignment_status,created_by
  ) values (
    p_worker_id,p_branch_id,v_role_id,trim(p_role_name),trim(p_department_name),
    p_start_date,p_expected_services_per_month,nullif(trim(coalesce(p_assignment_notes,'')),''),'active',auth.uid()
  ) returning * into v_assignment;

  update public.workers
    set branch_id=p_branch_id,worker_role_id=v_role_id,department_id=v_department_id,updated_at=now()
    where id=p_worker_id;

  return to_jsonb(v_assignment);
end;
$$;

revoke all on function public.ldc_assign_worker(uuid,uuid,text,text,date,integer,text) from public;
grant execute on function public.ldc_assign_worker(uuid,uuid,text,text,date,integer,text) to authenticated;


-- Worker-submitted profile changes must be shared across devices, not stored
-- only in one browser's localStorage.
create table if not exists public.worker_profile_change_requests (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  proposed_data jsonb not null default '{}'::jsonb,
  previous_data jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  reviewer_note text,
  legacy_request_id text unique
);

alter table public.worker_profile_change_requests enable row level security;

-- Definer helper avoids circular RLS checks between workers and profile requests,
-- while preserving branch scoping for delegated profile approvers.
create or replace function public.can_review_worker_profile_request(p_worker_id uuid)
returns boolean
language sql stable security definer set search_path=public,pg_temp
as $$
  select public.is_admin_owner()
    or (
      public.has_admin_permission('approve_profile_changes')
      and exists (
        select 1 from public.admin_members am
        join public.workers w on w.id=p_worker_id
        where am.user_id=auth.uid() and am.is_active=true
          and (
            am.assigned_branch_id is null
            or w.branch_id=am.assigned_branch_id
            or exists (
              select 1 from public.worker_assignments wa
              where wa.worker_id=w.id and wa.assignment_status='active'
                and wa.branch_id=am.assigned_branch_id
            )
          )
      )
    );
$$;
revoke all on function public.can_review_worker_profile_request(uuid) from public;
grant execute on function public.can_review_worker_profile_request(uuid) to authenticated;

drop policy if exists "workers and profile approvers read profile requests" on public.worker_profile_change_requests;
create policy "workers and profile approvers read profile requests"
  on public.worker_profile_change_requests for select to authenticated
  using (worker_id=auth.uid() or public.can_review_worker_profile_request(worker_id));
drop policy if exists "workers submit own profile requests" on public.worker_profile_change_requests;
create policy "workers submit own profile requests"
  on public.worker_profile_change_requests for insert to authenticated
  with check (worker_id=auth.uid() and status='pending' and reviewed_by is null and reviewed_at is null);
drop policy if exists "authorized admins review profile requests" on public.worker_profile_change_requests;
create policy "authorized admins review profile requests"
  on public.worker_profile_change_requests for update to authenticated
  using (public.can_review_worker_profile_request(worker_id))
  with check (public.can_review_worker_profile_request(worker_id));
grant select, insert on public.worker_profile_change_requests to authenticated;
revoke update on public.worker_profile_change_requests from authenticated;
grant update(status, reviewed_by, reviewed_at, reviewer_note) on public.worker_profile_change_requests to authenticated;
create index if not exists worker_profile_change_requests_worker_status_idx
  on public.worker_profile_change_requests(worker_id,status,submitted_at desc);

do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='worker_profile_change_requests') then
    alter publication supabase_realtime add table public.worker_profile_change_requests;
  end if;
end $$;

drop policy if exists "profile approvers read workers with pending requests" on public.workers;
create policy "profile approvers read workers with pending requests"
  on public.workers for select to authenticated
  using (
    public.can_review_worker_profile_request(id)
    and exists (
      select 1 from public.worker_profile_change_requests r
      where r.worker_id=workers.id and r.status='pending'
    )
  );
