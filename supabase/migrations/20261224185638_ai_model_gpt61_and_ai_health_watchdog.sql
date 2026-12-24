-- Incident 2026-12-24: every AI feature dead for 13 days, nobody alerted.
--
-- OpenAI shut down gpt-5-mini in its API on 2026-12-11 (developers.openai.com/api/docs/deprecations; replacement
-- gpt-6.1-terra, $1 / $5 per MTok). Every AI path named that model and had no working fallback (no LOVABLE_API_KEY,
-- no ANTHROPIC_API_KEY), so from 12-11 every call returned 404 "The model `gpt-5-mini` has been deprecated":
--   * lesson tutor (study-assistant):   0 answers since 12-12 (~148 questions; students saw "busy, try again")
--   * curator question assistant:       402 question_assist rows 'failed'
--   * teacher-question triage (live):   ~390 runs with ai_failed
--   * support agent (Yordam):           every support_ai_calls row ok = false
-- The failures WERE recorded (ai_chat_metrics, question_assist.error, support_ai_calls, question_triage_run), but no
-- watchdog read any of them. The code fix (same PR) moves every default to gpt-6.1-terra and makes a removed model
-- fall back to it at run time. This migration does the two DB legs:
--
--   1. The two settings rows that PIN gpt-5-mini (both features are currently off: challenge.qa.mode = 'off',
--      challenge_tasks.enabled = false) are repointed, with OpenAI's current price, so turning them on works.
--      Only a value that is still exactly 'gpt-5-mini' is changed: an owner's later choice is never overwritten.
--   2. ai_health_watchdog(): per AI feature, attempts vs successes in the last 6 h. A feature with 3+ FAILED attempts
--      and at most a quarter of attempts succeeding is down (not "zero successes": some triage rows succeed without
--      calling the model, and the 12-20 outage replay read 4 attempts / 1 ok there) → Telegram DM to admins (08:00–21:59 Tashkent, at most once per 6 h unless the set of
--      down features changes). Every run leaves its state in app_settings; a run with a down feature, an alert or a
--      read error leaves an 'ai_health_report' row. A read error is reported, never fatal.

-- ─────────────────────────── 1. settings pins ───────────────────────────

update public.platform_settings
   set value = jsonb_set(jsonb_set(value, '{qa,models,openai}', '"gpt-6.1-terra"'),
                         '{qa,price_usd_per_mtok,openai}', '[1, 5]'),
       updated_at = now()
 where key = 'challenge'
   and value #>> '{qa,models,openai}' = 'gpt-5-mini';

update public.platform_settings
   set value = jsonb_set(jsonb_set(value, '{ai_models,openai}', '"gpt-6.1-terra"'),
                         '{ai_prices,openai}', '[1, 5]'),
       updated_at = now()
 where key = 'challenge_tasks'
   and value #>> '{ai_models,openai}' = 'gpt-5-mini';

-- ─────────────────────────── 2. detector ───────────────────────────

