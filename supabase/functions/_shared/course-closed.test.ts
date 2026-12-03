// Tests for the closed-course rule (course-closed.ts).
// Run: deno test supabase/functions/_shared/course-closed.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  claimCourseClosedHint, closedCourseFor, COURSE_CLOSED_ACTION, COURSE_CLOSED_HINT, courseClosedHintBucket, courseClosedText, isCourseClosed, normLang,
  recordCourseClosedRefusal,
} from "./course-closed.ts";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

/** A tiny PostgREST stand-in: eq / in / gte / limit filters, maybeSingle, thenable selects, insert. */
export function fakeDb(tables: Record<string, Row[]>, opts: { errorOn?: string; throwOn?: string } = {}) {
  const inserted: Array<{ table: string; row: Row }> = [];
  const reads: string[] = [];
  const from = (table: string) => {
    if (opts.throwOn === table) throw new Error("db down");
    reads.push(table);
    const filters: Array<(r: Row) => boolean> = [];
    const err = opts.errorOn === table ? { message: "boom" } : null;
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const val = (r: Row, c: string) => (c === "details->>dedupe_key" ? r.details?.dedupe_key : r[c]);
    const q: Row = {
      select: () => q,
      eq: (c: string, v: unknown) => { filters.push((r) => val(r, c) === v); return q; },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return q; },
      gte: (c: string, v: string) => { filters.push((r) => String(r[c] ?? "") >= v); return q; },
      limit: () => q,
      maybeSingle: () => Promise.resolve({ data: err ? null : rows()[0] ?? null, error: err }),
      insert: (row: Row) => {
        // the partial unique index notifications_log_course_closed_hint_bucket (user_id, payload->>'bucket')
        if (table === "notifications_log" && row.notification_type === COURSE_CLOSED_HINT && row.payload?.bucket != null &&
          (tables[table] ?? []).some((r) => r.notification_type === COURSE_CLOSED_HINT && r.user_id === row.user_id &&
            r.payload?.bucket === row.payload.bucket)) {
          return Promise.resolve({ error: { code: "23505", message: "duplicate key value violates unique constraint" } });
        }
        inserted.push({ table, row });
        (tables[table] ??= []).push({ created_at: new Date().toISOString(), ...row });
        return Promise.resolve({ error: null });
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data: err ? null : rows(), error: err }).then(res, rej),
    };
    return q;
  };
  return { db: { from }, inserted, reads, tables };
}

const C6 = "f502f631-2104-4834-b6c2-702cd3080e27";
const C7 = "a13b606e-11d3-47e5-a2ff-6815790f7311";
const live = () => ({
  courses: [
    { id: C6, title: "AI CREATORS CHALLENGE 6.0", published: false },
    { id: C7, title: "AI CREATORS CHALLENGE 7.0", published: true },
    { id: "c-null", title: "draft", published: null },
  ],
  modules: [{ id: "m6", course_id: C6 }, { id: "m7", course_id: C7 }],
  homework_assignments: [{ id: "a6", module_id: "m6" }, { id: "a7", module_id: "m7" }],
});

Deno.test("isCourseClosed: only an explicit published=false is closed", () => {
  assertEquals(isCourseClosed({ published: false }), true);
  assertEquals(isCourseClosed({ published: true }), false);
  assertEquals(isCourseClosed({ published: null }), false);
  assertEquals(isCourseClosed(null), false);
  assertEquals(isCourseClosed(undefined), false);
});

Deno.test("closedCourseFor: by course, module or assignment; open courses and unknown refs are null", async () => {
  const { db, reads } = fakeDb(live());
  assertEquals(await closedCourseFor(db, { courseId: C6 }), { courseId: C6, title: "AI CREATORS CHALLENGE 6.0" });
  assertEquals(reads, ["courses"]); // a known course is ONE read
  assertEquals(await closedCourseFor(db, { moduleId: "m6" }), { courseId: C6, title: "AI CREATORS CHALLENGE 6.0" });
  assertEquals(await closedCourseFor(db, { assignmentId: "a6" }), { courseId: C6, title: "AI CREATORS CHALLENGE 6.0" });
  assertEquals(await closedCourseFor(db, { courseId: C7 }), null);
  assertEquals(await closedCourseFor(db, { assignmentId: "a7" }), null);
  assertEquals(await closedCourseFor(db, { courseId: "c-null" }), null);
  assertEquals(await closedCourseFor(db, { assignmentId: "nope" }), null);
  assertEquals(await closedCourseFor(db, {}), null);
});

Deno.test("closedCourseFor fails OPEN: a read error or a throw never refuses homework", async () => {
  assertEquals(await closedCourseFor(fakeDb(live(), { errorOn: "courses" }).db, { courseId: C6 }), null);
  assertEquals(await closedCourseFor(fakeDb(live(), { errorOn: "modules" }).db, { moduleId: "m6" }), null);
  assertEquals(await closedCourseFor(fakeDb(live(), { errorOn: "homework_assignments" }).db, { assignmentId: "a6" }), null);
  assertEquals(await closedCourseFor(fakeDb(live(), { throwOn: "courses" }).db, { courseId: C6 }), null);
});

