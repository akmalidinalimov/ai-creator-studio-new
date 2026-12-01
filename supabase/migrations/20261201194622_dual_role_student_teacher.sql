-- One person can be a STUDENT in one course and a TEACHER in another (owner, 2026-12-01: "some of the students are
-- becoming our teachers and they should have access to a certain course as a student and they can be a teacher on
-- another course … There should be a button to switch the modes"). Owner decisions: the switch is in the bot AND the
-- Mini App; an admin ADDS the teacher role and the person stays a student (both kept).
--
-- The database half (PR A). The bot (profiles.bot_mode) and the website/Mini App (a per-device mode) build on it;
-- server-side access stays role-based everywhere: a mode only chooses between roles a person already holds.
--
-- 1. enforce_role_exclusivity (BEFORE INSERT/UPDATE on user_roles) no longer deletes 'student' when 'teacher' is added
--    or the other way round.
-- 2. profiles.bot_mode: 'student' | 'teacher' | null. A PREFERENCE only, written by the bot: it matters only for a
--    person who holds BOTH roles (every reader must AND it with has_role). A student who sets it via REST gains nothing.
-- 3. admin_change_role (Admin → Talabalar → role): between student and teacher it ADDS the new role and keeps the other
--    (the current role is made explicit, so a student without a role row gets one). admin/superadmin still replace.
-- 4. admin_remove_role(_target, _role): removes ONE of student/teacher from a person who holds both (row-locked, so two
--    concurrent removals cannot leave nobody). Removing 'student' takes them out of their student group(s) (enrollments
--    stay); removing 'teacher' takes them off the groups they teach. Not on yourself; a superadmin target needs a
--    superadmin caller.
-- 5. has_module_access: a teacher skipped every gate on every course. For a person who is ALSO a student that would skip
--    their own course's tier (weekly unlock) and membership gates, so for them the teacher bypass now applies only in the
--    courses they teach (lesson-video-url's rule). Plain teachers, admins, students: unchanged.
-- 6. Never grade your own homework — by construction, for EVERY grading path (web, Mini App, bot with service role):
--    a. is_teacher_of_homework is false for your own homework (the "hws own update" policy and teacher RLS reads);
--    b. trigger trg_zzz_hws_self_grade_guard refuses a score write whose scored_by is the student (0 such rows exist);
--    c. teacher_pending_submissions (the grading queue) never lists your own homework.
-- 7. "hwa admin write" (homework_assignments, ALL): a person who is also a student may write only the tasks of the
--    courses they teach (it was any teacher, any course). Plain teachers and admins: unchanged.
--
-- Follow-ups NOT done here (reviewed 2026-12-01; they only let a trusted student-teacher see their OWN course's locked
-- lessons early, they expose nobody else): staff_get_lesson, my_module_limit and the "lesson-videos/lesson-resources
-- staff read" storage policies still treat any teacher as staff; four teacher-report functions leave staff's own posts
-- out (a dual person's student homework is missing from those REPORTS only).
--
-- Live bodies md5-pinned (prosrc, 2026-12-01). Executed end-to-end in PGlite with the live bodies before the PR
-- (supabase/functions/_watchdogs/testing/dual-role-check.ts). user_roles has exactly one trigger in prod (the one
-- patched here), so the self-test's rolled-back insert has no other side effect.

set local lock_timeout = '15s';   -- profiles is hot: never queue every reader behind the ALTER for long

alter table public.profiles add column if not exists bot_mode text;
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_bot_mode_check') then
    alter table public.profiles add constraint profiles_bot_mode_check check (bot_mode is null or bot_mode in ('student', 'teacher'));
  end if;
end
$c$;
comment on column public.profiles.bot_mode is
  'Bot mode PREFERENCE of a person who holds both student and teacher: student | teacher | null (= teacher). Always AND with has_role.';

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

  -- 6a. is_teacher_of_homework: never the teacher of your own homework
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

  -- 6c. the grading queue never lists your own homework
  select prosrc into _src from pg_proc where oid = 'public.teacher_pending_submissions(uuid,uuid)'::regprocedure;
  if position('/* dual role */' in _src) = 0 then
    if md5(_src) <> '412bca4446c386d5a2553a43c8ce941c' then
      raise exception 'teacher_pending_submissions changed since it was reviewed (2026-12-01) — refusing to patch';
    end if;
    _def := pg_get_functiondef('public.teacher_pending_submissions(uuid,uuid)'::regprocedure);
    select count(*) into _n from regexp_matches(_def,
      '  where g\.id in \(select public\.teacher_group_ids\(auth\.uid\(\)\)\)\n', 'g');
    if _n <> 1 then raise exception 'teacher_pending_submissions: pattern matched % time(s), expected 1', _n; end if;
    _def := regexp_replace(_def,
      '  where g\.id in \(select public\.teacher_group_ids\(auth\.uid\(\)\)\)\n',
      E'  where g.id in (select public.teacher_group_ids(auth.uid()))\n' ||
      E'    and hs.user_id is distinct from auth.uid()   /* dual role */ -- never your own homework\n');
    execute _def;
  end if;
end
$patch$;

-- 6b. invariant: nobody grades their own homework, whatever the path (service role included)
create or replace function public.hws_self_grade_guard()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if new.score is not null and new.scored_by is not null and new.scored_by = new.user_id
     and (tg_op = 'INSERT' or new.score is distinct from old.score or new.scored_by is distinct from old.scored_by) then
    raise exception 'self_grade_refused: o''z vazifangizni baholay olmaysiz'
      using errcode = 'P0001', hint = 'dual role (20261201194622): a teacher who is also a student never grades their own homework';
  end if;
  return new;
end
$function$;
revoke execute on function public.hws_self_grade_guard() from public, anon, authenticated;
drop trigger if exists trg_zzz_hws_self_grade_guard on public.homework_submissions;
create trigger trg_zzz_hws_self_grade_guard
  before insert or update of score, scored_by on public.homework_submissions
  for each row execute function public.hws_self_grade_guard();

-- 7. task writes: a student-teacher only for the courses they teach (plain teachers/admins unchanged)
alter policy "hwa admin write" on public.homework_assignments
  using (
    public.has_role(auth.uid(), 'admin'::app_role)
    or (public.has_role(auth.uid(), 'teacher'::app_role)
        and (not public.has_role(auth.uid(), 'student'::app_role)
             or exists (select 1 from public.modules mo join public.groups g on g.course_id = mo.course_id
                         where mo.id = homework_assignments.module_id
                           and g.id in (select public.teacher_group_ids(auth.uid())))))
  )
  with check (
    public.has_role(auth.uid(), 'admin'::app_role)
    or (public.has_role(auth.uid(), 'teacher'::app_role)
        and (not public.has_role(auth.uid(), 'student'::app_role)
             or exists (select 1 from public.modules mo join public.groups g on g.course_id = mo.course_id
                         where mo.id = homework_assignments.module_id
                           and g.id in (select public.teacher_group_ids(auth.uid())))))
  );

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
  if _target = _caller then
    raise exception 'cannot change own role';
  end if;
  if public.has_role(_target, 'superadmin'::app_role) and not public.has_role(_caller, 'superadmin'::app_role) then
    raise exception 'only superadmin can change a superadmin';
  end if;
  -- lock the person's role rows: two concurrent removals cannot both pass the "holds both" check
  perform 1 from public.user_roles where user_id = _target for update;
  if not (public.has_role(_target, 'student'::app_role) and public.has_role(_target, 'teacher'::app_role)) then
    raise exception 'not_dual: this person does not hold both student and teacher';
  end if;

  delete from public.user_roles where user_id = _target and role = _role::app_role;
  if _role = 'student' then
    -- out of their student group(s): the main group (profiles.group_id → the mirror drops the main row) and second
    -- courses. Enrollments stay (access is additive; a teacher may keep watching).
    update public.profiles set group_id = null, bot_mode = null where id = _target and (group_id is not null or bot_mode is not null);
    get diagnostics _groups = row_count;
    delete from public.student_course_groups where user_id = _target;
  else
    -- off the groups they teach (a co-teacher row too; the primary's junction row follows groups.teacher_id)
    update public.groups set teacher_id = null where teacher_id = _target;
    get diagnostics _groups = row_count;
    delete from public.group_teachers where teacher_id = _target;
    update public.profiles set bot_mode = null where id = _target and bot_mode is not null;
  end if;

  insert into public.audit_log (actor_user_id, target_user_id, action, old_value, new_value)
  values (_caller, _target, 'remove_role', jsonb_build_object('roles', 'student,teacher'), jsonb_build_object('removed', _role));
  return jsonb_build_object('ok', true, 'removed', _role, 'rows_cleared', _groups);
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
    raise exception 'dual role self-test: no student role row found — has_role(student) would be false for everyone';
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
