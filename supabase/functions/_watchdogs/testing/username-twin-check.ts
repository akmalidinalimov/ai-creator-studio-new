// PGlite end-to-end check of 20261203080703_username_twin_detector.sql + 20261203080704_teacher_username_twin_heal.sql
// against the LIVE bodies of 2026-12-03 (md5-asserted: def AND body). Not a *.test.ts on purpose (CI's
// `deno test supabase/functions/` must not fetch PGlite).
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/username-twin-check.ts
//
// Fidelity: username-twin.live-2026-12-03.sql is the production pg_get_functiondef of every function the heal's
// correctness depends on: the XP engine (award_xp, xp_level_for, reconcile_all_xp, the teacher_impact trigger, the
// teacher_answer candidates), the groups -> group_teachers mirror trigger, identity_split_pairs (the older detector the
// new one defers to) and the teacher-DM reconciler. The seed is the 2026-12-03 shape of A and B: B holds 27
// teacher_impact + 9 teacher_answer events (747 XP), anonymous-admin posts and undeliverable DM rows; A holds her own
// ledger and teaches nothing.
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const here = (p: string) => new URL(p, import.meta.url);
const lf = (s: string) => s.replace(/\r\n/g, "\n"); // a Windows checkout is CRLF; production text is LF
const DET = lf(await Deno.readTextFile(Deno.args[0] ?? here("../../../migrations/20261203080703_username_twin_detector.sql")));
const HEAL = lf(await Deno.readTextFile(Deno.args[1] ?? here("../../../migrations/20261203080704_teacher_username_twin_heal.sql")));
const SCHEMA = lf(await Deno.readTextFile(here("./username-twin-check.schema.sql")));
const LIVE = lf(await Deno.readTextFile(here("./username-twin.live-2026-12-03.sql")));
let failures = 0;
const ok = (c: boolean, m: string, extra?: unknown) => {
  if (!c) { failures++; console.log("FAIL " + m, extra === undefined ? "" : JSON.stringify(extra)); } else console.log("ok   " + m);
};

const PROD: Record<string, { def: string; body: string }> = {
  xp_level_for:                     { def: "3c8a6e26545471e3d6049f2e4495a77c", body: "13408730435043f3bb0ff933ba5b6520" },
  award_xp:                         { def: "c970cb528f31dad8c51729e029f7914a", body: "99d10b573c078147c4c2cf0b62b8fa18" },
  reconcile_all_xp:                 { def: "a72906a5297b424ff93679c089a35325", body: "7e19ffc09b6f23096df157cd792312ca" },
  teacher_group_pairs:              { def: "88e570b98cd198c902c5fb1f70874b17", body: "23af9c366814f137a2759cbc3dada0de" },
  xp_on_student_module_impact:      { def: "2629c1fcbfb1f4635764d02c74c2a567", body: "54d192d4281aba46da9753901536e9f5" },
  teacher_engagement_xp_candidates: { def: "a502b32a9f72e29903d0a24034723956", body: "5722017aad9d568961f055bfeea346ea" },
  sync_primary_group_teacher:       { def: "98b87d51a0b6d763306797ffcb02862e", body: "fed471897dc5484de160bcacabda3aa0" },
  identity_split_pairs:             { def: "dfb50e82eab4e7422e89c1c81d1000cd", body: "123e44c2fb3634ea56f4697069f5545c" },
  student_group_for_course:         { def: "95440736c7f7d3006c6ed9f26b2d7d0f", body: "" },
  homework_group_for_submission:    { def: "cd2295f9a3b9855b939019e7604c1e03", body: "7d8395928a6493f92f4ed6908c630d33" },
  reconcile_teacher_dm_queue:       { def: "7133b626671fa03390318923c3764101", body: "ae12fa9bb8558d3aa943513b2cd882aa" },
};

