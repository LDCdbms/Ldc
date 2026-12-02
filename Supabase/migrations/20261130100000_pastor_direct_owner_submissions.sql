-- The Latter Day Church of Christ
-- Direct pastor / assistant pastor membership and attendance submissions to Admin Owner 1.
-- Apply after:
--   20261129230000_church_service_member_attendance.sql
--   20261129235000_attendance_six_category_total.sql
--   20261130090000_church_membership_registration_analytics.sql
-- Additive migration. It does not delete existing member or attendance records.

begin;

-- Both "Pastor" and "Assistant Pastor" match the pastor role rule. The branch
-- assignment and active worker status are checked in the database, not trusted
-- from form fields supplied by the browser.
create or replace function public.is_active_pastor_or_assistant_pastor_for_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select exists (
    select 1
    from public.workers w
    join public.worker_roles wr on wr.id=w.worker_role_id
    join public.worker_assignments wa on wa.worker_id=w.id
      and wa.assignment_status='active'
    join public.church_branches b on b.id=wa.branch_id
      and b.branch_status='active'
    where w.id=auth.uid()
      and w.approval_status='active'
      and wa.branch_id=p_branch_id
      and lower(wr.role_name) like '%pastor%'
  );
$$;
revoke all on function public.is_active_pastor_or_assistant_pastor_for_branch(uuid) from public,anon;
grant execute on function public.is_active_pastor_or_assistant_pastor_for_branch(uuid) to authenticated;

-- Keep the helper name used by existing membership policies and registration RPCs.
create or replace function public.is_active_pastor_for_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select public.is_active_pastor_or_assistant_pastor_for_branch(p_branch_id);
$$;
revoke all on function public.is_active_pastor_for_branch(uuid) from public,anon;
grant execute on function public.is_active_pastor_for_branch(uuid) to authenticated;

alter table public.church_members
  add column if not exists submitted_to_owner_id uuid references auth.users(id),
  add column if not exists owner_received_at timestamptz;

alter table public.church_service_attendance_reports
  add column if not exists submitted_to_owner_id uuid references auth.users(id),
  add column if not exists owner_received_at timestamptz;

create table if not exists public.church_admin_owner_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null check (notification_type in ('member_registration','attendance_submission')),
  title text not null,
  message text not null,
  related_record_id uuid not null,
  branch_id uuid references public.church_branches(id) on delete set null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  is_read boolean not null default false,
  read_at timestamptz,
  unique(recipient_user_id,notification_type,related_record_id)
);
create index if not exists church_admin_owner_notifications_unread_idx
  on public.church_admin_owner_notifications(recipient_user_id,is_read,created_at desc);

alter table public.church_admin_owner_notifications enable row level security;
drop policy if exists church_admin_owner_notifications_owner_select on public.church_admin_owner_notifications;
create policy church_admin_owner_notifications_owner_select
  on public.church_admin_owner_notifications for select to authenticated
  using (recipient_user_id=auth.uid() and public.is_admin_owner());
drop policy if exists church_admin_owner_notifications_owner_update on public.church_admin_owner_notifications;
create policy church_admin_owner_notifications_owner_update
  on public.church_admin_owner_notifications for update to authenticated
  using (recipient_user_id=auth.uid() and public.is_admin_owner())
  with check (recipient_user_id=auth.uid() and public.is_admin_owner());
revoke all on public.church_admin_owner_notifications from anon;
grant select,update on public.church_admin_owner_notifications to authenticated;

-- Every member registration and new / corrected attendance return generates a
-- private notification for Admin Owner 1. The database stores the owner recipient
-- on the source record as well as in the inbox.
create or replace function public.notify_admin_owner_of_church_submission()
returns trigger
language plpgsql security definer set search_path=public
as $$
declare
  v_owner_id uuid;
  v_branch_id uuid;
  v_record_id uuid;
  v_actor_id uuid;
  v_type text;
  v_title text;
  v_message text;
begin
  -- Route by table before reading table-specific NEW fields. The church_members
  -- row has no report_status column; only attendance report rows do.
  if tg_table_name = 'church_service_attendance_reports' then
    if tg_op = 'UPDATE' then
      if new.report_status is distinct from 'pending' then
        return new;
      end if;
    end if;
  elsif tg_table_name = 'church_members' then
    -- Member registrations have no report_status field. Continue below.
    null;
  else
    return new;
  end if;

  select am.user_id into v_owner_id
  from public.admin_members am
  where am.is_owner=true and am.is_active=true
  order by am.appointed_at asc
  limit 1;
  if v_owner_id is null then
    raise exception 'Admin Owner 1 is not configured. Configure the owner account before accepting pastor submissions.';
  end if;

  if tg_table_name='church_members' then
    v_branch_id:=new.branch_id;
    v_record_id:=new.id;
    v_actor_id:=new.registered_by;
    v_type:='member_registration';
    v_title:='New church member registration';
    v_message:=format('A new member, %s (%s), was registered in branch %s.',new.full_name,new.membership_number,new.branch_id::text);
    update public.church_members
      set submitted_to_owner_id=v_owner_id, owner_received_at=coalesce(owner_received_at,now())
      where id=new.id;
  else
    -- The only other supported trigger table is church_service_attendance_reports.
    v_branch_id:=new.branch_id;
    v_record_id:=new.id;
    v_actor_id:=new.pastor_id;
    v_type:='attendance_submission';
    v_title:='Pastor church attendance submitted';
    v_message:=format('A pastor attendance return for %s / %s was submitted. Total attendance: %s.',new.service_date,new.service_type,new.total_attendance);
    update public.church_service_attendance_reports
      set submitted_to_owner_id=v_owner_id, owner_received_at=coalesce(owner_received_at,now())
      where id=new.id;
  end if;

  insert into public.church_admin_owner_notifications(
    recipient_user_id,notification_type,title,message,related_record_id,branch_id,created_by
  ) values (
    v_owner_id,v_type,v_title,v_message,v_record_id,v_branch_id,v_actor_id
  )
  on conflict(recipient_user_id,notification_type,related_record_id)
  do update set title=excluded.title,message=excluded.message,branch_id=excluded.branch_id,
    created_by=excluded.created_by,created_at=now(),is_read=false,read_at=null;

  return new;
