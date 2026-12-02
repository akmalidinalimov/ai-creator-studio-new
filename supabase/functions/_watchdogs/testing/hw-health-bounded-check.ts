// PGlite end-to-end check of 20261202182756_hw_health_bounded_cron_reads.sql against the LIVE bodies of 2026-12-02
// (md5-asserted). Not a *.test.ts on purpose (CI's `deno test supabase/functions/` must not fetch PGlite).
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/hw-health-bounded-check.ts \
//     supabase/migrations/20261202182756_hw_health_bounded_cron_reads.sql
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

const here = (p: string) => new URL(p, import.meta.url);
const schema = (await Deno.readTextFile(here("./hw-health-bounded-check.schema.sql"))).replace(/\r\n/g, "\n");
const mig = (await Deno.readTextFile(Deno.args[0])).replace(/\r\n/g, "\n");
const db = new PGlite();
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL: " + m); console.log("ok  " + m); };
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Record<string, any>;
const n = async (sql: string) => Number((await one(sql)).n);

await db.exec(schema);
for (const [fn, md5] of Object.entries({
  hw_dm_health_stats: "ec482da0c1217a6dacade5cfb9e01045",
  badge_dm_health_stats: "7665a9070fac9028c8f53906f5d26514",
  recent_cron_failures: "810db26c67758a5c5b71985ce889129b",
})) {
  ok((await one("select md5(prosrc) m from pg_proc where proname = $1", [fn])).m === md5, `${fn} copy matches the prod md5`);
}

// cron history: 30 runs 20 days old, the two drainers' last successes, failures 30 min and 3 h ago
await db.exec(`
  insert into cron.job (jobid, jobname) values (1, 'notify-homework-submission-every-minute'),
    (2, 'notify-badge-award-every-minute'), (3, 'other');
  select setval('cron.job_jobid_seq', 3);
  insert into cron.job_run_details (jobid, status, start_time) select 3, 'succeeded', now() - interval '20 days' + g * interval '1 minute'
    from generate_series(1, 30) g;
  insert into cron.job_run_details (jobid, status, start_time) values
    (3, 'failed', now() - interval '3 hours'), (1, 'succeeded', now() - interval '61 seconds'),
    (1, 'failed', now() - interval '40 seconds'), (3, 'failed', now() - interval '30 minutes'),
    (2, 'succeeded', now() - interval '121 seconds');
  insert into app_settings (key, value) values ('teacher_room_watchdog_state', jsonb_build_object('checked_at', now()));
`);
const strip = (j: Record<string, unknown>) => { const { checked_at: _c, ...r } = j; return JSON.stringify(r); };
const before = {
  hw: (await one("select public.hw_dm_health_stats() j")).j,
  badge: (await one("select public.badge_dm_health_stats() j")).j,
  rcf: (await one("select public.recent_cron_failures() c")).c,
};
ok(before.hw.drainer_age_sec >= 60 && before.hw.drainer_age_sec <= 63, `live body: drainer_age_sec ${before.hw.drainer_age_sec}`);

await db.exec(mig).catch((e) => { throw new Error("migration failed: " + e.message); });
ok(true, "migration applied (self-test passed)");
await db.exec(mig);
ok(true, "replay applied (no double patch)");
for (const fn of ["hw_dm_health_stats", "badge_dm_health_stats", "recent_cron_failures"]) {
  const src = (await one("select prosrc from pg_proc where proname = $1", [fn])).prosrc as string;
  ok(src.split("/* bounded cron history */").length === 2, `${fn}: marker exactly once`);
  ok(src.includes("order by d") && src.includes("desc limit 20000"), `${fn}: reads only the newest 20000 runs`);
}

const after = {
  hw: (await one("select public.hw_dm_health_stats() j")).j,
  badge: (await one("select public.badge_dm_health_stats() j")).j,
  rcf: (await one("select public.recent_cron_failures() c")).c,
};
ok(Object.keys(after.hw).sort().join() === Object.keys(before.hw).sort().join() && Object.keys(after.hw).length === 17,
  "hw_dm_health_stats: the same 17 keys");
ok(strip(after.hw) === strip(before.hw), `hw_dm_health_stats: same values on the same data (${strip(after.hw)})`);
ok(strip(after.badge) === strip(before.badge), `badge_dm_health_stats: same values (${strip(after.badge)})`);
ok(after.rcf === before.rcf && after.rcf === 2, `recent_cron_failures: same count (${after.rcf}: the 30-min and 40-s failures)`);

