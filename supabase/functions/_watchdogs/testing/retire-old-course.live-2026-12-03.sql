-- LIVE pg_get_functiondef, byte for byte, 2026-12-03 (md5-asserted by retire-old-course-check.ts): teacherless_homework_health,
-- hw_dm_health_stats, sync_primary_group_teacher, start_homework_resubmission. Do not edit.
CREATE OR REPLACE FUNCTION public.teacherless_homework_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with teachers as (
    -- Every teacher of every group: primary UNION co-teachers, the set both enqueue paths fan out to.
    select g.id as group_id, g.teacher_id from public.groups g where g.teacher_id is not null
    union
    select gt.group_id, gt.teacher_id from public.group_teachers gt
  ),
  grp as (
    select g.id,
           exists (select 1 from teachers t where t.group_id = g.id) as has_teacher,
           -- Reachable = the drainer's and the bot's own send condition: a telegram_id, notifications on.
           exists (select 1 from teachers t
                   join public.profiles tp on tp.id = t.teacher_id
                   where t.group_id = g.id
                     and tp.telegram_id is not null
                     and tp.notifications_enabled is not false) as has_reachable_teacher
    from public.groups g
  ),
  flagged as (
    select g.id as group_id, g.name, c.title as course,
           case when gr.has_teacher then 'unreachable_teacher' else 'no_teacher' end as kind,
           s.students
    from public.groups g
    join public.courses c on c.id = g.course_id and c.published
    join grp gr on gr.id = g.id
    cross join lateral (
      select count(*)::int as students
      from public.profiles p
      where (p.group_id = g.id or exists (select 1 from public.student_course_groups s where s.user_id = p.id and s.group_id = g.id and not s.is_main)) /* multi-course PR2 */ and p.archived_at is null and p.status = 'active'
        and not exists (select 1 from public.user_roles r
                        where r.user_id = p.id and r.role in ('teacher', 'admin', 'superadmin'))
    ) s
    where not gr.has_reachable_teacher and s.students > 0
  ),
  pending as (
    select hs.id, public.homework_group_for_submission(hs.id) as group_id,
           extract(epoch from (now() - hs.submitted_at)) / 3600.0 as age_h
    from public.homework_submissions hs
    join public.profiles p on p.id = hs.user_id and p.archived_at is null and p.status = 'active'
    left join grp gr on gr.id = public.homework_group_for_submission(hs.id)
    where (hs.score is null or hs.score_is_stale)
      and hs.submitted_at > now() - interval '7 days'
      and coalesce(gr.has_reachable_teacher, false) = false
      -- Staff are not students (20260930083000): the groups leg's teacher/admin/superadmin
      -- exclusion, so a staff account's own test submission cannot raise the alarm.
      and not exists (select 1 from public.user_roles r
                      where r.user_id = hs.user_id and r.role in ('teacher', 'admin', 'superadmin'))
  ),
  ev as (
    select count(*) filter (where a.details->>'reason' = 'no_teacher')::int as no_teacher,
           count(*) filter (where a.details->>'reason' = 'no_group')::int as no_group
    from public.admin_actions a
    where a.action = 'homework_submission_dm_sent'
      and a.created_at > now() - interval '24 hours'
      and a.details->>'reason' in ('no_teacher', 'no_group')
      -- ...and not a staff account's own submission (20260930083000). Both senders set
      -- actor_user_id and details.student_id to the submitter; either one being staff excludes it.
      and not exists (select 1 from public.user_roles r
                      where r.role in ('teacher', 'admin', 'superadmin')
                        and (r.user_id = a.actor_user_id or r.user_id::text = a.details->>'student_id'))
  ),
  agg as (
    select
      (select count(*)::int from flagged) as groups_n,
      (select count(*)::int from flagged where kind = 'no_teacher') as no_teacher_n,
      (select count(*)::int from flagged where kind = 'unreachable_teacher') as unreachable_n,
      (select coalesce(jsonb_agg(jsonb_build_object('group_id', f.group_id, 'name', f.name,
                                                    'course', f.course, 'students', f.students,
                                                    'kind', f.kind)
                                 order by f.course, f.name, f.group_id), '[]'::jsonb)
         from flagged f) as groups,
      (select count(*)::int from pending) as pend_n,
      (select floor(max(age_h))::int from pending) as oldest_h,
      (select count(*)::int from pending where age_h >= 24) as over24,
      (select count(*)::int from pending where age_h >= 48) as over48,
      (select count(*)::int from pending where group_id is null) as no_group_n,
      -- What the alert is ABOUT: one key per affected group and leg. A key that was not in the last
      -- delivered alert means news (a new group, homework arriving in a group); a key disappearing is
      -- good news and stays silent until everything clears.
      (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (
         select 'a:' || f.group_id::text || ':' || f.kind as k from flagged f
         union
         select 'b:' || coalesce(pd.group_id::text, 'none') from pending pd
       ) ks) as keys
  )
  select jsonb_build_object(
    'alarm', agg.groups_n > 0 or agg.pend_n > 0 or ev.no_teacher > 0 or ev.no_group > 0,
    'teacherless_groups', agg.groups_n,
    'no_teacher_groups', agg.no_teacher_n,
    'unreachable_teacher_groups', agg.unreachable_n,
    'groups', agg.groups,
    'pending', agg.pend_n,
    'pending_oldest_hours', agg.oldest_h,
    'pending_over_24h', agg.over24,
    'pending_over_48h', agg.over48,
    'pending_no_group', agg.no_group_n,
    -- 0 none, 1 fresh (< 24 h), 2 approaching the 48 h backfill horizon, 3 past it.
    'pending_stage', case when agg.pend_n = 0 then 0
                          when agg.oldest_h >= 48 then 3
                          when agg.oldest_h >= 24 then 2
                          else 1 end,
    'no_teacher_events_24h', ev.no_teacher,
    'no_group_events_24h', ev.no_group,
    'keys', agg.keys,
    'window', '7 days',
    'checked_at', now())
  from agg, ev
