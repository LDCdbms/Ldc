-- THE LATTER DAY CHURCH OF CHRIST — SUPABASE SCHEMA RECOVERY PATCH
-- PATCH LOCATION: Supabase/migrations/20261129080000_schema_recovery.sql
-- This is the replacement forward migration for the existing project layout.
-- Apply only after taking a Supabase database backup.
-- It is designed to be re-runnable and does not drop tables or delete worker records.
-- Run the complete file as one script in Supabase SQL Editor, or apply as a new
-- forward-only migration with Supabase CLI after checking migration history.
-- This script cannot be treated as proof that a specific prior error is fixed until
-- it has executed successfully against the target Supabase project.

begin;

do $$
begin
  if to_regclass('auth.users') is null then
    raise exception 'Supabase Auth table auth.users was not found. Run this only inside your Supabase project.';
  end if;
end;
$$;

-- The Latter Day Church of Christ — Workers Database
-- Supabase PostgreSQL schema. Review in a staging project before production use.
-- Create the Admin Owner 1 user in Supabase Auth first, then follow the owner bootstrap step at the end.
-- gen_random_uuid() is built into supported PostgreSQL versions; no extension installation is required.
create sequence if not exists public.worker_code_seq start 1;

create table if not exists public.worker_roles (
  id uuid primary key default gen_random_uuid(),
  role_name text not null unique,
  purpose text not null,
  duties jsonb not null default '[]'::jsonb,
  standards text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  department_name text not null unique,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.workers (
  id uuid primary key references auth.users(id) on delete cascade,
  worker_code text not null unique default ('LDC-' || lpad(nextval('public.worker_code_seq')::text, 6, '0')),
  username text not null unique,
  full_name text,
  date_of_birth date,
  marital_status text,
  address text,
  emergency_contact text,
  email text not null unique,
  phone text not null unique,
  worker_role_id uuid references public.worker_roles(id),
  department_id uuid references public.departments(id),
  approval_status text not null default 'pending' check (approval_status in ('pending','active','suspended','inactive','transferred','retired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.admin_roles (
  id uuid primary key default gen_random_uuid(),
  role_name text not null unique,
  job_description text not null,
  duties jsonb not null default '[]'::jsonb,
  standards text not null default 'Follow church policies, confidentiality, and delegated authority.',
  permissions jsonb not null default '[]'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.admin_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  admin_role_id uuid references public.admin_roles(id),
  is_owner boolean not null default false,
  appointed_by uuid references auth.users(id),
  appointed_at timestamptz not null default now(),
  is_active boolean not null default true
);
create table if not exists public.worker_role_acknowledgements (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  worker_role_id uuid not null references public.worker_roles(id),
  acknowledged_at timestamptz not null default now(),
  role_description_snapshot jsonb not null,
  unique(worker_id, worker_role_id, acknowledged_at)
);
create table if not exists public.worker_salary_private (
  worker_id uuid primary key references public.workers(id) on delete cascade,
  salary_amount numeric(12,2) not null check (salary_amount >= 0),
  currency char(3) not null default 'NGN',
  pay_frequency text not null default 'monthly' check (pay_frequency in ('weekly','biweekly','monthly','quarterly','annually','other')),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);
create table if not exists public.worker_salary_history (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  previous_salary numeric(12,2),
  new_salary numeric(12,2) not null check (new_salary >= 0),
  currency char(3) not null default 'NGN',
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);

create or replace function public.record_worker_salary_history()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.worker_salary_history(worker_id, previous_salary, new_salary, currency, changed_by)
    values (new.worker_id, null, new.salary_amount, new.currency, auth.uid());
  elsif new.salary_amount is distinct from old.salary_amount or new.currency is distinct from old.currency then
    insert into public.worker_salary_history(worker_id, previous_salary, new_salary, currency, changed_by)
    values (new.worker_id, old.salary_amount, new.salary_amount, new.currency, auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists worker_salary_history_capture on public.worker_salary_private;
create trigger worker_salary_history_capture
after insert or update on public.worker_salary_private
for each row execute function public.record_worker_salary_history();

create table if not exists public.worker_attendance (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  event_name text not null,
  attendance_date date not null,
  attendance_status text not null check (attendance_status in ('present','absent','excused')),
  recorded_by uuid references auth.users(id),
  recorded_at timestamptz not null default now()
);
create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id),
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create or replace function public.is_admin_owner()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admin_members am where am.user_id = auth.uid() and am.is_owner = true and am.is_active = true); $$;
create or replace function public.has_admin_permission(permission_key text)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.admin_members am
    left join public.admin_roles ar on ar.id = am.admin_role_id
    where am.user_id = auth.uid() and am.is_active = true
      and (am.is_owner = true or coalesce(ar.permissions, '[]'::jsonb) ? permission_key)
  );
$$;
alter table public.worker_roles enable row level security;
alter table public.departments enable row level security;
alter table public.workers enable row level security;
alter table public.admin_roles enable row level security;
alter table public.admin_members enable row level security;
alter table public.worker_role_acknowledgements enable row level security;
alter table public.worker_salary_private enable row level security;
alter table public.worker_attendance enable row level security;
alter table public.worker_salary_history enable row level security;
alter table public.admin_audit_log enable row level security;
drop policy if exists "role catalogue readable" on public.worker_roles;
create policy "role catalogue readable" on public.worker_roles for select using (true);
drop policy if exists "authorized role managers add roles" on public.worker_roles;
create policy "authorized role managers add roles" on public.worker_roles for insert to authenticated with check (public.has_admin_permission('manage_roles'));
drop policy if exists "authorized role managers update roles" on public.worker_roles;
create policy "authorized role managers update roles" on public.worker_roles for update to authenticated using (public.has_admin_permission('manage_roles')) with check (public.has_admin_permission('manage_roles'));
drop policy if exists "authorized role managers delete roles" on public.worker_roles;
create policy "authorized role managers delete roles" on public.worker_roles for delete to authenticated using (public.has_admin_permission('manage_roles'));
drop policy if exists "department catalogue readable" on public.departments;
create policy "department catalogue readable" on public.departments for select using (true);
drop policy if exists "authorized department managers insert" on public.departments;
create policy "authorized department managers insert" on public.departments for insert to authenticated with check (public.has_admin_permission('manage_departments'));
drop policy if exists "authorized department managers update" on public.departments;
create policy "authorized department managers update" on public.departments for update to authenticated using (public.has_admin_permission('manage_departments')) with check (public.has_admin_permission('manage_departments'));
drop policy if exists "authorized department managers delete" on public.departments;
create policy "authorized department managers delete" on public.departments for delete to authenticated using (public.has_admin_permission('manage_departments'));
drop policy if exists "worker views own profile or permitted admins view workers" on public.workers;
create policy "worker views own profile or permitted admins view workers" on public.workers for select to authenticated using (id = auth.uid() or public.has_admin_permission('view_workers'));
drop policy if exists "worker creates own pending profile" on public.workers;
create policy "worker creates own pending profile" on public.workers for insert to authenticated with check (id = auth.uid() and approval_status = 'pending' and not exists (select 1 from public.admin_members where user_id = auth.uid()));
drop policy if exists "authorized worker managers update profiles" on public.workers;
create policy "authorized worker managers update profiles" on public.workers for update to authenticated using (public.has_admin_permission('manage_workers') or public.has_admin_permission('approve_workers')) with check (public.has_admin_permission('manage_workers') or public.has_admin_permission('approve_workers'));
drop policy if exists "admins read their role templates" on public.admin_roles;
create policy "admins read their role templates" on public.admin_roles for select to authenticated using (public.is_admin_owner() or exists (select 1 from public.admin_members am where am.user_id=auth.uid() and am.admin_role_id=admin_roles.id and am.is_active=true));
drop policy if exists "owner manages admin role templates" on public.admin_roles;
create policy "owner manages admin role templates" on public.admin_roles for all to authenticated using (public.is_admin_owner()) with check (public.is_admin_owner());
drop policy if exists "admin reads own membership or owner reads all" on public.admin_members;
create policy "admin reads own membership or owner reads all" on public.admin_members for select to authenticated using (user_id=auth.uid() or public.is_admin_owner());
drop policy if exists "owner appoints admins" on public.admin_members;
create policy "owner appoints admins" on public.admin_members for insert to authenticated with check (public.is_admin_owner() and is_owner=false and appointed_by=auth.uid());
drop policy if exists "owner updates administrators" on public.admin_members;
create policy "owner updates administrators" on public.admin_members for update to authenticated using (public.is_admin_owner() and is_owner=false) with check (public.is_admin_owner() and is_owner=false);
drop policy if exists "owner removes administrators" on public.admin_members;
create policy "owner removes administrators" on public.admin_members for delete to authenticated using (public.is_admin_owner() and is_owner=false);
create unique index if not exists one_primary_admin_owner on public.admin_members ((is_owner)) where is_owner=true;
drop policy if exists "worker reads own role acknowledgements or managers read" on public.worker_role_acknowledgements;
create policy "worker reads own role acknowledgements or managers read" on public.worker_role_acknowledgements for select to authenticated using (worker_id=auth.uid() or public.has_admin_permission('manage_workers'));
drop policy if exists "worker acknowledges own assigned role" on public.worker_role_acknowledgements;
create policy "worker acknowledges own assigned role" on public.worker_role_acknowledgements for insert to authenticated with check (worker_id=auth.uid() and exists(select 1 from public.workers w where w.id=auth.uid() and w.worker_role_id=worker_role_acknowledgements.worker_role_id));
drop policy if exists "authorized finance staff view salaries" on public.worker_salary_private;
create policy "authorized finance staff view salaries" on public.worker_salary_private for select to authenticated using (public.has_admin_permission('view_salary'));
drop policy if exists "authorized finance staff set salaries" on public.worker_salary_private;
create policy "authorized finance staff set salaries" on public.worker_salary_private for insert to authenticated with check (public.has_admin_permission('manage_salary') and updated_by=auth.uid());
drop policy if exists "authorized finance staff update salaries" on public.worker_salary_private;
create policy "authorized finance staff update salaries" on public.worker_salary_private for update to authenticated using (public.has_admin_permission('manage_salary')) with check (public.has_admin_permission('manage_salary') and updated_by=auth.uid());
drop policy if exists "authorized finance staff read salary history" on public.worker_salary_history;
create policy "authorized finance staff read salary history" on public.worker_salary_history for select to authenticated using (public.has_admin_permission('view_salary'));
drop policy if exists "authorized finance staff append salary history" on public.worker_salary_history;
create policy "authorized finance staff append salary history" on public.worker_salary_history for insert to authenticated with check (public.has_admin_permission('manage_salary') and changed_by=auth.uid());
drop policy if exists "workers and attendance admins read attendance" on public.worker_attendance;
create policy "workers and attendance admins read attendance" on public.worker_attendance for select to authenticated using (worker_id=auth.uid() or public.has_admin_permission('manage_attendance'));
drop policy if exists "authorized attendance admins record attendance" on public.worker_attendance;
create policy "authorized attendance admins record attendance" on public.worker_attendance for all to authenticated using (public.has_admin_permission('manage_attendance')) with check (public.has_admin_permission('manage_attendance') and recorded_by=auth.uid());
drop policy if exists "owner or audit role reads audit log" on public.admin_audit_log;
create policy "owner or audit role reads audit log" on public.admin_audit_log for select to authenticated using (public.is_admin_owner() or public.has_admin_permission('view_audit'));
-- Seed the first 100 worker roles and their duties.
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Pastor','Provides spiritual leadership, biblical teaching, pastoral care, and oversight of the congregation.','["Prepare and deliver biblically grounded sermons and teachings.", "Provide pastoral counselling, prayer, visitation, and spiritual guidance.", "Coordinate ministry leaders and report significant pastoral needs to church leadership."]'::jsonb,'Demonstrates sound biblical understanding, pastoral maturity, integrity, teaching ability, and accountability to church leadership.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Assistant Pastor','Supports the pastor in preaching, pastoral care, service coordination, and day-to-day ministry leadership.','["Preach and lead services when assigned by the pastor.", "Follow up members, new converts, and people requiring pastoral care.", "Coordinate assigned ministry teams and communicate progress to the pastor."]'::jsonb,'Demonstrates sound biblical understanding, pastoral maturity, integrity, teaching ability, and accountability to church leadership.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Senior Pastor','Leads the church’s spiritual direction, ministry priorities, and pastoral leadership team.','["Set and communicate ministry direction in alignment with church doctrine.", "Mentor pastors and ministry heads and review ministry health.", "Oversee teaching plans, pastoral care standards, and leadership accountability."]'::jsonb,'Demonstrates sound biblical understanding, pastoral maturity, integrity, teaching ability, and accountability to church leadership.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Associate Pastor','Leads assigned congregational ministries while sharing preaching and pastoral responsibilities.','["Plan and supervise assigned worship, discipleship, or fellowship activities.", "Teach scripture and provide pastoral support to assigned members.", "Submit ministry plans, attendance information, and concerns to the senior pastor."]'::jsonb,'Demonstrates sound biblical understanding, pastoral maturity, integrity, teaching ability, and accountability to church leadership.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Evangelist','Shares the Christian message through outreach, personal evangelism, and community preaching.','["Plan outreach visits and evangelistic meetings with church approval.", "Explain the gospel respectfully and invite interested people to follow-up classes.", "Record outreach contacts and coordinate follow-up with the discipleship team."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Assistant Evangelist','Supports evangelism activities, outreach logistics, and follow-up of interested people.','["Prepare outreach materials and help organize visitation schedules.", "Assist evangelists during public and personal outreach.", "Contact assigned visitors and direct them to the appropriate church group."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Deacon','Serves the congregation through practical care, service support, and delegated church responsibilities.','["Assist with orderly worship services and practical congregational needs.", "Support benevolence, visitation, and member-care assignments.", "Handle church property and confidential matters responsibly."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Deaconess','Provides practical ministry support and care to women, families, and the wider congregation.','["Coordinate assigned care and service activities with ministry leaders.", "Support women and families through visitation, prayer, and referrals.", "Protect private information and report urgent welfare concerns appropriately."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Elder','Provides mature spiritual guidance, prayer, teaching support, and congregational oversight.','["Support worship, prayer, and biblical instruction as assigned.", "Offer wise guidance and help resolve concerns respectfully.", "Encourage unity and communicate serious issues to the pastoral team."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Church Warden','Coordinates the safe, orderly use of church premises and supports service readiness.','["Check that worship spaces are opened, arranged, and secured on schedule.", "Coordinate facility access and report maintenance or safety issues.", "Work with ushers and facilities teams before and after services."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Choir Director','Leads the choir’s musical preparation and ensures worship music is appropriate and organized.','["Select songs in consultation with church leadership and service themes.", "Schedule rehearsals and guide vocal preparation and harmony.", "Coordinate choir attendance, conduct, and service readiness."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Assistant Choir Director','Supports choir leadership and leads rehearsals or performances when delegated.','["Help teach parts and prepare singers for scheduled services.", "Track rehearsal attendance and communicate member support needs.", "Coordinate arrangements with the music director and instrumentalists."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Choir Member','Participates in choir rehearsals and leads congregational worship through prepared singing.','["Attend rehearsals and learn assigned songs and vocal parts.", "Arrive prepared and follow the choir director\u2019s service instructions.", "Maintain respectful conduct and support unity within the choir."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Worship Leader','Coordinates congregational worship and guides the service music segment.','["Prepare worship sets in line with church teaching and service plans.", "Lead songs clearly and work with musicians and sound operators.", "Keep the worship segment orderly and within the agreed service schedule."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Praise Team Leader','Leads the praise team’s preparation, coordination, and platform service.','["Assign songs and parts and organize regular rehearsals.", "Confirm team availability and coordinate with the service leader.", "Model humility, punctuality, and respectful platform conduct."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Praise Team Member','Supports congregational praise through music, singing, and teamwork.','["Learn assigned songs and attend scheduled practice.", "Follow the team leader and service coordinator during worship.", "Maintain appropriate dress, punctuality, and respectful conduct."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Organist','Provides keyboard accompaniment for hymns, worship songs, and other approved services.','["Prepare music and keys for the service plan.", "Coordinate transitions with singers and the worship leader.", "Maintain instruments carefully and report faults promptly."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Keyboardist','Plays keyboard parts that support worship and approved church programmes.','["Practise assigned songs and arrangements before services.", "Coordinate timing and musical cues with the worship leader.", "Use church instruments responsibly and keep equipment secure."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Drummer','Provides rhythmic accompaniment for worship while supporting a balanced sound.','["Prepare and practise rhythms suitable for each approved song.", "Follow the musical director\u2019s cues and sound-team guidance.", "Handle drum equipment carefully and maintain service discipline."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Guitarist','Provides guitar accompaniment for worship songs and church music programmes.','["Learn approved arrangements and practise transitions.", "Coordinate with the keyboardist, drummer, and worship leader.", "Care for instruments, cables, and accessories."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Instrumentalist','Plays an assigned instrument during worship and church programmes.','["Prepare assigned music and attend rehearsals.", "Follow the music director\u2019s cues and approved service plan.", "Maintain the instrument and cooperate with the music team."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Sound Engineer','Operates audio equipment to provide clear, safe, and balanced sound during services.','["Set up microphones, mixers, monitors, and cables before services.", "Balance speech and music levels and respond to technical issues.", "Shut down, store, and report faults in sound equipment after use."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Projection Operator','Displays lyrics, scriptures, announcements, and approved visuals during services.','["Prepare and proofread presentation slides before the service.", "Display the correct content at the correct time.", "Maintain projection equipment and respect copyright and privacy rules."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Media Director','Plans and supervises the church’s approved media, communications, and digital content.','["Prepare a media plan with church leadership approval.", "Coordinate photography, video, graphics, streaming, and publication teams.", "Review content for accuracy, privacy, safeguarding, and church standards."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Photographer','Captures approved church events and worship activities with care and discretion.','["Photograph assigned events without disrupting worship.", "Obtain consent where required, especially for children and private care situations.", "Organize and submit images securely to the media lead."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Videographer','Records approved church services, testimonies, and events for church use.','["Plan camera positions and recording needs before each event.", "Record usable footage while respecting service flow and privacy.", "Store and transfer footage securely to the media lead."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Live Streaming Operator','Manages the technical delivery of approved church services through live-stream platforms.','["Test internet, cameras, audio, scenes, and stream settings before going live.", "Monitor stream quality and respond calmly to technical interruptions.", "End streams properly and secure recordings and account access."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Graphic Designer','Creates clear and consistent visual materials for church announcements and programmes.','["Design flyers, notices, and digital graphics from approved information.", "Check dates, names, scripture references, and contact details before release.", "Use church-approved branding and submit editable source files to the media lead."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Social Media Manager','Publishes approved church updates and manages respectful online engagement.','["Prepare a posting schedule using verified church announcements.", "Publish only approved photos, videos, and statements.", "Respond politely, escalate sensitive messages, and protect account credentials."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Website Administrator','Maintains the church website content, access, and routine updates.','["Publish approved service times, events, notices, and ministry information.", "Keep administrator credentials private and use strong authentication.", "Report outages, suspicious activity, and content errors promptly."]'::jsonb,'Demonstrates relevant technical skills, respect for privacy and copyright, secure handling of accounts and files, and willingness to follow church approval processes.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Church Secretary','Maintains official correspondence, meeting records, and church administrative documentation.','["Prepare agendas, minutes, notices, and approved correspondence.", "Keep records organized and share them only with authorized people.", "Track action items and remind responsible leaders of agreed deadlines."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Assistant Secretary','Supports the secretary with record keeping, correspondence, and meeting preparation.','["Prepare attendance sheets and draft meeting notes when assigned.", "File approved documents using the church\u2019s naming and storage rules.", "Follow up assigned administrative tasks and protect confidential records."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Church Administrator','Coordinates routine church administration and supports leaders with operational information.','["Maintain administrative schedules, records, and approved procedures.", "Coordinate communication between departments and church leadership.", "Prepare routine reports and escalate matters outside delegated authority."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Records Officer','Maintains accurate, organized, and appropriately confidential church records.','["File membership, worker, programme, and meeting records as authorized.", "Check records for completeness and report inconsistencies.", "Control access to sensitive files and follow retention instructions."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Membership Officer','Maintains membership information and supports welcoming and integration of members.','["Record approved membership updates and contact details.", "Coordinate newcomer welcome and membership class referrals.", "Keep personal information private and provide authorized membership reports."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Registration Officer','Manages participant registration for church programmes, events, and training.','["Prepare sign-up forms and registration lists.", "Verify participant details and communicate practical event information.", "Secure registration data and provide attendance lists to event leaders."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Data Entry Officer','Enters and updates approved church information accurately in designated systems.','["Enter information from authorized forms and source documents.", "Check spelling, dates, and duplicate records before saving.", "Report errors and never disclose login credentials or private records."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Human Resources Officer','Supports worker records, recruitment administration, onboarding, and staff welfare processes.','["Maintain approved worker profiles, role assignments, and onboarding checklists.", "Coordinate role-description acknowledgement and training records.", "Refer salary and disciplinary decisions to authorized leadership."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Finance Officer','Maintains assigned financial records and prepares transparent reports for authorized review.','["Record approved receipts, payments, and supporting documents.", "Reconcile assigned accounts and flag differences promptly.", "Prepare reports for review and never approve personal or unsupported transactions."]'::jsonb,'Demonstrates honesty, accuracy, careful recordkeeping, confidentiality, and compliance with church financial approval procedures.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Treasurer','Oversees church treasury records, safeguarding of funds, and financial reporting.','["Maintain cashbook, bank records, receipts, and payment evidence.", "Prepare regular financial statements for authorized leadership.", "Ensure funds are handled with dual-control and church-approved procedures."]'::jsonb,'Demonstrates honesty, accuracy, careful recordkeeping, confidentiality, and compliance with church financial approval procedures.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Assistant Treasurer','Supports the treasurer with accurate recording and financial administration.','["Issue or file receipts and enter approved transactions.", "Assist with reconciliations and prepare supporting schedules.", "Keep financial information confidential and report discrepancies."]'::jsonb,'Demonstrates honesty, accuracy, careful recordkeeping, confidentiality, and compliance with church financial approval procedures.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Accountant','Prepares and reviews financial statements, reconciliations, and accounting records.','["Maintain accurate ledgers and reconcile bank and cash records.", "Prepare periodic income, expense, and budget reports.", "Explain material variances and retain supporting documentation."]'::jsonb,'Demonstrates honesty, accuracy, careful recordkeeping, confidentiality, and compliance with church financial approval procedures.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Internal Auditor','Independently checks whether church financial and administrative controls are followed.','["Review samples of transactions, approvals, receipts, and reconciliations.", "Document findings objectively and recommend practical control improvements.", "Report audit results to the authorized oversight body without altering source records."]'::jsonb,'Demonstrates honesty, accuracy, careful recordkeeping, confidentiality, and compliance with church financial approval procedures.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Offering Steward','Assists with the orderly collection, counting, and secure handover of offerings.','["Follow the approved collection and counting procedure with witnesses.", "Record totals on the required forms and obtain counter-signatures.", "Hand funds to the authorized treasurer and never retain church funds personally."]'::jsonb,'Demonstrates honesty, accuracy, careful recordkeeping, confidentiality, and compliance with church financial approval procedures.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Welfare Director','Coordinates church welfare support with fairness, dignity, and confidentiality.','["Assess welfare requests using church-approved criteria.", "Coordinate practical assistance and referrals with authorized leaders.", "Keep case details private and document decisions securely."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Welfare Worker','Provides practical support to members and families referred by the welfare team.','["Deliver approved support and report completion to the welfare lead.", "Treat recipients respectfully and avoid promises beyond approved assistance.", "Protect private information and escalate safeguarding concerns."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Pastoral Care Officer','Coordinates member follow-up, visitation, prayer support, and pastoral referrals.','["Maintain an approved visitation and follow-up schedule.", "Listen respectfully and refer specialist or urgent needs to appropriate leaders.", "Record only necessary information and keep care notes confidential."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Counsellor','Provides pastoral listening and guidance within training and church-approved boundaries.','["Arrange confidential and safe counselling appointments.", "Listen without judgement and refer needs beyond competence to qualified services.", "Keep appropriate notes secure and follow safeguarding and escalation procedures."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Prayer Coordinator','Organizes prayer meetings and coordinates prayer requests with sensitivity.','["Prepare prayer schedules and coordinate prayer team participation.", "Share requests only with permission and protect sensitive details.", "Ensure prayer activities are orderly and aligned with church leadership guidance."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Prayer Team Member','Participates in organized prayer support for services, members, and church programmes.','["Attend assigned prayer meetings and follow the coordinator\u2019s plan.", "Handle prayer requests with discretion and compassion.", "Avoid sharing private information without permission."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Intercessor','Provides focused intercessory prayer for agreed church and community needs.','["Pray regularly for approved ministry and community priorities.", "Observe confidentiality for personal prayer requests.", "Communicate urgent pastoral concerns to the prayer coordinator."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Evangelism Coordinator','Plans and coordinates the church’s local evangelism strategy and outreach teams.','["Develop outreach schedules, locations, and team assignments.", "Ensure volunteers receive suitable preparation and materials.", "Track contacts and arrange consistent follow-up with discipleship leaders."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Outreach Worker','Builds respectful relationships in the community and shares information about church activities.','["Participate in door-to-door, community, and invitation activities as assigned.", "Listen respectfully and avoid coercive or misleading statements.", "Pass interested contacts to the approved follow-up team."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Mission Coordinator','Coordinates mission activities, partner communication, logistics, and reporting.','["Plan approved mission visits and confirm partner arrangements.", "Coordinate budgets, travel details, supplies, and team briefings.", "Submit activity and financial reports after each assignment."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Missionary','Represents the church in approved mission and service assignments.','["Carry out assigned teaching, outreach, or community service activities.", "Respect local communities, safeguarding standards, and partner arrangements.", "Report activities, needs, and use of entrusted resources."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Discipleship Coordinator','Organizes follow-up and learning pathways to help members grow in Christian faith.','["Coordinate new-believer follow-up and discipleship group schedules.", "Prepare approved study materials and identify trained facilitators.", "Track participation and refer pastoral needs to church leaders."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Bible Study Leader','Facilitates scripture study with preparation, clarity, and respect for church doctrine.','["Prepare the passage and study questions before each meeting.", "Encourage participation and keep discussion focused on scripture.", "Refer doctrinal or pastoral questions beyond the role to church leadership."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Sunday School Superintendent','Oversees Sunday school classes, teachers, curriculum planning, and learning standards.','["Prepare class schedules and allocate teachers and rooms.", "Review lesson materials for age suitability and doctrinal alignment.", "Monitor attendance, safeguarding, and resource needs."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Sunday School Teacher','Teaches assigned Bible lessons to children or adults in an organized class setting.','["Prepare lesson objectives, scripture, and age-appropriate activities.", "Maintain a safe, respectful, and inclusive classroom.", "Record attendance and inform the superintendent of concerns or absences."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Children Ministry Director','Leads the church’s children’s ministry programme and safeguarding practices.','["Plan age-appropriate teaching, worship, and special activities.", "Ensure suitable adult-to-child supervision and authorized collection procedures.", "Train volunteers and escalate child-safety concerns immediately."]'::jsonb,'Must complete the church safeguarding orientation, follow child and vulnerable-person protection rules, and demonstrate patience, maturity, and responsible boundaries.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Children Ministry Worker','Assists with safe, welcoming, age-appropriate activities for children.','["Support lessons, games, registration, and classroom routines.", "Follow child safeguarding, sign-in, sign-out, and supervision rules.", "Report accidents, disclosures, and concerns to the designated safeguarding lead."]'::jsonb,'Must complete the church safeguarding orientation, follow child and vulnerable-person protection rules, and demonstrate patience, maturity, and responsible boundaries.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Pupil Teacher','Teaches primary-age pupils using clear Bible lessons and suitable learning activities.','["Prepare simple lesson plans, memory verses, and activities.", "Check attendance and support pupils who need additional help.", "Maintain safe class supervision and communicate concerns to the children\u2019s leader."]'::jsonb,'Must complete the church safeguarding orientation, follow child and vulnerable-person protection rules, and demonstrate patience, maturity, and responsible boundaries.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Nursery Worker','Cares for nursery-age children during approved church programmes.','["Follow check-in, collection, allergy, and emergency instructions.", "Provide age-appropriate play and attentive supervision.", "Keep the nursery clean and report incidents to the children\u2019s ministry lead."]'::jsonb,'Must complete the church safeguarding orientation, follow child and vulnerable-person protection rules, and demonstrate patience, maturity, and responsible boundaries.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Youth Pastor','Provides spiritual leadership and pastoral care for the church’s youth ministry.','["Plan youth teaching, mentoring, worship, and fellowship programmes.", "Support young people with appropriate guidance and safeguarding boundaries.", "Work with parents, volunteers, and church leadership on youth needs."]'::jsonb,'Demonstrates sound biblical understanding, pastoral maturity, integrity, teaching ability, and accountability to church leadership.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Youth Leader','Coordinates youth meetings, participation, and age-appropriate discipleship activities.','["Prepare meeting plans and assign youth team responsibilities.", "Encourage participation and identify mentoring or support needs.", "Maintain safeguarding standards and report concerns to the youth pastor."]'::jsonb,'Must complete the church safeguarding orientation, follow child and vulnerable-person protection rules, and demonstrate patience, maturity, and responsible boundaries.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Youth Mentor','Provides consistent encouragement and practical guidance to assigned young people.','["Meet young people only within approved safeguarding arrangements.", "Listen, encourage positive choices, and refer complex issues appropriately.", "Maintain appropriate boundaries and document concerns as required."]'::jsonb,'Must complete the church safeguarding orientation, follow child and vulnerable-person protection rules, and demonstrate patience, maturity, and responsible boundaries.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Young Adults Coordinator','Organizes fellowship, discipleship, and service opportunities for young adults.','["Plan relevant gatherings and small-group activities.", "Connect young adults with mentoring and church service opportunities.", "Gather feedback and report programme outcomes to the pastoral team."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Women Ministry Leader','Coordinates teaching, fellowship, service, and support activities for women.','["Prepare a ministry calendar and delegate programme responsibilities.", "Encourage spiritual growth, mentoring, and practical support.", "Coordinate sensitive welfare matters with authorized church leaders."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Men Ministry Leader','Coordinates fellowship, discipleship, mentoring, and service activities for men.','["Plan meetings, Bible studies, and approved service projects.", "Encourage responsible mentoring and participation across age groups.", "Report programme needs and outcomes to church leadership."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Family Ministry Coordinator','Supports families through teaching, events, referrals, and relationship-building activities.','["Plan family-focused programmes and parenting resources.", "Coordinate referrals for pastoral or specialist support.", "Protect family privacy and follow safeguarding procedures."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Marriage Ministry Coordinator','Organizes marriage enrichment activities and appropriate pastoral referrals.','["Coordinate approved seminars, groups, and enrichment events.", "Refer counselling needs to appropriately qualified and authorized people.", "Maintain confidentiality and respectful inclusion of couples."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Ushering Coordinator','Leads the ushering team and ensures worshippers are welcomed and seated safely.','["Prepare usher rosters and brief the team before services.", "Coordinate seating, movement, accessibility, and emergency response.", "Resolve routine guest needs politely and refer sensitive issues to leaders."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Usher','Welcomes worshippers and assists with seating, directions, and orderly services.','["Arrive before service and follow the ushering assignment.", "Help visitors and worshippers courteously and without discrimination.", "Keep exits and walkways clear and report safety concerns."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Protocol Officer','Coordinates approved reception and movement arrangements for invited guests and church leaders.','["Confirm guest schedules and reception requirements in advance.", "Coordinate seating, escorts, and programme transitions.", "Handle guest information discreetly and follow security instructions."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Guest Relations Officer','Welcomes visitors and helps them understand church services and next steps.','["Greet visitors and provide accurate service and programme information.", "Offer visitor cards or approved contact options with consent.", "Coordinate follow-up with the membership team and protect personal details."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Hospitality Coordinator','Organizes refreshments and practical hospitality for services and church events.','["Estimate needs, assign volunteers, and coordinate approved purchases.", "Check food hygiene, dietary information, and serving arrangements.", "Reconcile supplies and submit expense evidence to the event lead."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Hospitality Worker','Prepares and serves refreshments for church programmes under the hospitality lead.','["Set up and serve refreshments safely and courteously.", "Follow hygiene and food-handling instructions.", "Clean the assigned area and report supply or equipment needs."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Security Coordinator','Plans access control and safety coverage for church premises and events.','["Prepare duty rosters and brief security volunteers on procedures.", "Coordinate incident response and contact emergency services when needed.", "Maintain incident records and protect sensitive security information."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Security Worker','Helps maintain a safe church environment and reports suspicious or unsafe situations.','["Monitor assigned areas and follow access procedures.", "Assist people calmly during emergencies and never use unnecessary force.", "Report incidents promptly to the security coordinator."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Health and Safety Officer','Promotes safe working practices and helps the church manage hazards and emergencies.','["Inspect rooms, exits, electrical areas, and event layouts for hazards.", "Maintain first-aid and emergency procedure information.", "Record incidents and recommend corrective actions to church leadership."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('First Aid Officer','Provides initial first aid within training and coordinates further medical help.','["Check first-aid supplies and confirm emergency contacts are available.", "Provide care only within current training and seek emergency help when needed.", "Record incidents securely and replenish used supplies."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Facilities Manager','Coordinates church building maintenance, cleanliness, utilities, and facility readiness.','["Maintain a facilities checklist and arrange approved repairs.", "Coordinate cleaning, access, and maintenance schedules.", "Track faults, contractor visits, and facility-related expenses."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Maintenance Worker','Performs routine upkeep and reports building or equipment faults.','["Complete assigned basic repairs safely and within competence.", "Use tools and supplies responsibly and keep work areas secure.", "Report faults requiring a qualified contractor."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Cleaner','Maintains cleanliness and hygiene in assigned church spaces.','["Clean floors, toilets, seating, and high-touch areas to the agreed schedule.", "Use cleaning products safely and store them away from children.", "Report damage, hazards, and low supplies to the facilities manager."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Groundskeeper','Maintains the church compound, outdoor areas, and basic landscaping.','["Keep walkways, lawns, drains, and outdoor areas tidy.", "Use gardening equipment safely and store it securely.", "Report drainage, boundary, or environmental hazards."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Transport Coordinator','Organizes approved transport arrangements for church activities and eligible passengers.','["Schedule vehicles, routes, drivers, and passenger lists.", "Confirm vehicle readiness and authorized trip details.", "Maintain trip records and escalate breakdowns or safety concerns."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Church Driver','Drives authorized church journeys safely and maintains assigned vehicle readiness.','["Drive only with valid licence and approved trip authorization.", "Perform basic pre-trip checks and obey road safety laws.", "Record mileage, fuel, and faults and secure the vehicle after use."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Logistics Officer','Coordinates equipment, materials, and supplies required for church programmes.','["Prepare event supply lists and delivery schedules.", "Track issue and return of equipment and materials.", "Coordinate storage and report missing or damaged items."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Storekeeper','Maintains church inventory records and safeguards stored supplies.','["Record received, issued, and remaining stock quantities.", "Keep storage areas orderly and limit access appropriately.", "Report low stock, expiry, damage, or discrepancies."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Event Coordinator','Plans and coordinates church events from preparation through close-out.','["Prepare event timelines, task owners, venue plans, and approved budgets.", "Coordinate volunteers, speakers, suppliers, and programme transitions.", "Collect attendance, feedback, and expense reports after the event."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Event Volunteer','Supports assigned tasks before, during, and after church programmes.','["Attend briefing and complete the assigned event duties.", "Follow the event coordinator\u2019s instructions and safety procedures.", "Return equipment and report incidents or unfinished tasks."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Library Coordinator','Maintains church library resources and encourages responsible access and use.','["Catalogue books and learning resources and track loans.", "Keep the library orderly and recommend needed resources.", "Protect borrower details and report missing or damaged items."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Librarian','Assists readers with church learning resources and manages routine lending.','["Issue and receive books using the library register.", "Help users locate suitable books and maintain shelf order.", "Follow loan periods and report overdue or damaged materials."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Training Coordinator','Plans worker development, induction, and ministry skills training.','["Identify training needs with department leaders.", "Schedule trainers, sessions, materials, and attendance records.", "Evaluate training feedback and track completion."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Safeguarding Officer','Promotes protection of children and vulnerable adults in church activities.','["Maintain safeguarding guidance and ensure workers know reporting routes.", "Receive concerns sensitively and report them to the proper authorities or designated leaders.", "Keep records restricted and never investigate allegations beyond assigned authority."]'::jsonb,'Must complete the church safeguarding orientation, follow child and vulnerable-person protection rules, and demonstrate patience, maturity, and responsible boundaries.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Volunteer Coordinator','Recruits, welcomes, schedules, and supports church volunteers.','["Maintain volunteer interests, availability, and assignment records.", "Coordinate orientation and role-description acknowledgement.", "Monitor volunteer support and resolve scheduling gaps with team leaders."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Department Head','Leads an assigned church department and is accountable for its people and activities.','["Prepare department plans, schedules, and resource requests.", "Assign duties fairly and support worker development.", "Submit attendance, activity, and issue reports to church leadership."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Assistant Department Head','Supports a department head and coordinates delegated department activities.','["Help maintain schedules, rosters, and worker communication.", "Supervise delegated tasks and provide practical support.", "Report progress and concerns to the department head."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Cell Group Leader','Leads a small fellowship group focused on prayer, scripture, care, and connection.','["Prepare meetings and encourage safe, inclusive participation.", "Follow up members and refer pastoral needs to church leadership.", "Submit basic attendance and group updates while protecting privacy."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;
insert into public.worker_roles(role_name,purpose,duties,standards) values ('Cell Group Assistant','Supports the cell group leader with meeting preparation and member follow-up.','["Prepare meeting space and learning materials.", "Assist with attendance and agreed follow-up contacts.", "Escalate pastoral or safeguarding concerns through approved channels."]'::jsonb,'Demonstrates Christian character, reliability, respect for church leadership, punctuality, confidentiality, and willingness to complete relevant training.') on conflict(role_name) do update set purpose=excluded.purpose,duties=excluded.duties,standards=excluded.standards;

-- Starter departments
insert into public.departments(department_name) values ('Pupils / Children') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Youth') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Choir') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Prayer') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Ushering') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Evangelism') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Pastoral') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Media') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Welfare') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Protocol') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Administration') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Security') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Sanitation') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Missions') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Finance') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Facilities') on conflict(department_name) do nothing;
insert into public.departments(department_name) values ('Other') on conflict(department_name) do nothing;

-- Starter administrator role templates. The owner may add custom templates later.
insert into public.admin_roles(role_name,job_description,duties,standards,permissions) values ('Workers & Records Administrator','Maintains accurate worker profiles, onboarding records, role assignments, and account approval workflows. This role protects personal information and refers salary, disciplinary, and owner-level matters to the appropriate authority.','["Review new worker registrations for completeness and follow the church''s approval process.", "Maintain worker contact details, role assignments, department records, and status changes.", "Help workers understand their assigned job descriptions and record acknowledgement status.", "Prepare authorized worker lists and report duplicate or inconsistent records.", "Keep personal data confidential and do not access salary information unless separately authorized."]'::jsonb,'Demonstrates accuracy, discretion, fairness, confidentiality, and consistent use of approved worker-record procedures.','["view_workers", "manage_workers", "approve_workers", "view_roles", "view_departments"]'::jsonb) on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;
insert into public.admin_roles(role_name,job_description,duties,standards,permissions) values ('Finance & Salary Administrator','Maintains assigned salary information, approved compensation changes, salary history, and financial reports. This role does not appoint administrators or alter owner-level security settings.','["Enter salary amounts only after receiving documented approval from the authorized church authority.", "Update salary records and preserve the previous and new amounts in the salary history.", "Check salary records for missing values or inconsistencies and report them discreetly.", "Prepare salary summaries for authorized leadership without sharing them with unauthorized people.", "Maintain strict confidentiality and disclose any conflict of interest."]'::jsonb,'Requires honesty, numerical accuracy, careful recordkeeping, confidentiality, and compliance with church financial approval controls.','["view_workers", "view_salary", "manage_salary", "view_reports"]'::jsonb) on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;
insert into public.admin_roles(role_name,job_description,duties,standards,permissions) values ('Department Administrator','Maintains department information and supports the organization of workers across ministry teams and church departments.','["Create and update department names in line with approved church organization.", "Review department assignment requests and coordinate transfers with worker-record administrators.", "Help department leaders identify assigned workers and current department lists.", "Keep department information current and report duplicate or unused departments.", "Do not change worker roles, salaries, or administrator appointments unless separately authorized."]'::jsonb,'Demonstrates organization, clear communication, consistency, and respect for the authority of department leaders.','["view_workers", "manage_departments", "view_roles", "view_departments"]'::jsonb) on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;
insert into public.admin_roles(role_name,job_description,duties,standards,permissions) values ('Role & Job Description Administrator','Maintains the worker-role catalogue and the accuracy of job purposes, duties, standards, and role-description documents.','["Create new worker roles only after the role title and responsibilities have been reviewed.", "Write clear role purposes, specific duties, and suitable standards for each role.", "Update role descriptions when ministry responsibilities change and ensure the revised document is available.", "Check that new workers can read and acknowledge the selected role description.", "Do not appoint administrators or change permissions."]'::jsonb,'Demonstrates clear writing, attention to detail, understanding of church ministry structure, and careful version control.','["view_workers", "manage_roles", "view_departments", "view_roles"]'::jsonb) on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;
insert into public.admin_roles(role_name,job_description,duties,standards,permissions) values ('Attendance & Events Administrator','Coordinates worker attendance records for services, workers'' meetings, training, and approved church events.','["Create accurate attendance registers for approved services, meetings, and events.", "Record present, absent, and excused attendance using the agreed process.", "Correct attendance errors only after checking the source information.", "Prepare attendance summaries for the appropriate department or church leader.", "Protect personal attendance data and report unusual patterns sensitively."]'::jsonb,'Demonstrates punctuality, accuracy, reliability, confidentiality, and fair treatment of workers.','["view_workers", "manage_attendance", "view_reports"]'::jsonb) on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;
insert into public.admin_roles(role_name,job_description,duties,standards,permissions) values ('Reports & Audit Administrator','Prepares operational reports and reviews authorized activity records to support accountability and informed church decisions.','["Prepare worker, department, approval, and attendance summaries from authorized information.", "Review audit entries and report unusual or inconsistent activity to the Admin Owner.", "Export reports only for approved recipients and store them securely.", "Keep clear notes on the date range and source of each report.", "Do not alter source records or investigate matters outside the assigned authority."]'::jsonb,'Demonstrates impartiality, accuracy, good judgement, confidentiality, and a careful approach to evidence.','["view_workers", "view_reports", "view_audit"]'::jsonb) on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;
insert into public.admin_roles(role_name,job_description,duties,standards,permissions) values ('General Operations Administrator','Handles routine worker administration, approval follow-up, department coordination, and attendance support within the exact permissions granted by Admin Owner 1.','["Review pending worker accounts and complete approved onboarding steps.", "Update worker details and coordinate role or department changes when authorized.", "Help maintain department operations and attendance records.", "Prepare routine operational updates and escalate salary, security, and disciplinary matters.", "Use only the permissions assigned by Admin Owner 1 and keep account credentials private."]'::jsonb,'Demonstrates reliability, sound judgement, confidentiality, practical problem-solving, and respect for role boundaries.','["view_workers", "manage_workers", "approve_workers", "manage_departments", "manage_attendance", "view_reports"]'::jsonb) on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;

-- ADMIN OWNER 1 BOOTSTRAP (perform once in a trusted SQL editor):
-- 1. Create the primary owner identity in Supabase Auth using a verified email and strong password.
-- 2. Replace <OWNER_AUTH_USER_UUID> below with that Auth user UUID and run:
-- insert into public.admin_members(user_id,is_owner,is_active) values ('<OWNER_AUTH_USER_UUID>',true,true);
-- Do not expose the service-role key in browser code. Do not make owner promotion available in the frontend.
-- For production, validate every privileged action through server-side functions and review all RLS policies in staging.

-- Explicit API grants: RLS policies below remain the actual row-level security boundary.
grant usage on schema public to anon, authenticated;
grant select on public.worker_roles, public.departments to anon, authenticated;
grant select, insert, update, delete on
  public.workers, public.admin_roles, public.admin_members,
  public.worker_role_acknowledgements, public.worker_salary_private,
  public.worker_salary_history, public.worker_attendance, public.admin_audit_log
  to authenticated;
grant usage, select on sequence public.worker_code_seq to authenticated;

-- Branches, announcements, worker reassignment/status history, and deleted-worker archive.
-- Apply only after the initial schema migration. Validate RLS in a staging Supabase project.

create table if not exists public.church_branches (
  id uuid primary key default gen_random_uuid(),
  branch_name text not null unique,
  location_description text,
  country text not null,
  state_or_region text not null,
  local_government text not null,
  town_or_village text not null,
  street_address text not null,
  latitude numeric(10,7),
  longitude numeric(10,7),
  branch_status text not null default 'active' check (branch_status in ('active','inactive')),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (latitude is null or latitude between -90 and 90),
  check (longitude is null or longitude between -180 and 180),
  check ((latitude is null) = (longitude is null))
);

alter table public.workers
  add column if not exists branch_id uuid references public.church_branches(id) on delete set null;
alter table public.workers add column if not exists archived_at timestamptz;
alter table public.workers add column if not exists archived_by uuid references auth.users(id);
alter table public.workers
  drop constraint if exists workers_approval_status_check;
alter table public.workers
  add constraint workers_approval_status_check
  check (approval_status in ('pending','active','suspended','inactive','transferred','retired','sacked'));

create table if not exists public.worker_status_history (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers(id) on delete cascade,
  previous_status text,
  new_status text not null check (new_status in ('pending','active','suspended','inactive','transferred','retired','sacked')),
  reason text,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now()
);

-- Archive the worker's profile snapshot before the live account/profile is removed.
-- Keep this table owner-only because snapshots may contain personal data.
create table if not exists public.deleted_workers_archive (
  id uuid primary key default gen_random_uuid(),
  original_worker_id uuid,
  worker_snapshot jsonb not null,
  deletion_reason text,
  deleted_by uuid references auth.users(id),
  deleted_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid references auth.users(id)
);

create table if not exists public.church_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  audience text not null default 'all' check (audience in ('all','workers','admins')),
  branch_id uuid references public.church_branches(id) on delete set null,
  is_published boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.announcement_reads (
  announcement_id uuid not null references public.church_announcements(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id,user_id)
);

create index if not exists idx_workers_branch_id on public.workers(branch_id);
create index if not exists idx_worker_status_history_worker on public.worker_status_history(worker_id,changed_at desc);
create index if not exists idx_church_announcements_created on public.church_announcements(created_at desc);
create index if not exists idx_church_announcements_branch on public.church_announcements(branch_id);

-- Permissions are granted through admin_roles.permissions JSONB using the permission keys
-- added by the web application: view_branches, manage_branches, view_announcements,
-- manage_announcements, delete_workers, manage_worker_status.

alter table public.church_branches enable row level security;
alter table public.worker_status_history enable row level security;
alter table public.deleted_workers_archive enable row level security;
alter table public.church_announcements enable row level security;
alter table public.announcement_reads enable row level security;

-- Branch addresses and coordinates are visible to authenticated church accounts.
drop policy if exists "authenticated users read church branches" on public.church_branches;
create policy "public reads active church branches"
  on public.church_branches for select using (branch_status='active');
drop policy if exists "branch managers create branches" on public.church_branches;
create policy "branch managers create branches"
  on public.church_branches for insert to authenticated
  with check (public.has_admin_permission('manage_branches') and created_by=auth.uid());
drop policy if exists "branch managers update branches" on public.church_branches;
create policy "branch managers update branches"
  on public.church_branches for update to authenticated
  using (public.has_admin_permission('manage_branches'))
  with check (public.has_admin_permission('manage_branches'));
drop policy if exists "owner deletes branches" on public.church_branches;
create policy "owner deletes branches"
  on public.church_branches for delete to authenticated using (public.is_admin_owner());

-- Workers and authorized administrators can view status history; owner can perform status changes.
drop policy if exists "workers or authorized admins view status history" on public.worker_status_history;
create policy "workers or authorized admins view status history"
  on public.worker_status_history for select to authenticated
  using (worker_id=auth.uid() or public.has_admin_permission('view_workers'));
drop policy if exists "owner inserts worker status history" on public.worker_status_history;
create policy "owner inserts worker status history"
  on public.worker_status_history for insert to authenticated
  with check (public.is_admin_owner() and changed_by=auth.uid());

-- Only Admin Owner 1 can view/manage deleted worker snapshots.
drop policy if exists "owner manages deleted worker archive" on public.deleted_workers_archive;
create policy "owner manages deleted worker archive"
  on public.deleted_workers_archive for all to authenticated
  using (public.is_admin_owner()) with check (public.is_admin_owner());

-- Published announcements are visible according to audience and branch assignment.
drop policy if exists "recipients read published announcements" on public.church_announcements;
create policy "recipients read published announcements"
  on public.church_announcements for select to authenticated using (
    is_published=true
    and (branch_id is null or public.is_admin_owner() or exists(select 1 from public.workers w where w.id=auth.uid() and w.branch_id=church_announcements.branch_id))
    and (
      audience='all'
      or (audience='workers' and not exists(select 1 from public.admin_members am where am.user_id=auth.uid() and am.is_active=true))
      or (audience='admins' and exists(select 1 from public.admin_members am where am.user_id=auth.uid() and am.is_active=true))
    )
  );
drop policy if exists "authorized admins publish announcements" on public.church_announcements;
create policy "authorized admins publish announcements"
  on public.church_announcements for insert to authenticated
  with check (public.has_admin_permission('manage_announcements') and created_by=auth.uid());
drop policy if exists "authorized admins update announcements" on public.church_announcements;
create policy "authorized admins update announcements"
  on public.church_announcements for update to authenticated
  using (public.has_admin_permission('manage_announcements'))
  with check (public.has_admin_permission('manage_announcements'));
drop policy if exists "owner removes announcements" on public.church_announcements;
create policy "owner removes announcements"
  on public.church_announcements for delete to authenticated using (public.is_admin_owner());

-- A user may mark an announcement read only for their own account.
drop policy if exists "users read own announcement receipts" on public.announcement_reads;
create policy "users read own announcement receipts"
  on public.announcement_reads for select to authenticated using (user_id=auth.uid());
drop policy if exists "users mark own announcements read" on public.announcement_reads;
create policy "users mark own announcements read"
  on public.announcement_reads for insert to authenticated with check (user_id=auth.uid());

-- NOTE: production worker sack/reactivate/reassign/archive operations must be performed by
-- trusted server-side functions that verify public.is_admin_owner(); do not trust browser flags.

-- Extend the Supabase administrator role catalogue for the new sections.
insert into public.admin_roles(role_name,job_description,duties,standards,permissions)
values
('Branch & Location Administrator','Maintains the church branch directory, verified addresses, map coordinates, and branch status. This role does not appoint administrators or change owner-level settings.','["Create approved church branch records with the branch name and complete postal address.","Select and verify each branch map location and keep coordinates accurate.","Update branch details when the church relocates or changes its local address.","Coordinate branch details with church leadership before publishing changes.","Do not alter worker salaries or appoint administrators."]'::jsonb,'Demonstrates accuracy, location awareness, recordkeeping, and respect for delegated authority.','["view_branches","manage_branches","view_departments"]'::jsonb),
('Church Communications Administrator','Publishes approved church announcements to the correct audiences and maintains a clear record of official messages.','["Draft clear announcements for workers and administrators using approved information.","Choose the correct audience: all workers and administrators, workers only, or administrators only.","Use branch targeting only when the announcement applies to a specific church location.","Correct or withdraw outdated announcements when authorized.","Protect confidential information and never publish private salary or personal records."]'::jsonb,'Demonstrates clear communication, accuracy, discretion, timeliness, and responsible handling of official church messages.','["view_announcements","manage_announcements","view_branches"]'::jsonb)
on conflict(role_name) do update set job_description=excluded.job_description,duties=excluded.duties,standards=excluded.standards,permissions=excluded.permissions;

-- Prevent non-owner updates to sensitive worker lifecycle fields at database level.
create or replace function public.guard_owner_worker_lifecycle()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.branch_id is distinct from old.branch_id and not public.is_admin_owner() then
    raise exception 'Only Admin Owner 1 may reassign a worker to another church branch.';
  end if;
  if new.approval_status is distinct from old.approval_status then
    if (new.approval_status in ('suspended','sacked') or
        (old.approval_status in ('suspended','sacked','inactive','transferred','retired') and new.approval_status='active'))
       and not public.is_admin_owner() then
      raise exception 'Only Admin Owner 1 may suspend, sack, or reactivate a worker.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_owner_worker_lifecycle_trigger on public.workers;
create trigger guard_owner_worker_lifecycle_trigger
before update on public.workers
for each row execute function public.guard_owner_worker_lifecycle();


create or replace function public.capture_worker_status_history()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.approval_status is distinct from old.approval_status then
    insert into public.worker_status_history(worker_id,previous_status,new_status,reason,changed_by)
    values (new.id,old.approval_status,new.approval_status,null,auth.uid());
  end if;
  return new;
end;
$$;
drop trigger if exists capture_worker_status_history_trigger on public.workers;
create trigger capture_worker_status_history_trigger
after update of approval_status on public.workers
for each row execute function public.capture_worker_status_history();

-- Explicit API grants for branch, archive, announcement, and status-history tables.
-- Row-level security still decides which authenticated users may access each row.
grant select on public.church_branches to anon, authenticated;
grant select, insert, update, delete on
  public.church_branches, public.worker_status_history,
  public.deleted_workers_archive, public.church_announcements,
  public.announcement_reads
  to authenticated;

-- Service role is reserved for trusted Edge Functions/server-side code. Never place its key in browser JavaScript.
grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

commit;
