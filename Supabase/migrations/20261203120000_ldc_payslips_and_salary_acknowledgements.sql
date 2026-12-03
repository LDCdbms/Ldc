-- LDC payslips: receipt-backed salary records, acknowledgements and G.O reporting.
-- Apply in Supabase SQL Editor after the existing LDC schema migrations.
-- Receipts are stored in a private bucket. Recipients can see only their own records;
-- the active LDC General Overseer can see and review all records.

begin;

create table if not exists public.ldc_payslips (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete restrict,
  recipient_type text not null check (recipient_type in ('worker','administrator','general_overseer')),
  recipient_name text not null,
  recipient_code text not null default '',
  pay_period date not null check (extract(day from pay_period) = 1),
  payment_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  transaction_reference text not null check (length(trim(transaction_reference)) between 4 and 160),
  session_number text not null check (length(trim(session_number)) between 1 and 160),
  receipt_path text not null,
  receipt_file_name text not null,
  receipt_mime_type text not null check (receipt_mime_type in ('image/jpeg','image/png','image/webp','application/pdf')),
  recipient_note text,
  review_status text not null default 'pending_review' check (review_status in ('pending_review','verified','disputed')),
  review_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  acknowledged_by uuid references auth.users(id),
  acknowledged_at timestamptz,
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint ldc_payslip_uploader_is_recipient check (uploaded_by = recipient_user_id)
);

create index if not exists ldc_payslips_recipient_period_idx
  on public.ldc_payslips (recipient_user_id, pay_period desc);
create index if not exists ldc_payslips_period_idx
  on public.ldc_payslips (pay_period desc);
create index if not exists ldc_payslips_review_status_idx
  on public.ldc_payslips (review_status, pay_period desc);
create unique index if not exists ldc_payslips_transaction_reference_uidx
  on public.ldc_payslips (lower(trim(transaction_reference)));

alter table public.ldc_payslips enable row level security;
revoke all on public.ldc_payslips from anon, authenticated;
grant select on public.ldc_payslips to authenticated;

drop policy if exists "recipient or LDC owner reads payslips" on public.ldc_payslips;
create policy "recipient or LDC owner reads payslips"
  on public.ldc_payslips for select to authenticated
  using (recipient_user_id = auth.uid() or public.is_admin_owner());

-- Private receipt bucket. A recipient can upload and read only within their own
-- Auth UUID folder; LDC G.O can read all receipts for payroll review.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ldc-payslip-receipts',
  'ldc-payslip-receipts',
  false,
  10485760,
  array['image/jpeg','image/png','image/webp','application/pdf']::text[]
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf']::text[];

drop policy if exists "payslip recipient uploads own receipt" on storage.objects;
create policy "payslip recipient uploads own receipt"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'ldc-payslip-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
    and (
      public.is_admin_owner()
      or exists (select 1 from public.admin_members am where am.user_id = auth.uid() and am.is_active = true)
      or exists (select 1 from public.workers w where w.id = auth.uid() and w.approval_status = 'active')
    )
  );

drop policy if exists "payslip recipient removes own receipt upload" on storage.objects;
create policy "payslip recipient removes own receipt upload"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'ldc-payslip-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not exists (select 1 from public.ldc_payslips p where p.receipt_path = name)
  );

drop policy if exists "recipient or LDC owner reads payslip receipts" on storage.objects;
create policy "recipient or LDC owner reads payslip receipts"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'ldc-payslip-receipts'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin_owner()
    )
  );

