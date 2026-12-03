-- LDC branch management and consent-based staff GPS monitoring.
-- Apply after the existing LDC branch/location and live-activity migrations.
-- Location tracking is opt-in, visible to the user, and limited to an active portal page.

begin;

-- Preserve historical links and records when the G.O. deletes a branch: deletion is an
-- auditable archive, not a destructive DELETE against referenced church records.
alter table public.church_branches
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references auth.users(id);

alter table public.church_branches drop constraint if exists church_branches_branch_status_check;
alter table public.church_branches
  add constraint church_branches_branch_status_check
  check (branch_status in ('active','inactive','deleted'));

-- Only LDC G.O. can edit an existing branch or see inactive/deleted records.
drop policy if exists "branch managers update branches" on public.church_branches;
drop policy if exists "owner updates branches" on public.church_branches;
create policy "owner updates branches"
  on public.church_branches for update to authenticated
  using (public.is_admin_owner())
  with check (public.is_admin_owner());

drop policy if exists "owner reads all church branches" on public.church_branches;
create policy "owner reads all church branches"
  on public.church_branches for select to authenticated
  using (public.is_admin_owner());

-- Remove direct hard-delete access. The owner-facing Delete action uses the archive RPC below.
drop policy if exists "owner deletes branches" on public.church_branches;

create or replace function public.archive_ldc_church_branch(p_branch_id uuid)
returns jsonb
language plpgsql security definer set search_path=public
as $$
declare
  v_branch public.church_branches;
begin
  if not public.is_admin_owner() then
    raise exception 'Only LDC G.O. can delete or archive a church branch.';
  end if;
  select * into v_branch from public.church_branches where id=p_branch_id for update;
  if not found then raise exception 'Church branch was not found.'; end if;
  if v_branch.branch_status='deleted' then raise exception 'This church branch is already deleted.'; end if;
  if exists(select 1 from public.workers w where w.branch_id=p_branch_id and w.approval_status='active' and w.archived_at is null) then
    raise exception 'Reassign active workers to another branch before deleting this branch.';
  end if;
  if exists(select 1 from public.worker_assignments wa where wa.branch_id=p_branch_id and wa.assignment_status='active'
      and (wa.end_date is null or wa.end_date>=current_date)) then
    raise exception 'Close or reassign active worker assignments before deleting this branch.';
  end if;
  update public.church_branches
    set branch_status='deleted', deleted_at=now(), deleted_by=auth.uid(), updated_at=now()
    where id=p_branch_id;
  return jsonb_build_object('success',true,'branch_id',p_branch_id,'branch_name',v_branch.branch_name,'archived_at',now());
end;
$$;
revoke all on function public.archive_ldc_church_branch(uuid) from public, anon;
grant execute on function public.archive_ldc_church_branch(uuid) to authenticated;

create or replace function public.restore_ldc_church_branch(p_branch_id uuid)
returns jsonb
language plpgsql security definer set search_path=public
as $$
declare v_branch public.church_branches;
begin
  if not public.is_admin_owner() then raise exception 'Only LDC G.O. can restore a church branch.'; end if;
  update public.church_branches
    set branch_status='active', deleted_at=null, deleted_by=null, updated_at=now()
    where id=p_branch_id and branch_status='deleted'
    returning * into v_branch;
  if not found then raise exception 'Deleted church branch was not found.'; end if;
  return jsonb_build_object('success',true,'branch_id',p_branch_id,'branch_name',v_branch.branch_name);
end;
$$;
revoke all on function public.restore_ldc_church_branch(uuid) from public, anon;
grant execute on function public.restore_ldc_church_branch(uuid) to authenticated;

-- Explicit, auditable consent for staff location sharing.
create table if not exists public.ldc_staff_location_consents (
  user_id uuid primary key references auth.users(id) on delete cascade,
  consented boolean not null default false,
  consent_version text,
  consented_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  baseline_latitude double precision,
  baseline_longitude double precision,
  baseline_captured_at timestamptz,
  check (baseline_latitude is null or baseline_latitude between -90 and 90),
  check (baseline_longitude is null or baseline_longitude between -180 and 180),
  check ((baseline_latitude is null) = (baseline_longitude is null))
);

alter table public.ldc_staff_location_consents
  add column if not exists baseline_latitude double precision,
  add column if not exists baseline_longitude double precision,
  add column if not exists baseline_captured_at timestamptz;

