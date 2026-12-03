-- Retire the previous launches' teachers and close their courses for homework (owner decisions, 2026-12-03).
--
-- WHY. Teachers assigned in two courses got confused when grading. Only «AI CREATORS CHALLENGE 7.0» and «CLAUDE STUDIO»
-- keep teacher assignments. Live on 2026-12-03 only «AI CREATORS 5.0» (2 groups) and «AI CREATORS CHALLENGE 6.0»
-- (3 groups) had any: 12 rows across groups.teacher_id (5) and group_teachers (7).
--
-- WHAT THIS DOES
--   1. Removes those 12 assignment rows, pinned exactly (fail closed on any drift). groups.teacher_id is cleared first:
--      trg_sync_primary_group_teacher (AFTER UPDATE OF teacher_id, live body verified) then deletes that group's
--      PRIMARY junction row itself and inserts nothing for a NULL teacher, so the following delete of the remaining
--      group_teachers rows (the co-teachers) never fights it. 7.0 / CLAUDE STUDIO assignments are asserted unchanged.
--      Rano (@Rano_suvonqulovna) loses only her 1-GURUH PRE 5.0 co-teacher row and keeps AC CHALLENGE 7.0 | 1-GURUH.
--   2. Feruza (@peluja_ai), Gulhayo (@gulhayoaxtamovna), Nigora (@nigorakm) hold ONLY 'teacher': it becomes an explicit
--      'student' (what the admin panel's change-role teacher -> student meant before dual roles; admin_change_role now
--      ADDS a role between student and teacher, so it is not called). Resolved by telegram_username with an exact-count
--      assertion; aborts if any of them (or Guli) is assigned to a 7.0 / CLAUDE STUDIO group. Guli (@guli_aistudio) has
--      no role rows (an implicit student): only her assignments go.
--   3. platform_settings.teacher_room.rooms loses 'kuratorlar_6' (the «KURATORLAR 6.0» daily stats). kuratorlar_7 and
--      kuratorlar_7_claude are kept byte for byte. rooms stays an ARRAY, which is what keeps it gone: both
--      teacher-room/room.ts roomsFromConfig() and teacher_room_watchdog() fall back to the legacy top-level
--      chat_id / course_ids (= kuratorlar_6) only when rooms is NOT an array, so the watchdog stops expecting it too.
--   4. Watchdog hygiene for the closed courses. The bot and submit-homework now refuse homework of an unpublished course
--      (_shared/course-closed.ts). Two detectors would otherwise read that as an outage:
--        teacherless_homework_health(): its `pending` and `ev` legs counted submissions of ANY course, so the 2 ungraded
--          6.0 submissions (now teacherless) would alarm at once. Both legs now skip a submission whose task's course or
--          whose group's course is unpublished (the `flagged` leg already required c.published).
--        hw_dm_health_stats().uncaptured_24h: a media post in the student's own homework topic with no pending post /
--          submission. A refused closed-course post is exactly that, and the GitHub verifier fails above 3 (6.0 had ~6
--          posts a day). It now counts only groups of published courses, like its stalest/misconfigured legs.
--      Both are patched from the LIVE definitions (md5-pinned, def and body), each anchor replaced exactly once, marker
--      /* closed courses */, replay = skip. Owner, ACL and SECURITY DEFINER are asserted unchanged.
--   5. Self-test (rolled back by a sentinel): a no_teacher event for a 6.0 submission does not move the `ev` count, the
--      same event for a 7.0 submission does. teacherless_homework_health() is LANGUAGE sql STABLE and takes no lock.
--
-- Heal history: none needed; the 2 ungraded 6.0 (and 5 ungraded 5.0) submissions stay as they are and can still be
-- graded by an admin. Audit: admin_actions rows teacher_assignment_removed / role_changed / teacher_room_removed /
-- old_course_teachers_retired. Kill-switch for the homework refusal: publish the course again.
-- The whole file is one statement batch (the deploy runs it as one query = one transaction): any ABORT rolls all back.
-- Executed end-to-end in PGlite against the md5-asserted live bodies:
--   supabase/functions/_watchdogs/testing/retire-old-course-check.ts

-- ── 1 + 2. assignments and roles ──
do $retire$
declare
  _c7 constant uuid := 'a13b606e-11d3-47e5-a2ff-6815790f7311';  -- AI CREATORS CHALLENGE 7.0
  _cs constant uuid := '36e79750-6dd6-4f1d-ac6f-c74c7237ec86';  -- CLAUDE STUDIO
  _keep_before text;
  _keep_after text;
  _cur int;
  _diff int;
  _n_people int;
  _p record;
  _roles text[];
  _bad text;
  _r record;
  _removed int := 0;
  _changed int := 0;
