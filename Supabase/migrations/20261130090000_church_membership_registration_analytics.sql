-- The Latter Day Church of Christ — church membership registration, transfers and growth reporting
-- Apply after the worker accountability and church attendance migrations, including:
--   20261129210000_worker_accountability_monitoring_payroll.sql
--   20261129230000_church_service_member_attendance.sql
--   20261129235000_attendance_six_category_total.sql
-- Additive migration. It does not delete or rewrite existing worker or attendance records.

begin;

create sequence if not exists public.church_member_number_seq start 1;

create table if not exists public.church_members (
  id uuid primary key default gen_random_uuid(),
  membership_number text not null unique,
  branch_id uuid not null references public.church_branches(id) on delete restrict,
  initial_branch_id uuid not null references public.church_branches(id) on delete restrict,
  full_name text not null check (length(trim(full_name)) between 2 and 160),
  phone text not null check (length(trim(phone)) between 5 and 32),
  phone_normalized text not null,
  home_address text not null check (length(trim(home_address)) between 3 and 500),
  marital_status text not null check (marital_status in ('single','married','widowed','divorced','separated','other','prefer_not_to_say')),
  occupation text not null check (length(trim(occupation)) between 1 and 120),
  membership_status text not null default 'active' check (membership_status in ('active','left','fluctuating')),
  initial_status text not null default 'active' check (initial_status in ('active','left','fluctuating')),
  registered_by uuid not null references auth.users(id) on delete restrict,
  registered_by_role text not null,
  registered_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create index if not exists church_members_branch_status_idx on public.church_members(branch_id,membership_status,registered_at desc);
create index if not exists church_members_phone_normalized_idx on public.church_members(phone_normalized);
create index if not exists church_members_registered_at_idx on public.church_members(registered_at desc);
create index if not exists church_members_full_name_idx on public.church_members(lower(full_name));

create table if not exists public.church_member_history (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.church_members(id) on delete restrict,
  membership_number text not null,
  event_type text not null check (event_type in ('registered','updated','status_changed','transfer_requested','transferred','transfer_rejected')),
  branch_id uuid references public.church_branches(id) on delete set null,
  from_branch_id uuid references public.church_branches(id) on delete set null,
  to_branch_id uuid references public.church_branches(id) on delete set null,
  from_status text check (from_status is null or from_status in ('active','left','fluctuating')),
  to_status text check (to_status is null or to_status in ('active','left','fluctuating')),
  event_details jsonb not null default '{}'::jsonb,
  actor_id uuid references auth.users(id),
  event_at timestamptz not null default now()
);
create index if not exists church_member_history_member_idx on public.church_member_history(member_id,event_at desc);
create index if not exists church_member_history_branch_idx on public.church_member_history(branch_id,event_at desc);

create table if not exists public.church_member_transfer_requests (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.church_members(id) on delete restrict,
  membership_number text not null,
  from_branch_id uuid not null references public.church_branches(id) on delete restrict,
  to_branch_id uuid not null references public.church_branches(id) on delete restrict,
  request_note text not null check (length(trim(request_note)) between 3 and 1000),
  request_status text not null default 'pending' check (request_status in ('pending','approved','rejected')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_note text,
  check (from_branch_id <> to_branch_id)
);
create unique index if not exists church_member_one_pending_transfer_idx
  on public.church_member_transfer_requests(member_id) where request_status='pending';
create index if not exists church_member_transfers_status_idx on public.church_member_transfer_requests(request_status,requested_at desc);

-- Branch-scoped visibility and management for pastors, assistant pastors and delegated administrators.
create or replace function public.can_view_church_members_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select public.is_admin_owner()
    or public.is_active_pastor_for_branch(p_branch_id)
    or exists (
      select 1 from public.admin_members am
      where am.user_id=auth.uid() and am.is_active=true
        and (am.assigned_branch_id is null or am.assigned_branch_id=p_branch_id)
        and (
          public.has_admin_permission('view_church_members')
          or public.has_admin_permission('manage_church_members')
          or public.has_admin_permission('view_membership_analytics')
          or public.has_admin_permission('view_attendance_analytics')
          or public.has_admin_permission('manage_membership_transfers')
        )
    );
$$;

create or replace function public.can_manage_church_members_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select public.is_admin_owner()
    or public.is_active_pastor_for_branch(p_branch_id)
    or exists (
      select 1 from public.admin_members am
      where am.user_id=auth.uid() and am.is_active=true
        and (am.assigned_branch_id is null or am.assigned_branch_id=p_branch_id)
        and public.has_admin_permission('manage_church_members')
    );
$$;

create or replace function public.register_church_member(
  p_branch_id uuid,
  p_full_name text,
  p_phone text,
  p_home_address text,
  p_marital_status text,
  p_occupation text,
  p_membership_status text default 'active'
) returns public.church_members
language plpgsql security definer set search_path=public
as $$
declare
  v_member public.church_members;
  v_role text;
  v_phone text;
  v_number text;
  v_sequence bigint;
  v_marital text;
begin
  if not exists(select 1 from public.church_branches b where b.id=p_branch_id and b.branch_status='active') then
    raise exception 'Choose an active church branch.';
  end if;
  if not public.is_active_pastor_for_branch(p_branch_id) then
    raise exception 'Only an active Pastor or Assistant Pastor assigned to this branch may register members.';
  end if;
  if nullif(trim(p_full_name),'') is null or nullif(trim(p_phone),'') is null
     or nullif(trim(p_home_address),'') is null or nullif(trim(p_occupation),'') is null then
    raise exception 'Full name, phone, home address and occupation are required.';
  end if;
  if p_membership_status is null or p_membership_status not in ('active','left','fluctuating') then raise exception 'Invalid membership status.'; end if;
  v_marital := lower(regexp_replace(trim(p_marital_status),'[[:space:]-]+','_','g'));
  if v_marital is null or v_marital not in ('single','married','widowed','divorced','separated','other','prefer_not_to_say') then raise exception 'Invalid marital status.'; end if;
  v_phone := regexp_replace(p_phone,'[^0-9]','','g');
  if length(v_phone)<5 then raise exception 'Enter a valid phone number.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_phone));
  if exists(
    select 1 from public.church_members cm
    where cm.phone_normalized=v_phone
      and lower(trim(cm.full_name))=lower(trim(p_full_name))
  ) then raise exception 'A matching member record already exists. Use the existing membership record; request a transfer if the member has moved branches or ask an administrator to reactivate a former member.'; end if;
  select wr.role_name into v_role
  from public.workers w join public.worker_roles wr on wr.id=w.worker_role_id
  where w.id=auth.uid();
  v_sequence := nextval('public.church_member_number_seq');
  v_number := 'LDC-MBR-'||to_char(current_date,'YYYY')||'-'||lpad(v_sequence::text,greatest(6,length(v_sequence::text)),'0');
  insert into public.church_members(
    membership_number,branch_id,initial_branch_id,full_name,phone,phone_normalized,
    home_address,marital_status,occupation,membership_status,initial_status,
    registered_by,registered_by_role
  ) values (
    v_number,p_branch_id,p_branch_id,trim(p_full_name),trim(p_phone),v_phone,
    trim(p_home_address),v_marital,trim(p_occupation),p_membership_status,p_membership_status,
    auth.uid(),coalesce(v_role,'Pastor')
  ) returning * into v_member;
  insert into public.church_member_history(
    member_id,membership_number,event_type,branch_id,to_branch_id,to_status,event_details,actor_id
  ) values (
    v_member.id,v_member.membership_number,'registered',p_branch_id,p_branch_id,p_membership_status,
    jsonb_build_object('full_name',v_member.full_name,'registered_by_role',v_role),auth.uid()
  );
  return v_member;
end;
$$;

create or replace function public.update_church_member_details(
  p_member_id uuid,
  p_full_name text,
  p_phone text,
  p_home_address text,
  p_marital_status text,
  p_occupation text
) returns public.church_members
language plpgsql security definer set search_path=public
as $$
declare v_member public.church_members; v_old jsonb; v_phone text; v_marital text;
begin
  select * into v_member from public.church_members where id=p_member_id for update;
  if not found then raise exception 'Church member not found.'; end if;
  if not public.can_manage_church_members_branch(v_member.branch_id) then raise exception 'Not authorized to update this member record.'; end if;
  if nullif(trim(p_full_name),'') is null or nullif(trim(p_phone),'') is null or nullif(trim(p_home_address),'') is null or nullif(trim(p_occupation),'') is null then raise exception 'All member details are required.'; end if;
  v_marital:=lower(regexp_replace(trim(p_marital_status),'[[:space:]-]+','_','g'));
  if v_marital is null or v_marital not in ('single','married','widowed','divorced','separated','other','prefer_not_to_say') then raise exception 'Invalid marital status.'; end if;
  v_phone:=regexp_replace(p_phone,'[^0-9]','','g');
  if length(v_phone)<5 then raise exception 'Enter a valid phone number.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_phone));
  if exists(select 1 from public.church_members cm where cm.id<>p_member_id and cm.phone_normalized=v_phone and lower(trim(cm.full_name))=lower(trim(p_full_name))) then
    raise exception 'A matching member record already exists. Use the existing membership record rather than creating a duplicate.';
  end if;
  v_old:=jsonb_build_object('full_name',v_member.full_name,'phone',v_member.phone,'home_address',v_member.home_address,'marital_status',v_member.marital_status,'occupation',v_member.occupation);
  update public.church_members set full_name=trim(p_full_name),phone=trim(p_phone),phone_normalized=v_phone,home_address=trim(p_home_address),marital_status=v_marital,occupation=trim(p_occupation),updated_by=auth.uid(),updated_at=now()
  where id=p_member_id returning * into v_member;
  insert into public.church_member_history(member_id,membership_number,event_type,branch_id,event_details,actor_id)
  values(v_member.id,v_member.membership_number,'updated',v_member.branch_id,jsonb_build_object('before',v_old,'after',jsonb_build_object('full_name',v_member.full_name,'phone',v_member.phone,'home_address',v_member.home_address,'marital_status',v_member.marital_status,'occupation',v_member.occupation)),auth.uid());
  return v_member;
end;
$$;

create or replace function public.set_church_member_status(
  p_member_id uuid,
  p_membership_status text,
  p_reason text
) returns public.church_members
language plpgsql security definer set search_path=public
as $$
declare v_member public.church_members; v_old text;
begin
  if p_membership_status is null or p_membership_status not in ('active','left','fluctuating') then raise exception 'Invalid membership status.'; end if;
  if nullif(trim(p_reason),'') is null then raise exception 'A reason for the status change is required.'; end if;
  select * into v_member from public.church_members where id=p_member_id for update;
  if not found then raise exception 'Church member not found.'; end if;
  if not public.can_manage_church_members_branch(v_member.branch_id) then raise exception 'Not authorized to change this member status.'; end if;
  v_old:=v_member.membership_status;
  update public.church_members set membership_status=p_membership_status,updated_by=auth.uid(),updated_at=now() where id=p_member_id returning * into v_member;
  if v_old is distinct from p_membership_status then
    insert into public.church_member_history(member_id,membership_number,event_type,branch_id,from_status,to_status,event_details,actor_id)
    values(v_member.id,v_member.membership_number,'status_changed',v_member.branch_id,v_old,p_membership_status,jsonb_build_object('reason',trim(p_reason)),auth.uid());
  end if;
  return v_member;
end;
$$;

create or replace function public.request_church_member_transfer(
  p_member_id uuid,
  p_to_branch_id uuid,
  p_request_note text
) returns public.church_member_transfer_requests
language plpgsql security definer set search_path=public
as $$
declare v_member public.church_members; v_transfer public.church_member_transfer_requests;
begin
  select * into v_member from public.church_members where id=p_member_id for update;
  if not found then raise exception 'Church member not found.'; end if;
  if not public.is_active_pastor_for_branch(v_member.branch_id)
     and not public.can_manage_church_members_branch(v_member.branch_id) then raise exception 'Not authorized to request this member transfer.'; end if;
  if p_to_branch_id=v_member.branch_id then raise exception 'Choose a different destination branch.'; end if;
  if not exists(select 1 from public.church_branches b where b.id=p_to_branch_id and b.branch_status='active') then raise exception 'Destination branch is not active.'; end if;
  if nullif(trim(p_request_note),'') is null then raise exception 'A transfer reason is required.'; end if;
  insert into public.church_member_transfer_requests(member_id,membership_number,from_branch_id,to_branch_id,request_note,requested_by)
  values(v_member.id,v_member.membership_number,v_member.branch_id,p_to_branch_id,trim(p_request_note),auth.uid())
  returning * into v_transfer;
  insert into public.church_member_history(member_id,membership_number,event_type,branch_id,from_branch_id,to_branch_id,event_details,actor_id)
  values(v_member.id,v_member.membership_number,'transfer_requested',v_member.branch_id,v_member.branch_id,p_to_branch_id,jsonb_build_object('note',trim(p_request_note)),auth.uid());
  return v_transfer;
end;
$$;

create or replace function public.review_church_member_transfer(
  p_transfer_id uuid,
  p_decision text,
  p_review_note text default null
) returns public.church_member_transfer_requests
language plpgsql security definer set search_path=public
as $$
declare v_transfer public.church_member_transfer_requests; v_member public.church_members;
begin
  if p_decision not in ('approved','rejected') then raise exception 'Invalid transfer decision.'; end if;
  if not (public.is_admin_owner() or (public.has_admin_permission('manage_membership_transfers') and exists(
    select 1 from public.admin_members am where am.user_id=auth.uid() and am.is_active=true
      and (am.assigned_branch_id is null or am.assigned_branch_id in (
        select t.from_branch_id from public.church_member_transfer_requests t where t.id=p_transfer_id
        union select t.to_branch_id from public.church_member_transfer_requests t where t.id=p_transfer_id
      ))
  ))) then raise exception 'Only an authorized administrator within the transfer branch scope may review transfers.'; end if;
  select * into v_transfer from public.church_member_transfer_requests where id=p_transfer_id and request_status='pending' for update;
  if not found then raise exception 'Pending transfer request not found.'; end if;
  select * into v_member from public.church_members where id=v_transfer.member_id for update;
  if not found then raise exception 'Member record not found.'; end if;
  if p_decision='approved' then
    if not exists(select 1 from public.church_branches where id=v_transfer.to_branch_id and branch_status='active') then raise exception 'Destination branch is not active.'; end if;
    update public.church_members set branch_id=v_transfer.to_branch_id,updated_by=auth.uid(),updated_at=now() where id=v_member.id;
    insert into public.church_member_history(member_id,membership_number,event_type,branch_id,from_branch_id,to_branch_id,event_details,actor_id)
    values(v_member.id,v_member.membership_number,'transferred',v_transfer.to_branch_id,v_transfer.from_branch_id,v_transfer.to_branch_id,jsonb_build_object('transfer_id',v_transfer.id,'note',coalesce(p_review_note,'')),auth.uid());
  else
    insert into public.church_member_history(member_id,membership_number,event_type,branch_id,from_branch_id,to_branch_id,event_details,actor_id)
    values(v_member.id,v_member.membership_number,'transfer_rejected',v_member.branch_id,v_transfer.from_branch_id,v_transfer.to_branch_id,jsonb_build_object('transfer_id',v_transfer.id,'note',coalesce(p_review_note,'')),auth.uid());
  end if;
  update public.church_member_transfer_requests set request_status=p_decision,reviewed_by=auth.uid(),reviewed_at=now(),review_note=nullif(trim(p_review_note),'') where id=p_transfer_id returning * into v_transfer;
  return v_transfer;
end;
$$;

-- Immutable monthly snapshots preserve each generated report version for historical comparison.
-- Only Admin Owner 1 or a global analytics administrator can access church-wide snapshots.
create table if not exists public.church_monthly_membership_reports (
  id uuid primary key default gen_random_uuid(),
  report_version bigint generated always as identity unique,
  report_month date not null check (extract(day from report_month)=1),
  report_data jsonb not null check (jsonb_typeof(report_data)='object'),
  generated_by uuid not null references auth.users(id),
  generated_at timestamptz not null default now()
);
create index if not exists church_monthly_membership_reports_month_idx
  on public.church_monthly_membership_reports(report_month desc,report_version desc);

create or replace function public.can_access_global_church_growth_reports()
returns boolean
language sql stable security definer set search_path=public
as $$
  select public.is_admin_owner()
    or (
      (public.has_admin_permission('view_membership_analytics') or public.has_admin_permission('view_reports'))
      and not exists (
        select 1 from public.admin_members am
        where am.user_id=auth.uid() and am.is_active=true and am.assigned_branch_id is not null
      )
    );
$$;

create or replace function public.save_monthly_church_growth_report(
  p_report_month date,
  p_report_data jsonb
) returns public.church_monthly_membership_reports
language plpgsql security definer set search_path=public
as $$
declare v_report public.church_monthly_membership_reports;
begin
  if not public.can_access_global_church_growth_reports() then
    raise exception 'Only Admin Owner 1 or a global analytics administrator may save church-wide reports.';
  end if;
  if p_report_month is null or extract(day from p_report_month)<>1 then raise exception 'Report month must be the first day of the month.'; end if;
  if jsonb_typeof(p_report_data)<>'object' then raise exception 'Report data must be a JSON object.'; end if;
  insert into public.church_monthly_membership_reports(report_month,report_data,generated_by)
  values(p_report_month,p_report_data,auth.uid()) returning * into v_report;
  return v_report;
end;
$$;

alter table public.church_monthly_membership_reports enable row level security;
drop policy if exists church_monthly_membership_reports_select_scoped on public.church_monthly_membership_reports;
create policy church_monthly_membership_reports_select_scoped on public.church_monthly_membership_reports
for select to authenticated using (public.can_access_global_church_growth_reports());
revoke insert,update,delete on public.church_monthly_membership_reports from anon,authenticated;
grant select on public.church_monthly_membership_reports to authenticated;
revoke all on function public.save_monthly_church_growth_report(date,jsonb) from public,anon;
grant execute on function public.save_monthly_church_growth_report(date,jsonb) to authenticated;
revoke all on function public.can_view_church_members_branch(uuid) from public,anon;
revoke all on function public.can_manage_church_members_branch(uuid) from public,anon;
revoke all on function public.can_access_global_church_growth_reports() from public,anon;
grant execute on function public.can_view_church_members_branch(uuid) to authenticated;
grant execute on function public.can_manage_church_members_branch(uuid) to authenticated;
grant execute on function public.can_access_global_church_growth_reports() to authenticated;

alter table public.church_members enable row level security;
alter table public.church_member_history enable row level security;
alter table public.church_member_transfer_requests enable row level security;

drop policy if exists church_members_select_scoped on public.church_members;
create policy church_members_select_scoped on public.church_members
for select to authenticated using (public.can_view_church_members_branch(branch_id));
drop policy if exists church_member_history_select_scoped on public.church_member_history;
create policy church_member_history_select_scoped on public.church_member_history
for select to authenticated using (
  exists(select 1 from public.church_members m where m.id=member_id and public.can_view_church_members_branch(m.branch_id))
  or (from_branch_id is not null and public.can_view_church_members_branch(from_branch_id))
  or (to_branch_id is not null and public.can_view_church_members_branch(to_branch_id))
);
drop policy if exists church_member_transfer_select_scoped on public.church_member_transfer_requests;
create policy church_member_transfer_select_scoped on public.church_member_transfer_requests
for select to authenticated using (
  requested_by=auth.uid()
  or public.can_view_church_members_branch(from_branch_id)
  or public.can_view_church_members_branch(to_branch_id)
);

-- All data changes go through the security-definer RPCs above; clients cannot bypass history capture.
revoke insert,update,delete on public.church_members from anon,authenticated;
revoke insert,update,delete on public.church_member_history from anon,authenticated;
revoke insert,update,delete on public.church_member_transfer_requests from anon,authenticated;
grant select on public.church_members,public.church_member_history,public.church_member_transfer_requests to authenticated;
revoke all on function public.register_church_member(uuid,text,text,text,text,text,text) from public,anon;
revoke all on function public.update_church_member_details(uuid,text,text,text,text,text) from public,anon;
revoke all on function public.set_church_member_status(uuid,text,text) from public,anon;
revoke all on function public.request_church_member_transfer(uuid,uuid,text) from public,anon;
revoke all on function public.review_church_member_transfer(uuid,text,text) from public,anon;
grant execute on function public.register_church_member(uuid,text,text,text,text,text,text) to authenticated;
grant execute on function public.update_church_member_details(uuid,text,text,text,text,text) to authenticated;
grant execute on function public.set_church_member_status(uuid,text,text) to authenticated;
grant execute on function public.request_church_member_transfer(uuid,uuid,text) to authenticated;
grant execute on function public.review_church_member_transfer(uuid,text,text) to authenticated;

-- Make the new administrator permissions available to Admin Owner 1 when appointing or editing roles.
insert into public.admin_roles(role_name,job_description,duties,standards,permissions)
values
('Membership Records Administrator','Maintains church member records, status changes and branch transfer requests within assigned permissions. Does not make worker employment or payroll decisions.',
 '["Review membership registrations and identify possible duplicates.","Maintain accurate member details and status history.","Process transfer requests without creating duplicate member records.","Respect assigned branch scope and protect personal information.","Escalate unusual cases to Admin Owner 1."]'::jsonb,
 'Accuracy, privacy, impartiality, timely recordkeeping and complete audit history.',
 '["view_church_members","manage_church_members","manage_membership_transfers","view_branches"]'::jsonb),
('Church Growth & Statistics Analyst','Produces church-wide and branch-level membership and attendance statistics, identifies progress and setbacks, and prepares reports for Admin Owner 1.',
 '["Review active, fluctuating and former membership counts.","Compare monthly average attendance using reviewed service reports.","Calculate net membership change, new registrations and members who left.","Prepare branch contribution percentages and church-wide totals.","Identify missing attendance returns separately from attendance declines.","Generate monthly statistical reports and preserve historical reporting periods.","Never alter source member or attendance records while preparing analytics."]'::jsonb,
 'Mathematical accuracy, transparent formulas, confidentiality and evidence-based interpretation.',
 '["view_church_members","view_membership_analytics","view_attendance_analytics","view_branches","view_reports"]'::jsonb)
on conflict(role_name) do update set
  job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,
  permissions=(select coalesce(jsonb_agg(distinct value),'[]'::jsonb) from jsonb_array_elements_text(coalesce(admin_roles.permissions,'[]'::jsonb)||excluded.permissions) as x(value)),
  updated_at=now();

-- Add membership permissions to existing records/report templates without replacing other permissions.
update public.admin_roles
set permissions=(select coalesce(jsonb_agg(distinct value),'[]'::jsonb)
                 from jsonb_array_elements_text(coalesce(permissions,'[]'::jsonb)||
                   case when role_name ilike '%records%' then '["view_church_members","manage_church_members","manage_membership_transfers"]'::jsonb
                        when role_name ilike '%reports%' or role_name ilike '%audit%' then '["view_church_members","view_membership_analytics","view_attendance_analytics"]'::jsonb
                        else '[]'::jsonb end) as x(value)),
    updated_at=now()
where role_name ilike '%records%' or role_name ilike '%reports%' or role_name ilike '%audit%';

commit;
