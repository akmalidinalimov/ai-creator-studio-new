-- "Started the bot before joining the group, never onboarded" (2026-12-02).
--
-- Verified failure: @zarnigor_azzara pressed /start at 16:10 UTC on 12-01 while she was in no active-course chat. The
-- membership gate refused her correctly ("Bu bot faqat AI Creators talabalari uchun.") but wrote no DB row. She joined
-- «AC CHALLENGE 7.0 | 3-GURUH» at 17:12 and posted there, never pressed /start again, and still had no profile: the
-- chat_member handler acts only on REGISTERED users. 14 Telegram ids pressed /start in 7 days and still have no profile.
--
-- The edge side (telegram-bot-webhook, start-join.ts) now:
--   * records every DM refusal: admin_actions 'bot_start_refused_not_member' {telegram_id}, one row per person per day
--   * instant leg: a chat_member JOIN of someone WITHOUT a profile who pressed Start before → re-probe → onboard + DM
--   * reconciler leg (this file schedules it): every 15 min, re-probe refused / historical /start senders in small
--     batches, with a per-person attempt cap. It is also the heal for the people already stuck.
--
-- This file adds:
--   1. bot_start_join_probes — one row per person: attempts in the current cycle, last outcome, join/member/onboard times.
--      Backfilled here once with the historical seed (private /start senders of the last 30 days with no profile —
--      refusals were not recorded before this fix), so no tick has to scan webhook_inbox for /start.
--   2. bot_start_join_due(limit, max_attempts) — who the reconciler probes next (backoff + cap)
--   3. bot_start_join_record(...) — atomic outcome write (no read-modify-write in the edge function)
--   4. bot_start_join_stuck(grace) — THE DETECTOR: refused, later seen in an active-course chat, still no profile after 1 h
--   5. bot_start_join_watchdog() — hourly at :54, DMs the admins when (4) is non-empty or the reconciler stopped running
--   6. cron 'bot-start-join-reconcile' at 10,25,40,55 (no other edge job on those minutes; never :00 — lint E12)
--   7. platform_settings.start_join_reconcile — kill-switch {"enabled": false}; "batch" / "max_attempts" tunable
--
-- Attempt cap: a cycle starts at the person's latest refusal (or a join; the backfilled seed at their last /start). Backoff between probes: 10 min for
-- the first 3 tries, 2 h for the next 3, then 24 h; at most 12 tries per cycle (~6 days), and only for a refusal in
-- the last 14 days or a seed /start in the last 30. A new refusal starts a new cycle. Onboarded, staff and guest
-- (a member the bot gives no account to) end the cycle. An indeterminate probe is a counted 'unknown' try (an account
-- Telegram cannot answer for must not sort first forever and starve the queue). Someone past the cap who is still
-- seen in a group keeps the detector firing (once a day) — by design: a human has to look at them.

