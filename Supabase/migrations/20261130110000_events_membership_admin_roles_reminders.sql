-- The Latter Day Church of Christ: multi-role administrators, events calendar,
-- dashboard reminders, expanded member statuses and private member photos.
-- Apply AFTER the base schema, worker accountability, church attendance,
-- membership registration and direct-to-owner submission migrations.
-- Additive, rerunnable migration: does not drop existing member or worker data.

begin;

-- 1) Administrators may hold up to ten roles. Keep the legacy single-role field
-- for older reports while permission checks union all assigned roles.
alter table public.admin_members
  add column if not exists assigned_branch_id uuid references public.church_branches(id) on delete set null;

create table if not exists public.admin_role_assignments (
  admin_user_id uuid not null references public.admin_members(user_id) on delete cascade,
  role_id uuid not null references public.admin_roles(id) on delete restrict,
  assigned_by uuid references auth.users(id),
  assigned_at timestamptz not null default now(),
  primary key(admin_user_id,role_id)
);

-- Preserve each existing single administrator role as the first linked role.
insert into public.admin_role_assignments(admin_user_id,role_id,assigned_by)
select am.user_id,am.admin_role_id,coalesce(am.appointed_by,am.user_id)
from public.admin_members am
where am.admin_role_id is not null and am.is_owner=false
on conflict(admin_user_id,role_id) do nothing;
alter table public.admin_role_assignments enable row level security;
revoke all on public.admin_role_assignments from anon;
grant select on public.admin_role_assignments to authenticated;
drop policy if exists admin_role_assignments_select_own_or_owner on public.admin_role_assignments;
create policy admin_role_assignments_select_own_or_owner on public.admin_role_assignments
  for select to authenticated using (admin_user_id=auth.uid() or public.is_admin_owner());
drop policy if exists admin_role_assignments_owner_insert on public.admin_role_assignments;
create policy admin_role_assignments_owner_insert on public.admin_role_assignments
  for insert to authenticated with check (public.is_admin_owner() and assigned_by=auth.uid());
drop policy if exists admin_role_assignments_owner_delete on public.admin_role_assignments;
create policy admin_role_assignments_owner_delete on public.admin_role_assignments
  for delete to authenticated using (public.is_admin_owner());

create or replace function public.has_admin_permission(permission_key text)
returns boolean language sql stable security definer set search_path=public
as $$
  select exists (
    select 1 from public.admin_members am
    where am.user_id=auth.uid() and am.is_active=true
      and (
        am.is_owner=true
        or exists(select 1 from public.admin_roles ar where ar.id=am.admin_role_id and coalesce(ar.permissions,'[]'::jsonb) ? permission_key)
        or exists(select 1 from public.admin_role_assignments ara join public.admin_roles ar on ar.id=ara.role_id
                  where ara.admin_user_id=am.user_id and coalesce(ar.permissions,'[]'::jsonb) ? permission_key)
      )
  );
$$;
revoke all on function public.has_admin_permission(text) from public,anon;
grant execute on function public.has_admin_permission(text) to authenticated;

create or replace function public.assign_admin_roles(
  p_admin_user_id uuid,
  p_role_ids uuid[],
  p_assigned_branch_id uuid default null
) returns integer
language plpgsql security definer set search_path=public
as $$
declare v_count integer; v_requires_branch boolean;
begin
  if not public.is_admin_owner() then raise exception 'Only Admin Owner 1 can assign administrator roles.'; end if;
  if p_admin_user_id is null or p_admin_user_id=auth.uid() then raise exception 'Choose another administrator account.'; end if;
  if p_role_ids is null or cardinality(p_role_ids)<1 or cardinality(p_role_ids)>10 then
    raise exception 'Assign between 1 and 10 administrator roles.';
  end if;
  select count(distinct id) into v_count from public.admin_roles where id=any(p_role_ids);
  if v_count<>cardinality(p_role_ids) then raise exception 'One or more selected administrator roles do not exist.'; end if;
  if not exists(select 1 from public.admin_members where user_id=p_admin_user_id and is_active=true and is_owner=false) then
    raise exception 'The target must be an active non-owner administrator.';
  end if;
  select exists(select 1 from public.admin_roles where id=any(p_role_ids) and coalesce(permissions,'[]'::jsonb) ? 'verify_branch_workers') into v_requires_branch;
  if v_requires_branch and (p_assigned_branch_id is null or not exists(select 1 from public.church_branches where id=p_assigned_branch_id and branch_status='active')) then
    raise exception 'A valid active branch is required for a branch-scoped supervisor role.';
  end if;
  delete from public.admin_role_assignments where admin_user_id=p_admin_user_id;
  insert into public.admin_role_assignments(admin_user_id,role_id,assigned_by)
  select p_admin_user_id,role_id,auth.uid() from (select distinct unnest(p_role_ids) role_id) q;
  update public.admin_members set admin_role_id=p_role_ids[1],assigned_branch_id=case when v_requires_branch then p_assigned_branch_id else null end
  where user_id=p_admin_user_id;
  return v_count;
