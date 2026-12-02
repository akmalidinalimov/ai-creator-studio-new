-- Minimal schema + the LIVE (2026-12-02) bodies of what 20261202182756 patches. See hw-health-bounded-check.ts.
create role anon; create role authenticated; create role service_role;
create type app_role as enum ('admin', 'teacher', 'student', 'superadmin');
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
create table cron.job_run_details (runid bigserial primary key, jobid bigint, status text, start_time timestamptz,
  end_time timestamptz, return_message text, command text);
create function cron.schedule(p_name text, p_schedule text, p_command text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (p_name, p_schedule, p_command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create function cron.unschedule(p_name text) returns boolean language sql as $$
  delete from cron.job where jobname = p_name returning true $$;
create table platform_settings (key text primary key, value jsonb);
create table app_settings (key text primary key, value jsonb not null, description text, updated_by uuid,
  updated_at timestamptz not null default now());
create table admin_actions (id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text, details jsonb,
  created_at timestamptz default now());
create table courses (id uuid primary key, published boolean);
create table groups (id uuid primary key, course_id uuid, homework_topic_id bigint, homework_topic_url text);
create table profiles (id uuid primary key, group_id uuid, telegram_id bigint, status text default 'active', archived_at timestamptz);
create table student_course_groups (user_id uuid, group_id uuid, is_main boolean);
create table user_roles (user_id uuid, role app_role);
create table webhook_inbox (id bigserial primary key, update_type text, from_user_id bigint, chat_id bigint,
  message_thread_id bigint, message_id bigint, received_at timestamptz, raw_update jsonb);
create table hw_pending_posts (id uuid primary key default gen_random_uuid(), user_id uuid, telegram_chat_id bigint,
  first_message_id bigint, media jsonb, created_at timestamptz default now());
create table homework_submissions (id uuid primary key default gen_random_uuid(), user_id uuid, telegram_message_id bigint,
  media jsonb, submitted_at timestamptz, source text);
create table homework_teacher_dm_queue (id uuid primary key default gen_random_uuid(), sent_at timestamptz,
  scheduled_for timestamptz, error text, created_at timestamptz default now(), assignment_title text);
create table badge_award_queue (id uuid primary key default gen_random_uuid(), sent_at timestamptz, scheduled_for timestamptz,
  attempts int, error text);
create function public.homework_group_for_submission(_sid uuid) returns uuid language sql stable as $$
  select p.group_id from homework_submissions hs join profiles p on p.id = hs.user_id where hs.id = _sid $$;
create function public.cross_course_health() returns jsonb language sql stable as $$
  select '{"cross_course_pending": 0, "cross_chat_captures": 0}'::jsonb $$;
create table ops_calls (purpose text, body jsonb);
create function public.ops_net_post(p_url text, p_body jsonb, p_headers jsonb default '{}'::jsonb, p_purpose text default null,
  p_timeout_ms int default 5000) returns bigint language sql as $$ insert into ops_calls values (p_purpose, p_body); select 1::bigint $$;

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

  select coalesce(extract(epoch from now() - max(r.start_time))::int, 999999) into _drainer_age_sec
  from cron.job_run_details r join cron.job j on j.jobid = r.jobid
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
$function$;

CREATE OR REPLACE FUNCTION public.badge_dm_health_stats()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _overdue_unsent int;
  _oldest_overdue_sec int;
  _errors_pending int;
  _sent_24h int;
  _undeliverable_24h int;
  _drainer_age_sec int;
begin
  select count(*), coalesce(extract(epoch from now() - min(scheduled_for))::int, 0)
    into _overdue_unsent, _oldest_overdue_sec
  from public.badge_award_queue
  where sent_at is null and scheduled_for < now() - interval '30 minutes' and coalesce(attempts,0) < 5;

  select count(*) into _errors_pending
  from public.badge_award_queue where sent_at is null and error is not null;

  -- Genuine sends only (error IS NULL). Skips ('skip:%') and failures (error set) excluded.
  select count(*) into _sent_24h
  from public.badge_award_queue where sent_at > now() - interval '24 hours' and error is null;

  select count(*) into _undeliverable_24h
  from public.badge_award_queue
  where sent_at > now() - interval '24 hours' and error is not null and error not like 'skip:%';

  -- Freshness of the every-minute drainer cron (if it dies, badges stop flowing silently).
  select coalesce(extract(epoch from now() - max(r.start_time))::int, 999999) into _drainer_age_sec
  from cron.job_run_details r join cron.job j on j.jobid = r.jobid
  where j.jobname = 'notify-badge-award-every-minute' and r.status = 'succeeded';

  return jsonb_build_object(
    'overdue_unsent', _overdue_unsent,
    'oldest_overdue_sec', _oldest_overdue_sec,
    'errors_pending', _errors_pending,
    'sent_24h', _sent_24h,
    'undeliverable_24h', _undeliverable_24h,
    'drainer_age_sec', _drainer_age_sec,
    'checked_at', now()
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.recent_cron_failures()
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'cron'
AS $function$
  select count(*)::int
  from cron.job_run_details d
  where d.start_time > now() - interval '90 minutes'
    and d.status <> 'succeeded'
$function$;
