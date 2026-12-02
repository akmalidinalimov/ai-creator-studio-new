-- Curators' daily posts for every course (owner, 2026-12-02: "do the same for teachers group as well … for AI Creators
-- 7.0 and for Claude Studio course teachers, their daily statistics … send the post into Telegram group").
--
-- teacher-room (20261011063000) posts the morning greeting and the evening statistics into ONE chat, «KURATORLAR 6.0»,
-- for 6.0's groups. Now it posts per ROOM (platform_settings.teacher_room.rooms):
--   kuratorlar_6          «KURATORLAR 6.0»  (-1004449580466)  6.0                   unchanged
--   kuratorlar_7          «KURATORLAR 7.0»  (-1005621724187)  AI CREATORS CHALLENGE 7.0   (bot made admin 2026-12-01)
--   kuratorlar_7_claude   «KURATORLAR 7.0»                    CLAUDE STUDIO, a second titled message there (owner's
--                                                             choice: no separate CLAUDE STUDIO curators group yet)
-- Group posts only — no private DMs (owner).
--
-- 1. teacher_room_posts gets a `room` column; the key becomes (day, kind, room). Existing rows are room kuratorlar_6.
-- 2. teacher_room_claim_room(day, kind, room): the per-room claim. The old teacher_room_claim(day, kind) keeps working
--    for room kuratorlar_6 (an old function instance during the deploy cannot double-post).
-- 3. teacher_room_stats_for(from, to, course_ids): the per-room statistics — teacher_room_stats with the course list
--    as an argument (asserted identical below).
-- 4. teacher_room_watchdog checks every room (it checked the one chat).
--
-- Live bodies md5-pinned (2026-12-02). Executed in PGlite before the PR
-- (supabase/functions/_watchdogs/testing/teacher-room-check.ts).

set local lock_timeout = '15s';

-- 1. one post per room
alter table public.teacher_room_posts add column if not exists room text not null default 'kuratorlar_6';
do $pk$
begin
  if (select array_agg(a.attname::text order by k.ord)
        from pg_constraint c
        cross join lateral unnest(c.conkey) with ordinality k(attnum, ord)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
       where c.conrelid = 'public.teacher_room_posts'::regclass and c.contype = 'p') is distinct from array['day', 'kind', 'room'] then
    alter table public.teacher_room_posts drop constraint teacher_room_posts_pkey;
    alter table public.teacher_room_posts add constraint teacher_room_posts_pkey primary key (day, kind, room);
  end if;
end
$pk$;

-- 2. claims
create or replace function public.teacher_room_claim_room(_day date, _kind text, _room text)
returns boolean language sql security definer set search_path to 'public' as $function$
  with c as (
    insert into public.teacher_room_posts (day, kind, room) values (_day, _kind, _room)
    on conflict (day, kind, room) do update
      set attempts = teacher_room_posts.attempts + 1, claimed_at = now(), error = null
      where teacher_room_posts.message_id is null and teacher_room_posts.claimed_at < now() - interval '10 minutes'
    returning 1)
  select exists (select 1 from c);
$function$;
revoke execute on function public.teacher_room_claim_room(date, text, text) from public, anon, authenticated;
grant execute on function public.teacher_room_claim_room(date, text, text) to service_role;

do $claim$
begin
  if md5((select prosrc from pg_proc where oid = 'public.teacher_room_claim(date,text)'::regprocedure)) = 'd533e4794092372b7669f5e1e3e84e31' then
    -- the old two-argument claim = the kuratorlar_6 room (its ON CONFLICT (day, kind) no longer matches the key)
    execute $f$
create or replace function public.teacher_room_claim(_day date, _kind text)
returns boolean language sql security definer set search_path to 'public' as $body$
  select public.teacher_room_claim_room(_day, _kind, 'kuratorlar_6');   -- per-room since 20261202042534
$body$;
$f$;
  elsif position('teacher_room_claim_room' in (select prosrc from pg_proc where oid = 'public.teacher_room_claim(date,text)'::regprocedure)) = 0 then
    raise exception 'teacher_room_claim changed since it was reviewed (2026-12-02) — refusing to patch';
  end if;
end
$claim$;