begin
  -- The live assignment rows of every group outside 7.0 / CLAUDE STUDIO, 2026-12-03.
  create temporary table _expected (group_id uuid, teacher_id uuid, src text, is_primary boolean) on commit drop;
  insert into _expected values
    ('35f246e4-edd5-4fc3-9a81-cbef3cb2b0b9', '5c28bd03-dd66-471c-8e95-1a71e4f47171', 'groups', null),   -- 1-GURUH PRE 5.0 -> Feruza
    ('35f246e4-edd5-4fc3-9a81-cbef3cb2b0b9', '5c28bd03-dd66-471c-8e95-1a71e4f47171', 'junction', true),
    ('35f246e4-edd5-4fc3-9a81-cbef3cb2b0b9', '4a09af9e-ab51-4a2c-b94d-d44060bec987', 'junction', false), -- Rano, co-teacher
    ('6eea7030-6b68-4f00-8e0f-9d07b193e0dd', 'd6b4b8bc-c858-4e39-a905-558f72c2a388', 'groups', null),   -- 1-GURUH VIP 5.0 -> Guli
    ('6eea7030-6b68-4f00-8e0f-9d07b193e0dd', 'd6b4b8bc-c858-4e39-a905-558f72c2a388', 'junction', true),
    ('c092a0db-b55f-4fa7-8548-befad285037b', '1a44c5d4-1f24-461d-b52b-9d9d297f168f', 'groups', null),   -- AC CHALLENGE | 2-GURUH -> Gulhayo
    ('c092a0db-b55f-4fa7-8548-befad285037b', '1a44c5d4-1f24-461d-b52b-9d9d297f168f', 'junction', true),
    ('3a7ebea8-80eb-4b64-a282-471a0fa12ef4', '1a44c5d4-1f24-461d-b52b-9d9d297f168f', 'groups', null),   -- AC CHALLENGE | 3-GURUH -> Gulhayo
    ('3a7ebea8-80eb-4b64-a282-471a0fa12ef4', '1a44c5d4-1f24-461d-b52b-9d9d297f168f', 'junction', true),
    ('3a7ebea8-80eb-4b64-a282-471a0fa12ef4', '5c28bd03-dd66-471c-8e95-1a71e4f47171', 'junction', false), -- Feruza, co-teacher
    ('93e8e7b0-275c-47a9-a97d-ff28e26c8f5b', '7df60301-d7fe-4f27-beed-85f44917e773', 'groups', null),   -- AC CHALLENGE | 4-GURUH -> Nigora
    ('93e8e7b0-275c-47a9-a97d-ff28e26c8f5b', '7df60301-d7fe-4f27-beed-85f44917e773', 'junction', true);

  create temporary table _current on commit drop as
    select g.id as group_id, g.teacher_id, 'groups'::text as src, null::boolean as is_primary
      from public.groups g
     where g.teacher_id is not null and g.course_id is distinct from _c7 and g.course_id is distinct from _cs
    union all
    select gt.group_id, gt.teacher_id, 'junction', gt.is_primary
      from public.group_teachers gt join public.groups g on g.id = gt.group_id
     where g.course_id is distinct from _c7 and g.course_id is distinct from _cs;

  -- The people, by telegram_username (exact count).
  create temporary table _people on commit drop as
    select p.id, lower(p.telegram_username) as uname from public.profiles p
     where lower(p.telegram_username) in ('peluja_ai', 'gulhayoaxtamovna', 'nigorakm', 'guli_aistudio');
  select count(*) into _n_people from _people;
  if _n_people <> 4 or (select count(distinct uname) from _people) <> 4 then
    raise exception 'ABORT: expected exactly 4 profiles (peluja_ai, gulhayoaxtamovna, nigorakm, guli_aistudio), found %', _n_people;
  end if;
  if exists (select 1 from _people pp
              where (pp.uname = 'peluja_ai' and pp.id <> '5c28bd03-dd66-471c-8e95-1a71e4f47171')
                 or (pp.uname = 'gulhayoaxtamovna' and pp.id <> '1a44c5d4-1f24-461d-b52b-9d9d297f168f')
                 or (pp.uname = 'nigorakm' and pp.id <> '7df60301-d7fe-4f27-beed-85f44917e773')
                 or (pp.uname = 'guli_aistudio' and pp.id <> 'd6b4b8bc-c858-4e39-a905-558f72c2a388')) then
    raise exception 'ABORT: a username resolves to another profile than the one reviewed on 2026-12-03';
  end if;

  -- None of them may teach a 7.0 / CLAUDE STUDIO group (they would lose it with the role).
  select string_agg(pp.uname || ' -> ' || g.name, ', ') into _bad
    from _people pp
    join public.groups g on g.course_id in (_c7, _cs)
   where g.teacher_id = pp.id
      or exists (select 1 from public.group_teachers gt where gt.group_id = g.id and gt.teacher_id = pp.id);
  if _bad is not null then
    raise exception 'ABORT: assigned to a 7.0 / CLAUDE STUDIO group: % — refusing to change roles', _bad;
  end if;

  -- What must survive untouched.
  select coalesce(string_agg(x, ',' order by x), '') into _keep_before from (
    select g.id::text || ':P:' || g.teacher_id::text as x from public.groups g where g.course_id in (_c7, _cs) and g.teacher_id is not null
    union all
    select gt.group_id::text || ':J:' || gt.teacher_id::text || ':' || gt.is_primary::text
      from public.group_teachers gt join public.groups g on g.id = gt.group_id where g.course_id in (_c7, _cs)) k;

  select count(*) into _cur from _current;
  if _cur = 0 then
    raise notice 'old-course assignments already removed (replay) — skipped';
  else
    select count(*) into _diff from (
      (select group_id, teacher_id, src, is_primary from _current except all select * from _expected)
      union all
      (select * from _expected except all select group_id, teacher_id, src, is_primary from _current)) d;
    if _diff <> 0 or _cur <> 12 then
      raise exception 'ABORT: old-course teacher assignments drifted since 2026-12-03 (found %, % differing) — regenerate', _cur, _diff;
    end if;

    for _r in select c.*, g.name as group_name, co.title as course_title, p.telegram_username
                from _current c join public.groups g on g.id = c.group_id
                left join public.courses co on co.id = g.course_id
                left join public.profiles p on p.id = c.teacher_id loop
      insert into public.admin_actions (actor_user_id, action, target_user_id, target_resource_type, target_resource_id, details)
      values (null, 'teacher_assignment_removed', _r.teacher_id, 'group', _r.group_id, jsonb_build_object(
        'group_name', _r.group_name, 'course', _r.course_title, 'teacher_username', _r.telegram_username,
        'row', case when _r.src = 'groups' then 'groups.teacher_id' else 'group_teachers' end,
        'is_primary', _r.is_primary, 'migration', '20261203063946', 'reason', 'owner 2026-12-03: only 7.0 and CLAUDE STUDIO keep teachers'));
      _removed := _removed + 1;
    end loop;

    -- primary first: the sync trigger removes the primary junction row itself (and inserts nothing for NULL)
    update public.groups g set teacher_id = null
     where g.teacher_id is not null and g.course_id is distinct from _c7 and g.course_id is distinct from _cs;
    delete from public.group_teachers gt using public.groups g
     where g.id = gt.group_id and g.course_id is distinct from _c7 and g.course_id is distinct from _cs;

    if exists (select 1 from public.groups g where g.teacher_id is not null and g.course_id is distinct from _c7 and g.course_id is distinct from _cs)
       or exists (select 1 from public.group_teachers gt join public.groups g on g.id = gt.group_id
                   where g.course_id is distinct from _c7 and g.course_id is distinct from _cs) then
      raise exception 'ABORT: old-course assignments still present after the delete';
    end if;
  end if;

  select coalesce(string_agg(x, ',' order by x), '') into _keep_after from (
    select g.id::text || ':P:' || g.teacher_id::text as x from public.groups g where g.course_id in (_c7, _cs) and g.teacher_id is not null
    union all
    select gt.group_id::text || ':J:' || gt.teacher_id::text || ':' || gt.is_primary::text
      from public.group_teachers gt join public.groups g on g.id = gt.group_id where g.course_id in (_c7, _cs)) k;
  if _keep_after is distinct from _keep_before or _keep_after = '' then
    raise exception 'ABORT: 7.0 / CLAUDE STUDIO assignments changed (or are empty) — refusing';
  end if;
  if not exists (select 1 from public.groups where id = 'a6b7be75-6a78-4abf-aca8-dea41d911702' and teacher_id = '4a09af9e-ab51-4a2c-b94d-d44060bec987') then
    raise exception 'ABORT: Rano no longer teaches AC CHALLENGE 7.0 | 1-GURUH';
  end if;

  -- Afterwards the four teach no group at all.
  if exists (select 1 from _people pp where exists (select 1 from public.groups g where g.teacher_id = pp.id)
                                         or exists (select 1 from public.group_teachers gt where gt.teacher_id = pp.id)) then
    raise exception 'ABORT: a retired teacher is still assigned to a group';
  end if;

  -- Roles: 'teacher' only -> an explicit 'student'. Replay: already 'student' only -> skip. Anything else: drift.
  for _p in select * from _people where uname <> 'guli_aistudio' order by uname loop
    select coalesce(array_agg(role::text order by role::text), '{}') into _roles from public.user_roles where user_id = _p.id;
    if _roles = array['teacher'] then
      delete from public.user_roles where user_id = _p.id and role = 'teacher'::app_role;
      insert into public.user_roles (user_id, role) values (_p.id, 'student'::app_role) on conflict (user_id, role) do nothing;
      insert into public.admin_actions (actor_user_id, action, target_user_id, target_resource_type, target_resource_id, details)
      values (null, 'role_changed', _p.id, 'user', _p.id, jsonb_build_object(
        'from', 'teacher', 'to', 'student', 'telegram_username', _p.uname, 'migration', '20261203063946',
        'reason', 'owner 2026-12-03: previous launches'' teachers retired'));
      _changed := _changed + 1;
    elsif _roles = array['student'] then
      raise notice '% is already a student (replay) — skipped', _p.uname;
    else
      raise exception 'ABORT: % holds roles % (expected exactly teacher) — refusing', _p.uname, _roles;
    end if;
  end loop;

  if _removed > 0 or _changed > 0 then
    insert into public.admin_actions (actor_user_id, action, target_resource_type, details)
    values (null, 'old_course_teachers_retired', 'migration', jsonb_build_object(
      'migration', '20261203063946', 'assignments_removed', _removed, 'roles_changed', _changed));
  end if;
  raise notice 'retire: % assignment row(s) removed, % role(s) changed', _removed, _changed;
