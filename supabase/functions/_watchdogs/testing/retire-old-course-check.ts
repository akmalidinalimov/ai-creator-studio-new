// PGlite end-to-end check of 20261203063946_retire_old_course_teachers.sql against the LIVE bodies of 2026-12-03
// (md5-asserted: def AND body). Not a *.test.ts on purpose (CI's `deno test supabase/functions/` must not fetch PGlite).
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/retire-old-course-check.ts \
//     supabase/migrations/20261203063946_retire_old_course_teachers.sql
//
// Fidelity: retire-old-course.live-2026-12-03.sql is the production pg_get_functiondef of teacherless_homework_health,
// hw_dm_health_stats and sync_primary_group_teacher (the groups -> group_teachers mirror trigger), byte for byte.
// teacher_room_watchdog is rebuilt from teacher-room-check.schema.sql + 20261202042534 and asserted equal to prod.
// The seed is the live assignment picture of 2026-12-03 (12 rows in 5.0 + 6.0; 7.0 and CLAUDE STUDIO as live).
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const here = (p: string) => new URL(p, import.meta.url);
const lf = (s: string) => s.replace(/\r\n/g, "\n"); // a Windows checkout is CRLF; production text is LF
const MIG = lf(await Deno.readTextFile(Deno.args[0] ?? here("../../../migrations/20261203063946_retire_old_course_teachers.sql")));
const SCHEMA = lf(await Deno.readTextFile(here("./retire-old-course-check.schema.sql")));
const LIVE = lf(await Deno.readTextFile(here("./retire-old-course.live-2026-12-03.sql")));
let failures = 0;
const ok = (c: boolean, m: string, extra?: unknown) => {
  if (!c) { failures++; console.log("FAIL " + m, extra === undefined ? "" : JSON.stringify(extra)); } else console.log("ok   " + m);
};

const PROD: Record<string, { def: string; body: string }> = {
  teacherless_homework_health: { def: "8c90be8204a2ee289295773595390a2f", body: "5f7f8aba355a6dfc6306c4c628d7623a" },
  hw_dm_health_stats:          { def: "997ca71c84c529c10c12c8a879ea3a57", body: "92e001618d5fdcd0a58d66ca7c83cd44" },
  sync_primary_group_teacher:  { def: "98b87d51a0b6d763306797ffcb02862e", body: "" },
};

const C5 = "78011384-4024-49b0-b72d-b0b2e3a04ee8", C6 = "f502f631-2104-4834-b6c2-702cd3080e27";
const C7 = "a13b606e-11d3-47e5-a2ff-6815790f7311", CS = "36e79750-6dd6-4f1d-ac6f-c74c7237ec86";
const G = {
  PRE5: "35f246e4-edd5-4fc3-9a81-cbef3cb2b0b9", VIP5: "6eea7030-6b68-4f00-8e0f-9d07b193e0dd", VIP25: "49d44eeb-0000-4000-8000-000000000005",
  AC2: "c092a0db-b55f-4fa7-8548-befad285037b", AC3: "3a7ebea8-80eb-4b64-a282-471a0fa12ef4", AC4: "93e8e7b0-275c-47a9-a97d-ff28e26c8f5b",
  AC6: "f92fcc1d-0000-4000-8000-000000000006",
  G71: "a6b7be75-6a78-4abf-aca8-dea41d911702", G72: "1b757473-21be-41b8-987d-292aba2fc972", G73: "4e98ee6b-f682-4c7c-a0a0-67f2e63d6700",
  G74: "64cc7a71-bff5-4349-9725-7001f4b5de75", GC1: "24b0f42b-a075-4fe8-87a9-475574b5eb38", GCK: "f4cb3988-6041-4990-8110-cab6d281d564",
};
const P = {
  FER: "5c28bd03-dd66-471c-8e95-1a71e4f47171", GUL: "1a44c5d4-1f24-461d-b52b-9d9d297f168f", NIG: "7df60301-d7fe-4f27-beed-85f44917e773",
  GULI: "d6b4b8bc-c858-4e39-a905-558f72c2a388", RANO: "4a09af9e-ab51-4a2c-b94d-d44060bec987", AIS: "5592edd4-9bb2-4d77-8c16-63d491c2ba10",
  BAR: "e9d6b783-81a8-4655-97c8-2085aec051aa", NOO: "f0fa5234-6526-4f9a-879f-b587af25a448", AIC: "804de6cf-d61d-4a39-b32a-ff7a6d9a0596",
  ADM: "a0000000-0000-4000-8000-000000000001", S6: "56000000-0000-4000-8000-000000000006", S7: "57000000-0000-4000-8000-000000000007",
};
const M6 = "6d000000-0000-4000-8000-000000000006", M7 = "7d000000-0000-4000-8000-000000000007";
const A6 = "6a000000-0000-4000-8000-000000000006", A7 = "7a000000-0000-4000-8000-000000000007";
const SUB6 = "6b000000-0000-4000-8000-000000000006", SUB7 = "7b000000-0000-4000-8000-000000000007";
const ROOMS = [
  { key: "kuratorlar_6", title: null, chat_id: -1004449580466, challenge: true, thread_id: null, course_ids: [C6] },
  { key: "kuratorlar_7", title: "AI CREATORS CHALLENGE 7.0", chat_id: -1005621724187, challenge: true, thread_id: null, course_ids: [C7] },
  { key: "kuratorlar_7_claude", title: "CLAUDE STUDIO", chat_id: -1005621724187, challenge: false, thread_id: null, course_ids: [CS] },
];
const TEACHER_ROOM = { rooms: ROOMS, chat_id: -1004449580466, enabled: true, thread_id: null, course_ids: [C6], evening_hour: 21, morning_hour: 9 };

