// PGlite end-to-end check of the course-move migration (20261201052226) against the LIVE function bodies of
// 2026-12-01 (md5-asserted below). Not a *.test.ts on purpose: CI's `deno test supabase/functions/` must not fetch
// PGlite. Run by hand before changing the move/rating functions again:
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/course-move-check.ts //     supabase/migrations/20261201052226_course_move_keep_old_course_v2.sql
// Why it exists: 20261201051245 passed two reviews and CI but failed on apply (an E'..' continuation is a syntax
// error); nothing in CI executes migration SQL. This harness reproduces that failure and proves the fix.
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

const here = (p: string) => new URL(p, import.meta.url);
const db = new PGlite();
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL: " + m); console.log("ok  " + m); };
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Record<string, unknown>;

await db.exec(await Deno.readTextFile(here("./course-move-check.schema.sql")));

// 1. the copied bodies are byte-identical to prod (the md5 pins in the migration)
const pins: Record<string, string> = {
  scg_mirror_main_group: "ea573afe3a12b6069cb754aadbf1186c",
  profiles_course_move_guard: "5b7ffe5cddedfac9113cde8c1a9c2fa1",
  user_group_rating_xp_all: "dd9dcfdde72f50d64a082e523c517321",
  user_group_rating_xp_since_all: "43373335885ff0b91fffa6e0da6b4836",
};
for (const [fn, md5] of Object.entries(pins)) {
  const r = await one("select md5(prosrc) m from pg_proc where proname = $1", [fn]);
  ok(r.m === md5, `${fn} copy matches the prod md5`);
}

const U1 = "00000000-0000-0000-0000-0000000000a1", U2 = "00000000-0000-0000-0000-0000000000a2";
const C5 = "00000000-0000-0000-0000-0000000000c5", C6 = "00000000-0000-0000-0000-0000000000c6", C7 = "00000000-0000-0000-0000-0000000000c7";
const G6 = "00000000-0000-0000-0000-00000000006a", G7 = "00000000-0000-0000-0000-00000000007a";
const rating = async (u: string, c: string) => Number((await one("select public.user_group_rating_xp($1,$2) r", [u, c])).r);

const before6 = await rating(U1, C6);
console.log("u1 6.0 rating before:", before6);

// 2. apply the migration (it runs both self-tests), then replay it
const mig = await Deno.readTextFile(Deno.args[0]);
await db.exec(mig).catch((e) => { throw new Error("migration failed: " + e.message); });
ok(true, "migration applied (self-tests a + b passed)");
await db.exec(mig);
ok(true, "replay applied (bodies skipped as already patched)");
const marked = await one("select count(*) n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and prosrc like '%/* multi-course move */%'");
ok(Number(marked.n) === 4, "4 bodies carry the marker");
ok(Number((await one("select count(*) n from profiles where group_id is distinct from $1 and id in ($2,$3)", [G6, U1, U2])).n) === 0,
  "self-test b left no move behind");

// 3. a real move 6.0 -> 7.0 with waiting 6.0 homework: allowed, old course kept, 7.0 rating 0, 6.0 rating unchanged
await db.query("update profiles set group_id = $1 where id = $2", [G7, U1]);
const rows = (await db.query("select course_id, is_main, source from student_course_groups where user_id = $1 order by is_main", [U1])).rows as any[];
ok(rows.length === 2 && rows[0].course_id === C6 && rows[0].is_main === false && rows[0].source === "previous_main"
  && rows[1].course_id === C7 && rows[1].is_main === true, "u1: 6.0 kept as previous_main, 7.0 main");
ok(await rating(U1, C7) === 0, "u1: 7.0 rating starts at 0 (challenge points not carried)");
ok(await rating(U1, C6) === before6, "u1: 6.0 rating unchanged");
ok(Number((await one("select count(*) n from admin_actions where action='cross_course_move' and target_user_id=$1", [U1])).n) === 1, "u1: audited");

// 4. pre-enrolled in 7.0 since before: still fresh
const u2Before = await rating(U2, C7);
await db.query("update profiles set group_id = $1 where id = $2", [G7, U2]);
ok(await rating(U2, C7) === 0, `u2 (pre-enrolled, 7.0 rating was ${u2Before}): 7.0 rating 0 after the move`);

// 5. a placement with waiting homework of another course is still refused
await db.exec(`insert into profiles (id, group_id, name) values ('00000000-0000-0000-0000-0000000000a3', null, 'Gul');
  insert into homework_submissions (user_id, assignment_id, score) values ('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000006a1', null);`);
let refused = false;
await db.query("update profiles set group_id = $1 where id = '00000000-0000-0000-0000-0000000000a3'", [G7]).catch((e) => { refused = /cross_course_refused/.test(e.message); });
ok(refused, "placement with waiting other-course homework still refused");

// 6. a move inside one course is unchanged; a move back keeps 7.0
await db.query("update profiles set group_id = $1 where id = $2", [G6, U1]);
const back = (await db.query("select course_id, is_main, source from student_course_groups where user_id = $1 order by is_main", [U1])).rows as any[];
ok(back.length === 2 && back[1].course_id === C6 && back[1].is_main && back[0].course_id === C7 && !back[0].is_main,
  "u1 moved back: 6.0 main again, 7.0 kept");
void C5;
console.log("ALL PASSED");
