-- Minimal schema for username-twin-check.ts: the live columns 20261203080703_teacher_username_twin.sql and the live
-- bodies (username-twin.live-2026-12-03.sql) read and write. Not production DDL.
set timezone = 'UTC';
create role anon; create role authenticated; create role service_role;
create type public.app_role as enum ('admin', 'student', 'teacher', 'superadmin');
create type public.user_status as enum ('active', 'inactive', 'archived');
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
create function cron.schedule(_name text, _sched text, _cmd text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (_name, _sched, _cmd) returning jobid $$;
create function cron.unschedule(_name text) returns boolean language sql as $$
  with d as (delete from cron.job where jobname = _name returning 1) select exists (select 1 from d) $$;

create table public.courses (id uuid primary key, title text not null);
create table public.groups (id uuid primary key, name text not null, course_id uuid, teacher_id uuid,
  updated_at timestamptz default now());
create table public.group_teachers (group_id uuid not null references public.groups(id) on delete cascade,
  teacher_id uuid not null references auth.users(id) on delete cascade, is_primary boolean not null default false,
  created_at timestamptz not null default now(), created_by uuid references auth.users(id) on delete set null,
  primary key (group_id, teacher_id));
create table public.profiles (id uuid primary key references auth.users(id), name text, last_name text, email text,
  telegram_username varchar, telegram_id bigint, group_id uuid, status public.user_status not null default 'active',
  archived_at timestamptz, active_teacher_group_id uuid, bot_mode text, notifications_enabled boolean default true,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index profiles_telegram_id_unique on public.profiles (telegram_id) where telegram_id is not null;
create unique index uniq_profiles_telegram_username_lower on public.profiles
  (lower(replace(coalesce(telegram_username::text, ''), '@', ''))) where telegram_username is not null and length(telegram_username) > 0;
create table public.user_roles (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id),
  role public.app_role not null, created_at timestamptz not null default now(), created_by uuid, unique (user_id, role));
create table public.enrollments (user_id uuid not null, course_id uuid not null, primary key (user_id, course_id));
create table public.xp_events (id uuid primary key default gen_random_uuid(), user_id uuid not null, amount int not null,
  reason text not null, ref_key text not null, created_at timestamptz not null default now(), unique (user_id, ref_key));
create table public.user_xp (user_id uuid primary key, total_xp int not null default 0, level int not null default 1,
  updated_at timestamptz default now());
create table public.streaks (user_id uuid primary key, current_streak int, longest_streak int, last_active_date date);
create table public.user_badges (id uuid primary key default gen_random_uuid(), user_id uuid not null, badge_id uuid not null,
  earned_at timestamptz default now(), unique (user_id, badge_id));
create table public.badge_award_queue (id uuid primary key default gen_random_uuid(), user_id uuid, badge_id uuid, error text);
create table public.new_student_alert_queue (id bigserial primary key, profile_id uuid, sent_at timestamptz);
create table public.profiles_guard_snapshot (user_id uuid primary key, vals jsonb);
create table public.lesson_progress (user_id uuid not null, lesson_id uuid not null, completed_at timestamptz,
  primary key (user_id, lesson_id));
create table public.daily_watch_summary (user_id uuid not null, watch_date date not null, updated_at timestamptz,
  primary key (user_id, watch_date));
create table public.challenge_task_submissions (id uuid primary key default gen_random_uuid(), user_id uuid);
create table public.nudge_module_celebrations (id uuid primary key default gen_random_uuid(), profile_id uuid not null,
  module_id uuid not null, unique (profile_id, module_id));
create table public.modules (id uuid primary key, course_id uuid not null, position int not null default 0);
create table public.homework_assignments (id uuid primary key, module_id uuid not null, parent_id uuid, sap_number int,
  task_number int, title text not null default 'Vazifa');
create table public.student_course_groups (user_id uuid, group_id uuid, course_id uuid, is_main boolean not null default false);
create table public.homework_submissions (id uuid primary key default gen_random_uuid(), user_id uuid not null,
  assignment_id uuid, score smallint, score_is_stale boolean not null default false,
  submitted_at timestamptz not null default now(), source text, attempt_number int default 1,
  telegram_message_url text, scored_by uuid, scored_at timestamptz);
create table public.homework_teacher_dm_queue (id uuid primary key default gen_random_uuid(), submission_id uuid,
  teacher_id uuid, student_id uuid, group_id uuid, module_id uuid, assignment_id uuid, module_number int, task_number int,
  assignment_title text, student_name text, message_url text, scheduled_for timestamptz,
  queued_for_quiet_hours boolean default false, sent_at timestamptz, error text, created_at timestamptz default now(),
  retry_count int default 0);
create unique index uq_dm_submission_teacher_msg on public.homework_teacher_dm_queue (submission_id, teacher_id, message_url)
  where message_url is not null;
create table public.group_message_events (id uuid primary key default gen_random_uuid(), group_id uuid, module_id uuid,
  profile_id uuid, telegram_user_id bigint, telegram_chat_id bigint, telegram_message_id bigint, telegram_thread_id bigint,
  sent_at timestamptz not null default now(), reply_to_message_id bigint, reply_to_user_id bigint,
  mentions_teacher boolean not null default false, has_ustoz boolean not null default false,
  is_anon_admin boolean not null default false);
create table public.notifications_log (id uuid primary key default gen_random_uuid(), user_id uuid not null,
  notification_type text not null, payload jsonb not null default '{}'::jsonb, sent_at timestamptz not null default now());
create table public.admin_actions (id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text not null,
  target_user_id uuid, target_resource_type text, target_resource_id uuid, details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create table public.platform_settings (key text primary key, value jsonb not null);
create table public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table public.webhook_inbox (id bigserial primary key, received_at timestamptz not null default now(),
  from_user_id bigint, from_username text);

-- ops_net_post: records the call instead of sending it (the live one queues pg_net).
create table public.test_outbox (id bigserial primary key, url text, body jsonb, purpose text);
create function public.ops_net_post(p_url text, p_body jsonb, p_headers jsonb default '{}'::jsonb, p_purpose text default null,
  p_timeout_ms int default 5000) returns bigint language sql as $$
  insert into public.test_outbox (url, body, purpose) values (p_url, p_body, p_purpose) returning id $$;
