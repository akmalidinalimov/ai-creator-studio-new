-- Heal the Barno twin (2026-12-03): one teacher, two accounts. Pinned to two profile ids; fail closed on any drift.
-- Needs 20261203080703_username_twin_detector.sql (username_twin_pairs / resolve_telegram_usernames, used by the
-- post-check below).
--
-- EVIDENCE (prod, read 2026-12-03):
--   * Barno is ONE Telegram user, 5254716648; renamed @A_Barnoshka -> @AI_Barno on 2026-11-30 14:50 UTC
--     (webhook_inbox.from_username). Nobody else has used @AI_Barno.
--   * A 9343a836… — the bot's account: telegram_id 5254716648, 'A_Barnoshka', role teacher, group_id NULL, teaches
--     NOTHING (retired from 6.0); 104 graded submissions, 271 xp_events (4390 XP), 1 enrollment.
--   * B e9d6b783… — created 2026-12-01 04:57 by admin-create-students from the username alone (an admin's teacher add,
--     target_group_id = 3-GURUH). telegram_id NULL, role teacher, group_id NULL, PRIMARY teacher of 7.0 3-GURUH
--     (groups.teacher_id + the junction row the trigger mirrors). B never graded, acted or enrolled. It collected what
--     the system attributes to a group's primary teacher: 36 xp_events / 747 XP (27 teacher_impact + 9 teacher_answer —
--     not "all teacher_impact"), 118 anonymous-admin group posts (group_message_events.profile_id) and 39 homework DMs
--     that could never be delivered (homework_teacher_dm_queue: sent_at set, error notifications_disabled_or_no_telegram;
--     all still ungraded).
--   * A reference scan of every uuid column in public found B ONLY in the 14 places listed in _allowed below (5.6 s).
--
-- WHAT THIS DOES
--   a. assignments: groups.teacher_id B -> A. trg_sync_primary_group_teacher (live body verified) deletes the (G, B,
--      primary) junction row and inserts (G, A, primary) itself.
--   b. B: telegram_username released FIRST (unique index), roles deleted, status 'archived' + archived_at (what the admin
--      UI's archive does), bot_mode / active_teacher_group_id cleared. Then A.telegram_username = 'AI_Barno' and
--      A.active_teacher_group_id = the group. B's auth user stays; admin-create-students now refuses to re-adopt an
--      archived account through an email collision (B's placeholder email tg-ai_barno@telegram.local still exists).
--   c. XP. xp_events is unique per (user_id, ref_key) — NOT globally. Both reasons pay "the group's teacher" keyed on the
--      WORK, not the teacher: teacher_impact = award_xp(teacher, 'timpact:mod:<student>:<module>') from the
--      nudge_module_celebrations INSERT trigger (no reconciler re-derives it); teacher_answer is paid by
--      teacher_engagement_xp_candidates(), which skips a ref ANY user already holds. So B's events MOVE to A (UPDATE
--      user_id): A then holds every key, a re-fire of the trigger is a no-op for her and the candidates skip them ->
--      no double award, no loss. A ref A already held (0 today) would be the same award twice: B's copy is deleted
--      instead. user_xp is rebuilt from the ledger for A (4390 + 747 today) and set to 0 for B: award_xp only ADDS and
--      reconcile_all_xp only rebuilds totals when it inserts, so nothing else would correct them. Both are then
--      drift-free, which is what reconcile_all_xp's rebuild and xp_award_integrity_watchdog compare. A and B have no
--      group_id (asserted), so no group board changes (user_group_rating_xp lists group members only). xp_events is
--      locked against inserts for the few seconds of the heal so an award racing the move cannot land on B.
--   d. history: B's anonymous-admin posts -> A (attributed to the group's primary teacher by design; with B role-less
--      they would otherwise count as a student's chatter); B's DM queue rows -> A, as delivered. Moving them keeps
--      reconcile_teacher_dm_queue quiet: a row for (submission, A) created after the submission exists, so neither its
--      re-open nor its insert pass fires — no burst of ~39 "(tiklandi)" DMs at once. The ungraded work is in her bot
--      queue; the owner tells her.
--   e. B's own trail stays (audit rows, a 3-day streak, the streak_3 badge A already holds, its alert queue rows).
--   f. audit: teacher_assignment_moved, role_changed, username_twin_healed (with every count).
-- The deploy runs this file as one transaction: any ABORT rolls it back (the detector file before it stays applied).
-- Executed end-to-end in PGlite against md5-asserted live bodies: supabase/functions/_watchdogs/testing/username-twin-check.ts

do $heal$
declare
  _a   constant uuid   := '9343a836-a805-4118-a2f7-573244a1c11d';  -- Barno, the bot's account (holds the telegram_id)
  _b   constant uuid   := 'e9d6b783-81a8-4655-97c8-2085aec051aa';  -- the username-only twin of 2026-12-01
  _g   constant uuid   := '4e98ee6b-f682-4c7c-a0a0-67f2e63d6700';  -- AC CHALLENGE 7.0 | 3-GURUH
  _tg  constant bigint := 5254716648;
  _mig constant text   := '20261203080704';
  -- Every place B may appear, reviewed on 2026-12-03. Anything else (a grade, an enrollment, a question it answered…)
  -- means B is no longer the empty shell described above: abort and regenerate.
  _allowed constant text[] := array[
    'profiles.id', 'user_roles.user_id', 'groups.teacher_id', 'group_teachers.teacher_id', 'xp_events.user_id',
    'user_xp.user_id', 'group_message_events.profile_id', 'homework_teacher_dm_queue.teacher_id',
    'admin_actions.target_user_id', 'streaks.user_id', 'user_badges.user_id', 'badge_award_queue.user_id',
    'new_student_alert_queue.profile_id', 'profiles_guard_snapshot.user_id'];
  _pa record;
  _pb record;
  _c record;
  _n bigint;
  _refs jsonb := '{}'::jsonb;
  _bad text;
  _xp_n int; _xp_sum int;
  _a_sum int; _a_total int; _b_total int;
  _dup_n int; _dup_sum int; _mv_n int; _mv_sum int;
  _gme_n int; _dm_n int; _roles_n int;
begin
  if exists (select 1 from public.admin_actions where action = 'username_twin_healed' and details->>'migration' = _mig) then
    raise notice 'username twin already healed (replay) — skipped';
    return;
  end if;
  -- never queue behind a long lock on a hot table: fail fast and retry the deploy instead
  perform set_config('lock_timeout', '10s', true);

  -- ── identity, exactly as reviewed ──
  select id, telegram_id, telegram_username::text as uname, archived_at, status::text as status, group_id into _pa
    from public.profiles where id = _a;
  select id, telegram_id, telegram_username::text as uname, archived_at, status::text as status, group_id into _pb
    from public.profiles where id = _b;
  if _pa.id is null or _pa.telegram_id is distinct from _tg or _pa.uname is distinct from 'A_Barnoshka'
     or _pa.archived_at is not null or _pa.status is distinct from 'active' or _pa.group_id is not null then
    raise exception 'ABORT: profile A % drifted since 2026-12-03 (%) — regenerate', _a, row_to_json(_pa);
  end if;
  if _pb.id is null or _pb.telegram_id is not null or _pb.uname is distinct from 'AI_Barno'
     or _pb.archived_at is not null or _pb.status is distinct from 'active' or _pb.group_id is not null then
    raise exception 'ABORT: profile B % drifted since 2026-12-03 (%) — regenerate', _b, row_to_json(_pb);
  end if;
  if not exists (select 1 from public.webhook_inbox where from_user_id = _tg and lower(from_username) = 'ai_barno') then
    raise exception 'ABORT: webhook_inbox no longer shows Telegram user % as @AI_Barno', _tg;
  end if;
  if exists (select 1 from public.webhook_inbox
              where lower(from_username) = 'ai_barno' and from_user_id is distinct from _tg
                and received_at > timestamptz '2026-11-01 00:00+00') then
    raise exception 'ABORT: another Telegram user has used @AI_Barno — it is not hers alone';
  end if;
  if (select coalesce(string_agg(role::text, ',' order by role::text), '') from public.user_roles where user_id = _a) <> 'teacher'
     or (select coalesce(string_agg(role::text, ',' order by role::text), '') from public.user_roles where user_id = _b) <> 'teacher' then
    raise exception 'ABORT: the roles of A or B changed since 2026-12-03 (both were exactly teacher)';
  end if;
  if exists (select 1 from public.groups where teacher_id = _a) or exists (select 1 from public.group_teachers where teacher_id = _a) then
    raise exception 'ABORT: A teaches a group now — someone fixed it by hand; review before healing';
  end if;
  if (select coalesce(string_agg(id::text, ','), '') from public.groups where teacher_id = _b) <> _g::text
     or (select coalesce(string_agg(group_id::text || ':' || is_primary::text, ','), '') from public.group_teachers
          where teacher_id = _b) <> _g::text || ':true' then
    raise exception 'ABORT: B''s assignments drifted (expected exactly the primary of 7.0 3-GURUH)';
  end if;

  -- ── every reference to B (each uuid column of every public table) ──
  for _c in
    select c.relname::text as t, a.attname::text as col
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
       and a.attnum > 0 and not a.attisdropped and a.atttypid = 'uuid'::regtype
     order by 1, 2
  loop
    execute format('select count(*) from public.%I where %I = $1', _c.t, _c.col) into _n using _b;
    if _n > 0 then
      _refs := _refs || jsonb_build_object(_c.t || '.' || _c.col, _n);
    end if;
  end loop;
  select string_agg(k || '=' || (_refs ->> k), ', ' order by k) into _bad
    from jsonb_object_keys(_refs) k where not (k = any (_allowed));
  if _bad is not null then
    raise exception 'ABORT: profile B is referenced where the 2026-12-03 review did not expect it: % — regenerate', _bad;
  end if;

  -- ── what will move, checked before anything is written ──
  -- from here to the commit no award can land on (or leave) B unseen: xp_events takes no inserts (reads go on)
  lock table public.xp_events in share row exclusive mode;
  select count(*), coalesce(sum(amount), 0) into _xp_n, _xp_sum from public.xp_events where user_id = _b;
  if _xp_n < 36 or _xp_n > 400 then
    raise exception 'ABORT: B has % xp_events (36 on 2026-12-03) — regenerate', _xp_n;
  end if;
  if exists (select 1 from public.xp_events where user_id = _b
              and not ((reason = 'teacher_impact' and ref_key like 'timpact:mod:%' and amount = 25)
                    or (reason = 'teacher_answer' and ref_key like 'tanswer:%' and amount = 8))) then
    raise exception 'ABORT: B holds an xp_event other than teacher_impact / teacher_answer — regenerate';
  end if;
  select coalesce(sum(amount), 0) into _a_sum from public.xp_events where user_id = _a;
  select total_xp into _a_total from public.user_xp where user_id = _a;
  select total_xp into _b_total from public.user_xp where user_id = _b;
  if _a_total is distinct from _a_sum or coalesce(_b_total, 0) <> _xp_sum then
    raise exception 'ABORT: user_xp is not the ledger sum before the heal (A % vs %, B % vs %)', _a_total, _a_sum, _b_total, _xp_sum;
  end if;
  if exists (select 1 from public.group_message_events where profile_id = _b
              and (is_anon_admin is not true or group_id is distinct from _g)) then
    raise exception 'ABORT: B has a group post that is not an anonymous-admin post in 3-GURUH — regenerate';
  end if;
  if exists (select 1 from public.homework_teacher_dm_queue where teacher_id = _b and group_id is distinct from _g) then
    raise exception 'ABORT: B has a homework DM row outside 3-GURUH — regenerate';
  end if;
  if exists (select 1 from public.homework_teacher_dm_queue q
               join public.homework_teacher_dm_queue qa on qa.submission_id = q.submission_id and qa.teacher_id = _a
              where q.teacher_id = _b) then
    raise exception 'ABORT: A already has a homework DM row for one of B''s submissions — regenerate';
  end if;

  -- ── a. the assignment: groups.teacher_id B -> A; the trigger moves the primary junction row ──
  update public.groups set teacher_id = _a where id = _g and teacher_id = _b;
  if (select teacher_id from public.groups where id = _g) is distinct from _a
     or (select count(*) from public.group_teachers where group_id = _g and teacher_id = _a and is_primary) <> 1
     or exists (select 1 from public.group_teachers where teacher_id = _b) then
    raise exception 'ABORT: the assignment did not move (trg_sync_primary_group_teacher changed?)';
  end if;

  -- ── b. B released and neutralised FIRST (the username is unique), then A takes the name ──
  update public.profiles
     set telegram_username = null, status = 'archived', archived_at = now(), active_teacher_group_id = null, bot_mode = null
   where id = _b;
  delete from public.user_roles where user_id = _b;
  get diagnostics _roles_n = row_count;
  update public.profiles set telegram_username = 'AI_Barno', active_teacher_group_id = _g where id = _a;

  -- ── c. XP: a ref A already holds is the same award twice (B's copy goes); the rest moves ──
  with d as (
    delete from public.xp_events e
     where e.user_id = _b
       and exists (select 1 from public.xp_events x where x.user_id = _a and x.ref_key = e.ref_key)
    returning e.amount)
  select count(*), coalesce(sum(amount), 0) into _dup_n, _dup_sum from d;
  with m as (update public.xp_events set user_id = _a where user_id = _b returning amount)
  select count(*), coalesce(sum(amount), 0) into _mv_n, _mv_sum from m;
  insert into public.user_xp (user_id, total_xp, level, updated_at)
  select _a, s.t, public.xp_level_for(s.t), now()
    from (select coalesce(sum(amount), 0)::int as t from public.xp_events where user_id = _a) s
  on conflict (user_id) do update set total_xp = excluded.total_xp, level = excluded.level, updated_at = now();
  update public.user_xp set total_xp = 0, level = public.xp_level_for(0), updated_at = now() where user_id = _b;

  if _mv_n + _dup_n <> _xp_n or _mv_sum + _dup_sum <> _xp_sum or exists (select 1 from public.xp_events where user_id = _b) then
    raise exception 'ABORT: XP not conserved (moved %/%, duplicates %/%, of %/%)', _mv_n, _mv_sum, _dup_n, _dup_sum, _xp_n, _xp_sum;
  end if;
  if (select total_xp from public.user_xp where user_id = _a) <> _a_sum + _mv_sum then
    raise exception 'ABORT: A''s total is not her old ledger plus the moved events';
  end if;
  if exists (select 1 from public.user_xp x where x.user_id in (_a, _b)
              and x.total_xp <> coalesce((select sum(amount) from public.xp_events e where e.user_id = x.user_id), 0)) then
    raise exception 'ABORT: user_xp drifts from the ledger after the heal';
  end if;

  -- ── d. history: anonymous-admin posts and the undeliverable homework DMs follow the teacher ──
  update public.group_message_events set profile_id = _a where profile_id = _b;
  get diagnostics _gme_n = row_count;
  update public.homework_teacher_dm_queue set teacher_id = _a where teacher_id = _b;
  get diagnostics _dm_n = row_count;

  -- ── the result ──
  if (select telegram_username from public.profiles where id = _a) is distinct from 'AI_Barno'
     or (select telegram_id from public.profiles where id = _a) is distinct from _tg
     or exists (select 1 from public.user_roles where user_id = _b)
     or exists (select 1 from public.profiles where id = _b and (telegram_username is not null or archived_at is null))
     or exists (select 1 from public.username_twin_pairs(90) t where t.a_id = _a or t.b_id = _b)
     or (select r.holder_id from public.resolve_telegram_usernames(array['AI_Barno']) r) is distinct from _a then
    raise exception 'ABORT: the heal did not leave one account';
  end if;

  -- ── f. audit ──
  insert into public.admin_actions (actor_user_id, action, target_user_id, target_resource_type, target_resource_id, details)
  values
    (null, 'teacher_assignment_moved', _a, 'group', _g, jsonb_build_object(
      'from', _b, 'to', _a, 'row', 'groups.teacher_id (+ trigger-mirrored group_teachers)', 'is_primary', true,
      'migration', _mig, 'reason', 'username twin: B was created from @AI_Barno while A still carried @A_Barnoshka')),
    (null, 'role_changed', _b, 'user', _b, jsonb_build_object(
      'from', 'teacher', 'to', null, 'roles_removed', _roles_n, 'archived', true, 'migration', _mig,
      'reason', 'username twin of ' || _a::text || ' archived')),
    (null, 'username_twin_healed', _a, 'profile', _a, jsonb_build_object(
      'migration', _mig, 'a', _a, 'b', _b, 'group', _g, 'telegram_id', _tg, 'username', 'AI_Barno',
      'previous_username', 'A_Barnoshka', 'b_references', _refs,
      'xp_moved', _mv_n, 'xp_moved_amount', _mv_sum, 'xp_duplicates_dropped', _dup_n, 'xp_duplicates_amount', _dup_sum,
      'a_total_before', _a_sum, 'a_total_after', _a_sum + _mv_sum,
      'group_posts_moved', _gme_n, 'dm_rows_moved', _dm_n, 'roles_removed', _roles_n, 'at', now()));
end $heal$;
