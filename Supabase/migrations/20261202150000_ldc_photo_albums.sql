-- LDC public photo albums and controlled publication workflow.
-- Apply once in the Supabase SQL Editor or with the project's migration workflow.
-- Safe to re-run; existing church records are not changed.

begin;

create table if not exists public.ldc_photo_album_items (
  id uuid primary key default gen_random_uuid(),
  category_key text not null check (category_key in (
    'ministers_councils',
    'officiating_ministers_section_one',
    'officiating_ministers_section_two',
    'ldc_president_founder',
    'ldc_general_overseer'
  )),
  person_name text not null check (length(btrim(person_name)) between 1 and 160),
  office_role text not null check (length(btrim(office_role)) between 1 and 200),
  image_path text not null unique,
  is_published boolean not null default false,
  sort_order integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ldc_photo_album_items_category_publication_idx
  on public.ldc_photo_album_items(category_key, is_published, sort_order, created_at desc);

alter table public.ldc_photo_album_items enable row level security;

revoke all on table public.ldc_photo_album_items from anon, authenticated;
grant select on table public.ldc_photo_album_items to anon, authenticated;
grant insert, update, delete on table public.ldc_photo_album_items to authenticated;

drop policy if exists ldc_photo_album_published_or_manager_read on public.ldc_photo_album_items;
drop policy if exists ldc_photo_album_public_published_read on public.ldc_photo_album_items;
create policy ldc_photo_album_public_published_read
  on public.ldc_photo_album_items
  for select
  to anon, authenticated
  using (is_published = true);

drop policy if exists ldc_photo_album_manager_draft_read on public.ldc_photo_album_items;
create policy ldc_photo_album_manager_draft_read
  on public.ldc_photo_album_items
  for select
  to authenticated
  using (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'));

drop policy if exists ldc_photo_album_manager_insert on public.ldc_photo_album_items;
create policy ldc_photo_album_manager_insert
  on public.ldc_photo_album_items
  for insert
  to authenticated
  with check (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'));

drop policy if exists ldc_photo_album_manager_update on public.ldc_photo_album_items;
create policy ldc_photo_album_manager_update
  on public.ldc_photo_album_items
  for update
  to authenticated
  using (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'))
  with check (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'));

drop policy if exists ldc_photo_album_manager_delete on public.ldc_photo_album_items;
create policy ldc_photo_album_manager_delete
  on public.ldc_photo_album_items
  for delete
  to authenticated
  using (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'));

-- Public bucket URLs allow published album pages to display photos without login.
-- Do not add a storage.objects SELECT policy: public bucket URLs can be read,
-- but anonymous users must not be able to list bucket objects and discover drafts.
-- Upload, update and deletion remain restricted to authorized album managers.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'ldc-photo-albums',
  'ldc-photo-albums',
  true,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict(id) do update set
  name = excluded.name,
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists ldc_photo_album_storage_public_read on storage.objects;

drop policy if exists ldc_photo_album_storage_manager_insert on storage.objects;
create policy ldc_photo_album_storage_manager_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'ldc-photo-albums'
    and (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'))
  );

drop policy if exists ldc_photo_album_storage_manager_update on storage.objects;
create policy ldc_photo_album_storage_manager_update
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'ldc-photo-albums'
    and (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'))
  )
  with check (
    bucket_id = 'ldc-photo-albums'
    and (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'))
  );

drop policy if exists ldc_photo_album_storage_manager_delete on storage.objects;
create policy ldc_photo_album_storage_manager_delete
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'ldc-photo-albums'
    and (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'))
  );

-- A dedicated role lets Admin Owner 1 delegate photo album duties without granting broader website access.
insert into public.admin_roles(role_name,job_description,duties,standards,permissions)
values (
  'Photo Albums Administrator',
  'Maintains the public LDC photo albums by adding approved photographs, entering accurate names and office titles, and managing draft and published photo cards. This role does not grant access to worker, salary or administrator records.',
  '["Upload authorized photographs to the correct LDC album category.","Enter and verify each person’s full name and office name or ministry role before publication.","Save incomplete or unapproved photographs as drafts and publish only after approval.","Correct photo-card names and office titles when verified changes are received.","Unpublish or remove outdated photographs when directed by church leadership.","Protect the dignity and privacy of people represented in church photographs."]'::jsonb,
  'Requires accuracy, good image quality, discretion, approval before publication, and responsible handling of church photographs.',
  '["manage_photo_albums"]'::jsonb
)
on conflict(role_name) do update set
  job_description=excluded.job_description,
  duties=excluded.duties,
  standards=excluded.standards,
  permissions=excluded.permissions;

comment on table public.ldc_photo_album_items is
  'Official LDC ministry and leadership photo albums. Unpublished rows are visible only to authorized album managers.';
comment on column public.ldc_photo_album_items.is_published is
  'Only rows with is_published=true appear on public photo album pages.';

commit;