-- ── 1. state ──
create table if not exists public.bot_start_join_probes (
  telegram_id     bigint primary key check (telegram_id > 0),
  cycle_at        timestamptz not null,
  attempts        integer not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz,
  last_outcome    text check (last_outcome in ('onboarded', 'guest', 'staff', 'not_member', 'unknown', 'has_profile')),
  last_via        text check (last_via in ('join', 'reconcile')),
  join_seen_at    timestamptz,
  member_seen_at  timestamptz,
  onboarded_at    timestamptz,
  last_detail     jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.bot_start_join_probes enable row level security;
revoke all on table public.bot_start_join_probes from public, anon, authenticated;
grant all on table public.bot_start_join_probes to service_role;

-- the due-list and the detector read refusals by action + time (admin_actions has only a plain created_at index)
create index if not exists idx_admin_actions_start_refused
  on public.admin_actions (created_at desc) where action = 'bot_start_refused_not_member';

-- ── 2. backoff ──
create or replace function public.bot_start_join_backoff(_attempts integer)
returns interval language sql immutable set search_path to 'pg_catalog' as $function$
  select case when coalesce(_attempts, 0) < 3 then interval '10 minutes'
              when _attempts < 6 then interval '2 hours'
              else interval '24 hours' end
$function$;
revoke execute on function public.bot_start_join_backoff(integer) from public, anon, authenticated;
grant execute on function public.bot_start_join_backoff(integer) to service_role;

-- The Telegram chats behind every published course: the same sources telegram-bot-webhook resolveMembershipGroup
-- probes (groups' homework / group URLs, per-module topic URLs, the course's lessons channel).
create or replace function public.bot_start_join_active_chats()
returns table (chat_id bigint) language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  with pub as (
    select g.id, g.homework_topic_url, g.telegram_group_url
      from public.groups g join public.courses c on c.id = g.course_id and c.published
  ), urls as (
    select homework_topic_url as u from pub
    union all select telegram_group_url from pub
    union all select t.telegram_topic_url from public.group_module_topics t join pub on pub.id = t.group_id
  )
  select distinct ('-100' || (regexp_match(u, '/c/([0-9]{1,15})/'))[1])::bigint
    from urls where u ~ '/c/[0-9]{1,15}/'
  union
  select c.telegram_channel_chat_id::bigint from public.courses c
   where c.published and c.channel_group_id is not null and c.telegram_channel_chat_id::text ~ '^-100[0-9]{1,15}$'
$function$;
revoke execute on function public.bot_start_join_active_chats() from public, anon, authenticated;
grant execute on function public.bot_start_join_active_chats() to service_role;

-- ── 3. the due-list ──
create or replace function public.bot_start_join_due(_limit integer default 8, _max_attempts integer default 12)
returns table (telegram_id bigint, sig_at timestamptz, attempts integer, from_user jsonb)
language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  with refused as (
    select (a.details->>'telegram_id')::bigint as tg, max(a.created_at) as at
      from public.admin_actions a
     where a.action = 'bot_start_refused_not_member'
       and a.created_at > now() - interval '14 days'
       and a.details->>'telegram_id' ~ '^[0-9]{1,15}$'
     group by 1
  ), seed as (
    -- the backfilled historical seed and every person already in a cycle (a join-created row too), last 30 days
    select p.telegram_id as tg, p.cycle_at as at
      from public.bot_start_join_probes p
     where p.cycle_at > now() - interval '30 days'
  ), sig as (
    select u.tg, max(u.at) as sig_at from (select tg, at from refused union all select tg, at from seed) u group by u.tg
  ), cand as (
    select s.tg, s.sig_at, p.last_attempt_at,
           case when p.telegram_id is null or s.sig_at > p.cycle_at then 0 else p.attempts end as attempts
      from sig s
      left join public.bot_start_join_probes p on p.telegram_id = s.tg
     where s.tg > 0
       and not exists (select 1 from public.profiles pr where pr.telegram_id = s.tg)
       and (p.telegram_id is null
            or s.sig_at > p.cycle_at                       -- a new refusal starts a new cycle
            or (coalesce(p.last_outcome, '') not in ('onboarded', 'staff', 'guest', 'has_profile')
                and p.attempts < greatest(coalesce(_max_attempts, 12), 1)
                and coalesce(p.last_attempt_at, '-infinity'::timestamptz) <= now() - public.bot_start_join_backoff(p.attempts)))
     order by coalesce(p.last_attempt_at, '-infinity'::timestamptz), s.sig_at desc
     limit least(greatest(coalesce(_limit, 8), 1), 25)
  )
  select c.tg, c.sig_at, c.attempts, lf.f
    from cand c
    left join lateral (
      select coalesce(w.raw_update->'message'->'from', w.raw_update->'callback_query'->'from') as f
        from public.webhook_inbox w
       where w.from_user_id = c.tg and w.chat_type = 'private'
       order by w.received_at desc limit 1
    ) lf on true
   order by coalesce(c.last_attempt_at, '-infinity'::timestamptz), c.sig_at desc
$function$;
revoke execute on function public.bot_start_join_due(integer, integer) from public, anon, authenticated;
grant execute on function public.bot_start_join_due(integer, integer) to service_role;

-- ── 4. the outcome write (atomic upsert; the reconciler's tries count toward the cap, a join resets the cycle) ──
create or replace function public.bot_start_join_record(
  _telegram_id bigint, _sig_at timestamptz, _outcome text, _via text default 'reconcile', _detail jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  _row public.bot_start_join_probes;
  _counted integer := case when _via = 'reconcile' then 1 else 0 end;
begin
  if _telegram_id is null or _telegram_id <= 0 then
    raise exception 'bot_start_join_record: bad telegram id';
  end if;
  if _outcome is null or _outcome not in ('onboarded', 'guest', 'staff', 'not_member', 'unknown', 'has_profile') then
    raise exception 'bot_start_join_record: bad outcome %', _outcome;
  end if;
  if _via is null or _via not in ('join', 'reconcile') then
    raise exception 'bot_start_join_record: bad via %', _via;
  end if;
  insert into public.bot_start_join_probes as p (
    telegram_id, cycle_at, attempts, last_attempt_at, last_outcome, last_via,
    join_seen_at, member_seen_at, onboarded_at, last_detail, updated_at)
  values (
    _telegram_id, coalesce(_sig_at, now()), _counted, now(), _outcome, _via,
    case when _via = 'join' then now() end,
    case when _outcome in ('onboarded', 'guest', 'staff') then now() end,
    case when _outcome = 'onboarded' then now() end,
    coalesce(_detail, '{}'::jsonb), now())
  on conflict (telegram_id) do update set
    attempts        = case when excluded.cycle_at > p.cycle_at then excluded.attempts else p.attempts + excluded.attempts end,
    cycle_at        = greatest(p.cycle_at, excluded.cycle_at),
    last_attempt_at = excluded.last_attempt_at,
    last_outcome    = excluded.last_outcome,
    last_via        = excluded.last_via,
    join_seen_at    = coalesce(excluded.join_seen_at, p.join_seen_at),
    member_seen_at  = coalesce(excluded.member_seen_at, p.member_seen_at),
    onboarded_at    = coalesce(p.onboarded_at, excluded.onboarded_at),
    last_detail     = excluded.last_detail,
    updated_at      = now()
  returning * into _row;
  return to_jsonb(_row);
end
$function$;
revoke execute on function public.bot_start_join_record(bigint, timestamptz, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.bot_start_join_record(bigint, timestamptz, text, text, jsonb) to service_role;

-- ── 4b. the historical seed, once (replay-safe): private /start senders of the last 30 days without a profile ──
insert into public.bot_start_join_probes (telegram_id, cycle_at)
select w.from_user_id, max(w.received_at)
  from public.webhook_inbox w
 where w.received_at > now() - interval '30 days'
   and w.chat_type = 'private' and w.text_preview like '/start%' and w.from_user_id > 0
   and not exists (select 1 from public.profiles pr where pr.telegram_id = w.from_user_id)
 group by w.from_user_id
on conflict (telegram_id) do nothing;

-- ── 5. THE DETECTOR: refused (or in the backfilled seed), later seen in an active-course chat (posted there, or the
--      bot saw the join / a member probe), still no profile `_grace` after being seen. Staff and guests (members the bot gives no account to —
--      already tracked as onboarding_guest_waiting) are not this failure. ──
create or replace function public.bot_start_join_stuck(_grace interval default interval '1 hour')
returns table (telegram_id bigint, refused_at timestamptz, seen_at timestamptz, seen_via text)
language sql stable security definer set search_path to 'public', 'pg_temp' as $function$
  with refused as (
    select u.tg, min(u.at) as refused_at from (
      select (a.details->>'telegram_id')::bigint as tg, a.created_at as at
        from public.admin_actions a
       where a.action = 'bot_start_refused_not_member'
         and a.created_at > now() - interval '14 days'
         and a.details->>'telegram_id' ~ '^[0-9]{1,15}$'
      union all
      -- the seed rows (a join-created row's cycle_at is the join itself, so a later post is still required)
      select p.telegram_id, p.cycle_at from public.bot_start_join_probes p
       where p.cycle_at > now() - interval '14 days' and p.last_via is distinct from 'join'
    ) u group by u.tg
  ), chats as (
    select ac.chat_id from public.bot_start_join_active_chats() ac
  ), seen as (
    select r.tg, r.refused_at,
           (select min(w.received_at) from public.webhook_inbox w
             where w.from_user_id = r.tg and w.received_at > r.refused_at
               and w.chat_id in (select chats.chat_id from chats)) as posted_at,
           case when p.join_seen_at > r.refused_at then p.join_seen_at end as joined_at,
           case when p.member_seen_at > r.refused_at then p.member_seen_at end as member_at,
           p.last_outcome, p.last_attempt_at, p.created_at as row_created_at
      from refused r
      left join public.bot_start_join_probes p on p.telegram_id = r.tg
     where r.tg > 0
       and not exists (select 1 from public.profiles pr where pr.telegram_id = r.tg)
  )
  select s.tg, s.refused_at,
         least(s.posted_at, s.joined_at, s.member_at),
         case least(s.posted_at, s.joined_at, s.member_at)
           when s.posted_at then 'posted' when s.joined_at then 'joined' else 'member_probe' end
    from seen s
   where coalesce(s.last_outcome, '') not in ('staff', 'guest')
     -- a freshly backfilled seed row the reconciler has not reached yet is pending, not stuck (2 h to work through it)
     and not (s.last_attempt_at is null and coalesce(s.row_created_at > now() - interval '2 hours', false))
     and least(s.posted_at, s.joined_at, s.member_at) is not null
     and least(s.posted_at, s.joined_at, s.member_at) < now() - coalesce(_grace, interval '1 hour')
$function$;
revoke execute on function public.bot_start_join_stuck(interval) from public, anon, authenticated;
grant execute on function public.bot_start_join_stuck(interval) to service_role;

-- ── 6. the watchdog (hourly :54): DMs the admins when someone is stuck, or when the reconciler stopped running.
--      Independent of the thing it watches: plain SQL over admin_actions / webhook_inbox / profiles, its own cron,
--      the alert through ops_net_post. Once per Tashkent day per state, again when the stuck count grows. Quiet
--      22:00–08:00 Tashkent (the reconciler sends nobody DMs then either — the morning run catches up first). ──
create or replace function public.bot_start_join_watchdog()
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  _stuck int;
  _sample text;
  _last timestamptz := (select max(created_at) from public.admin_actions
                         where action = 'start_join_reconcile' and created_at > now() - interval '2 days');
  _enabled boolean := coalesce(lower((select value->>'enabled' from public.platform_settings where key = 'start_join_reconcile')), 'true') <> 'false';
  _prev jsonb := (select value from public.app_settings where key = 'bot_start_join_watchdog_state');
  _key text := to_char(now() at time zone 'Asia/Tashkent', 'YYYY-MM-DD');
  _hour int := extract(hour from now() at time zone 'Asia/Tashkent')::int;
  _quiet boolean;
  _stale boolean;
  _text text := null;
  _tok text;
  _admin record;
  _alerted int := 0;
begin
  _quiet := _hour >= 22 or _hour < 8;
  select count(*), string_agg(s.telegram_id::text || ' (' || s.seen_via || ')', ', ' order by s.seen_at)
    into _stuck, _sample
    from (select * from public.bot_start_join_stuck(interval '1 hour') order by seen_at limit 50) s;
  _stale := _enabled and (_last is null or _last < now() - interval '2 hours');

  if not _quiet then
    if _stuck > 0 and (coalesce(_prev->>'stuck_day', '') <> _key or _stuck > coalesce((_prev->>'stuck_alerted')::int, 0)) then
      _text := '⚠️ Botni guruhga qo''shilishdan OLDIN bosgan ' || _stuck || ' kishi guruhda ko''rindi, lekin 1 soatdan beri '
            || 'akkaunti yo''q (start-join). Telegram id: ' || left(coalesce(_sample, ''), 600)
            || E'\nTekshirish: select * from bot_start_join_stuck(); select * from bot_start_join_probes;';
    end if;
    if _stale and coalesce(_prev->>'stale_day', '') <> _key then
      _text := coalesce(_text || E'\n\n', '') || '⚠️ start-join reconciler 2 soatdan beri ishlamadi '
            || '(cron bot-start-join-reconcile → telegram-bot-webhook). Oxirgi: '
            || coalesce(to_char(_last at time zone 'Asia/Tashkent', 'DD.MM HH24:MI'), 'hech qachon');
    end if;
  end if;

  if _text is not null then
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
            p_body       := jsonb_build_object('chat_id', _admin.telegram_id, 'text', _text),
            p_headers    := jsonb_build_object('Content-Type', 'application/json'),
            p_purpose    := 'bot_start_join_watchdog',
            p_timeout_ms := 5000);
          _alerted := _alerted + 1;
        exception when others then null; end;
      end loop;
    end if;
  end if;

  insert into public.app_settings (key, value)
  values ('bot_start_join_watchdog_state', jsonb_build_object(
    'checked_at', now(), 'stuck', _stuck, 'stale', _stale, 'last_run', _last, 'quiet', _quiet,
    'stuck_day',     case when _stuck = 0 then 'null'::jsonb
                          when _alerted > 0 then to_jsonb(_key) else coalesce(_prev->'stuck_day', 'null'::jsonb) end,
    'stuck_alerted', case when _stuck = 0 then '0'::jsonb
                          when _alerted > 0 then to_jsonb(_stuck) else coalesce(_prev->'stuck_alerted', '0'::jsonb) end,
    'stale_day',     case when _alerted > 0 and _stale then to_jsonb(_key) else coalesce(_prev->'stale_day', 'null'::jsonb) end))
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return jsonb_build_object('stuck', _stuck, 'stale', _stale, 'quiet', _quiet, 'alerted', _alerted);
end
$function$;
revoke execute on function public.bot_start_join_watchdog() from public, anon, authenticated;
grant execute on function public.bot_start_join_watchdog() to service_role;

-- ── 6b. a deploy heartbeat, so the first watchdog run (before the first reconcile tick) is not a false "never ran" ──
insert into public.admin_actions (action, details)
select 'start_join_reconcile', '{"status": "deployed", "source": "migration"}'::jsonb
 where not exists (select 1 from public.admin_actions where action = 'start_join_reconcile');

-- ── 7. settings (kill-switch) ──
insert into public.platform_settings (key, value)
values ('start_join_reconcile', '{"enabled": true, "batch": 8, "max_attempts": 12}'::jsonb)
on conflict (key) do nothing;

-- ── self-test (read-only: every helper is a SQL body, so only a call proves it plans; the write function runs inside
--    a sub-block that raises a sentinel right after, so its row is rolled back on the SUCCESS path too) ──
do $test$
declare
  _n int;
  _r jsonb;
begin
  if public.bot_start_join_backoff(0) <> interval '10 minutes' or public.bot_start_join_backoff(4) <> interval '2 hours'
     or public.bot_start_join_backoff(11) <> interval '24 hours' then
    raise exception 'self-test: bot_start_join_backoff';
  end if;
  select count(*) into _n from public.bot_start_join_active_chats();
  select count(*) into _n from public.bot_start_join_due(25, 12);
  select count(*) into _n from public.bot_start_join_stuck(interval '1 hour');
  begin
    _r := public.bot_start_join_record(1, now() - interval '1 day', 'not_member', 'reconcile', '{}'::jsonb);
    if (_r->>'attempts')::int <> 1 then raise exception 'self-test: first reconcile try must count 1, got %', _r->>'attempts'; end if;
    _r := public.bot_start_join_record(1, now() - interval '1 day', 'not_member', 'reconcile', '{}'::jsonb);
    if (_r->>'attempts')::int <> 2 then raise exception 'self-test: same cycle must count up, got %', _r->>'attempts'; end if;
    _r := public.bot_start_join_record(1, null, 'unknown', 'join', '{}'::jsonb);
    if (_r->>'attempts')::int <> 0 or _r->>'join_seen_at' is null then
      raise exception 'self-test: a join starts a new cycle and records the join, got %', _r;
    end if;
    _r := public.bot_start_join_record(1, now() - interval '2 days', 'onboarded', 'reconcile', '{}'::jsonb);
    if (_r->>'attempts')::int <> 1 or _r->>'onboarded_at' is null then
      raise exception 'self-test: an older signal stays in the current cycle, got %', _r;
    end if;
    raise exception 'bot_start_join_selftest_ok';
  exception when others then
    if sqlerrm <> 'bot_start_join_selftest_ok' then raise; end if;
  end;
  if exists (select 1 from public.bot_start_join_probes where telegram_id = 1) then
    raise exception 'self-test: the sentinel did not roll the test row back';
  end if;
end $test$;

-- ── schedule ──
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('bot-start-join-reconcile', 'bot-start-join-watchdog');
  perform cron.schedule('bot-start-join-reconcile', '10,25,40,55 * * * *', $cmd$ select public.ops_net_post(
    'https://cdyidatkegxwhtuoqxly.supabase.co/functions/v1/telegram-bot-webhook', '{"action": "start_join_reconcile"}'::jsonb,
    jsonb_build_object('Content-Type', 'application/json', 'apikey', public.cron_service_key(),
      'Authorization', 'Bearer ' || public.cron_service_key(), 'x-internal-secret', public.internal_fn_secret()),
    'bot-start-join-reconcile', 60000) $cmd$);
  perform cron.schedule('bot-start-join-watchdog', '54 * * * *', $cmd$ select public.bot_start_join_watchdog() $cmd$);
end $$;