const A = "9343a836-a805-4118-a2f7-573244a1c11d", B = "e9d6b783-81a8-4655-97c8-2085aec051aa";
const G73 = "4e98ee6b-f682-4c7c-a0a0-67f2e63d6700", G72 = "1b757473-21be-41b8-987d-292aba2fc972";
const C7 = "a13b606e-11d3-47e5-a2ff-6815790f7311";
const TG = 5254716648, CHAT = -1004395060189;
const P = {
  ADM: "a0000000-0000-4000-8000-000000000001", T2: "a0000000-0000-4000-8000-000000000002",
  S1: "51000000-0000-4000-8000-000000000001", S2: "51000000-0000-4000-8000-000000000002", S3: "51000000-0000-4000-8000-000000000003",
  SA: "5a000000-0000-4000-8000-00000000000a", SB: "5b000000-0000-4000-8000-00000000000b",
};
const students = [P.S1, P.S2, P.S3];
const mod = (i: number) => `6d000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const ASG = "7a000000-0000-4000-8000-000000000001";
const SUB = [1, 2, 3].map((i) => `5c000000-0000-4000-8000-00000000000${i}`);
// a question answered anonymously that B was already paid for (teacher_answer), and one nobody was paid for yet
const sec = (ms: number) => Math.floor(ms / 1000) * 1000;
const Q1 = new Date(sec(Date.now() - 2 * 3600e3)), Q2 = new Date(sec(Date.now() - 3 * 3600e3));
const ref = (d: Date) => `tanswer:${CHAT}:${d.getTime() * 1000}`;
const iso = (d: Date) => d.toISOString();
const plus = (d: Date, m: number) => new Date(d.getTime() + m * 60e3).toISOString();

const B_IMPACT = students.flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((m) => `timpact:mod:${s}:${mod(m)}`)); // 27
const B_ANSWER = [ref(Q1), ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => `tanswer:${CHAT}:${1796129592000000 + i}`)]; // 9
const A_EVENTS: Array<[string, number, string]> = [
  ["teacher_grade", 10, "tgrade:024ddff8-45a0-4a91-bbf5-a137689b4a99"], ["teacher_grade", 10, "tgrade:fd0c414d-772a-4285-a716-32bad9c04444"],
  ["teacher_impact", 25, `timpact:mod:${P.SA}:${mod(50)}`], ["streak_30", 200, "streak30:2026-11-13"], ["teacher_answer", 8, "tanswer:-1003714608284:1"],
];
const A_SUM = A_EVENTS.reduce((s, e) => s + e[1], 0);
const B_SUM = 27 * 25 + 9 * 8; // 747

function seed(extra = ""): string {
  const users = [A, B, ...Object.values(P)].map((id) => `('${id}')`).join(",");
  const xpA = A_EVENTS.map(([r, a, k]) => `('${A}',${a},'${r}','${k}')`).join(",");
  const xpB = [...B_IMPACT.map((k) => `('${B}',25,'teacher_impact','${k}')`), ...B_ANSWER.map((k) => `('${B}',8,'teacher_answer','${k}')`)].join(",");
  const cel = students.flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((m) => `('${s}','${mod(m)}')`)).join(",");
  const mods = Array.from({ length: 12 }, (_, i) => `('${mod(i + 1)}','${C7}',${i})`).join(",");
  return `
    insert into auth.users values ${users};
    insert into courses values ('${C7}','AI CREATORS CHALLENGE 7.0');
    insert into modules values ${mods};
    insert into homework_assignments (id, module_id, task_number, title) values ('${ASG}','${mod(1)}',1,'1-vazifa');
    insert into profiles (id, name, email, telegram_username, telegram_id, group_id, active_teacher_group_id, created_at) values
      ('${A}','Barno','tg-a_barnoshka@telegram.local','A_Barnoshka',${TG},null,'3a7ebea8-80eb-4b64-a282-471a0fa12ef4','2026-10-15 12:43:52+00'),
      ('${B}','Barno','tg-ai_barno@telegram.local','AI_Barno',null,null,null,'2026-12-01 04:57:41.573081+00'),
      ('${P.ADM}','Admin','adm@x','owner',9001,null,null,now()),('${P.T2}','Aisha','t2@x','aisha_ailab',9002,null,null,now()),
      ('${P.S1}','Stu1','s1@x','stu1',8001,'${G73}',null,now()),('${P.S2}','Stu2','s2@x','stu2',8002,'${G73}',null,now()),
      ('${P.S3}','Stu3','s3@x','stu3',8003,'${G73}',null,now()),
      ('${P.SA}','Lawyer','sa@x',null,7001,'${G72}',null,now()),('${P.SB}','Talaba','sb@x','stu_new',null,'${G72}',null,now());
    insert into user_roles (user_id, role) values ('${A}','teacher'),('${B}','teacher'),('${P.T2}','teacher'),('${P.ADM}','admin');
    insert into groups (id, name, course_id, teacher_id) values
      ('${G72}','AC CHALLENGE 7.0 | 2-GURUH','${C7}','${P.T2}'),('${G73}','AC CHALLENGE 7.0 | 3-GURUH','${C7}','${B}');
    insert into enrollments values ('${A}','${C7}');
    insert into xp_events (user_id, amount, reason, ref_key) values ${xpA}, ${xpB};
    insert into user_xp (user_id, total_xp, level) values ('${A}',${A_SUM},public.xp_level_for(${A_SUM})),
      ('${B}',${B_SUM},public.xp_level_for(${B_SUM}));
    insert into nudge_module_celebrations (profile_id, module_id) values ${cel};
    -- the questions (students) and the anonymous answers the bot attributed to the group's primary teacher (B)
    insert into group_message_events (group_id, profile_id, telegram_user_id, telegram_chat_id, telegram_message_id,
        telegram_thread_id, sent_at, mentions_teacher, is_anon_admin) values
      ('${G73}','${P.S1}',8001,${CHAT},101,5,'${iso(Q1)}',true,false),
      ('${G73}','${B}',1087968824,${CHAT},102,5,'${plus(Q1, 10)}',false,true),
      ('${G73}','${P.S2}',8002,${CHAT},103,6,'${iso(Q2)}',true,false),
      ('${G73}','${B}',1087968824,${CHAT},104,6,'${plus(Q2, 20)}',false,true),
      ('${G73}','${B}',1087968824,${CHAT},105,7,now() - interval '30 hours',false,true),
      ('${G73}','${B}',1087968824,${CHAT},106,7,now() - interval '40 hours',false,true);
    -- three homework works B was "notified" of: never delivered, still ungraded, inside the reconciler's 48 h window
    insert into homework_submissions (id, user_id, assignment_id, submitted_at, source, telegram_message_url) values
      ('${SUB[0]}','${P.S1}','${ASG}',now() - interval '20 hours','telegram_topic','https://t.me/c/4395060189/8/1'),
      ('${SUB[1]}','${P.S2}','${ASG}',now() - interval '21 hours','telegram_topic','https://t.me/c/4395060189/8/2'),
      ('${SUB[2]}','${P.S3}','${ASG}',now() - interval '22 hours','telegram_topic','https://t.me/c/4395060189/8/3');
    insert into homework_teacher_dm_queue (submission_id, teacher_id, student_id, group_id, assignment_id, message_url,
        created_at, sent_at, error) select s.id, '${B}', s.user_id, '${G73}', s.assignment_id, s.telegram_message_url,
        s.submitted_at + interval '1 minute', s.submitted_at + interval '2 minutes', 'notifications_disabled_or_no_telegram'
      from homework_submissions s;
    -- the students' own XP for those works, as the reconciler already awarded it in production
    insert into xp_events (user_id, amount, reason, ref_key) select user_id, 15, 'homework_submit', 'hw_submit:' || assignment_id
      from homework_submissions;
    insert into user_xp (user_id, total_xp, level) select user_id, 15, 1 from homework_submissions;
    insert into streaks values ('${B}',3,3,current_date);
    insert into user_badges (user_id, badge_id) values ('${B}','0febd0b6-7998-477b-b15b-6b860dfabbcd'),
      ('${A}','0febd0b6-7998-477b-b15b-6b860dfabbcd');
    insert into badge_award_queue (user_id, badge_id, error) values ('${B}','0febd0b6-7998-477b-b15b-6b860dfabbcd','skip:no_telegram');
    insert into new_student_alert_queue (profile_id, sent_at) values ('${B}',now());
    insert into profiles_guard_snapshot values ('${B}','{}');
    insert into admin_actions (actor_user_id, action, target_user_id, details) values
      ('${P.ADM}','create_user','${B}','{"role":"teacher","email":"tg-ai_barno@telegram.local"}');
    insert into platform_settings values ('telegram','{"bot_token":"T","bot_username":"aicreatorsdarsliklari_bot"}');
    insert into webhook_inbox (received_at, from_user_id, from_username) values
      (now() - interval '5 days', ${TG}, 'A_Barnoshka'), (now() - interval '1 hour', ${TG}, 'AI_Barno'),
      (now() - interval '1 day', 7001, 'stu_new'), (now() - interval '2 hours', 8001, 'stu1');
    ${extra}`;
}

async function freshDb(extra = ""): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(LIVE);
  await db.exec(`create trigger trg_sync_primary_group_teacher after insert or update of teacher_id on public.groups
                   for each row execute function public.sync_primary_group_teacher();
                 create trigger trg_xp_student_module_impact after insert on public.nudge_module_celebrations
                   for each row execute function public.xp_on_student_module_impact();`);
  await db.exec(seed(extra));
  return db;
}
const one = async (db: PGlite, sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Row;
const num = async (db: PGlite, sql: string, p: unknown[] = []) => Number((await one(db, sql, p)).n);
// as the pipeline does: each file its own transaction, in timestamp order (a heal abort leaves the detector applied)
const applyErr = async (db: PGlite) => {
  await db.exec(DET);
  try { await db.exec(HEAL); return ""; } catch (e) { return String((e as Error).message); }
};
const total = (db: PGlite, id: string) => num(db, "select coalesce((select total_xp from user_xp where user_id = $1), -1) n", [id]);
const ledger = (db: PGlite, id: string) => num(db, "select coalesce(sum(amount), 0) n from xp_events where user_id = $1", [id]);
const drift = (db: PGlite) => num(db, `select count(*) n from user_xp x
  where x.total_xp <> coalesce((select sum(amount) from xp_events e where e.user_id = x.user_id), 0)`); // xp_award_integrity_watchdog's
const state = async (db: PGlite) => (await one(db, `select (select teacher_id from groups where id = '${G73}') g,
  (select string_agg(teacher_id::text || ':' || is_primary, ',') from group_teachers where group_id = '${G73}') j,
  (select telegram_username from profiles where id = '${B}') bu, (select telegram_username from profiles where id = '${A}') au,
  (select count(*) from xp_events where user_id = '${B}') bx`)) as Row;
const FUNCS_ONLY = DET;
// Tashkent = UTC+5: 05:00 UTC is 10:00 there, 18:30 UTC is 23:30
const day = (d = 0) => `date_trunc('day', now()) + interval '${d} day' + interval '5 hours'`;
const night = `date_trunc('day', now()) + interval '18 hours 30 minutes'`;

// ── A. the fixture is production ──
{
  const db = await freshDb();
  for (const [fn, pin] of Object.entries(PROD)) {
    const r = await one(db, "select md5(pg_get_functiondef(oid)) d, md5(prosrc) b from pg_proc where proname = $1", [fn]);
    ok(r.d === pin.def && (!pin.body || r.b === pin.body), `${fn}: fixture md5 equals production (def${pin.body ? " and body" : ""})`, r);
  }
  ok(await total(db, B) === 747 && await ledger(db, B) === 747 && await num(db, `select count(*) n from xp_events where user_id = '${B}'`) === 36,
    "seed: B holds 36 events / 747 XP (27 teacher_impact + 9 teacher_answer), as live");
}

// ── B. the blind spot and the new detector, before the heal ──
{
  const db = await freshDb();
  ok((await db.query("select 1 from identity_split_pairs() where b_id = $1", [B])).rows.length === 0,
    "LIVE identity_split_pairs() cannot see the Barno twin (it excludes every pair with a teacher)");
  const c = await one(db, "select string_agg(teacher_id::text || '|' || ref_key, ',') s from public.teacher_engagement_xp_candidates(26)");
  ok(c.s === `${B}|${ref(Q2)}`, "LIVE teacher_answer candidates: the unpaid answer goes to the primary (B); the paid one is skipped", c);
  await db.exec(FUNCS_ONLY);
  const pairs = (await db.query("select b_id, a_id from username_twin_pairs(30) order by username")).rows as Row[];
  ok(pairs.length === 2 && pairs.some((p) => p.b_id === B && p.a_id === A) && pairs.some((p) => p.b_id === P.SB && p.a_id === P.SA),
    "username_twin_pairs(): the teacher twin AND the student twin", pairs);
  const r = (await one(db, `select public.username_twin_watchdog(${day()}) j`)).j as Row;
  const out = (await db.query("select body, purpose from test_outbox")).rows as Row[];
  ok(r.found === 2 && r.covered_by_identity_split === 1 && r.new === 1 && r.dm_attempted === 1 && out.length === 1,
    "watchdog (10:00 Tashkent): 2 found, the student pair left to identity_split_watchdog, 1 DM to the admin", { r, out });
  const text = String(out[0]?.body?.text ?? "");
  ok(out[0]?.purpose === "username_twin_watchdog" && out[0]?.body?.chat_id === 9001 && text.includes("@AI_Barno")
     && text.includes("Barno (@A_Barnoshka, teacher)") && text.includes("ustoz: AC CHALLENGE 7.0 | 3-GURUH"),
    "the DM names the username, the bot's account and the group the twin teaches", text);
  ok(await num(db, `select count(*) n from admin_actions where action = 'username_twin_alerted' and target_user_id = '${B}'`) === 1,
    "alert recorded (dedupe key)");
  const r2 = (await one(db, `select public.username_twin_watchdog(${day()} + interval '1 hour') j`)).j as Row;
  ok(r2.found === 2 && r2.new === 0 && await num(db, "select count(*) n from test_outbox") === 1, "an hour later: deduped, no second DM", r2);
  const st = (await one(db, "select value v from app_settings where key = 'username_twin_watchdog_state'")).v as Row;
  ok(st.found === 2 && st.new === 0, "state in app_settings (DB-visible health)", st);
  {
    // the name moved: user 7777 used @stu_new 10 days ago, 7001 uses it now -> only the CURRENT holder is a twin partner
    const dbm = await freshDb(`insert into auth.users values ('5c000000-0000-4000-8000-0000000000ff');
      insert into profiles (id, name, telegram_id) values ('5c000000-0000-4000-8000-0000000000ff','Old holder',7777);
      insert into webhook_inbox (received_at, from_user_id, from_username) values (now() - interval '10 days', 7777, 'stu_new');`);
    await dbm.exec(FUNCS_ONLY);
    const pm = (await dbm.query("select a_id from username_twin_pairs(30) where b_id = $1", [P.SB])).rows as Row[];
    ok(pm.length === 1 && pm[0].a_id === P.SA, "a username that moved between people: only its latest sender's profile is paired", pm);
  }
  const db2 = await freshDb();
  await db2.exec(FUNCS_ONLY);
  const rn = (await one(db2, `select public.username_twin_watchdog(${night}) j`)).j as Row;
  ok(rn.new === 1 && rn.dm_attempted === 0 && await num(db2, "select count(*) n from admin_actions where action = 'username_twin_alerted'") === 0,
    "23:30 Tashkent: quiet hours, nothing sent and nothing marked (it alerts at 08:00)", rn);
  const job = await one(db2, "select schedule, command from cron.job where jobname = 'username-twin-watchdog'");
  ok(job?.schedule === "11 * * * *" && job?.command === "select public.username_twin_watchdog()", "cron: hourly at :11", job);
  const acl = await one(db2, `select coalesce(array_to_string(proacl, ','), '') a from pg_proc where proname = 'username_twin_watchdog'`);
  ok(!/(^|,)=X|anon=|authenticated=/.test(acl.a), "watchdog: no EXECUTE for PUBLIC / anon / authenticated", acl);
  for (const fn of ["username_twin_pairs", "resolve_telegram_usernames"]) {
    const a = await one(db2, `select coalesce(array_to_string(proacl, ','), '') a from pg_proc where proname = $1`, [fn]);
    ok(!/(^|,)=X|anon=|authenticated=/.test(a.a) && /service_role=X/.test(a.a), `${fn}: service_role only`, a);
  }
}

// ── C. the heal ──
{
  const db = await freshDb();
  const err = await applyErr(db);
  ok(err === "", "migration applied", err);
  const s = await state(db);
  ok(s.g === A && s.j === `${A}:true`, "3-GURUH: groups.teacher_id = A and the junction row moved with it (trigger)", s);
  ok(await num(db, `select count(*) n from groups where id = '${G72}' and teacher_id = '${P.T2}'`) === 1, "another group untouched");
  const pa = await one(db, `select telegram_username u, telegram_id t, active_teacher_group_id g, status::text s from profiles where id = '${A}'`);
  ok(pa.u === "AI_Barno" && Number(pa.t) === TG && pa.g === G73 && pa.s === "active", "A: @AI_Barno, same telegram_id, scoped to 3-GURUH", pa);
  const pb = await one(db, `select telegram_username u, status::text s, archived_at is not null ar,
    (select count(*) from user_roles where user_id = '${B}') r from profiles where id = '${B}'`);
  ok(pb.u === null && pb.s === "archived" && pb.ar === true && Number(pb.r) === 0, "B: username released, archived, no roles", pb);

  ok(await ledger(db, A) === A_SUM + B_SUM && await total(db, A) === A_SUM + B_SUM, `A: ledger = total = ${A_SUM} + 747`);
  ok(await num(db, `select level n from user_xp where user_id = '${A}'`) === await num(db, `select xp_level_for(${A_SUM + B_SUM}) n`), "A: level recomputed");
  ok(await ledger(db, B) === 0 && await total(db, B) === 0, "B: no events, total 0");
  ok(await drift(db) === 0, "no user_xp drift anywhere (xp_award_integrity_watchdog's check)");
  ok(await num(db, `select count(*) n from group_message_events where profile_id = '${B}'`) === 0 &&
     await num(db, `select count(*) n from group_message_events where profile_id = '${A}'`) === 4, "the 4 anonymous-admin posts follow her");
  ok(await num(db, `select count(*) n from homework_teacher_dm_queue where teacher_id = '${A}' and sent_at is not null`) === 3 &&
     await num(db, `select count(*) n from homework_teacher_dm_queue where teacher_id = '${B}'`) === 0, "the 3 DM rows moved, still marked delivered");
  ok(await num(db, `select count(*) n from streaks where user_id = '${B}'`) === 1 && await num(db, `select count(*) n from user_badges where user_id = '${B}'`) === 1,
    "B's own trail (streak, badge) stays");
  const acts = await one(db, `select count(*) filter (where action = 'teacher_assignment_moved') m, count(*) filter (where action = 'role_changed') r,
    count(*) filter (where action = 'username_twin_healed') h from admin_actions`);
  ok(Number(acts.m) === 1 && Number(acts.r) === 1 && Number(acts.h) === 1, "audit: assignment moved, role removed, summary", acts);
  const h = (await one(db, "select details d from admin_actions where action = 'username_twin_healed'")).d as Row;
  ok(h.xp_moved === 36 && h.xp_moved_amount === 747 && h.xp_duplicates_dropped === 0 && h.group_posts_moved === 4 && h.dm_rows_moved === 3
     && h.roles_removed === 1 && h.a_total_after === A_SUM + 747 && h.b_references["homework_teacher_dm_queue.teacher_id"] === 3, "summary counts", h);
  ok((await db.query(`select 1 from username_twin_pairs(90) where b_id = '${B}' or a_id = '${A}'`)).rows.length === 0, "no twin left for Barno");
  const res = (await db.query("select * from resolve_telegram_usernames(array['AI_Barno', '@ai_barno', ' A_Barnoshka ', 'nobody_here', ''])")).rows as Row[];
  ok(res.length === 2 && res.every((x) => x.holder_id === A && x.holder_archived === false && Number(x.telegram_id) === TG),
    "resolve_telegram_usernames: @AI_Barno (any case / @) and the old name both resolve to A; unknown names absent", res);

  // the hourly reconcilers settle with no change
  const before = await one(db, "select (select count(*) from xp_events) e, (select string_agg(user_id || ':' || total_xp, ',' order by user_id) from user_xp) t");
  const rec = (await db.query("select * from reconcile_all_xp()")).rows as Row[];
  const after = await one(db, "select (select count(*) from xp_events) e, (select string_agg(user_id || ':' || total_xp, ',' order by user_id) from user_xp) t");
  ok(rec.every((x) => x.awarded === 0) && before.e === after.e && before.t === after.t, "reconcile_all_xp(): awards nothing, totals unchanged", rec);
  await db.exec(`insert into lesson_progress values ('${P.S1}','${mod(11)}',now())`);
  const rec2 = (await db.query("select * from reconcile_all_xp()")).rows as Row[];
  ok(rec2.find((x) => x.source === "lesson_complete")?.awarded === 1 && await total(db, A) === A_SUM + 747 && await total(db, B) === 0
     && await drift(db) === 0, "reconcile_all_xp() with real work (its full user_xp rebuild): A and B unchanged, no drift");
  await db.exec(`select award_xp('${A}', 25, 'teacher_impact', '${B_IMPACT[0]}')`);
  await db.exec(`insert into nudge_module_celebrations (profile_id, module_id) values ('${P.S1}','${mod(12)}')`);
  ok(await total(db, A) === A_SUM + 747 + 25 && await num(db, `select count(*) n from xp_events where ref_key = 'timpact:mod:${P.S1}:${mod(12)}'`) === 1,
    "teacher_impact: a re-award of a moved key is a no-op; the next module pays A once");
  const cand = (await db.query("select teacher_id, ref_key from teacher_engagement_xp_candidates(26)")).rows as Row[];
  ok(cand.length === 1 && cand[0].teacher_id === A && cand[0].ref_key === ref(Q2),
    "teacher_answer candidates: the moved (paid) answer is not paid again; the unpaid one now goes to A", cand);
  ok(await num(db, "select reconcile_teacher_dm_queue() n") === 0, "reconcile_teacher_dm_queue(): no burst of '(tiklandi)' DMs");
  let wouldBurst = -1;
  try {
    await db.transaction(async (tx) => {
      await tx.query(`delete from homework_teacher_dm_queue where teacher_id = '${A}'`);
      wouldBurst = Number(((await tx.query("select reconcile_teacher_dm_queue() n")).rows[0] as Row).n);
      throw new Error("rollback");
    });
  } catch (_e) { /* rolled back */ }
  ok(wouldBurst === 3, "control: had the rows not moved, the reconciler would queue 3 stale DMs for A at once", wouldBurst);

  const w = (await one(db, `select public.username_twin_watchdog(${day()}) j`)).j as Row;
  ok(w.found === 1 && w.covered_by_identity_split === 1 && w.new === 0 && await num(db, "select count(*) n from test_outbox") === 0,
    "watchdog after the heal: only the student pair (identity_split's), nothing sent", w);

  const nActs = await num(db, "select count(*) n from admin_actions");
  const r2 = await applyErr(db);
  ok(r2 === "" && await num(db, "select count(*) n from admin_actions") === nActs && (await state(db)).au === "AI_Barno", "replay: skipped, nothing written", r2);
}

// ── D. a key A already holds is the same award twice: B's copy is dropped, not added ──
{
  const db = await freshDb(`insert into xp_events (user_id, amount, reason, ref_key) values ('${A}',25,'teacher_impact','${B_IMPACT[5]}');
                            update user_xp set total_xp = total_xp + 25, level = xp_level_for(total_xp + 25) where user_id = '${A}';`);
  const err = await applyErr(db);
  const h = (await one(db, "select details d from admin_actions where action = 'username_twin_healed'"))?.d as Row;
  ok(err === "" && h?.xp_duplicates_dropped === 1 && h?.xp_moved === 35 && await total(db, A) === A_SUM + 25 + 747 - 25 && await drift(db) === 0,
    "collision: 35 moved, 1 duplicate dropped, A = her ledger, no double award", { err, h });
}

// ── E. fail closed ──
const driftCases: Array<[string, string, RegExp]> = [
  ["A was put in a student group", `update profiles set group_id = '${G72}' where id = '${A}';`, /profile A .* drifted/],
  ["A was renamed by hand", `update profiles set telegram_username = 'A_Barno2' where id = '${A}';`, /profile A .* drifted/],
  ["B got linked", `update profiles set telegram_id = 1 where id = '${B}';`, /profile B .* drifted/],
  ["B graded a work", `update homework_submissions set score = 8, scored_by = '${B}' where id = '${SUB[0]}';`, /homework_submissions\.scored_by=1/],
  ["B enrolled", `insert into enrollments values ('${B}','${C7}');`, /enrollments\.user_id=1/],
  ["a notification row for B", `insert into notifications_log (user_id, notification_type) values ('${B}','x');`, /notifications_log\.user_id=1/],
  ["A teaches a group", `insert into group_teachers values ('${G72}','${A}',false);`, /A teaches a group/],
  ["B co-teaches another group", `insert into group_teachers values ('${G72}','${B}',false);`, /assignments drifted/],
  ["B gained a role", `insert into user_roles (user_id, role) values ('${B}','admin');`, /roles of A or B/],
  ["B holds another XP reason", `insert into xp_events (user_id, amount, reason, ref_key) values ('${B}',10,'teacher_grade','tgrade:x');
     update user_xp set total_xp = total_xp + 10 where user_id = '${B}';`, /other than teacher_impact/],
  ["B's total drifted", `update user_xp set total_xp = 1 where user_id = '${B}';`, /not the ledger sum/],
  ["a non-anonymous post on B", `insert into group_message_events (group_id, profile_id, is_anon_admin) values ('${G73}','${B}',false);`, /not an anonymous-admin post/],
  ["someone else used @AI_Barno", `insert into webhook_inbox (received_at, from_user_id, from_username) values (now(), 42, 'ai_barno');`, /not hers alone/],
  ["the inbox evidence is gone", `delete from webhook_inbox where from_username = 'AI_Barno';`, /no longer shows/],
];
for (const [what, sql, want] of driftCases) {
  const db = await freshDb(sql);
  const before = JSON.stringify(await state(db));
  const err = await applyErr(db);
  const after = await state(db);
  ok(want.test(err) && JSON.stringify(after) === before && after.g === B, `refused, nothing changed: ${what}`, err.slice(0, 200));
}

console.log(failures ? `\n${failures} FAILED` : "\nall checks passed");
if (failures) Deno.exit(1);
