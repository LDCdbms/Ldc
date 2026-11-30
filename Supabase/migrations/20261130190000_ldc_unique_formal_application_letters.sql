-- LDC formal letters for leave, transfer and resignation applications.
-- Existing records remain valid; new requests store a generated letter and unique reference.

begin;

alter table public.ldc_staff_change_requests
  add column if not exists application_letter text,
  add column if not exists letter_reference text,
  add column if not exists letter_template_code text;

-- Enforce reference uniqueness and reject an identical full letter body across every
-- worker/admin account. md5(text) is used only as a compact exact-body uniqueness key.
create unique index if not exists ldc_staff_change_requests_letter_reference_uidx
  on public.ldc_staff_change_requests(letter_reference)
  where letter_reference is not null;

create unique index if not exists ldc_staff_change_requests_letter_body_uidx
  on public.ldc_staff_change_requests(md5(application_letter))
  where application_letter is not null;

-- A selected wording combination is never assigned to a second application.
create unique index if not exists ldc_staff_change_requests_letter_template_uidx
  on public.ldc_staff_change_requests(letter_template_code)
  where letter_template_code is not null;

-- Replace the earlier five-argument RPC so clients cannot submit a new leave,
-- transfer or resignation request without including its generated formal letter.
drop function if exists public.submit_ldc_staff_change_request(text,text,text,date,boolean);

create or replace function public.submit_ldc_staff_change_request(
  p_staff_id_number text,
  p_request_type text,
  p_reason text,
  p_effective_date date,
  p_resignation_policy_ack boolean default false,
  p_application_letter text default null,
  p_letter_reference text default null,
  p_letter_template_code text default null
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
  v_letter text := trim(coalesce(p_application_letter,''));
  v_letter_ref text := upper(trim(coalesce(p_letter_reference,'')));
  v_template_code text := trim(coalesce(p_letter_template_code,''));
  v_request public.ldc_staff_change_requests;
begin
  if v_user_id is null then raise exception 'Sign in before submitting an HR request.'; end if;
  if v_type not in ('retirement','transfer','leave','resignation') then raise exception 'Choose a valid request type.'; end if;
  if v_id_number='' or char_length(v_id_number)>80 then raise exception 'Enter your church staff ID number.'; end if;
  if p_effective_date is null or p_effective_date < current_date then raise exception 'Choose an effective date today or later.'; end if;

  select * into v_worker from public.workers w where w.id=v_user_id;
  v_is_worker := found and lower(coalesce(v_worker.approval_status,''))='active';
  select exists(select 1 from public.admin_members am where am.user_id=v_user_id and am.is_active=true)
    into v_is_admin;

  if v_is_admin then
    v_role := 'Administrator';
    v_name := coalesce(
      nullif(trim(v_worker.full_name),''),
      nullif(trim(v_worker.username),''),
      nullif(trim(auth.jwt()->'user_metadata'->>'full_name'),''),
      nullif(trim(auth.jwt()->'user_metadata'->>'name'),''),
      nullif(trim(auth.jwt()->>'email'),''),
      'Administrator'
    );
    v_email := coalesce(nullif(trim(v_worker.email),''), auth.jwt()->>'email','');
    if v_worker.id is not null and upper(trim(coalesce(v_worker.worker_code,''))) <> v_id_number then
      raise exception 'The staff ID number does not match your registered church worker ID.';
    end if;
  elsif v_is_worker then
    v_role := 'Worker';
    v_name := coalesce(
      nullif(trim(v_worker.full_name),''),
      nullif(trim(v_worker.username),''),
      nullif(trim(auth.jwt()->'user_metadata'->>'full_name'),''),
      nullif(trim(auth.jwt()->'user_metadata'->>'name'),''),
      nullif(trim(auth.jwt()->>'email'),''),
      'Worker'
    );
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
    if char_length(v_reason)<10 then raise exception 'Provide the reason, intended duration and proposed resumption date for your leave application (at least 10 characters).'; end if;
    if p_effective_date < (current_date + interval '3 months')::date then
      raise exception 'Leave requests must be submitted at least three months before the proposed start date.';
    end if;
  end if;

  if v_type='resignation' and coalesce(p_resignation_policy_ack,false)=false then
    raise exception 'Confirm that you have read the resignation and handover procedure before submitting.';
  end if;

  if v_type in ('leave','transfer','resignation') then
    if char_length(v_letter)<250 then raise exception 'The formal application letter was not generated. Refresh the page and try again.'; end if;
    if v_letter_ref !~ '^LDC-HR-[0-9]{4}-[A-Z0-9]{8}$' then raise exception 'The formal letter reference is invalid. Generate a new letter and try again.'; end if;
    if char_length(v_template_code)<5 or char_length(v_template_code)>120 then raise exception 'The formal letter wording code is invalid. Generate a new letter and try again.'; end if;
    if position(v_letter_ref in v_letter)=0 then raise exception 'The generated letter is missing its unique reference number.'; end if;
    if position(v_name in v_letter)=0 then raise exception 'The generated letter name does not match your LDC account.'; end if;
    if position(v_id_number in v_letter)=0 then raise exception 'The generated letter staff ID does not match your account.'; end if;
    if position(upper(v_type) in upper(v_letter))=0 then raise exception 'The generated letter does not match the selected request type.'; end if;
  else
    v_letter := null;
    v_letter_ref := null;
    v_template_code := null;
  end if;

  insert into public.ldc_staff_change_requests(
    applicant_user_id,applicant_role,applicant_name,applicant_email,staff_id_number,
    request_type,reason,effective_date,notice_period_months,resignation_policy_acknowledged,
    application_letter,letter_reference,letter_template_code
  ) values (
    v_user_id,v_role,v_name,v_email,v_id_number,v_type,v_reason,p_effective_date,v_notice,
    case when v_type='resignation' then coalesce(p_resignation_policy_ack,false) else false end,
    v_letter,nullif(v_letter_ref,''),nullif(v_template_code,'')
  ) returning * into v_request;
  return v_request;
end;
$$;

revoke all on function public.submit_ldc_staff_change_request(text,text,text,date,boolean,text,text,text) from public,anon;
grant execute on function public.submit_ldc_staff_change_request(text,text,text,date,boolean,text,text,text) to authenticated;

notify pgrst, 'reload schema';
commit;