// a drainer with no success among the newest 20000 runs reports the existing "never" sentinel (> 300 => verifier fails)
await db.exec(`insert into cron.job_run_details (jobid, status, start_time) select 3, 'succeeded', now() from generate_series(1, 20000)`);
ok((await one("select public.hw_dm_health_stats() j")).j.drainer_age_sec === 999999, "drainer outside the window -> 999999");
ok((await one("select public.badge_dm_health_stats() j")).j.drainer_age_sec === 999999, "badge drainer outside the window -> 999999");
ok((await one("select public.recent_cron_failures() c")).c === 0, "failures older than the window are not counted");
await db.exec(`delete from cron.job_run_details where runid > (select max(runid) - 20000 from cron.job_run_details)`);
ok((await one("select public.hw_dm_health_stats() j")).j.drainer_age_sec <= 63, "…back inside the window -> real age");

// purge: batches of the oldest runs, never anything younger than the cut
ok(await n("select count(*) n from cron.job where jobname in ('purge-cron-history', 'hw-verifier-watchdog')") === 2, "both jobs scheduled");
const p1 = (await one("select public.purge_cron_history(interval '14 days', 10) r")).r;
ok(p1.deleted === 10, `purge batch 1 deleted 10 (${JSON.stringify(p1)})`);
await db.exec("select public.purge_cron_history(interval '14 days', 10); select public.purge_cron_history(interval '14 days', 10)");
ok(await n("select count(*) n from cron.job_run_details where start_time < now() - interval '14 days'") === 0, "all 30 old runs purged");
ok(await n("select count(*) n from cron.job_run_details") === 5, "the 5 recent runs kept");
ok((await one("select public.purge_cron_history() r")).r.deleted === 0, "nothing left -> deletes 0");
ok((await one("select value->>'deleted_last_run' d from app_settings where key = 'cron_history_purge_state'")).d === "0", "purge stamps its state");

// grants
const can = async (role: string, fn: string) => (await one(`select has_function_privilege('${role}', '${fn}', 'execute') c`)).c;
ok(!(await can("anon", "public.hw_verifier_report(text,text,text,text)")) && !(await can("authenticated", "public.hw_verifier_report(text,text,text,text)"))
  && await can("service_role", "public.hw_verifier_report(text,text,text,text)"), "hw_verifier_report: service_role only");
ok(!(await can("anon", "public.purge_cron_history(interval,integer)")) && !(await can("anon", "public.hw_verifier_watchdog()")),
  "purge + watchdog: not callable by anon");

// detector
const wd = async () => (await one("select public.hw_verifier_watchdog() w")).w;
const dms = async () => (await db.query("select body->>'text' t from ops_calls where purpose = 'hw_verifier_watchdog'")).rows.map((r: any) => r.t);
ok((await one("select value->>'verdict' v from app_settings where key = 'hw_verifier_last_report'")).v === "seeded", "report seeded at deploy");
ok((await wd()).action === "none", "fresh seed: no alarm");
await db.exec(`
  insert into platform_settings values ('telegram', '{"bot_token":"T"}');
  insert into profiles (id, telegram_id) values ('00000000-0000-0000-0000-0000000000ad', 9);
  insert into user_roles values ('00000000-0000-0000-0000-0000000000ad', 'admin');
`);
await db.exec(`select public.hw_verifier_report('pass', '100', 'https://github.com/o/r/actions/runs/100', null)`);
const lp = (await one("select value->>'last_pass_at' t from app_settings where key = 'hw_verifier_last_report'")).t;
await db.exec(`select public.hw_verifier_report('fail', '101', 'https://github.com/o/r/actions/runs/101',
  'hw-dm-health endpoint HTTP 500: {"error":"canceling statement due to statement timeout"}')`);
ok((await one("select value->>'last_pass_at' t from app_settings where key = 'hw_verifier_last_report'")).t === lp, "a fail keeps last_pass_at");
let w = await wd();
ok(w.action === "alert" && (await dms()).length === 1 && (await dms())[0].includes("statement timeout") &&
   (await dms())[0].includes("actions/runs/101"), "failed run -> one admin DM with the reason and the run link");
ok(await n("select count(*) n from admin_actions where action = 'hw_verifier_watchdog_ALARM'") === 1, "…and an admin_actions row");
ok((await wd()).action === "none" && (await dms()).length === 1, "…not again for the same run");
await db.exec(`select public.hw_verifier_report('pass', '102', 'https://github.com/o/r/actions/runs/102', null)`);
ok((await wd()).action === "recovered" && (await dms())[1].startsWith("✅"), "next pass -> recovered ✅");