-- 3. statistics for a given course list (body = teacher_room_stats with the course list as an argument)
create or replace function public.teacher_room_stats_for(_from timestamptz, _to timestamptz, _course_ids jsonb)
returns jsonb language sql stable security definer set search_path to 'public' as $function$
  with cfg as (select coalesce(_course_ids, '[]'::jsonb) c),
  g as (
    select g.id, g.name from public.groups g, cfg
     where g.course_id::text in (select jsonb_array_elements_text(cfg.c))
       and (g.teacher_id is not null or exists (select 1 from public.group_teachers gt where gt.group_id = g.id))),
  t as (
    select g.id gid, p.id, p.name, p.last_name, p.telegram_username
      from g join public.profiles p
        on p.id = (select teacher_id from public.groups where id = g.id)
        or p.id in (select gt.teacher_id from public.group_teachers gt where gt.group_id = g.id)),
  stu as (select p.id, p.group_id from public.profiles p join g on g.id = p.group_id
          where p.status = 'active' and p.archived_at is null),
  hw as (
    select s.group_id gid,
           count(*) filter (where h.scored_at >= _from and h.scored_at < _to and h.score is not null) graded,
           count(*) filter (where h.submitted_at >= _from and h.submitted_at < _to) submitted,
           count(*) filter (where h.submitted_at is not null and (h.score is null or h.score_is_stale)) pending
      from public.homework_submissions h join stu s on s.id = h.user_id
     group by s.group_id),
  q as (
    select q.group_id gid,
           count(*) filter (where q.asked_at >= _from and q.asked_at < _to) asked,
           count(*) filter (where q.answered_at >= _from and q.answered_at < _to and q.status = 'answered') answered,
           count(*) filter (where q.status = 'open') open,
           max(extract(epoch from (now() - q.asked_at)) / 60) filter (where q.status = 'open') oldest_min,
           percentile_cont(0.5) within group (order by extract(epoch from (q.answered_at - q.asked_at)) / 60)
             filter (where q.answered_at >= _from and q.answered_at < _to and q.status = 'answered') median_min
      from public.teacher_questions q join g on g.id = q.group_id
     group by q.group_id)
  select coalesce(jsonb_agg(jsonb_build_object(
           'group_id', g.id, 'group_name', g.name,
           'teachers', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'last_name', t.last_name,
                                                                    'username', t.telegram_username)), '[]'::jsonb)
                          from t where t.gid = g.id),
           'graded', coalesce(hw.graded, 0), 'submitted', coalesce(hw.submitted, 0), 'pending', coalesce(hw.pending, 0),
           'asked', coalesce(q.asked, 0), 'answered', coalesce(q.answered, 0), 'open', coalesce(q.open, 0),
           'oldest_min', round(coalesce(q.oldest_min, 0)), 'median_min', round(q.median_min::numeric, 1))
         order by g.name), '[]'::jsonb)
    from g left join hw on hw.gid = g.id left join q on q.gid = g.id;
