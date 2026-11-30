-- THE LATTER DAY CHURCH OF CHRIST
-- Private direct messages from active Pastors / Assistant Pastors to Admin Owner 1.
-- Apply after 20261130100000_pastor_direct_owner_submissions.sql.
-- Additive migration: does not delete existing worker, member or attendance rows.

begin;

create table if not exists public.church_admin_owner_messages (
  id uuid primary key default gen_random_uuid(),
  recipient_user_id uuid not null references auth.users(id) on delete cascade,
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  sender_name text not null,
  sender_role text not null,
  branch_name text not null,
  branch_id uuid not null references public.church_branches(id) on delete restrict,
  subject text not null check (char_length(trim(subject)) between 2 and 160),
  message_body text not null check (char_length(trim(message_body)) between 5 and 5000),
  category text not null default 'General enquiry',
  priority text not null default 'normal' check (priority in ('normal','high','urgent')),
  status text not null default 'unread' check (status in ('unread','read','replied')),
  created_at timestamptz not null default now(),
  owner_read_at timestamptz,
  owner_reply text,
  owner_replied_by uuid references auth.users(id) on delete set null,
  owner_replied_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists church_admin_owner_messages_recipient_idx
  on public.church_admin_owner_messages(recipient_user_id,status,created_at desc);
create index if not exists church_admin_owner_messages_sender_idx
  on public.church_admin_owner_messages(sender_user_id,created_at desc);
create index if not exists church_admin_owner_messages_branch_idx
  on public.church_admin_owner_messages(branch_id,created_at desc);

alter table public.church_admin_owner_messages enable row level security;
drop policy if exists church_admin_owner_messages_sender_select on public.church_admin_owner_messages;
create policy church_admin_owner_messages_sender_select
  on public.church_admin_owner_messages for select to authenticated
  using (sender_user_id=auth.uid());
drop policy if exists church_admin_owner_messages_owner_select on public.church_admin_owner_messages;
create policy church_admin_owner_messages_owner_select
  on public.church_admin_owner_messages for select to authenticated
  using (recipient_user_id=auth.uid() and public.is_admin_owner());
drop policy if exists church_admin_owner_messages_owner_update on public.church_admin_owner_messages;
revoke all on public.church_admin_owner_messages from anon;
revoke insert,update,delete on public.church_admin_owner_messages from authenticated;
grant select on public.church_admin_owner_messages to authenticated;
-- Owner read/reply state is changed only through the SECURITY DEFINER RPCs below.

-- The existing direct-submission notification check only allowed member/attendance.
-- Extend it to include a private message event.
alter table public.church_admin_owner_notifications
  drop constraint if exists church_admin_owner_notifications_notification_type_check;
alter table public.church_admin_owner_notifications
  add constraint church_admin_owner_notifications_notification_type_check
  check (notification_type in ('member_registration','attendance_submission','direct_message')) not valid;
alter table public.church_admin_owner_notifications
  validate constraint church_admin_owner_notifications_notification_type_check;

-- Keep the permitted role names explicit for all pastor-only RPCs. This supports
-- Pastor, Assistant Pastor and the alternate label Assistance Pastor without
-- accidentally granting pastor powers to unrelated roles containing 'pastor'.
create or replace function public.is_active_pastor_or_assistant_pastor_for_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select exists (
    select 1
    from public.workers w
    join public.worker_roles wr on wr.id=w.worker_role_id
    join public.worker_assignments wa on wa.worker_id=w.id
      and wa.assignment_status='active'
    join public.church_branches b on b.id=wa.branch_id
      and b.branch_status='active'
    where w.id=auth.uid()
      and w.approval_status='active'
      and wa.branch_id=p_branch_id
      and lower(trim(wr.role_name)) in ('pastor','assistant pastor','assistance pastor')
  );
$$;
revoke all on function public.is_active_pastor_or_assistant_pastor_for_branch(uuid) from public,anon;
grant execute on function public.is_active_pastor_or_assistant_pastor_for_branch(uuid) to authenticated;

create or replace function public.is_active_pastor_for_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select public.is_active_pastor_or_assistant_pastor_for_branch(p_branch_id);
$$;
revoke all on function public.is_active_pastor_for_branch(uuid) from public,anon;
grant execute on function public.is_active_pastor_for_branch(uuid) to authenticated;

-- Active Pastors and Assistant Pastors can send to the single configured Admin Owner 1.
-- Branch assignment and active status are checked server-side by the helper established
-- in the previous direct-submission migration, not trusted from browser-supplied identity.
create or replace function public.send_message_to_admin_owner(
  p_branch_id uuid,
  p_subject text,
  p_message_body text,
  p_category text default 'General enquiry',
  p_priority text default 'normal'
) returns public.church_admin_owner_messages
language plpgsql security definer set search_path=public
as $$
declare
  v_owner_id uuid;
  v_message public.church_admin_owner_messages;
  v_sender_name text;
  v_sender_role text;
  v_branch_name text;
begin
  if auth.uid() is null then raise exception 'Sign in is required.'; end if;
  if not public.is_active_pastor_for_branch(p_branch_id) then
    raise exception 'Only an active Pastor or Assistant Pastor assigned to this branch can message Admin Owner 1.';
  end if;
  if nullif(trim(p_subject),'') is null or char_length(trim(p_subject))>160 then
    raise exception 'Enter a subject between 2 and 160 characters.';
  end if;
  if nullif(trim(p_message_body),'') is null or char_length(trim(p_message_body))>5000 then
    raise exception 'Enter a message between 5 and 5,000 characters.';
  end if;
  if coalesce(p_priority,'normal') not in ('normal','high','urgent') then
    raise exception 'Invalid message priority.';
  end if;

  select am.user_id into v_owner_id
  from public.admin_members am
  where am.is_owner=true and am.is_active=true
  order by am.appointed_at asc
  limit 1;
  if v_owner_id is null then raise exception 'Admin Owner 1 is not configured.'; end if;

  select coalesce(w.full_name,w.username,'Pastor'),coalesce(wr.role_name,'Pastor')
    into v_sender_name,v_sender_role
  from public.workers w left join public.worker_roles wr on wr.id=w.worker_role_id
  where w.id=auth.uid();
  select coalesce(b.branch_name,'Church branch') into v_branch_name
  from public.church_branches b where b.id=p_branch_id;

  insert into public.church_admin_owner_messages(
    recipient_user_id,sender_user_id,sender_name,sender_role,branch_name,branch_id,subject,message_body,category,priority
  ) values (
    v_owner_id,auth.uid(),coalesce(v_sender_name,'Pastor'),coalesce(v_sender_role,'Pastor'),coalesce(v_branch_name,'Church branch'),p_branch_id,trim(p_subject),trim(p_message_body),
    coalesce(nullif(trim(p_category),''),'General enquiry'),coalesce(p_priority,'normal')
  ) returning * into v_message;

  insert into public.church_admin_owner_notifications(
    recipient_user_id,notification_type,title,message,related_record_id,branch_id,created_by
  ) values (
    v_owner_id,'direct_message','New direct message from '||coalesce(v_sender_name,'Pastor'),
    left(trim(p_subject)||' · '||coalesce(v_branch_name,'Church branch')||' · Priority: '||coalesce(p_priority,'normal'),1000),
    v_message.id,p_branch_id,auth.uid()
  );

  return v_message;
end;
$$;
revoke all on function public.send_message_to_admin_owner(uuid,text,text,text,text) from public,anon;
grant execute on function public.send_message_to_admin_owner(uuid,text,text,text,text) to authenticated;

-- Owner reply function avoids allowing senders to alter the original message.
create or replace function public.reply_to_pastor_owner_message(
  p_message_id uuid,
  p_reply text
) returns public.church_admin_owner_messages
language plpgsql security definer set search_path=public
as $$
declare v_message public.church_admin_owner_messages;
begin
  if not public.is_admin_owner() then raise exception 'Only Admin Owner 1 can reply to pastor direct messages.'; end if;
  if nullif(trim(p_reply),'') is null or char_length(trim(p_reply))>5000 then
    raise exception 'Enter a reply between 1 and 5,000 characters.';
  end if;
  update public.church_admin_owner_messages
    set owner_reply=trim(p_reply),owner_replied_by=auth.uid(),owner_replied_at=now(),
        status='replied',owner_read_at=coalesce(owner_read_at,now()),updated_at=now()
    where id=p_message_id and recipient_user_id=auth.uid()
    returning * into v_message;
  if not found then raise exception 'Message not found or not assigned to this owner account.'; end if;
  return v_message;
end;
$$;
revoke all on function public.reply_to_pastor_owner_message(uuid,text) from public,anon;
grant execute on function public.reply_to_pastor_owner_message(uuid,text) to authenticated;

create or replace function public.mark_pastor_owner_message_read(p_message_id uuid)
returns boolean
language plpgsql security definer set search_path=public
as $$
begin
  if not public.is_admin_owner() then raise exception 'Only Admin Owner 1 can mark owner inbox messages as read.'; end if;
  update public.church_admin_owner_messages
    set status=case when owner_reply is not null then 'replied' else 'read' end,
        owner_read_at=coalesce(owner_read_at,now()),updated_at=now()
    where id=p_message_id and recipient_user_id=auth.uid();
  return found;
end;
$$;
revoke all on function public.mark_pastor_owner_message_read(uuid) from public,anon;
grant execute on function public.mark_pastor_owner_message_read(uuid) to authenticated;

commit;
