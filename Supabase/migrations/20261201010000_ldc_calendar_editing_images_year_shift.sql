-- LDC Events and Program Calendar: event pictures, safe annual year shifting.
-- Apply once in Supabase SQL Editor. Safe to re-run.

alter table public.church_events_calendar
  add column if not exists image_path text;

-- Event flyers are public church notices; only authorized calendar managers can upload/change them.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('ldc-event-images','ldc-event-images',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=true,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];

drop policy if exists ldc_event_images_public_read on storage.objects;
create policy ldc_event_images_public_read on storage.objects
  for select to public using(bucket_id='ldc-event-images');

drop policy if exists ldc_event_images_manager_insert on storage.objects;
create policy ldc_event_images_manager_insert on storage.objects
  for insert to authenticated
  with check(bucket_id='ldc-event-images' and (public.is_admin_owner() or public.has_admin_permission('manage_events_calendar')));

drop policy if exists ldc_event_images_manager_update on storage.objects;
create policy ldc_event_images_manager_update on storage.objects
  for update to authenticated
  using(bucket_id='ldc-event-images' and (public.is_admin_owner() or public.has_admin_permission('manage_events_calendar')))
  with check(bucket_id='ldc-event-images' and (public.is_admin_owner() or public.has_admin_permission('manage_events_calendar')));

drop policy if exists ldc_event_images_manager_delete on storage.objects;
create policy ldc_event_images_manager_delete on storage.objects
  for delete to authenticated
  using(bucket_id='ldc-event-images' and (public.is_admin_owner() or public.has_admin_permission('manage_events_calendar')));

create or replace function public.shift_church_events_calendar_year(p_source_year integer,p_target_year integer)
returns integer
language plpgsql security definer set search_path=public
as $$
declare
  v_count integer:=0;
  v_event record;
  v_delta integer;
begin
  if auth.uid() is null then raise exception 'Sign in before moving the church calendar.'; end if;
  if not (public.is_admin_owner() or public.has_admin_permission('manage_events_calendar')) then
    raise exception 'You do not have permission to move the church calendar.';
  end if;
  if p_source_year is null or p_target_year is null or p_source_year not between 1900 and 2200 or p_target_year not between 1900 and 2200 then
    raise exception 'Choose calendar years between 1900 and 2200.';
  end if;
  if p_source_year=p_target_year then raise exception 'Choose two different calendar years.'; end if;
  v_delta:=p_target_year-p_source_year;
  perform pg_advisory_xact_lock(hashtext('ldc-church-events-year-shift'));
  for v_event in
    update public.church_events_calendar
       set start_date=(start_date+make_interval(years=>v_delta))::date,
           end_date=(end_date+make_interval(years=>v_delta))::date,
           calendar_year=p_target_year,
           updated_by=auth.uid(),
           updated_at=now()
     where calendar_year=p_source_year
     returning id
  loop
    v_count:=v_count+1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.shift_church_events_calendar_year(integer,integer) from public,anon;
grant execute on function public.shift_church_events_calendar_year(integer,integer) to authenticated;
