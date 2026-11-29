-- The Latter Day Church of Christ — worker accountability, assignments and payroll controls
-- Apply after: initial_schema, branches/announcements, worldwide_location, admin_worker_onboarding.
-- Additive and re-runnable: no existing worker, salary, attendance or branch rows are dropped.

begin;

-- A branch supervisor is a delegated administrator scoped to one branch.
alter table public.admin_members
  add column if not exists assigned_branch_id uuid references public.church_branches(id) on delete set null;

-- Extend the existing worker status model without deleting existing values.
alter table public.workers drop constraint if exists workers_approval_status_check;
alter table public.workers
  add constraint workers_approval_status_check
  check (approval_status in (
    'pending','active','suspended','inactive','transferred','retired','sacked',
    'resigned','terminated','on_leave','under_review'
  ));
alter table public.worker_status_history drop constraint if exists worker_status_history_new_status_check;
alter table public.worker_status_history
  add constraint worker_status_history_new_status_check
  check (new_status in (
    'pending','active','suspended','inactive','transferred','retired','sacked',
    'resigned','terminated','on_leave','under_review'
  ));

-- Current and historic placements are both retained in this table. A new assignment
-- closes the prior placement instead of overwriting it.
create table if not exists public.worker_assignments (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete restrict,
  branch_id uuid not null references public.church_branches(id) on delete restrict,
  worker_role_id uuid references public.worker_roles(id) on delete set null,
  role_name_snapshot text not null,
  department_name_snapshot text not null,
  supervisor_user_id uuid references auth.users(id) on delete set null,
  start_date date not null,
  end_date date,
  expected_service_days text[] not null default '{}',
  expected_services_per_month integer not null default 0 check (expected_services_per_month between 0 and 60),
  assignment_notes text,
  assignment_status text not null default 'active' check (assignment_status in ('active','closed','cancelled')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create unique index if not exists worker_assignments_one_active_per_worker
  on public.worker_assignments(worker_id) where assignment_status='active';
create index if not exists worker_assignments_branch_start_idx
  on public.worker_assignments(branch_id,start_date desc);
create index if not exists worker_assignments_supervisor_idx
  on public.worker_assignments(supervisor_user_id);

create table if not exists public.worker_assignment_history (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid references public.worker_assignments(id) on delete set null,
  worker_id uuid not null references public.workers(id) on delete restrict,
  branch_id uuid references public.church_branches(id) on delete set null,
  event_type text not null check (event_type in ('created','updated','closed','reassigned')),
  details jsonb not null default '{}'::jsonb,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);
create index if not exists worker_assignment_history_worker_idx
  on public.worker_assignment_history(worker_id,changed_at desc);

-- Extend the existing attendance register to support branch records and optional GPS check-ins.
alter table public.worker_attendance
  add column if not exists branch_id uuid references public.church_branches(id) on delete set null,
  add column if not exists assignment_id uuid references public.worker_assignments(id) on delete set null,
  add column if not exists source text not null default 'branch_register',
  add column if not exists gps_latitude numeric(10,7),
  add column if not exists gps_longitude numeric(10,7),
  add column if not exists gps_distance_m numeric(10,2),
  add column if not exists gps_status text not null default 'not_provided';
alter table public.worker_attendance drop constraint if exists worker_attendance_gps_status_check;
alter table public.worker_attendance add constraint worker_attendance_gps_status_check
  check (gps_status in ('not_provided','inside_geofence','outside_geofence','unverifiable'));
alter table public.worker_attendance drop constraint if exists worker_attendance_gps_latitude_check;
alter table public.worker_attendance add constraint worker_attendance_gps_latitude_check
  check (gps_latitude is null or gps_latitude between -90 and 90);
alter table public.worker_attendance drop constraint if exists worker_attendance_gps_longitude_check;
alter table public.worker_attendance add constraint worker_attendance_gps_longitude_check
  check (gps_longitude is null or gps_longitude between -180 and 180);
create index if not exists worker_attendance_branch_date_idx
  on public.worker_attendance(branch_id,attendance_date desc);
create index if not exists worker_attendance_worker_date_idx
  on public.worker_attendance(worker_id,attendance_date desc);

create table if not exists public.worker_monthly_verifications (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete restrict,
  branch_id uuid not null references public.church_branches(id) on delete restrict,
  verification_month date not null,
  verification_status text not null default 'pending'
    check (verification_status in ('pending','verified','needs_review','on_leave','not_serving')),
  verifier_note text,
  verified_by uuid references auth.users(id),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (extract(day from verification_month)=1),
  unique(worker_id,verification_month)
);
create index if not exists worker_monthly_verifications_branch_month_idx
  on public.worker_monthly_verifications(branch_id,verification_month desc);

create table if not exists public.branch_monthly_reports (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.church_branches(id) on delete restrict,
  report_month date not null,
  services_held integer not null default 0 check (services_held >= 0),
  workers_present integer not null default 0 check (workers_present >= 0),
  workers_absent_or_excused integer not null default 0 check (workers_absent_or_excused >= 0),
  issues_count integer not null default 0 check (issues_count >= 0),
  report_notes text,
  submitted_by uuid references auth.users(id),
  submitted_at timestamptz not null default now(),
  unique(branch_id,report_month),
  check (extract(day from report_month)=1)
);

create table if not exists public.worker_monitoring_flags (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete restrict,
  branch_id uuid references public.church_branches(id) on delete set null,
  flag_type text not null check (flag_type in ('no_recent_attendance','repeated_absence','assignment_missing','verification_pending','verification_concern','other')),
  flag_note text not null,
  flag_status text not null default 'open' check (flag_status in ('open','investigating','resolved','dismissed')),
  resolution_note text,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz
);
create index if not exists worker_monitoring_flags_status_idx
  on public.worker_monitoring_flags(flag_status,created_at desc);

create table if not exists public.worker_performance_reviews (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete restrict,
  branch_id uuid references public.church_branches(id) on delete set null,
  review_date date not null default current_date,
  review_cycle text not null default 'annual' check (review_cycle in ('annual','mid_year','probation','special')),
  attendance_rating smallint not null check (attendance_rating between 1 and 5),
  commitment_rating smallint not null check (commitment_rating between 1 and 5),
  duties_rating smallint not null check (duties_rating between 1 and 5),
  conduct_rating smallint not null check (conduct_rating between 1 and 5),
  strengths_and_evidence text,
  support_plan text,
  recommendation text,
  reviewer_id uuid references auth.users(id),
  created_at timestamptz not null default now(),
  worker_visible boolean not null default true
);
alter table public.worker_performance_reviews
  add column if not exists review_cycle text not null default 'annual';
alter table public.worker_performance_reviews drop constraint if exists worker_performance_reviews_review_cycle_check;
alter table public.worker_performance_reviews add constraint worker_performance_reviews_review_cycle_check
  check (review_cycle in ('annual','mid_year','probation','special'));
create index if not exists worker_performance_reviews_worker_date_idx
  on public.worker_performance_reviews(worker_id,review_date desc);

-- All employment events are retained. Non-owner administrators may submit
-- recommendations, but only Admin Owner 1 may approve a final status change.
create table if not exists public.worker_employment_events (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete restrict,
  event_type text not null check (event_type in ('resignation','retirement','termination','transfer','leave','return_from_leave','reactivation')),
  effective_date date not null,
  reason text not null,
  branch_id uuid references public.church_branches(id) on delete set null,
  new_branch_id uuid references public.church_branches(id) on delete set null,
  retirement_category text,
  final_pay_or_benefits_note text,
  service_start_date date,
  years_of_service integer check (years_of_service is null or years_of_service >= 0),
  last_role_snapshot text,
  last_department_snapshot text,
  last_branch_id uuid references public.church_branches(id) on delete set null,
  event_status text not null default 'submitted' check (event_status in ('submitted','approved','rejected','withdrawn')),
  submitted_by uuid references auth.users(id),
  submitted_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  reviewer_note text,
  applied_at timestamptz,
  check ((event_type='transfer' and new_branch_id is not null) or (event_type<>'transfer'))
);
alter table public.worker_employment_events
  add column if not exists branch_id uuid references public.church_branches(id) on delete set null,
  add column if not exists retirement_category text,
  add column if not exists final_pay_or_benefits_note text,
  add column if not exists service_start_date date,
  add column if not exists years_of_service integer,
  add column if not exists last_role_snapshot text,
  add column if not exists last_department_snapshot text,
  add column if not exists last_branch_id uuid references public.church_branches(id) on delete set null,
  add column if not exists applied_at timestamptz;
update public.worker_employment_events e
set branch_id=coalesce(e.branch_id,w.branch_id),
    last_branch_id=coalesce(e.last_branch_id,e.branch_id,w.branch_id),
    last_role_snapshot=coalesce(e.last_role_snapshot,wr.role_name),
    last_department_snapshot=coalesce(e.last_department_snapshot,d.department_name)
from public.workers w
left join public.worker_roles wr on wr.id=w.worker_role_id
left join public.departments d on d.id=w.department_id
where e.worker_id=w.id and (e.branch_id is null or e.last_branch_id is null or e.last_role_snapshot is null or e.last_department_snapshot is null);
create index if not exists worker_employment_events_worker_idx
  on public.worker_employment_events(worker_id,submitted_at desc);
create index if not exists worker_employment_events_branch_date_idx
  on public.worker_employment_events(branch_id,effective_date desc);

-- Payroll control records never duplicate salary amounts. Finance staff prepare the
-- register; monitoring/branch verification supplies evidence; Owner 1 authorizes it.
create table if not exists public.worker_payroll_verification_batches (
  id uuid primary key default gen_random_uuid(),
  payroll_month date not null unique,
  batch_status text not null default 'draft' check (batch_status in ('draft','prepared','owner_approved','rejected')),
  prepared_by uuid references auth.users(id),
  prepared_at timestamptz,
  owner_approved_by uuid references auth.users(id),
  owner_approved_at timestamptz,
  created_at timestamptz not null default now(),
  check (extract(day from payroll_month)=1)
);
create table if not exists public.worker_payroll_verification_items (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.worker_payroll_verification_batches(id) on delete cascade,
  worker_id uuid not null references public.workers(id) on delete restrict,
  branch_id uuid references public.church_branches(id) on delete set null,
  verification_status text not null default 'missing' check (verification_status in ('missing','pending','verified','needs_review','on_leave','not_serving')),
  eligibility_status text not null check (eligibility_status in ('eligible','review_required','approved_exception','not_eligible')),
  decision_reason text not null,
  owner_reviewed_by uuid references auth.users(id),
  owner_reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(batch_id,worker_id)
);

-- Scope helper. An administrator with an explicit assigned_branch_id is confined to
-- that branch. Administrators with broad operational permissions and no branch scope
-- can work across branches. Admin Owner 1 always has full access.
create or replace function public.can_access_accountability_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select public.is_admin_owner()
    or exists (
      select 1
      from public.admin_members am
      where am.user_id=auth.uid() and am.is_active=true
        and (
          am.assigned_branch_id=p_branch_id
          or (
            am.assigned_branch_id is null
            and (
              public.has_admin_permission('manage_worker_monitoring')
              or public.has_admin_permission('manage_assignments')
              or public.has_admin_permission('manage_attendance')
              or public.has_admin_permission('manage_branch_reports')
              or public.has_admin_permission('review_performance')
              or public.has_admin_permission('view_employment_records')
              or public.has_admin_permission('manage_employment_records')
            )
          )
        )
    );
$$;

-- Enforce Branch Supervisor scope at the database layer too. The UI and Edge Function
-- require a branch, but this trigger also blocks an invalid direct table update.
create or replace function public.require_branch_scope_for_supervisors()
returns trigger
language plpgsql security definer set search_path=public
as $$
declare
  role_permissions jsonb;
begin
  if new.is_owner then
    new.assigned_branch_id := null;
    return new;
  end if;
  select ar.permissions into role_permissions
  from public.admin_roles ar
  where ar.id=new.admin_role_id;
  if coalesce(role_permissions,'[]'::jsonb) ? 'verify_branch_workers'
     and new.assigned_branch_id is null then
    raise exception 'A Branch Supervisor must be assigned to one church branch.';
  end if;
  return new;
end;
$$;
drop trigger if exists require_branch_scope_for_supervisors_trigger on public.admin_members;
create trigger require_branch_scope_for_supervisors_trigger
  before insert or update of admin_role_id,assigned_branch_id,is_owner on public.admin_members
  for each row execute function public.require_branch_scope_for_supervisors();

create or replace function public.worker_is_assigned_to_branch(p_worker_id uuid,p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select exists (
    select 1 from public.workers w
    where w.id=p_worker_id and w.branch_id=p_branch_id
  ) or exists (
    select 1 from public.worker_assignments wa
    where wa.worker_id=p_worker_id and wa.branch_id=p_branch_id and wa.assignment_status='active'
  );
$$;

-- Keep assignment history immutable and append snapshots on each meaningful change.
create or replace function public.capture_worker_assignment_history()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  if tg_op='INSERT' then
    insert into public.worker_assignment_history(assignment_id,worker_id,branch_id,event_type,details,changed_by)
    values(new.id,new.worker_id,new.branch_id,'created',jsonb_build_object('role',new.role_name_snapshot,'department',new.department_name_snapshot,'start_date',new.start_date,'supervisor_user_id',new.supervisor_user_id),auth.uid());
    return new;
  end if;
  if new.assignment_status is distinct from old.assignment_status and new.assignment_status='closed' then
    insert into public.worker_assignment_history(assignment_id,worker_id,branch_id,event_type,details,changed_by)
    values(new.id,new.worker_id,new.branch_id,'closed',jsonb_build_object('previous_status',old.assignment_status,'end_date',new.end_date,'reason',new.assignment_notes),auth.uid());
  elsif row(new.branch_id,new.role_name_snapshot,new.department_name_snapshot,new.supervisor_user_id,new.start_date,new.end_date,new.expected_service_days,new.expected_services_per_month,new.assignment_notes)
     is distinct from row(old.branch_id,old.role_name_snapshot,old.department_name_snapshot,old.supervisor_user_id,old.start_date,old.end_date,old.expected_service_days,old.expected_services_per_month,old.assignment_notes) then
    insert into public.worker_assignment_history(assignment_id,worker_id,branch_id,event_type,details,changed_by)
    values(new.id,new.worker_id,new.branch_id,'updated',jsonb_build_object('old_branch_id',old.branch_id,'new_branch_id',new.branch_id,'old_role',old.role_name_snapshot,'new_role',new.role_name_snapshot,'old_department',old.department_name_snapshot,'new_department',new.department_name_snapshot),auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists worker_assignment_history_capture on public.worker_assignments;
create trigger worker_assignment_history_capture
  after insert or update on public.worker_assignments
  for each row execute function public.capture_worker_assignment_history();

-- Apply approved employment events to the worker account. Only the Owner approval
-- policy below can transition an event into approved state.
create or replace function public.apply_due_worker_employment_events()
returns integer language plpgsql security definer set search_path=public
as $$
declare
  event_row public.worker_employment_events%rowtype;
  applied_count integer := 0;
  prior_assignment public.worker_assignments%rowtype;
  worker_row public.workers%rowtype;
begin
  if not public.is_admin_owner() then
    raise exception 'Only Admin Owner 1 may apply due employment events.';
  end if;
  for event_row in
    select * from public.worker_employment_events
    where event_status='approved' and applied_at is null and effective_date <= current_date
    order by effective_date, submitted_at
    for update
  loop
    select * into worker_row from public.workers where id=event_row.worker_id for update;
    if not found then continue; end if;
    if event_row.event_type in ('resignation','retirement','termination') then
      update public.worker_assignments
        set assignment_status='closed',end_date=greatest(start_date,event_row.effective_date-1),updated_at=now(),
            assignment_notes=concat_ws(E'\n',nullif(assignment_notes,''),'Closed by approved ' || event_row.event_type || ' event.')
        where worker_id=event_row.worker_id and assignment_status='active';
      if event_row.event_type='resignation' then
        update public.workers set approval_status='resigned',updated_at=now() where id=event_row.worker_id;
      elsif event_row.event_type='retirement' then
        update public.workers set approval_status='retired',updated_at=now() where id=event_row.worker_id;
      else
        update public.workers set approval_status='terminated',updated_at=now() where id=event_row.worker_id;
      end if;
    elsif event_row.event_type='leave' then
      update public.workers set approval_status='on_leave',updated_at=now() where id=event_row.worker_id;
    elsif event_row.event_type in ('return_from_leave','reactivation') then
      update public.workers set approval_status='active',updated_at=now() where id=event_row.worker_id;
    elsif event_row.event_type='transfer' then
      update public.worker_assignments
        set assignment_status='closed',end_date=greatest(start_date,event_row.effective_date-1),updated_at=now()
        where worker_id=event_row.worker_id and assignment_status='active';
      update public.workers set branch_id=event_row.new_branch_id,approval_status='active',updated_at=now() where id=event_row.worker_id;
      insert into public.worker_assignments(worker_id,branch_id,worker_role_id,role_name_snapshot,department_name_snapshot,start_date,expected_service_days,expected_services_per_month,assignment_notes,assignment_status,created_by)
      select w.id,event_row.new_branch_id,w.worker_role_id,coalesce(wr.role_name,'Transferred worker'),coalesce(d.department_name,'Unassigned'),event_row.effective_date,'{}',0,'Created from an owner-approved transfer event.','active',auth.uid()
      from public.workers w
      left join public.worker_roles wr on wr.id=w.worker_role_id
      left join public.departments d on d.id=w.department_id
      where w.id=event_row.worker_id;
    end if;
    update public.worker_employment_events set applied_at=now() where id=event_row.id and applied_at is null;
    applied_count := applied_count + 1;
  end loop;
  return applied_count;
end;
$$;

-- The event trigger calls the owner-gated due-event routine. Future-dated events remain
-- approved but unapplied until their effective date; Owner 1 can run the routine daily.
create or replace function public.apply_approved_worker_employment_event()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  if new.event_status='approved' and new.applied_at is null and new.effective_date <= current_date then
    perform public.apply_due_worker_employment_events();
  end if;
  return new;
end;
$$;
drop trigger if exists apply_approved_worker_employment_event_trigger on public.worker_employment_events;
create trigger apply_approved_worker_employment_event_trigger
  after insert or update of event_status on public.worker_employment_events
  for each row execute function public.apply_approved_worker_employment_event();

-- Strengthen the existing sensitive lifecycle guard (salary and employment outcomes
-- must not be controlled by monitoring/branch staff).
create or replace function public.guard_owner_worker_lifecycle()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  -- A service-role Edge Function is trusted server code and independently verifies
  -- the signed-in Admin Owner before making lifecycle changes. Ordinary users must
  -- always pass the database-level Owner 1 check.
  if new.branch_id is distinct from old.branch_id
     and coalesce(auth.role(),'') <> 'service_role'
     and not public.is_admin_owner() then
    raise exception 'Only Admin Owner 1 may change a worker main branch field.';
  end if;
  if new.approval_status is distinct from old.approval_status then
    if new.approval_status in ('suspended','sacked','resigned','retired','terminated','transferred','inactive')
       or (old.approval_status in ('suspended','sacked','resigned','retired','terminated','transferred','inactive') and new.approval_status='active') then
      if coalesce(auth.role(),'') <> 'service_role' and not public.is_admin_owner() then
        raise exception 'Only Admin Owner 1 may approve a final worker employment status change.';
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_owner_worker_lifecycle_trigger on public.workers;
create trigger guard_owner_worker_lifecycle_trigger
  before update on public.workers
  for each row execute function public.guard_owner_worker_lifecycle();

-- RLS for all accountability records.
alter table public.worker_assignments enable row level security;
alter table public.worker_assignment_history enable row level security;
alter table public.worker_monthly_verifications enable row level security;
alter table public.branch_monthly_reports enable row level security;
alter table public.worker_monitoring_flags enable row level security;
alter table public.worker_performance_reviews enable row level security;
alter table public.worker_employment_events enable row level security;
alter table public.worker_payroll_verification_batches enable row level security;
alter table public.worker_payroll_verification_items enable row level security;

-- Workers table branch-scoped visibility for Branch Supervisors; no global view_workers
-- permission is granted to the Branch Supervisor role.
drop policy if exists "branch supervisors read workers in assigned branch" on public.workers;
create policy "branch supervisors read workers in assigned branch"
  on public.workers for select to authenticated
  using (public.can_access_accountability_branch(branch_id));
drop policy if exists "branch supervisors read workers through assignment branch" on public.workers;
create policy "branch supervisors read workers through assignment branch"
  on public.workers for select to authenticated
  using (exists (
    select 1 from public.worker_assignments wa
    where wa.worker_id=workers.id and wa.assignment_status='active'
      and public.can_access_accountability_branch(wa.branch_id)
  ));

-- Assignment register and history.
drop policy if exists "worker reads own assignments or scoped admins read" on public.worker_assignments;
create policy "worker reads own assignments or scoped admins read"
  on public.worker_assignments for select to authenticated
  using (worker_id=auth.uid() or public.can_access_accountability_branch(branch_id));
drop policy if exists "authorized admins create assignments" on public.worker_assignments;
create policy "authorized admins create assignments"
  on public.worker_assignments for insert to authenticated
  with check (public.has_admin_permission('manage_assignments') and public.can_access_accountability_branch(branch_id) and created_by=auth.uid());
drop policy if exists "authorized admins update assignments" on public.worker_assignments;
create policy "authorized admins update assignments"
  on public.worker_assignments for update to authenticated
  using (public.has_admin_permission('manage_assignments') and public.can_access_accountability_branch(branch_id))
  with check (public.has_admin_permission('manage_assignments') and public.can_access_accountability_branch(branch_id));
drop policy if exists "worker reads own assignment history or scoped admins" on public.worker_assignment_history;
create policy "worker reads own assignment history or scoped admins"
  on public.worker_assignment_history for select to authenticated
  using (worker_id=auth.uid() or public.can_access_accountability_branch(branch_id));

-- Monthly verification: worker may read their own status; branch supervisors can update
-- only workers in their assigned branch; Monitoring/Owner may oversee all branches.
drop policy if exists "workers read own monthly verification or admins read scoped" on public.worker_monthly_verifications;
create policy "workers read own monthly verification or admins read scoped"
  on public.worker_monthly_verifications for select to authenticated
  using (worker_id=auth.uid() or public.can_access_accountability_branch(branch_id));
drop policy if exists "authorized staff create monthly verification" on public.worker_monthly_verifications;
create policy "authorized staff create monthly verification"
  on public.worker_monthly_verifications for insert to authenticated
  with check ((public.has_admin_permission('manage_worker_monitoring') or public.has_admin_permission('verify_branch_workers')) and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id) and (verified_by is null or verified_by=auth.uid()));
drop policy if exists "authorized staff update monthly verification" on public.worker_monthly_verifications;
create policy "authorized staff update monthly verification"
  on public.worker_monthly_verifications for update to authenticated
  using ((public.has_admin_permission('manage_worker_monitoring') or public.has_admin_permission('verify_branch_workers')) and public.can_access_accountability_branch(branch_id))
  with check ((public.has_admin_permission('manage_worker_monitoring') or public.has_admin_permission('verify_branch_workers')) and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id) and (verified_by is null or verified_by=auth.uid()));

-- Rework attendance policies to add self-check-in and branch-scoped supervisor recording.
drop policy if exists "workers and attendance admins read attendance" on public.worker_attendance;
drop policy if exists "authorized attendance admins record attendance" on public.worker_attendance;
drop policy if exists "workers read own attendance or scoped admins read" on public.worker_attendance;
create policy "workers read own attendance or scoped admins read"
  on public.worker_attendance for select to authenticated
  using (worker_id=auth.uid() or public.has_admin_permission('manage_attendance') or (branch_id is not null and public.can_access_accountability_branch(branch_id)));
drop policy if exists "workers self check in or admins record branch attendance" on public.worker_attendance;
create policy "workers self check in or admins record branch attendance"
  on public.worker_attendance for insert to authenticated
  with check (
    (worker_id=auth.uid() and source='worker_checkin' and recorded_by=auth.uid() and branch_id is not null and public.worker_is_assigned_to_branch(worker_id,branch_id))
    or ((public.has_admin_permission('manage_attendance') or public.has_admin_permission('record_branch_attendance')) and branch_id is not null and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id) and recorded_by=auth.uid())
  );
drop policy if exists "authorized attendance admins update attendance" on public.worker_attendance;
create policy "authorized attendance admins update attendance"
  on public.worker_attendance for update to authenticated
  using ((public.has_admin_permission('manage_attendance') or public.has_admin_permission('record_branch_attendance')) and branch_id is not null and public.can_access_accountability_branch(branch_id))
  with check ((public.has_admin_permission('manage_attendance') or public.has_admin_permission('record_branch_attendance')) and branch_id is not null and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id));

