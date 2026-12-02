// PGlite harness for 20261202185122_bot_start_before_join.sql (started the bot before joining the group).
//
//   deno test -A --node-modules-dir=none --no-lock supabase/functions/_bot/testing/start-join-check.ts
//
// Builds the production shape of what the migration reads (admin_actions, webhook_inbox, profiles, groups, courses,
// group_module_topics, platform_settings, app_settings, user_roles, cron.job, ops_net_post, the secret helpers) on a
// real PostgreSQL (PGlite, PG 17), applies the file twice (replay-safe), then checks: grants (anon/authenticated run
// nothing, service_role runs everything); the due-list (refused + /start seed, profile excluded, older than 30 days
// excluded, from_user carried); backoff; the attempt cap; a new /start opens a new cycle; terminal outcomes; the
// detector (posted in an active chat / join recorded / grace / staff / non-active chat / profile); the watchdog alerts
// once and through ops_net_post; the cron jobs avoid :00.
// MIG_PATH=<file> tests a draft before it is written into its (edit-guarded) slot.
//
// CI NOTE: named *-check.ts so CI's `deno test supabase/functions/` never collects it (PGlite needs -A); the SQL
// side also self-tests at apply time. TEST INFRASTRUCTURE ONLY: no index.ts, never deployed.

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

const granted = (name: "read" | "env" | "net") => {
  try { return Deno.permissions.querySync({ name }).state === "granted"; } catch { return false; }
};
const CAN_RUN = granted("read") && granted("env") && granted("net");
const here = (p: string) => new URL(p, import.meta.url);
const lf = (s: string) => s.replace(/\r\n/g, "\n");

const SCHEMA = `
set timezone = 'UTC';
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema if not exists cron;
create table cron.job (jobid bigserial primary key, jobname text unique, schedule text, command text, active boolean default true);
create function cron.schedule(_name text, _sched text, _cmd text) returns bigint language sql as $$
  insert into cron.job (jobname, schedule, command) values (_name, _sched, _cmd)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid $$;
create function cron.unschedule(_id bigint) returns boolean language sql as $$ delete from cron.job where jobid = _id returning true $$;
create table public.ops_calls (id bigserial, url text, body jsonb, purpose text);
create function public.ops_net_post(p_url text, p_body jsonb default '{}'::jsonb, p_headers jsonb default '{}'::jsonb,
  p_purpose text default null, p_timeout_ms integer default 5000) returns bigint language sql as $$
  insert into public.ops_calls (url, body, purpose) values (p_url, p_body, p_purpose) returning id $$;
create function public.cron_service_key() returns text language sql as $$ select 'k' $$;
create function public.internal_fn_secret() returns text language sql as $$ select 's' $$;
create table public.admin_actions (id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text not null,
  target_user_id uuid, target_resource_type text, target_resource_id uuid, details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create table public.webhook_inbox (id bigserial primary key, received_at timestamptz not null default now(), update_type text,
  chat_id bigint, chat_type text, chat_title text, message_thread_id bigint, message_id bigint, from_user_id bigint,
  from_username text, text_preview text, raw_update jsonb, resolution jsonb);
create table public.profiles (id uuid primary key default gen_random_uuid(), telegram_id bigint unique, status text default 'active');
create type public.app_role as enum ('admin', 'superadmin', 'teacher', 'student');
create table public.user_roles (user_id uuid, role public.app_role);
create table public.courses (id uuid primary key default gen_random_uuid(), published boolean default false,
  telegram_channel_chat_id bigint, channel_group_id uuid);
create table public.groups (id uuid primary key default gen_random_uuid(), course_id uuid, homework_topic_url text, telegram_group_url text);
create table public.group_module_topics (group_id uuid, telegram_topic_url text);
create table public.platform_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now(), updated_by uuid);
create table public.app_settings (key text primary key, value jsonb not null, description text, updated_by uuid,
  updated_at timestamptz not null default now());
insert into public.platform_settings (key, value) values ('telegram', '{"bot_token": "T"}');
`;

const A = 9000000001, B = 9000000002, C = 9000000003, D = 9000000004;
const ACTIVE = -1004395060189, OTHER = -1009999999999;

