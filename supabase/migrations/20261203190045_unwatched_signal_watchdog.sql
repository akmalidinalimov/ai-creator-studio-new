-- Unwatched failure signals: a failure that is RECORDED but never ALERTED is now impossible to miss.
--
-- Why: three incidents of 2026-12-02/03 had the same shape — the failure was written to admin_actions every time,
-- and nothing read it:
--   • teacher_question_teacher_unreachable — 87 rows in 3 days for Barno's twin account, no alert (#350);
--   • telegram_username_conflict — 17 rows, read only by identity_split_watchdog, which skips teachers (#350);
--   • the out-of-band verifier failed silently for 24 days (#347).
-- A 60-day audit found ~15 failure-like action names with NO reader at all (support_agent_row_failed,
-- badge_dm_failed, teacher_daily_report_failed, grade_card_stale_pending, …). Watching each one by hand is the loop
-- that keeps missing the next one, so this watches the CLASS:
--
--   ops_signal_registry  one row per failure signal: who watches it ('watched' + watched_by), or why it is normal
--                        ('expected'), or 'alert' = no other watcher, this watchdog is it. Optional ceiling_24h.
--   ops_is_failure_signal(action)  the naming rule for "failure-like" (fail/error/refused/denied/stale/missing/…),
--                        minus records a watchdog already alerted on (…_ALARM, …_alerted) and run reports.
--   unwatched_signal_watchdog()  hourly at :35. DMs admins (08–21 Tashkent) when a failure-like action:
--        – is NOT in the registry (a new failure type nobody decided about), or
--        – is 'alert' and exceeds its ceiling (default 0), or
--        – is 'watched'/'expected' and exceeds its ceiling (a spike the normal watcher may not see).
--      Counted: rows in the last 24 h that are newer than the last alert for that signal AND newer than install
--      (history before this migration never alerts). One alert per signal per 20 h. Kill-switch:
--      select cron.unschedule('unwatched-signal-watchdog').
--
-- Process rule (CLAUDE.md): a PR that adds a new failure signal adds its registry row in the same PR.
-- Only admin_actions is scanned: it is where logHealth()/logHealthOnce() and the SQL watchdogs write. Delivery
-- failures in homework_teacher_dm_queue / ops_http_failures / client_error_events have their own watchdogs.

create table if not exists public.ops_signal_registry (
  action      text primary key,
  verdict     text not null check (verdict in ('watched', 'expected', 'alert')),
  watched_by  text,
  ceiling_24h integer check (ceiling_24h is null or ceiling_24h >= 0),
  note        text not null,
  updated_at  timestamptz not null default now(),
  constraint ops_signal_registry_watched_has_watcher check (verdict <> 'watched' or coalesce(watched_by, '') <> '')
);
alter table public.ops_signal_registry enable row level security;
revoke all on table public.ops_signal_registry from public, anon, authenticated;
grant select, insert, update, delete on table public.ops_signal_registry to service_role;

create or replace function public.ops_is_failure_signal(p_action text)
returns boolean
language sql
immutable
as $fn$
  -- no `set search_path`: the body uses only built-in operators, and the clause would stop inlining (per-row call)
  select coalesce(p_action, '') ~* '(fail|error|conflict|refus|denied|unreachable|breach|stale|missing|alarm|interrupt|indetermin|lost|timeout|invalid|unknown|not_linked|stuck|orphan|skipped|crash)'
     and coalesce(p_action, '') !~* '(_alarm|_alert|_alerted|_report|_run|_reconciled|_heal|_healed|_resolved|_cleared|_removed|_backfilled)$'
$fn$;
revoke execute on function public.ops_is_failure_signal(text) from public, anon, authenticated;
grant execute on function public.ops_is_failure_signal(text) to service_role;

-- Seed: every failure-like action seen in the 60 days before 2026-12-03, classified from its writer and readers
-- (pg_proc prosrc + supabase/functions grep). ceiling_24h ≈ 2× the worst day in those 60 days for normal noise.
insert into public.ops_signal_registry (action, verdict, watched_by, ceiling_24h, note) values
  -- watched elsewhere (ceiling = spike backstop)
  ('telegram_send_failed',            'watched',  'grade_delivery_watchdog(_fast), hw_dm_health_stats, watch_button_health', 400, 'sendTelegram non-delivery; mostly recipient errors (blocked bot). Worst day 182.'),
  ('ops_http_failures_captured',      'watched',  'ops_http_failure_sweep + ops http watchdog', 100, 'run record of the outbound-HTTP failure sweep.'),
  ('miniapp_homework_submit_failed',  'watched',  'hw_dm_health_stats (daily verifier)', 40, 'Mini App submit attempt failed; reconcile_teacher_dm_queue self-heals. Worst day 20.'),
  ('grading_sla_breach',              'watched',  'grading_sla_watchdog', 15, 'written by the SLA watchdog itself when it alerts.'),
  ('hw_capture_skipped',              'watched',  'hw_capture_loss_watchdog', 40, 'homework post not captured; worst day 19.'),
  ('auto_register_failed',            'watched',  'hw_capture_loss_watchdog', 6, 'auto-registration of a group poster failed.'),
  ('telegram_username_conflict',      'watched',  'username_twin_watchdog (:11), identity_split_watchdog (:47)', 10, '#350: a second profile holds the @. Twin watchdog has no role exclusion.'),
  ('miniapp_not_linked',              'watched',  'miniapp_entry_watchdog', 15, 'Mini App opened by an unlinked Telegram user.'),
  ('miniapp_mint_failed',             'watched',  'miniapp_entry_watchdog', 6, 'Mini App session mint failed.'),
  ('username_link_refused',           'watched',  'username_link_stuck_watchdog', 10, 'non-member username link refused (by design); stuck members are watched.'),
  ('bot_start_refused_not_member',    'watched',  'bot_start_join_watchdog (:54)', 30, '#348: /start before joining; the reconciler onboards them on join.'),
  ('lead_insert_failed',              'watched',  'leads_watchdog', 3, 'landing lead insert failed.'),
  ('grade_card_dm_failed',            'watched',  'grade_delivery_watchdog(_fast)', 5, 'grade card DM failed.'),
  ('grade_voice_delivery_failed',     'watched',  'grade_delivery_watchdog_fast, hw_dm_health_stats', 5, 'voice feedback DM failed.'),
  ('magic_link_unknown_token',        'watched',  'ops_daily_digest', 5, 'unknown magic-link token presented.'),
  -- expected: user- or admin-caused refusals the UI already explains (members get a forgiving sandbox)
  ('video_access_denied',             'expected', null, 150, 'student opened a lesson their tier does not include; worst day 72.'),
  ('telegram_id_conflict_refused',    'expected', null, 20, 'admin-create-students refused: the Telegram id belongs to another profile (admin sees why).'),
  ('ig_handle_bot_refused',           'expected', null, 15, 'student typed an invalid Instagram handle.'),
  ('support_state_interrupted',       'expected', null, 10, 'student tapped another menu button mid-support-flow; worst day 3.'),
  ('cross_course_move_refused',       'expected', null, 10, 'admin move across courses refused without override (admin sees why).'),
  ('stale_course_button_refused',     'expected', null, 10, 'member tapped a button of a closed/old course (forgiving sandbox).'),
  ('bot_grading_input_refused',       'expected', null, 10, 'teacher typed invalid grading input.'),
  ('challenge_task_miniapp_submit_refused', 'expected', null, 10, 'daily-task submit refused (outside window).'),
  ('course_links_missing',            'expected', null, 10, 'student tapped 📣 for a course/group without links (logHealthOnce per day); owner to-do, 6.0 is closed.'),
  ('bonus_links_missing',             'expected', null, 10, 'student tapped 🎁 before bonus links were configured.'),
  ('track_video_progress_stale_dispatch_removed', 'expected', null, null, 'one-off decision record written by a migration.'),
  ('ops_net_post_timeout_default_30s',            'expected', null, null, 'one-off decision record written by a migration.'),
  ('ops_alert_wording_timeouts_magic_links',      'expected', null, null, 'one-off decision record written by a migration.'),
  ('voice_dm_failure_signal_added',               'expected', null, null, 'one-off decision record written by a migration.'),
  ('support_lost_heal',                           'expected', null, null, 'one-off heal record written by a migration.'),
  -- alert: nothing else reads these; this watchdog is their watcher
  ('teacher_question_teacher_unreachable', 'alert', null, 0, 'a group''s teacher cannot be DMed about student questions (never pressed Start / twin account). 87 rows for Barno''s twin 12-01..03, unseen.'),
  ('teacher_daily_report_failed',     'alert', null, 0, 'a teacher''s daily report DM failed (2 per day for 60 days before this registry existed).'),
  ('teacher_daily_admin_send_failed', 'alert', null, 0, 'admin copy of the teacher daily report failed.'),
  ('badge_dm_failed',                 'alert', null, 0, 'badge DM failed; content_error = the badge image URL is broken.'),
  ('support_agent_row_failed',        'alert', null, 0, 'support agent could not diagnose a ticket (e.g. support_user_snapshot statement timeout).'),
  ('grade_card_stale_pending',        'alert', null, 0, 'a graded card has waited past its DM window (grade-card-reconcile).'),
  ('menu_button_sync_failed',         'alert', null, 3, 'setChatMenuButton failed; single transport errors are normal.'),
  ('menu_button_sweep_failed',        'alert', null, 0, 'the ☰ menu sweep failed.'),
  ('hw_media_getfile_failed',         'alert', null, 3, 'teacher could not open a homework file (Telegram getFile).'),
  ('teacher_room_post_failed',        'alert', null, 1, 'teacher-room post failed.'),
  ('group_room_post_failed',          'alert', null, 1, 'group-room post failed.'),
  ('frontend_deploy_watch_api_error', 'alert', null, 2, 'the frontend deploy watchdog could not reach the Vercel API: it is blind while this repeats.'),
  ('challenge_task_receipt_failed',   'alert', null, 1, 'daily-task receipt failed to record.'),
  ('ops_health_router_crashed',       'alert', null, 0, 'the ops health router threw.')
on conflict (action) do nothing;

create or replace function public.unwatched_signal_watchdog(p_at timestamptz default now(), p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  _hour int := extract(hour from (p_at at time zone 'Asia/Tashkent'))::int;
  _state jsonb;
  _installed timestamptz;
  _found int := 0;
  _lines text;
  _msg text;
  _tok text;
  _admin record;
  _dm int := 0;
  _list jsonb;
  _dm_gap boolean := false;
begin
  select value into _state from public.app_settings where key = 'unwatched_signal_watchdog_state';
  _installed := coalesce((_state->>'installed_at')::timestamptz, p_at - interval '24 hours');

  drop table if exists pg_temp._sig;
  create temporary table _sig on commit drop as
    with last_alert as (
      select a.details->>'signal' as sig, max(a.created_at) as at
        from public.admin_actions a
       where a.action = 'unwatched_signal_alerted'
         and a.created_at > p_at - interval '8 days' and a.created_at <= p_at
       group by 1
    ), s as (
      select a.action, a.created_at, a.details
        from public.admin_actions a
        left join last_alert la on la.sig = a.action
       where a.created_at > greatest(p_at - interval '24 hours', _installed)
         and a.created_at <= p_at
         and (la.at is null or a.created_at > la.at)
         and public.ops_is_failure_signal(a.action)
    ), agg as (
      select s.action, count(*)::int as n, max(s.created_at) as last_at,
             -- redact BEFORE truncating (a cut token would escape the pattern): samples go to Telegram
             (array_agg(left(public.ops_redact_secrets(left(s.details::text, 600)), 140) order by s.created_at desc))[1] as sample
        from s group by s.action
    )
    select agg.action, agg.n, agg.last_at, agg.sample,
           r.verdict, r.watched_by, r.ceiling_24h,
           case when r.action is null then 'unregistered'
                when r.verdict = 'alert' then 'no_watcher'
                else 'over_ceiling' end as kind
      from agg
      left join public.ops_signal_registry r on r.action = agg.action
      left join last_alert la on la.sig = agg.action
     where (la.at is null or la.at <= p_at - interval '20 hours')
       and case when r.action is null then true
                when r.verdict = 'alert' then agg.n > coalesce(r.ceiling_24h, 0)
                else r.ceiling_24h is not null and agg.n > r.ceiling_24h end;
  select count(*) into _found from pg_temp._sig;

  select coalesce(jsonb_agg(jsonb_build_object('signal', action, 'n', n, 'kind', kind, 'last_at', last_at)
                            order by (kind = 'unregistered') desc, n desc), '[]'::jsonb)
    into _list from pg_temp._sig;

  if p_dry_run then
    return jsonb_build_object('dry_run', true, 'candidates', _found, 'signals', _list, 'installed_at', _installed,
                              'checked_at', p_at);
  end if;

  if _found > 0 and _hour between 8 and 21 then
    select string_agg(E'\n• ' || x.action || ' — ' || x.n || ' marta, oxirgisi '
                      || to_char(x.last_at at time zone 'Asia/Tashkent', 'DD.MM HH24:MI')
                      || case x.kind
                           when 'unregistered' then ' — YANGI tur, hech kim kuzatmaydi'
                           when 'no_watcher'   then ' — kuzatuvchisi yoʻq'
                           else ' — odatdagidan koʻp (chegara ' || x.ceiling_24h
                                || coalesce('; kuzatuvchi: ' || x.watched_by, '') || ')'
                         end
                      || E'\n   ' || coalesce(x.sample, ''),
                      '' order by (x.kind = 'unregistered') desc, x.n desc)
      into _lines from (select * from pg_temp._sig order by (kind = 'unregistered') desc, n desc limit 12) x;
    _msg := '🔕 Yozilgan, lekin hech kim ogohlantirmagan xatolar: ' || _found || coalesce(_lines, '')
            || case when _found > 12 then E'\n… va yana ' || (_found - 12) else '' end
            || E'\n\nHar biri tekshirilsin: tuzatish yoki ops_signal_registry ga yozish (kim kuzatadi / nega normal).';
    select value->>'bot_token' into _tok from public.platform_settings where key = 'telegram';
    if coalesce(_tok, '') <> '' then
      for _admin in
        select distinct p.telegram_id from public.profiles p
          join public.user_roles ro on ro.user_id = p.id and ro.role in ('admin', 'superadmin')
         where p.telegram_id is not null order by p.telegram_id limit 3
      loop
        begin
          perform public.ops_net_post(
            p_url        := 'https://api.telegram.org/bot' || _tok || '/sendMessage',
            p_body       := jsonb_build_object('chat_id', _admin.telegram_id, 'text', left(_msg, 3900), 'disable_web_page_preview', true),
            p_headers    := jsonb_build_object('Content-Type', 'application/json'),
            p_purpose    := 'unwatched_signal_watchdog',
            p_timeout_ms := 5000);
          _dm := _dm + 1;
        exception when others then null; end;
      end loop;
    end if;
    if _dm > 0 then
      -- only the signals the DM showed are marked alerted; the rest stay due for the next run
      insert into public.admin_actions (actor_user_id, action, details, created_at)
      select null, 'unwatched_signal_alerted',
             jsonb_build_object('signal', x.action, 'n', x.n, 'kind', x.kind, 'last_at', x.last_at, 'at', p_at), p_at
        from (select * from pg_temp._sig order by (kind = 'unregistered') desc, n desc limit 12) x;
    else
      _dm_gap := true;  -- graceful is not silent: no token / no admin with a Telegram id / every send threw
    end if;
  end if;

  insert into public.app_settings (key, value)
  values ('unwatched_signal_watchdog_state', coalesce(_state, '{}'::jsonb) || jsonb_build_object(
    'installed_at', _installed, 'candidates', _found, 'signals', _list, 'dm_attempted', _dm, 'dm_gap', _dm_gap,
    'checked_at', p_at))
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('candidates', _found, 'signals', _list, 'dm_attempted', _dm, 'dm_gap', _dm_gap,
                            'checked_at', p_at);
end
$fn$;

revoke execute on function public.unwatched_signal_watchdog(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.unwatched_signal_watchdog(timestamptz, boolean) to service_role;

-- history before this migration never alerts: the baseline is the install time
insert into public.app_settings (key, value)
values ('unwatched_signal_watchdog_state', jsonb_build_object('installed_at', now()))
on conflict (key) do update set value = public.app_settings.value || jsonb_build_object('installed_at', now());

-- Self-test, inert by construction: only the dry run is called (no DM, no state write, no admin_actions row).
do $$
declare _r jsonb;
begin
  if not public.ops_is_failure_signal('badge_dm_failed')
     or not public.ops_is_failure_signal('support_agent_row_failed')
     or public.ops_is_failure_signal('badge_dm_sent')
     or public.ops_is_failure_signal('teacherless_homework_watchdog_ALARM')
     or public.ops_is_failure_signal('unwatched_signal_alerted')
     or public.ops_is_failure_signal('client_error_report') then
    raise exception 'unwatched_signal_watchdog self-test: ops_is_failure_signal misclassifies';
  end if;
  -- shape only: live traffic can commit a failure row after this transaction's now(), so never assert a count
  _r := public.unwatched_signal_watchdog(now(), true);
  if _r->>'dry_run' is distinct from 'true' or jsonb_typeof(_r->'candidates') <> 'number'
     or jsonb_typeof(_r->'signals') <> 'array' then
    raise exception 'unwatched_signal_watchdog self-test: unexpected dry-run result %', _r;
  end if;
end $$;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'unwatched-signal-watchdog') then
    perform cron.unschedule('unwatched-signal-watchdog');
  end if;
  perform cron.schedule('unwatched-signal-watchdog', '35 * * * *', 'select public.unwatched_signal_watchdog()');
end $$;
