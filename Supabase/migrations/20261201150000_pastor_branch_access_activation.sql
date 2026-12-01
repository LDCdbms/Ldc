-- Enable existing active Pastor / Assistant Pastor / Assistance Pastor accounts
-- using only the branch already recorded on their worker profile. If an older
-- active assignment already identifies the pastoral role but the worker role FK
-- is missing, restore that FK from the assignment snapshot's role catalogue row.
-- This is owner-only and idempotent. It never guesses or invents a branch.
begin;

-- Keep UI and database authorization in agreement. Only the exact canonical
-- Pastor, Assistant Pastor and Assistance Pastor role labels are accepted;
-- hyphens, underscores and repeated spaces are normalized, but unrelated
-- titles such as Senior Pastor or Youth Pastor are not automatically elevated.
create or replace function public.is_active_pastor_or_assistant_pastor_for_branch(p_branch_id uuid)
returns boolean
language sql stable security definer set search_path=public
as $$
  select exists (
    select 1
    from public.workers w
    join public.worker_roles wr on wr.id=w.worker_role_id
    join public.church_branches b on b.id=p_branch_id and b.branch_status='active'
    where w.id=auth.uid()
      and w.approval_status='active'
      and regexp_replace(lower(btrim(wr.role_name)), '[[:space:]_-]+', ' ', 'g')
          in ('pastor','assistant pastor','assistance pastor')
      and (
        exists (
          select 1 from public.worker_assignments wa
          where wa.worker_id=w.id and wa.assignment_status='active' and wa.branch_id=p_branch_id
        )
        or (
          w.branch_id=p_branch_id
          and not exists (
            select 1 from public.worker_assignments wa
            where wa.worker_id=w.id and wa.assignment_status='active'
          )
        )
      )
  );
$$;
revoke all on function public.is_active_pastor_or_assistant_pastor_for_branch(uuid) from public,anon;
grant execute on function public.is_active_pastor_or_assistant_pastor_for_branch(uuid) to authenticated;

