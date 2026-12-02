-- The Latter Day Church of Christ
-- Shared live activity stream for authenticated workers and administrators.
-- IMPORTANT: sensitive HR, payroll, private messages, private notification bodies,
-- and member personal details are deliberately excluded from the broadcast.
-- Additive and re-runnable. Does not delete or rewrite existing application records.

begin;

create table if not exists public.church_activity_stream (
  id bigint generated always as identity primary key,
  event_key text not null,
  title text not null,
  message text not null,
  resource_type text not null,
  record_id text,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_name text not null default 'Church team',
  branch_id uuid references public.church_branches(id) on delete set null,
  branch_name text,
  created_at timestamptz not null default now()
);

create index if not exists church_activity_stream_created_idx
  on public.church_activity_stream(created_at desc, id desc);

alter table public.church_activity_stream enable row level security;
drop policy if exists church_activity_stream_authenticated_read on public.church_activity_stream;
create policy church_activity_stream_authenticated_read
  on public.church_activity_stream for select to authenticated
  using (true);

revoke all on public.church_activity_stream from anon, authenticated;
grant select on public.church_activity_stream to authenticated;

-- Only this trusted database trigger function may append to the activity stream.
create or replace function public.capture_ldc_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row jsonb;
  v_old_row jsonb;
  v_actor_id uuid;
  v_branch_id uuid;
  v_actor_name text := 'Church team';
  v_branch_name text;
  v_action text;
  v_event_key text;
  v_title text;
  v_message text;
  v_record_id text;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
  else
    v_row := to_jsonb(new);
  end if;
  if tg_op = 'UPDATE' then
    v_old_row := to_jsonb(old);
    -- The private owner-inbox trigger stamps routing metadata back onto the
    -- source row. Do not publish a second activity for that metadata-only update.
    if tg_table_name in ('church_members','church_service_attendance_reports')
       and (v_row - 'submitted_to_owner_id' - 'owner_received_at' - 'updated_at')
           = (v_old_row - 'submitted_to_owner_id' - 'owner_received_at' - 'updated_at') then
      return new;
    end if;
  end if;

  v_actor_id := coalesce(
    auth.uid(),
    nullif(coalesce(v_row->>'actor_id', v_row->>'updated_by', v_row->>'created_by',
      v_row->>'registered_by', v_row->>'pastor_id', v_row->>'recorded_by',
      v_row->>'submitted_by', v_row->>'verified_by', v_row->>'reviewer_id',
      v_row->>'changed_by', v_row->>'created_by_user_id'), '')::uuid
  );
  v_branch_id := nullif(coalesce(v_row->>'branch_id', v_row->>'to_branch_id', v_row->>'from_branch_id'), '')::uuid;
  if tg_table_name = 'church_branches' then
    -- A deleted branch cannot remain as a foreign-key target in the activity log.
    v_branch_id := case when tg_op='DELETE' then null else nullif(v_row->>'id','')::uuid end;
  end if;
  v_record_id := coalesce(v_row->>'id', v_row->>'worker_id', v_row->>'member_id');
  v_event_key := tg_table_name || '.' || lower(tg_op);

  if tg_table_name = 'admin_audit_log' then
    v_action := lower(coalesce(v_row->>'action',''));
    v_event_key := 'audit.' || regexp_replace(v_action, '[^a-z0-9]+', '_', 'g');
    case v_action
      when 'worker_account_provisioned' then v_title := 'Worker registration'; v_message := 'A new worker account was registered.';
      when 'worker_login_repaired' then v_title := 'Worker account update'; v_message := 'A worker login account was repaired.';
      when 'worker_profile_updated' then v_title := 'Worker profile update'; v_message := 'A worker profile was updated.';
      when 'worker_status_changed' then v_title := 'Worker status update'; v_message := 'A worker account status was changed.';
      when 'worker_reassigned' then v_title := 'Worker reassignment'; v_message := 'A worker branch or ministry assignment was changed.';
      when 'worker_archived' then v_title := 'Worker record archived'; v_message := 'A worker record was archived.';
      when 'worker_restored' then v_title := 'Worker record restored'; v_message := 'A worker record was restored.';
      when 'worker_permanently_deleted' then v_title := 'Worker account removed'; v_message := 'A worker account was permanently removed.';
      when 'administrator_appointed' then v_title := 'Administrator registration'; v_message := 'A new church administrator was appointed.';
      when 'administrator_updated' then v_title := 'Administrator access update'; v_message := 'An administrator account or access assignment was updated.';
      when 'administrator_removed' then v_title := 'Administrator access removed'; v_message := 'Administrator access was removed.';
      when 'administrator_role_created' then v_title := 'Administrator role update'; v_message := 'A new administrator role was created.';
      when 'administrator_role_updated' then v_title := 'Administrator role update'; v_message := 'An administrator role was updated.';
      when 'administrator_role_deleted' then v_title := 'Administrator role update'; v_message := 'An administrator role was removed.';
      else return null;
    end case;
  else
    case tg_table_name
      when 'church_branches' then
        if tg_op='INSERT' then v_title:='Church branch registration'; v_message:='A new church branch was registered.';
        elsif tg_op='UPDATE' then v_title:='Church branch update'; v_message:='A church branch record was updated.';
        else v_title:='Church branch removal'; v_message:='A church branch record was removed.'; end if;
      when 'church_members' then
        if tg_op='INSERT' then v_title:='Church member registration'; v_message:='A new church member was registered.';
        elsif tg_op='UPDATE' then v_title:='Church membership update'; v_message:='A church membership record was updated.';
        else v_title:='Church membership record removed'; v_message:='A church membership record was removed.'; end if;
      when 'church_member_transfer_requests' then
        if tg_op='INSERT' then v_title:='Membership transfer request'; v_message:='A church membership transfer request was submitted.';
        elsif tg_op='UPDATE' then v_title:='Membership transfer update'; v_message:='A membership transfer request was reviewed or updated.';
        else v_title:='Membership transfer removed'; v_message:='A membership transfer request was removed.'; end if;
      when 'church_service_attendance_reports' then
        if tg_op='INSERT' then v_title:='Pastor attendance submitted'; v_message:='A pastor or assistant pastor submitted a church service attendance report.';
        elsif tg_op='UPDATE' then v_title:='Pastor attendance updated'; v_message:='A church service attendance report was reviewed or resubmitted.';
        else v_title:='Pastor attendance removed'; v_message:='A church service attendance report was removed.'; end if;
      when 'monthly_church_attendance_reports' then
        if tg_op='INSERT' then v_title:='Monthly attendance report'; v_message:='A monthly church attendance report was submitted.';
        elsif tg_op='UPDATE' then v_title:='Monthly attendance report updated'; v_message:='A monthly church attendance report was updated.';
        else v_title:='Monthly attendance report removed'; v_message:='A monthly church attendance report was removed.'; end if;
      when 'worker_attendance' then
        if tg_op='INSERT' then v_title:='Worker attendance recorded'; v_message:='Worker attendance was recorded in the shared attendance register.';
        elsif tg_op='UPDATE' then v_title:='Worker attendance updated'; v_message:='A worker attendance record was updated.';
        else v_title:='Worker attendance removed'; v_message:='A worker attendance record was removed.'; end if;
      when 'worker_assignments' then
        if tg_op='INSERT' then v_title:='Worker assignment created'; v_message:='A worker was assigned to a church branch or ministry.';
        elsif tg_op='UPDATE' then v_title:='Worker assignment updated'; v_message:='A worker branch or ministry assignment was updated.';
        else v_title:='Worker assignment closed'; v_message:='A worker assignment was removed or closed.'; end if;
      when 'worker_monthly_verifications' then
        if tg_op='INSERT' then v_title:='Monthly worker verification'; v_message:='A monthly worker verification was recorded.';
        elsif tg_op='UPDATE' then v_title:='Monthly worker verification updated'; v_message:='A monthly worker verification was updated.';
        else v_title:='Monthly worker verification removed'; v_message:='A monthly worker verification record was removed.'; end if;
      when 'branch_monthly_reports' then
        if tg_op='INSERT' then v_title:='Branch monthly report'; v_message:='A monthly church branch report was submitted.';
        elsif tg_op='UPDATE' then v_title:='Branch monthly report updated'; v_message:='A monthly church branch report was updated.';
        else v_title:='Branch monthly report removed'; v_message:='A monthly church branch report was removed.'; end if;
      when 'church_announcements' then
        if tg_op='INSERT' then v_title:='Church announcement published'; v_message:='A church announcement was added to the shared announcement channel.';
        elsif tg_op='UPDATE' then v_title:='Church announcement updated'; v_message:='A church announcement was updated.';
        else v_title:='Church announcement removed'; v_message:='A church announcement was removed.'; end if;
      when 'church_events_calendar' then
        if tg_op='INSERT' then v_title:='Church calendar update'; v_message:='A church event or programme was added to the shared calendar.';
        elsif tg_op='UPDATE' then v_title:='Church calendar update'; v_message:='A church event or programme was updated, published or cancelled.';
        else v_title:='Church calendar event removed'; v_message:='A church calendar event or programme was removed.'; end if;
      when 'worker_status_history' then
        if tg_op='INSERT' then v_title:='Worker status changed'; v_message:='A worker status change was recorded.';
        else v_title:='Worker status history updated'; v_message:='A worker status history record was updated or removed.'; end if;
      when 'worker_role_acknowledgements' then
        if tg_op='INSERT' then v_title:='Job description acknowledged'; v_message:='A worker acknowledged the assigned job description.';
        else v_title:='Job acknowledgement updated'; v_message:='A job description acknowledgement was updated or removed.'; end if;
      when 'departments' then
        if tg_op='INSERT' then v_title:='Church department added'; v_message:='A department or ministry team was added.';
        elsif tg_op='UPDATE' then v_title:='Church department updated'; v_message:='A department or ministry team was updated.';
        else v_title:='Church department removed'; v_message:='A department or ministry team was removed.'; end if;
      when 'worker_roles' then
        if tg_op='INSERT' then v_title:='Worker role added'; v_message:='A worker role was added to the role catalogue.';
        elsif tg_op='UPDATE' then v_title:='Worker role updated'; v_message:='The worker role catalogue was updated.';
        else v_title:='Worker role removed'; v_message:='A worker role was removed from the role catalogue.'; end if;
      else
        return null;
    end case;
  end if;

  if v_actor_id is not null then
    select coalesce(nullif(w.full_name,''), nullif(w.username,''), 'Church worker')
      into v_actor_name from public.workers w where w.id=v_actor_id;
    if not found then
      select case when am.is_owner then 'LDC G.O' else 'Church administrator' end
        into v_actor_name from public.admin_members am
        where am.user_id=v_actor_id and am.is_active=true;
    end if;
  end if;
  v_actor_name := coalesce(nullif(v_actor_name,''),'Church team');

  if v_branch_id is null and nullif(v_row->>'worker_id','') is not null then
    select w.branch_id into v_branch_id from public.workers w
    where w.id=(v_row->>'worker_id')::uuid;
  end if;
  if v_branch_id is not null then
    select b.branch_name into v_branch_name from public.church_branches b where b.id=v_branch_id;
  end if;
  if tg_table_name='church_branches' then
    v_branch_name:=coalesce(v_row->>'branch_name',v_branch_name);
  end if;

  insert into public.church_activity_stream(
    event_key,title,message,resource_type,record_id,actor_user_id,actor_name,branch_id,branch_name
  ) values (
    v_event_key,v_title,v_message,tg_table_name,v_record_id,v_actor_id,v_actor_name,v_branch_id,v_branch_name
  );

  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.capture_ldc_activity() from public, anon, authenticated;