-- Only the staff member and LDC G.O. can read precise GPS events.
create table if not exists public.ldc_staff_location_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  portal_role text not null check (portal_role in ('worker','administrator')),
  captured_at timestamptz not null default now(),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy_m double precision check (accuracy_m is null or accuracy_m between 0 and 100000),
  source text not null default 'active_portal' check (source in ('login','active_portal')),
  distance_from_previous_m double precision,
  distance_from_login_m double precision,
  is_location_change boolean not null default false,
  review_status text not null default 'not_flagged' check (review_status in ('not_flagged','open','reviewed')),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz
);

-- Also add the column when upgrading an environment where this table already exists.
alter table public.ldc_staff_location_events
  add column if not exists distance_from_login_m double precision;

create index if not exists ldc_staff_location_events_user_time_idx
  on public.ldc_staff_location_events(user_id,captured_at desc);
create index if not exists ldc_staff_location_events_flags_idx
  on public.ldc_staff_location_events(is_location_change,review_status,captured_at desc)
  where is_location_change=true;

alter table public.ldc_staff_location_consents enable row level security;
alter table public.ldc_staff_location_events enable row level security;

drop policy if exists ldc_staff_location_consent_self_or_owner_read on public.ldc_staff_location_consents;
create policy ldc_staff_location_consent_self_or_owner_read
  on public.ldc_staff_location_consents for select to authenticated
  using (user_id=auth.uid() or public.is_admin_owner());

drop policy if exists ldc_staff_location_events_self_or_owner_read on public.ldc_staff_location_events;
create policy ldc_staff_location_events_self_or_owner_read
  on public.ldc_staff_location_events for select to authenticated
  using (user_id=auth.uid() or public.is_admin_owner());

drop policy if exists ldc_staff_location_events_owner_review on public.ldc_staff_location_events;
create policy ldc_staff_location_events_owner_review
  on public.ldc_staff_location_events for update to authenticated
  using (public.is_admin_owner())
  with check (public.is_admin_owner());

revoke all on public.ldc_staff_location_consents from anon, authenticated;
revoke all on public.ldc_staff_location_events from anon, authenticated;
grant select on public.ldc_staff_location_consents, public.ldc_staff_location_events to authenticated;
grant update (review_status,reviewed_by,reviewed_at) on public.ldc_staff_location_events to authenticated;

create or replace function public.set_ldc_staff_location_consent(p_consented boolean)
returns jsonb
language plpgsql security definer set search_path=public
as $$
declare v_user uuid:=auth.uid(); v_admin boolean; v_worker boolean;
begin
  if v_user is null then raise exception 'Sign in before changing location-sharing consent.'; end if;
  select coalesce(bool_or(is_active),false) into v_admin from public.admin_members where user_id=v_user;
  select exists(select 1 from public.workers where id=v_user and approval_status not in ('suspended','inactive','transferred','retired','sacked','resigned','terminated','deleted')) into v_worker;
  if not coalesce(v_admin,false) and not v_worker then
    raise exception 'Only an active church worker or administrator can enable location sharing.';
  end if;
  insert into public.ldc_staff_location_consents(user_id,consented,consent_version,consented_at,revoked_at,updated_at)
  values(v_user,coalesce(p_consented,false),'2026-12-03-location-monitoring-v1',case when p_consented then now() else null end,
         case when p_consented then null else now() end,now())
  on conflict(user_id) do update set consented=excluded.consented,consent_version=excluded.consent_version,
    consented_at=case when excluded.consented then now() else ldc_staff_location_consents.consented_at end,
    revoked_at=case when excluded.consented then null else now() end,updated_at=now();
  return jsonb_build_object('success',true,'consented',coalesce(p_consented,false));
end;
$$;
revoke all on function public.set_ldc_staff_location_consent(boolean) from public, anon;
grant execute on function public.set_ldc_staff_location_consent(boolean) to authenticated;

create or replace function public.record_ldc_staff_location(
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision default null,
  p_source text default 'active_portal'
) returns jsonb
language plpgsql security definer set search_path=public
as $$
declare
  v_user uuid:=auth.uid();
  v_admin boolean;
  v_worker boolean;
  v_role text;
  v_previous public.ldc_staff_location_events;
  v_step_distance double precision:=null;
  v_login_distance double precision:=null;
  v_anchor_lat double precision;
  v_anchor_lon double precision;
  v_a double precision;
  v_event public.ldc_staff_location_events;
  v_flag boolean:=false;