-- Monthly branch reports.
drop policy if exists "authorized users read branch monthly reports" on public.branch_monthly_reports;
create policy "authorized users read branch monthly reports"
  on public.branch_monthly_reports for select to authenticated
  using (public.can_access_accountability_branch(branch_id));
drop policy if exists "branch supervisors submit monthly reports" on public.branch_monthly_reports;
create policy "branch supervisors submit monthly reports"
  on public.branch_monthly_reports for insert to authenticated
  with check ((public.has_admin_permission('manage_branch_reports') or public.has_admin_permission('manage_worker_monitoring')) and public.can_access_accountability_branch(branch_id) and submitted_by=auth.uid());
drop policy if exists "branch report managers update reports" on public.branch_monthly_reports;
create policy "branch report managers update reports"
  on public.branch_monthly_reports for update to authenticated
  using ((public.has_admin_permission('manage_branch_reports') or public.has_admin_permission('manage_worker_monitoring')) and public.can_access_accountability_branch(branch_id))
  with check ((public.has_admin_permission('manage_branch_reports') or public.has_admin_permission('manage_worker_monitoring')) and public.can_access_accountability_branch(branch_id));

-- Monitoring flags.
drop policy if exists "authorized staff read scoped monitoring flags" on public.worker_monitoring_flags;
create policy "authorized staff read scoped monitoring flags"
  on public.worker_monitoring_flags for select to authenticated
  using (public.can_access_accountability_branch(worker_monitoring_flags.branch_id) and public.worker_is_assigned_to_branch(worker_monitoring_flags.worker_id,worker_monitoring_flags.branch_id));