Deno.test({
  name: CAN_RUN ? "start-join: 20261202185122 on PGlite" : "start-join: SKIPPED -- needs `deno test -A --node-modules-dir=none`",
  ignore: !CAN_RUN,
  sanitizeOps: false,
  sanitizeResources: false,
  fn: run,
});

async function run() {
  const spec = "npm:@electric-sql/pglite@" + "0.5.8";
  // deno-lint-ignore no-explicit-any
  const { PGlite } = (await import(spec)) as any;
  const MIG = lf(await Deno.readTextFile(Deno.env.get("MIG_PATH") ?? here("../../../migrations/20261202185122_bot_start_before_join.sql")));
  let pass = 0, fail = 0;
  const ok = (name: string, cond: boolean, detail?: unknown) => {
    if (cond) { pass++; console.log(`  PASS  ${name}`); }
    else { fail++; console.log(`  FAIL  ${name}${detail !== undefined ? "  — " + JSON.stringify(detail) : ""}`); }
  };
  // the watchdog is quiet 22:00-08:00 Tashkent; pin its clock so both branches are tested whenever this runs
  const HOUR_EXPR = "extract(hour from now() at time zone 'Asia/Tashkent')::int";
  if (!MIG.includes(HOUR_EXPR)) throw new Error("the watchdog's hour expression moved; update the harness");
  const migAt = (h: number) => MIG.replace(HOUR_EXPR, String(h));
  const db = await PGlite.create();
  await db.exec(SCHEMA);
  const q = async (sql: string, p: unknown[] = []): Promise<Row[]> => (await db.query(sql, p)).rows;
  const one = async (sql: string, p: unknown[] = []): Promise<Row> => (await q(sql, p))[0];
  const tryAs = async (role: string, sql: string): Promise<string | null> => {
    try {
      // deno-lint-ignore no-explicit-any
      await db.transaction(async (t: any) => { await t.exec(`set local role ${role}`); await t.query(sql); });
      return null;
    } catch (e) { return String((e as Error).message); }
  };

  // ── fixtures (before the apply: the migration backfills the /start seed from webhook_inbox) ──
  await db.exec(`
    insert into public.courses (id, published) values ('c0000000-0000-4000-8000-000000000001', true), ('c0000000-0000-4000-8000-000000000002', false);
    insert into public.groups (course_id, homework_topic_url) values
      ('c0000000-0000-4000-8000-000000000001', 'https://t.me/c/4395060189/5'),
      ('c0000000-0000-4000-8000-000000000002', 'https://t.me/c/9999999999/5');
    insert into public.profiles (telegram_id) values (${B});
    -- A: /start 2 days ago, no profile (the historical seed)
    insert into public.webhook_inbox (received_at, chat_id, chat_type, from_user_id, text_preview, raw_update) values
      (now() - interval '2 days', ${A}, 'private', ${A}, '/start', '{"message": {"from": {"id": ${A}, "username": "aa", "first_name": "Aa", "language_code": "uz"}}}'),
    -- B: /start but has a profile
      (now() - interval '2 days', ${B}, 'private', ${B}, '/start', '{"message": {"from": {"id": ${B}}}}'),
    -- C: /start 40 days ago only (outside the 30-day seed)
      (now() - interval '40 days', ${C}, 'private', ${C}, '/start', '{"message": {"from": {"id": ${C}}}}');
    -- D: refused 3 days ago (a "salom", not /start), no profile
    insert into public.admin_actions (action, details, created_at) values
      ('bot_start_refused_not_member', '{"telegram_id": ${D}, "dedupe_key": "${D}"}', now() - interval '3 days');
  `);
  // ── apply + replay ──
  try { await db.exec("begin;\n" + migAt(12) + "\ncommit;"); ok("A1 applies (self-test included)", true); }
  catch (e) { ok("A1 applies", false, String(e)); await db.close(); throw e; }
  try { await db.exec("begin;\n" + migAt(12) + "\ncommit;"); ok("A2 replays", true); }
  catch (e) { ok("A2 replays", false, String(e)); }
  ok("A3 the self-test left no row; the backfill took exactly the 30-day no-profile /start sender",
    JSON.stringify((await q("select telegram_id from public.bot_start_join_probes order by 1")).map((r) => Number(r.telegram_id))) === JSON.stringify([A]));
  ok("A4 a deploy heartbeat exists exactly once (replay-safe)",
    Number((await one("select count(*) n from public.admin_actions where action = 'start_join_reconcile'")).n) === 1);

  // ── grants ──
  for (const fn of ["bot_start_join_due(5, 12)", "bot_start_join_stuck()", "bot_start_join_watchdog()", "bot_start_join_active_chats()",
    "bot_start_join_record(5, null, 'unknown', 'join', '{}')", "bot_start_join_backoff(1)"]) {
    ok(`G anon cannot run ${fn}`, !!(await tryAs("anon", `select public.${fn}`)));
    ok(`G authenticated cannot run ${fn}`, !!(await tryAs("authenticated", `select public.${fn}`)));
  }
  ok("G anon cannot read the table", !!(await tryAs("anon", "select * from public.bot_start_join_probes")));
  ok("G service_role runs the due-list", (await tryAs("service_role", "select * from public.bot_start_join_due(5, 12)")) === null);

  // ── cron ──
  const jobs = await q("select jobname, schedule, command from cron.job order by jobname");
  ok("C1 two jobs scheduled once (replay-safe)", jobs.length === 2, jobs.map((j) => j.jobname));
  const rec = jobs.find((j) => j.jobname === "bot-start-join-reconcile");
  ok("C2 reconciler every 15 min, never :00", rec?.schedule === "10,25,40,55 * * * *");
  ok("C3 reconciler through ops_net_post with the internal secret + action",
    /ops_net_post/.test(rec?.command) && /x-internal-secret/.test(rec?.command) && /start_join_reconcile/.test(rec?.command));
  ok("C4 settings row with the kill-switch on", (await one("select value from public.platform_settings where key = 'start_join_reconcile'")).value?.enabled === true);

  const due = async () => await q("select * from public.bot_start_join_due(25, 12)");
  let d = await due();
  ok("D1 due = the seed /start sender + the refused one; profile and 40-day-old excluded",
    JSON.stringify(d.map((r) => Number(r.telegram_id)).sort()) === JSON.stringify([A, D]), d);
  ok("D2 from_user carried from the latest private message", d.find((r) => Number(r.telegram_id) === A)?.from_user?.username === "aa");
  ok("D3 a person with no private message gets a null from_user", d.find((r) => Number(r.telegram_id) === D)?.from_user === null);
  ok("D4 the limit is honored", (await q("select * from public.bot_start_join_due(1, 12)")).length === 1);

  // backoff: a not_member try → out for 10 minutes, back after
  const sigA = d.find((r) => Number(r.telegram_id) === A)!.sig_at;
  await q("select public.bot_start_join_record($1, $2, 'not_member', 'reconcile', '{}')", [A, sigA]);
  d = await due();
  ok("B1 just probed → not due (10-min backoff)", !d.some((r) => Number(r.telegram_id) === A));
  await db.exec(`update public.bot_start_join_probes set last_attempt_at = now() - interval '11 minutes' where telegram_id = ${A}`);
  d = await due();
  ok("B2 after the backoff → due again with attempts=1", Number(d.find((r) => Number(r.telegram_id) === A)?.attempts) === 1, d);
  await db.exec(`update public.bot_start_join_probes set attempts = 4, last_attempt_at = now() - interval '1 hour' where telegram_id = ${A}`);
  ok("B3 tries 4–6 wait 2 hours", !(await due()).some((r) => Number(r.telegram_id) === A));

  // the cap
  await db.exec(`update public.bot_start_join_probes set attempts = 12, last_attempt_at = now() - interval '30 days' where telegram_id = ${A}`);
  ok("K1 12 tries → never due again in this cycle", !(await due()).some((r) => Number(r.telegram_id) === A));
  ok("K2 a lower cap applies too", !(await q("select * from public.bot_start_join_due(25, 3)")).some((r) => Number(r.telegram_id) === A));
  await db.exec(`insert into public.webhook_inbox (received_at, chat_id, chat_type, from_user_id, text_preview, raw_update)
    values (now(), ${A}, 'private', ${A}, '/start', '{"message": {"from": {"id": ${A}, "username": "aa2"}}}');
    insert into public.admin_actions (action, details) values ('bot_start_refused_not_member', '{"telegram_id": ${A}}');`);
  d = await due();
  ok("K3 a NEW refusal opens a new cycle (attempts 0) and from_user is the latest private message",
    Number(d.find((r) => Number(r.telegram_id) === A)?.attempts) === 0 && d.find((r) => Number(r.telegram_id) === A)?.from_user?.username === "aa2", d);
  const r1 = await one("select public.bot_start_join_record($1, now(), 'not_member', 'reconcile', '{}') r", [A]);
  ok("K4 the first try of the new cycle counts 1", Number(r1.r.attempts) === 1, r1);

  // terminal outcomes
  await q("select public.bot_start_join_record($1, now() - interval '3 days', 'guest', 'reconcile', '{}')", [D]);
  ok("T1 guest ends the cycle", !(await due()).some((r) => Number(r.telegram_id) === D));
  ok("T2 bad outcome refused", !!(await tryAs("service_role", "select public.bot_start_join_record(5, null, 'nope', 'join', '{}')")));
  ok("T3 bad id refused", !!(await tryAs("service_role", "select public.bot_start_join_record(0, null, 'unknown', 'join', '{}')")));

  // ── the detector ──
  const E = 9100000001, F = 9100000002, G = 9100000003, H = 9100000004, I = 9100000005, J = 9100000006, K = 9100000007;
  await db.exec(`
    insert into public.admin_actions (action, details, created_at)
      select 'bot_start_refused_not_member', jsonb_build_object('telegram_id', t, 'dedupe_key', t::text), now() - interval '3 hours'
        from unnest(array[${E}, ${F}, ${G}, ${H}, ${I}, ${J}, ${K}]::bigint[]) t;
    insert into public.profiles (telegram_id) values (${I});
    insert into public.webhook_inbox (received_at, chat_id, chat_type, from_user_id, text_preview) values
      (now() - interval '2 hours',  ${ACTIVE}, 'supergroup', ${E}, 'salom'),   -- E: posted in 3-GURUH 2 h ago → stuck
      (now() - interval '30 minutes', ${ACTIVE}, 'supergroup', ${F}, 'salom'), -- F: only 30 min ago → grace
      (now() - interval '2 hours',  ${OTHER},  'supergroup', ${G}, 'salom'),   -- G: an unpublished course's chat → not
      (now() - interval '2 hours',  ${ACTIVE}, 'supergroup', ${H}, 'salom'),   -- H: staff → not
      (now() - interval '2 hours',  ${ACTIVE}, 'supergroup', ${I}, 'salom'),   -- I: has a profile → not
      (now() - interval '4 hours',  ${ACTIVE}, 'supergroup', ${K}, 'salom');   -- K: posted BEFORE the refusal → not
  `);
  await q("select public.bot_start_join_record($1, null, 'staff', 'reconcile', '{}')", [H]);
  await q("select public.bot_start_join_record($1, null, 'not_member', 'join', '{}')", [J]);
  await db.exec(`update public.bot_start_join_probes set join_seen_at = now() - interval '2 hours' where telegram_id = ${J}`);
  const stuck = await q("select * from public.bot_start_join_stuck()");
  const ids = stuck.map((r) => Number(r.telegram_id)).sort();
  ok("S1 stuck = posted in an active chat 2 h ago (E) + a join recorded 2 h ago (J)", JSON.stringify(ids) === JSON.stringify([E, J]), stuck);
  ok("S2 seen_via says how", stuck.find((r) => Number(r.telegram_id) === E)?.seen_via === "posted" &&
    stuck.find((r) => Number(r.telegram_id) === J)?.seen_via === "joined");
  ok("S3 a shorter grace includes F", (await q("select * from public.bot_start_join_stuck(interval '10 minutes')")).some((r) => Number(r.telegram_id) === F));
  ok("S4 the active chats = the published course's chat only", JSON.stringify((await q("select chat_id from public.bot_start_join_active_chats()")).map((r) => Number(r.chat_id))) === JSON.stringify([ACTIVE]));

  // ── the watchdog ──
  await db.exec(`insert into public.profiles (id, telegram_id) values ('a0000000-0000-4000-8000-00000000000a', 777);
                 insert into public.user_roles values ('a0000000-0000-4000-8000-00000000000a', 'admin');`);
  // the deploy heartbeat is 3 h old and no reconcile tick followed → stale
  await db.exec("update public.admin_actions set created_at = now() - interval '3 hours' where action = 'start_join_reconcile'");
  const w1 = (await one("select public.bot_start_join_watchdog() w")).w;
  const calls1 = await q("select * from public.ops_calls where purpose = 'bot_start_join_watchdog'");
  ok("W1 counts the stuck people and sees a stale reconciler heartbeat", Number(w1.stuck) === 2 && w1.stale === true, w1);
  ok("W2 one admin DM through ops_net_post naming both problems", calls1.length === 1 &&
    /start-join/.test(calls1[0].body.text) && /reconciler/.test(calls1[0].body.text) && Number(calls1[0].body.chat_id) === 777, calls1);
  await one("select public.bot_start_join_watchdog() w");
  ok("W3 the same state does not alert twice", (await q("select * from public.ops_calls where purpose = 'bot_start_join_watchdog'")).length === 1);
  await db.exec(`insert into public.admin_actions (action, details) values ('start_join_reconcile', '{}');
    update public.webhook_inbox set received_at = now() - interval '2 hours' where from_user_id = ${F};`);
  const w4 = (await one("select public.bot_start_join_watchdog() w")).w;
  const calls4 = await q("select * from public.ops_calls where purpose = 'bot_start_join_watchdog' order by id");
  ok("W4 a growing count alerts again; a fresh heartbeat is not stale", calls4.length === 2 && w4.stale === false && Number(w4.stuck) === 3, { w4, n: calls4.length });
  await db.exec(`insert into public.profiles (telegram_id) select unnest(array[${E}, ${F}, ${J}]::bigint[])`);
  const w0 = (await one("select public.bot_start_join_watchdog() w")).w;
  ok("W5a everyone healed → stuck 0, no alert", Number(w0.stuck) === 0 &&
    (await q("select * from public.ops_calls where purpose = 'bot_start_join_watchdog'")).length === 2, w0);
  await db.exec(`delete from public.profiles where telegram_id = ${F}`);
  await one("select public.bot_start_join_watchdog() w");
  ok("W5b a NEW stuck person the same day alerts again (the count was reset at 0)",
    (await q("select * from public.ops_calls where purpose = 'bot_start_join_watchdog'")).length === 3);
  // quiet hours: same state, the clock at 23:00 Tashkent → counted, nobody DMed
  await db.exec(migAt(23).slice(migAt(23).indexOf("create or replace function public.bot_start_join_watchdog()"),
    migAt(23).indexOf("revoke execute on function public.bot_start_join_watchdog()")));
  await db.exec("delete from public.app_settings where key = 'bot_start_join_watchdog_state'");
  const wq = (await one("select public.bot_start_join_watchdog() w")).w;
  ok("W6 quiet hours count but never DM", wq.quiet === true && Number(wq.stuck) === 1 &&
    (await q("select * from public.ops_calls where purpose = 'bot_start_join_watchdog'")).length === 3, wq);

  // the historical seed is watched too: a backfilled person (no refusal row) who posts in a group is stuck after 1 h
  const L = 9100000009;
  await db.exec(`insert into public.bot_start_join_probes (telegram_id, cycle_at) values (${L}, now() - interval '3 hours');
    insert into public.webhook_inbox (received_at, chat_id, chat_type, from_user_id) values (now() - interval '2 hours', ${ACTIVE}, 'supergroup', ${L});`);
  ok("S5a a just-backfilled seed row the reconciler has not reached is pending, not stuck",
    !(await q("select * from public.bot_start_join_stuck()")).some((r) => Number(r.telegram_id) === L));
  await db.exec(`update public.bot_start_join_probes set created_at = now() - interval '3 hours' where telegram_id = ${L};`);
  ok("S5b ...but after 2 h unreached, a seed person (no refusal row) seen in a group is stuck", (await q("select * from public.bot_start_join_stuck()")).some((r) => Number(r.telegram_id) === L));
  await db.exec(`update public.bot_start_join_probes set last_via = 'join', cycle_at = now() - interval '1 hour' where telegram_id = ${L}`);
  ok("S6 a join-created row needs a post AFTER the join", !(await q("select * from public.bot_start_join_stuck()")).some((r) => Number(r.telegram_id) === L));

  await db.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) throw new Error(`${fail} check(s) failed`);
}
