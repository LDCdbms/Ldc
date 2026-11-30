-- One-time LDC G.O WORLDWIDE owner bootstrap.
-- First create/confirm this account in Supabase Authentication:
--   email:    ldcdbms@gmail.com
--   username: LDC G.O WORLDWIDE (stored in user metadata)
-- Then run this script in the Supabase SQL Editor.
-- It never sets or exposes a password. Passwords remain managed by Supabase Auth.

do $$
declare
  v_owner_id uuid;
  v_existing_owner uuid;
begin
  select id into v_owner_id
  from auth.users
  where lower(email) = 'ldcdbms@gmail.com'
    and email_confirmed_at is not null
  limit 1;

  if v_owner_id is null then
    raise exception 'Verified Supabase Auth user ldcdbms@gmail.com was not found. Create/confirm the LDC G.O WORLDWIDE account first.';
  end if;

  select user_id into v_existing_owner
  from public.admin_members
  where is_owner = true
  limit 1;

  if v_existing_owner is not null and v_existing_owner <> v_owner_id then
    raise exception 'A different Admin Owner is already configured. Resolve the existing owner before continuing.';
  end if;

  -- Store the exact requested account username/display identity in Auth metadata.
  update auth.users
  set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object(
    'username', 'LDC G.O WORLDWIDE',
    'full_name', 'LDC G.O WORLDWIDE',
    'display_name', 'LDC G.O WORLDWIDE',
    'office_title', 'General Overseer'
  )
  where id = v_owner_id;

  insert into public.admin_members(user_id, is_owner, is_active, admin_role_id, appointed_by)
  values (v_owner_id, true, true, null, v_owner_id)
  on conflict (user_id) do update
    set is_owner = true,
        is_active = true,
        admin_role_id = null;
end;
$$;
