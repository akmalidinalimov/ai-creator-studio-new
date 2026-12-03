// PGlite end-to-end check of 20261203190045_unwatched_signal_watchdog.sql. Not a *.test.ts on purpose (CI's
// `deno test supabase/functions/` must not fetch PGlite).
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/unwatched-signal-check.ts
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const here = (p: string) => new URL(p, import.meta.url);
const lf = (s: string) => s.replace(/\r\n/g, "\n");
const MIG = lf(await Deno.readTextFile(Deno.args[0] ?? here("../../../migrations/20261203190045_unwatched_signal_watchdog.sql")));
let failures = 0;
const ok = (c: boolean, m: string, extra?: unknown) => {
  if (!c) { failures++; console.log("FAIL " + m, extra === undefined ? "" : JSON.stringify(extra)); } else console.log("ok   " + m);
};

const SCHEMA = `
set timezone = 'UTC';
create role anon; create role authenticated; create role service_role;
create schema cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text);
create function cron.schedule(_n text, _s text, _c text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (_n, _s, _c) returning jobid $$;
create function cron.unschedule(_n text) returns boolean language sql as $$
  with d as (delete from cron.job where jobname = _n returning 1) select exists (select 1 from d) $$;
create table public.admin_actions (id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text not null,
  target_user_id uuid, target_resource_type text, target_resource_id uuid, details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create table public.platform_settings (key text primary key, value jsonb not null);
create table public.app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table public.profiles (id uuid primary key, telegram_id bigint);
create table public.user_roles (user_id uuid not null, role text not null);
create table public.test_outbox (id bigserial primary key, url text, body jsonb, purpose text);
create function public.ops_net_post(p_url text, p_body jsonb, p_headers jsonb default '{}'::jsonb, p_purpose text default null,
  p_timeout_ms int default 5000) returns bigint language sql as $$
  insert into public.test_outbox (url, body, purpose) values (p_url, p_body, p_purpose) returning id $$;
-- live ops_redact_secrets (2026-12-03); backslashes doubled for the JS template literal
create function public.ops_redact_secrets(p_text text) returns text language sql immutable as $$
  select regexp_replace(coalesce(p_text, ''),
    '(bot[0-9]+:[A-Za-z0-9_-]{20,}|[Bb]earer\\s+[A-Za-z0-9._-]{20,}|eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.?[A-Za-z0-9_-]*|[A-Fa-f0-9]{40,})',
    '<redacted>', 'g') $$;
insert into platform_settings values ('telegram', '{"bot_token":"T"}');
insert into profiles values ('a0000000-0000-4000-8000-000000000001', 111), ('a0000000-0000-4000-8000-000000000002', 222),
  ('a0000000-0000-4000-8000-000000000003', null);
insert into user_roles values ('a0000000-0000-4000-8000-000000000001', 'admin'), ('a0000000-0000-4000-8000-000000000002', 'student'),
  ('a0000000-0000-4000-8000-000000000003', 'superadmin');
`;

const db = new PGlite();
await db.exec(SCHEMA);
// history from before the install must never alert
await db.exec(`insert into admin_actions (action, details, created_at) values
  ('brand_new_thing_failed', '{"old":true}', now() - interval '2 hours'),
  ('badge_dm_failed', '{"old":true}', now() - interval '1 hour')`);
await db.exec(MIG);
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Row;
// "now" for the checks: 10:00 Tashkent tomorrow (05:00 UTC), comfortably after install
const T0 = (await one(`select (date_trunc('day', now() at time zone 'Asia/Tashkent') + interval '1 day 10 hours')
                         at time zone 'Asia/Tashkent' as t`)).t as Date;
const at = (h: number) => new Date(T0.getTime() + h * 3600e3).toISOString();
const add = (action: string, h: number, details = "{}") =>
  db.query(`insert into admin_actions (action, details, created_at) values ($1, $2::jsonb, $3)`, [action, details, at(h)]);
const run = async (h: number, dry = false) => (await one(`select public.unwatched_signal_watchdog($1, $2) r`, [at(h), dry])).r as Row;
const sigs = (r: Row) => (r.signals as Row[]).map((s) => `${s.signal}:${s.kind}:${s.n}`).sort();
const outbox = async () => Number((await one(`select count(*) n from test_outbox`)).n);

// install
ok((await one(`select count(*) n from cron.job where jobname = 'unwatched-signal-watchdog' and schedule = '35 * * * *'`)).n == 1, "cron scheduled at :35");
ok((await one(`select count(*) n from ops_signal_registry`)).n >= 40, "registry seeded");
ok(!(await one(`select count(*) n from admin_actions where action = 'unwatched_signal_alerted'`)).n, "self-test wrote no alert row");
ok(await outbox() === 0, "self-test sent nothing");

// naming rule
for (const [a, exp] of [["badge_dm_failed", true], ["support_agent_row_failed", true], ["membership_gate_indeterminate", true],
  ["grade_card_stale_pending", true], ["badge_dm_sent", false], ["hw_capture_loss_watchdog_ALARM", false],
  ["unwatched_signal_alerted", false], ["client_error_report", false], ["question_triage_run", false],
  ["challenge_xp_reconciled", false], ["ops_health_router_crashed", true], ["support_lost_heal", false],
  ["orphan_rows_removed", false], ["stale_cards_backfilled", false]] as Array<[string, boolean]>) {
  ok((await one(`select public.ops_is_failure_signal($1) v`, [a])).v === exp, `ops_is_failure_signal(${a}) = ${exp}`);
}

