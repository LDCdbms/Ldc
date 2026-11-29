-- Church attendance returns submitted by pastors and consolidated by the LDC Branch Attendance Manager.
-- Apply after the initial schema, branches/announcements, onboarding and worker-accountability migrations.
-- Additive migration: does not remove existing attendance or worker records.
begin;

create table if not exists public.church_service_attendance_reports (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.church_branches(id) on delete restrict,
  pastor_id uuid not null references public.workers(id) on delete restrict,
  service_date date not null,
  service_type text not null check (service_type in ('sunday_service','revival','bible_study','prayer_meeting','others')),
  other_service_name text,
  men_count integer not null default 0 check (men_count >= 0),
  women_count integer not null default 0 check (women_count >= 0),
  children_count integer not null default 0 check (children_count >= 0),
  boys_count integer not null default 0 check (boys_count >= 0),
  girls_count integer not null default 0 check (girls_count >= 0),
  newcomers_count integer not null default 0 check (newcomers_count >= 0),
  -- Children includes boys and girls. Newcomers are included in the relevant count, not added again.
  total_attendance integer generated always as (men_count + women_count + children_count) stored,
  pastor_note text,
  report_status text not null default 'pending' check (report_status in ('pending','reviewed','needs_correction')),
  review_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((service_type='others' and nullif(trim(other_service_name),'') is not null) or (service_type<>'others' and other_service_name is null)),
  check (boys_count + girls_count <= children_count),
  check (newcomers_count <= men_count + women_count + children_count),
  unique(branch_id, service_date, service_type)
);
create index if not exists church_service_attendance_branch_date_idx
  on public.church_service_attendance_reports(branch_id,service_date desc);
create index if not exists church_service_attendance_pastor_date_idx
  on public.church_service_attendance_reports(pastor_id,service_date desc);
create index if not exists church_service_attendance_status_date_idx
  on public.church_service_attendance_reports(report_status,service_date desc);

create table if not exists public.monthly_church_attendance_reports (
  id uuid primary key default gen_random_uuid(),
  report_month date not null,
  report_version integer not null check (report_version > 0),
  report_status text not null default 'sent_to_owner' check (report_status in ('sent_to_owner','owner_received','returned_for_correction')),
  total_services integer not null default 0 check (total_services >= 0),
  total_attendance bigint not null default 0 check (total_attendance >= 0),
  total_branches integer not null default 0 check (total_branches >= 0),
  branches_reported integer not null default 0 check (branches_reported >= 0),
  missing_branch_names jsonb not null default '[]'::jsonb,
  excluded_reports integer not null default 0 check (excluded_reports >= 0),
  totals jsonb not null default '{}'::jsonb,
  branch_summaries jsonb not null default '[]'::jsonb,
  submitted_by uuid not null references auth.users(id),
  submitted_at timestamptz not null default now(),
  owner_reviewed_by uuid references auth.users(id),
  owner_reviewed_at timestamptz,
  owner_note text,
  unique(report_month,report_version),
  check (extract(day from report_month)=1)
);
create index if not exists monthly_church_attendance_reports_month_idx
  on public.monthly_church_attendance_reports(report_month desc,report_version desc);

-- Add the administrator role to the database catalogue. The owner appoints a worker
-- to this role in the Admin Portal and the role's permissions become active after acknowledgement.
insert into public.admin_roles(role_name,job_description,duties,standards,permissions)
values (
  'LDC BRANCH ATTENDANCE MANAGER',
  'Receives and reviews church service membership attendance submitted by pastors across all active branches, checks completeness, prepares the monthly consolidated attendance report and submits it to Admin Owner 1.',
  '[
    "Monitor new attendance returns submitted by pastors and confirm the branch, service date and service type.",
    "Review Men, Women and Children counts and check that Boys and Girls are valid breakdowns of the Children total.",
    "Treat newcomer counts as a subset of total attendance to prevent double-counting.",
    "Return incomplete or inconsistent reports to the submitting pastor with a clear correction note.",
    "Follow up on branches that have not submitted service attendance for the month.",
    "Prepare a branch-by-branch monthly attendance summary covering all active branches and service types.",
    "Submit the consolidated monthly report to Admin Owner 1 and retain submission history.",
    "Export and print monthly summaries; protect member attendance information.",
    "Never alter a pastor’s original figures without a documented correction and never make salary or employment decisions."
  ]'::jsonb,
  'Accuracy, completeness, impartial review, timely reporting, confidentiality, traceable corrections and clear communication.',
  '["view_church_attendance_submissions","review_church_attendance_submissions","submit_monthly_church_attendance","view_branches"]'::jsonb
)
on conflict(role_name) do update set
  job_description=excluded.job_description,
  duties=excluded.duties,
  standards=excluded.standards,
  permissions=excluded.permissions,
  updated_at=now();

