-- LDC: Fix member registration trigger reading attendance-only report_status.
-- Safe to run in Supabase SQL Editor. This is an additive, idempotent correction.
-- It preserves existing church member and attendance records.

begin;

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
  -- IMPORTANT: branch by trigger table first. Do not put NEW.report_status in
  -- a combined AND expression with TG_TABLE_NAME/TG_OP. church_members does not
  -- have report_status, so attribute access must be unreachable for that table.
  if tg_table_name = 'church_service_attendance_reports' then
    if tg_op = 'UPDATE' then
      if new.report_status is distinct from 'pending' then
        return new;
      end if;
    end if;
  elsif tg_table_name = 'church_members' then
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
      set submitted_to_owner_id=v_owner_id,
          owner_received_at=coalesce(owner_received_at,now())
      where id=new.id;
  else
    -- This branch is reached only for church_service_attendance_reports.
    v_branch_id:=new.branch_id;
    v_record_id:=new.id;
    v_actor_id:=new.pastor_id;
    v_type:='attendance_submission';
    v_title:='Pastor church attendance submitted';
    v_message:=format('A pastor attendance return for %s / %s was submitted. Total attendance: %s.',new.service_date,new.service_type,new.total_attendance);
    update public.church_service_attendance_reports
      set submitted_to_owner_id=v_owner_id,
          owner_received_at=coalesce(owner_received_at,now())
      where id=new.id;
  end if;

  insert into public.church_admin_owner_notifications(
    recipient_user_id,notification_type,title,message,related_record_id,branch_id,created_by
  ) values (
    v_owner_id,v_type,v_title,v_message,v_record_id,v_branch_id,v_actor_id
  )
  on conflict(recipient_user_id,notification_type,related_record_id)
  do update set title=excluded.title,
    message=excluded.message,
    branch_id=excluded.branch_id,
    created_by=excluded.created_by,
    created_at=now(),
    is_read=false,
    read_at=null;

  return new;
end;
$$;

-- Reassert the expected table-specific triggers so the corrected function is
-- attached only to the member and attendance workflows described above.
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

commit;
