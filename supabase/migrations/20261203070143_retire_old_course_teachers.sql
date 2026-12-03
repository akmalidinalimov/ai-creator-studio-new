-- Retire the previous launches' teachers and close their courses for homework (owner decisions, 2026-12-03).
--
-- WHY. Teachers assigned in two courses got confused when grading. Only «AI CREATORS CHALLENGE 7.0» and «CLAUDE STUDIO»
-- keep teacher assignments. Live on 2026-12-03 only «AI CREATORS 5.0» (2 groups) and «AI CREATORS CHALLENGE 6.0»
-- (3 groups) had any: 12 rows across groups.teacher_id (5) and group_teachers (7). Both courses are unpublished.
--
-- WHAT THIS DOES
--   1. Removes those 12 assignment rows, pinned exactly (fail closed on any drift, and on any of their groups belonging
--      to a still-published course). groups.teacher_id is cleared first: trg_sync_primary_group_teacher (AFTER UPDATE
--      OF teacher_id, live body verified) then deletes that group's PRIMARY junction row itself and inserts nothing for
--      a NULL teacher, so the following delete of the remaining group_teachers rows (the co-teachers) never fights it.
--      7.0 / CLAUDE STUDIO assignments are asserted unchanged. Rano (@Rano_suvonqulovna) loses only her 1-GURUH PRE 5.0
--      co-teacher row and keeps AC CHALLENGE 7.0 | 1-GURUH.
--   2. Feruza (@peluja_ai), Gulhayo (@gulhayoaxtamovna), Nigora (@nigorakm) hold ONLY 'teacher': it becomes an explicit
--      'student' ('student' inserted BEFORE 'teacher' is deleted, so nobody is ever role-less mid-way; bot_mode cleared
--      as admin_remove_role does — a no-op today, kept as a guard). admin_change_role is not called: since dual roles it
--      ADDS a role between student and teacher. Resolved by telegram_username with an exact-count assertion; aborts if
--      any of them (or Guli) is assigned to a 7.0 / CLAUDE STUDIO group. Guli (@guli_aistudio) has no role rows (an
--      implicit student): only her assignments go.
--   3. platform_settings.teacher_room.rooms loses 'kuratorlar_6' (the «KURATORLAR 6.0» daily stats). kuratorlar_7 and
--      kuratorlar_7_claude are kept byte for byte. rooms stays an ARRAY, which is what keeps it gone: both
--      teacher-room/room.ts roomsFromConfig() and teacher_room_watchdog() fall back to the legacy top-level
--      chat_id / course_ids (= kuratorlar_6) only when rooms is NOT an array.
--   4. The bot's closed-course sentence in a homework topic is claimed ATOMICALLY (_shared/course-closed.ts
--      claimCourseClosedHint): a partial unique index on notifications_log (user_id, payload->>'bucket') for
--      'hw_course_closed_hint' lets exactly one of an album's N concurrent updates insert its 15-minute bucket.
--   5. start_homework_resubmission() refuses a task of an unpublished course when the STUDENT calls it (the website's
--      "Qayta topshirish" calls it directly, bypassing the edge gates): RAISE 'course_closed', DETAIL = the course title.
--      Staff (teacher / admin / superadmin) and the service role (the bot / edge functions, which refuse it themselves
--      first) are unaffected. This is the DB-invariant layer of the closed-course rule.
--   6. Watchdog hygiene. The bot and submit-homework refuse homework of an unpublished course, so:
--        teacherless_homework_health(): its `pending` and `ev` legs skip a submission whose GROUP's course is
--          unpublished (its task's course only when it has no group): coalesce(group_published, task_published) = false.
--          A cross-course submission sitting in a published group stays counted. The `flagged` leg already required
--          c.published.
--        hw_dm_health_stats().uncaptured_24h: a refused closed-course post is a media post with no pending post /
--          submission, and the GitHub verifier fails above 3 (6.0 had ~6 posts a day). It now counts only groups of
--          published courses, like its stalest/misconfigured legs.
--   Every patch starts from the LIVE definition (md5-pinned, def and body), replaces each anchor exactly once, carries
--   the marker /* closed courses */ (replay = skip), and asserts owner, ACL and SECURITY DEFINER unchanged.
--   7. Self-test, robust to live traffic and fail closed:
--        the pending leg's report keys name no group of an unpublished course;
--        a no_teacher event for a closed-course submission does not move `ev`, one for an open-course submission does
--          (each probe rolled back by a sentinel; live events only ever ADD within this transaction's fixed window, so
--          the probe's effect is bounded from both sides and the check is retried until it is unambiguous);
--        start_homework_resubmission(), called as the closed submission's own student (JWT claims set inside a
--          rolled-back block), raises course_closed BEFORE writing anything.
--
-- Heal history: none needed; the 2 ungraded 6.0 (and 5 ungraded 5.0) submissions stay as they are and can still be
-- graded by an admin. Audit: admin_actions rows teacher_assignment_removed / role_changed / teacher_room_removed /
-- old_course_teachers_retired. Kill-switch for the homework refusal: publish the course again.
-- The deploy runs the whole file as one query = one transaction: any ABORT rolls everything back.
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

  -- Only a finished (unpublished) course's groups are retired: a still-published course keeps its teachers.
  select string_agg(distinct g.name || ' (' || c.title || ')', ', ') into _bad
    from _current cur join public.groups g on g.id = cur.group_id join public.courses c on c.id = g.course_id
   where c.published is distinct from false;
  if _bad is not null then
    raise exception 'ABORT: group(s) to retire belong to a still-published course: % — refusing', _bad;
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
        'is_primary', _r.is_primary, 'migration', '20261203070143', 'reason', 'owner 2026-12-03: only 7.0 and CLAUDE STUDIO keep teachers'));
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
      insert into public.user_roles (user_id, role) values (_p.id, 'student'::app_role) on conflict (user_id, role) do nothing;
      delete from public.user_roles where user_id = _p.id and role = 'teacher'::app_role;
      update public.profiles set bot_mode = null where id = _p.id and bot_mode is not null;  -- as admin_remove_role does
      insert into public.admin_actions (actor_user_id, action, target_user_id, target_resource_type, target_resource_id, details)
      values (null, 'role_changed', _p.id, 'user', _p.id, jsonb_build_object(
        'from', 'teacher', 'to', 'student', 'telegram_username', _p.uname, 'migration', '20261203070143',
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
      'migration', '20261203070143', 'assignments_removed', _removed, 'roles_changed', _changed));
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
    'kept', to_jsonb(array['kuratorlar_7', 'kuratorlar_7_claude']), 'migration', '20261203070143'));
