-- LDC membership classification system (additive, preserves existing member status/history)
-- Categories are intentionally separate from membership_status (active/left/fluctuating/etc.).
-- Existing records are assigned Crowd provisionally and receive an auditable migration history row.

begin;

alter table public.church_members
  add column if not exists membership_category text;

update public.church_members
set membership_category='crowd'
where membership_category is null or btrim(membership_category)='';

alter table public.church_members
  alter column membership_category set default 'crowd',
  alter column membership_category set not null;

alter table public.church_members
  drop constraint if exists church_members_membership_category_check;
alter table public.church_members
  add constraint church_members_membership_category_check
  check (membership_category in ('core','committed','congregation','community','crowd'));

create index if not exists church_members_branch_category_idx
  on public.church_members(branch_id,membership_category,registered_at desc);

alter table public.church_member_history
  add column if not exists from_membership_category text,
  add column if not exists to_membership_category text;

alter table public.church_member_history
  drop constraint if exists church_member_history_event_type_check;
alter table public.church_member_history
  add constraint church_member_history_event_type_check
  check (event_type in (
    'registered','updated','status_changed','transfer_requested','transferred','transfer_rejected',
    'classification_changed','classification_seeded'
  ));

alter table public.church_member_history
  drop constraint if exists church_member_history_from_membership_category_check;
alter table public.church_member_history
  add constraint church_member_history_from_membership_category_check
  check (from_membership_category is null or from_membership_category in ('core','committed','congregation','community','crowd'));

alter table public.church_member_history
  drop constraint if exists church_member_history_to_membership_category_check;
alter table public.church_member_history
  add constraint church_member_history_to_membership_category_check
  check (to_membership_category is null or to_membership_category in ('core','committed','congregation','community','crowd'));

-- Preserve an audit trail for the provisional classification assigned to pre-existing records.
insert into public.church_member_history(
  member_id,membership_number,event_type,branch_id,to_membership_category,event_details,actor_id,event_at
)
select m.id,m.membership_number,'classification_seeded',m.branch_id,'crowd',
       jsonb_build_object(
         'migration_default',true,
         'note','Existing record provisionally assigned Crowd during membership-category rollout; LDC G.O should review and adjust where appropriate.'
       ),m.updated_by,now()
from public.church_members m
where m.membership_category='crowd'
  and not exists (
    select 1 from public.church_member_history h
    where h.member_id=m.id and h.event_type='classification_seeded'
  );

-- Replace the previous registration RPC with a category-aware version.
drop function if exists public.register_church_member(uuid,text,text,text,text,text,text);
create or replace function public.register_church_member(
  p_branch_id uuid,
  p_full_name text,
  p_phone text,
  p_home_address text,
  p_marital_status text,
  p_occupation text,
  p_membership_status text default 'active',
  p_membership_category text default 'crowd'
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
     or nullif(trim(p_home_address),'') is null or nullif(trim(p_occupation),'') is null then
    raise exception 'Full name, phone, home address and occupation are required.';
  end if;
  if p_membership_status is null or p_membership_status not in ('active','left','fluctuating','in_school','travelled_relocated','passway') then
    raise exception 'Invalid member record status.';
  end if;
  if p_membership_category is null or p_membership_category not in ('core','committed','congregation','community','crowd') then
    raise exception 'Choose a valid membership category: Core, Committed, Congregation, Community or Crowd.';
  end if;
  v_marital := lower(regexp_replace(trim(p_marital_status),'[[:space:]-]+','_','g'));
  if v_marital is null or v_marital not in ('single','married','widowed','divorced','separated','other','prefer_not_to_say') then raise exception 'Invalid marital status.'; end if;
  v_phone := regexp_replace(p_phone,'[^0-9]','','g');
  if length(v_phone)<5 then raise exception 'Enter a valid phone number.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_phone));
  if exists(
    select 1 from public.church_members cm
    where cm.phone_normalized=v_phone
      and lower(trim(cm.full_name))=lower(trim(p_full_name))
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
    home_address,marital_status,occupation,membership_status,initial_status,membership_category,
    registered_by,registered_by_role
  ) values (
    v_number,p_branch_id,p_branch_id,trim(p_full_name),trim(p_phone),v_phone,
    trim(p_home_address),v_marital,trim(p_occupation),p_membership_status,p_membership_status,p_membership_category,
    auth.uid(),coalesce(v_role,'Pastor')
  ) returning * into v_member;
  insert into public.church_member_history(
    member_id,membership_number,event_type,branch_id,to_branch_id,to_status,to_membership_category,event_details,actor_id
  ) values (
    v_member.id,v_member.membership_number,'registered',p_branch_id,p_branch_id,p_membership_status,p_membership_category,
    jsonb_build_object('full_name',v_member.full_name,'registered_by_role',v_role),auth.uid()
  );
  return v_member;
end;
$$;

create or replace function public.set_church_member_classification(
  p_member_id uuid,
  p_membership_category text,
  p_reason text default null
) returns public.church_members
language plpgsql security definer set search_path=public
as $$
declare
  v_member public.church_members;
  v_old_category text;
begin
  if auth.uid() is null then raise exception 'Sign in before changing a membership category.'; end if;
  if p_membership_category is null or p_membership_category not in ('core','committed','congregation','community','crowd') then
    raise exception 'Choose a valid membership category.';
  end if;
  select * into v_member from public.church_members where id=p_member_id for update;
  if not found then raise exception 'Church member not found.'; end if;
  if not public.can_manage_church_members_branch(v_member.branch_id) then
    raise exception 'Not authorized to change this member category in the selected branch.';
  end if;
  v_old_category:=v_member.membership_category;
  if v_old_category is distinct from p_membership_category then
    update public.church_members
      set membership_category=p_membership_category,updated_by=auth.uid(),updated_at=now()
      where id=p_member_id returning * into v_member;
    insert into public.church_member_history(
      member_id,membership_number,event_type,branch_id,
      from_membership_category,to_membership_category,event_details,actor_id
    ) values (
      v_member.id,v_member.membership_number,'classification_changed',v_member.branch_id,
      v_old_category,p_membership_category,
      jsonb_build_object('reason',nullif(trim(coalesce(p_reason,'')),'')),auth.uid()
    );
  end if;
  return v_member;
end;
$$;

revoke all on function public.register_church_member(uuid,text,text,text,text,text,text,text) from public,anon;
grant execute on function public.register_church_member(uuid,text,text,text,text,text,text,text) to authenticated;
revoke all on function public.set_church_member_classification(uuid,text,text) from public,anon;
grant execute on function public.set_church_member_classification(uuid,text,text) to authenticated;

-- Enable cross-device live refresh where the Supabase Realtime publication is available.
do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='church_members') then
      alter publication supabase_realtime add table public.church_members;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='church_member_history') then
      alter publication supabase_realtime add table public.church_member_history;
    end if;
  end if;
end;
$$;

commit;