drop policy if exists "authorized staff create monitoring flags" on public.worker_monitoring_flags;
create policy "authorized staff create monitoring flags"
  on public.worker_monitoring_flags for insert to authenticated
  with check ((public.has_admin_permission('manage_worker_monitoring') or public.has_admin_permission('verify_branch_workers')) and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id) and created_by=auth.uid());
drop policy if exists "monitoring staff resolve scoped flags" on public.worker_monitoring_flags;
create policy "monitoring staff resolve scoped flags"
  on public.worker_monitoring_flags for update to authenticated
  using ((public.has_admin_permission('manage_worker_monitoring') or public.has_admin_permission('verify_branch_workers')) and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id))
  with check ((public.has_admin_permission('manage_worker_monitoring') or public.has_admin_permission('verify_branch_workers')) and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id));

-- Performance reviews: reviewers may write; workers may read reviews marked visible.
drop policy if exists "workers read visible reviews or authorized reviewers read" on public.worker_performance_reviews;
create policy "workers read visible reviews or authorized reviewers read"
  on public.worker_performance_reviews for select to authenticated
  using ((worker_id=auth.uid() and worker_visible=true) or (branch_id is not null and public.can_access_accountability_branch(branch_id)));
drop policy if exists "authorized reviewers create performance reviews" on public.worker_performance_reviews;
create policy "authorized reviewers create performance reviews"
  on public.worker_performance_reviews for insert to authenticated
  with check (public.has_admin_permission('review_performance') and branch_id is not null and public.can_access_accountability_branch(branch_id) and public.worker_is_assigned_to_branch(worker_id,branch_id) and reviewer_id=auth.uid());
