-- Shared announcements across the LDC Admin and Worker portals.
-- Safe to apply more than once. Requires the branches/announcements migration first.

alter table public.church_announcements
  add column if not exists created_by_name text;

-- Administrators who can view/manage announcements must be able to see the published
-- channel in their own dashboard, including notices targeted only to workers.
drop policy if exists "announcement managers read all notices" on public.church_announcements;
create policy "announcement managers read all notices"
  on public.church_announcements for select to authenticated
  using (
    public.is_admin_owner()
    or public.has_admin_permission('view_announcements')
    or public.has_admin_permission('manage_announcements')
  );

-- Keep the existing recipient policy and read-receipt policies in place.
-- Realtime is optional: the web app also polls so updates still arrive if this
-- table is not included in the project's realtime publication.
do $$
begin
  alter publication supabase_realtime add table public.church_announcements;
exception
  when duplicate_object then null;
  when undefined_object then null;
  when insufficient_privilege then null;
end $$;