end
$retire$;

-- ── 3. «KURATORLAR 6.0» daily stats off ──
do $room$
declare
  _cfg jsonb;
  _keys text[];
  _new jsonb;
  _kept_before jsonb;
begin
  select value into _cfg from public.platform_settings where key = 'teacher_room' for update;
  if _cfg is null or jsonb_typeof(_cfg->'rooms') is distinct from 'array' then
    raise exception 'ABORT: platform_settings.teacher_room.rooms is not an array (the legacy shape IS kuratorlar_6) — refusing';
  end if;
  _keys := array(select x->>'key' from jsonb_array_elements(_cfg->'rooms') with ordinality t(x, o) order by o);
  if not ('kuratorlar_6' = any(_keys)) then
    raise notice 'teacher_room: kuratorlar_6 already removed (replay) — skipped';
    return;
  end if;
  if _keys is distinct from array['kuratorlar_6', 'kuratorlar_7', 'kuratorlar_7_claude'] then
    raise exception 'ABORT: teacher_room.rooms drifted since 2026-12-03: % — refusing', _keys;
  end if;
  _kept_before := (select jsonb_agg(x order by o) from jsonb_array_elements(_cfg->'rooms') with ordinality t(x, o)
                    where x->>'key' <> 'kuratorlar_6');
  _new := jsonb_set(_cfg, '{rooms}', _kept_before);
  update public.platform_settings set value = _new, updated_at = now() where key = 'teacher_room';
  if (select value->'rooms' from public.platform_settings where key = 'teacher_room') is distinct from _kept_before
     or jsonb_array_length(_kept_before) <> 2 then
    raise exception 'ABORT: teacher_room rooms not as intended after the update';
  end if;
  insert into public.admin_actions (actor_user_id, action, target_resource_type, details)
  values (null, 'teacher_room_removed', 'platform_settings', jsonb_build_object(
    'room', 'kuratorlar_6', 'removed', (select x from jsonb_array_elements(_cfg->'rooms') x where x->>'key' = 'kuratorlar_6'),
    'kept', to_jsonb(array['kuratorlar_7', 'kuratorlar_7_claude']), 'migration', '20261203063946'));
