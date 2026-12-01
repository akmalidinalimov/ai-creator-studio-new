// PGlite end-to-end check of 20261201194622_dual_role_student_teacher.sql against the LIVE function bodies of
// 2026-12-01 (md5-asserted below). Not a *.test.ts on purpose (CI's `deno test supabase/functions/` must not fetch PGlite).
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/dual-role-check.ts \
//     supabase/migrations/20261201194622_dual_role_student_teacher.sql
// Why: nothing in CI executes migration SQL (20261201051245 passed review + CI and failed on apply).
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

const here = (p: string) => new URL(p, import.meta.url);
const db = new PGlite();
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL: " + m); console.log("ok  " + m); };
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Record<string, unknown>;
const as = async (uid: string | null) => { await db.exec(`select set_config('test.uid', '${uid ?? ""}', false)`); };

// The checkout may hold CRLF; the live bodies are LF except enforce_role_exclusivity (CRLF in production).
await db.exec((await Deno.readTextFile(here("./dual-role-check.schema.sql"))).replace(/\r\n/g, "\n"));
const excl = "\r\nDECLARE\r\n  conflicting app_role;\r\nBEGIN\r\n  IF NEW.role = 'student' THEN\r\n    conflicting := 'teacher';\r\n  ELSIF NEW.role = 'teacher' THEN\r\n    conflicting := 'student';\r\n  ELSE\r\n    RETURN NEW;  -- admin / superadmin do not conflict with anything\r\n  END IF;\r\n\r\n  -- The newly assigned role wins: remove the conflicting role for this user.\r\n  DELETE FROM public.user_roles\r\n   WHERE user_id = NEW.user_id AND role = conflicting;\r\n\r\n  RETURN NEW;\r\nEND;\r\n";
await db.exec(`create or replace function public.enforce_role_exclusivity() returns trigger language plpgsql security definer set search_path to 'public' as $function$${excl}$function$;
  create trigger trg_enforce_role_exclusivity before insert or update on public.user_roles for each row execute function enforce_role_exclusivity();
  -- stand-in for scg_mirror_main_group's "group cleared -> drop the main row"
  create or replace function public.scg_drop_main_stub() returns trigger language plpgsql as $$ begin
    delete from student_course_groups where user_id = new.id and is_main; return new; end $$;
  create trigger trg_profiles_scg_mirror_stub after update of group_id on profiles for each row when (new.group_id is null)
    execute function public.scg_drop_main_stub();`);
if (!(await one("select count(*) n from pg_trigger where tgname = 'trg_enforce_role_exclusivity'")).n) {
  throw new Error("setup: exclusivity trigger missing");
}

const pins: Record<string, string> = {
  enforce_role_exclusivity: "3f6064a1f5f6cd09ce203262f79bbab8",
  admin_change_role: "bc8caa9c2a36240fca94fa3273d7f86e",
  has_module_access: "7ce8343427db946c84e239b90ea4b936",
  is_teacher_of_homework: "8d62232f211d0b9e38bc8d1f4c4dbcfb",
  teacher_pending_submissions: "412bca4446c386d5a2553a43c8ce941c",
};
for (const [fn, md5] of Object.entries(pins)) {
  const r = await one("select md5(prosrc) m from pg_proc where proname = $1", [fn]);
  ok(r.m === md5, `${fn} copy matches the prod md5`);
}

// data: course S (student course, tier limit 1, 2 modules), course T (taught course, 2 modules)
const S = "00000000-0000-0000-0000-0000000000a5", T = "00000000-0000-0000-0000-0000000000a7";
const GS = "00000000-0000-0000-0000-00000000005a", GT = "00000000-0000-0000-0000-00000000007a";
const MS1 = "00000000-0000-0000-0000-000000000051", MS2 = "00000000-0000-0000-0000-000000000052";
const MT2 = "00000000-0000-0000-0000-000000000072";
const ADMIN = "00000000-0000-0000-0000-0000000000ad", DUAL = "00000000-0000-0000-0000-0000000000d1";
const TEACH = "00000000-0000-0000-0000-0000000000e1", STU = "00000000-0000-0000-0000-0000000000f1";
const HWA = "00000000-0000-0000-0000-0000000000b5";
await db.exec(`
  insert into courses values ('${S}','S',true),('${T}','T',true);
  insert into course_tiers values ('00000000-0000-0000-0000-0000000000c1','${S}',1);
  insert into groups values ('${GS}','gs','${S}',null),('${GT}','gt','${T}','${DUAL}');
  insert into modules (id, course_id, position) values ('${MS1}','${S}',0),('${MS2}','${S}',1),
    ('00000000-0000-0000-0000-000000000071','${T}',0),('${MT2}','${T}',1);
  insert into homework_assignments values ('${HWA}','${MS1}');
  insert into profiles values ('${DUAL}','${GS}','dual'),('${STU}','${GS}','stu'),('${TEACH}',null,'teach'),('${ADMIN}',null,'admin');
  insert into student_course_groups values ('${DUAL}','${S}','${GS}',true,'main');
  insert into enrollments (user_id, course_id, tier_id) values ('${DUAL}','${S}','00000000-0000-0000-0000-0000000000c1'),
    ('${STU}','${S}','00000000-0000-0000-0000-0000000000c1');
  insert into user_roles (user_id, role) values ('${ADMIN}','admin'),('${TEACH}','teacher'),('${STU}','student'),('${DUAL}','student');
`);
ok(!!(await one("select public.has_module_access($1,$2) a", [TEACH, MS2])).a, "before: a plain teacher opens every module");