end;
$$;
revoke all on function public.assign_admin_roles(uuid,uuid[],uuid) from public,anon;
grant execute on function public.assign_admin_roles(uuid,uuid[],uuid) to authenticated;

insert into public.admin_roles as existing_role(role_name,job_description,duties,standards,permissions)
values (
  'Events & Program Calendar Administrator',
  'Plans the annual church-wide events and program calendar, coordinates dates and venues, and publishes approved schedules to all workers and administrators.',
  jsonb_build_array('Prepare and maintain dated church events and programs for each calendar year.','Check event dates, duration, venue and descriptions before publishing.','Publish calendars to active workers and administrators.','Check date and venue conflicts and coordinate resolutions.','Ensure dashboard reminders appear from fourteen days before each event through its end date.','Update cancelled or changed programs promptly and keep an audit trail.','Provide downloadable calendar files and notify branch leaders.'),
  'Accuracy, timely communication, clear scheduling, accountability and respect for church-wide notices.',
  jsonb_build_array('view_events_calendar','manage_events_calendar','publish_events_calendar')
)
on conflict(role_name) do update set
  job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,
  permissions=(select coalesce(jsonb_agg(distinct value),'[]'::jsonb) from jsonb_array_elements(coalesce(existing_role.permissions,'[]'::jsonb)||excluded.permissions) x(value)),
  updated_at=now();

-- 2) Church annual events and program calendar.
create table if not exists public.church_events_calendar (
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(trim(title)) between 2 and 180),
  event_type text not null default 'Other',
  description text not null default '',
  start_date date not null,
  end_date date not null,
  start_time time,
  end_time time,
  venue text not null,
  calendar_year integer not null,
  status text not null default 'draft' check(status in ('draft','published','cancelled','completed')),
  audience text not null default 'all_workers_and_admins' check(audience='all_workers_and_admins'),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now(),
  published_by uuid references auth.users(id),
  published_at timestamptz,
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  cancellation_reason text,
  check(end_date>=start_date),
  check(calendar_year=extract(year from start_date)::integer)
);
create index if not exists church_events_calendar_year_idx on public.church_events_calendar(calendar_year,start_date,status);
create index if not exists church_events_calendar_reminder_idx on public.church_events_calendar(status,start_date,end_date);
alter table public.church_events_calendar enable row level security;
revoke all on public.church_events_calendar from anon;
grant select,insert,update,delete on public.church_events_calendar to authenticated;
drop policy if exists church_events_calendar_select_published_or_admin on public.church_events_calendar;
create policy church_events_calendar_select_published_or_admin on public.church_events_calendar
  for select to authenticated using(status='published' or public.is_admin_owner() or public.has_admin_permission('view_events_calendar') or public.has_admin_permission('manage_events_calendar'));
drop policy if exists church_events_calendar_insert_managers on public.church_events_calendar;
create policy church_events_calendar_insert_managers on public.church_events_calendar
  for insert to authenticated with check((public.is_admin_owner() or public.has_admin_permission('manage_events_calendar')) and created_by=auth.uid());
drop policy if exists church_events_calendar_update_managers on public.church_events_calendar;
create policy church_events_calendar_update_managers on public.church_events_calendar
  for update to authenticated using(public.is_admin_owner() or public.has_admin_permission('manage_events_calendar') or public.has_admin_permission('publish_events_calendar'))
  with check(public.is_admin_owner() or public.has_admin_permission('manage_events_calendar') or public.has_admin_permission('publish_events_calendar'));
drop policy if exists church_events_calendar_delete_drafts on public.church_events_calendar;
create policy church_events_calendar_delete_drafts on public.church_events_calendar
  for delete to authenticated using(status='draft' and (public.is_admin_owner() or public.has_admin_permission('manage_events_calendar')));

