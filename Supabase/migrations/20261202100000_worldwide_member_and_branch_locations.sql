-- LDC worldwide address and GPS support for church members and church branches.
-- Additive migration: preserves existing records and existing branch/member IDs.
-- Apply after 20261201150000_pastor_branch_access_activation.sql.

begin;

-- Church branches: international address hierarchies vary by country, so only
-- country remains mandatory; unavailable levels are stored as NULL.
alter table public.church_branches
  add column if not exists city text,
  add column if not exists village_or_community text,
  add column if not exists postal_code text,
  add column if not exists location_label text,
  add column if not exists location_provider text,
  add column if not exists location_reference text;

alter table public.church_branches
  alter column state_or_region drop not null,
  alter column local_government drop not null,
  alter column town_or_village drop not null,
  alter column street_address drop not null;

-- Member addresses are stored in structured columns as well as the existing
-- home_address text field, which remains populated for older screens/reports.
alter table public.church_members
  add column if not exists country text,
  add column if not exists state_or_region text,
  add column if not exists local_government text,
  add column if not exists city text,
  add column if not exists town text,
  add column if not exists village_or_community text,
  add column if not exists street_address text,
  add column if not exists postal_code text,
  add column if not exists latitude numeric(10,7),
  add column if not exists longitude numeric(10,7),
  add column if not exists location_label text,
  add column if not exists location_provider text,
  add column if not exists location_reference text;

-- Align the database status constraints with the six status values already
-- offered by the membership-registration interface and its registration RPC.
alter table public.church_members
  drop constraint if exists church_members_membership_status_check,
  drop constraint if exists church_members_initial_status_check;
alter table public.church_members
  add constraint church_members_membership_status_check
    check (membership_status in ('active','left','fluctuating','in_school','travelled_relocated','passway')),
  add constraint church_members_initial_status_check
    check (initial_status in ('active','left','fluctuating','in_school','travelled_relocated','passway'));

alter table public.church_member_history
  drop constraint if exists church_member_history_from_status_check,
  drop constraint if exists church_member_history_to_status_check;
alter table public.church_member_history
  add constraint church_member_history_from_status_check
    check (from_status is null or from_status in ('active','left','fluctuating','in_school','travelled_relocated','passway')),
  add constraint church_member_history_to_status_check
    check (to_status is null or to_status in ('active','left','fluctuating','in_school','travelled_relocated','passway'));

-- Geographic coordinate validation. NULL coordinates are allowed when GPS is
-- unavailable or the user chooses to enter the address manually.
do $$
begin
  if not exists (select 1 from pg_constraint where conname='church_branches_location_latitude_check' and conrelid='public.church_branches'::regclass) then
    alter table public.church_branches add constraint church_branches_location_latitude_check check (latitude is null or latitude between -90 and 90);
  end if;
  if not exists (select 1 from pg_constraint where conname='church_branches_location_longitude_check' and conrelid='public.church_branches'::regclass) then
    alter table public.church_branches add constraint church_branches_location_longitude_check check (longitude is null or longitude between -180 and 180);
  end if;
  if not exists (select 1 from pg_constraint where conname='church_branches_location_coordinates_pair_check' and conrelid='public.church_branches'::regclass) then
    alter table public.church_branches add constraint church_branches_location_coordinates_pair_check check ((latitude is null) = (longitude is null));
  end if;

  if not exists (select 1 from pg_constraint where conname='church_members_location_latitude_check' and conrelid='public.church_members'::regclass) then
    alter table public.church_members add constraint church_members_location_latitude_check check (latitude is null or latitude between -90 and 90);
  end if;
  if not exists (select 1 from pg_constraint where conname='church_members_location_longitude_check' and conrelid='public.church_members'::regclass) then
    alter table public.church_members add constraint church_members_location_longitude_check check (longitude is null or longitude between -180 and 180);
  end if;
  if not exists (select 1 from pg_constraint where conname='church_members_location_coordinates_pair_check' and conrelid='public.church_members'::regclass) then
    alter table public.church_members add constraint church_members_location_coordinates_pair_check check ((latitude is null) = (longitude is null));
  end if;
end
$$;

create index if not exists church_branches_country_state_idx
  on public.church_branches(country, state_or_region);
create index if not exists church_branches_location_coordinates_idx
  on public.church_branches(latitude, longitude)
  where latitude is not null and longitude is not null;
create index if not exists church_members_country_state_idx
  on public.church_members(country, state_or_region);
create index if not exists church_members_location_coordinates_idx
  on public.church_members(latitude, longitude)
  where latitude is not null and longitude is not null;

comment on column public.church_branches.local_government is
  'Best matching country-specific administrative area: LGA, county, district, municipality or equivalent; nullable where not applicable.';
comment on column public.church_branches.location_label is
  'Human-readable selected worldwide location for the church branch.';
comment on column public.church_members.local_government is
  'Best matching country-specific administrative area: LGA, county, district, municipality or equivalent; nullable where not applicable.';
comment on column public.church_members.location_label is
  'Human-readable selected worldwide home location for the church member.';
comment on column public.church_members.location_provider is
  'Geocoding or GPS source used to resolve the member location.';
comment on column public.church_members.location_reference is
  'Optional OpenStreetMap or other provider reference for the selected member location.';

-- Replace the category-aware RPC with a backward-compatible parameter set plus
-- optional international address parts and GPS values. Old browser builds can
-- continue calling the same function with the original eight named arguments.
drop function if exists public.register_church_member(uuid,text,text,text,text,text,text);
drop function if exists public.register_church_member(uuid,text,text,text,text,text,text,text);