await db.exec(`update app_settings set value = jsonb_set(value, '{last_pass_at}', to_jsonb(now() - interval '31 hours')) where key = 'hw_verifier_last_report'`);
w = await wd();
ok(w.action === "alert" && (await dms())[2].includes("31 soatdan beri"), `no pass for 31 h -> stale alarm (${JSON.stringify(w.keys)})`);
ok((await wd()).action === "none", "…once");
await db.exec(`update app_settings set value = jsonb_set(value, '{last_pass_at}', to_jsonb(now() - interval '49 hours')) where key = 'hw_verifier_last_report'`);
ok((await wd()).action === "alert" && (await dms()).length === 4, "…and a reminder a day later");

// the watchdog's own liveness is read by hw_dm_health_stats -> the GitHub verifier (the mutual watch)
await db.exec(`update app_settings set value = jsonb_set(value, '{checked_at}', to_jsonb(now() - interval '26 hours')) where key = 'hw_verifier_watchdog_state'`);
const hw = (await one("select public.hw_dm_health_stats() j")).j;
ok(hw.stale_watchdogs === 1 && hw.stale_watchdog_names === "hw_verifier", `a dead hw_verifier_watchdog trips the verifier (${hw.stale_watchdog_names})`);

await db.exec(`select public.hw_verifier_report('pass', '103', 'https://github.com/o/r/actions/runs/103', null)`);
ok((await wd()).action === "recovered", "pass -> recovered");
await db.exec(`update app_settings set value = jsonb_set(value, '{checked_at}', to_jsonb(now() - interval '3 hours')) where key = 'cron_history_purge_state'`);
ok((await wd()).action === "alert" && (await dms()).at(-1)!.includes("purge_cron_history"), "purge silent 3 h -> alarm");
await db.exec("select public.purge_cron_history()");
ok((await wd()).action === "recovered", "purge runs again -> recovered");
// a purge that runs but cannot delete (simulated: a 20-day-old row it does not remove) alarms
await db.exec(`update app_settings set value = value || jsonb_build_object('deleted_last_run', 0, 'oldest_kept', now() - interval '20 days')
  where key = 'cron_history_purge_state'`);
let pb = await wd();
ok(pb.action === "alert" && pb.keys.some((k: string) => k.startsWith("purge_blocked:")) && (await dms()).at(-1)!.includes("o'chirmayapti"),
  "purge runs but deletes nothing past the cut -> alarm");
await db.exec(`update app_settings set value = value || jsonb_build_object('deleted_last_run', 25000) where key = 'cron_history_purge_state'`);
pb = await wd();
ok(pb.action === "recovered", "a draining backlog (deleting) is not an alarm");

// undelivered (no token) is retried; malformed input never crashes it
await db.exec("delete from platform_settings");
await db.exec(`select public.hw_verifier_report('fail', '104', null, 'x')`);
ok((await wd()).dm_attempted === 0 && (await wd()).action === "alert", "no bot token -> the alarm is retried next run");
await db.exec(`update app_settings set value = '{"last_pass_at":"garbage","verdict":"pass"}' where key = 'hw_verifier_last_report'`);
ok((await wd()).keys.some((k: string) => k.startsWith("stale:")), "a malformed last_pass_at counts as missing (alarms)");
const bad = await db.query("select public.hw_verifier_report('maybe')").then(() => "accepted", (e) => e.message);
ok(bad.includes("verdict must be pass or fail"), "an unknown verdict is refused");
await db.exec("select public.hw_verifier_report('pass', 'x', 'https://evil.example/x', null)");
const rep = (await one("select value from app_settings where key = 'hw_verifier_last_report'")).value;
ok(rep.run_id === "x" && rep.run_url === null, "a non-GitHub run_url is dropped");

// a body that changed since review is refused, nothing is patched
const db2 = new PGlite();
await db2.exec(schema);
await db2.exec(`create or replace function public.recent_cron_failures() returns integer language sql stable security definer
  set search_path to 'public', 'cron' as $f$ select 1 $f$`);
const err = await db2.exec(mig).then(() => "applied", (e) => e.message);
ok(err.includes("recent_cron_failures() changed since it was reviewed"), "a drifted live body is refused");
console.log("ALL PASSED");