create table if not exists public.church_event_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null references public.church_events_calendar(id) on delete cascade,
  notification_type text not null check(notification_type in ('calendar_published','event_reminder')),
  reminder_date date not null default current_date,
  is_read boolean not null default false,
  created_at timestamptz not null default now(),
  unique(recipient_user_id,event_id,notification_type,reminder_date)
);
create index if not exists church_event_notifications_recipient_idx on public.church_event_notifications(recipient_user_id,is_read,created_at desc);
alter table public.church_event_notifications enable row level security;
revoke all on public.church_event_notifications from anon;
grant select,update on public.church_event_notifications to authenticated;
drop policy if exists church_event_notifications_read_own on public.church_event_notifications;
create policy church_event_notifications_read_own on public.church_event_notifications for select to authenticated using(recipient_user_id=auth.uid());
drop policy if exists church_event_notifications_update_own on public.church_event_notifications;
create policy church_event_notifications_update_own on public.church_event_notifications for update to authenticated using(recipient_user_id=auth.uid()) with check(recipient_user_id=auth.uid());

create or replace function public.notify_church_calendar_published()
returns trigger language plpgsql security definer set search_path=public
as $$
declare v_newly_published boolean:=false;
begin
  if tg_op='INSERT' then
    v_newly_published := new.status='published';
  else
    v_newly_published := new.status='published' and old.status is distinct from new.status;
  end if;
  if v_newly_published then
    insert into public.church_event_notifications(recipient_user_id,event_id,notification_type,reminder_date)
    select recipients.user_id,new.id,'calendar_published',current_date
    from (
      select id as user_id from public.workers where approval_status='active'
      union
      select user_id from public.admin_members where is_active=true
    ) recipients
    on conflict(recipient_user_id,event_id,notification_type,reminder_date) do nothing;
    new.published_at:=coalesce(new.published_at,now());
    new.published_by:=coalesce(new.published_by,auth.uid());
  end if;
  return new;
end;
$$;
revoke all on function public.notify_church_calendar_published() from public,anon,authenticated;
drop trigger if exists church_events_notify_published on public.church_events_calendar;
create trigger church_events_notify_published before insert or update of status on public.church_events_calendar
for each row execute function public.notify_church_calendar_published();

-- Called once daily by the included Edge Function (or optional pg_cron schedule).
-- The dashboard reminder interval is inclusive: start_date - 14 days through end_date.
create or replace function public.refresh_church_event_reminders()
returns integer language plpgsql security definer set search_path=public
as $$
declare v_inserted integer;
begin
  insert into public.church_event_notifications(recipient_user_id,event_id,notification_type,reminder_date)
  select recipients.user_id,ev.id,'event_reminder',current_date
  from public.church_events_calendar ev
  cross join (
    select id as user_id from public.workers where approval_status='active'
    union
    select user_id from public.admin_members where is_active=true
  ) recipients
  where ev.status='published' and current_date between (ev.start_date-14) and ev.end_date
  on conflict(recipient_user_id,event_id,notification_type,reminder_date) do nothing;
  get diagnostics v_inserted=row_count;
  return v_inserted;
end;
$$;
revoke all on function public.refresh_church_event_reminders() from public,anon,authenticated;
grant execute on function public.refresh_church_event_reminders() to service_role;

create or replace function public.get_my_church_events_dashboard_feed()
returns table(
  event_id uuid,title text,event_type text,start_date date,end_date date,start_time time,end_time time,venue text,description text,
  reminder_active boolean,days_until_start integer,notification_read boolean
)
language plpgsql security definer set search_path=public
as $$
begin
  if auth.uid() is null then raise exception 'Sign in to view church events.'; end if;
  insert into public.church_event_notifications(recipient_user_id,event_id,notification_type,reminder_date)
  select auth.uid(),ev.id,'event_reminder',current_date
  from public.church_events_calendar ev
  where ev.status='published' and current_date between (ev.start_date-14) and ev.end_date
  on conflict(recipient_user_id,event_id,notification_type,reminder_date) do nothing;
  return query
  select ev.id,ev.title,ev.event_type,ev.start_date,ev.end_date,ev.start_time,ev.end_time,ev.venue,ev.description,
    (current_date between (ev.start_date-14) and ev.end_date), (ev.start_date-current_date)::integer, n.is_read
  from public.church_events_calendar ev
  left join public.church_event_notifications n on n.event_id=ev.id and n.recipient_user_id=auth.uid()
    and n.notification_type='event_reminder' and n.reminder_date=current_date
  where ev.status='published' and ev.end_date>=current_date
  order by ev.start_date,ev.start_time nulls first;