-- Attach summary-only activity triggers. Sensitive HR, payroll and private inbox
-- tables are intentionally not included in the staff-wide stream.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'admin_audit_log',
    'church_branches',
    'church_members',
    'church_member_transfer_requests',
    'church_service_attendance_reports',
    'monthly_church_attendance_reports',
    'worker_attendance',
    'worker_assignments',
    'worker_monthly_verifications',
    'branch_monthly_reports',
    'church_announcements',
    'church_events_calendar',
    'worker_role_acknowledgements',
    'departments',
    'worker_roles'
  ] loop
    if to_regclass(format('public.%I',v_table)) is not null then
      execute format('drop trigger if exists ldc_activity_capture on public.%I',v_table);
      execute format('create trigger ldc_activity_capture after insert or update or delete on public.%I for each row execute function public.capture_ldc_activity()',v_table);
    end if;
  end loop;
end;
$$;

-- Ensure the activity table is included in Supabase Realtime publication.
do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='church_activity_stream') then
    alter publication supabase_realtime add table public.church_activity_stream;
  end if;
end;
$$;

-- Allow a pastor to resubmit an existing attendance return only after LDC G.O.
-- has returned it for correction. New reports and correction resubmissions use
-- the same trusted branch, role, date and count validation.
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
language plpgsql
security definer
set search_path=public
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
  elsif p_service_type<>'others' then
    p_other_service_name:=null;
  end if;
  if p_men_count is null or p_women_count is null or p_boys_count is null or p_girls_count is null or p_children_count is null or p_newcomers_count is null
     or least(p_men_count,p_women_count,p_boys_count,p_girls_count,p_children_count,p_newcomers_count)<0
     or greatest(p_men_count,p_women_count,p_boys_count,p_girls_count,p_children_count,p_newcomers_count)>1000000 then
    raise exception 'Each attendance category must be a whole number from 0 to 1,000,000.';
  end if;

  select * into v_report
  from public.church_service_attendance_reports
  where branch_id=p_branch_id and service_date=p_service_date and service_type=p_service_type
  for update;

  if found then
    if v_report.pastor_id<>auth.uid() then
      raise exception 'An attendance return already exists for this branch, date and service. Contact Admin Owner 1.';
    end if;
    if v_report.report_status<>'needs_correction' then
      raise exception 'This service return has already been submitted. Ask Admin Owner 1 to return it for correction before resubmitting.';
    end if;
    update public.church_service_attendance_reports
    set other_service_name=nullif(trim(p_other_service_name),''),
        men_count=p_men_count,women_count=p_women_count,boys_count=p_boys_count,
        girls_count=p_girls_count,children_count=p_children_count,newcomers_count=p_newcomers_count,
        pastor_note=nullif(trim(p_pastor_note),''),report_status='pending',review_note=null,
        reviewed_by=null,reviewed_at=null,submitted_at=now(),updated_at=now()
    where id=v_report.id returning * into v_report;
  else
    insert into public.church_service_attendance_reports(
      branch_id,pastor_id,service_date,service_type,other_service_name,
      men_count,women_count,boys_count,girls_count,children_count,newcomers_count,
      pastor_note,report_status
    ) values (
      p_branch_id,auth.uid(),p_service_date,p_service_type,nullif(trim(p_other_service_name),''),
      p_men_count,p_women_count,p_boys_count,p_girls_count,p_children_count,p_newcomers_count,
      nullif(trim(p_pastor_note),''),'pending'
    ) returning * into v_report;
  end if;
  return v_report;
exception
  when unique_violation then
    raise exception 'An attendance return already exists for this branch, date and service type. Ask Admin Owner 1 to return it for correction before resubmitting.';
end;
$$;

revoke all on function public.submit_church_service_attendance_to_owner(uuid,date,text,text,integer,integer,integer,integer,integer,integer,text) from public,anon;
grant execute on function public.submit_church_service_attendance_to_owner(uuid,date,text,text,integer,integer,integer,integer,integer,integer,text) to authenticated;

commit;
