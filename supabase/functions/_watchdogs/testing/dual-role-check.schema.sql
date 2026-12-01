-- Minimal schema + the LIVE (2026-12-01) bodies of the functions 20261201193808 patches. See dual-role-check.ts.
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true), ''), 'authenticated') $$;
create role authenticated;
create role anon;

create type app_role as enum ('admin', 'teacher', 'student', 'superadmin');
create table user_roles (id uuid primary key default gen_random_uuid(), user_id uuid not null, role app_role not null,
  created_by uuid, created_at timestamptz default now(), unique (user_id, role));
create table courses (id uuid primary key, title text, published boolean default true);
create table course_tiers (id uuid primary key, course_id uuid, module_limit int);
create table groups (id uuid primary key, name text, course_id uuid, teacher_id uuid);
create table group_teachers (group_id uuid, teacher_id uuid);
create table profiles (id uuid primary key, group_id uuid, name text, last_name text, telegram_username text);
create table student_course_groups (user_id uuid, course_id uuid, group_id uuid, is_main boolean, source text, primary key (user_id, course_id));
create table enrollments (user_id uuid, course_id uuid, tier_id uuid, enrolled_at timestamptz default now(), unique (user_id, course_id));
create table modules (id uuid primary key, course_id uuid, position int, always_open boolean default false, created_at timestamptz default now(), title text);
create table homework_assignments (id uuid primary key, module_id uuid, parent_id uuid, sap_number int, task_number int,
  title text, max_score int);
alter table homework_assignments enable row level security;
create policy "hwa admin write" on homework_assignments for all using (true) with check (true);
create table homework_submissions (id uuid primary key default gen_random_uuid(), user_id uuid, assignment_id uuid,
  score int, score_is_stale boolean, attempt_number int default 1, previous_score int, media jsonb,
  submitted_image_url text, submitted_at timestamptz default now(), scored_by uuid);
create table audit_log (id uuid primary key default gen_random_uuid(), actor_user_id uuid, target_user_id uuid, action text,
  old_value jsonb, new_value jsonb, created_at timestamptz default now());

create or replace function public.course_membership_locked(_u uuid, _c uuid) returns boolean language sql stable as $$ select false $$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role);
$function$;

CREATE OR REPLACE FUNCTION public.teacher_group_ids(_uid uuid)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select id from public.groups where teacher_id = _uid
  union
  select group_id from public.group_teachers where teacher_id = _uid;
$function$;

