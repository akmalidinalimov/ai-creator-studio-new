-- 20261201052226: the same migration as 20261201051245_course_move_keep_old_course.sql, which FAILED to apply (2026-12-01
-- 05:20 UTC deploy, nothing ran): its multi-line replacement strings were written as adjacent E'..' literals, and
-- Postgres only continues a string literal across lines with a plain '..' segment — an E'..' continuation is a syntax
-- error. Here every piece is joined with ||. The file was run end-to-end in PGlite (live bodies, md5 pins, both
-- self-tests, a replay) before this PR. 20261201051245 stays unapplied and is removed in a follow-up PR (deleting it
-- here would make git see a rename, and the pipeline only applies ADDED files).
--
-- Moving a student to another course (owner, 2026-11-29: "As an admin, I should be able to easily move students from
-- one course to another course without any problem … all of the ratings need to be renewed, reset, and start from a
-- fresh and new course"; then: "students should be able to keep both of the courses").
--
-- Before: a move between courses was refused unless an admin explicitly overrode it AND nothing waited for a grade in
-- the old course, because the old course's homework followed the student's CURRENT group. Since multi-course PR 1–4
-- (#328–#334) a homework belongs to the student's group IN THE TASK'S COURSE (homework_group_for_submission), so the
-- old course can simply stay as a SECOND course and its work stays with its own teacher.
--
-- 1. scg_mirror_main_group (trigger on profiles.group_id), on a move to ANOTHER course:
--    - the old main row is kept as a secondary row (is_main = false, source 'previous_main'): the old course's homework,
--      graded or waiting, stays with its teacher, and its enrollment is untouched (access to it is what it was);
--    - the NEW course's enrollment gets enrolled_at = now(), so user_course_join_floor (the rating's "joined this
--      course" date) is the move even when the student was enrolled there before (a pre-enrollment, a move back);
--    - a stale main row (its group moved to another course since, which scg_check_group_course would refuse to keep)
--      is replaced as before instead of making the mirror fail.
--    A move inside one course, a placement and a cleared group behave exactly as before.
-- 2. profiles_course_move_guard: a MOVE between courses is no longer refused; it is still audited
--    ('cross_course_move'). A PLACEMENT (a student with no group, or a group without a course) with waiting homework of
--    another course is still refused: there is no old row to keep, so that work would land on the new group's teacher.
-- 3. user_group_rating_xp_all / user_group_rating_xp_since_all: the new course's rating starts at 0 (the prior-course
--    floor, 20260929192010: before the floor only lessons/homework of a course count, each in its own course). One
--    exception kept challenge_* points earned before the floor in ANY course; they now count only in a
--    challenge-scope course (challenge_scope_group_ids: Challenge 6.0 today). Lessons/homework the student did in the
--    new course itself before the move still count there (that is their work in that course).
--
-- Live bodies md5-pinned (prosrc, 2026-12-01), each pattern asserted to match exactly once, marker
-- /* multi-course move */ (a replay skips a patched body). CREATE OR REPLACE keeps owner, grants, SECURITY DEFINER.
-- No backfill: no cross-course move happened since student_course_groups exists (0 'cross_course_move' rows).
--
-- Self-tests (both read-only in effect):
--   a. before patching: no existing student-course rating holds a challenge point earned before its floor in a
--      non-challenge course — the only rows the rating patch can change (0 on 2026-12-01). Deterministic, so a live
--      XP award during the deploy cannot make it fail.
--   b. after patching: one real student of a challenge course who has challenge points is moved into a group of a
--      non-challenge course inside a sub-block that raises a sentinel, so the savepoint rolls every write back (no
--      trigger on profiles / enrollments / student_course_groups / admin_actions takes an advisory lock or calls out:
--      checked 2026-12-01). Asserts: the old row kept as secondary 'previous_main', exactly one main row in the new
--      course, the new enrollment dated now(), the new course's rating = that course's own lessons/homework only, the
--      old course's rating unchanged, a 'cross_course_move' audit row. Skipped (with a notice) when no such student.

create or replace function pg_temp.mcm_patch(_fn regprocedure, _md5 text, _pats text[], _reps text[], _counts int[])
returns text language plpgsql as $function$
declare
  _src text;
  _def text;
  _i int;
  _n int;
begin
  select prosrc into _src from pg_proc where oid = _fn;
  if position('/* multi-course move */' in _src) > 0 then
    return _fn::text || ': already';
  end if;
  if md5(_src) <> _md5 then
    raise exception '% changed since it was reviewed (2026-12-01) — refusing to patch', _fn;
  end if;
  _def := pg_get_functiondef(_fn);
  for _i in 1 .. array_length(_pats, 1) loop
    select count(*) into _n from regexp_matches(_def, _pats[_i], 'g');
    if _n <> _counts[_i] then
      raise exception '%: pattern % matched % time(s), expected %', _fn, _i, _n, _counts[_i];
    end if;
    _def := regexp_replace(_def, _pats[_i], _reps[_i], 'g');
  end loop;
  if position('/* multi-course move */' in _def) = 0 then
    raise exception '%: patched text carries no marker', _fn;
  end if;
  execute _def;  -- CREATE OR REPLACE: owner, grants and SECURITY DEFINER are kept
  return _fn::text || ': patched';
end
$function$;

do $patch$
declare
  _log jsonb := '[]'::jsonb;
  _hit int;
begin
  -- Self-test a: the rating patch changes nobody's rating today.
  select count(*) into _hit
    from public.student_course_groups s
   where not exists (select 1 from public.groups g
                      where g.course_id = s.course_id and g.id in (select public.challenge_scope_group_ids()))
     and exists (select 1 from public.xp_events e
                  where e.user_id = s.user_id and starts_with(e.reason, 'challenge_')
                    and e.created_at < public.user_course_join_floor(s.user_id, s.course_id));
  if _hit > 0 then
    raise exception 'course move: % student-course ratings would lose challenge points — refusing', _hit;
  end if;

  -- 1. keep the old course as a second course on a move between courses
  _log := _log || to_jsonb(pg_temp.mcm_patch('public.scg_mirror_main_group()'::regprocedure,
    'ea573afe3a12b6069cb754aadbf1186c',
    array['(delete from public\.student_course_groups where user_id = new\.id and course_id = _course and not is_main;\n)'],
    array[E'\\1    /* multi-course move */ -- a move to ANOTHER course keeps the old course as a second course (owner 2026-11-29)\n' ||
          E'    update public.student_course_groups set is_main = false, source = ''previous_main'', updated_at = now()\n' ||
          E'     where user_id = new.id and is_main and course_id <> _course\n' ||
          E'       and exists (select 1 from public.groups g\n' ||
          E'                    where g.id = student_course_groups.group_id and g.course_id = student_course_groups.course_id);\n' ||
          E'    if found then\n' ||
          E'      -- the new course''s rating starts at 0: its join date (user_course_join_floor) is the move\n' ||
          E'      update public.enrollments set enrolled_at = now() where user_id = new.id and course_id = _course;\n' ||
          E'    end if;\n' ||
          E'    -- a stale main row (its group moved to another course since) is replaced, as before\n' ||
          E'    delete from public.student_course_groups where user_id = new.id and is_main and course_id <> _course;\n'],
    array[1]));

  -- 2. a move between courses is audited, no longer refused; a placement with waiting work still is
  _log := _log || to_jsonb(pg_temp.mcm_patch('public.profiles_course_move_guard()'::regprocedure,
    '5b7ffe5cddedfac9113cde8c1a9c2fa1',
    array['if _waiting > 0 and not _override then'],
    array[E'if _waiting > 0 and not _override and coalesce(_f->>''kind'', '''') = ''placement'' then  /* multi-course move */ -- a move keeps the old course (scg_mirror_main_group)'],
    array[1]));

  -- 3. challenge points earned before joining count only in a challenge course
  _log := _log || to_jsonb(pg_temp.mcm_patch('public.user_group_rating_xp_all(uuid,uuid)'::regprocedure,
    'dd9dcfdde72f50d64a082e523c517321',
    array['when starts_with\(e\.reason, ''challenge_''\) then false'],
    array[E'when starts_with(e.reason, ''challenge_'') then not exists (  /* multi-course move */ -- only a challenge course keeps them\n' ||
          E'                     select 1 from public.groups g\n' ||
          E'                     where g.course_id = _course_id and g.id in (select public.challenge_scope_group_ids()))'],
    array[1]));
  _log := _log || to_jsonb(pg_temp.mcm_patch('public.user_group_rating_xp_since_all(uuid,uuid,timestamp with time zone)'::regprocedure,
    '43373335885ff0b91fffa6e0da6b4836',
    array['when starts_with\(e\.reason, ''challenge_''\) then false'],
    array[E'when starts_with(e.reason, ''challenge_'') then not exists (  /* multi-course move */ -- only a challenge course keeps them\n' ||
          E'                     select 1 from public.groups g\n' ||
          E'                     where g.course_id = _course_id and g.id in (select public.challenge_scope_group_ids()))'],
    array[1]));

  raise notice 'course move patch: %', _log;
end
$patch$;

-- Self-test b: one real move, rolled back by a sentinel (see the header).
do $selftest$
declare
  _u uuid;
  _from_group uuid;
  _from_course uuid;
  _to_group uuid;
  _to_course uuid;
  _old_rating int;
  _problems text[] := '{}';
begin
  select p.id, p.group_id, g.course_id into _u, _from_group, _from_course
    from public.profiles p
    join public.groups g on g.id = p.group_id
   where g.id in (select public.challenge_scope_group_ids())
     and exists (select 1 from public.student_course_groups s
                  where s.user_id = p.id and s.is_main and s.group_id = p.group_id and s.course_id = g.course_id)
     and not exists (select 1 from public.student_course_groups s where s.user_id = p.id and not s.is_main)
     and exists (select 1 from public.xp_events e where e.user_id = p.id and starts_with(e.reason, 'challenge_'))
   order by p.id
   limit 1;
  select g.id, g.course_id into _to_group, _to_course
    from public.groups g
   where g.course_id is not null and g.course_id is distinct from _from_course
     and g.id not in (select public.challenge_scope_group_ids())
     and not exists (select 1 from public.challenge_task_messages m
                      where m.user_id = _u and m.group_id = g.id and m.outcome = 'wrong_group')
   order by g.created_at, g.id
   limit 1;
  if _u is null or _to_group is null then
    raise notice 'course move self-test b: skipped (no challenge-course student with challenge points, or no target group)';
    return;
  end if;
  _old_rating := public.user_group_rating_xp(_u, _from_course);

  begin
    update public.profiles set group_id = _to_group where id = _u;

    if not exists (select 1 from public.student_course_groups
                    where user_id = _u and course_id = _from_course and group_id = _from_group
                      and not is_main and source = 'previous_main') then
      _problems := _problems || 'old course not kept as previous_main'::text;
    end if;
    if (select count(*) from public.student_course_groups where user_id = _u and is_main) <> 1
       or not exists (select 1 from public.student_course_groups
                       where user_id = _u and is_main and course_id = _to_course and group_id = _to_group) then
      _problems := _problems || 'new main row wrong'::text;
    end if;
    if not exists (select 1 from public.enrollments
                    where user_id = _u and course_id = _to_course and enrolled_at = now()) then
      _problems := _problems || 'new enrollment not dated now()'::text;
    end if;
    if public.user_group_rating_xp(_u, _to_course) is distinct from coalesce((
         select sum(e.amount)::int from public.xp_events e
          where e.user_id = _u
            and ((e.reason = 'lesson_complete' and exists (
                   select 1 from public.lessons l join public.modules m on m.id = l.module_id
                    where l.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id = _to_course))
              or (e.reason in ('homework_submit', 'homework_high_score') and exists (
                   select 1 from public.homework_assignments a join public.modules m on m.id = a.module_id
                    where a.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id = _to_course)))), 0) then
      _problems := _problems || format('new course rating is not fresh (%s)', public.user_group_rating_xp(_u, _to_course));
    end if;
    if public.user_group_rating_xp(_u, _from_course) is distinct from _old_rating then
      _problems := _problems || 'old course rating changed'::text;
    end if;
    if not exists (select 1 from public.admin_actions
                    where action = 'cross_course_move' and target_user_id = _u and created_at = now()) then
      _problems := _problems || 'no cross_course_move audit row'::text;
    end if;

    raise exception 'mcm_selftest_sentinel';
  exception when others then
    if sqlerrm <> 'mcm_selftest_sentinel' then
      raise exception 'course move self-test b: the test move failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  if cardinality(_problems) > 0 then
    raise exception 'course move self-test b failed: %', array_to_string(_problems, '; ');
  end if;
  if (select group_id from public.profiles where id = _u) is distinct from _from_group then
    raise exception 'course move self-test b: the test move was not rolled back';
  end if;
  raise notice 'course move self-test b: passed (user %, % -> %)', _u, _from_course, _to_course;
end
$selftest$;