async function freshDb(opts: { live?: string; seedExtra?: string } = {}): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(opts.live ?? LIVE);
  await db.exec(`create trigger trg_sync_primary_group_teacher after insert or update of teacher_id on public.groups
                   for each row execute function public.sync_primary_group_teacher();`);
  const users = Object.values(P).map((id) => `('${id}')`).join(",");
  await db.exec(`
    insert into auth.users values ${users};
    insert into courses values ('${C5}','AI CREATORS 5.0',false),('${C6}','AI CREATORS CHALLENGE 6.0',false),
      ('${C7}','AI CREATORS CHALLENGE 7.0',true),('${CS}','CLAUDE STUDIO',true);
    insert into profiles (id, name, telegram_username, telegram_id, group_id) values
      ('${P.FER}','Feruza','peluja_ai',101,null),('${P.GUL}','Gulhayo','gulhayoaxtamovna',102,null),
      ('${P.NIG}','Nigora','nigorakm',103,null),('${P.GULI}','Guli','guli_aistudio',104,'${G.VIP5}'),
      ('${P.RANO}','Rano','Rano_suvonqulovna',105,null),('${P.AIS}','Aisha','aisha_ailab',106,null),
      ('${P.BAR}','Barno','AI_Barno',107,null),('${P.NOO}','Noora','ai_nooraaa',null,null),
      ('${P.AIC}','Ustoz','aicraftsmm_admin',109,null),('${P.ADM}','Admin','admin',9001,null),
      ('${P.S6}','Stu6','stu6',6001,'${G.AC2}'),('${P.S7}','Stu7','stu7',7001,'${G.G74}');
    insert into user_roles (user_id, role) values ('${P.FER}','teacher'),('${P.GUL}','teacher'),('${P.NIG}','teacher'),
      ('${P.RANO}','student'),('${P.RANO}','teacher'),('${P.AIS}','teacher'),('${P.BAR}','teacher'),('${P.NOO}','teacher'),
      ('${P.AIC}','teacher'),('${P.ADM}','admin');
    insert into groups (id, name, course_id, teacher_id, homework_topic_id, homework_topic_url) values
      ('${G.PRE5}','1-GURUH PRE 5.0','${C5}','${P.FER}',7,'https://t.me/c/3718576417/7'),
      ('${G.VIP5}','1-GURUH VIP 5.0','${C5}','${P.GULI}',8,'https://t.me/c/4249393939/8'),
      ('${G.VIP25}','2-GURUH VIP 5.0','${C5}',null,7,'https://t.me/c/4310467008/7'),
      ('${G.AC2}','AC CHALLENGE | 2-GURUH','${C6}','${P.GUL}',6,'https://t.me/c/4390902020/6'),
      ('${G.AC3}','AC CHALLENGE | 3-GURUH','${C6}','${P.GUL}',5,'https://t.me/c/4300000003/5'),
      ('${G.AC4}','AC CHALLENGE | 4-GURUH','${C6}','${P.NIG}',7,'https://t.me/c/4463424516/7'),
      ('${G.AC6}','AC CHALLENGE | 6-GURUH','${C6}',null,6,'https://t.me/c/4423411304/6'),
      ('${G.G71}','AC CHALLENGE 7.0 | 1-GURUH','${C7}','${P.RANO}',3,'https://t.me/c/5000000071/3'),
      ('${G.G72}','AC CHALLENGE 7.0 | 2-GURUH','${C7}','${P.AIS}',3,'https://t.me/c/5000000072/3'),
      ('${G.G73}','AC CHALLENGE 7.0 | 3-GURUH','${C7}','${P.BAR}',3,'https://t.me/c/5000000073/3'),
      ('${G.G74}','AC CHALLENGE 7.0 | 4-GURUH','${C7}','${P.NOO}',9,'https://t.me/c/5000000074/9'),
      ('${G.GC1}','CLAUDE STUDIO | 1 - GURUH','${CS}','${P.AIC}',4,'https://t.me/c/5000000081/4'),
      ('${G.GCK}','CLAUDE STUDIO | KANAL','${CS}','${P.AIC}',null,null);
    insert into group_teachers (group_id, teacher_id, is_primary) values ('${G.PRE5}','${P.RANO}',false),('${G.AC3}','${P.FER}',false);
    insert into modules values ('${M6}','${C6}'),('${M7}','${C7}');
    insert into homework_assignments values ('${A6}','${M6}'),('${A7}','${M7}');
    insert into homework_submissions (id, user_id, assignment_id, score, submitted_at, source) values
      ('${SUB6}','${P.S6}','${A6}',null,now() - interval '1 day','telegram_topic'),
      ('${SUB7}','${P.S7}','${A7}',null,now() - interval '1 day','telegram_topic');
    insert into platform_settings (key, value) values ('teacher_room', '${JSON.stringify(TEACHER_ROOM)}'::jsonb);
    -- a refused 6.0 post and a lost 7.0 post, each in the sender's own homework topic, an hour ago
    insert into webhook_inbox (update_type, from_user_id, chat_id, message_thread_id, message_id, received_at, raw_update) values
      ('message',6001,-1004390902020,6,501,now() - interval '1 hour','{"message":{"photo":[{"file_id":"x"}]}}'),
      ('message',7001,-1005000000074,9,502,now() - interval '1 hour','{"message":{"photo":[{"file_id":"y"}]}}');
    ${opts.seedExtra ?? ""}
  `);
  return db;
}
const one = async (db: PGlite, sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Row;
const num = async (db: PGlite, sql: string) => Number((await one(db, sql)).n);
const assignments = async (db: PGlite) => (await one(db, `select coalesce(string_agg(x, ',' order by x), '') a from (
    select g.name || ':P:' || p.telegram_username as x from groups g join profiles p on p.id = g.teacher_id
    union all select g.name || ':J:' || p.telegram_username || ':' || gt.is_primary from group_teachers gt
      join groups g on g.id = gt.group_id join profiles p on p.id = gt.teacher_id) t`)).a as string;
const roles = async (db: PGlite, id: string) =>
  (await one(db, `select coalesce(string_agg(role::text, ',' order by role::text), '') r from user_roles where user_id = $1`, [id])).r;
const health = async (db: PGlite) => (await one(db, "select public.teacherless_homework_health() j")).j as Row;
const hw = async (db: PGlite) => (await one(db, "select public.hw_dm_health_stats() j")).j as Row;
const apply = async (db: PGlite) => { await db.exec(MIG); };
const applyErr = async (db: PGlite) => { try { await db.exec(MIG); return ""; } catch (e) { return String((e as Error).message); } };

// ── A. the fixture is production ──
{
  const db = await freshDb();
  for (const [fn, pin] of Object.entries(PROD)) {
    const r = await one(db, "select md5(pg_get_functiondef(oid)) d, md5(prosrc) b from pg_proc where proname = $1", [fn]);
    ok(r.d === pin.def && (!pin.body || r.b === pin.body), `${fn}: fixture md5 equals production (def${pin.body ? " and body" : ""})`, r);
  }
  ok((await assignments(db)).split(",").length === 24, "seed: 12 old-course rows + 12 7.0/CLAUDE rows, as live (the trigger mirrored every primary)");
}

// ── B. the bug the hygiene patch prevents: the LIVE detectors after the teachers go and 6.0 refuses posts ──
{
  const db = await freshDb();
  await db.exec(`update groups set teacher_id = null where course_id in ('${C5}','${C6}');
                 delete from group_teachers gt using groups g where g.id = gt.group_id and g.course_id in ('${C5}','${C6}');
                 insert into admin_actions (actor_user_id, action, target_resource_type, target_resource_id, details) values
                   ('${P.S6}','homework_submission_dm_sent','homework_submission','${SUB6}','{"reason":"no_teacher"}'),
                   ('${P.S7}','homework_submission_dm_sent','homework_submission','${SUB7}','{"reason":"no_teacher"}');`);
  const h = await health(db);
  ok(h.pending === 2 && h.no_teacher_events_24h === 2, "LIVE teacherless: the 6.0 submission and its event count (would alarm)", h);
  ok((await hw(db)).uncaptured_24h === 2, "LIVE hw_dm_health_stats: a refused 6.0 post counts as uncaptured (verifier fails > 3)");
}

// ── C. the migration ──
{
  const db = await freshDb();
  const before = await assignments(db);
  const err = await applyErr(db);
  ok(err === "", "migration applied (its own self-test passed)", err);
  const after = await assignments(db);
  const kept = before.split(",").filter((x) => /7\.0|CLAUDE/.test(x)).sort().join(",");
  ok(after === kept, "only the 7.0 / CLAUDE STUDIO assignments remain, unchanged", { after, kept });
  ok(after.includes("AC CHALLENGE 7.0 | 1-GURUH:P:Rano_suvonqulovna") && !after.includes("PRE 5.0"),
    "Rano keeps 7.0 1-GURUH, loses only the PRE 5.0 co-teacher row");
  ok(await num(db, `select count(*) n from groups where teacher_id is not null and course_id in ('${C5}','${C6}')`) === 0 &&
     await num(db, `select count(*) n from group_teachers gt join groups g on g.id = gt.group_id where g.course_id in ('${C5}','${C6}')`) === 0,
     "5.0 / 6.0 groups have no teacher row left (groups.teacher_id and group_teachers)");
  ok(await roles(db, P.FER) === "student" && await roles(db, P.GUL) === "student" && await roles(db, P.NIG) === "student",
    "Feruza, Gulhayo, Nigora: teacher -> explicit student");
  ok(await roles(db, P.GULI) === "" && await roles(db, P.RANO) === "student,teacher" && await roles(db, P.AIS) === "teacher",
    "Guli keeps no role rows; Rano and the 7.0 teachers keep theirs");
  const acts = await one(db, `select count(*) filter (where action = 'teacher_assignment_removed') a,
      count(*) filter (where action = 'role_changed') r, count(*) filter (where action = 'teacher_room_removed') t,
      count(*) filter (where action = 'old_course_teachers_retired') s,
      count(*) filter (where details->>'self_test' = 'true') st from admin_actions`);
  ok(Number(acts.a) === 12 && Number(acts.r) === 3 && Number(acts.t) === 1 && Number(acts.s) === 1 && Number(acts.st) === 0,
    "audit: 12 assignment rows, 3 role changes, 1 room, 1 summary; the self-test probes were rolled back", acts);
  const cfg = (await one(db, "select value v from platform_settings where key = 'teacher_room'")).v;
  ok(JSON.stringify(cfg.rooms) === JSON.stringify(ROOMS.slice(1)), "teacher_room: kuratorlar_6 gone, kuratorlar_7 + _claude byte-identical");
  ok(cfg.enabled === true && cfg.morning_hour === 9 && cfg.evening_hour === 21, "teacher_room: the other keys untouched");

  await db.exec(`insert into admin_actions (actor_user_id, action, target_resource_type, target_resource_id, details) values
    ('${P.S6}','homework_submission_dm_sent','homework_submission','${SUB6}','{"reason":"no_teacher"}'),
    ('${P.S7}','homework_submission_dm_sent','homework_submission','${SUB7}','{"reason":"no_teacher"}'),
    ('${P.S6}','homework_submission_dm_sent','homework_submission',null,'{"reason":"no_group"}');`);
  const h = await health(db);
  ok(h.pending === 1 && h.no_teacher_events_24h === 1, "teacherless: 6.0 ignored in pending and ev; the 7.0 one still counts", h);
  ok(h.no_group_events_24h === 1, "teacherless: an event without a submission still counts (never hidden)", h);
  ok(h.teacherless_groups === 1 && h.groups[0].name === "AC CHALLENGE 7.0 | 4-GURUH",
    "teacherless: the groups leg is unchanged (only the published unreachable group)", h.groups);
  ok(h.alarm === true, "teacherless: a real 7.0 problem still alarms");
  ok((await hw(db)).uncaptured_24h === 1, "hw_dm_health_stats: the refused 6.0 post is not 'uncaptured'; the lost 7.0 post is");

  const nActs = await num(db, "select count(*) n from admin_actions");
  const r2 = await applyErr(db);
  ok(r2 === "", "replay applies cleanly", r2);
  ok(await num(db, "select count(*) n from admin_actions") === nActs, "replay writes no new audit row");
  ok(await assignments(db) === after && await roles(db, P.FER) === "student", "replay changes nothing");
  const marks = await one(db, `select count(*) filter (where prosrc like '%/* closed courses */%') n from pg_proc
    where proname in ('teacherless_homework_health', 'hw_dm_health_stats')`);
  ok(Number(marks.n) === 2, "both detectors carry the marker");
}

// ── D. fail closed ──
const drift: Array<[string, string, RegExp]> = [
  ["an extra 6.0 co-teacher", `insert into group_teachers values ('${G.AC4}','${P.AIS}',false);`, /drifted/],
  ["a 5.0 assignment gone", `delete from group_teachers where group_id = '${G.PRE5}' and teacher_id = '${P.RANO}';`, /drifted/],
  ["Feruza co-teaches a 7.0 group", `insert into group_teachers values ('${G.G72}','${P.FER}',false);`, /7\.0 \/ CLAUDE STUDIO group/],
  ["Nigora also holds student", `insert into user_roles (user_id, role) values ('${P.NIG}','student');`, /holds roles/],
  ["a username resolves elsewhere", `update profiles set telegram_username = 'nigorakm_old' where id = '${P.NIG}';`, /exactly 4 profiles/],
  ["the rooms drifted", `update platform_settings set value = jsonb_set(value, '{rooms}', (value->'rooms') - 2) where key = 'teacher_room';`, /rooms drifted/],
  ["the rooms are the legacy shape", `update platform_settings set value = value - 'rooms' where key = 'teacher_room';`, /not an array/],
  ["teacherless changed live", `create or replace function public.teacherless_homework_health() returns jsonb language sql stable
     set search_path to 'public' as $f$ select '{}'::jsonb $f$;`, /changed since it was reviewed/],
];
for (const [what, sql, want] of drift) {
  const db = await freshDb({ seedExtra: sql });
  const before = await assignments(db);
  const err = await applyErr(db);
  ok(want.test(err) && await assignments(db) === before && await roles(db, P.FER) === "teacher",
    `refused, nothing changed: ${what}`, err.slice(0, 160));
}

// ── E. teacher_room_watchdog (live body) stops expecting kuratorlar_6 ──
{
  const db = new PGlite();
  await db.exec(lf(await Deno.readTextFile(here("./teacher-room-check.schema.sql"))));
  await db.exec(`
    insert into platform_settings values ('telegram', '{"bot_token":"T"}');
    insert into platform_settings values ('teacher_room', '{"enabled":true,"chat_id":-1004449580466,"thread_id":null,"course_ids":["${C6}"],"morning_hour":9,"evening_hour":21}');
    insert into groups values ('${G.AC2}','AC CHALLENGE | 2-GURUH','${C6}','${P.GUL}'),('${G.G71}','AC CHALLENGE 7.0 | 1-GURUH','${C7}','${P.RANO}'),
      ('${G.GC1}','CLAUDE STUDIO | 1 - GURUH','${CS}','${P.AIC}');
    insert into profiles (id, name, telegram_id) values ('${P.ADM}','Admin',9001);
    insert into user_roles values ('${P.ADM}','admin');`);
  await db.exec(lf(await Deno.readTextFile(here("../../../migrations/20261202042534_teacher_room_per_course.sql"))));
  const w = await one(db, "select md5(pg_get_functiondef(oid)) d from pg_proc where proname = 'teacher_room_watchdog'");
  ok(w.d === "b1ba46b451a7ce8769f8020fdf1ce593", "teacher_room_watchdog rebuilt = production (def md5)", w);
  await db.exec(`update platform_settings set value = '${JSON.stringify(TEACHER_ROOM)}'::jsonb where key = 'teacher_room'`);
  const room = MIG.match(/do \$room\$[\s\S]*?\$room\$;/)?.[0];
  ok(!!room, "the migration's room block extracted");
  await db.exec(`create table admin_actions (id uuid primary key default gen_random_uuid(), actor_user_id uuid, action text,
    target_resource_type text, details jsonb, created_at timestamptz default now()); alter table platform_settings add column updated_at timestamptz;`);
  await db.exec(room!);
  const r = (await one(db, "select public.teacher_room_watchdog() j")).j;
  const st = (await one(db, "select value v from app_settings where key = 'teacher_room_watchdog_state'")).v;
  ok(JSON.stringify(st.rooms) === '["kuratorlar_7","kuratorlar_7_claude"]', "watchdog checks only kuratorlar_7 and kuratorlar_7_claude", st.rooms);
  ok(!JSON.stringify(r.missing).includes("kuratorlar_6"), "watchdog never reports kuratorlar_6 missing", r);
}

console.log(failures ? `\n${failures} FAILED` : "\nall checks passed");
if (failures) Deno.exit(1);