CREATE OR REPLACE FUNCTION public.is_group_teacher(_group_id uuid, _uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select exists (select 1 from public.groups g where g.id = _group_id and g.teacher_id = _uid)
      or exists (select 1 from public.group_teachers gt where gt.group_id = _group_id and gt.teacher_id = _uid);
$function$;

CREATE OR REPLACE FUNCTION public.student_group_for_course(_uid uuid, _course uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(
    (select s.group_id from public.student_course_groups s
      where s.user_id = _uid and s.course_id = _course and not s.is_main),
    (select p.group_id from public.profiles p where p.id = _uid));
$function$;

CREATE OR REPLACE FUNCTION public.is_teacher_of_homework(_student uuid, _assignment uuid, _teacher uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select (_teacher = auth.uid() or auth.role() = 'service_role') and coalesce(public.is_group_teacher(
           coalesce(public.student_group_for_course(_student,
                      (select m.course_id from public.homework_assignments a
                         join public.modules m on m.id = a.module_id where a.id = _assignment)),
                    (select p.group_id from public.profiles p where p.id = _student)),
           _teacher), false);
$function$;

CREATE OR REPLACE FUNCTION public.has_module_access(_user_id uuid, _module_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _course uuid;
  _limit int;
  _enrolled boolean := false;
  _rank int;
begin
  if public.has_role(_user_id,'admin'::app_role)
     or public.has_role(_user_id,'superadmin'::app_role)
     or public.has_role(_user_id,'teacher'::app_role) then
    return true;
  end if;

  select course_id into _course from public.modules where id = _module_id;
  if _course is null then return false; end if;

  -- Course must be active (published). Deactivating a course locks it for students.
  if not exists (select 1 from public.courses c where c.id = _course and c.published) then
    return false;
  end if;

  select true, ct.module_limit into _enrolled, _limit
  from public.enrollments e
  left join public.course_tiers ct on ct.id = e.tier_id
  where e.user_id = _user_id and e.course_id = _course
  limit 1;

  if not coalesce(_enrolled, false) then return false; end if;

  -- 20261030145000: a course that requires Telegram membership (courses.membership_required) is closed to a student
  -- who left its channel and every one of its groups more than grace_hours ago (course_membership_locked: fail-open).
  if public.course_membership_locked(_user_id, _course) then return false; end if;

  if _limit is null then return true; end if;

  -- an always-open module (e.g. a bonus) is open to every enrolled student, whatever the tier limit
  if exists (select 1 from public.modules where id = _module_id and always_open) then return true; end if;

  select rnk into _rank from (
    select id, row_number() over (order by position, created_at) as rnk
    from public.modules where course_id = _course
  ) r where r.id = _module_id;

  return coalesce(_rank, 999999) <= _limit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_change_role(_target uuid, _new_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  caller uuid := auth.uid();
  caller_is_admin boolean;
  caller_is_super boolean;
  old_role text;
BEGIN
  IF caller IS NULL THEN RAISE EXCEPTION 'unauthorized'; END IF;
  caller_is_admin := public.has_role(caller, 'admin'::app_role);
  caller_is_super := public.has_role(caller, 'superadmin'::app_role);
  IF NOT (caller_is_admin OR caller_is_super) THEN
    RAISE EXCEPTION 'permission denied';
  END IF;
  IF caller = _target THEN
    RAISE EXCEPTION 'cannot change own role';
  END IF;
  IF _new_role NOT IN ('student','teacher','admin','superadmin') THEN
    RAISE EXCEPTION 'invalid role';
  END IF;
  IF _new_role IN ('admin','superadmin') AND NOT caller_is_super THEN
    RAISE EXCEPTION 'only superadmin can grant admin/superadmin';
  END IF;

  -- compute current "primary" role (highest)
  SELECT role::text INTO old_role
  FROM public.user_roles
  WHERE user_id = _target
  ORDER BY CASE role::text
    WHEN 'superadmin' THEN 1 WHEN 'admin' THEN 2 WHEN 'teacher' THEN 3 ELSE 4 END
  LIMIT 1;
  IF old_role IS NULL THEN old_role := 'student'; END IF;

  -- replace all existing roles with the new one
  DELETE FROM public.user_roles WHERE user_id = _target;
  IF _new_role <> 'student' THEN
    INSERT INTO public.user_roles (user_id, role, created_by) VALUES (_target, _new_role::app_role, caller);
  END IF;

  INSERT INTO public.audit_log (actor_user_id, target_user_id, action, old_value, new_value)
  VALUES (caller, _target, 'change_role',
          jsonb_build_object('role', old_role),
          jsonb_build_object('role', _new_role));
END;
$function$;

CREATE OR REPLACE FUNCTION public.teacher_pending_submissions(p_group_id uuid DEFAULT NULL::uuid, p_course_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(submission_id uuid, user_id uuid, student_name text, group_id uuid, group_name text, module_number integer, task_number integer, assignment_id uuid, assignment_title text, max_score integer, submitted_at timestamp with time zone, previous_score integer, is_resubmission boolean, media jsonb, submitted_image_url text, course_id uuid, course_title text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select
    hs.id                                                                 as submission_id,
    hs.user_id                                                            as user_id,
    -- Same student_name formatting the DM reconciler uses (20260818190000:845-846): trimmed full
    -- name, '—' when blank, and the @username appended only when present (leading '@' stripped).
    (coalesce(nullif(trim(coalesce(p.name, '') || ' ' || coalesce(p.last_name, '')), ''), '—')
       || case when coalesce(p.telegram_username::text, '') <> ''
               then ' (@' || replace(p.telegram_username::text, '@', '') || ')'
               else '' end)                                               as student_name,
    g.id                                                            as group_id,
    g.name                                                                as group_name,
    (m.position + 1)                                                      as module_number,
    case when ha.parent_id is not null
         then coalesce(ha.sap_number, ha.task_number, 1)
         else coalesce(ha.task_number, 1) end                            as task_number,
    ha.id                                                                 as assignment_id,
    ha.title                                                              as assignment_title,
    coalesce(ha.max_score, 10)                                            as max_score,
    hs.submitted_at                                                       as submitted_at,
    hs.previous_score                                                     as previous_score,
    (coalesce(hs.attempt_number, 1) > 1)                                  as is_resubmission,
    hs.media                                                              as media,
    hs.submitted_image_url                                                as submitted_image_url,
    -- 20260930182000: the TASK's course (assignment -> module -> course), not the course of the student's
    -- current group: the Challenge 6.0 tasks are copies of the 5.0 tasks, and a moved student's old work
    -- keeps its own course.
    m.course_id                                                           as course_id,
    c.title                                                               as course_title
  from homework_submissions hs
  join profiles p              on p.id = hs.user_id
    join homework_assignments ha on ha.id = hs.assignment_id      -- FK NOT NULL → never hides work
  join modules m               on m.id = ha.module_id           -- FK NOT NULL → never hides work
  join groups g                on g.id = public.student_group_for_course(hs.user_id, m.course_id) /* multi-course PR2 */ -- the TASK course's group, else the main group
  left join courses c         on c.id = m.course_id            -- 20260930182000 (FK NOT NULL; left: never hides work)
  where g.id in (select public.teacher_group_ids(auth.uid()))
    and (hs.score is null or hs.score_is_stale is true)
    -- Defense-in-depth (matches sibling RPCs teacher_groups / group_student_leaderboard): the
    -- junction scope above already returns zero rows for a non-teacher, but gate on the role
    -- explicitly too so this never depends solely on teacher_group_ids() semantics (the
    -- security-definer-anon-guard lesson: keep SECURITY DEFINER reads role-gated).
    and (public.has_role(auth.uid(), 'teacher'::public.app_role)
         or public.has_role(auth.uid(), 'admin'::public.app_role)
         or public.has_role(auth.uid(), 'superadmin'::public.app_role))
    -- 20260930182000: optional filters. NULL = no filter (the default, and the only call the app made
    -- before). The group is the student's CURRENT group (the scope above); the course is the TASK's course.
    and (p_group_id is null or g.id = p_group_id)
    and (p_course_id is null or m.course_id = p_course_id)
  order by hs.submitted_at asc;
$function$;

-- enforce_role_exclusivity: prosrc has CRLF line endings in production; dual-role-check.ts creates it with them.