end;
$$;
revoke all on function public.get_my_church_events_dashboard_feed() from public,anon;
grant execute on function public.get_my_church_events_dashboard_feed() to authenticated;

-- 3) Expand church member status values without dropping membership history.
alter table public.church_members
  add column if not exists profile_photo_path text;
alter table public.church_members drop constraint if exists church_members_membership_status_check;
alter table public.church_members drop constraint if exists church_members_initial_status_check;
alter table public.church_member_history drop constraint if exists church_member_history_from_status_check;
alter table public.church_member_history drop constraint if exists church_member_history_to_status_check;
alter table public.church_members add constraint church_members_membership_status_check
  check(membership_status in ('active','left','fluctuating','in_school','travelled_relocated','passway')) not valid;
alter table public.church_members validate constraint church_members_membership_status_check;
alter table public.church_members add constraint church_members_initial_status_check
  check(initial_status in ('active','left','fluctuating','in_school','travelled_relocated','passway')) not valid;
alter table public.church_members validate constraint church_members_initial_status_check;
alter table public.church_member_history add constraint church_member_history_from_status_check
  check(from_status is null or from_status in ('active','left','fluctuating','in_school','travelled_relocated','passway')) not valid;
alter table public.church_member_history validate constraint church_member_history_from_status_check;
alter table public.church_member_history add constraint church_member_history_to_status_check
  check(to_status is null or to_status in ('active','left','fluctuating','in_school','travelled_relocated','passway')) not valid;
alter table public.church_member_history validate constraint church_member_history_to_status_check;

-- Replace registration/status RPCs so the new statuses are accepted by the DB.
create or replace function public.register_church_member(
  p_branch_id uuid,p_full_name text,p_phone text,p_home_address text,p_marital_status text,p_occupation text,p_membership_status text default 'active'
) returns public.church_members
language plpgsql security definer set search_path=public
as $$
declare v_member public.church_members; v_role text; v_phone text; v_number text; v_sequence bigint; v_marital text;
begin
  if not exists(select 1 from public.church_branches b where b.id=p_branch_id and b.branch_status='active') then raise exception 'Choose an active church branch.'; end if;
  if not public.is_active_pastor_for_branch(p_branch_id) then raise exception 'Only an active Pastor or Assistant Pastor assigned to this branch may register members.'; end if;
  if nullif(trim(p_full_name),'') is null or nullif(trim(p_phone),'') is null or nullif(trim(p_home_address),'') is null or nullif(trim(p_occupation),'') is null then raise exception 'Full name, phone, home address and occupation are required.'; end if;
  if p_membership_status is null or p_membership_status not in ('active','left','fluctuating','in_school','travelled_relocated','passway') then raise exception 'Invalid membership status.'; end if;
  v_marital:=lower(regexp_replace(trim(p_marital_status),'[[:space:]-]+','_','g'));
  if v_marital is null or v_marital not in ('single','married','widowed','divorced','separated','other','prefer_not_to_say') then raise exception 'Invalid marital status.'; end if;
  v_phone:=regexp_replace(p_phone,'[^0-9]','','g'); if length(v_phone)<5 then raise exception 'Enter a valid phone number.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_phone));
  if exists(select 1 from public.church_members cm where cm.phone_normalized=v_phone and lower(trim(cm.full_name))=lower(trim(p_full_name))) then raise exception 'A matching member record already exists. Use the existing membership record or request a transfer.'; end if;
  select wr.role_name into v_role from public.workers w join public.worker_roles wr on wr.id=w.worker_role_id where w.id=auth.uid();
  v_sequence:=nextval('public.church_member_number_seq'); v_number:='LDC-MBR-'||to_char(current_date,'YYYY')||'-'||lpad(v_sequence::text,greatest(6,length(v_sequence::text)),'0');
  insert into public.church_members(membership_number,branch_id,initial_branch_id,full_name,phone,phone_normalized,home_address,marital_status,occupation,membership_status,initial_status,registered_by,registered_by_role)
  values(v_number,p_branch_id,p_branch_id,trim(p_full_name),trim(p_phone),v_phone,trim(p_home_address),v_marital,trim(p_occupation),p_membership_status,p_membership_status,auth.uid(),coalesce(v_role,'Pastor'))
  returning * into v_member;
  insert into public.church_member_history(member_id,membership_number,event_type,branch_id,to_branch_id,to_status,event_details,actor_id)
  values(v_member.id,v_member.membership_number,'registered',p_branch_id,p_branch_id,p_membership_status,jsonb_build_object('full_name',v_member.full_name,'registered_by_role',v_role),auth.uid());
  return v_member;