end
$room$;

-- ── 4. the closed-course sentence is claimed atomically (one per student per 15-minute bucket) ──
-- The edge functions deploy seconds before this file runs: a racing album in that window could have written two
-- claims for one bucket. Keep the earliest so the unique index can be built (idempotent; the type is new).
delete from public.notifications_log n
 using public.notifications_log o
 where n.notification_type = 'hw_course_closed_hint' and o.notification_type = 'hw_course_closed_hint'
   and n.user_id = o.user_id and n.payload->>'bucket' = o.payload->>'bucket'
   and (o.sent_at, o.id::text) < (n.sent_at, n.id::text);
create unique index if not exists notifications_log_course_closed_hint_bucket
  on public.notifications_log (user_id, (payload->>'bucket'))
  where notification_type = 'hw_course_closed_hint';

-- ── 5 + 6. md5-pinned patches of the live bodies ──
do $patch$
declare
  _old_p constant text :=
    E'                      where r.user_id = hs.user_id and r.role in (''teacher'', ''admin'', ''superadmin''))\n' ||
    E'  ),\n' ||
    E'  ev as (\n';
  _new_p constant text :=
    E'                      where r.user_id = hs.user_id and r.role in (''teacher'', ''admin'', ''superadmin''))\n' ||
    E'      /* closed courses */ -- 20261203070143: homework of a closed (unpublished) course waits for nobody: no new\n' ||
    E'      -- homework is accepted there and its teachers were taken off (5.0, 6.0). The submission''s GROUP decides (its\n' ||
    E'      -- task''s course only when it has no group), so a cross-course submission in a published group stays counted.\n' ||
    E'      and coalesce((select c2.published from public.groups g2\n' ||
    E'                      join public.courses c2 on c2.id = g2.course_id\n' ||
    E'                     where g2.id = public.homework_group_for_submission(hs.id)),\n' ||
    E'                   (select c.published from public.homework_assignments ha\n' ||
    E'                      join public.modules m on m.id = ha.module_id\n' ||
    E'                      join public.courses c on c.id = m.course_id\n' ||
    E'                     where ha.id = hs.assignment_id),\n' ||
    E'                   true)\n' ||
    E'  ),\n' ||
    E'  ev as (\n';
  _old_e constant text :=
    E'                        and (r.user_id = a.actor_user_id or r.user_id::text = a.details->>''student_id''))\n' ||
    E'  ),\n' ||
    E'  agg as (\n';
  _new_e constant text :=
    E'                        and (r.user_id = a.actor_user_id or r.user_id::text = a.details->>''student_id''))\n' ||
    E'      /* closed courses */ -- the same rule for the no_teacher / no_group events (both senders name the submission)\n' ||
    E'      and coalesce((select c3.published from public.homework_submissions hs3\n' ||
    E'                      join public.groups g3 on g3.id = public.homework_group_for_submission(hs3.id)\n' ||
    E'                      join public.courses c3 on c3.id = g3.course_id\n' ||
    E'                     where hs3.id = a.target_resource_id),\n' ||
    E'                   (select c4.published from public.homework_submissions hs4\n' ||
    E'                      join public.homework_assignments ha4 on ha4.id = hs4.assignment_id\n' ||
    E'                      join public.modules m4 on m4.id = ha4.module_id\n' ||
    E'                      join public.courses c4 on c4.id = m4.course_id\n' ||
    E'                     where hs4.id = a.target_resource_id),\n' ||
    E'                   true)\n' ||
    E'  ),\n' ||
    E'  agg as (\n';
  _old_u constant text :=
    E'  where w.update_type = ''message''\n';
  _new_u constant text :=
    E'  join courses c on c.id = g.course_id and c.published /* closed courses */ -- 20261203070143: a closed course refuses\n' ||
    E'  -- posts by design (admin_actions homework_refused_course_closed); only a running course can lose a capture.\n' ||
    E'  where w.update_type = ''message''\n';
  _old_rv constant text :=
    E'  v_snapshot jsonb;\n';
  _new_rv constant text :=
    E'  v_snapshot jsonb;\n' ||
    E'  v_closed_title text; /* closed courses */\n';
  _old_rs constant text :=
    E'  IF v_row.score IS NULL THEN\n';
  _new_rs constant text :=
    E'  /* closed courses */ -- 20261203070143: a task of an unpublished course is closed for homework (owner 2026-12-03).\n' ||
    E'  -- Its student cannot reopen it (the website calls this directly); staff (teacher / admin / superadmin) and the\n' ||
    E'  -- service role (the bot and edge functions, which refuse it themselves first) still can.\n' ||
    E'  IF v_role IS DISTINCT FROM ''service_role''\n' ||
    E'     AND NOT public.has_role(v_caller, ''admin''::app_role)\n' ||
    E'     AND NOT public.has_role(v_caller, ''superadmin''::app_role)\n' ||
    E'     AND NOT public.has_role(v_caller, ''teacher''::app_role) THEN\n' ||
    E'    SELECT c.title INTO v_closed_title\n' ||
    E'      FROM public.homework_assignments ha\n' ||
    E'      JOIN public.modules m ON m.id = ha.module_id\n' ||
    E'      JOIN public.courses c ON c.id = m.course_id\n' ||
    E'     WHERE ha.id = v_row.assignment_id AND c.published = false;\n' ||
    E'    IF FOUND THEN\n' ||
    E'      RAISE EXCEPTION ''course_closed'' USING DETAIL = coalesce(v_closed_title, ''''),\n' ||
    E'        HINT = ''The course has ended: homework for it is no longer accepted.'';\n' ||
    E'    END IF;\n' ||
    E'  END IF;\n' ||
    E'\n' ||
    E'  IF v_row.score IS NULL THEN\n';
  _t record;
  _src text; _def text; _new text; _acl text; _owner oid; _secdef boolean;
  _i int; _n int;
begin
  for _t in
    select * from (values
      ('public.teacherless_homework_health()',          '5f7f8aba355a6dfc6306c4c628d7623a', '8c90be8204a2ee289295773595390a2f',
       array[_old_p, _old_e], array[_new_p, _new_e]),
      ('public.hw_dm_health_stats()',                   '92e001618d5fdcd0a58d66ca7c83cd44', '997ca71c84c529c10c12c8a879ea3a57',
       array[_old_u], array[_new_u]),
      ('public.start_homework_resubmission(uuid)',      'f33c751f965c6ba2daf5c59786b6817a', '81424db01afbf8004d7ec98394c7c598',
       array[_old_rv, _old_rs], array[_new_rv, _new_rs])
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

-- ── 7. self-test (fail closed; every probe rolled back by a sentinel) ──
do $selftest$
declare
  _sentinel constant text := 'closed_course_selftest_sentinel';
  _h jsonb;
  _s jsonb;
  _bad text;
  _would int;
  _closed record;
  _open record;
  _own record;
  _b1 int; _c int; _b2 int; _i int; _ok boolean; _err text;
begin
  _h := public.teacherless_homework_health();
  if _h is null or not (_h ? 'pending' and _h ? 'no_teacher_events_24h' and _h ? 'alarm' and jsonb_typeof(_h->'keys') = 'array') then
    raise exception 'ABORT: teacherless_homework_health() report is malformed: %', coalesce(_h::text, 'NULL');
  end if;
  _s := public.hw_dm_health_stats();
  if _s is null or not (_s ? 'uncaptured_24h') then
    raise exception 'ABORT: hw_dm_health_stats() report is malformed';
  end if;

  -- (a) the pending leg names no group of an unpublished course (exact; live traffic cannot add one: they are refused)
  select string_agg(g.name, ', ') into _bad
    from jsonb_array_elements_text(_h->'keys') k
    join public.groups g on k = 'b:' || g.id::text
    join public.courses c on c.id = g.course_id
   where not c.published;
  if _bad is not null then
    raise exception 'ABORT: self-test: teacherless pending still counts closed-course group(s): %', _bad;
  end if;
  select count(*) into _would from public.homework_submissions hs
    join public.groups g on g.id = public.homework_group_for_submission(hs.id)
    join public.courses c on c.id = g.course_id and not c.published
   where (hs.score is null or hs.score_is_stale) and hs.submitted_at > now() - interval '7 days';
  raise notice 'self-test (a): pending ignores % recent ungraded closed-course submission(s)', _would;

  -- probes: a non-staff submitter's submission whose group's course is closed / published (fail closed if none)
  select hs.id, hs.user_id into _closed from public.homework_submissions hs
    join public.groups g on g.id = public.homework_group_for_submission(hs.id)
    join public.courses c on c.id = g.course_id and not c.published
   where not exists (select 1 from public.user_roles r where r.user_id = hs.user_id and r.role in ('teacher', 'admin', 'superadmin'))
   limit 1;
  select hs.id, hs.user_id into _open from public.homework_submissions hs
    join public.groups g on g.id = public.homework_group_for_submission(hs.id)
    join public.courses c on c.id = g.course_id and c.published
   where not exists (select 1 from public.user_roles r where r.user_id = hs.user_id and r.role in ('teacher', 'admin', 'superadmin'))
   limit 1;
  if _closed.id is null or _open.id is null then
    raise exception 'ABORT: self-test: no closed-course (%) or open-course (%) probe submission', _closed.id, _open.id;
  end if;

  -- (b) a no_teacher event of the closed probe adds NOTHING. Within this transaction the 24 h window is fixed, so live
  --     events only add: c = b1 proves the probe added 0; c > b2 proves it added >= 1. Otherwise retry.
  _ok := false;
  for _i in 1 .. 5 loop
    _b1 := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
    begin
      insert into public.admin_actions (actor_user_id, action, target_resource_type, target_resource_id, details)
      values (_closed.user_id, 'homework_submission_dm_sent', 'homework_submission', _closed.id,
              jsonb_build_object('reason', 'no_teacher', 'student_id', _closed.user_id, 'self_test', true));
      _c := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
      raise exception '%', _sentinel;
    exception when others then
      if sqlerrm <> _sentinel then raise; end if;
    end;
    _b2 := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
    if _c = _b1 then _ok := true; exit; end if;
    if _c > _b2 then
      raise exception 'ABORT: self-test (b): a closed-course event was counted (% -> %, live %)', _b1, _c, _b2;
    end if;
  end loop;
  if not _ok then raise exception 'ABORT: self-test (b): still ambiguous after 5 tries (live traffic)'; end if;

  -- (c) the open probe's event IS counted: c - b2 >= 1 proves it; c = b1 proves it was not.
  _ok := false;
  for _i in 1 .. 5 loop
    _b1 := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
    begin
      insert into public.admin_actions (actor_user_id, action, target_resource_type, target_resource_id, details)
      values (_open.user_id, 'homework_submission_dm_sent', 'homework_submission', _open.id,
              jsonb_build_object('reason', 'no_teacher', 'student_id', _open.user_id, 'self_test', true));
      _c := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
      raise exception '%', _sentinel;
    exception when others then
      if sqlerrm <> _sentinel then raise; end if;
    end;
    _b2 := (public.teacherless_homework_health()->>'no_teacher_events_24h')::int;
    if _c - _b2 >= 1 then _ok := true; exit; end if;
    if _c = _b1 then
      raise exception 'ABORT: self-test (c): an open-course event was NOT counted (% -> %)', _b1, _c;
    end if;
  end loop;
  if not _ok then raise exception 'ABORT: self-test (c): still ambiguous after 5 tries (live traffic)'; end if;

  -- (d) start_homework_resubmission(), as the student of a closed-course task, refuses BEFORE writing anything. The JWT
  --     claims are set inside the block, so its rollback restores them (auth.uid() is NULL again afterwards).
  select hs.id, hs.user_id into _own from public.homework_submissions hs
    join public.homework_assignments ha on ha.id = hs.assignment_id
    join public.modules m on m.id = ha.module_id
    join public.courses c on c.id = m.course_id and not c.published
   where not exists (select 1 from public.user_roles r where r.user_id = hs.user_id and r.role in ('teacher', 'admin', 'superadmin'))
   limit 1;
  if _own.id is null then
    raise exception 'ABORT: self-test (d): no closed-course submission of a student to probe with';
  end if;
  begin
    perform set_config('request.jwt.claims', jsonb_build_object('sub', _own.user_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', _own.user_id::text, true);
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    perform public.start_homework_resubmission(_own.id);
    raise exception 'closed_course_selftest_not_refused';
  exception when others then
    _err := sqlerrm;
  end;
  if _err is distinct from 'course_closed' then
    raise exception 'ABORT: self-test (d): start_homework_resubmission answered % (expected course_closed)', _err;
  end if;
  raise notice 'self-test passed: pending + events ignore closed courses, open ones count, resubmission refused';
end
$selftest$;
