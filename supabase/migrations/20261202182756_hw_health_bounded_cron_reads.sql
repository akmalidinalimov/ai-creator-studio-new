-- The out-of-band verifier (.github/workflows/hw-dm-health.yml) failed EVERY day from 2026-11-09 to 2026-12-02 and
-- nobody noticed for 24 days: its only alarm was GitHub's failed-workflow email.
--
-- WHAT HAPPENED (evidence, 2026-12-02)
--   * GET /functions/v1/hw-dm-health -> 500 "canceling statement due to statement timeout". The function calls
--     hw_dm_health_stats() over PostgREST, where the authenticator role has statement_timeout = 8s.
--   * hw_dm_health_stats() (and badge_dm_health_stats()) read the drainer's last success with
--       max(start_time) from cron.job_run_details join cron.job ... where jobname = ... and status = 'succeeded'
--     cron.job_run_details is never purged: 1.72M rows, 1.7 GB (shared_buffers 256 MB), +~19k rows/day since
--     2026-07-03. It has no index but the runid pkey, and we cannot add one (owner supabase_admin). EXPLAIN ANALYZE:
--     a parallel seq scan of 212k pages = 12.3 s. Successful calls already peaked at 7.9 s (pg_stat_statements);
--     the table's growth tipped it over the 8 s timeout around 2026-11-08. No code change in that window.
--   * Same class, found by the fan-out: recent_cron_failures() (90-minute window, same full scan) is called by the
--     canary edge function every 15 minutes and has timed out on EVERY run (postgres_logs: a statement timeout at
--     :01/:16/:31/:46 all day). The canary ignored the RPC error, so its "cron jobs failing" leg has been blind.
--   * pg_cron-run readers (no timeout, so slow but not failing): ops-health-router 12.3 s hourly, ops-daily-digest
--     54 s daily. NOT fixed here: a DELETE does not shrink the 212k-page heap (freed pages are reused; VACUUM FULL
--     needs the owner), so their full scans stay slow until the table has turned over. Follow-up: bound them too.
--
-- THE FIX (prevention first, then detection)
--   1. Bounded reads: the three API-timeout-bound readers look only at the newest 20000 runs (~25 h at today's
--      ~790 runs/hour) via a backward scan of the runid pkey: 12.3 s -> 24 ms, independent of the table's size.
--      Live bodies md5-pinned (prosrc, 2026-12-02), anchor replaced exactly once, marker /* bounded cron history */.
--      Every output key/type is unchanged (the workflow's jq reads them). A drainer with no success in the newest
--      20000 runs reports 999999 (the existing "never" sentinel); the workflow fails above 300, so nothing changes.
--   2. purge_cron_history(): keeps 14 days of cron history (Supabase's documented cleanup for this table), in
--      25000-row batches every 15 minutes, so the ~1.55M-row backlog drains in ~16 h without one huge delete. It
--      stamps app_settings.cron_history_purge_state on every run (DB-visible health signal).
--   3. Detector: the verifier now REPORTS each run (pass/fail) back through the same endpoint (POST, same secret)
--      -> hw_verifier_report() -> app_settings.hw_verifier_last_report. hw_verifier_watchdog() (hourly :27) DMs the
--      admins on Telegram when (a) a run reported fail, (b) no passing run for > 30 h (GitHub stopped running it,
--      the workflow was disabled, the endpoint broke, the secret rotated...), (c) the purge has not run for > 2 h.
--      Independence: the watchdog runs in pg_cron and watches GitHub; the GitHub verifier watches pg_cron (its
--      stale_watchdogs check covers hw_verifier_watchdog_state). Each leg alarms on the other's death, over a
--      different channel (Telegram vs GitHub email). The purge alarms too if it runs but deletes nothing while
--      rows older than 16 days remain (e.g. a permission/RLS change on cron.job_run_details).
--      Trust: the report shares HW_HEALTH_SECRET with the read. A holder could forge a pass or a fail; the secret
--      lives only in GitHub Actions + the edge env, the same trust as reading every health count. A forged fail
--      can only DM the admins plain text (clipped to 1500 chars); run_url must be a github.com link.
--
-- Heal history: nothing to backfill. The verifier only reads; the 24 missed days left no bad rows. The seeded
-- last_pass_at (= deploy time) gives the new workflow 30 h to report its first run before the stale alarm.
-- Kill-switches: unschedule 'hw-verifier-watchdog' / 'purge-cron-history'.
-- Executed end-to-end in PGlite against the md5-asserted live bodies:
--   supabase/functions/_watchdogs/testing/hw-health-bounded-check.ts

-- ── 1. bounded cron-history reads (md5-pinned patch of the live bodies) ──
do $patch$
declare
  _src text;
  _def text;
  _n int;
  _drain_old constant text :=
    E'  select coalesce(extract(epoch from now() - max(r.start_time))::int, 999999) into _drainer_age_sec\n' ||
    E'  from cron.job_run_details r join cron.job j on j.jobid = r.jobid\n';
  _drain_new constant text :=
    E'  /* bounded cron history */ -- 20261202182756: only the newest 20000 runs (~25 h). A full scan of\n' ||
    E'  -- cron.job_run_details (1.7 GB, never purged) took 12 s and broke the 8 s API timeout from 2026-11-09.\n' ||
    E'  select coalesce(extract(epoch from now() - max(r.start_time))::int, 999999) into _drainer_age_sec\n' ||
    E'  from (select d.jobid, d.status, d.start_time from cron.job_run_details d order by d.runid desc limit 20000) r\n' ||
    E'  join cron.job j on j.jobid = r.jobid\n';
  _rcf_old constant text :=
    E'  from cron.job_run_details d\n' ||
    E'  where d.start_time > now() - interval ''90 minutes''\n';
  _rcf_new constant text :=
    E'  /* bounded cron history */ -- 20261202182756: newest 20000 runs only (a full scan timed out on every call)\n' ||
    E'  from (select d0.status, d0.start_time from cron.job_run_details d0 order by d0.runid desc limit 20000) d\n' ||
    E'  where d.start_time > now() - interval ''90 minutes''\n';
  _t record;
begin
  for _t in
    select * from (values
      ('public.hw_dm_health_stats()',    'ec482da0c1217a6dacade5cfb9e01045', _drain_old, _drain_new),
      ('public.badge_dm_health_stats()', '7665a9070fac9028c8f53906f5d26514', _drain_old, _drain_new),
      ('public.recent_cron_failures()',  '810db26c67758a5c5b71985ce889129b', _rcf_old,   _rcf_new)
    ) v(fn, pin, old_text, new_text)
  loop
    select prosrc into _src from pg_proc where oid = _t.fn::regprocedure;
    if position('/* bounded cron history */' in _src) > 0 then
      continue;  -- already patched (replay)
    end if;
    if md5(_src) is distinct from _t.pin then  -- a NULL prosrc (BEGIN ATOMIC) is refused too
      raise exception '% changed since it was reviewed (2026-12-02, md5 %) — refusing to patch', _t.fn, md5(_src);
    end if;
    _def := pg_get_functiondef(_t.fn::regprocedure);
    _n := (length(_def) - length(replace(_def, _t.old_text, ''))) / length(_t.old_text);
    if _n <> 1 then
      raise exception '%: anchor matched % time(s), expected 1', _t.fn, _n;
    end if;
    execute replace(_def, _t.old_text, _t.new_text);
  end loop;
end
$patch$;

-- ── 2. keep cron history bounded (14 days) ──
create or replace function public.purge_cron_history(_keep interval default interval '14 days', _batch int default 25000)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  _cut timestamptz := now() - greatest(_keep, interval '1 day');
  _hi bigint;
  _n int := 0;
  _oldest timestamptz;
begin
  -- The oldest _batch runs by runid (a bounded forward pkey scan); runid grows with start_time, so the ones older
  -- than the cut are a prefix. Delete that prefix by pkey range: never a full-table scan, never one huge delete.
  select max(t.runid) into _hi
    from (select d.runid, d.start_time from cron.job_run_details d order by d.runid limit greatest(_batch, 1)) t
   where t.start_time < _cut;
  if _hi is not null then
    delete from cron.job_run_details d where d.runid <= _hi and d.start_time < _cut;
    get diagnostics _n = row_count;
  end if;
  select d.start_time into _oldest from cron.job_run_details d order by d.runid limit 1;

  -- health signal: hw_verifier_watchdog() alarms when this stamp is older than 2 h
  insert into public.app_settings (key, value)
  values ('cron_history_purge_state', jsonb_build_object(
    'deleted_last_run', _n, 'oldest_kept', _oldest, 'keep', greatest(_keep, interval '1 day')::text, 'checked_at', now()))
  on conflict (key) do update set value = excluded.value;

  return jsonb_build_object('deleted', _n, 'oldest_kept', _oldest);
end
$function$;

-- ── 3. the verifier reports every run; a watchdog alarms on a failed or missing run ──
create or replace function public.hw_verifier_report(_verdict text, _run_id text default null,
                                                     _run_url text default null, _detail text default null)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  _v jsonb;
begin
  if _verdict is null or _verdict not in ('pass', 'fail') then
    raise exception 'hw_verifier_report: verdict must be pass or fail';
  end if;
  _v := jsonb_build_object(
    'verdict', _verdict,
    'run_id', left(nullif(btrim(coalesce(_run_id, '')), ''), 40),
    'run_url', case when _run_url like 'https://github.com/%' then left(_run_url, 300) end,
    'detail', left(nullif(btrim(coalesce(_detail, '')), ''), 1500),
    'reported_at', now(),
    'last_pass_at', case when _verdict = 'pass' then to_jsonb(now()) end);
  -- one atomic upsert: a fail keeps the previous last_pass_at
  insert into public.app_settings (key, value) values ('hw_verifier_last_report', _v)
  on conflict (key) do update
    set value = case when _verdict = 'pass' then excluded.value
                     else excluded.value || jsonb_build_object('last_pass_at', app_settings.value->'last_pass_at') end;
  return jsonb_build_object('ok', true, 'verdict', _verdict);
end
$function$;

create or replace function public.hw_verifier_watchdog()
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  _rep jsonb := (select value from public.app_settings where key = 'hw_verifier_last_report');
  _purge jsonb := (select value from public.app_settings where key = 'cron_history_purge_state');
  _prev jsonb := (select value from public.app_settings where key = 'hw_verifier_watchdog_state');
  _prev_keys jsonb;
  _keys jsonb := '[]'::jsonb;
  _lines text[] := '{}';
  _last_pass timestamptz;
  _purge_at timestamptz;
  _purge_oldest timestamptz;
  _purge_deleted int;
  _h int;
  _action text := 'none';
  _tok text;
  _admin record;
  _dm int := 0;
  _msg text;
begin
  -- untrusted jsonb text: a malformed stamp counts as missing (alarms), never crashes the watchdog
  begin _last_pass := (_rep->>'last_pass_at')::timestamptz; exception when others then _last_pass := null; end;
  begin _purge_at := (_purge->>'checked_at')::timestamptz; exception when others then _purge_at := null; end;
  begin
    _purge_oldest := (_purge->>'oldest_kept')::timestamptz;
    _purge_deleted := (_purge->>'deleted_last_run')::int;
  exception when others then _purge_oldest := null; _purge_deleted := null;
  end;

  if _last_pass is null or _last_pass < now() - interval '30 hours' then  -- daily schedule + GitHub's cron delays
    _h := floor(extract(epoch from now() - coalesce(_last_pass, now() - interval '999 hours')) / 3600)::int;
    _keys := _keys || to_jsonb('stale:' || (_h / 24));  -- a reminder for every further day
    _lines := _lines || ('⚠️ Tashqi tekshiruv (GitHub «HW teacher-DM morning health check») ' || _h
      || ' soatdan beri muvaffaqiyatli o''tmadi. GitHub Actions ishlamayapti, workflow o''chirilgan yoki '
      || 'hw-dm-health endpointi buzilgan bo''lishi mumkin. GitHub → Actions loglarini tekshiring.');
  end if;

  if _rep->>'verdict' = 'fail' then
    _keys := _keys || to_jsonb('fail:' || coalesce(_rep->>'run_id', _rep->>'reported_at', '?'));
    _lines := _lines || ('❌ Tashqi tekshiruv muvaffaqiyatsiz tugadi:' || E'\n'
      || coalesce(_rep->>'detail', '(sabab yozilmagan)') || coalesce(E'\n' || (_rep->>'run_url'), ''));
  end if;

  if _purge_at is null or _purge_at < now() - interval '2 hours' then
    _h := floor(extract(epoch from now() - coalesce(_purge_at, now() - interval '999 hours')) / 3600)::int;
    _keys := _keys || to_jsonb('purge:' || (_h / 24));
    _lines := _lines || ('⚠️ cron tarixini tozalash (purge_cron_history) ' || _h || ' soatdan beri ishlamadi — '
      || 'cron.job_run_details yana o''sadi va sog''liq tekshiruvlari sekinlashadi.');
  end if;

  -- the purge runs but deletes nothing while rows past the cut remain: blocked (permission / RLS / plan change)
  if _purge_deleted = 0 and _purge_oldest < now() - interval '16 days' then
    _keys := _keys || to_jsonb('purge_blocked:' || (current_date - _purge_oldest::date) / 7);
    _lines := _lines || ('⚠️ purge_cron_history ishlayapti, lekin hech narsa o''chirmayapti: eng eski cron yozuvi '
      || to_char(_purge_oldest, 'YYYY-MM-DD') || '. cron.job_run_details ruxsatlarini tekshiring.');
  end if;

  _prev_keys := case when jsonb_typeof(_prev->'alerted') = 'array' then _prev->'alerted' else '[]'::jsonb end;
  if exists (select 1 from jsonb_array_elements_text(_keys) k where not (_prev_keys ? k)) then
    _action := 'alert';
  elsif jsonb_array_length(_keys) = 0 and jsonb_array_length(_prev_keys) > 0 then
    _action := 'recovered';
  end if;

  if _action <> 'none' then
    _msg := case when _action = 'alert' then array_to_string(_lines, E'\n\n')
                 else '✅ Tashqi tekshiruv (GitHub) yana muvaffaqiyatli o''tmoqda, cron tarixi tozalanmoqda.' end;
    select value->>'bot_token' into _tok from public.platform_settings where key = 'telegram';
    if coalesce(_tok, '') <> '' then
      for _admin in
        select distinct p.telegram_id from public.profiles p
          join public.user_roles ro on ro.user_id = p.id and ro.role in ('admin', 'superadmin')
         where p.telegram_id is not null and p.status = 'active'
      loop
        begin
          perform public.ops_net_post(
            p_url        := 'https://api.telegram.org/bot' || _tok || '/sendMessage',
            p_body       := jsonb_build_object('chat_id', _admin.telegram_id, 'text', left(_msg, 3900)),
            p_headers    := jsonb_build_object('Content-Type', 'application/json'),
            p_purpose    := 'hw_verifier_watchdog',
            p_timeout_ms := 5000);
          _dm := _dm + 1;
        exception when others then null; end;
      end loop;
    end if;
    begin
      insert into public.admin_actions (actor_user_id, action, details)
      values (null, case when _action = 'alert' then 'hw_verifier_watchdog_ALARM' else 'hw_verifier_watchdog_recovered' end,
              jsonb_build_object('keys', _keys, 'report', _rep, 'purge', _purge, 'dm_attempted', _dm));
    exception when others then null; end;
  end if;

  -- an undelivered alert (no token / no admin telegram_id) is not remembered, so it is retried next hour.
  -- checked_at: '%_watchdog_state' liveness, read by hw_dm_health_stats -> the GitHub verifier (mutual watch).
  insert into public.app_settings (key, value)
  values ('hw_verifier_watchdog_state', jsonb_build_object(
    'alerted', case when _action = 'none' or _dm > 0 then _keys else _prev_keys end,
    'current', _keys, 'last_action', _action, 'dm_attempted_last_run', _dm, 'checked_at', now()))
  on conflict (key) do update set value = excluded.value;

  return jsonb_build_object('keys', _keys, 'action', _action, 'dm_attempted', _dm);
end
$function$;

revoke execute on function public.purge_cron_history(interval, int) from public, anon, authenticated;
revoke execute on function public.hw_verifier_report(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.hw_verifier_watchdog() from public, anon, authenticated;
grant execute on function public.hw_verifier_report(text, text, text, text) to service_role;

-- seeds: the first report gets 30 h; the purge gets its first run before the 2 h check (never overwrite a real row)
insert into public.app_settings (key, value)
values ('hw_verifier_last_report', jsonb_build_object('verdict', 'seeded', 'reported_at', now(), 'last_pass_at', now(),
          'detail', 'seeded by 20261202182756 (last real pass before this: 2026-11-08 10:33 UTC)')),
       ('cron_history_purge_state', jsonb_build_object('deleted_last_run', 0, 'checked_at', now(), 'seeded', true))
on conflict (key) do nothing;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'purge-cron-history') then
    perform cron.unschedule('purge-cron-history');
  end if;
  perform cron.schedule('purge-cron-history', '9,24,39,54 * * * *', $cmd$ select public.purge_cron_history() $cmd$);
  if exists (select 1 from cron.job where jobname = 'hw-verifier-watchdog') then
    perform cron.unschedule('hw-verifier-watchdog');
  end if;
  perform cron.schedule('hw-verifier-watchdog', '27 * * * *', $cmd$ select public.hw_verifier_watchdog() $cmd$);
end $$;

-- ── self-test (read-only functions only; the purge and the watchdog are NOT called: they delete / DM) ──
do $test$
declare
  _h jsonb;
  _b jsonb;
  _k text;
  _n int;
begin
  foreach _k in array array['public.hw_dm_health_stats()', 'public.badge_dm_health_stats()', 'public.recent_cron_failures()'] loop
    select (length(prosrc) - length(replace(prosrc, '/* bounded cron history */', ''))) / length('/* bounded cron history */')
      into _n from pg_proc where oid = _k::regprocedure;
    if _n <> 1 then raise exception 'self-test: % carries the marker % time(s), expected 1', _k, _n; end if;
  end loop;

  _h := public.hw_dm_health_stats();
  foreach _k in array array['unsent_overdue', 'drainer_age_sec', 'errors_24h', 'resurrected_24h', 'fallback_24h',
      'uncaptured_24h', 'stalest_capture_days', 'misconfigured_groups', 'miniapp_enqueue_failed_24h',
      'miniapp_submit_failed_24h', 'stale_watchdogs', 'stale_watchdog_names', 'telegram_send_broken_24h',
      'voice_dm_failed_24h', 'cross_course_pending', 'cross_chat_captures', 'checked_at'] loop
    if not (_h ? _k) then raise exception 'self-test: hw_dm_health_stats lost key %', _k; end if;
  end loop;
  if (select count(*) from jsonb_object_keys(_h)) <> 17 then
    raise exception 'self-test: hw_dm_health_stats has % keys, expected 17', (select count(*) from jsonb_object_keys(_h));
  end if;
  if jsonb_typeof(_h->'drainer_age_sec') <> 'number' then raise exception 'self-test: drainer_age_sec is not a number'; end if;

  _b := public.badge_dm_health_stats();
  if (select count(*) from jsonb_object_keys(_b)) <> 7 or jsonb_typeof(_b->'drainer_age_sec') <> 'number' then
    raise exception 'self-test: badge_dm_health_stats shape changed: %', _b;
  end if;

  perform public.recent_cron_failures();
  raise notice 'hw_dm_health_stats at deploy: drainer_age_sec=% ; badge drainer_age_sec=%',
    _h->'drainer_age_sec', _b->'drainer_age_sec';
end
$test$;
