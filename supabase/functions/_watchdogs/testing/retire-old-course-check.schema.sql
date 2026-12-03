-- Minimal schema for retire-old-course-check.ts: the live columns the migration and the three live bodies
-- (retire-old-course.live-2026-12-03.sql) read and write. Not production DDL.
set timezone = 'UTC';
create role anon; create role authenticated; create role service_role;
create type public.app_role as enum ('admin', 'student', 'teacher', 'superadmin');
create schema auth;
create table auth.users (id uuid primary key);
-- Supabase's own: the JWT claims of the request (NULL in a migration unless a block sets them)
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $$;
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, start_time timestamptz,
  end_time timestamptz, return_message text, command text);

create table public.courses (id uuid primary key, title text not null, published boolean not null default false);
create table public.groups (id uuid primary key, name text not null, course_id uuid, teacher_id uuid,
  homework_topic_id bigint, homework_topic_url text, updated_at timestamptz default now());
create table public.group_teachers (group_id uuid not null references public.groups(id) on delete cascade,
  teacher_id uuid not null references auth.users(id) on delete cascade, is_primary boolean not null default false,
  created_at timestamptz not null default now(), created_by uuid references auth.users(id) on delete set null,
  primary key (group_id, teacher_id));
create table public.profiles (id uuid primary key, name text, last_name text, telegram_username text, telegram_id bigint,
  group_id uuid, status text not null default 'active', archived_at timestamptz, notifications_enabled boolean default true,
  bot_mode text);
create table public.user_roles (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id),
  role public.app_role not null, created_at timestamptz not null default now(), created_by uuid, unique (user_id, role));
create table public.student_course_groups (user_id uuid, group_id uuid, course_id uuid, is_main boolean not null default false);
create table public.modules (id uuid primary key, course_id uuid not null);
create table public.homework_assignments (id uuid primary key, module_id uuid not null);
create table public.homework_submissions (id uuid primary key default gen_random_uuid(), user_id uuid not null,
  assignment_id uuid, score smallint, score_is_stale boolean not null default false,
  submitted_at timestamptz not null default now(), telegram_message_id bigint, media jsonb, source text,
  attempt_number int default 1, is_late boolean default false, updated_at timestamptz, previous_attempts jsonb,
  score_feedback text, scored_by uuid, scored_at timestamptz, telegram_message_url text);
create table public.progress_audit (table_name text, op text, user_id uuid, row_id uuid, before jsonb, after jsonb, db_user text);
create table public.notifications_log (id uuid primary key default gen_random_uuid(), user_id uuid not null,
  notification_type text not null, payload jsonb not null default '{}'::jsonb, sent_at timestamptz not null default now());
create table public.admin_actions (id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text not null,
  target_user_id uuid, target_resource_type text, target_resource_id uuid, details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create table public.platform_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(),
  updated_by uuid);
create table public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table public.webhook_inbox (id bigserial primary key, update_type text, from_user_id bigint, chat_id bigint,
  message_thread_id bigint, message_id bigint, received_at timestamptz, raw_update jsonb);
create table public.hw_pending_posts (id uuid primary key default gen_random_uuid(), user_id uuid, telegram_chat_id bigint,
  first_message_id bigint, media jsonb, created_at timestamptz default now());
create table public.homework_teacher_dm_queue (id uuid primary key default gen_random_uuid(), sent_at timestamptz,
  scheduled_for timestamptz, error text, created_at timestamptz default now(), assignment_title text);

-- The live rule (multi-course): the group of the TASK's course (a secondary group), else the main group.
create function public.homework_group_for_submission(_sid uuid) returns uuid language sql stable as $$
  select coalesce(
    (select s.group_id from public.homework_submissions hs
       join public.homework_assignments a on a.id = hs.assignment_id join public.modules m on m.id = a.module_id
       join public.student_course_groups s on s.user_id = hs.user_id and s.course_id = m.course_id and not s.is_main
      where hs.id = _sid limit 1),
    (select p.group_id from public.homework_submissions hs join public.profiles p on p.id = hs.user_id where hs.id = _sid)) $$;
create function public.cross_course_health() returns jsonb language sql stable as $$
  select '{"cross_course_pending": 0, "cross_chat_captures": 0}'::jsonb $$;
create function public.has_role(_user_id uuid, _role public.app_role) returns boolean language sql stable as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role) $$;
create function public.is_group_teacher(_group uuid, _user uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.groups where id = _group and teacher_id = _user)
      or exists (select 1 from public.group_teachers where group_id = _group and teacher_id = _user) $$;