drop policy if exists "owner updates performance reviews" on public.worker_performance_reviews;
create policy "owner updates performance reviews"
  on public.worker_performance_reviews for update to authenticated
  using (public.is_admin_owner()) with check (public.is_admin_owner());

-- Employment events: recommendations may be submitted; only Owner 1 can approve/reject.
drop policy if exists "authorized users read employment events" on public.worker_employment_events;
create policy "authorized users read employment events"
  on public.worker_employment_events for select to authenticated
  using (
    public.is_admin_owner()
    or (public.has_admin_permission('view_employment_records') and (branch_id is null or public.can_access_accountability_branch(branch_id)))
    or submitted_by=auth.uid()
    or (worker_employment_events.branch_id is not null and public.can_access_accountability_branch(worker_employment_events.branch_id) and public.worker_is_assigned_to_branch(worker_employment_events.worker_id,worker_employment_events.branch_id))
  );
drop policy if exists "authorized admins submit employment recommendations" on public.worker_employment_events;
create policy "authorized admins or worker submit employment events"
  on public.worker_employment_events for insert to authenticated
  with check (
    (
      (public.is_admin_owner() or public.has_admin_permission('manage_employment_records'))
      and submitted_by=auth.uid()
      and (event_status='submitted' or (event_status='approved' and public.is_admin_owner()))
      and (public.is_admin_owner() or (worker_employment_events.branch_id is not null and public.can_access_accountability_branch(worker_employment_events.branch_id) and public.worker_is_assigned_to_branch(worker_employment_events.worker_id,worker_employment_events.branch_id)))
    )
    or (
      worker_id=auth.uid()
      and submitted_by=auth.uid()
      and event_type='resignation'
      and event_status='submitted'
      and branch_id is not null
      and public.worker_is_assigned_to_branch(worker_id,branch_id)
      and exists (select 1 from public.workers w where w.id=auth.uid() and w.approval_status='active')
    )
  );