Deno.test("courseClosedText: one sentence per language, uz default, ASCII-only punctuation besides the quotes", () => {
  const t = "AI CREATORS CHALLENGE 6.0";
  assertEquals(courseClosedText("uz", t), "«AI CREATORS CHALLENGE 6.0» kursi yakunlangan — bu kurs uchun uyga vazifalar endi qabul qilinmaydi.");
  assertEquals(courseClosedText(null, t), courseClosedText("uz", t));
  assertEquals(courseClosedText("xx", t), courseClosedText("uz", t));
  assert(courseClosedText("ru", t).startsWith("Курс «AI CREATORS CHALLENGE 6.0» завершён"));
  assert(courseClosedText("en", t).startsWith("The «AI CREATORS CHALLENGE 6.0» course has ended"));
  for (const l of ["uz", "ru", "en"]) assert(!/[ʻʼ‘’`]/.test(courseClosedText(l, t)), `no curly apostrophes (${l})`);
  assert(courseClosedText("uz", "<b>&", { html: true }).startsWith("«&lt;b&gt;&amp;»"));
  assertEquals(courseClosedText("uz", "<b>").slice(0, 5), "«<b>»");
});

Deno.test("recordCourseClosedRefusal: one admin_actions row with the course and the path", async () => {
  const f = fakeDb({});
  assert(await recordCourseClosedRefusal(f.db, "hw:start", "u1", { courseId: C6, title: "6.0" }, { assignment_id: "a6" },
    { source: "telegram-bot-webhook" }));
  assertEquals(f.inserted.length, 1);
  const r = f.inserted[0];
  assertEquals(r.table, "admin_actions");
  assertEquals(r.row.action, COURSE_CLOSED_ACTION);
  assertEquals(r.row.target_user_id, "u1");
  assertEquals(r.row.target_resource_type, "course");
  assertEquals(r.row.target_resource_id, C6);
  assertEquals(r.row.details.path, "hw:start");
  assertEquals(r.row.details.course_id, C6);
  assertEquals(r.row.details.course_title, "6.0");
  assertEquals(r.row.details.assignment_id, "a6");
  assertEquals(r.row.details.source, "telegram-bot-webhook");
  // every tap is its own refusal
  await recordCourseClosedRefusal(f.db, "hw:start", "u1", { courseId: C6, title: "6.0" });
  assertEquals(f.inserted.length, 2);
});

Deno.test("recordCourseClosedRefusal with a dedupe key: an album is ONE row", async () => {
  const f = fakeDb({});
  for (let i = 0; i < 5; i++) {
    await recordCourseClosedRefusal(f.db, "topic_post", "u1", { courseId: C6, title: "6.0" }, { message_id: 100 + i },
      { dedupeKey: "-100:g777" });
  }
  assertEquals(f.inserted.length, 1);
  assertEquals(f.inserted[0].row.details.dedupe_key, "topic_post:-100:g777");
  await recordCourseClosedRefusal(f.db, "topic_post", "u1", { courseId: C6, title: "6.0" }, {}, { dedupeKey: "-100:200" });
  assertEquals(f.inserted.length, 2);
});

Deno.test("claimCourseClosedHint: once per student per 15 minutes; a read error stays quiet", async () => {
  const f = fakeDb({ notifications_log: [] });
  const t0 = Date.parse("2026-12-03T10:00:00Z");
  assertEquals(await claimCourseClosedHint(f.db, "u1", t0), true);
  assertEquals(f.inserted[0].row.notification_type, COURSE_CLOSED_HINT);
  assertEquals(await claimCourseClosedHint(f.db, "u1", t0 + 60_000), false);
  assertEquals(await claimCourseClosedHint(f.db, "u2", t0 + 60_000), true); // per student
  assertEquals(await claimCourseClosedHint(f.db, "u1", t0 + 16 * 60_000), true);
  assertEquals(await claimCourseClosedHint(fakeDb({}, { errorOn: "notifications_log" }).db, "u1", t0), false);
});

Deno.test("claimCourseClosedHint is ATOMIC: a 10-photo album (10 concurrent claims) says it exactly once", async () => {
  const f = fakeDb({ notifications_log: [] });
  const t0 = Date.parse("2026-12-03T10:00:00Z");
  // all ten reads resolve before any insert (the race a read-then-insert loses); the unique bucket decides
  const got = await Promise.all(Array.from({ length: 10 }, (_, i) => claimCourseClosedHint(f.db, "u1", t0 + i)));
  assertEquals(got.filter(Boolean).length, 1);
  assertEquals(f.inserted.filter((i) => i.table === "notifications_log").length, 1);
  assertEquals(f.inserted[0].row.payload, { bucket: courseClosedHintBucket(t0) });
  // two different students in the same album second each get theirs
  const g = await Promise.all([claimCourseClosedHint(f.db, "u2", t0), claimCourseClosedHint(f.db, "u3", t0)]);
  assertEquals(g, [true, true]);
});

Deno.test("courseClosedText normalises the language like the bot (ru-RU, EN, unknown)", () => {
  assert(courseClosedText("ru-RU", "X").startsWith("Курс «X»"));
  assert(courseClosedText("EN", "X").startsWith("The «X»"));
  assert(courseClosedText("de", "X").startsWith("«X» kursi"));
  assertEquals(normLang(undefined), "uz");
});
