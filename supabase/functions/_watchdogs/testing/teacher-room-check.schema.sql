-- Minimal schema + the LIVE (2026-12-02) bodies of what 20261202042534 changes. See teacher-room-check.ts.
create role anon; create role authenticated; create role service_role;
create type app_role as enum ('admin', 'teacher', 'student', 'superadmin');
create table platform_settings (key text primary key, value jsonb);
create table app_settings (key text primary key, value jsonb);
create table groups (id uuid primary key, name text, course_id uuid, teacher_id uuid);
create table group_teachers (group_id uuid, teacher_id uuid);
create table profiles (id uuid primary key, group_id uuid, name text, last_name text, telegram_username text,
  telegram_id bigint, status text default 'active', archived_at timestamptz);
create table user_roles (user_id uuid, role app_role);
create table homework_submissions (id uuid primary key default gen_random_uuid(), user_id uuid, score int, score_is_stale boolean,
  submitted_at timestamptz, scored_at timestamptz);
create table teacher_questions (id uuid primary key default gen_random_uuid(), group_id uuid, asked_at timestamptz,
  answered_at timestamptz, status text);
create table teacher_room_posts (day date not null, kind text not null check (kind in ('morning', 'evening')),
  claimed_at timestamptz not null default now(), attempts int not null default 1, message_id bigint, sent_at timestamptz,
  error text, constraint teacher_room_posts_pkey primary key (day, kind));
create table ops_calls (purpose text, body jsonb);
create function public.ops_net_post(p_url text, p_body jsonb, p_headers jsonb default '{}'::jsonb, p_purpose text default null,
  p_timeout_ms int default 5000) returns bigint language sql as $$ insert into ops_calls values (p_purpose, p_body); select 1::bigint $$;

CREATE OR REPLACE FUNCTION public.teacher_room_claim(_day date, _kind text)
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with c as (
    insert into public.teacher_room_posts (day, kind) values (_day, _kind)
    on conflict (day, kind) do update
      set attempts = teacher_room_posts.attempts + 1, claimed_at = now(), error = null
      where teacher_room_posts.message_id is null and teacher_room_posts.claimed_at < now() - interval '10 minutes'
    returning 1)
  select exists (select 1 from c);
$function$;

CREATE OR REPLACE FUNCTION public.teacher_room_stats(_from timestamp with time zone, _to timestamp with time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with cfg as (select coalesce(value -> 'course_ids', '[]'::jsonb) c from public.platform_settings where key = 'teacher_room'),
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

CREATE OR REPLACE FUNCTION public.teacher_room_watchdog()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  _cfg jsonb := coalesce((select value from public.platform_settings where key = 'teacher_room'), '{}'::jsonb);
  _enabled boolean := coalesce(lower(_cfg->>'enabled'), 'true') <> 'false';
  _local timestamp := now() at time zone 'Asia/Tashkent';
  _today date := _local::date;
  _prev jsonb := (select value from public.app_settings where key = 'teacher_room_watchdog_state');
  _missing text[] := '{}';
  _k text; _hour int; _row record; _msg text; _tok text; _admin record; _alerted text[] := '{}';
begin
  if _enabled then
    foreach _k in array array['morning', 'evening'] loop
      begin
        _hour := coalesce((_cfg->>(_k || '_hour'))::int, case when _k = 'morning' then 9 else 21 end);
      exception when others then _hour := case when _k = 'morning' then 9 else 21 end;
      end;
      if _local >= _today + make_interval(hours => _hour, mins => 45) then
        select * into _row from public.teacher_room_posts where day = _today and kind = _k;
        if _row is null or _row.message_id is null then
          _missing := array_append(_missing, _k || coalesce(' (' || left(_row.error, 120) || ')', ''));
        end if;
      end if;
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
    'checked_at', now(), 'enabled', _enabled, 'missing', to_jsonb(_missing),
    'alerted_for', case when cardinality(_alerted) > 0 then to_jsonb(_today::text || ':' || array_to_string(_missing, ','))
                        else coalesce(_prev->'alerted_for', 'null'::jsonb) end))
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('missing', to_jsonb(_missing), 'alerted', cardinality(_alerted) > 0);
end
$function$;
