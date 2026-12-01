-- One person can be a STUDENT in one course and a TEACHER in another (owner, 2026-12-01: "some of the students are
-- becoming our teachers and they should have access to a certain course as a student and they can be a teacher on
-- another course … There should be a button to switch the modes"). Owner decisions: the switch is in the bot AND the
-- Mini App; an admin ADDS the teacher role and the person stays a student (both kept).
--
-- This file is the database half (PR A). The bot (profiles.bot_mode) and the website/Mini App (a per-device mode) build
-- on it; server-side access stays role-based everywhere.
--
-- 1. enforce_role_exclusivity (BEFORE INSERT/UPDATE on user_roles) no longer deletes 'student' when 'teacher' is added
--    or the other way round. Nothing else changes about roles.
-- 2. profiles.bot_mode: 'student' | 'teacher' | null (null = teacher mode, today's behaviour). Written by the bot only;
--    it merely chooses between roles the person already holds, so it grants nothing.
-- 3. admin_change_role (Admin → Talabalar → role): between student and teacher it now ADDS the new role and keeps the
--    other (a student with no explicit role row gets one, so both show). admin/superadmin still replace every role.
-- 4. admin_remove_role(_target, _role): removes ONE of student/teacher from a person who holds both.
--    Removing 'student' also takes them out of their student group(s); removing 'teacher' also takes them off the groups
--    they teach. Refuses to remove a person's only student/teacher role (use the role selector for that).
-- 5. has_module_access: a teacher skipped every gate on every course. For a person who is ALSO a student that would skip
--    their own course's tier (weekly module unlock) and membership gates, so for them the teacher bypass now applies only
--    in the courses they teach (the rule lesson-video-url already uses). Plain teachers, admins and students: unchanged.
-- 6. is_teacher_of_homework: a teacher is never the teacher of their own homework (they may teach the course they study
--    in, in another group). This is what the "hws own update" grading policy and every RLS read for teachers check.
--
-- Not changed (follow-up): four teacher-report functions (teacher_group_signals, teacher_daily_report,
-- teacher_weekly_self, teacher_engagement_xp_candidates) leave every staff member's own posts out of their counts; a
-- dual person's student homework is therefore left out of those REPORTS only. Grading, reminders and watchdogs see it.
--
-- Live bodies md5-pinned (prosrc, 2026-12-01). Verified end-to-end in PGlite with the live bodies before the PR
-- (supabase/functions/_watchdogs/testing/dual-role-check.ts). Self-test below: adding a teacher role to a real student
-- keeps the student role (rolled back by a sentinel).

alter table public.profiles add column if not exists bot_mode text;
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_bot_mode_check') then
    alter table public.profiles add constraint profiles_bot_mode_check check (bot_mode is null or bot_mode in ('student', 'teacher'));
  end if;
end
$c$;
comment on column public.profiles.bot_mode is
  'Telegram bot mode for a person who is both student and teacher: student | teacher | null (= teacher). Bot-written; grants nothing.';

do $patch$
declare
  _src text;
  _def text;
  _n int;
begin
  -- 1. role exclusivity: keep the trigger, stop deleting student/teacher
  select prosrc into _src from pg_proc where oid = 'public.enforce_role_exclusivity()'::regprocedure;
  if position('/* dual role */' in _src) = 0 then
    if md5(_src) <> '3f6064a1f5f6cd09ce203262f79bbab8' then
      raise exception 'enforce_role_exclusivity changed since it was reviewed (2026-12-01) — refusing to patch';
    end if;
    execute $fn$
create or replace function public.enforce_role_exclusivity()
returns trigger language plpgsql security definer set search_path to 'public' as $body$
begin
  /* dual role */ -- 2026-12-01: a person may hold student AND teacher (owner). Kept as a hook; it removes nothing.
  return new;
end;
$body$;
$fn$;
  end if;

  -- 3. admin_change_role: student <-> teacher adds and keeps both
  select prosrc into _src from pg_proc where oid = 'public.admin_change_role(uuid,text)'::regprocedure;
  if position('/* dual role */' in _src) = 0 then
    if md5(_src) <> 'bc8caa9c2a36240fca94fa3273d7f86e' then
      raise exception 'admin_change_role changed since it was reviewed (2026-12-01) — refusing to patch';
    end if;
    _def := pg_get_functiondef('public.admin_change_role(uuid,text)'::regprocedure);
    select count(*) into _n from regexp_matches(_def,
      '  -- replace all existing roles with the new one\n  DELETE FROM public\.user_roles WHERE user_id = _target;\n  IF _new_role <> ''student'' THEN\n    INSERT INTO public\.user_roles \(user_id, role, created_by\) VALUES \(_target, _new_role::app_role, caller\);\n  END IF;\n', 'g');
    if _n <> 1 then raise exception 'admin_change_role: pattern matched % time(s), expected 1', _n; end if;
    _def := regexp_replace(_def,
      '  -- replace all existing roles with the new one\n  DELETE FROM public\.user_roles WHERE user_id = _target;\n  IF _new_role <> ''student'' THEN\n    INSERT INTO public\.user_roles \(user_id, role, created_by\) VALUES \(_target, _new_role::app_role, caller\);\n  END IF;\n',
      E'  IF _new_role IN (''student'', ''teacher'') AND old_role IN (''student'', ''teacher'') THEN\n' ||
      E'    /* dual role */ -- 2026-12-01 (owner): between student and teacher the new role is ADDED and the old one kept;\n' ||
      E'    -- admin_remove_role takes one away. The current role is made explicit too (a student may have no row).\n' ||
      E'    INSERT INTO public.user_roles (user_id, role, created_by) VALUES (_target, old_role::app_role, caller)\n' ||
      E'      ON CONFLICT (user_id, role) DO NOTHING;\n' ||
      E'    INSERT INTO public.user_roles (user_id, role, created_by) VALUES (_target, _new_role::app_role, caller)\n' ||
      E'      ON CONFLICT (user_id, role) DO NOTHING;\n' ||
      E'  ELSE\n' ||
      E'  -- replace all existing roles with the new one\n' ||
      E'  DELETE FROM public.user_roles WHERE user_id = _target;\n' ||
      E'  IF _new_role <> ''student'' THEN\n' ||
      E'    INSERT INTO public.user_roles (user_id, role, created_by) VALUES (_target, _new_role::app_role, caller);\n' ||
      E'  END IF;\n' ||
      E'  END IF;\n');
    execute _def;
  end if;

  -- 5. has_module_access: for a student+teacher, the teacher bypass only in the courses they teach
  select prosrc into _src from pg_proc where oid = 'public.has_module_access(uuid,uuid)'::regprocedure;
  if position('/* dual role */' in _src) = 0 then
    if md5(_src) <> '7ce8343427db946c84e239b90ea4b936' then
      raise exception 'has_module_access changed since it was reviewed (2026-12-01) — refusing to patch';
    end if;
    _def := pg_get_functiondef('public.has_module_access(uuid,uuid)'::regprocedure);
    select count(*) into _n from regexp_matches(_def,
      '  if public\.has_role\(_user_id,''admin''::app_role\)\n     or public\.has_role\(_user_id,''superadmin''::app_role\)\n     or public\.has_role\(_user_id,''teacher''::app_role\) then\n    return true;\n  end if;\n', 'g');
    if _n <> 1 then raise exception 'has_module_access: pattern matched % time(s), expected 1', _n; end if;
    _def := regexp_replace(_def,
      '  if public\.has_role\(_user_id,''admin''::app_role\)\n     or public\.has_role\(_user_id,''superadmin''::app_role\)\n     or public\.has_role\(_user_id,''teacher''::app_role\) then\n    return true;\n  end if;\n',
      E'  if public.has_role(_user_id,''admin''::app_role)\n' ||
      E'     or public.has_role(_user_id,''superadmin''::app_role) then\n' ||
      E'    return true;\n' ||
      E'  end if;\n' ||
      E'  if public.has_role(_user_id,''teacher''::app_role) then\n' ||
      E'    /* dual role */ -- a teacher who is ALSO a student (2026-12-01) skips the student gates only where they teach\n' ||
      E'    if not public.has_role(_user_id,''student''::app_role) then return true; end if;\n' ||
      E'    if exists (select 1 from public.modules mo join public.groups g on g.course_id = mo.course_id\n' ||
      E'                where mo.id = _module_id and g.id in (select public.teacher_group_ids(_user_id))) then\n' ||
      E'      return true;\n' ||
      E'    end if;\n' ||
      E'  end if;\n');
    execute _def;
  end if;

  -- 6. is_teacher_of_homework: never the teacher of your own homework
  select prosrc into _src from pg_proc where oid = 'public.is_teacher_of_homework(uuid,uuid,uuid)'::regprocedure;
  if position('/* dual role */' in _src) = 0 then
    if md5(_src) <> '8d62232f211d0b9e38bc8d1f4c4dbcfb' then
      raise exception 'is_teacher_of_homework changed since it was reviewed (2026-12-01) — refusing to patch';
    end if;
    _def := pg_get_functiondef('public.is_teacher_of_homework(uuid,uuid,uuid)'::regprocedure);
    select count(*) into _n from regexp_matches(_def,
      'select \(_teacher = auth\.uid\(\) or auth\.role\(\) = ''service_role''\) and coalesce\(', 'g');
    if _n <> 1 then raise exception 'is_teacher_of_homework: pattern matched % time(s), expected 1', _n; end if;
    _def := regexp_replace(_def,
      'select \(_teacher = auth\.uid\(\) or auth\.role\(\) = ''service_role''\) and coalesce\(',
      'select (_teacher = auth.uid() or auth.role() = ''service_role'') and _student is distinct from _teacher /* dual role */ and coalesce(');
    execute _def;
  end if;
end
$patch$;

-- 4. remove ONE of student/teacher from a person who holds both
create or replace function public.admin_remove_role(_target uuid, _role text)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  _caller uuid := auth.uid();
  _groups int := 0;
begin
  if _caller is null or not (public.has_role(_caller, 'admin'::app_role) or public.has_role(_caller, 'superadmin'::app_role)) then
    raise exception 'permission denied';
  end if;
  if _role not in ('student', 'teacher') then
    raise exception 'invalid role';
  end if;
  if not (public.has_role(_target, 'student'::app_role) and public.has_role(_target, 'teacher'::app_role)) then
    raise exception 'not_dual: this person does not hold both student and teacher';
  end if;

  delete from public.user_roles where user_id = _target and role = _role::app_role;
  if _role = 'student' then
    -- out of their student group(s): the main group (profiles.group_id → the mirror drops the main row) and second courses
    update public.profiles set group_id = null, bot_mode = null where id = _target and (group_id is not null or bot_mode is not null);
    delete from public.student_course_groups where user_id = _target;
  else
    -- off the groups they teach
    update public.groups set teacher_id = null where teacher_id = _target;
    get diagnostics _groups = row_count;
    delete from public.group_teachers where teacher_id = _target;
    update public.profiles set bot_mode = null where id = _target and bot_mode is not null;
  end if;

  insert into public.audit_log (actor_user_id, target_user_id, action, old_value, new_value)
  values (_caller, _target, 'remove_role', jsonb_build_object('roles', 'student,teacher'), jsonb_build_object('removed', _role));
  return jsonb_build_object('ok', true, 'removed', _role, 'primary_groups_cleared', _groups);
end
$function$;
revoke execute on function public.admin_remove_role(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_remove_role(uuid, text) to authenticated;

-- Self-test (rolled back by a sentinel): adding 'teacher' to a real student keeps their 'student' row.
do $selftest$
declare
  _u uuid;
  _ok boolean;
begin
  select r.user_id into _u from public.user_roles r
   where r.role = 'student'::app_role
     and not exists (select 1 from public.user_roles x where x.user_id = r.user_id and x.role <> 'student'::app_role)
   order by r.user_id limit 1;
  if _u is null then
    raise notice 'dual role self-test: skipped (no student)';
    return;
  end if;
  begin
    insert into public.user_roles (user_id, role) values (_u, 'teacher'::app_role);
    _ok := public.has_role(_u, 'student'::app_role) and public.has_role(_u, 'teacher'::app_role);
    raise exception 'dual_role_sentinel';
  exception when others then
    if sqlerrm <> 'dual_role_sentinel' then
      raise exception 'dual role self-test: the test insert failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  if not coalesce(_ok, false) then
    raise exception 'dual role self-test failed: adding teacher removed the student role';
  end if;
  if public.has_role(_u, 'teacher'::app_role) then
    raise exception 'dual role self-test: the test row was not rolled back';
  end if;
  raise notice 'dual role self-test: passed';
end
$selftest$;