end;
$$;
revoke all on function public.register_church_member(uuid,text,text,text,text,text,text) from public,anon;
grant execute on function public.register_church_member(uuid,text,text,text,text,text,text) to authenticated;

create or replace function public.set_church_member_status(p_member_id uuid,p_membership_status text,p_reason text)
returns public.church_members language plpgsql security definer set search_path=public
as $$
declare v_member public.church_members; v_old text;
begin
  if p_membership_status is null or p_membership_status not in ('active','left','fluctuating','in_school','travelled_relocated','passway') then raise exception 'Invalid membership status.'; end if;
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
revoke all on function public.set_church_member_status(uuid,text,text) from public,anon;
grant execute on function public.set_church_member_status(uuid,text,text) to authenticated;

-- Attach a just-uploaded private Storage object to a member record. The object
-- must be inside the member's own branch directory and use that member's ID.
create or replace function public.set_church_member_profile_photo(p_member_id uuid,p_profile_photo_path text)
returns public.church_members language plpgsql security definer set search_path=public
as $$
declare v_member public.church_members;
begin
  select * into v_member from public.church_members where id=p_member_id for update;
  if not found then raise exception 'Church member not found.'; end if;
  if not public.can_manage_church_members_branch(v_member.branch_id) then raise exception 'Not authorized to update this member photo.'; end if;
  if p_profile_photo_path is null or p_profile_photo_path !~ ('^'||v_member.branch_id::text||'/'||v_member.id::text||'\.(jpg|jpeg|png|webp)$') then
    raise exception 'Photo path must be <branch UUID>/<member UUID>.<jpg|jpeg|png|webp>.';
  end if;
  if not exists(select 1 from storage.objects so where so.bucket_id='church-member-photos' and so.name=p_profile_photo_path) then
    raise exception 'Upload the member photo to the private church-member-photos bucket before saving its path.';
  end if;
  update public.church_members set profile_photo_path=p_profile_photo_path,updated_by=auth.uid(),updated_at=now()
  where id=p_member_id returning * into v_member;
  insert into public.church_member_history(member_id,membership_number,event_type,branch_id,event_details,actor_id)
  values(v_member.id,v_member.membership_number,'updated',v_member.branch_id,jsonb_build_object('profile_photo_path',p_profile_photo_path),auth.uid());
  return v_member;
end;
$$;
revoke all on function public.set_church_member_profile_photo(uuid,text) from public,anon;
grant execute on function public.set_church_member_profile_photo(uuid,text) to authenticated;

-- Private member photos: object path is <branch UUID>/<member UUID>.<extension>.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('church-member-photos','church-member-photos',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists church_member_photos_select_branch on storage.objects;
create policy church_member_photos_select_branch on storage.objects for select to authenticated
using(bucket_id='church-member-photos' and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and exists(select 1 from public.church_branches cb where cb.id::text=(storage.foldername(name))[1] and public.can_view_church_members_branch(cb.id)));
drop policy if exists church_member_photos_insert_branch on storage.objects;
create policy church_member_photos_insert_branch on storage.objects for insert to authenticated
with check(bucket_id='church-member-photos' and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and exists(select 1 from public.church_branches cb where cb.id::text=(storage.foldername(name))[1] and public.can_manage_church_members_branch(cb.id)));
drop policy if exists church_member_photos_update_branch on storage.objects;
create policy church_member_photos_update_branch on storage.objects for update to authenticated
using(bucket_id='church-member-photos' and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and exists(select 1 from public.church_branches cb where cb.id::text=(storage.foldername(name))[1] and public.can_manage_church_members_branch(cb.id)))
with check(bucket_id='church-member-photos' and (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and exists(select 1 from public.church_branches cb where cb.id::text=(storage.foldername(name))[1] and public.can_manage_church_members_branch(cb.id)));

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('ldc-daily-event-reminders','0 5 * * *','select public.refresh_church_event_reminders();');
  else
    raise notice 'pg_cron is not enabled. Deploy and schedule Supabase Edge Function event-reminders daily to generate reminder notifications.';
  end if;
exception when others then
  raise notice 'Automatic pg_cron scheduling was not configured: %. Use the included event-reminders Edge Function with a daily schedule.', sqlerrm;
end;
$$;

commit;