create or replace function public.ai_health_watchdog(p_at timestamptz default now(), p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $fn$
declare
  _since timestamptz := p_at - interval '6 hours';
  _features jsonb := '[]'::jsonb;
  _down text[] := '{}';
  _err text;
  _a int; _ok int;
  _hour int := extract(hour from (p_at at time zone 'Asia/Tashkent'))::int;
  _state jsonb;
  _last timestamptz;
  _prev text[];
  _due boolean := false;
  _tok text;
  _admin record;
  _msg text;
  _dm int := 0;
  _label jsonb := jsonb_build_object(
    'lesson_tutor', 'Dars yordamchisi (study-assistant)',
    'question_assistant', 'Kurator savol yordamchisi (question_assist)',
    'question_triage', 'Savol triaji (question_triage)',
    'support_agent', 'Yordam agenti (support_ai_calls)');
begin
  -- Each feature is read in its own block: one broken read must not blind the others.
  begin
    select count(*), count(*) filter (where success) into _a, _ok
      from public.ai_chat_metrics where created_at > _since and created_at <= p_at;
    _features := _features || jsonb_build_object('feature', 'lesson_tutor', 'attempts', _a, 'ok', _ok);
  exception when others then _err := concat_ws('; ', _err, 'lesson_tutor: ' || left(sqlerrm, 120)); end;

  begin
    select count(*) filter (where status in ('failed', 'drafted', 'approved', 'rejected')),
           count(*) filter (where status in ('drafted', 'approved', 'rejected'))
      into _a, _ok
      from public.question_assist where created_at > _since and created_at <= p_at;
    _features := _features || jsonb_build_object('feature', 'question_assistant', 'attempts', _a, 'ok', _ok);
  exception when others then _err := concat_ws('; ', _err, 'question_assistant: ' || left(sqlerrm, 120)); end;

  begin
    -- Guarded casts: a malformed counter in one row must not blind this block (or fail the deploy self-test).
    select coalesce(sum(t.processed), 0), coalesce(sum(greatest(t.processed - t.ai_failed, 0)), 0)
      into _a, _ok
      from (select case when details->>'processed' ~ '^[0-9]{1,9}$' then (details->>'processed')::int else 0 end as processed,
                   case when details->>'ai_failed' ~ '^[0-9]{1,9}$' then (details->>'ai_failed')::int else 0 end as ai_failed
              from public.admin_actions
             where action = 'question_triage_run' and created_at > _since and created_at <= p_at) t;
    _features := _features || jsonb_build_object('feature', 'question_triage', 'attempts', _a, 'ok', _ok);
  exception when others then _err := concat_ws('; ', _err, 'question_triage: ' || left(sqlerrm, 120)); end;

  begin
    select count(*), count(*) filter (where ok) into _a, _ok
      from public.support_ai_calls where created_at > _since and created_at <= p_at;
    _features := _features || jsonb_build_object('feature', 'support_agent', 'attempts', _a, 'ok', _ok);
  exception when others then _err := concat_ws('; ', _err, 'support_agent: ' || left(sqlerrm, 120)); end;

  select coalesce(array_agg(f->>'feature' order by f->>'feature'), '{}')
    into _down
    from jsonb_array_elements(_features) f
   where (f->>'attempts')::int - (f->>'ok')::int >= 3 and (f->>'ok')::int * 4 <= (f->>'attempts')::int;

  if p_dry_run then
    return jsonb_build_object('dry_run', true, 'features', _features, 'down', to_jsonb(_down), 'error', _err,
                              'checked_at', p_at);
  end if;

  select value into _state from public.app_settings where key = 'ai_health_watchdog_state';
  _last := nullif(_state->>'last_alert_at', '')::timestamptz;
  select coalesce(array_agg(x order by x), '{}') into _prev
    from jsonb_array_elements_text(coalesce(_state->'last_alert_down', '[]'::jsonb)) x;
  _due := cardinality(_down) > 0 and _hour between 8 and 21
          and (_last is null or _last <= p_at - interval '6 hours' or _down is distinct from _prev);

  if _due then
    select string_agg(E'\n• ' || coalesce(_label->>(f->>'feature'), f->>'feature') || ' — '
                      || (f->>'attempts') || ' urinish, ' || (f->>'ok') || ' muvaffaqiyatli', '')
      into _msg
      from jsonb_array_elements(_features) f
     where (f->>'feature') = any(_down);
    _msg := '🤖 AI ishlamayapti (soʻnggi 6 soat):' || coalesce(_msg, '')
            || E'\n\nAvval xato matnini koʻring: ai_chat_errors, question_assist.error, support_ai_calls.error. '
            || 'Koʻpincha sabab — OpenAI modelni oʻchirgani yoki API kalit/kredit.';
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
            p_purpose    := 'ai_health_watchdog',
            p_timeout_ms := 5000);
          _dm := _dm + 1;
        exception when others then null; end;
      end loop;
    end if;
  end if;

  if cardinality(_down) > 0 or _dm > 0 or _err is not null then
    begin
      insert into public.admin_actions (actor_user_id, action, details)
      values (null, 'ai_health_report', jsonb_build_object(
        'down', to_jsonb(_down), 'features', _features, 'alerted', _dm > 0, 'dm_gap', _due and _dm = 0,
        'error', _err, 'checked_at', p_at));
    exception when others then null; end;
  end if;

  insert into public.app_settings (key, value)
  values ('ai_health_watchdog_state', jsonb_build_object(
    'down', to_jsonb(_down), 'features', _features, 'error', _err, 'checked_at', p_at,
    'last_alert_at', case when _dm > 0 then p_at::text else _state->>'last_alert_at' end,
    'last_alert_down', case when _dm > 0 then to_jsonb(_down) else coalesce(_state->'last_alert_down', '[]'::jsonb) end))
  on conflict (key) do update set value = excluded.value;

  return jsonb_build_object('down', to_jsonb(_down), 'features', _features, 'dm_attempted', _dm, 'error', _err,
                            'checked_at', p_at);
end
$fn$;

revoke execute on function public.ai_health_watchdog(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.ai_health_watchdog(timestamptz, boolean) to service_role;

-- Self-test, inert by construction: only the dry run is called (no DM, no state, no admin_actions row). Shape only —
-- live traffic can add rows inside this transaction's window, and at deploy time the features ARE down (the code fix
-- deploys in the same run), so never assert a count or an empty 'down'.
do $$
declare _r jsonb;
begin
  if public.ops_is_failure_signal('ai_health_report') then
    raise exception 'ai_health_watchdog self-test: its report row would itself count as a failure signal';
  end if;
  _r := public.ai_health_watchdog(now(), true);
  if _r->>'dry_run' is distinct from 'true' or jsonb_typeof(_r->'features') <> 'array'
     or jsonb_array_length(_r->'features') <> 4 or jsonb_typeof(_r->'down') <> 'array' or _r->>'error' is not null then
    raise exception 'ai_health_watchdog self-test: unexpected dry-run result %', _r;
  end if;
end $$;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'ai-health-watchdog') then
    perform cron.unschedule('ai-health-watchdog');
  end if;
  perform cron.schedule('ai-health-watchdog', '48 * * * *', 'select public.ai_health_watchdog()');
end $$;