drop policy if exists "only owner approves employment events" on public.worker_employment_events;
create policy "only owner approves employment events"
  on public.worker_employment_events for update to authenticated
  using (public.is_admin_owner()) with check (public.is_admin_owner());
drop policy if exists "only owner deletes employment events" on public.worker_employment_events;
create policy "only owner deletes employment events"
  on public.worker_employment_events for delete to authenticated using (public.is_admin_owner());

-- Payroll controls: finance prepares; Owner 1 resolves exceptions and approves final batch.
drop policy if exists "finance and owner view payroll verification batches" on public.worker_payroll_verification_batches;
create policy "finance and owner view payroll verification batches"
  on public.worker_payroll_verification_batches for select to authenticated
  using (public.is_admin_owner() or public.has_admin_permission('view_payroll_verification'));
drop policy if exists "finance prepares payroll batches" on public.worker_payroll_verification_batches;
create policy "finance prepares payroll batches"
  on public.worker_payroll_verification_batches for insert to authenticated
  with check (public.has_admin_permission('manage_payroll_verification') and prepared_by=auth.uid() and batch_status in ('draft','prepared'));
drop policy if exists "finance updates draft payroll batches owner approves" on public.worker_payroll_verification_batches;
create policy "finance updates draft payroll batches owner approves"
  on public.worker_payroll_verification_batches for update to authenticated
  using ((public.has_admin_permission('manage_payroll_verification') and batch_status<>'owner_approved') or public.is_admin_owner())
  with check (
    (public.has_admin_permission('manage_payroll_verification') and batch_status in ('draft','prepared') and (prepared_by is null or prepared_by=auth.uid()))
    or (public.is_admin_owner() and (batch_status in ('prepared','owner_approved','rejected')))
  );
