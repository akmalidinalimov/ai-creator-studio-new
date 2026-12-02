// PGlite end-to-end check of 20261202042534_teacher_room_per_course.sql against the LIVE bodies of 2026-12-02
// (md5-asserted). Not a *.test.ts on purpose (CI's `deno test supabase/functions/` must not fetch PGlite).
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/teacher-room-check.ts \
//     supabase/migrations/20261202042534_teacher_room_per_course.sql
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

const here = (p: string) => new URL(p, import.meta.url);
const db = new PGlite();
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL: " + m); console.log("ok  " + m); };
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Record<string, any>;

await db.exec((await Deno.readTextFile(here("./teacher-room-check.schema.sql"))).replace(/\r\n/g, "\n"));
for (const [fn, md5] of Object.entries({
  teacher_room_claim: "d533e4794092372b7669f5e1e3e84e31",
  teacher_room_stats: "e82b7d90bb86f5694db86b3f7dde9b23",
  teacher_room_watchdog: "89417eaf4f3484d7871b1a3f5de51c5a",
})) {
  ok((await one("select md5(prosrc) m from pg_proc where proname = $1", [fn])).m === md5, `${fn} copy matches the prod md5`);
}

const C6 = "f502f631-2104-4834-b6c2-702cd3080e27", C7 = "a13b606e-11d3-47e5-a2ff-6815790f7311", CS = "36e79750-6dd6-4f1d-ac6f-c74c7237ec86";
await db.exec(`
  insert into platform_settings values ('teacher_room', '{"enabled":true,"chat_id":-1004449580466,"thread_id":null,"course_ids":["${C6}"],"morning_hour":9,"evening_hour":21}'),
    ('telegram', '{"bot_token":"T"}');
  insert into groups values ('00000000-0000-0000-0000-000000000061','AC CHALLENGE | 1-GURUH','${C6}','00000000-0000-0000-0000-0000000000a6'),
    ('00000000-0000-0000-0000-000000000071','AC CHALLENGE 7.0 | 1-GURUH','${C7}',null),
    ('00000000-0000-0000-0000-000000000072','AC CHALLENGE 7.0 | 4-GURUH','${C7}',null),
    ('00000000-0000-0000-0000-0000000000c1','CLAUDE STUDIO | 1 - GURUH','${CS}',null);
  insert into group_teachers values ('00000000-0000-0000-0000-000000000071','00000000-0000-0000-0000-0000000000a7'),
    ('00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000ac');
  insert into profiles (id, group_id, name, telegram_id) values ('00000000-0000-0000-0000-0000000000a6',null,'Rano',1),
    ('00000000-0000-0000-0000-0000000000a7',null,'Aisha',2),('00000000-0000-0000-0000-0000000000ac',null,'Ustoz',3),
    ('00000000-0000-0000-0000-0000000000ad',null,'Admin',9),
    ('00000000-0000-0000-0000-0000000000f1','00000000-0000-0000-0000-000000000071','Stu',null);
  insert into user_roles values ('00000000-0000-0000-0000-0000000000ad','admin');
  insert into homework_submissions (user_id, score, submitted_at, scored_at) values
    ('00000000-0000-0000-0000-0000000000f1', 9, now() - interval '3 hours', now() - interval '1 hour'),
    ('00000000-0000-0000-0000-0000000000f1', null, now() - interval '2 hours', null);
  insert into teacher_room_posts (day, kind, message_id) values ('2026-11-30','morning',5),('2026-11-30','evening',6);
`);

const mig = await Deno.readTextFile(Deno.args[0]);
await db.exec(mig).catch((e) => { throw new Error("migration failed: " + e.message); });
ok(true, "migration applied (self-test passed)");
await db.exec(mig);
ok(true, "replay applied");

const pk = await one(`select array_agg(a.attname::text order by k.ord) cols from pg_constraint c
  cross join lateral unnest(c.conkey) with ordinality k(attnum, ord)
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
  where c.conrelid = 'teacher_room_posts'::regclass and c.contype = 'p'`);
ok(JSON.stringify(pk.cols) === '["day","kind","room"]', `key is (day, kind, room): ${pk.cols}`);
ok(Number((await one("select count(*) n from teacher_room_posts where room = 'kuratorlar_6'")).n) === 2, "old rows are room kuratorlar_6");
const rooms = (await one("select value->'rooms' r from platform_settings where key='teacher_room'")).r;
ok(Array.isArray(rooms) && rooms.map((r: any) => r.key).join() === "kuratorlar_6,kuratorlar_7,kuratorlar_7_claude", "3 rooms configured");

// claims: one per room per day+kind; the old 2-arg claim is room kuratorlar_6
const claim = async (room: string) => (await one("select public.teacher_room_claim_room('2026-12-02','morning',$1) c", [room])).c;
ok(await claim("kuratorlar_7") === true && await claim("kuratorlar_7_claude") === true, "7.0 and CLAUDE STUDIO claim their own row");
ok(await claim("kuratorlar_7") === false, "a second claim of the same room is refused");
ok((await one("select public.teacher_room_claim('2026-12-02','morning') c")).c === true, "the old claim works (room kuratorlar_6)");
ok(await claim("kuratorlar_6") === false, "…and is the same row as kuratorlar_6");

// stats per course list
const st = async (c: string) => (await one(`select public.teacher_room_stats_for(now() - interval '1 day', now(), '["${c}"]'::jsonb) s`)).s;
const s7 = await st(C7);
ok(s7.length === 1 && s7[0].group_name === "AC CHALLENGE 7.0 | 1-GURUH" && s7[0].graded === 1 && s7[0].pending === 1,
  `7.0: only the taught group, with its numbers (${JSON.stringify(s7.map((x: any) => [x.group_name, x.graded, x.pending]))})`);
ok((await st(CS))[0].teachers[0].name === "Ustoz", "CLAUDE STUDIO: its teacher");
ok(JSON.stringify((await one("select public.teacher_room_stats(now() - interval '1 day', now()) s")).s) ===
   JSON.stringify(await st(C6)), "old stats = stats_for(old course list)");

// watchdog: every room, after 09:45 Tashkent
await db.exec("delete from teacher_room_posts where day = (now() at time zone 'Asia/Tashkent')::date");
await db.exec("update platform_settings set value = value || '{\"morning_hour\":0,\"evening_hour\":0}' where key = 'teacher_room'");
const wd = (await one("select public.teacher_room_watchdog() w")).w;
ok(wd.missing.length === 6 && wd.missing.some((m: string) => m.startsWith("kuratorlar_7_claude morning")), `watchdog sees every room (${wd.missing.length} missing)`);
ok(Number((await one("select count(*) n from ops_calls where purpose = 'teacher_room_watchdog'")).n) === 1, "…and alerts the admin once");
ok((await one("select public.teacher_room_watchdog() w")).w.alerted === false, "…not again for the same miss");
console.log("ALL PASSED");