// 1. pre-install history ignored; info actions ignored
await add("badge_dm_sent", -0.5);
let r = await run(0, true);
ok(r.candidates === 0, "pre-install rows and info actions never alert", r);

// 2. unregistered failure → alert; 'alert' verdict over ceiling 0 → alert; expected under ceiling → quiet;
//    watched over ceiling → alert; ALARM rows ignored
await add("brand_new_thing_failed", -3, '{"why":"x"}');
await add("badge_dm_failed", -2, '{"error":"Bad Request: failed to get HTTP URL content"}');
for (let i = 0; i < 5; i++) await add("support_state_interrupted", -1);          // expected, ceiling 10
for (let i = 0; i < 6; i++) await add("auto_register_failed", -1);              // watched, ceiling 6 → 6 is not > 6
for (let i = 0; i < 4; i++) await add("lead_insert_failed", -1);                // watched, ceiling 3 → over
await add("hw_capture_loss_watchdog_ALARM", -1);
await add("menu_button_sync_failed", -1);                                       // alert, ceiling 3 → under
r = await run(0, true);
ok(JSON.stringify(sigs(r)) === JSON.stringify(["badge_dm_failed:no_watcher:1", "brand_new_thing_failed:unregistered:1",
  "lead_insert_failed:over_ceiling:4"].sort()), "classification", sigs(r));
ok((r.signals as Row[])[0].kind === "unregistered", "unregistered signals listed first");
ok(await outbox() === 0, "dry run sends nothing");

// 3. real run in daytime: one DM per admin with a telegram id (admin 111 only), alert rows recorded
r = await run(0);
ok(r.dm_attempted === 1, "DMs the one admin with a Telegram id", r);
const msg = (await one(`select body->>'text' t, body->>'chat_id' c, purpose from test_outbox order by id desc limit 1`)) as Row;
ok(msg.c === "111" && msg.purpose === "unwatched_signal_watchdog", "sent to admin via ops_net_post", msg);
ok(/brand_new_thing_failed — 1 marta.*YANGI tur/.test(msg.t) && /lead_insert_failed — 4 marta.*chegara 3/.test(msg.t), "message names signal, count, kind", msg.t);
ok((await one(`select count(*) n from admin_actions where action = 'unwatched_signal_alerted'`)).n == 3, "3 alert rows recorded");

// 4. within 20 h: new rows of an alerted signal do not re-alert
await add("badge_dm_failed", 5);
r = await run(6, true);
ok(!sigs(r).some((s) => s.startsWith("badge_dm_failed")), "no re-alert within 20 h", sigs(r));

// 5. after 20 h: only rows NEWER than the last alert count; a signal with none stays quiet
r = await run(21, true);
ok(sigs(r).includes("badge_dm_failed:no_watcher:1"), "re-alerts after 20 h counting only new rows", sigs(r));
ok(!sigs(r).some((s) => s.startsWith("brand_new_thing_failed")), "fixed signal (no new rows) stays quiet", sigs(r));

// 6. quiet hours (23:00 Tashkent): nothing sent, nothing recorded, so it is alerted in the morning
const before = await outbox();
r = await run(13);
ok(r.dm_attempted === 0 && (await outbox()) === before, "no DM in quiet hours", r);
r = await run(22.5);
ok(r.dm_attempted === 1 && sigs(r).includes("badge_dm_failed:no_watcher:1"), "morning run alerts what the night held", r);

// 7. state written, install baseline preserved
const st = (await one(`select value v from app_settings where key = 'unwatched_signal_watchdog_state'`)).v as Row;
ok(!!st.installed_at && st.checked_at && st.candidates !== undefined, "state keeps installed_at and last result", st);

// 8. re-applying the migration is safe (pipeline never does, but a manual replay must not wipe the registry edits)
await db.exec(`update ops_signal_registry set ceiling_24h = 99 where action = 'badge_dm_failed'`);
await db.exec(MIG);
ok((await one(`select ceiling_24h c from ops_signal_registry where action = 'badge_dm_failed'`)).c === 99, "replay keeps registry edits");

// 9. secrets in details never reach Telegram
await add("token_leak_failed", 30, '{"error":"POST https://tg.invalid/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ/sendMessage failed"}');
r = await run(30);
const leak = (await one(`select body->>'text' t from test_outbox order by id desc limit 1`)).t as string;
ok(leak.includes("token_leak_failed") && leak.includes("<redacted>") && !leak.includes("AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ"), "bot token redacted in the DM", leak);

// 10. more than 12 signals: only the 12 shown are marked alerted; the rest alert on the next run
for (let i = 0; i < 15; i++) await add(`burst_${String(i).padStart(2, "0")}_failed`, 31);
r = await run(31.5);
ok(r.candidates === 15, "15 candidates", r.candidates);
const marked = Number((await one(`select count(*) n from admin_actions where action = 'unwatched_signal_alerted' and details->>'signal' like 'burst_%'`)).n);
ok(marked === 12, "only the 12 shown are marked alerted", marked);
r = await run(32.5, true);
ok(r.candidates === 3, "the 3 not shown are still due", r.candidates);

// 11. no admin reachable: state says dm_gap instead of staying silent
await db.exec(`delete from user_roles`);
await add("orphan_gap_failed", 33);
r = await run(33.5);
ok(r.dm_attempted === 0 && r.dm_gap === true, "dm_gap recorded when nobody can be DMed", r);
ok(((await one(`select value v from app_settings where key = 'unwatched_signal_watchdog_state'`)).v as Row).dm_gap === true, "dm_gap in state");

console.log(failures ? `\n${failures} FAILED` : "\nALL OK");
if (failures) Deno.exit(1);
