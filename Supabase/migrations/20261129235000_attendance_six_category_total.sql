-- The Latter Day Church of Christ
-- Attendance counting update: independently add Men, Women, Boys, Girls, Children and Newcomers.
-- Run after 20261129230000_church_service_member_attendance.sql.
-- This migration retains all submitted attendance category values. The generated total is
-- dropped and recreated so PostgreSQL recalculates every existing row using the new formula.

begin;

-- Remove the two old subset validations. Under the new rule each category is independent.
do $$
declare
  c record;
  v_definition text;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as definition
    from pg_constraint
    where conrelid = 'public.church_service_attendance_reports'::regclass
      and contype = 'c'
  loop
    v_definition := c.definition;
    if v_definition ~* 'boys_count.*girls_count.*children_count'
       or v_definition ~* 'newcomers_count.*men_count.*women_count.*children_count' then
      execute format(
        'alter table public.church_service_attendance_reports drop constraint %I',
        c.conname
      );
    end if;
  end loop;
end;
$$;

-- Recreate the generated column with the six-category formula.
-- Dropping this generated value does not remove the source category counts.
alter table public.church_service_attendance_reports
  drop column if exists total_attendance;

alter table public.church_service_attendance_reports
  add column total_attendance bigint
  generated always as (
    men_count::bigint + women_count::bigint + boys_count::bigint + girls_count::bigint + children_count::bigint + newcomers_count::bigint
  ) stored;

-- Keep the Branch Attendance Manager's job description aligned with the new counting rule.
insert into public.admin_roles(role_name, job_description, duties, standards, permissions)
values (
  'LDC BRANCH ATTENDANCE MANAGER',
  'Receives and reviews church service attendance submitted by pastors across all active branches. Verifies six independently counted categories, prepares the monthly consolidated attendance report and submits it to Admin Owner 1.',
  '[
    "Monitor new attendance returns submitted by pastors and confirm the branch, service date and service type.",
    "Review all six independent attendance figures: Men, Women, Boys, Girls, Children and Newcomers.",
    "Confirm that Total Attendance equals Men + Women + Boys + Girls + Children + Newcomers.",
    "Return incomplete or inconsistent reports to the submitting pastor with a clear correction note.",
    "Follow up on branches that have not submitted service attendance for the month.",
    "Prepare a branch-by-branch monthly attendance summary covering all active branches and service types.",
    "Submit the consolidated monthly report to Admin Owner 1 and retain submission history.",
    "Export and print monthly summaries; protect member attendance information.",
    "Never alter a pastor’s original figures without a documented correction and never make salary or employment decisions."
  ]'::jsonb,
  'Accuracy, completeness, impartial review, timely reporting, confidentiality, traceable corrections and clear communication.',
  '["view_church_attendance_submissions","review_church_attendance_submissions","submit_monthly_church_attendance","view_branches"]'::jsonb
)
on conflict (role_name) do update set
  job_description = excluded.job_description,
  duties = excluded.duties,
  standards = excluded.standards,
  permissions = excluded.permissions,
  updated_at = now();

commit;