end;
$$;
revoke all on function public.notify_admin_owner_of_church_submission() from public,anon,authenticated;

drop trigger if exists church_members_notify_admin_owner on public.church_members;
create trigger church_members_notify_admin_owner
after insert on public.church_members
for each row execute function public.notify_admin_owner_of_church_submission();

drop trigger if exists church_attendance_notify_admin_owner_insert on public.church_service_attendance_reports;
create trigger church_attendance_notify_admin_owner_insert
after insert on public.church_service_attendance_reports
for each row execute function public.notify_admin_owner_of_church_submission();
drop trigger if exists church_attendance_notify_admin_owner_resubmit on public.church_service_attendance_reports;
create trigger church_attendance_notify_admin_owner_resubmit
after update of report_status on public.church_service_attendance_reports
for each row when (old.report_status is distinct from new.report_status)
execute function public.notify_admin_owner_of_church_submission();

-- Secure RPC for pastors and assistant pastors to submit directly to Admin Owner 1.
-- The attendance total is generated by the six-category database formula already
-- installed by 20261129235000_attendance_six_category_total.sql.
create or replace function public.submit_church_service_attendance_to_owner(
  p_branch_id uuid,
  p_service_date date,
  p_service_type text,
  p_other_service_name text,
  p_men_count integer,
  p_women_count integer,
  p_boys_count integer,
  p_girls_count integer,
  p_children_count integer,
  p_newcomers_count integer,
  p_pastor_note text default null
) returns public.church_service_attendance_reports
language plpgsql security definer set search_path=public
as $$
declare
  v_report public.church_service_attendance_reports;
begin
  if auth.uid() is null then raise exception 'Sign in before submitting church attendance.'; end if;
  if not public.is_active_pastor_or_assistant_pastor_for_branch(p_branch_id) then
    raise exception 'Only active Pastors and Assistant Pastors assigned to this active branch may submit attendance.';
  end if;
  if p_service_date is null or p_service_date>current_date then
    raise exception 'Choose a valid service date that is not in the future.';
  end if;
  if p_service_type is null or p_service_type not in ('sunday_service','revival','bible_study','prayer_meeting','others') then
    raise exception 'Choose a valid service type.';
  end if;
  if p_service_type='others' and nullif(trim(p_other_service_name),'') is null then
    raise exception 'Enter the name of the other service.';
  elsif p_service_type<>'others' and p_other_service_name is not null then
    p_other_service_name:=null;
  end if;
  if p_men_count is null or p_women_count is null or p_boys_count is null or p_girls_count is null or p_children_count is null or p_newcomers_count is null
     or least(p_men_count,p_women_count,p_boys_count,p_girls_count,p_children_count,p_newcomers_count)<0
     or greatest(p_men_count,p_women_count,p_boys_count,p_girls_count,p_children_count,p_newcomers_count)>1000000 then
    raise exception 'Each attendance category must be a whole number from 0 to 1,000,000.';
  end if;

  insert into public.church_service_attendance_reports(
    branch_id,pastor_id,service_date,service_type,other_service_name,
    men_count,women_count,boys_count,girls_count,children_count,newcomers_count,
    pastor_note,report_status
  ) values (
    p_branch_id,auth.uid(),p_service_date,p_service_type,nullif(trim(p_other_service_name),''),
    p_men_count,p_women_count,p_boys_count,p_girls_count,p_children_count,p_newcomers_count,
    nullif(trim(p_pastor_note),''),'pending'
  ) returning * into v_report;
  select * into v_report from public.church_service_attendance_reports where id=v_report.id;
  return v_report;
exception
  when unique_violation then
    raise exception 'An attendance return already exists for this branch, date and service type. Ask Admin Owner 1 to return it for correction before resubmitting.';
end;
$$;

revoke all on function public.submit_church_service_attendance_to_owner(uuid,date,text,text,integer,integer,integer,integer,integer,integer,text) from public,anon;
grant execute on function public.submit_church_service_attendance_to_owner(uuid,date,text,text,integer,integer,integer,integer,integer,integer,text) to authenticated;

commit;
