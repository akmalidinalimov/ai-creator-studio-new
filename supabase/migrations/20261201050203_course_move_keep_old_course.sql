-- Moving a student to another course (owner, 2026-11-29: "As an admin, I should be able to easily move students from
-- one course to another course without any problem … all of the ratings need to be renewed, reset, and start from a
-- fresh and new course"; then: "students should be able to keep both of the courses").
--
-- Before: a move between courses was refused unless an admin explicitly overrode it AND nothing waited for a grade in
-- the old course, because the old course's homework followed the student's CURRENT group. Since multi-course PR 1–4
-- (#328–#334) a homework belongs to the student's group IN THE TASK'S COURSE (homework_group_for_submission), so the
-- old course can simply stay as a SECOND course and its work stays with its own teacher.
--
-- 1. scg_mirror_main_group (trigger on profiles.group_id): a move to ANOTHER course used to rewrite the main row into
--    the new course, dropping the old one. Now the old main row is kept as a secondary row (is_main = false,
--    source 'previous_main'): lessons, ungraded homework and the bot's course screens of the old course keep working.
--    A move inside one course, a placement and a cleared group behave exactly as before.
-- 2. profiles_course_move_guard: a MOVE between courses is no longer refused (the old course stays, so its waiting
--    homework stays with its teacher); it is still audited ('cross_course_move'). A PLACEMENT (a student with no group,
--    or a group without a course) with waiting homework of another course is still refused: there is no old row to
--    keep, so that work would land on the new group's teacher.
-- 3. user_group_rating_xp_all / user_group_rating_xp_since_all: the new course's rating starts at 0 (the prior-course
--    floor, 20260929192010). One exception let challenge_* points earned before the student joined count in ANY
--    course; they now count only in a challenge-scope course (challenge_scope_group_ids: Challenge 6.0 today), so a
--    6.0 student moved to 7.0 starts 7.0 at zero. Checked on 2026-12-01: no existing student's rating changes
--    (0 rows), and the self-test below asserts exactly that.
--
-- Live bodies md5-pinned (prosrc, 2026-12-01), each pattern asserted to match exactly once, marker
-- /* multi-course move */ (a replay skips a patched body). CREATE OR REPLACE keeps owner, grants, SECURITY DEFINER.
-- No backfill: no cross-course move happened since student_course_groups exists (0 'cross_course_move' rows).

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
  _changed int;
  _checked int;
begin
  -- Self-test input: every student-course rating as it is BEFORE the rating patch (read-only).
  create temp table mcm_rating_before on commit drop as
    select s.user_id, s.course_id, public.user_group_rating_xp(s.user_id, s.course_id) as xp
      from public.student_course_groups s;

  -- 1. keep the old course as a second course on a move between courses
  _log := _log || to_jsonb(pg_temp.mcm_patch('public.scg_mirror_main_group()'::regprocedure,
    'ea573afe3a12b6069cb754aadbf1186c',
    array['(delete from public\.student_course_groups where user_id = new\.id and course_id = _course and not is_main;\n)'],
    array[E'\\1    /* multi-course move */ -- a move to ANOTHER course keeps the old course as a second course (owner 2026-11-29)\n'
          E'    update public.student_course_groups set is_main = false, source = ''previous_main'', updated_at = now()\n'
          E'     where user_id = new.id and is_main and course_id <> _course;\n'],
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
    array[E'when starts_with(e.reason, ''challenge_'') then not exists (  /* multi-course move */ -- only a challenge course keeps them\n'
          E'                     select 1 from public.groups g\n'
          E'                     where g.course_id = _course_id and g.id in (select public.challenge_scope_group_ids()))'],
    array[1]));
  _log := _log || to_jsonb(pg_temp.mcm_patch('public.user_group_rating_xp_since_all(uuid,uuid,timestamp with time zone)'::regprocedure,
    '43373335885ff0b91fffa6e0da6b4836',
    array['when starts_with\(e\.reason, ''challenge_''\) then false'],
    array[E'when starts_with(e.reason, ''challenge_'') then not exists (  /* multi-course move */ -- only a challenge course keeps them\n'
          E'                     select 1 from public.groups g\n'
          E'                     where g.course_id = _course_id and g.id in (select public.challenge_scope_group_ids()))'],
    array[1]));

  -- Self-test (read-only): no existing student's rating may change.
  select count(*), count(*) filter (where b.xp is distinct from public.user_group_rating_xp(b.user_id, b.course_id))
    into _checked, _changed
    from mcm_rating_before b;
  if _changed > 0 then
    raise exception 'course move: % of % ratings would change — refusing', _changed, _checked;
  end if;

  raise notice 'course move patch: % (ratings checked: %, changed: 0)', _log, _checked;
end
$patch$;