drop policy if exists "finance and owner read payroll verification items" on public.worker_payroll_verification_items;
create policy "finance and owner read payroll verification items"
  on public.worker_payroll_verification_items for select to authenticated
  using (public.is_admin_owner() or public.has_admin_permission('view_payroll_verification'));
drop policy if exists "finance prepares payroll verification items" on public.worker_payroll_verification_items;
create policy "finance prepares payroll verification items"
  on public.worker_payroll_verification_items for insert to authenticated
  with check (
    public.has_admin_permission('manage_payroll_verification')
    and exists (select 1 from public.worker_payroll_verification_batches b where b.id=batch_id and b.batch_status in ('draft','prepared'))
    and exists (select 1 from public.workers w where w.id=worker_id)
    and (branch_id is null or public.worker_is_assigned_to_branch(worker_id,branch_id))
  );
drop policy if exists "owner resolves payroll exceptions" on public.worker_payroll_verification_items;
create policy "owner resolves payroll exceptions"
  on public.worker_payroll_verification_items for update to authenticated
  using (public.is_admin_owner()) with check (public.is_admin_owner());

-- Allow authorized accountability records to be reflected in the existing audit table.
drop policy if exists "authorized admins append accountability audit entries" on public.admin_audit_log;
create policy "authorized admins append accountability audit entries"
  on public.admin_audit_log for insert to authenticated
  with check (actor_id=auth.uid() and (
    public.is_admin_owner() or public.has_admin_permission('view_worker_monitoring')
    or public.has_admin_permission('verify_branch_workers') or public.has_admin_permission('manage_assignments')
    or public.has_admin_permission('review_performance') or public.has_admin_permission('manage_employment_records')
    or public.has_admin_permission('manage_payroll_verification')
  ));