create function public.register_church_member(
  p_branch_id uuid,
  p_full_name text,
  p_phone text,
  p_home_address text,
  p_marital_status text,
  p_occupation text,
  p_membership_status text default 'active',
  p_membership_category text default 'crowd',
  p_country text default null,
  p_state_or_region text default null,
  p_local_government text default null,
  p_city text default null,
  p_town text default null,
  p_village_or_community text default null,
  p_street_address text default null,
  p_postal_code text default null,
  p_latitude numeric default null,
  p_longitude numeric default null,
  p_location_label text default null,
  p_location_provider text default null,
  p_location_reference text default null
) returns public.church_members
language plpgsql security definer set search_path=public
as $$
declare
  v_member public.church_members;
  v_role text;
  v_phone text;
  v_number text;
  v_sequence bigint;
  v_marital text;
begin
  if not exists(select 1 from public.church_branches b where b.id=p_branch_id and b.branch_status='active') then
    raise exception 'Choose an active church branch.';
  end if;
  if not public.is_active_pastor_for_branch(p_branch_id) then
    raise exception 'Only an active Pastor or Assistant Pastor assigned to this branch may register members.';
  end if;
  if nullif(trim(p_full_name),'') is null or nullif(trim(p_phone),'') is null
     or nullif(trim(p_home_address),'') is null or nullif(trim(p_occupation),'') is null
     or nullif(trim(p_country),'') is null then
    raise exception 'Full name, phone, home address, country and occupation are required.';
  end if;
  if p_membership_status is null or p_membership_status not in ('active','left','fluctuating','in_school','travelled_relocated','passway') then
    raise exception 'Invalid member record status.';
  end if;
  if p_membership_category is null or p_membership_category not in ('core','committed','congregation','community','crowd') then
    raise exception 'Choose a valid membership category: Core, Committed, Congregation, Community or Crowd.';
  end if;
  if (p_latitude is null) <> (p_longitude is null) then
    raise exception 'GPS latitude and longitude must both be supplied or both be blank.';
  end if;
  if p_latitude is not null and (p_latitude < -90 or p_latitude > 90 or p_longitude < -180 or p_longitude > 180) then
    raise exception 'GPS coordinates are outside the valid geographic range.';
  end if;

  v_marital := lower(regexp_replace(trim(p_marital_status),'[[:space:]-]+','_','g'));
  if v_marital is null or v_marital not in ('single','married','widowed','divorced','separated','other','prefer_not_to_say') then
    raise exception 'Invalid marital status.';
  end if;
  v_phone := regexp_replace(p_phone,'[^0-9]','','g');
  if length(v_phone)<5 then raise exception 'Enter a valid phone number.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_phone));
  if exists(
    select 1 from public.church_members cm
    where cm.phone_normalized=v_phone and lower(trim(cm.full_name))=lower(trim(p_full_name))
  ) then
    raise exception 'A matching member record already exists. Use the existing membership record; request a transfer if the member has moved branches or ask an administrator to reactivate a former member.';
  end if;

  select wr.role_name into v_role
  from public.workers w join public.worker_roles wr on wr.id=w.worker_role_id
  where w.id=auth.uid();
  v_sequence := nextval('public.church_member_number_seq');
  v_number := 'LDC-MBR-'||to_char(current_date,'YYYY')||'-'||lpad(v_sequence::text,greatest(6,length(v_sequence::text)),'0');

  insert into public.church_members(
    membership_number,branch_id,initial_branch_id,full_name,phone,phone_normalized,
    home_address,country,state_or_region,local_government,city,town,village_or_community,
    street_address,postal_code,latitude,longitude,location_label,location_provider,location_reference,
    marital_status,occupation,membership_status,initial_status,membership_category,
    registered_by,registered_by_role
  ) values (
    v_number,p_branch_id,p_branch_id,trim(p_full_name),trim(p_phone),v_phone,
    trim(p_home_address),nullif(trim(p_country),''),nullif(trim(p_state_or_region),''),
    nullif(trim(p_local_government),''),nullif(trim(p_city),''),nullif(trim(p_town),''),
    nullif(trim(p_village_or_community),''),nullif(trim(p_street_address),''),nullif(trim(p_postal_code),''),
    p_latitude,p_longitude,nullif(trim(p_location_label),''),nullif(trim(p_location_provider),''),
    nullif(trim(p_location_reference),''),v_marital,trim(p_occupation),p_membership_status,
    p_membership_status,p_membership_category,auth.uid(),coalesce(v_role,'Pastor')
  ) returning * into v_member;

  insert into public.church_member_history(
    member_id,membership_number,event_type,branch_id,to_branch_id,to_status,to_membership_category,event_details,actor_id
  ) values (
    v_member.id,v_member.membership_number,'registered',p_branch_id,p_branch_id,p_membership_status,p_membership_category,
    jsonb_build_object('full_name',v_member.full_name,'registered_by_role',v_role,
      'country',v_member.country,'state_or_region',v_member.state_or_region,'local_government',v_member.local_government,
      'city',v_member.city,'town',v_member.town,'village_or_community',v_member.village_or_community,
      'street_address',v_member.street_address,'postal_code',v_member.postal_code,
      'latitude',v_member.latitude,'longitude',v_member.longitude),auth.uid()
  );
  return v_member;
end;
$$;

revoke all on function public.register_church_member(
  uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,numeric,numeric,text,text,text
) from public, anon;
grant execute on function public.register_church_member(
  uuid,text,text,text,text,text,text,text,text,text,text,text,text,text,text,text,numeric,numeric,text,text,text
) to authenticated;

notify pgrst, 'reload schema';

commit;
