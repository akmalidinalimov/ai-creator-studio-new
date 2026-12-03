// Tests for submit-homework's closed-course gate (the Mini App and the website).
// Run: deno test supabase/functions/submit-homework/course-closed-gate.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { courseClosedGate } from "./course-closed-gate.ts";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
function fakeDb(tables: Record<string, Row[]>) {
  const inserted: Array<{ table: string; row: Row }> = [];
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const q: Row = {
      select: () => q,
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
      maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      insert: (row: Row) => { inserted.push({ table, row }); return Promise.resolve({ error: null }); },
    };
    return q;
  };
  return { db: { from }, inserted };
}
const C6 = "f502f631-2104-4834-b6c2-702cd3080e27";
const C7 = "a13b606e-11d3-47e5-a2ff-6815790f7311";
const world = () => fakeDb({
  courses: [{ id: C6, title: "AI CREATORS CHALLENGE 6.0", published: false }, { id: C7, title: "AI CREATORS CHALLENGE 7.0", published: true }],
  modules: [{ id: "m6", course_id: C6 }, { id: "m7", course_id: C7 }],
  homework_assignments: [{ id: "a6", module_id: "m6" }, { id: "a7", module_id: "m7" }],
});

Deno.test("courseClosedGate: a 6.0 task answers 409 course_closed with the title, and writes one refusal row", async () => {
  const f = world();
  const resp = await courseClosedGate(f.db, "u1", "a6", "upload");
  assert(resp);
  assertEquals(resp.status, 409);
  assertEquals(await resp.json(), { error: "course_closed", course_title: "AI CREATORS CHALLENGE 6.0" });
  assertEquals(f.inserted.length, 1);
  const row = f.inserted[0].row;
  assertEquals(row.action, "homework_refused_course_closed");
  assertEquals(row.details.path, "submit_homework");
  assertEquals(row.details.assignment_id, "a6");
  assertEquals(row.details.mode, "upload");
  assertEquals(row.details.source, "submit-homework");
  // never the failure family that hw_dm_health_stats().miniapp_submit_failed_24h counts
  assert(!f.inserted.some((i) => i.row.action === "miniapp_homework_submit_failed"));
});

Deno.test("courseClosedGate: a 7.0 task (or an unknown one) goes on untouched", async () => {
  const f = world();
  assertEquals(await courseClosedGate(f.db, "u1", "a7", "json"), null);
  assertEquals(await courseClosedGate(f.db, "u1", "unknown", "json"), null);
  assertEquals(f.inserted.length, 0);
});

// Reads index.ts, so it needs --allow-read (`deno test -A`); CI's plain `deno test` skips it (ignored, visible).
const INDEX = new URL("./index.ts", import.meta.url);
const CAN_READ = Deno.permissions.querySync({ name: "read", path: INDEX }).state === "granted";
Deno.test({ name: "wiring: index.ts runs the gate right after the id check, before every other read, post or write", ignore: !CAN_READ }, async () => {
  const src = (await Deno.readTextFile(INDEX)).replace(/\r\n/g, "\n");
  const at = (s: string) => { const i = src.indexOf(s); assert(i >= 0, `"${s}" present`); return i; };
  const gate = at("await courseClosedGate(admin, userId, assignmentId");
  assert(at('return json({ error: "invalid_assignment_id" }, 400);') < gate, "after the id is validated");
  for (const later of ['rpc("student_assignable_homework")', "postHomeworkToTopic(admin, botToken", 'from("homework_submissions").insert(',
    "applyResubmission(userClient", "await claimSubmit(admin"]) {
    assert(gate < at(later), `before ${later}`);
  }
});