create or replace function public.ldc_activate_pastor_branch_assignments()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_already integer := 0;
  v_created integer := 0;
  v_needs_branch integer := 0;
  v_created_assignments jsonb := '[]'::jsonb;
  v_needs_branch_workers jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not public.is_admin_owner() then
    raise exception 'Only the active Admin Owner 1 can activate Pastor branch access.';
  end if;

  -- Repair only a missing worker_role_id where an existing active assignment
  -- already records an exact permitted pastoral role. Never overwrite a role FK.
  with current_assignment as (
    select distinct on (wa.worker_id) wa.worker_id, wa.worker_role_id, wa.role_name_snapshot
    from public.worker_assignments wa
    where wa.assignment_status='active'
    order by wa.worker_id, wa.start_date desc, wa.created_at desc
  ), role_recovery as (
    select w.id, coalesce(ca.worker_role_id, snapshot_role.id) as role_id
    from public.workers w
    join current_assignment ca on ca.worker_id=w.id
    left join lateral (
      select wr.id
      from public.worker_roles wr
      where regexp_replace(lower(btrim(wr.role_name)), '[[:space:]_-]+', ' ', 'g')=regexp_replace(lower(btrim(ca.role_name_snapshot)), '[[:space:]_-]+', ' ', 'g')
      order by wr.is_active desc, wr.role_name
      limit 1
    ) snapshot_role on true
    where w.worker_role_id is null
      and w.approval_status='active'
      and coalesce(w.archived_at is null,true)
      and regexp_replace(lower(btrim(ca.role_name_snapshot)), '[[:space:]_-]+', ' ', 'g') in ('pastor','assistant pastor','assistance pastor')
      and coalesce(ca.worker_role_id,snapshot_role.id) is not null
  )
  update public.workers w
     set worker_role_id=r.role_id, updated_at=now()
    from role_recovery r
   where w.id=r.id and w.worker_role_id is null;

  with current_assignment as (
    select distinct on (wa.worker_id) wa.worker_id, wa.id as assignment_id,
           wa.branch_id as assigned_branch_id, wa.worker_role_id as assignment_role_id,
           wa.role_name_snapshot, wa.department_name_snapshot
    from public.worker_assignments wa
    where wa.assignment_status='active'
    order by wa.worker_id, wa.start_date desc, wa.created_at desc
  ), eligible as (
    select w.id, w.branch_id, coalesce(w.worker_role_id,ca.assignment_role_id,snapshot_role.id) as effective_role_id,
           coalesce(profile_role.role_name,ca.role_name_snapshot) as role_name,
           coalesce(d.department_name,ca.department_name_snapshot,'Pastoral') as department_name,
           ca.assignment_id, ca.assigned_branch_id
    from public.workers w
    left join public.worker_roles profile_role on profile_role.id=w.worker_role_id
    left join current_assignment ca on ca.worker_id=w.id
    left join lateral (
      select wr.id
      from public.worker_roles wr
      where regexp_replace(lower(btrim(wr.role_name)), '[[:space:]_-]+', ' ', 'g')=regexp_replace(lower(btrim(ca.role_name_snapshot)), '[[:space:]_-]+', ' ', 'g')
      order by wr.is_active desc, wr.role_name
      limit 1
    ) snapshot_role on true
    left join public.departments d on d.id=w.department_id
    where w.approval_status='active'
      and coalesce(w.archived_at is null,true)
      and regexp_replace(lower(btrim(coalesce(profile_role.role_name,ca.role_name_snapshot,''))), '[[:space:]_-]+', ' ', 'g') in ('pastor','assistant pastor','assistance pastor')
  )
  select count(*)::integer into v_already
  from eligible e where e.assignment_id is not null;

  with current_assignment as (
    select distinct on (wa.worker_id) wa.worker_id, wa.id as assignment_id,
           wa.branch_id as assigned_branch_id, wa.worker_role_id as assignment_role_id,
           wa.role_name_snapshot, wa.department_name_snapshot
    from public.worker_assignments wa
    where wa.assignment_status='active'
    order by wa.worker_id, wa.start_date desc, wa.created_at desc
  ), eligible as (
    select w.id, w.branch_id, coalesce(w.worker_role_id,ca.assignment_role_id,snapshot_role.id) as effective_role_id,
           coalesce(profile_role.role_name,ca.role_name_snapshot) as role_name,
           coalesce(d.department_name,ca.department_name_snapshot,'Pastoral') as department_name,
           ca.assignment_id
    from public.workers w
    left join public.worker_roles profile_role on profile_role.id=w.worker_role_id
    left join current_assignment ca on ca.worker_id=w.id
    left join lateral (
      select wr.id
      from public.worker_roles wr
      where regexp_replace(lower(btrim(wr.role_name)), '[[:space:]_-]+', ' ', 'g')=regexp_replace(lower(btrim(ca.role_name_snapshot)), '[[:space:]_-]+', ' ', 'g')
      order by wr.is_active desc, wr.role_name
      limit 1
    ) snapshot_role on true
    left join public.departments d on d.id=w.department_id
    where w.approval_status='active'
      and coalesce(w.archived_at is null,true)
      and regexp_replace(lower(btrim(coalesce(profile_role.role_name,ca.role_name_snapshot,''))), '[[:space:]_-]+', ' ', 'g') in ('pastor','assistant pastor','assistance pastor')
  ), inserted as (
    insert into public.worker_assignments (
      worker_id, branch_id, worker_role_id, role_name_snapshot,
      department_name_snapshot, start_date, expected_services_per_month,
      assignment_notes, assignment_status, created_by
    )
    select e.id, e.branch_id, e.effective_role_id, e.role_name,
           e.department_name, current_date, 0,
           'Created by Admin Owner 1 to enable Pastor portal access from the existing active Church branch on the worker profile. Set the expected service schedule separately.',
           'active', auth.uid()
    from eligible e
    join public.church_branches b on b.id=e.branch_id and b.branch_status='active'
    where e.branch_id is not null and e.effective_role_id is not null and e.assignment_id is null
      and not exists (
        select 1 from public.worker_assignments wa
        where wa.worker_id=e.id and wa.assignment_status='active'
      )
    on conflict (worker_id) where assignment_status='active' do nothing
    returning id, worker_id, branch_id, role_name_snapshot,
              department_name_snapshot, start_date, assignment_status
  )
  select count(*)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'id',id,'worker_id',worker_id,'branch_id',branch_id,
           'role_name_snapshot',role_name_snapshot,
           'department_name_snapshot',department_name_snapshot,
           'start_date',start_date,'assignment_status',assignment_status
         ) order by role_name_snapshot, worker_id), '[]'::jsonb)
    into v_created, v_created_assignments
  from inserted;

  with current_assignment as (
    select distinct on (wa.worker_id) wa.worker_id, wa.branch_id
    from public.worker_assignments wa
    where wa.assignment_status='active'
    order by wa.worker_id, wa.start_date desc, wa.created_at desc
  ), eligible as (
    select w.id, w.worker_code, w.full_name,
           coalesce(profile_role.role_name,ca.role_name_snapshot) as role_name,
           w.branch_id, ca.branch_id as assigned_branch_id
    from public.workers w
    left join public.worker_roles profile_role on profile_role.id=w.worker_role_id
    left join current_assignment ca on ca.worker_id=w.id
    where w.approval_status='active'
      and coalesce(w.archived_at is null,true)
      and regexp_replace(lower(btrim(coalesce(profile_role.role_name,ca.role_name_snapshot,''))), '[[:space:]_-]+', ' ', 'g') in ('pastor','assistant pastor','assistance pastor')
  ), checked as (
    select e.*, coalesce(e.assigned_branch_id,e.branch_id) as effective_branch_id,
           b.branch_status
    from eligible e
    left join public.church_branches b on b.id=coalesce(e.assigned_branch_id,e.branch_id)
  )
  select count(*)::integer,
         coalesce(jsonb_agg(jsonb_build_object(
           'worker_code',worker_code,'full_name',full_name,'role_name',role_name,
           'reason',case when effective_branch_id is null then 'No Church branch is set on the worker profile.'
                         else 'The recorded branch is missing or inactive; Admin Owner 1 must review it.' end
         ) order by full_name, worker_code), '[]'::jsonb)
    into v_needs_branch, v_needs_branch_workers
  from checked
  where effective_branch_id is null or coalesce(branch_status,'inactive') <> 'active';

  return jsonb_build_object(
    'created',v_created,
    'already_assigned',v_already,
    'needs_branch',v_needs_branch,
    'created_assignments',v_created_assignments,
    'needs_branch_workers',v_needs_branch_workers
  );
end;
$$;

revoke all on function public.ldc_activate_pastor_branch_assignments() from public, anon;
grant execute on function public.ldc_activate_pastor_branch_assignments() to authenticated;

commit;