-- The LDC BRANCH ATTENDANCE MANAGER is a church-wide role, so it must not be branch-scoped.
create or replace function public.require_global_attendance_manager_scope()
returns trigger
language plpgsql security definer set search_path=public
as $$
declare v_role_name text;
begin
  select ar.role_name into v_role_name
  from public.admin_roles ar where ar.id=new.admin_role_id;
  if upper(coalesce(v_role_name,''))='LDC BRANCH ATTENDANCE MANAGER'
     and new.assigned_branch_id is not null then
    raise exception 'The LDC BRANCH ATTENDANCE MANAGER must have church-wide access with no assigned branch.';
  end if;
  return new;
end;
$$;
drop trigger if exists require_global_attendance_manager_scope_trigger on public.admin_members;
create trigger require_global_attendance_manager_scope_trigger
  before insert or update of admin_role_id,assigned_branch_id on public.admin_members
  for each row execute function public.require_global_attendance_manager_scope();

create or replace function public.is_active_pastor_for_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select exists (
    select 1
    from public.workers w
    join public.worker_roles wr on wr.id=w.worker_role_id
    join public.worker_assignments wa on wa.worker_id=w.id and wa.assignment_status='active'
    where w.id=auth.uid()
      and w.approval_status='active'
      and wa.branch_id=p_branch_id
      and wr.role_name ilike '%pastor%'
  );
$$;

create or replace function public.can_manage_church_attendance_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select public.is_admin_owner() or exists (
    select 1 from public.admin_members am
    where am.user_id=auth.uid() and am.is_active=true
      and public.has_admin_permission('view_church_attendance_submissions')
      and (am.assigned_branch_id is null or am.assigned_branch_id=p_branch_id)
  );
$$;

alter table public.church_service_attendance_reports enable row level security;
drop policy if exists church_service_attendance_select on public.church_service_attendance_reports;
create policy church_service_attendance_select on public.church_service_attendance_reports
for select to authenticated
using (pastor_id=auth.uid() or public.can_manage_church_attendance_branch(branch_id));
drop policy if exists church_service_attendance_insert on public.church_service_attendance_reports;
create policy church_service_attendance_insert on public.church_service_attendance_reports
for insert to authenticated
with check (
  pastor_id=auth.uid()
  and report_status='pending'
  and public.is_active_pastor_for_branch(branch_id)
  and (service_type<>'others' or nullif(trim(other_service_name),'') is not null)
);
drop policy if exists church_service_attendance_corrected_update on public.church_service_attendance_reports;
create policy church_service_attendance_corrected_update on public.church_service_attendance_reports
for update to authenticated
using (pastor_id=auth.uid() and report_status='needs_correction' and public.is_active_pastor_for_branch(branch_id))
with check (pastor_id=auth.uid() and report_status='pending' and public.is_active_pastor_for_branch(branch_id));
grant select,insert,update on public.church_service_attendance_reports to authenticated;

-- Extend the audit-log insert rule to the dedicated church-attendance permissions.
drop policy if exists "authorized admins append accountability audit entries" on public.admin_audit_log;
create policy "authorized admins append accountability audit entries"
  on public.admin_audit_log for insert to authenticated
  with check (actor_id=auth.uid() and (
    public.is_admin_owner()
    or public.has_admin_permission('view_worker_monitoring')
    or public.has_admin_permission('verify_branch_workers')
    or public.has_admin_permission('manage_assignments')
    or public.has_admin_permission('review_performance')
    or public.has_admin_permission('manage_employment_records')
    or public.has_admin_permission('manage_payroll_verification')
    or public.has_admin_permission('view_church_attendance_submissions')
    or public.has_admin_permission('review_church_attendance_submissions')
    or public.has_admin_permission('submit_monthly_church_attendance')
  ));