create or replace function public.ldc_create_payslip(
  p_pay_period date,
  p_payment_date date,
  p_amount numeric,
  p_transaction_reference text,
  p_session_number text,
  p_receipt_path text,
  p_receipt_file_name text,
  p_receipt_mime_type text,
  p_recipient_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_profile public.workers%rowtype;
  v_admin public.admin_members%rowtype;
  v_type text;
  v_name text;
  v_code text;
  v_payslip_id uuid;
begin
  if v_user_id is null then
    raise exception 'Sign in before submitting a payslip.';
  end if;
  if p_pay_period is null or extract(day from p_pay_period) <> 1 then
    raise exception 'Choose a valid payroll month.';
  end if;
  if p_pay_period > date_trunc('month', current_date)::date then
    raise exception 'A future payroll month cannot be submitted.';
  end if;
  if p_payment_date is null or p_payment_date > current_date then
    raise exception 'Enter a valid payment date that is not in the future.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter the salary amount received.';
  end if;
  if length(trim(coalesce(p_transaction_reference, ''))) < 4 then
    raise exception 'Enter the transaction reference shown on the receipt.';
  end if;
  if length(trim(coalesce(p_session_number, ''))) < 1 then
    raise exception 'Enter the session number, or N/A if it is not shown on the receipt.';
  end if;
  if coalesce(p_receipt_mime_type, '') not in ('image/jpeg','image/png','image/webp','application/pdf') then
    raise exception 'Upload a JPG, PNG, WebP or PDF transaction receipt.';
  end if;
  if coalesce(p_receipt_file_name, '') = '' or coalesce(p_receipt_path, '') = '' then
    raise exception 'Upload the transaction receipt before generating a payslip.';
  end if;
  if left(p_receipt_path, length(v_user_id::text) + 1) <> (v_user_id::text || '/') then
    raise exception 'The receipt must be uploaded to your own private folder.';
  end if;
  if not exists (
    select 1 from storage.objects so
    where so.bucket_id = 'ldc-payslip-receipts' and so.name = p_receipt_path
  ) then
    raise exception 'The uploaded receipt could not be verified. Upload it again.';
  end if;

  select * into v_profile from public.workers where id = v_user_id;
  select * into v_admin from public.admin_members where user_id = v_user_id;

  if public.is_admin_owner() then
    v_type := 'general_overseer';
  elsif coalesce(v_admin.is_active, false) then
    v_type := 'administrator';
  elsif v_profile.id is not null and v_profile.approval_status = 'active' then
    v_type := 'worker';
  else
    raise exception 'Only active LDC worker and administrator accounts can create payslips.';
  end if;

  v_name := case
    when v_type = 'general_overseer' then 'LDC G.O WORLDWIDE'
    else coalesce(nullif(trim(v_profile.full_name), ''), auth.jwt() ->> 'email', 'LDC account')
  end;
  v_code := coalesce(nullif(trim(v_profile.worker_code), ''), case when v_type = 'general_overseer' then 'LDC-GO' when v_type = 'administrator' then 'LDC-ADMIN' else 'LDC-WORKER' end);

  insert into public.ldc_payslips (
    recipient_user_id, recipient_type, recipient_name, recipient_code,
    pay_period, payment_date, amount, currency,
    transaction_reference, session_number, receipt_path,
    receipt_file_name, receipt_mime_type, recipient_note, uploaded_by
  ) values (
    v_user_id, v_type, v_name, v_code,
    p_pay_period, p_payment_date, round(p_amount, 2), 'NGN',
    trim(p_transaction_reference), trim(p_session_number), p_receipt_path,
    p_receipt_file_name, p_receipt_mime_type, nullif(left(trim(coalesce(p_recipient_note,'')),500),''), v_user_id
  ) returning id into v_payslip_id;

  insert into public.admin_audit_log(actor_id, action, details)
  values (
    v_user_id,
    'Salary receipt and payslip submitted',
    jsonb_build_object(
      'payslip_id', v_payslip_id,
      'pay_period', p_pay_period,
      'amount', round(p_amount, 2),
      'recipient_type', v_type,
      'transaction_reference', trim(p_transaction_reference)
    )
  );

  return v_payslip_id;
end;
$$;

revoke all on function public.ldc_create_payslip(date,date,numeric,text,text,text,text,text,text) from public, anon;
grant execute on function public.ldc_create_payslip(date,date,numeric,text,text,text,text,text,text) to authenticated;

create or replace function public.ldc_acknowledge_payslip(p_payslip_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_acknowledged_at timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Sign in before acknowledging a payslip.';
  end if;
  update public.ldc_payslips
    set acknowledged_by = auth.uid(),
        acknowledged_at = coalesce(acknowledged_at, now())
    where id = p_payslip_id
      and recipient_user_id = auth.uid()
    returning acknowledged_at into v_acknowledged_at;
  if v_acknowledged_at is null then
    raise exception 'Payslip not found or it does not belong to your account.';
  end if;
  insert into public.admin_audit_log(actor_id, action, details)
  values (auth.uid(), 'Salary receipt acknowledged', jsonb_build_object('payslip_id', p_payslip_id));
  return v_acknowledged_at;
end;
$$;

revoke all on function public.ldc_acknowledge_payslip(uuid) from public, anon;
grant execute on function public.ldc_acknowledge_payslip(uuid) to authenticated;

create or replace function public.ldc_review_payslip(
  p_payslip_id uuid,
  p_review_status text,
  p_review_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := lower(trim(coalesce(p_review_status, '')));
  v_note text := trim(coalesce(p_review_note, ''));
begin
  if auth.uid() is null or not public.is_admin_owner() then
    raise exception 'Only the active LDC General Overseer can review payslip records.';
  end if;
  if v_status not in ('verified','disputed') then
    raise exception 'Choose Verified or Disputed.';
  end if;
  if v_status = 'disputed' and length(v_note) < 5 then
    raise exception 'Enter a review reason of at least five characters.';
  end if;
  update public.ldc_payslips
    set review_status = v_status,
        review_note = nullif(v_note, ''),
        reviewed_by = auth.uid(),
        reviewed_at = now()
    where id = p_payslip_id;
  if not found then
    raise exception 'Payslip record not found.';
  end if;
  insert into public.admin_audit_log(actor_id, action, details)
  values (
    auth.uid(),
    case when v_status = 'verified' then 'Payslip payment verified' else 'Payslip payment disputed' end,
    jsonb_build_object('payslip_id', p_payslip_id, 'review_status', v_status, 'review_note', v_note)
  );
  return true;
end;
$$;

revoke all on function public.ldc_review_payslip(uuid,text,text) from public, anon;
grant execute on function public.ldc_review_payslip(uuid,text,text) to authenticated;

commit;