-- Seed the two recommended accountability roles, using permission keys consumed by
-- has_admin_permission(). No owner-level or salary permissions are granted to them.
insert into public.admin_roles(role_name,job_description,duties,standards,permissions)
values
(
 'Workers Monitoring & Accountability Administrator',
 'Monitors worker assignments, attendance, monthly verification, inactivity alerts, branch reports and performance reviews across the church. This role gathers evidence and recommendations but cannot independently change employment status or authorize payroll.',
 '["Review active worker assignments and confirm each worker has a current branch, role, start date and expected service schedule.","Review attendance records and monthly branch verification reports; follow up on missing or inconsistent records.","Investigate potential inactivity flags fairly, record evidence and allow workers and supervisors to explain exceptions.","Prepare monitoring summaries for Admin Owner 1, including possible resignations, retirements, transfers or prolonged absence.","Coordinate annual performance reviews and retain dated evidence and recommendations.","Refer final employment status changes and salary decisions to Admin Owner 1.","Protect personal and attendance information and maintain an audit trail."]'::jsonb,
 'Impartiality, evidence-based reporting, confidentiality, fairness, consistency, safeguarding awareness and due process.',
 '["view_workers","view_worker_monitoring","manage_worker_monitoring","manage_assignments","view_branch_reports","review_performance","view_employment_records","manage_employment_records","view_reports"]'::jsonb
),
(
 'Branch Supervisor',
 'Confirms worker activity and service attendance at one church branch assigned by Admin Owner 1. Access is limited to that branch and cannot be used to change worker salaries or make final employment decisions.',
 '["Confirm the list of workers assigned to the branch and report placement changes promptly.","Record attendance at scheduled services, meetings, outreach and approved events accurately.","Complete monthly verification for every worker assigned to the branch.","Submit a monthly branch report with services held, attendance totals and follow-up concerns.","Report possible resignations, prolonged absence, relocation or retirement to Monitoring and Admin Owner 1.","Give workers a fair opportunity to explain absence, illness, family emergencies, approved leave or record errors.","Do not set salaries, approve payroll, appoint administrators or approve final employment changes."]'::jsonb,
 'Local knowledge, accuracy, reliability, fairness, respectful communication, confidentiality and timely reporting.',
 '["verify_branch_workers","view_branch_reports","manage_branch_reports","record_branch_attendance","view_worker_monitoring","review_performance","manage_employment_records"]'::jsonb
)
on conflict(role_name) do update set
  job_description=excluded.job_description,
  duties=excluded.duties,
  standards=excluded.standards,
  permissions=excluded.permissions,
  updated_at=now();