$function$;
revoke execute on function public.teacher_room_stats_for(timestamptz, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.teacher_room_stats_for(timestamptz, timestamptz, jsonb) to service_role;

-- 4. the watchdog checks every room
do $wd$
begin
  if md5((select prosrc from pg_proc where oid = 'public.teacher_room_watchdog()'::regprocedure)) <> '89417eaf4f3484d7871b1a3f5de51c5a'
     and position('/* per room */' in (select prosrc from pg_proc where oid = 'public.teacher_room_watchdog()'::regprocedure)) = 0 then
    raise exception 'teacher_room_watchdog changed since it was reviewed (2026-12-02) — refusing to patch';
  end if;
end
$wd$;

create or replace function public.teacher_room_watchdog()
returns jsonb language plpgsql security definer set search_path to 'public', 'pg_temp' as $function$
declare
  _cfg jsonb := coalesce((select value from public.platform_settings where key = 'teacher_room'), '{}'::jsonb);
  _enabled boolean := coalesce(lower(_cfg->>'enabled'), 'true') <> 'false';
  _local timestamp := now() at time zone 'Asia/Tashkent';
  _today date := _local::date;
  _prev jsonb := (select value from public.app_settings where key = 'teacher_room_watchdog_state');
  _rooms text[];
  _missing text[] := '{}';
  _r text; _k text; _hour int; _row record; _msg text; _tok text; _admin record; _alerted text[] := '{}';
begin
  /* per room */ -- 20261202042534: every room of platform_settings.teacher_room.rooms (the old shape = kuratorlar_6)
  _rooms := case when jsonb_typeof(_cfg->'rooms') = 'array'
                 then array(select nullif(btrim(x->>'key'), '') from jsonb_array_elements(_cfg->'rooms') x)
                 else array['kuratorlar_6'] end;
  if _enabled then
    foreach _r in array _rooms loop
      continue when _r is null;
      foreach _k in array array['morning', 'evening'] loop
        begin
          _hour := coalesce((_cfg->>(_k || '_hour'))::int, case when _k = 'morning' then 9 else 21 end);
        exception when others then _hour := case when _k = 'morning' then 9 else 21 end;
        end;
        if _local >= _today + make_interval(hours => _hour, mins => 45) then
          select * into _row from public.teacher_room_posts where day = _today and kind = _k and room = _r;
          if _row is null or _row.message_id is null then
            _missing := array_append(_missing, _r || ' ' || _k || coalesce(' (' || left(_row.error, 120) || ')', ''));
          end if;
        end if;
      end loop;
    end loop;
  end if;

  if cardinality(_missing) > 0 and coalesce(_prev->>'alerted_for', '') <> (_today::text || ':' || array_to_string(_missing, ',')) then
    _msg := '⚠️ KURATORLAR guruhiga bugungi xabar(lar) yuborilmadi: ' || array_to_string(_missing, '; ')
            || E'\n\nTekshirish: teacher_room_posts, admin_actions (teacher_room_*).';
    select value->>'bot_token' into _tok from public.platform_settings where key = 'telegram';
    if coalesce(_tok, '') <> '' then
      for _admin in
        select distinct p.telegram_id from public.profiles p
          join public.user_roles ro on ro.user_id = p.id and ro.role in ('admin', 'superadmin')
         where p.telegram_id is not null and p.status = 'active' limit 3
      loop
        begin
          perform public.ops_net_post(
            p_url        := 'https://api.telegram.org/bot' || _tok || '/sendMessage',
            p_body       := jsonb_build_object('chat_id', _admin.telegram_id, 'text', left(_msg, 3900)),
            p_headers    := jsonb_build_object('Content-Type', 'application/json'),
            p_purpose    := 'teacher_room_watchdog',
            p_timeout_ms := 5000);
          _alerted := array_append(_alerted, _admin.telegram_id::text);
        exception when others then null; end;
      end loop;
    end if;
  end if;

  insert into public.app_settings (key, value)
  values ('teacher_room_watchdog_state', jsonb_build_object(
    'checked_at', now(), 'enabled', _enabled, 'rooms', to_jsonb(_rooms), 'missing', to_jsonb(_missing),
    'alerted_for', case when cardinality(_alerted) > 0 then to_jsonb(_today::text || ':' || array_to_string(_missing, ','))
                        else coalesce(_prev->'alerted_for', 'null'::jsonb) end))
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('missing', to_jsonb(_missing), 'alerted', cardinality(_alerted) > 0);
end
$function$;

-- 5. the rooms (the old chat_id/course_ids keys stay for teacher_room_stats() and old readers)
update public.platform_settings
   set value = value || jsonb_build_object('rooms', jsonb_build_array(
     jsonb_build_object('key', 'kuratorlar_6', 'chat_id', -1004449580466, 'thread_id', null,
                        'course_ids', jsonb_build_array('f502f631-2104-4834-b6c2-702cd3080e27'), 'title', null, 'challenge', true),
     jsonb_build_object('key', 'kuratorlar_7', 'chat_id', -1005621724187, 'thread_id', null,
                        'course_ids', jsonb_build_array('a13b606e-11d3-47e5-a2ff-6815790f7311'),
                        'title', 'AI CREATORS CHALLENGE 7.0', 'challenge', true),
     jsonb_build_object('key', 'kuratorlar_7_claude', 'chat_id', -1005621724187, 'thread_id', null,
                        'course_ids', jsonb_build_array('36e79750-6dd6-4f1d-ac6f-c74c7237ec86'),
                        'title', 'CLAUDE STUDIO', 'challenge', false)))
 where key = 'teacher_room' and not (value ? 'rooms');

-- Self-test (read-only): the per-room statistics equal the old function for the old course list, and the new rooms
-- report their courses' taught groups.
do $selftest$
declare
  _from timestamptz := now() - interval '1 day';
  _to timestamptz := now();
  _old jsonb;
  _new jsonb;
  _n7 int;
  _ncs int;
begin
  _old := public.teacher_room_stats(_from, _to);
  _new := public.teacher_room_stats_for(_from, _to,
            (select coalesce(value -> 'course_ids', '[]'::jsonb) from public.platform_settings where key = 'teacher_room'));
  if _old is distinct from _new then
    raise exception 'teacher_room_stats_for differs from teacher_room_stats for the same courses — refusing';
  end if;
  _n7 := jsonb_array_length(public.teacher_room_stats_for(_from, _to, '["a13b606e-11d3-47e5-a2ff-6815790f7311"]'::jsonb));
  _ncs := jsonb_array_length(public.teacher_room_stats_for(_from, _to, '["36e79750-6dd6-4f1d-ac6f-c74c7237ec86"]'::jsonb));
  if _n7 < 1 or _ncs < 1 then
    raise exception 'teacher room self-test: 7.0 has % taught group(s), CLAUDE STUDIO % — expected at least 1 each', _n7, _ncs;
  end if;
  raise notice 'teacher room self-test: passed (7.0 groups %, CLAUDE STUDIO groups %)', _n7, _ncs;
end
$selftest$;
