-- Gated channel: CLAUDE MONTAJ admits only members of the lesson channels (owner, 2026-12-04).
--   allowed: AC CHALLENGE 7.0 | DARSLIKLAR (-1003974685645), CLAUDE STUDIO | DARSLIKLAR (-1004450754958)
--   join request from a member -> approved; from anyone else -> left PENDING (never declined); a direct join (old open
--   link) by a non-member -> removed (ban + unban). Added/approved by an admin -> untouched.
-- Logic: supabase/functions/telegram-bot-webhook/gated-channel.ts (instant legs: chat_join_request + chat_member).
-- This file: the per-person table, the atomic recorder, the config/kill-switch, registry rows, and the 15-min
-- reconciler cron (re-checks pending/unverified people; keeps chat_join_request in the webhook's allowed_updates;
-- creates the request-to-join link once and sends it to admins).
-- Kill-switch: update platform_settings set value = value || '{"enabled": false}' where key = 'gated_channels'.

create table if not exists public.gated_channel_joins (
  chat_id          bigint not null,
  telegram_id      bigint not null,
  username         text,
  kind             text not null check (kind in ('request', 'direct')),
  state            text not null check (state in ('pending', 'approved', 'allowed', 'removed', 'unverified', 'gone')),
  allowed_via      bigint,
  attempts         integer not null default 0,
  last_error       text,
  created_at       timestamptz not null default now(),
  last_checked_at  timestamptz,
  decided_at       timestamptz,
  primary key (chat_id, telegram_id)
);
create index if not exists gated_channel_joins_due_idx on public.gated_channel_joins (last_checked_at nulls first)
  where state in ('pending', 'unverified');
alter table public.gated_channel_joins enable row level security;
revoke all on table public.gated_channel_joins from public, anon, authenticated;
grant select, insert, update, delete on table public.gated_channel_joins to service_role;

-- One row per person per gated channel; every check bumps attempts. A newer event of another kind replaces the old
-- one (e.g. a removed direct joiner who later sends a request). Final states stamp decided_at once (a repeat keeps the
-- original time). A stale non-final write (webhook vs reconcile race) cannot undo a final decision of the same kind made
-- in the last 10 minutes.
create or replace function public.gated_channel_record(
  p_chat_id bigint, p_telegram_id bigint, p_username text, p_kind text, p_state text,
  p_allowed_via bigint default null, p_error text default null)
returns void
language sql
security definer
set search_path = public, pg_temp
as $fn$
  insert into public.gated_channel_joins as g
         (chat_id, telegram_id, username, kind, state, allowed_via, attempts, last_error, last_checked_at, decided_at)
  values (p_chat_id, p_telegram_id, p_username, p_kind, p_state, p_allowed_via, 1, left(p_error, 300), now(),
          case when p_state in ('approved', 'allowed', 'removed', 'gone') then now() end)
  on conflict (chat_id, telegram_id) do update
     set username        = coalesce(excluded.username, g.username),
         kind            = excluded.kind,
         state           = excluded.state,
         allowed_via     = coalesce(excluded.allowed_via, g.allowed_via),
         attempts        = case when g.state = excluded.state and g.kind = excluded.kind then g.attempts + 1 else 1 end,
         last_error      = excluded.last_error,
         last_checked_at = now(),
         decided_at      = case when excluded.state in ('approved', 'allowed', 'removed', 'gone')
                                then case when g.state = excluded.state then coalesce(g.decided_at, now()) else now() end
                                else null end
   where not (excluded.state in ('pending', 'unverified') and g.kind = excluded.kind
              and g.state in ('approved', 'allowed', 'removed', 'gone')
              and g.decided_at > now() - interval '10 minutes');
$fn$;
revoke execute on function public.gated_channel_record(bigint, bigint, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.gated_channel_record(bigint, bigint, text, text, text, bigint, text) to service_role;

-- The request-to-join link the bot creates once (reconciler), kept in the config.
create or replace function public.gated_channel_set_invite_link(p_chat_id bigint, p_link text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $fn$
declare _n int;
begin
  -- only an array of channels is rewritten (order kept), and only when THIS channel still has no link
  update public.platform_settings p
     set value = jsonb_set(p.value, '{channels}', (
           select jsonb_agg(case when (c->>'chat_id')::bigint = p_chat_id
                                 then c || jsonb_build_object('invite_link', p_link) else c end order by o)
             from jsonb_array_elements(p.value->'channels') with ordinality as e(c, o))),
         updated_at = now()
   where p.key = 'gated_channels'
     and jsonb_typeof(p.value->'channels') = 'array'
     and exists (select 1 from jsonb_array_elements(p.value->'channels') c
                  where (c->>'chat_id')::bigint = p_chat_id and coalesce(c->>'invite_link', '') = '');
  get diagnostics _n = row_count;
  return _n > 0;
end
$fn$;
revoke execute on function public.gated_channel_set_invite_link(bigint, text) from public, anon, authenticated;
grant execute on function public.gated_channel_set_invite_link(bigint, text) to service_role;

insert into public.platform_settings (key, value)
values ('gated_channels', jsonb_build_object('enabled', true, 'channels', jsonb_build_array(jsonb_build_object(
  'chat_id', -1005865557122, 'title', 'CLAUDE MONTAJ',
  'allow_from', jsonb_build_array(-1003974685645, -1004450754958),
  'allow_titles', jsonb_build_array('AC CHALLENGE 7.0 | DARSLIKLAR', 'CLAUDE STUDIO | DARSLIKLAR'),
  'invite_link', null))))
on conflict (key) do nothing;

insert into public.ops_signal_registry (action, verdict, watched_by, ceiling_24h, note) values
  ('gated_channel_failed', 'alert', null, 0,
   'CLAUDE MONTAJ gate: approve / remove / unban / webhook / invite-link call to Telegram failed (details.step). A failed unban leaves a person banned.')
on conflict (action) do nothing;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'gated-channel-reconcile';
  perform cron.schedule('gated-channel-reconcile', '13,28,43,58 * * * *', $cmd$ select public.ops_net_post(
    'https://cdyidatkegxwhtuoqxly.supabase.co/functions/v1/telegram-bot-webhook', '{"action": "gated_channel_reconcile"}'::jsonb,
    jsonb_build_object('Content-Type', 'application/json', 'apikey', public.cron_service_key(),
      'Authorization', 'Bearer ' || public.cron_service_key(), 'x-internal-secret', public.internal_fn_secret()),
    'gated-channel-reconcile', 60000) $cmd$);
end $$;