-- The manager must use RPC review so the role can update only review fields, not rewrite a pastor's counts.
create or replace function public.review_church_service_attendance_report(
  p_report_id uuid,
  p_status text,
  p_review_note text default null
) returns public.church_service_attendance_reports
language plpgsql security definer set search_path=public
as $$
declare v_report public.church_service_attendance_reports;
begin
  if p_status not in ('reviewed','needs_correction') then raise exception 'Invalid attendance review status.'; end if;
  select * into v_report from public.church_service_attendance_reports where id=p_report_id for update;
  if not found then raise exception 'Attendance report not found.'; end if;
  if v_report.report_status='needs_correction' and p_status='reviewed' then
    raise exception 'The pastor must resubmit the corrected attendance return before it can be marked reviewed.';
  end if;
  if not public.can_manage_church_attendance_branch(v_report.branch_id)
     or not public.has_admin_permission('review_church_attendance_submissions') then
    if not public.is_admin_owner() then raise exception 'Not authorized to review this branch attendance return.'; end if;
  end if;
  if p_status='needs_correction' and nullif(trim(p_review_note),'') is null then
    raise exception 'A correction note is required.';
  end if;
  update public.church_service_attendance_reports
  set report_status=p_status,review_note=nullif(trim(p_review_note),''),reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now()
  where id=p_report_id returning * into v_report;
  insert into public.admin_audit_log(actor_id,action,details)
  values(auth.uid(),'Pastor church attendance reviewed',jsonb_build_object('report_id',p_report_id,'status',p_status,'branch_id',v_report.branch_id));
  return v_report;
end;
$$;
grant execute on function public.review_church_service_attendance_report(uuid,text,text) to authenticated;

alter table public.monthly_church_attendance_reports enable row level security;
drop policy if exists monthly_church_attendance_select on public.monthly_church_attendance_reports;
create policy monthly_church_attendance_select on public.monthly_church_attendance_reports
for select to authenticated
using (public.is_admin_owner() or submitted_by=auth.uid());
grant select on public.monthly_church_attendance_reports to authenticated;

create or replace function public.submit_monthly_church_attendance_report(p_report_month date)
returns public.monthly_church_attendance_reports
language plpgsql security definer set search_path=public
as $$
declare
  v_month date := date_trunc('month',p_report_month)::date;
  v_report public.monthly_church_attendance_reports;
  v_version integer;
  v_summaries jsonb;
  v_totals jsonb;
  v_missing jsonb;
  v_total_services integer;
  v_total_attendance bigint;
  v_total_branches integer;
  v_branches_reported integer;
  v_excluded integer;
