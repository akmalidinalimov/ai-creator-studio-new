-- Username twins: the detector and the engine's lookup (2026-12-03, the Barno twin). The heal is the NEXT file
-- (20261203080704_teacher_username_twin_heal.sql), split so a drift abort there cannot hold these back.
--
-- WHY. An admin added the teacher @AI_Barno to «AC CHALLENGE 7.0 | 3-GURUH» on 2026-12-01. admin-create-students
-- matched profiles by telegram_username only; Barno's real account (telegram_id 5254716648, the one the bot loads)
-- still carried her OLD name @A_Barnoshka — she renamed herself on 2026-11-30 — so the engine created a second,
-- username-only account and made IT the group's teacher. The bot resolves people by telegram_id: it told her she
-- taught nothing. The twin could never link (the real account holds the id), and the bot's username stamp on the real
-- account failed 22+ times (admin_actions telegram_username_conflict) — recorded, never alerted: identity_split_pairs()
-- (20261006164500, :47) excludes every pair in which either side has a teacher/admin role, and its watchdog also skips
-- pairs outside a student group. Teachers were invisible to it twice over.
--
-- WHAT
--   1. username_twin_pairs(days): THE twin query — a non-archived profile with no telegram_id whose username was last
--      used (webhook_inbox, last N days) by a Telegram user another profile holds. No role exclusion. service_role only.
--   2. resolve_telegram_usernames(names[], days): the same lookup for admin-create-students (username-identity.ts):
--      @username -> the most recent sender's telegram_id -> the profile holding it, so the engine reuses that profile
--      instead of minting a twin. service_role only. The edge function falls back to today's behaviour (visibly,
--      platform_error_log) while this function does not exist yet: functions deploy before migrations.
--   3. username_twin_watchdog() hourly at :11 (pure SQL, no edge call: E12 n/a): every twin, admin DM 08:00–21:59
--      Tashkent through ops_net_post, one alert per twin per 20 h. Pairs the older identity_split_watchdog (:47)
--      already DMs about (student pairs with a group) are left to it. State: app_settings.username_twin_watchdog_state.
--      Cost: one 30-day pass over webhook_inbox (≈16k rows; 50 ms warm, ≈6 s cold on 2026-12-03), the same class as
--      identity_split_pairs' hourly 60-day pass.
-- Executed end-to-end in PGlite: supabase/functions/_watchdogs/testing/username-twin-check.ts

-- ───────────────────────────── 1. the twin query + the engine's lookup ─────────────────────────────
create or replace function public.username_twin_pairs(p_days integer default 30)
returns table (b_id uuid, a_id uuid, username text, telegram_id bigint, last_seen timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  -- B: not archived, no telegram_id, its username last used (p_days) by Telegram user tid; A: the profile holding tid.
  -- The LATEST sender per username only (Telegram usernames are unique at any moment): the same contract as
  -- resolve_telegram_usernames and identity_split_pairs, so a name that moved between people is never a false twin.
  with seen as (
    select distinct on (lower(w.from_username)) lower(w.from_username) as uname, w.from_user_id as tid,
           w.received_at as last_seen
      from public.webhook_inbox w
     where w.from_username is not null and w.from_user_id is not null
       and w.received_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))
     order by lower(w.from_username), w.received_at desc
  )
  select b.id, a.id, b.telegram_username::text, s.tid, s.last_seen
    from public.profiles b
    join seen s on s.uname = lower(replace(b.telegram_username, '@', ''))
    join public.profiles a on a.telegram_id = s.tid and a.id <> b.id
   where b.telegram_id is null
     and b.archived_at is null
$fn$;

revoke execute on function public.username_twin_pairs(integer) from public, anon, authenticated;
grant execute on function public.username_twin_pairs(integer) to service_role;

create or replace function public.resolve_telegram_usernames(p_usernames text[], p_days integer default 30)
returns table (username text, telegram_id bigint, last_seen timestamptz, holder_id uuid, holder_username text,
               holder_archived boolean)
language sql
stable
security definer
set search_path = public, pg_temp
as $fn$
  -- @username -> the Telegram user who most recently sent us an update under it (last p_days) -> the profile holding
  -- that id. Telegram usernames are unique at any moment, so the latest sender is the current holder.
  with wanted as (
    select distinct lower(regexp_replace(btrim(u), '^@+', '')) as uname
      from unnest(coalesce(p_usernames, '{}'::text[])) as u
     where nullif(btrim(u), '') is not null
  ), seen as (
    select distinct on (lower(w.from_username)) lower(w.from_username) as uname, w.from_user_id as tid, w.received_at
      from public.webhook_inbox w
     where w.from_username is not null and w.from_user_id is not null
       and w.received_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))
       and lower(w.from_username) in (select uname from wanted)
     order by lower(w.from_username), w.received_at desc
  )
  select s.uname, s.tid, s.received_at, p.id, p.telegram_username::text,
         case when p.id is null then null else (p.archived_at is not null or p.status::text = 'archived') end
    from seen s
    left join public.profiles p on p.telegram_id = s.tid
$fn$;

revoke execute on function public.resolve_telegram_usernames(text[], integer) from public, anon, authenticated;
grant execute on function public.resolve_telegram_usernames(text[], integer) to service_role;