begin
  if v_user is null then raise exception 'Sign in before sharing location.'; end if;
  if p_latitude is null or p_longitude is null or p_latitude < -90 or p_latitude > 90 or p_longitude < -180 or p_longitude > 180 then
    raise exception 'GPS coordinates are invalid.';
  end if;
  if p_accuracy_m is not null and (p_accuracy_m<0 or p_accuracy_m>100000) then raise exception 'GPS accuracy value is invalid.'; end if;
  if p_source not in ('login','active_portal') then raise exception 'Unsupported location capture source.'; end if;
  if not exists(select 1 from public.ldc_staff_location_consents c where c.user_id=v_user and c.consented=true) then
    raise exception 'Location sharing has not been authorized by this user.';
  end if;
  select coalesce(bool_or(is_active),false) into v_admin from public.admin_members where user_id=v_user;
  select exists(select 1 from public.workers where id=v_user and approval_status not in ('suspended','inactive','transferred','retired','sacked','resigned','terminated','deleted')) into v_worker;
  if coalesce(v_admin,false) then v_role:='administrator';
  elsif v_worker then v_role:='worker';
  else raise exception 'No active church staff account was found for this location update.';
  end if;

  select * into v_previous from public.ldc_staff_location_events
    where user_id=v_user order by captured_at desc limit 1;
  if found then
    v_a := power(sin(radians((p_latitude-v_previous.latitude)/2)),2)
      + cos(radians(v_previous.latitude))*cos(radians(p_latitude))
      * power(sin(radians((p_longitude-v_previous.longitude)/2)),2);
    v_a := least(1,greatest(0,v_a));
    v_step_distance := 2*6371000*asin(sqrt(v_a));
    -- Ignore small GPS drift for foreground samples, but always store a new sign-in anchor.
    if p_source='active_portal' and v_step_distance < 300 and v_previous.captured_at > now()-interval '15 minutes' then
      return jsonb_build_object('recorded',false,'reason','movement_below_reporting_threshold','distance_m',round(v_step_distance::numeric,1));
    end if;
  end if;

  select baseline_latitude,baseline_longitude into v_anchor_lat,v_anchor_lon
    from public.ldc_staff_location_consents where user_id=v_user for update;
  if v_anchor_lat is not null and v_anchor_lon is not null then
    v_a := power(sin(radians((p_latitude-v_anchor_lat)/2)),2)
      + cos(radians(v_anchor_lat))*cos(radians(p_latitude))
      * power(sin(radians((p_longitude-v_anchor_lon)/2)),2);
    v_a := least(1,greatest(0,v_a));
    v_login_distance := 2*6371000*asin(sqrt(v_a));
  end if;

  if p_source='login' or v_anchor_lat is null or v_anchor_lon is null then
    update public.ldc_staff_location_consents
       set baseline_latitude=p_latitude,baseline_longitude=p_longitude,baseline_captured_at=now(),updated_at=now()
     where user_id=v_user;
  end if;

  -- Compare against the sign-in anchor, not only the previous GPS ping. This catches
  -- gradual travel across the 5 km threshold while filtering small point-to-point drift.
  v_flag := coalesce(v_login_distance>=5000,false);
  insert into public.ldc_staff_location_events(
    user_id,portal_role,latitude,longitude,accuracy_m,source,distance_from_previous_m,distance_from_login_m,is_location_change,review_status
  ) values (
    v_user,v_role,p_latitude,p_longitude,p_accuracy_m,p_source,v_step_distance,v_login_distance,v_flag,case when v_flag then 'open' else 'not_flagged' end
  ) returning * into v_event;
  return jsonb_build_object('recorded',true,'event_id',v_event.id,'is_location_change',v_flag,
    'distance_from_previous_m',v_step_distance,'distance_from_login_m',v_login_distance,
    'review_status',v_event.review_status,'captured_at',v_event.captured_at);
end;
$$;
revoke all on function public.record_ldc_staff_location(double precision,double precision,double precision,text) from public, anon;
grant execute on function public.record_ldc_staff_location(double precision,double precision,double precision,text) to authenticated;

notify pgrst,'reload schema';
commit;
