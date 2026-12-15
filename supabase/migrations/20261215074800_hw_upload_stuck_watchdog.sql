-- Detector for the Mini App homework-upload failure class (incident 2026-12-15).
--
-- 45 uploads by 18 students failed in 30 days ("Internet uzildi", never reached the server; root cause fixed in #363).
-- Each failure WAS recorded — client_error_events 'hw_upload_network_failed' etc. — but nobody was told:
-- client_error_watchdog only alarms on its own event classes, and these are event_type 'other' (alarm only past
-- 3000 events/hour). A signal nobody reads is not a signal.
--
-- hw_upload_stuck_watchdog(): students whose upload of a task failed in the last 24 h and who STILL have no submission
-- of that task (one that arrived later — or anywhere — clears them). 3 or more → DM to admins (08:00–22:00 Tashkent,
-- at most once per 20 h; an alert counts once it is ENQUEUED via ops_net_post — a rejected send lands in
-- ops_http_failures, the same limit as unwatched_signal_watchdog). A run with anything stuck, an alert or a read error
-- leaves a 'hw_upload_stuck_report' row; every run leaves its state in app_settings.
-- The beacon payload is client-supplied: assignment_id must be a canonical uuid, and a read error is reported, never
-- fatal — a watchdog that raises on every run is silently dead.

create or replace function public.hw_upload_stuck_watchdog(p_at timestamptz default now(), p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  _stuck int := 0;
  _list jsonb := '[]'::jsonb;
  _err text;
  _hour int := extract(hour from (p_at at time zone 'Asia/Tashkent'))::int;
  _state jsonb;
  _last timestamptz;
  _tok text;
  _admin record;
  _msg text;
  _dm int := 0;
  _due boolean;
begin
  begin
    with f as (
      select c.user_id, lower(c.extra->>'assignment_id') as aid, max(c.created_at) as last_at, count(*) as n,
             string_agg(distinct c.message, ',') as kinds
        from public.client_error_events c
       where c.event_type = 'other'
         and c.created_at > p_at - interval '24 hours' and c.created_at <= p_at
         and c.message in ('hw_upload_network_failed', 'hw_upload_retry_failed', 'hw_upload_not_confirmed', 'hw_file_unreadable')
         and c.user_id is not null
         and lower(coalesce(c.extra->>'assignment_id', '')) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       group by c.user_id, lower(c.extra->>'assignment_id')
    ), s as (
      select f.*, p.telegram_username
        from f left join public.profiles p on p.id = f.user_id
       where not exists (select 1 from public.homework_submissions h
                          where h.user_id = f.user_id and h.assignment_id = f.aid::uuid)
    )
    select (select count(distinct user_id) from s),
           coalesce((select jsonb_agg(jsonb_build_object('user', coalesce('@' || telegram_username, user_id::text),
                                                         'assignment_id', aid, 'tries', n, 'kinds', kinds, 'last_at', last_at)
                                      order by last_at desc)
                       from (select * from s order by last_at desc limit 25) t), '[]'::jsonb)
      into _stuck, _list;
  exception when others then
    _err := left(sqlerrm, 200); _stuck := 0; _list := '[]'::jsonb;
  end;

  if p_dry_run then
    return jsonb_build_object('dry_run', true, 'stuck_students', _stuck, 'stuck', _list, 'error', _err, 'checked_at', p_at);
  end if;

  select value into _state from public.app_settings where key = 'hw_upload_stuck_watchdog_state';
  _last := nullif(_state->>'last_alert_at', '')::timestamptz;
  _due := _stuck >= 3 and _hour between 8 and 21 and (_last is null or _last <= p_at - interval '20 hours');

  if _due then
    select string_agg(E'\n• ' || (x->>'user') || ' — ' || (x->>'tries') || ' urinish', '')
      into _msg from (select x from jsonb_array_elements(_list) x limit 10) t;
    _msg := '📤 Mini App: ' || _stuck || ' talaba vazifasini yuklay olmadi va hali topshirmagan (soʻnggi 24 soat):'
            || coalesce(_msg, '')
            || E'\n\nclient_error_events (hw_upload_*) va admin_actions "hw_upload_stuck_report" ni koʻring.';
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
            p_purpose    := 'hw_upload_stuck_watchdog',
            p_timeout_ms := 5000);
          _dm := _dm + 1;
        exception when others then null; end;
      end loop;
    end if;
  end if;

  if _stuck > 0 or _dm > 0 or _err is not null then
    begin
      insert into public.admin_actions (actor_user_id, action, details)
      values (null, 'hw_upload_stuck_report', jsonb_build_object(
        'stuck_students', _stuck, 'stuck', _list, 'alerted', _dm > 0, 'dm_gap', _due and _dm = 0, 'error', _err,
        'checked_at', p_at));
    exception when others then null; end;
  end if;

  insert into public.app_settings (key, value)
  values ('hw_upload_stuck_watchdog_state', jsonb_build_object(
    'stuck_students', _stuck, 'error', _err, 'checked_at', p_at,
    'last_alert_at', case when _dm > 0 then p_at::text else _state->>'last_alert_at' end))
  on conflict (key) do update set value = excluded.value;

  return jsonb_build_object('stuck_students', _stuck, 'dm_attempted', _dm, 'error', _err, 'checked_at', p_at);
end
$fn$;

revoke execute on function public.hw_upload_stuck_watchdog(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.hw_upload_stuck_watchdog(timestamptz, boolean) to service_role;

-- Self-test, inert by construction: only the dry run is called (no DM, no state, no admin_actions row). Shape only —
-- live traffic can add rows inside this transaction's window, so never assert a count.
do $$
declare _r jsonb;
begin
  if public.ops_is_failure_signal('hw_upload_stuck_report') then
    raise exception 'hw_upload_stuck_watchdog self-test: its report row would itself count as a failure signal';
  end if;
  _r := public.hw_upload_stuck_watchdog(now(), true);
  if _r->>'dry_run' is distinct from 'true' or jsonb_typeof(_r->'stuck_students') <> 'number'
     or jsonb_typeof(_r->'stuck') <> 'array' or _r->>'error' is not null then
    raise exception 'hw_upload_stuck_watchdog self-test: unexpected dry-run result %', _r;
  end if;
end $$;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'hw-upload-stuck-watchdog') then
    perform cron.unschedule('hw-upload-stuck-watchdog');
  end if;
  perform cron.schedule('hw-upload-stuck-watchdog', '58 * * * *', 'select public.hw_upload_stuck_watchdog()');
end $$;
