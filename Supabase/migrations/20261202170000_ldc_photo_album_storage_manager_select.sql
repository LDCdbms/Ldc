-- Allow album managers to inspect existing objects so Storage upsert can safely
-- replace a previously uploaded photo. This does NOT grant public bucket listing.
-- Apply after 20261202150000_ldc_photo_albums.sql.

begin;

drop policy if exists ldc_photo_album_storage_manager_select on storage.objects;
create policy ldc_photo_album_storage_manager_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'ldc-photo-albums'
    and (public.is_admin_owner() or public.has_admin_permission('manage_photo_albums'))
  );

commit;