begin
  if not (public.is_admin_owner() or public.has_admin_permission('submit_monthly_church_attendance')) then
    raise exception 'Not authorized to submit monthly church attendance.';
  end if;
  if exists(select 1 from public.church_service_attendance_reports r where r.service_date>=v_month and r.service_date<(v_month+interval '1 month') and r.report_status='pending'
    and public.can_manage_church_attendance_branch(r.branch_id)) then
    raise exception 'Review all pending pastor attendance returns before submitting the monthly report.';
  end if;

  with active_branches as (
    select b.id,b.branch_name
    from public.church_branches b
    where b.branch_status='active' and public.can_manage_church_attendance_branch(b.id)
  ),
  branch_rows as (
    select b.id branch_id,b.branch_name,
      count(r.id) filter(where r.report_status='reviewed')::integer services,
      coalesce(sum(r.men_count) filter(where r.report_status='reviewed'),0)::bigint men,
      coalesce(sum(r.women_count) filter(where r.report_status='reviewed'),0)::bigint women,
      coalesce(sum(r.children_count) filter(where r.report_status='reviewed'),0)::bigint children,
      coalesce(sum(r.boys_count) filter(where r.report_status='reviewed'),0)::bigint boys,
      coalesce(sum(r.girls_count) filter(where r.report_status='reviewed'),0)::bigint girls,
      coalesce(sum(r.newcomers_count) filter(where r.report_status='reviewed'),0)::bigint newcomers,
      coalesce(sum(r.total_attendance) filter(where r.report_status='reviewed'),0)::bigint total,
      coalesce(jsonb_agg(jsonb_build_object('date',r.service_date,'service_type',r.service_type,'other_service_name',r.other_service_name,'pastor_id',r.pastor_id,'men',r.men_count,'women',r.women_count,'children',r.children_count,'boys',r.boys_count,'girls',r.girls_count,'newcomers',r.newcomers_count,'total',r.total_attendance) order by r.service_date,r.service_type) filter(where r.report_status='reviewed'),'[]'::jsonb) services_detail
    from active_branches b
    left join public.church_service_attendance_reports r on r.branch_id=b.id and r.service_date>=v_month and r.service_date<(v_month+interval '1 month')
    group by b.id,b.branch_name
  )
  select
    coalesce(jsonb_agg(jsonb_build_object('branch_id',branch_id,'name',branch_name,'services',services,'men',men,'women',women,'children',children,'boys',boys,'girls',girls,'newcomers',newcomers,'total',total,'missing',services=0,'service_breakdown',services_detail) order by branch_name),'[]'::jsonb),
    jsonb_build_object('men',coalesce(sum(men),0),'women',coalesce(sum(women),0),'children',coalesce(sum(children),0),'boys',coalesce(sum(boys),0),'girls',coalesce(sum(girls),0),'newcomers',coalesce(sum(newcomers),0),'total',coalesce(sum(total),0)),
    coalesce(sum(services),0)::integer,
    coalesce(sum(total),0)::bigint,
    count(*)::integer,
    count(*) filter(where services>0)::integer,
    coalesce(jsonb_agg(branch_name order by branch_name) filter(where services=0),'[]'::jsonb)
  into v_summaries,v_totals,v_total_services,v_total_attendance,v_total_branches,v_branches_reported,v_missing
  from branch_rows;

  select count(*) into v_excluded from public.church_service_attendance_reports r
   where r.service_date>=v_month and r.service_date<(v_month+interval '1 month') and r.report_status='needs_correction'
     and public.can_manage_church_attendance_branch(r.branch_id);
  select coalesce(max(report_version),0)+1 into v_version from public.monthly_church_attendance_reports where report_month=v_month;
  insert into public.monthly_church_attendance_reports(
    report_month,report_version,report_status,total_services,total_attendance,total_branches,branches_reported,missing_branch_names,excluded_reports,totals,branch_summaries,submitted_by
  ) values(
    v_month,v_version,'sent_to_owner',v_total_services,v_total_attendance,v_total_branches,v_branches_reported,v_missing,v_excluded,v_totals,v_summaries,auth.uid()
  ) returning * into v_report;
  insert into public.admin_audit_log(actor_id,action,details)
  values(auth.uid(),'Monthly church attendance report sent to Admin Owner 1',jsonb_build_object('report_id',v_report.id,'month',v_month,'branches_reported',v_branches_reported,'total_branches',v_total_branches,'total_attendance',v_total_attendance));
  return v_report;
end;
$$;
grant execute on function public.submit_monthly_church_attendance_report(date) to authenticated;

create or replace function public.review_monthly_church_attendance_report(
  p_report_id uuid,
  p_decision text,
  p_owner_note text default null
) returns public.monthly_church_attendance_reports
language plpgsql security definer set search_path=public
as $$
declare v_report public.monthly_church_attendance_reports;
begin
  if not public.is_admin_owner() then raise exception 'Only Admin Owner 1 can review consolidated monthly church attendance reports.'; end if;
  if p_decision not in ('owner_received','returned_for_correction') then raise exception 'Invalid owner decision.'; end if;
  if p_decision='returned_for_correction' and nullif(trim(p_owner_note),'') is null then raise exception 'A correction note is required.'; end if;
  update public.monthly_church_attendance_reports
    set report_status=p_decision,owner_reviewed_by=auth.uid(),owner_reviewed_at=now(),owner_note=nullif(trim(p_owner_note),'')
    where id=p_report_id returning * into v_report;
  if not found then raise exception 'Monthly attendance report not found.'; end if;
  insert into public.admin_audit_log(actor_id,action,details)
  values(auth.uid(),'Admin Owner 1 reviewed monthly church attendance report',jsonb_build_object('report_id',p_report_id,'decision',p_decision,'month',v_report.report_month));
  return v_report;
end;
$$;
grant execute on function public.review_monthly_church_attendance_report(uuid,text,text) to authenticated;

commit;