end
$room$;

-- ── 4. detectors ignore closed courses (md5-pinned patches of the live bodies) ──
do $patch$
declare
  _old_p constant text :=
    E'                      where r.user_id = hs.user_id and r.role in (''teacher'', ''admin'', ''superadmin''))\n' ||
    E'  ),\n' ||
    E'  ev as (\n';
  _new_p constant text :=
    E'                      where r.user_id = hs.user_id and r.role in (''teacher'', ''admin'', ''superadmin''))\n' ||
    E'      /* closed courses */ -- 20261203063946: homework of a closed (unpublished) course waits for nobody: no new\n' ||
    E'      -- homework is accepted there and its teachers were taken off (5.0, 6.0). Its task''s course or its group''s\n' ||
    E'      -- course closed = not counted. The groups leg already requires c.published.\n' ||
    E'      and not exists (select 1 from public.homework_assignments ha\n' ||
    E'                      join public.modules m on m.id = ha.module_id\n' ||
    E'                      join public.courses c on c.id = m.course_id\n' ||
    E'                      where ha.id = hs.assignment_id and c.published = false)\n' ||
    E'      and not exists (select 1 from public.groups g2\n' ||
    E'                      join public.courses c2 on c2.id = g2.course_id\n' ||
    E'                      where g2.id = public.homework_group_for_submission(hs.id) and c2.published = false)\n' ||
    E'  ),\n' ||
    E'  ev as (\n';
  _old_e constant text :=
    E'                        and (r.user_id = a.actor_user_id or r.user_id::text = a.details->>''student_id''))\n' ||
    E'  ),\n' ||
    E'  agg as (\n';
  _new_e constant text :=
    E'                        and (r.user_id = a.actor_user_id or r.user_id::text = a.details->>''student_id''))\n' ||
    E'      /* closed courses */ -- the same rule for the no_teacher / no_group events (both senders name the submission)\n' ||
    E'      and not exists (select 1 from public.homework_submissions hs3\n' ||
    E'                      join public.homework_assignments ha3 on ha3.id = hs3.assignment_id\n' ||
    E'                      join public.modules m3 on m3.id = ha3.module_id\n' ||
    E'                      left join public.groups g3 on g3.id = public.homework_group_for_submission(hs3.id)\n' ||
    E'                      join public.courses c3 on c3.id = m3.course_id or c3.id = g3.course_id\n' ||
    E'                      where hs3.id = a.target_resource_id and c3.published = false)\n' ||
    E'  ),\n' ||
    E'  agg as (\n';
  _old_u constant text :=
    E'  where w.update_type = ''message''\n';
  _new_u constant text :=
    E'  join courses c on c.id = g.course_id and c.published /* closed courses */ -- 20261203063946: a closed course refuses\n' ||
    E'  -- posts by design (admin_actions homework_refused_course_closed); only a running course can lose a capture.\n' ||
    E'  where w.update_type = ''message''\n';
  _t record;
  _src text; _def text; _new text; _acl text; _owner oid; _secdef boolean;
  _i int; _n int;
