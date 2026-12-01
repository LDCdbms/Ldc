-- LDC calendar mixed programme-year labels, G.O.-only published deletion,
-- and automatic three-days-ahead reminders for active workers and administrators.
-- Apply once in Supabase SQL Editor. Safe to re-run.

begin;

-- Programme year is a label, not a restriction on the actual scheduled date.
-- Remove only the old CHECK that forced calendar_year = year(start_date).
do $$
declare v_constraint record; v_definition text;
begin
  for v_constraint in
    select conname, pg_get_constraintdef(oid) as definition
      from pg_constraint
     where conrelid='public.church_events_calendar'::regclass
       and contype='c'
  loop
    v_definition:=lower(v_constraint.definition);
    if position('calendar_year' in v_definition)>0 and position('start_date' in v_definition)>0 then
      execute format('alter table public.church_events_calendar drop constraint %I',v_constraint.conname);
    end if;
  end loop;
end $$;

do $$
begin
  if not exists(select 1 from pg_constraint where conrelid='public.church_events_calendar'::regclass and conname='church_events_calendar_programme_year_range_check') then
    alter table public.church_events_calendar add constraint church_events_calendar_programme_year_range_check
      check(calendar_year between 1900 and 2200) not valid;
  end if;
end $$;
alter table public.church_events_calendar validate constraint church_events_calendar_programme_year_range_check;

-- Keep the seeded calendar-administrator role guidance consistent with the new three-day rule.
update public.admin_roles as ar
   set job_description='Plans the church-wide events and program calendar across programme years, coordinates actual dates and venues, and publishes approved schedules to all workers and administrators.',
       duties=(
         select coalesce(jsonb_agg(
           case
             when lower(item::text) like '%fourteen days%' or lower(item::text) like '%14 days%'
               then to_jsonb('Ensure a three-day advance reminder is delivered to active workers and administrators.'::text)
             else item
           end order by ord), '[]'::jsonb)
           from jsonb_array_elements(coalesce(ar.duties,'[]'::jsonb)) with ordinality as d(item,ord)
       )
 where ar.role_name='Events & Program Calendar Administrator';

-- Ensure direct deletion of a published event is exclusively an LDC G.O. action.
-- Calendar managers may still delete drafts; they cannot permanently delete sent notices.
drop policy if exists church_events_calendar_delete_drafts on public.church_events_calendar;
drop policy if exists church_events_calendar_delete_drafts_or_owner on public.church_events_calendar;
create policy church_events_calendar_delete_drafts_or_owner on public.church_events_calendar
  for delete to authenticated
  using (public.is_admin_owner() or (status='draft' and public.has_admin_permission('manage_events_calendar')));

-- Reminder dates are calculated in Nigeria time (Africa/Lagos). A reminder is
-- issued once, exactly three calendar days before the actual start_date.
create or replace function public.refresh_church_event_reminders()
returns integer
language plpgsql security definer set search_path=public
as $$
declare
  v_inserted integer;
  v_lagos_today date := (now() at time zone 'Africa/Lagos')::date;
begin
  insert into public.church_event_notifications(recipient_user_id,event_id,notification_type,reminder_date)
  select recipients.user_id,ev.id,'event_reminder',v_lagos_today
    from public.church_events_calendar ev
    cross join (
      select id as user_id from public.workers where approval_status='active'
      union
      select user_id from public.admin_members where is_active=true
    ) recipients
   where ev.status='published'
     and ev.start_date=(v_lagos_today + 3)
  on conflict(recipient_user_id,event_id,notification_type,reminder_date) do nothing;
  get diagnostics v_inserted=row_count;
  return v_inserted;
end;
$$;
revoke all on function public.refresh_church_event_reminders() from public,anon,authenticated;
grant execute on function public.refresh_church_event_reminders() to service_role;

-- Per-user feed also generates the user's reminder if they open the portal on
-- the three-day reminder date, so it works even if a scheduled job is delayed.
create or replace function public.get_my_church_events_dashboard_feed()
returns table(
  event_id uuid,title text,event_type text,start_date date,end_date date,start_time time,end_time time,venue text,description text,
  reminder_active boolean,days_until_start integer,notification_read boolean
)
language plpgsql security definer set search_path=public
as $$
declare
  v_lagos_today date := (now() at time zone 'Africa/Lagos')::date;
begin
  if auth.uid() is null then raise exception 'Sign in to view church events.'; end if;
  insert into public.church_event_notifications(recipient_user_id,event_id,notification_type,reminder_date)
  select auth.uid(),ev.id,'event_reminder',v_lagos_today
    from public.church_events_calendar ev
   where ev.status='published' and ev.start_date=(v_lagos_today + 3)
  on conflict(recipient_user_id,event_id,notification_type,reminder_date) do nothing;
  return query
  select ev.id,ev.title,ev.event_type,ev.start_date,ev.end_date,ev.start_time,ev.end_time,ev.venue,ev.description,
    (ev.start_date=(v_lagos_today + 3)),(ev.start_date-v_lagos_today)::integer,coalesce(n.is_read,false)
    from public.church_events_calendar ev
    left join public.church_event_notifications n
      on n.event_id=ev.id and n.recipient_user_id=auth.uid()
     and n.notification_type='event_reminder' and n.reminder_date=v_lagos_today
   where ev.status='published' and ev.end_date>=v_lagos_today
   order by ev.start_date,ev.start_time nulls first;
end;
$$;
revoke all on function public.get_my_church_events_dashboard_feed() from public,anon;
grant execute on function public.get_my_church_events_dashboard_feed() to authenticated;

-- Refresh the existing daily job to run at 05:00 Nigeria time (04:00 UTC).
-- If pg_cron is not enabled, the existing event-reminders Edge Function must
-- be scheduled daily using EVENT_REMINDER_CRON_SECRET.
do $$
declare v_job_id bigint;
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    if to_regclass('cron.job') is not null then
      execute 'select jobid from cron.job where jobname=$1 limit 1' into v_job_id using 'ldc-daily-event-reminders';
      if v_job_id is not null then perform cron.unschedule(v_job_id); end if;
    end if;
    perform cron.schedule('ldc-daily-event-reminders','0 4 * * *','select public.refresh_church_event_reminders();');
  else
    raise notice 'pg_cron is not enabled. Schedule the existing event-reminders Edge Function daily at 05:00 Africa/Lagos.';
  end if;
exception when others then
  raise notice 'Could not refresh the LDC event reminder cron job: %. Schedule the event-reminders Edge Function at 05:00 Africa/Lagos.',sqlerrm;
end $$;

commit;