// apply + replay
const mig = await Deno.readTextFile(Deno.args[0]);
await db.exec(mig).catch((e) => { throw new Error("migration failed: " + e.message); });
ok(true, "migration applied (self-test passed)");
await db.exec(mig);
ok(true, "replay applied");
ok(Number((await one("select count(*) n from pg_proc where prosrc like '%/* dual role */%'")).n) === 5, "5 bodies carry the marker");
ok(Number((await one("select count(*) n from information_schema.columns where table_name='profiles' and column_name='bot_mode'")).n) === 1, "profiles.bot_mode exists");

// 1 + 3: admin makes the student DUAL a teacher -> both roles
await as(ADMIN);
await db.query("select public.admin_change_role($1, 'teacher')", [DUAL]);
const roles = (await db.query("select role::text r from user_roles where user_id = $1 order by 1", [DUAL])).rows.map((x: any) => x.r);
ok(JSON.stringify(roles) === JSON.stringify(["student", "teacher"]), `student -> teacher keeps both (${roles})`);
// a student with NO role row: made explicit
const NOROW = "00000000-0000-0000-0000-0000000000f2";
await db.query("insert into profiles values ($1, null, 'norow')", [NOROW]);
await db.query("select public.admin_change_role($1, 'teacher')", [NOROW]);
ok(Number((await one("select count(*) n from user_roles where user_id = $1", [NOROW])).n) === 2, "a student without a role row gets both rows");

// 5: access
const acc = async (u: string, m: string) => !!(await one("select public.has_module_access($1,$2) a", [u, m])).a;
ok(await acc(DUAL, MS1), "dual: own student course module 1 open (tier 1)");
ok(!(await acc(DUAL, MS2)), "dual: own student course module 2 LOCKED by the tier (no teacher bypass there)");
ok(await acc(DUAL, MT2), "dual: every module of the course they teach is open");
ok(await acc(TEACH, MS2), "plain teacher: unchanged (opens every module)");
ok(!(await acc(STU, MS2)), "plain student: unchanged (tier lock)");
ok(await acc(ADMIN, MS2), "admin: unchanged");

// 6: never the teacher of your own homework (DUAL also teaches GS here)
await db.query("update groups set teacher_id = $1 where id = $2", [DUAL, GS]);
await as(DUAL);
ok(!(await one("select public.is_teacher_of_homework($1,$2,$3) a", [DUAL, HWA, DUAL])).a, "a teacher is not the teacher of their own homework");
ok(!!(await one("select public.is_teacher_of_homework($1,$2,$3) a", [STU, HWA, DUAL])).a, "…but is for another student of their group");

// 6b + 6c: the grading queue never lists your own homework; a self-grade is refused by the trigger (any path)
await db.exec(`insert into homework_submissions (id, user_id, assignment_id, score) values
  ('00000000-0000-0000-0000-00000000aa01', '${DUAL}', '${HWA}', null),
  ('00000000-0000-0000-0000-00000000aa02', '${STU}', '${HWA}', null);`);
await as(DUAL);
const q = (await db.query("select user_id from public.teacher_pending_submissions()")).rows.map((x: any) => x.user_id);
ok(q.includes(STU) && !q.includes(DUAL), `grading queue: another student yes, own homework no (${q.length} rows)`);
let selfRefused = false;
await db.query("update homework_submissions set score = 10, scored_by = $1 where user_id = $1", [DUAL]).catch((e) => { selfRefused = /self_grade_refused/.test(e.message); });
ok(selfRefused, "self-grade refused by the trigger (also for a service-role write)");
await db.query("update homework_submissions set score = 9, scored_by = $1 where user_id = $2", [DUAL, STU]);
ok(Number((await one("select score from homework_submissions where user_id = $1", [STU])).score) === 9, "grading another student still works");

// 4: admin_remove_role
await as(ADMIN);
let refused = false;
await db.query("select public.admin_remove_role($1, 'student')", [STU]).catch((e) => { refused = /not_dual/.test(e.message); });
ok(refused, "remove_role refuses a person who is not dual");
await db.query("update profiles set bot_mode = 'student' where id = $1", [DUAL]);
await db.query("select public.admin_remove_role($1, 'student')", [DUAL]);
const after = await one("select (select string_agg(role::text, ',') from user_roles where user_id = $1) r, (select group_id from profiles where id = $1) g, (select bot_mode from profiles where id = $1) m, (select count(*) from student_course_groups where user_id = $1) s", [DUAL]);
ok(after.r === "teacher" && after.g === null && after.m === null && Number(after.s) === 0, "remove student: teacher stays, student group + mode cleared");
await db.query("select public.admin_change_role($1, 'student')", [TEACH]);
await db.query("select public.admin_remove_role($1, 'teacher')", [TEACH]);
ok((await one("select string_agg(role::text, ',') r from user_roles where user_id = $1", [TEACH])).r === "student", "remove teacher: student stays");
await as(STU);
refused = false;
await db.query("select public.admin_remove_role($1, 'teacher')", [DUAL]).catch((e) => { refused = /permission denied/.test(e.message); });
ok(refused, "a non-admin cannot call admin_remove_role");

// still works for admin/superadmin replacement
await as(ADMIN);
await db.query("insert into user_roles (user_id, role) values ($1, 'superadmin')", [ADMIN]);
await db.query("select public.admin_change_role($1, 'admin')", [NOROW]);
ok((await one("select string_agg(role::text, ',') r from user_roles where user_id = $1", [NOROW])).r === "admin", "-> admin still replaces every role");
console.log("ALL PASSED");