-- ───────────────────────────── 2. the detector ─────────────────────────────
create or replace function public.username_twin_watchdog(p_at timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare
  _hour int := extract(hour from (p_at at time zone 'Asia/Tashkent'))::int;
  _found int := 0;
  _covered int := 0;
  _new int := 0;
  _lines text;
  _msg text;
  _tok text;
  _admin record;
  _dm int := 0;
begin
  drop table if exists pg_temp._twin;
  create temporary table _twin on commit drop as
    select t.b_id, t.a_id, t.username, t.telegram_id, t.last_seen,
           coalesce(nullif(trim(coalesce(pa.name, '') || ' ' || coalesce(pa.last_name, '')), ''), '?') as a_name,
           pa.telegram_username::text as a_username,
           coalesce(nullif(trim(coalesce(pb.name, '') || ' ' || coalesce(pb.last_name, '')), ''), '?') as b_name,
           (select string_agg(r.role::text, ',' order by r.role::text) from public.user_roles r where r.user_id = t.a_id) as a_roles,
           (select string_agg(r.role::text, ',' order by r.role::text) from public.user_roles r where r.user_id = t.b_id) as b_roles,
           (select string_agg(distinct g.name, ', ') from public.groups g
             where g.teacher_id = t.b_id
                or exists (select 1 from public.group_teachers gt where gt.group_id = g.id and gt.teacher_id = t.b_id)) as b_teaches,
           (select g.name from public.groups g where g.id = pb.group_id) as b_group
      from public.username_twin_pairs(30) t
      join public.profiles pa on pa.id = t.a_id
      join public.profiles pb on pb.id = t.b_id;
  select count(*) into _found from pg_temp._twin;

  -- identity_split_watchdog (:47) already DMs about a student pair with a group: never the same pair twice
  delete from pg_temp._twin x
   where exists (select 1 from public.identity_split_pairs() s
                  where s.b_id = x.b_id and (s.a_group is not null or s.b_group is not null));
  get diagnostics _covered = row_count;
  -- one alert per twin per 20 h
  delete from pg_temp._twin x
   where exists (select 1 from public.admin_actions a
                  where a.action = 'username_twin_alerted' and a.target_user_id = x.b_id
                    and a.created_at > p_at - interval '20 hours');
  select count(*) into _new from pg_temp._twin;

  if _new > 0 and _hour between 8 and 21 then
    select string_agg(E'\n• @' || x.username || ' — bot hisobi: ' || x.a_name
                      || ' (@' || coalesce(x.a_username, '—') || coalesce(', ' || x.a_roles, '') || ')'
                      || ', ikkinchi hisob: ' || x.b_name || coalesce(' (' || x.b_roles || ')', '')
                      || coalesce(', ustoz: ' || x.b_teaches, '') || coalesce(', guruh: ' || x.b_group, ''),
                      '' order by x.username)
      into _lines from (select * from pg_temp._twin order by username limit 15) x;
    _msg := '👥 Bitta odam — ikkita hisob: ' || _new || coalesce(_lines, '')
            || E'\n\nBot odamni Telegram ID orqali taniydi: «ikkinchi hisob»ga berilgan rol va guruhlar unga ishlamaydi. '
            || 'Ularni bot hisobiga oʻtkazing, ikkinchisini arxivlang.';
    select value->>'bot_token' into _tok from public.platform_settings where key = 'telegram';
    if coalesce(_tok, '') <> '' then
      for _admin in
        select distinct p.telegram_id from public.profiles p
          join public.user_roles ro on ro.user_id = p.id and ro.role in ('admin', 'superadmin')
         where p.telegram_id is not null limit 3
      loop
        begin
          perform public.ops_net_post(
            p_url        := 'https://api.telegram.org/bot' || _tok || '/sendMessage',
            p_body       := jsonb_build_object('chat_id', _admin.telegram_id, 'text', left(_msg, 3900), 'disable_web_page_preview', true),
            p_headers    := jsonb_build_object('Content-Type', 'application/json'),
            p_purpose    := 'username_twin_watchdog',
            p_timeout_ms := 5000);
          _dm := _dm + 1;
        exception when others then null; end;
      end loop;
    end if;
    if _dm > 0 then
      insert into public.admin_actions (actor_user_id, action, target_user_id, details)
      select null, 'username_twin_alerted', x.b_id, jsonb_build_object(
               'a', x.a_id, 'username', x.username, 'telegram_id', x.telegram_id, 'last_seen', x.last_seen, 'at', p_at)
        from (select * from pg_temp._twin order by username limit 15) x;
    end if;
  end if;

  insert into public.app_settings (key, value)
  values ('username_twin_watchdog_state', jsonb_build_object(
    'found', _found, 'covered_by_identity_split', _covered, 'new', _new, 'dm_attempted', _dm, 'checked_at', p_at))
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('found', _found, 'covered_by_identity_split', _covered, 'new', _new, 'dm_attempted', _dm,
                            'checked_at', p_at);
end
$fn$;

revoke execute on function public.username_twin_watchdog(timestamptz) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'username-twin-watchdog') then
    perform cron.unschedule('username-twin-watchdog');
  end if;
  perform cron.schedule('username-twin-watchdog', '11 * * * *', 'select public.username_twin_watchdog()');
end $$;