$function$
;

CREATE OR REPLACE FUNCTION public.hw_dm_health_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _unsent_overdue int;
  _drainer_age_sec int;
  _errors_24h int;
  _resurrected_24h int;
  _fallback_24h int;
  _uncaptured_24h int;
  _stalest_capture_days int;
  _misconfigured_groups int;
  _miniapp_enqueue_failed_24h int;
  _miniapp_submit_failed_24h int;
  _stale_watchdogs int;
  _stale_watchdog_names text;
  _telegram_send_broken_24h int;
  _voice_dm_failed_24h int;
  _cross_course_pending int;
  _cross_chat_captures int;
begin
  select count(*) into _unsent_overdue from homework_teacher_dm_queue
   where sent_at is null and scheduled_for < now() - interval '15 minutes';

  /* bounded cron history */ -- 20261202182756: only the newest 20000 runs (~25 h). A full scan of
  -- cron.job_run_details (1.7 GB, never purged) took 12 s and broke the 8 s API timeout from 2026-11-09.
  select coalesce(extract(epoch from now() - max(r.start_time))::int, 999999) into _drainer_age_sec
  from (select d.jobid, d.status, d.start_time from cron.job_run_details d order by d.runid desc limit 20000) r
  join cron.job j on j.jobid = r.jobid
  where j.jobname = 'notify-homework-submission-every-minute' and r.status = 'succeeded';

  select count(*) into _errors_24h from homework_teacher_dm_queue
   where error is not null
     and error not like 'teacher_no_longer%'
     and error not like 'notifications_disabled%'
     and error not like '%_e2e_test%'
     and coalesce(sent_at, created_at) > now() - interval '24 hours';

  select count(*) into _resurrected_24h from homework_teacher_dm_queue
   where assignment_title like '%(tiklandi)%' and created_at > now() - interval '24 hours';

  select count(*) into _fallback_24h from homework_teacher_dm_queue
   where error = 'sql_fallback_delivery' and sent_at > now() - interval '24 hours';

  select count(*) into _uncaptured_24h
  from webhook_inbox w
  join profiles p on p.telegram_id = w.from_user_id
  join groups g on (p.group_id = g.id or exists (select 1 from public.student_course_groups s where s.user_id = p.id and s.group_id = g.id and not s.is_main)) /* multi-course PR3b */
               and g.homework_topic_id = w.message_thread_id
               and g.homework_topic_url ilike '%/c/' || regexp_replace(w.chat_id::text, '^-100', '') || '/%'
  where w.update_type = 'message'
    and w.received_at between now() - interval '24 hours' and now() - interval '20 minutes'
    and (w.raw_update->'message' ? 'photo' or w.raw_update->'message' ? 'video' or w.raw_update->'message' ? 'document')
    and not exists (select 1 from user_roles r where r.user_id = p.id and r.role in ('teacher','admin','superadmin'))
    and not exists (select 1 from hw_pending_posts hp
                     where hp.telegram_chat_id = w.chat_id
                       and (hp.first_message_id = w.message_id or hp.media::text like '%/' || w.message_id || '"%'))
    and not exists (select 1 from homework_submissions hs
                     where hs.user_id = p.id
                       and (hs.telegram_message_id = w.message_id or hs.media::text like '%/' || w.message_id || '"%'))
    and not exists (select 1 from hw_pending_posts hp2
                     where hp2.user_id = p.id
                       and hp2.created_at between w.received_at - interval '15 minutes' and w.received_at + interval '4 hours')
    and not exists (select 1 from homework_submissions hs2
                     where hs2.user_id = p.id
                       and hs2.submitted_at between w.received_at - interval '15 minutes' and w.received_at + interval '4 hours');

  select coalesce(max(days), 0)::int into _stalest_capture_days from (
    select extract(day from now() - max(hs.submitted_at))::int as days
    from groups g
    join courses c on c.id = g.course_id and c.published
    join profiles p on (p.group_id = g.id or exists (select 1 from public.student_course_groups s where s.user_id = p.id and s.group_id = g.id and not s.is_main)) /* multi-course PR3b */
    join homework_submissions hs on hs.user_id = p.id and hs.source = 'telegram_topic'
      -- multi-course PR3b: a student with a secondary course counts each submission only for ITS group
      and (not exists (select 1 from public.student_course_groups s2 where s2.user_id = p.id and not s2.is_main)
           or public.homework_group_for_submission(hs.id) = g.id)
    group by g.id
  ) t;

  -- U13: active-course groups with real students but broken homework-topic wiring.
  select count(*) into _misconfigured_groups
  from groups g
  join courses c on c.id = g.course_id and c.published
  where (g.homework_topic_url is null or g.homework_topic_id is null)
    and (select count(*) from profiles p where p.group_id = g.id and p.archived_at is null and p.status = 'active') >= 3;

  -- Item 4 (2026-08-18 review fix, class E): a miniapp submit-homework call whose teacher-DM
  -- enqueue step threw (class A bug, now fixed) never creates a homework_teacher_dm_queue row —
  -- nothing for the queue-based metrics above to count. The only trace is the admin_actions health
  -- signal submit-homework writes on every failure. reconcile_teacher_dm_queue() (widened above,
  -- class D) self-heals these from homework_submissions on its next 15-min run regardless, but this
  -- count makes a SUSTAINED failure rate visible to the daily verifier before it's needed to.
  select count(*) into _miniapp_enqueue_failed_24h from admin_actions
   where action = 'miniapp_homework_submit_failed'
     and details->>'reason' = 'notify_enqueue_failed'
     and created_at > now() - interval '24 hours';

  -- Broader signal: any miniapp submission attempt that failed for any reason (auth, validation,
  -- write failure, ...) — general miniapp-path health, not specific to the notification leg.
  select count(*) into _miniapp_submit_failed_24h from admin_actions
   where action = 'miniapp_homework_submit_failed'
     and created_at > now() - interval '24 hours';

  -- Reliability-hardening P0-2 (a): watchdog LIVENESS. Every watchdog on the '<name>_watchdog_state'
  -- naming convention (9 today) ends its run by upserting that row with checked_at = now(). The
  -- slowest of the 9 runs DAILY, so a checked_at older than 25h means that watchdog's cron stopped
  -- firing, or the function errored before its final state upsert. If pg_cron/pg_net itself died, ALL
  -- of them go stale together — and none can report it, because they're the thing that's dead.
  -- Surfaced here so the out-of-band GitHub verifier (which runs on GitHub's servers, not pg_cron)
  -- fails and emails the owner. (25h = daily cadence + ~2h margin: at the 03:25 UTC verify time a
  -- healthy daily watchdog's last run was ~21-23h ago; a missed cycle shows ~45h. Counts EXISTING
  -- stale rows — a row that never existed is a never-deployed watchdog, caught at migration self-test,
  -- not a liveness lapse. Watchdogs NOT on this key convention are not covered; a follow-up could
  -- standardize them onto '<name>_watchdog_state' so liveness coverage becomes total.)
  -- The checked_at cast is on untrusted jsonb text: guard it so one malformed row degrades THIS
  -- signal (and still fails loud: >0 trips the verifier) instead of 500-ing the whole health endpoint
  -- and losing the other 12 fields. Today every one of the 9 rows is written with now() (always valid).
  begin
    select count(*), coalesce(string_agg(replace(key, '_watchdog_state', ''), ', ' order by key), '')
      into _stale_watchdogs, _stale_watchdog_names
    from app_settings
    where key like '%\_watchdog\_state'
      and coalesce((value->>'checked_at')::timestamptz, 'epoch'::timestamptz) < now() - interval '25 hours';
  exception when others then
    _stale_watchdogs := 1;                              -- fail loud (>0), don't crash the endpoint
    _stale_watchdog_names := 'checked_at_cast_error';   -- the name disambiguates from a real staleness
  end;

  -- Reliability-hardening P0-2 (b): "Telegram itself is failing" proxy. Non-recipient (transient/
  -- content) telegram_send_failed only — recipient-class misses (~70% never pressed Start) are
  -- EXPECTED reach and excluded. Baseline is ~0 (0 over the trailing 7d in prod). The in-DB
  -- grade_delivery_watchdog also counts this, but it DMs admins over Telegram — useless when Telegram
  -- is the thing that's broken. Routing the same signal through this endpoint puts it on GitHub email,
  -- the one alarm channel that survives a Telegram outage.
  select count(*) into _telegram_send_broken_24h from admin_actions
   where action = 'telegram_send_failed'
     and coalesce((details->>'recipient_error')::boolean, false) = false
     and created_at > now() - interval '24 hours';

  -- Teacher VOICE feedback that did not reach a student who CAN be reached (20260926235000). Both
  -- voice senders write their own row: telegram-bot-webhook (bot grading and the Mini App voice
  -- bridge) -> grade_voice_delivery_failed; notify-grade-voice (in-app recording) ->
  -- grade_voice_dm_failed. Recipient-class misses (blocked the bot, never pressed Start, voice
  -- messages restricted) are EXPECTED reach and excluded. A row with no classification is counted,
  -- so an unknown failure is never hidden. No boolean cast: a malformed value is counted instead of
  -- failing the whole endpoint. Baseline 0 (2 failures ever, both 2026-08-18, of 192 voice notes).
  -- Reported only: the GitHub verifier logs this field but does not assert on it.
  select count(*) into _voice_dm_failed_24h from admin_actions
   where action in ('grade_voice_delivery_failed', 'grade_voice_dm_failed')
     and (details->>'recipient_error') is distinct from 'true'
     and created_at > now() - interval '24 hours';

  -- Cross-course homework (20260930181010): waiting work whose task belongs to another course than the
  -- student's current group (a move carried it to the new group's teachers), and work captured in the
  -- Telegram chat of a group of another course. Both are 0 by design; cross_course_watchdog() DMs the
  -- admins. -1 = the check itself failed: fail loud (!= 0), never 500 the whole endpoint.
  begin
    select case when coalesce(h->>'cross_course_pending', '') ~ '^[0-9]{1,9}$'
                then (h->>'cross_course_pending')::int else -1 end,
           case when coalesce(h->>'cross_chat_captures', '') ~ '^[0-9]{1,9}$'
                then (h->>'cross_chat_captures')::int else -1 end
      into _cross_course_pending, _cross_chat_captures
      from (select public.cross_course_health() as h) x;
  exception when others then
    _cross_course_pending := -1;
    _cross_chat_captures := -1;
  end;

  return jsonb_build_object(
    'unsent_overdue', _unsent_overdue,
    'drainer_age_sec', _drainer_age_sec,
    'errors_24h', _errors_24h,
    'resurrected_24h', _resurrected_24h,
    'fallback_24h', _fallback_24h,
    'uncaptured_24h', _uncaptured_24h,
    'stalest_capture_days', _stalest_capture_days,
    'misconfigured_groups', _misconfigured_groups,
    'miniapp_enqueue_failed_24h', _miniapp_enqueue_failed_24h,
    'miniapp_submit_failed_24h', _miniapp_submit_failed_24h,
    'stale_watchdogs', _stale_watchdogs,
    'stale_watchdog_names', _stale_watchdog_names,
    'telegram_send_broken_24h', _telegram_send_broken_24h,
    'voice_dm_failed_24h', _voice_dm_failed_24h,
    'cross_course_pending', _cross_course_pending,
    'cross_chat_captures', _cross_chat_captures,
    'checked_at', now()
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.sync_primary_group_teacher()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'UPDATE' and new.teacher_id is distinct from old.teacher_id and old.teacher_id is not null then
    delete from public.group_teachers
     where group_id = new.id and teacher_id = old.teacher_id and is_primary = true;
  end if;
  if new.teacher_id is not null then
    insert into public.group_teachers (group_id, teacher_id, is_primary, created_by)
    values (new.id, new.teacher_id, true, auth.uid())
    on conflict (group_id, teacher_id) do update set is_primary = true;
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.start_homework_resubmission(p_submission_id uuid)
 RETURNS homework_submissions
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_row public.homework_submissions;
  v_caller uuid := auth.uid();
  v_role text := auth.role();
  v_snapshot jsonb;
BEGIN
  SELECT * INTO v_row FROM public.homework_submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'submission_not_found';
  END IF;

  IF v_role IS DISTINCT FROM 'service_role' THEN
    IF v_caller IS NULL THEN
      RAISE EXCEPTION 'not_authenticated';
    END IF;
    -- Allowed: the student themselves, an admin/superadmin, or a teacher who
    -- teaches the student's group. A teacher NOT assigned to the group is denied.
    IF v_caller <> v_row.user_id
       AND NOT public.has_role(v_caller, 'admin'::app_role)
       AND NOT public.has_role(v_caller, 'superadmin'::app_role)
       AND NOT (
         public.has_role(v_caller, 'teacher'::app_role)
         AND public.is_group_teacher(public.homework_group_for_submission(v_row.id), v_caller) /* multi-course PR2 */
       ) THEN
      RAISE EXCEPTION 'not_authorized';
    END IF;
  END IF;

  IF v_row.score IS NULL THEN
    UPDATE public.homework_submissions
       SET attempt_number = COALESCE(attempt_number, 1) + 1,
           is_late = false,
           submitted_at = now(),
           updated_at = now(),
           score_is_stale = false
     WHERE id = p_submission_id
     RETURNING * INTO v_row;
    RETURN v_row;
  END IF;

  v_snapshot := jsonb_build_object(
    'attempt_number', v_row.attempt_number,
    'score', v_row.score,
    'score_feedback', v_row.score_feedback,
    'scored_by', v_row.scored_by,
    'scored_at', v_row.scored_at,
    'submitted_at', v_row.submitted_at,
    'telegram_message_url', v_row.telegram_message_url,
    'is_late', v_row.is_late
  );

  UPDATE public.homework_submissions
     SET attempt_number = COALESCE(attempt_number, 1) + 1,
         previous_attempts = COALESCE(previous_attempts, '[]'::jsonb) || v_snapshot,
         score_is_stale = true,
         is_late = false,
         submitted_at = now(),
         updated_at = now()
   WHERE id = p_submission_id
   RETURNING * INTO v_row;

  BEGIN
    INSERT INTO public.progress_audit (table_name, op, user_id, row_id, before, after, db_user)
    VALUES ('homework_submissions', 'RESUBMIT', v_row.user_id, v_row.id, v_snapshot, to_jsonb(v_row), current_user);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  RETURN v_row;
END;
$function$
;
