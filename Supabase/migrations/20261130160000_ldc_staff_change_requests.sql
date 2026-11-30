-- LDC staff/admin request submission and G.O. HR review workflow.
-- Safe to re-run. Requests are private to the applicant and the active G.O. owner.

begin;

create table if not exists public.ldc_staff_change_requests (
  id uuid primary key default gen_random_uuid(),
  applicant_user_id uuid not null references auth.users(id) on delete cascade,
  applicant_role text not null check (applicant_role in ('Worker','Administrator')),
  applicant_name text not null,
  applicant_email text not null,
  staff_id_number text not null,
  request_type text not null check (request_type in ('retirement','transfer','leave','resignation')),
  reason text not null default '',
  effective_date date not null,
  notice_period_months smallint not null default 0 check (notice_period_months in (0,3,6)),
  resignation_policy_acknowledged boolean not null default false,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  review_note text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ldc_staff_change_requests_review_state check (
    (status='pending' and reviewed_by is null and reviewed_at is null)
    or (status in ('approved','rejected') and reviewed_by is not null and reviewed_at is not null)
  )
);

create index if not exists ldc_staff_change_requests_applicant_idx
  on public.ldc_staff_change_requests(applicant_user_id, submitted_at desc);
create index if not exists ldc_staff_change_requests_review_idx
  on public.ldc_staff_change_requests(status, submitted_at desc);

alter table public.ldc_staff_change_requests enable row level security;

drop policy if exists ldc_staff_change_requests_read_own_or_owner on public.ldc_staff_change_requests;
create policy ldc_staff_change_requests_read_own_or_owner
  on public.ldc_staff_change_requests for select to authenticated
  using (applicant_user_id=auth.uid() or public.is_admin_owner());

revoke all on public.ldc_staff_change_requests from anon, authenticated;
grant select on public.ldc_staff_change_requests to authenticated;

create or replace function public.submit_ldc_staff_change_request(
  p_staff_id_number text,
  p_request_type text,
  p_reason text,
  p_effective_date date,
  p_resignation_policy_ack boolean default false
) returns public.ldc_staff_change_requests
language plpgsql security definer set search_path=public
as $$
declare
  v_user_id uuid := auth.uid();
  v_worker public.workers%rowtype;
  v_is_worker boolean := false;
  v_is_admin boolean := false;
  v_role text;
  v_name text;
  v_email text;
  v_id_number text := upper(trim(coalesce(p_staff_id_number,'')));
  v_type text := lower(trim(coalesce(p_request_type,'')));
  v_reason text := trim(coalesce(p_reason,''));
  v_notice smallint := 0;
  v_request public.ldc_staff_change_requests;
begin
  if v_user_id is null then raise exception 'Sign in before submitting an HR request.'; end if;
  if v_type not in ('retirement','transfer','leave','resignation') then raise exception 'Choose a valid request type.'; end if;
  if v_id_number='' or char_length(v_id_number)>80 then raise exception 'Enter your church staff ID number.'; end if;
  if p_effective_date is null or p_effective_date < current_date then raise exception 'Choose an effective date today or later.'; end if;

  select * into v_worker from public.workers w where w.id=v_user_id;
  v_is_worker := found and lower(coalesce(v_worker.approval_status,''))='active';
  select exists(
    select 1 from public.admin_members am where am.user_id=v_user_id and am.is_active=true
  ) into v_is_admin;

  if v_is_admin then
    v_role := 'Administrator';
    v_name := coalesce(nullif(trim(v_worker.full_name),''), nullif(trim(v_worker.username),''), 'Administrator');
    v_email := coalesce(nullif(trim(v_worker.email),''), auth.jwt()->>'email','');
    -- Where the administrator also has a worker profile, verify the entered ID against it.
    if v_worker.id is not null and upper(trim(coalesce(v_worker.worker_code,''))) <> v_id_number then
      raise exception 'The staff ID number does not match your registered church worker ID.';
    end if;
  elsif v_is_worker then
    v_role := 'Worker';
    v_name := coalesce(nullif(trim(v_worker.full_name),''), nullif(trim(v_worker.username),''), 'Worker');
    v_email := coalesce(nullif(trim(v_worker.email),''), auth.jwt()->>'email','');
    if upper(trim(coalesce(v_worker.worker_code,''))) <> v_id_number then
      raise exception 'The staff ID number does not match your registered worker ID.';
    end if;
  else
    raise exception 'Only active workers and active administrators can submit HR requests.';
  end if;

  if v_type in ('transfer','resignation') then
    v_notice := 6;
    if char_length(v_reason)<10 then raise exception 'Provide a reason of at least 10 characters for transfer or resignation.'; end if;
    if p_effective_date < (current_date + interval '6 months')::date then
      raise exception 'Transfer and resignation requests must be submitted at least six months before the proposed effective date.';
    end if;
  elsif v_type='leave' then
    v_notice := 3;
    if p_effective_date < (current_date + interval '3 months')::date then
      raise exception 'Leave requests must be submitted at least three months before the proposed start date.';
    end if;
  end if;

  if v_type='resignation' and coalesce(p_resignation_policy_ack,false)=false then
    raise exception 'Confirm that you have read the resignation and handover procedure before submitting.';
  end if;

  insert into public.ldc_staff_change_requests(
    applicant_user_id,applicant_role,applicant_name,applicant_email,staff_id_number,
    request_type,reason,effective_date,notice_period_months,resignation_policy_acknowledged
  ) values (
    v_user_id,v_role,v_name,v_email,v_id_number,v_type,v_reason,p_effective_date,v_notice,
    case when v_type='resignation' then coalesce(p_resignation_policy_ack,false) else false end
  ) returning * into v_request;
  return v_request;
end;
$$;
revoke all on function public.submit_ldc_staff_change_request(text,text,text,date,boolean) from public,anon;
grant execute on function public.submit_ldc_staff_change_request(text,text,text,date,boolean) to authenticated;

create or replace function public.review_ldc_staff_change_request(
  p_request_id uuid,
  p_decision text,
  p_review_note text default ''
) returns public.ldc_staff_change_requests
language plpgsql security definer set search_path=public
as $$
declare
  v_request public.ldc_staff_change_requests;
  v_decision text := lower(trim(coalesce(p_decision,'')));
  v_note text := trim(coalesce(p_review_note,''));
begin
  if auth.uid() is null then raise exception 'Sign in is required.'; end if;
  if not public.is_admin_owner() then raise exception 'Only LDC G.O can review staff requests.'; end if;
  if v_decision not in ('approved','rejected') then raise exception 'Choose approve or reject.'; end if;
  if v_decision='rejected' and char_length(v_note)<3 then raise exception 'Enter a reason when rejecting a request.'; end if;

  update public.ldc_staff_change_requests
    set status=v_decision,review_note=nullif(v_note,''),reviewed_by=auth.uid(),reviewed_at=now(),updated_at=now()
    where id=p_request_id and status='pending'
    returning * into v_request;
  if not found then raise exception 'This request is no longer pending or could not be found.'; end if;
  return v_request;
end;
$$;
revoke all on function public.review_ldc_staff_change_request(uuid,text,text) from public,anon;
grant execute on function public.review_ldc_staff_change_request(uuid,text,text) to authenticated;

commit;
