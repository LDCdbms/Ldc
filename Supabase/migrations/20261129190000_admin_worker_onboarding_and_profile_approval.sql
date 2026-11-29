-- The Latter Day Church of Christ — Admin-controlled worker onboarding and profile change approvals.
-- Safe to re-run. Does not delete existing worker data.

alter table public.workers
  add column if not exists profile_picture_path text;

-- Worker self-registration is disabled at the database profile layer.
-- Only Admin Owner 1 or an administrator explicitly granted create_workers may create worker rows.
drop policy if exists "worker creates own pending profile" on public.workers;
drop policy if exists "owner or designated admin creates worker profiles" on public.workers;
create policy "owner or designated admin creates worker profiles"
  on public.workers for insert to authenticated
  with check (
    approval_status = 'pending'
    and profile_picture_path is not null
    and btrim(profile_picture_path) <> ''
    and (public.is_admin_owner() or public.has_admin_permission('create_workers'))
  );

-- Workers cannot directly change username, name, email, or photo on their own profile.
-- Existing admin update policy is replaced with a permission-gated policy.
drop policy if exists "authorized worker managers update profiles" on public.workers;
drop policy if exists "authorized admins update worker profile records" on public.workers;
create policy "authorized admins update worker profile records"
  on public.workers for update to authenticated
  using (public.is_admin_owner() or public.has_admin_permission('manage_workers') or public.has_admin_permission('approve_workers'))
  with check (public.is_admin_owner() or public.has_admin_permission('manage_workers') or public.has_admin_permission('approve_workers'));

create table if not exists public.worker_profile_change_requests (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  requested_username text not null,
  requested_full_name text not null,
  requested_email text not null,
  requested_profile_picture_path text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reviewer_note text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now()
);

create index if not exists idx_worker_profile_requests_worker_submitted
  on public.worker_profile_change_requests(worker_id, submitted_at desc);
create index if not exists idx_worker_profile_requests_pending
  on public.worker_profile_change_requests(status, submitted_at desc);

alter table public.worker_profile_change_requests enable row level security;

drop policy if exists "workers submit own profile change requests" on public.worker_profile_change_requests;
create policy "workers submit own profile change requests"
  on public.worker_profile_change_requests for insert to authenticated
  with check (
    worker_id = auth.uid()
    and status = 'pending'
    and reviewed_by is null
    and reviewed_at is null
    and exists (select 1 from public.workers w where w.id = auth.uid())
  );

drop policy if exists "workers and authorized reviewers read profile change requests" on public.worker_profile_change_requests;
create policy "workers and authorized reviewers read profile change requests"
  on public.worker_profile_change_requests for select to authenticated
  using (
    worker_id = auth.uid()
    or public.is_admin_owner()
    or public.has_admin_permission('approve_profile_changes')
  );

drop policy if exists "authorized reviewers decide profile change requests" on public.worker_profile_change_requests;
create policy "authorized reviewers decide profile change requests"
  on public.worker_profile_change_requests for update to authenticated
  using (public.is_admin_owner() or public.has_admin_permission('approve_profile_changes'))
  with check (
    (public.is_admin_owner() or public.has_admin_permission('approve_profile_changes'))
    and reviewed_by = auth.uid()
    and status in ('approved','rejected')
  );

grant select, insert, update on public.worker_profile_change_requests to authenticated;

-- This migration secures database writes, but public Auth self-signup must also be disabled in
-- Supabase Authentication settings. Store images in a private Storage bucket and save only their
-- object paths in workers.profile_picture_path / requested_profile_picture_path.