update public.admin_roles
set permissions=(
  select coalesce(jsonb_agg(distinct permission), '[]'::jsonb)
  from jsonb_array_elements_text(coalesce(public.admin_roles.permissions,'[]'::jsonb) || '["view_payroll_verification","manage_payroll_verification"]'::jsonb) as p(permission)
)
where role_name='Finance & Salary Administrator';

-- Minimum grants for Supabase client use. RLS remains the controlling boundary.
grant select, insert, update on public.worker_assignments to authenticated;
grant select, insert, update on public.worker_attendance to authenticated;
grant select on public.worker_assignment_history to authenticated;
grant select, insert, update on public.worker_monthly_verifications to authenticated;
grant select, insert, update on public.branch_monthly_reports to authenticated;
grant select, insert, update on public.worker_monitoring_flags to authenticated;
grant select, insert, update on public.worker_performance_reviews to authenticated;
grant select, insert, update, delete on public.worker_employment_events to authenticated;
grant select, insert, update on public.worker_payroll_verification_batches to authenticated;
grant select, insert, update on public.worker_payroll_verification_items to authenticated;
grant execute on function public.can_access_accountability_branch(uuid) to authenticated;
grant execute on function public.worker_is_assigned_to_branch(uuid,uuid) to authenticated;
grant execute on function public.apply_due_worker_employment_events() to authenticated;

commit;