begin
  for _t in
    select * from (values
      ('public.teacherless_homework_health()', '5f7f8aba355a6dfc6306c4c628d7623a', '8c90be8204a2ee289295773595390a2f',
       array[_old_p, _old_e], array[_new_p, _new_e]),
      ('public.hw_dm_health_stats()',          '92e001618d5fdcd0a58d66ca7c83cd44', '997ca71c84c529c10c12c8a879ea3a57',
       array[_old_u], array[_new_u])
    ) v(fn, pin_body, pin_def, olds, news)
  loop
    select prosrc, coalesce(array_to_string(proacl, ','), ''), proowner, prosecdef
      into _src, _acl, _owner, _secdef from pg_proc where oid = _t.fn::regprocedure;
    if position('/* closed courses */' in coalesce(_src, '')) > 0 then
      raise notice '% already patched (replay) — skipped', _t.fn;
      continue;
    end if;
    _def := pg_get_functiondef(_t.fn::regprocedure);
    if md5(_src) is distinct from _t.pin_body or md5(_def) is distinct from _t.pin_def then
      raise exception 'ABORT: % changed since it was reviewed (2026-12-03; body md5 %, def md5 %) — regenerate from the live definition',
        _t.fn, md5(_src), md5(_def);
    end if;
    _new := _def;
    for _i in 1 .. array_length(_t.olds, 1) loop
      _n := (length(_new) - length(replace(_new, _t.olds[_i], ''))) / length(_t.olds[_i]);
      if _n <> 1 then
        raise exception 'ABORT: % anchor % matched % time(s), expected 1', _t.fn, _i, _n;
      end if;
      _new := replace(_new, _t.olds[_i], _t.news[_i]);
    end loop;
    execute _new;  -- CREATE OR REPLACE: owner, grants and SECURITY DEFINER are kept
    if pg_get_functiondef(_t.fn::regprocedure) is distinct from _new then
      raise exception 'ABORT: % stored definition differs from what was executed', _t.fn;
    end if;
    if (select coalesce(array_to_string(proacl, ','), '') from pg_proc where oid = _t.fn::regprocedure) is distinct from _acl
       or (select proowner from pg_proc where oid = _t.fn::regprocedure) is distinct from _owner
       or (select prosecdef from pg_proc where oid = _t.fn::regprocedure) is distinct from _secdef then
      raise exception 'ABORT: % owner, ACL or SECURITY DEFINER changed', _t.fn;
    end if;
  end loop;
