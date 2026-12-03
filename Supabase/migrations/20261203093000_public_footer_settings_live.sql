-- LDC public footer settings: shared across browsers and public website routes.
-- Safe to re-run. Only owner / admins with manage_footer can publish changes.

create table if not exists public.church_site_settings (
  setting_key text primary key check (setting_key = 'global'),
  settings jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.church_site_settings enable row level security;

drop policy if exists "public reads global church footer settings" on public.church_site_settings;
create policy "public reads global church footer settings"
  on public.church_site_settings for select
  using (setting_key = 'global');

drop policy if exists "authorized admins insert global church footer settings" on public.church_site_settings;
create policy "authorized admins insert global church footer settings"
  on public.church_site_settings for insert to authenticated
  with check (
    setting_key = 'global'
    and updated_by = auth.uid()
    and (public.is_admin_owner() or public.has_admin_permission('manage_footer'))
  );

drop policy if exists "authorized admins update global church footer settings" on public.church_site_settings;
create policy "authorized admins update global church footer settings"
  on public.church_site_settings for update to authenticated
  using (
    setting_key = 'global'
    and (public.is_admin_owner() or public.has_admin_permission('manage_footer'))
  )
  with check (
    setting_key = 'global'
    and updated_by = auth.uid()
    and (public.is_admin_owner() or public.has_admin_permission('manage_footer'))
  );

grant select on public.church_site_settings to anon, authenticated;
grant insert, update on public.church_site_settings to authenticated;

insert into public.church_site_settings(setting_key, settings)
values ('global', jsonb_build_object(
  'churchName', 'The Latter Day Church of Christ',
  'footerSubtitle', 'Workers & Ministry Database',
  'contactEmail', '',
  'contactPhone', '',
  'mainChurchWebsite', '',
  'facebookUrl', '',
  'whatsappNumber', '',
  'instagramUrl', '',
  'developerName', 'Kodemaster Coperation',
  'developerUrl', ''
))
on conflict (setting_key) do nothing;

-- Enable instant updates across open pages when Supabase Realtime is available.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'church_site_settings'
     ) then
    alter publication supabase_realtime add table public.church_site_settings;
  end if;
end $$;
