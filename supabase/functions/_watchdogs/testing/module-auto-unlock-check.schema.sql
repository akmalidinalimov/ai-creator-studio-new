-- Minimal schema for module-auto-unlock-check.ts (the tables / helpers 20261202175500 touches). The six patched
-- functions are created from module-auto-unlock.live.json — byte-identical to production, md5-asserted.
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true), ''), 'authenticated') $$;
create role authenticated;
create role anon;
create role service_role;

create schema if not exists cron;
create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text);
create or replace function cron.schedule(_name text, _sched text, _cmd text) returns bigint language sql as
  $$ insert into cron.job (jobname, schedule, command) values (_name, _sched, _cmd) returning jobid $$;
create or replace function cron.unschedule(_id bigint) returns boolean language sql as
  $$ with d as (delete from cron.job where jobid = _id returning 1) select exists (select 1 from d) $$;

create type app_role as enum ('admin', 'teacher', 'student', 'superadmin');
create table user_roles (id uuid primary key default gen_random_uuid(), user_id uuid not null, role app_role not null,
  unique (user_id, role));
create table courses (id uuid primary key, title text, published boolean default true);
create table course_tiers (id uuid primary key default gen_random_uuid(), course_id uuid not null, name text, module_limit int,
  position int default 0, created_at timestamptz default now());
create table groups (id uuid primary key, name text, course_id uuid, teacher_id uuid);
create table profiles (id uuid primary key, group_id uuid, name text, telegram_id bigint, telegram_write_access_at timestamptz,
  status text default 'active', archived_at timestamptz, account_type text default 'paid', telegram_username text,
  created_at timestamptz default now());
create table enrollments (id uuid primary key default gen_random_uuid(), user_id uuid not null, course_id uuid not null,
  tier_id uuid references course_tiers(id) on delete set null, enrolled_at timestamptz default now(), unique (user_id, course_id));
alter table enrollments enable row level security;
create policy "enrollments select own or admin" on enrollments for select using (auth.uid() = user_id);
create policy "enrollments insert admin only" on enrollments for insert to authenticated with check (false);
create policy "enrollments delete own or admin" on enrollments for delete using (auth.uid() = user_id);
grant select, insert, update, delete on enrollments to authenticated;
create table modules (id uuid primary key, course_id uuid, position int, always_open boolean not null default false,
  created_at timestamptz default now(), title text);
create table lessons (id uuid primary key, module_id uuid, published boolean default true, position int default 0, title text);
create table lesson_progress (id uuid primary key default gen_random_uuid(), user_id uuid not null, lesson_id uuid not null,
  completed_at timestamptz, updated_at timestamptz not null default now(), unique (user_id, lesson_id));
create table platform_settings (key text primary key, value jsonb, updated_at timestamptz default now());
create table app_settings (key text primary key, value jsonb);
create table admin_actions (id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text not null,
  target_user_id uuid, details jsonb not null default '{}', created_at timestamptz not null default now());
create table broadcasts (id uuid primary key default gen_random_uuid(), course_id uuid not null, created_by uuid, image_path text,
  body_uz text not null, body_ru text, body_en text, button_label text, button_url text, mode text not null,
  status text not null default 'sending', total int not null default 0, sent int not null default 0, failed int not null default 0,
  created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz);
create table broadcast_deliveries (id bigserial primary key, broadcast_id uuid references broadcasts(id) on delete cascade,
  user_id uuid, telegram_id text, status text not null default 'pending', error text, attempts int not null default 0,
  last_attempt_at timestamptz, scheduled_for timestamptz, sent_at timestamptz);
-- profile_stats is LANGUAGE sql: every table it names must exist when it is created
create table user_xp (user_id uuid primary key, total_xp int, level int);
create table streaks (user_id uuid primary key, current_streak int, longest_streak int);
create table homework_submissions (id uuid primary key default gen_random_uuid(), user_id uuid, score int);
create table badges (id uuid primary key);
create table user_badges (user_id uuid, badge_id uuid);
create table daily_watch_summary (user_id uuid, total_seconds int);
create or replace function public.user_group_rating_xp(_u uuid, _c uuid) returns int language sql stable as $$ select 0 $$;
create or replace function public.xp_threshold_for(_l int) returns int language sql immutable as $$ select 100 $$;

create table outbox (id bigserial primary key, url text, body jsonb, purpose text);
create or replace function public.ops_net_post(p_url text, p_body jsonb, p_headers jsonb default '{}'::jsonb,
  p_purpose text default null, p_timeout_ms int default 5000) returns bigint language sql as
  $$ insert into outbox (url, body, purpose) values (p_url, p_body, p_purpose) returning id $$;

create or replace function public.course_membership_locked(_u uuid, _c uuid) returns boolean language sql stable as $$ select false $$;
create or replace function public.teacher_group_ids(_uid uuid) returns setof uuid language sql stable as
  $$ select id from groups where teacher_id = _uid $$;
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
$function$;
