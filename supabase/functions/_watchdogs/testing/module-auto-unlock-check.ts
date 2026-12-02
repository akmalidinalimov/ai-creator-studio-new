// PGlite end-to-end check of 20261202180700_module_auto_unlock.sql against the LIVE bodies of the six functions it
// rewrites (2026-12-02, md5-asserted below). Not a *.test.ts on purpose (CI's `deno test supabase/functions/` must not
// fetch PGlite). Why: nothing in CI executes migration SQL (20261201051245 passed review + CI and failed on apply).
//   deno run -A --node-modules-dir=none supabase/functions/_watchdogs/testing/module-auto-unlock-check.ts \
//     supabase/migrations/20261202180700_module_auto_unlock.sql
import { PGlite } from "npm:@electric-sql/pglite@0.5.8";

const here = (p: string) => new URL(p, import.meta.url);
const db = new PGlite();
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL: " + m); console.log("ok  " + m); };
const one = async (sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows[0] as Record<string, any>;
const val = async (sql: string, p: unknown[] = []) => Object.values(await one(sql, p))[0];

await db.exec((await Deno.readTextFile(here("./module-auto-unlock-check.schema.sql"))).replace(/\r\n/g, "\n"));
const live = JSON.parse(await Deno.readTextFile(here("./module-auto-unlock.live.json"))) as Record<string, string>;
const pins: Record<string, [string, string]> = {
  has_module_access: ["public.has_module_access(uuid, uuid)", "5ef62554181cb66c75effc7229bf6809"],
  is_module_tier_locked: ["public.is_module_tier_locked(uuid, uuid)", "7c3ecdb26471aa89939b60c7c77c19ee"],
  my_module_limit: ["public.my_module_limit(uuid)", "cfb45df43e4d098b81e1db2fd7ce9013"],
  profile_stats: ["public.profile_stats(uuid)", "8f16de08be60f1dd99dcb2ed88087457"],
  question_assist_platform_facts: ["public.question_assist_platform_facts(bigint, integer)", "50ab0bdd707df2f689bb8b0ea8495ab2"],
  support_user_snapshot: ["public.support_user_snapshot(uuid)", "032e9d1876d62ead55ced2d2e4b112ad"],
};
for (const [fn, [sig, md5]] of Object.entries(pins)) {
  await db.exec(live[fn]);
  const m = await val(`select md5(pg_get_functiondef('${sig}'::regprocedure))`);
  ok(m === md5, `${fn}: pg_get_functiondef of the live copy has the prod md5`);
}

// ── data ── course 7 (published; M1, M2, M3, M4 = always-open bonus), course P (a PAID tier, limit 1, not opted in),
// course U (unlimited tier)
const C7 = "00000000-0000-0000-0000-0000000000c7", CP = "00000000-0000-0000-0000-0000000000cf", CU = "00000000-0000-0000-0000-0000000000cd";
const T7 = "e92b3d8d-b689-48d7-af00-572a8b870b63", TP = "00000000-0000-0000-0000-00000000000f", TU = "00000000-0000-0000-0000-00000000000d";
const M = (n: number) => `00000000-0000-0000-0000-0000000007${String(n).padStart(2, "0")}`;
const L = (n: number) => `00000000-0000-0000-0000-0000000001${String(n).padStart(2, "0")}`;
const PM1 = "00000000-0000-0000-0000-000000000801", PM2 = "00000000-0000-0000-0000-000000000802";
const PL1 = "00000000-0000-0000-0000-000000000811";
const UM2 = "00000000-0000-0000-0000-000000000902";
const U = (n: number) => `00000000-0000-0000-0000-0000000005${String(n).padStart(2, "0")}`;
const [A, B, Cp, D, E, F, G, Uu, ADM, H, I, J, S] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(U);
await db.exec(`
  insert into courses values ('${C7}', 'AI CREATORS CHALLENGE 7.0', true), ('${CP}', 'PAID', true), ('${CU}', 'UNLIM', true);
  insert into course_tiers (id, course_id, name, module_limit) values ('${T7}', '${C7}', 'AC CHALLENGE 7.0', 1),
    ('${TP}', '${CP}', 'Premium', 1), ('${TU}', '${CU}', 'Full', null);
  insert into modules (id, course_id, position, title, always_open) values
    ('${M(1)}', '${C7}', 0, 'TANISHISH', false), ('${M(2)}', '${C7}', 1, 'RASM & <VIDEO>', false),
    ('${M(3)}', '${C7}', 2, 'CLAUDE', false), ('${M(4)}', '${C7}', 3, 'BONUS', true),
    ('${PM1}', '${CP}', 0, 'P1', false), ('${PM2}', '${CP}', 1, 'P2', false),
    ('00000000-0000-0000-0000-000000000901', '${CU}', 0, 'U1', false), ('${UM2}', '${CU}', 1, 'U2', false);
  insert into lessons (id, module_id, published) values ('${L(11)}', '${M(1)}', true), ('${L(12)}', '${M(1)}', true),
    ('${L(13)}', '${M(1)}', false), ('${L(21)}', '${M(2)}', true), ('${L(31)}', '${M(3)}', true), ('${L(41)}', '${M(4)}', true),
    ('${PL1}', '${PM1}', true);
  insert into profiles (id, telegram_id, telegram_write_access_at) values
    ('${A}', 111, now()), ('${B}', 222, null), ('${Cp}', 333, now()), ('${D}', 444, now()), ('${E}', 555, now()),
    ('${F}', 666, now()), ('${G}', 777, now()), ('${Uu}', 888, now()), ('${ADM}', 999, now()),
    ('${H}', 1010, now()), ('${I}', 1111, now()), ('${J}', 1212, now()), ('${S}', 1313, now());
  insert into user_roles (user_id, role) select id, 'student' from profiles where id <> '${ADM}';
  insert into user_roles (user_id, role) values ('${ADM}', 'admin'), ('${S}', 'teacher');
  insert into enrollments (user_id, course_id, tier_id) values
    ('${A}', '${C7}', '${T7}'), ('${B}', '${C7}', '${T7}'), ('${D}', '${C7}', '${T7}'), ('${E}', '${C7}', '${T7}'),
    ('${F}', '${C7}', '${T7}'), ('${G}', '${C7}', '${T7}'), ('${Cp}', '${CP}', '${TP}'), ('${Uu}', '${CU}', '${TU}'),
    ('${H}', '${C7}', '${T7}'), ('${I}', '${C7}', '${T7}'), ('${J}', '${C7}', '${T7}'), ('${S}', '${C7}', '${T7}');
  insert into platform_settings (key, value) values ('broadcast', '{"enabled": true}'), ('telegram', '{"bot_token": "TKN"}');
  -- history before the migration: A watched all of module 1 (the unpublished L13 does not count); D "completed"
  -- module 2 while it was still locked (students may write their own rows); Cp finished the paid course's module 1
  insert into lesson_progress (user_id, lesson_id, completed_at) values
    ('${A}', '${L(11)}', now()), ('${A}', '${L(12)}', now()), ('${D}', '${L(21)}', now()), ('${Cp}', '${PL1}', now());
`);

// ── the migration (twice: a replay must be a no-op) ──
const mig = (await Deno.readTextFile(Deno.args[0])).replace(/\r\n/g, "\n");
await db.exec(mig).catch((e) => { throw new Error("migration failed: " + e.message); });
const inst = await one("select details from admin_actions where action = 'module_auto_unlock_installed'");
ok(inst.details.selftest === "ok", "the in-migration self-test ran and passed (sentinel rollback)");
ok(inst.details.backfill_students === 1, "backfill healed exactly one student (A)");
for (const [fn, [sig]] of Object.entries(pins)) {
  const d = String(await val(`select pg_get_functiondef('${sig}'::regprocedure)`));
  ok(d.includes("/* auto unlock */") && d.includes("effective_module_limit("), `${fn} patched`);
}
ok(await val(`select count(*)::int from cron.job where jobname = 'module-unlock-reconcile' and schedule = '51 * * * *'`) === 1, "reconciler scheduled at :51");
await db.exec(mig).catch((e) => { throw new Error("replay failed: " + e.message); });
ok(await val(`select count(*)::int from cron.job where jobname = 'module-unlock-reconcile'`) === 1, "replay: still one cron job");
ok(await val(`select count(*)::int from enrollments where unlocked_through is not null`) === 1, "replay: nothing new unlocked");

// ── backfill: A ──
const ut = async (u: string, c = C7) => (await one(`select unlocked_through u from enrollments where user_id = '${u}' and course_id = '${c}'`)).u;
const acc = async (u: string, m: string) => (await one(`select has_module_access('${u}', '${m}') a`)).a;
ok(await ut(A) === 2, "A: finished module 1 → unlocked_through 2");
ok(await acc(A, M(2)) === true && await acc(A, M(3)) === false, "A: module 2 open, module 3 still closed");
ok((await one(`select is_module_tier_locked('${A}', '${M(2)}') l`)).l === false, "is_module_tier_locked agrees");
const dmA = await one(`select b.body_uz, b.body_ru, b.body_en, b.button_url, b.total, d.telegram_id, d.status from broadcast_deliveries d
  join broadcasts b on b.id = d.broadcast_id join module_unlock_broadcasts mb on mb.broadcast_id = b.id
  where d.user_id = '${A}' and mb.module_id = '${M(2)}'`);
ok(!!dmA && dmA.telegram_id === "111" && dmA.status === "pending", "A: one pending DM delivery for module 2");
ok(dmA.body_uz.includes("«<b>RASM &amp; &lt;VIDEO&gt;</b>»"), "the DM names the module, HTML-escaped");
ok(dmA.body_uz.includes("to'liq ko'rib chiqdingiz") && !dmA.body_uz.includes("\u2018"), "uz copy uses the plain ASCII apostrophe");
ok(String(dmA.body_ru).includes("«<b>RASM &amp; &lt;VIDEO&gt;</b>»") && String(dmA.body_ru).includes("Открыт новый модуль"),
  "ru copy, same escaped title");
ok(String(dmA.body_en).includes("«<b>RASM &amp; &lt;VIDEO&gt;</b>»") && String(dmA.body_en).includes("A new module is open"),
  "en copy, same escaped title");
ok(dmA.button_url === `https://aicreator.academy/lessons?course=${C7}` && dmA.total === 1, "button → the course's lessons; total 1");
const actA = await one(`select details from admin_actions where action = 'module_auto_unlocked' and target_user_id = '${A}'`);
ok(actA.details.source === "backfill" && actA.details.dm === "queued", "A: module_auto_unlocked row (backfill, dm queued)");

// ── nobody else moved ──
ok(await ut(B) === null && await val(`select count(*)::int from lesson_progress where user_id = '${B}'`) === 0,
  "B: the self-test's rows were rolled back");
ok(await ut(D) === null && await acc(D, M(2)) === false, "D: a locked module 'completed' early does not open anything");
ok(await ut(Cp, CP) === null && await acc(Cp, PM2) === false, "paid tier (not opted in): finishing module 1 opens nothing");
ok(await val(`select count(*)::int from course_tiers where auto_unlock_next`) === 1, "only the 7.0 tier is switched on");

// ── the trigger (instant path) ──
await db.exec(`insert into lesson_progress (user_id, lesson_id, completed_at) values ('${A}', '${L(21)}', now())`);
ok(await ut(A) === 3 && await acc(A, M(3)) === true, "A finishes module 2 → module 3 opens at once (trigger)");
ok(await val(`select count(*)::int from module_unlock_broadcasts`) === 2, "a second module → a second broadcast row");
await db.exec(`insert into lesson_progress (user_id, lesson_id, completed_at) values ('${A}', '${L(31)}', now())`);
ok(await ut(A) === 4, "A finishes module 3 → limit 4 (the bonus, already open)");
const bonus = await one(`select details from admin_actions where action = 'module_auto_unlocked' and target_user_id = '${A}'
  and details->>'module_id' = '${M(4)}'`);
ok(bonus.details.dm === "always_open", "no DM for an always-open module");
ok(await val(`select count(*)::int from module_unlock_broadcasts`) === 2, "no broadcast for the bonus");
await db.exec(`insert into lesson_progress (user_id, lesson_id, completed_at) values ('${A}', '${L(41)}', now())`);
ok(await ut(A) === 4, "past the last module nothing changes");

// B: no Start → unlocked, no delivery; the first of two lessons does nothing
await db.exec(`insert into lesson_progress (user_id, lesson_id, completed_at) values ('${B}', '${L(11)}', now())`);
ok(await ut(B) === null, "B: one of two lessons → nothing yet");
await db.exec(`insert into lesson_progress (user_id, lesson_id) values ('${B}', '${L(12)}');
  update lesson_progress set completed_at = now() where user_id = '${B}' and lesson_id = '${L(12)}'`);
ok(await ut(B) === 2, "B: completing via UPDATE of completed_at also triggers");
const actB = await one(`select details from admin_actions where action = 'module_auto_unlocked' and target_user_id = '${B}'`);
ok(actB.details.dm === "no_start" && await val(`select count(*)::int from broadcast_deliveries where user_id = '${B}'`) === 0,
  "B never pressed Start: no delivery, recorded as no_start");
ok(await val(`select queue_module_unlock_dm('${A}', '${C7}', '${M(2)}')`) === "already", "a second DM for the same module: 'already'");

// staff (a teacher who is also a 7.0 student): the module opens, no DM
await db.exec(`insert into lesson_progress (user_id, lesson_id, completed_at) values ('${S}', '${L(11)}', now()), ('${S}', '${L(12)}', now())`);
ok(await ut(S) === 2 && await val(`select count(*)::int from broadcast_deliveries where user_id = '${S}'`) === 0,
  "staff: unlocked, but no DM queued");
ok((await one(`select details from admin_actions where action = 'module_auto_unlocked' and target_user_id = '${S}'`)).details.dm === "staff",
  "staff: recorded as dm 'staff'");

// the trigger's own lookups failing (here: course_tiers missing) never abort the progress write
await db.exec(`alter table course_tiers rename to course_tiers_gone;
  insert into lesson_progress (user_id, lesson_id, completed_at) values ('${J}', '${L(11)}', now());
  alter table course_tiers_gone rename to course_tiers;`);
ok(await val(`select count(*)::int from lesson_progress where user_id = '${J}' and completed_at is not null`) === 1,
  "trigger lookup failure: the student's completion is kept");
ok(await val(`select count(*)::int from admin_actions where action = 'module_auto_unlock_failed' and target_user_id = '${J}'`) === 1,
  "trigger lookup failure is DB-visible");

// broadcast kill-switch off → recorded, nothing queued
await db.exec(`update platform_settings set value = '{"enabled": false}' where key = 'broadcast';
  insert into lesson_progress (user_id, lesson_id, completed_at) values ('${E}', '${L(11)}', now()), ('${E}', '${L(12)}', now());
  update platform_settings set value = '{"enabled": true}' where key = 'broadcast';`);
ok(await ut(E) === 2 && (await one(`select details from admin_actions where action = 'module_auto_unlocked' and target_user_id = '${E}'`)).details.dm === "kill_switch",
  "broadcast kill-switch off: the module opens, the DM is skipped and recorded");

// ── the readers ──
await db.exec(`select set_config('test.uid', '${A}', false)`);
ok(await val(`select my_module_limit('${C7}')`) === 4, "my_module_limit = the effective limit");
await db.exec(`select set_config('test.role', 'service_role', false)`);
const ps = await one(`select * from profile_stats('${A}')`);
// profile_stats counts unpublished lessons too (pre-existing), so module 1 (L13 unpublished) is not "completed" here;
// on the tier limit alone it would see 2 modules (module 1 + the bonus), with the earned ones 4.
ok(ps.total_modules === 4 && ps.modules_completed === 3, `profile_stats counts the earned modules (${ps.total_modules}/${ps.modules_completed})`);
await db.exec(`select set_config('test.uid', '', false); select set_config('test.role', '', false)`);
// unlimited stays unlimited even with a (stray) unlocked_through
await db.exec(`update enrollments set unlocked_through = 1 where user_id = '${Uu}'`);
ok(await acc(Uu, UM2) === true && (await one(`select is_module_tier_locked('${Uu}', '${UM2}') l`)).l === false,
  "an unlimited tier stays unlimited (never a bare greatest)");

// ── a student cannot write unlocked_through (RLS, no UPDATE policy) ──
await db.exec(`select set_config('test.uid', '${D}', false); set role authenticated;`);
await db.exec(`update enrollments set unlocked_through = 9 where user_id = '${D}'`);
await db.exec(`reset role; select set_config('test.uid', '', false);`);
ok(await ut(D) === null, "a student's own UPDATE of unlocked_through changes nothing");

// ── the kill-switch on the tier ──
await db.exec(`update course_tiers set auto_unlock_next = false where id = '${T7}';
  insert into lesson_progress (user_id, lesson_id, completed_at) values ('${G}', '${L(11)}', now()), ('${G}', '${L(12)}', now());`);
ok(await ut(G) === null, "tier switched off: nothing opens");
ok(await acc(A, M(3)) === true, "tier switched off: what was earned stays open");
await db.exec(`update course_tiers set auto_unlock_next = true where id = '${T7}'`);

// ── a failing engine never breaks the progress write ──
await db.exec(`alter table enrollments add constraint t_break check (unlocked_through is null or unlocked_through < 2) not valid`);
await db.exec(`delete from lesson_progress where user_id = '${G}';
  insert into lesson_progress (user_id, lesson_id, completed_at) values ('${G}', '${L(11)}', now()), ('${G}', '${L(12)}', now())`);
ok(await val(`select count(*)::int from lesson_progress where user_id = '${G}' and completed_at is not null`) === 2,
  "engine failure: the student's lesson completions are kept");
ok(await val(`select count(*)::int from admin_actions where action = 'module_auto_unlock_failed' and target_user_id = '${G}'`) >= 1,
  "engine failure is DB-visible (module_auto_unlock_failed; one per row of a multi-row insert)");
await db.exec(`alter table enrollments drop constraint t_break`);

// ── the reconciler: repairs what the instant path missed (G above, F below), alerts, then goes quiet ──
await db.exec(`alter table lesson_progress disable trigger trg_module_auto_unlock;
  insert into lesson_progress (user_id, lesson_id, completed_at) values ('${F}', '${L(11)}', now()), ('${F}', '${L(12)}', now());
  alter table lesson_progress enable trigger trg_module_auto_unlock;`);
ok(await ut(F) === null, "F: trigger off → missed");
const r1 = await one(`select reconcile_module_unlocks() r`);
ok(r1.r.fixed === 2 && await ut(F) === 2 && await ut(G) === 2, "reconciler opened the next module for F and G");
ok(await val(`select count(*)::int from admin_actions where action = 'module_unlock_reconciled'`) === 1, "module_unlock_reconciled recorded");
ok(await val(`select count(*)::int from outbox`) === 0, "2 fixes: logged, admins NOT paged (a fix can be legitimate)");

// H watched modules 1 AND 2 while the trigger was off; I and J finished module 1
await db.exec(`alter table lesson_progress disable trigger trg_module_auto_unlock;
  insert into lesson_progress (user_id, lesson_id, completed_at) values ('${H}', '${L(11)}', now()), ('${H}', '${L(12)}', now()),
    ('${H}', '${L(21)}', now()), ('${I}', '${L(11)}', now()), ('${I}', '${L(12)}', now()), ('${J}', '${L(12)}', now())
  on conflict (user_id, lesson_id) do update set completed_at = excluded.completed_at;
  alter table lesson_progress enable trigger trg_module_auto_unlock;`);
const r3 = await one(`select reconcile_module_unlocks() r`);
ok(r3.r.fixed === 3 && await ut(H) === 3 && await ut(I) === 2 && await ut(J) === 2, "reconciler: H (two modules), I, J");
ok(await val(`select count(*)::int from outbox where purpose = 'module_unlock_reconcile' and url like '%/botTKN/sendMessage'`) === 1,
  "3 fixes in one run: admins paged through ops_net_post");
const hRows = (await db.query(`select details->>'module_id' m, details->>'dm' dm from admin_actions
  where action = 'module_auto_unlocked' and target_user_id = '${H}' order by created_at, details->>'unlocked_through'`)).rows as any[];
ok(hRows.length === 2 && hRows.some((r) => r.m === M(2) && r.dm === "superseded") && hRows.some((r) => r.m === M(3) && r.dm === "queued"),
  "chain: one unlock row per module, the earlier one 'superseded'");
const hDm = (await db.query(`select mb.module_id m from broadcast_deliveries d join module_unlock_broadcasts mb on mb.broadcast_id = d.broadcast_id
  where d.user_id = '${H}'`)).rows as any[];
ok(hDm.length === 1 && hDm[0].m === M(3), "chain: exactly ONE DM, for the last module opened");
const r2 = await one(`select reconcile_module_unlocks() r`);
ok(r2.r.fixed === 0 && r2.r.errors === 0, "next run: nothing to fix");
ok(await val(`select count(*)::int from outbox`) === 1, "next run: no new alert");
const st = await one(`select value v from app_settings where key = 'module_unlock_reconcile_state'`);
ok(st.v.checked === 10 && st.v.fixed === 0, "state row written (10 opted-in enrollments checked)");

// ── grants ──
for (const f of ["module_auto_unlock(uuid, uuid, text)", "queue_module_unlock_dm(uuid, uuid, uuid)", "reconcile_module_unlocks()"]) {
  ok((await one(`select has_function_privilege('authenticated', 'public.${f}', 'execute') x`)).x === false, `${f}: not callable by students`);
}
console.log("\nALL CHECKS PASSED");