end
$patch$;

-- ── 5. self-test (read-only; the probe events are rolled back by a sentinel) ──
do $selftest$
declare
  _h jsonb;
  _s jsonb;
  _base int;
  _closed_sub record;
  _open_sub record;
  _after_closed int;
  _after_open int;
begin
  _h := public.teacherless_homework_health();
  if _h is null or not (_h ? 'pending' and _h ? 'no_teacher_events_24h' and _h ? 'alarm') then
    raise exception 'ABORT: teacherless_homework_health() report is malformed: %', coalesce(_h::text, 'NULL');
  end if;
  _s := public.hw_dm_health_stats();
  if _s is null or not (_s ? 'uncaptured_24h') then
    raise exception 'ABORT: hw_dm_health_stats() report is malformed';
  end if;

  -- a non-staff submitter's submission in 6.0 (closed) and in 7.0 (open, routed to a published group)
  select hs.id, hs.user_id into _closed_sub from public.homework_submissions hs
    join public.homework_assignments ha on ha.id = hs.assignment_id join public.modules m on m.id = ha.module_id
   where m.course_id = 'f502f631-2104-4834-b6c2-702cd3080e27'
     and not exists (select 1 from public.user_roles r where r.user_id = hs.user_id and r.role in ('teacher', 'admin', 'superadmin'))
   limit 1;
  select hs.id, hs.user_id into _open_sub from public.homework_submissions hs
    join public.homework_assignments ha on ha.id = hs.assignment_id join public.modules m on m.id = ha.module_id
   where m.course_id = 'a13b606e-11d3-47e5-a2ff-6815790f7311'
     and not exists (select 1 from public.user_roles r where r.user_id = hs.user_id and r.role in ('teacher', 'admin', 'superadmin'))
     and exists (select 1 from public.groups g join public.courses c on c.id = g.course_id
                  where g.id = public.homework_group_for_submission(hs.id) and c.published)
   limit 1;
  if _closed_sub.id is null or _open_sub.id is null then
    raise notice 'self-test: no 6.0 / 7.0 probe submission — events probe skipped';
    return;
  end if;

  begin
    _base := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
    insert into public.admin_actions (actor_user_id, action, target_resource_type, target_resource_id, details)
    values (_closed_sub.user_id, 'homework_submission_dm_sent', 'homework_submission', _closed_sub.id,
            jsonb_build_object('reason', 'no_teacher', 'student_id', _closed_sub.user_id, 'self_test', true));
    _after_closed := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
    insert into public.admin_actions (actor_user_id, action, target_resource_type, target_resource_id, details)
    values (_open_sub.user_id, 'homework_submission_dm_sent', 'homework_submission', _open_sub.id,
            jsonb_build_object('reason', 'no_teacher', 'student_id', _open_sub.user_id, 'self_test', true));
    _after_open := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
    raise exception 'closed_course_selftest_sentinel';
  exception when others then
    if sqlerrm <> 'closed_course_selftest_sentinel' then raise; end if;
  end;
  if _after_closed <> _base or _after_open <> _base + 1 then
    raise exception 'ABORT: self-test: no_teacher events base % -> closed-course % (want %) -> open-course % (want %)',
      _base, _after_closed, _base, _after_open, _base + 1;
  end if;
  raise notice 'self-test passed: a 6.0 event is ignored, a 7.0 event counts (base %)', _base;
end
$selftest$;
