// Tests for the bot's closed-course refusals (course-closed-bot.ts) and their wiring into every homework entry point
// of index.ts. Run: deno test supabase/functions/telegram-bot-webhook/course-closed-bot.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { consumeClosedPending, refuseClosedTask, refuseClosedTopicPost } from "./course-closed-bot.ts";
import { COURSE_CLOSED_ACTION } from "../_shared/course-closed.ts";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

function fakeDb(tables: Record<string, Row[]>) {
  const inserted: Array<{ table: string; row: Row }> = [];
  const updated: Array<{ table: string; patch: Row; n: number }> = [];
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    const val = (r: Row, c: string) => (c === "details->>dedupe_key" ? r.details?.dedupe_key : r[c]);
    let patch: Row | null = null;
    const q: Row = {
      select: () => {
        if (patch) {
          const hit = rows();
          for (const r of hit) Object.assign(r, patch);
          updated.push({ table, patch, n: hit.length });
          return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
        }
        return q;
      },
      update: (p: Row) => { patch = p; return q; },
      eq: (c: string, v: unknown) => { filters.push((r) => val(r, c) === v); return q; },
      gte: (c: string, v: string) => { filters.push((r) => String(r[c] ?? "") >= v); return q; },
      limit: () => q,
      maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
      insert: (row: Row) => {
        // the partial unique index notifications_log_course_closed_hint_bucket (user_id, payload->>'bucket')
        if (table === "notifications_log" && row.payload?.bucket != null && (tables[table] ?? []).some((r) =>
          r.notification_type === row.notification_type && r.user_id === row.user_id && r.payload?.bucket === row.payload.bucket)) {
          return Promise.resolve({ error: { code: "23505", message: "duplicate key" } });
        }
        inserted.push({ table, row });
        (tables[table] ??= []).push({ created_at: new Date().toISOString(), ...row });
        return Promise.resolve({ error: null });
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data: rows(), error: null }).then(res, rej),
    };
    return q;
  };
  return { db: { from }, inserted, updated, tables };
}

const C6 = "f502f631-2104-4834-b6c2-702cd3080e27";
const C7 = "a13b606e-11d3-47e5-a2ff-6815790f7311";
function world(extra: Record<string, Row[]> = {}) {
  return fakeDb({
    courses: [{ id: C6, title: "AI CREATORS CHALLENGE 6.0", published: false }, { id: C7, title: "AI CREATORS CHALLENGE 7.0", published: true }],
    modules: [{ id: "m6", course_id: C6 }, { id: "m7", course_id: C7 }],
    homework_assignments: [{ id: "a6", module_id: "m6" }, { id: "a7", module_id: "m7" }],
    notifications_log: [],
    ...extra,
  });
}
function deps(f: ReturnType<typeof fakeDb>, now = Date.parse("2026-12-03T10:00:00Z")) {
  const sent: Array<{ chatId: number; text: string; extra?: Row }> = [];
  let t = now;
  return {
    sent,
    tick: (ms: number) => { t += ms; },
    d: { db: f.db, send: (chatId: number, text: string, extra?: Row) => { sent.push({ chatId, text, extra }); return Promise.resolve(); }, now: () => t },
  };
}
const refusals = (f: ReturnType<typeof fakeDb>) => f.inserted.filter((i) => i.table === "admin_actions" && i.row.action === COURSE_CLOSED_ACTION);

Deno.test("refuseClosedTask: a 6.0 button is refused with the sentence and one row; a 7.0 button goes on", async () => {
  const f = world();
  const { d, sent } = deps(f);
  assertEquals(await refuseClosedTask(d, { chatId: 42, userId: "u1", lang: "uz", path: "hw:resub_yes", ref: { assignmentId: "a6" } }), true);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].chatId, 42);
  assert(sent[0].text.startsWith("«AI CREATORS CHALLENGE 6.0» kursi yakunlangan"));
  const r = refusals(f);
  assertEquals(r.length, 1);
  assertEquals(r[0].row.details.path, "hw:resub_yes");
  assertEquals(r[0].row.details.assignment_id, "a6");
  assertEquals(r[0].row.details.course_id, C6);
  assertEquals(await refuseClosedTask(d, { chatId: 42, userId: "u1", lang: "uz", path: "hw:start", ref: { assignmentId: "a7" } }), false);
  assertEquals(await refuseClosedTask(d, { chatId: 42, userId: "u1", lang: "uz", path: "hw:mod", ref: { moduleId: "m7" } }), false);
  assertEquals(sent.length, 1);
  assertEquals(refusals(f).length, 1);
});

Deno.test("refuseClosedTask under admin impersonation: the sentence, but no row (an expected result, not a student)", async () => {
  const f = world();
  const { d, sent } = deps(f);
  assertEquals(await refuseClosedTask(d, { chatId: 1, userId: "u1", lang: "ru", path: "hw:mod", ref: { moduleId: "m6" }, record: false }), true);
  assertEquals(sent.length, 1);
  assert(sent[0].text.startsWith("Курс «AI CREATORS CHALLENGE 6.0»"));
  assertEquals(refusals(f).length, 0);
});

Deno.test("refuseClosedTopicPost: nothing filed, one row per post (album = one), the reply at most once per 15 min", async () => {
  const f = world();
  const { d, sent, tick } = deps(f);
  const post = (messageId: number, mediaGroupId: string | null = null) => refuseClosedTopicPost(d, {
    ref: { courseId: C6 }, path: "topic_post", who: { userId: "s6", tgId: 6001, lang: "uz" },
    at: { chatId: -1004390902020, threadId: 6, messageId, mediaGroupId }, extra: { group_id: "g-ac2" },
  });
  // a 3-photo album
  for (const id of [500, 501, 502]) assertEquals((await post(id, "alb1"))?.courseId, C6);
  assertEquals(refusals(f).length, 1);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].chatId, -1004390902020);
  assertEquals(sent[0].extra?.message_thread_id, 6);
  assertEquals(sent[0].extra?.reply_to_message_id, 500);
  // another post 5 minutes later: a row, no second reply
  tick(5 * 60_000);
  await post(600);
  assertEquals(refusals(f).length, 2);
  assertEquals(sent.length, 1);
  // 16 minutes after the first reply: replied again
  tick(11 * 60_000);
  await post(700);
  assertEquals(sent.length, 2);
  assertEquals(refusals(f)[0].row.details.group_id, "g-ac2");
});

Deno.test("refuseClosedTopicPost: an album arriving as 10 CONCURRENT updates gets the sentence exactly once", async () => {
  const f = world();
  const { d, sent } = deps(f);
  await Promise.all(Array.from({ length: 10 }, (_, i) => refuseClosedTopicPost(d, {
    ref: { courseId: C6 }, path: "topic_post", who: { userId: "s-album", tgId: 6002, lang: "uz" },
    at: { chatId: -1004390902020, threadId: 6, messageId: 800 + i, mediaGroupId: "alb-concurrent" },
  })));
  assertEquals(sent.length, 1);
  assertEquals(f.inserted.filter((i) => i.table === "notifications_log").length, 1);
});

Deno.test("refuseClosedTopicPost: an open course is not touched (no read beyond the course, no row, no reply)", async () => {
  const f = world();
  const { d, sent } = deps(f);
  const r = await refuseClosedTopicPost(d, {
    ref: { courseId: C7 }, path: "topic_post", who: { userId: "s7", tgId: 7001, lang: "uz" },
    at: { chatId: -1005, threadId: 9, messageId: 1 },
  });
  assertEquals(r, null);
  assertEquals(sent.length, 0);
  assertEquals(f.inserted.length, 0);
});

Deno.test("refuseClosedTopicPost: an explicit intent's task of a closed course is refused too", async () => {
  const f = world();
  const { d } = deps(f);
  const r = await refuseClosedTopicPost(d, {
    ref: { moduleId: "m6", assignmentId: "a6" }, path: "topic_intent", who: { userId: "s6", tgId: 6001, lang: "en" },
    at: { chatId: -1004390902020, threadId: 6, messageId: 9 },
  });
  assertEquals(r?.courseId, C6);
  assertEquals(refusals(f)[0].row.details.path, "topic_intent");
});

Deno.test("refuseClosedTopicPost: a member with no account is not registered; replies limited per sender in the isolate", async () => {
  const f = world();
  const { d, sent, tick } = deps(f, Date.parse("2026-12-03T12:00:00Z"));
  const post = (id: number) => refuseClosedTopicPost(d, {
    ref: { courseId: C6 }, path: "topic_autoreg", who: { userId: null, tgId: 909090, lang: "uz" },
    at: { chatId: -1004390902020, threadId: 6, messageId: id },
  });
  assertEquals((await post(1))?.courseId, C6);
  await post(2);
  assertEquals(sent.length, 1);
  assertEquals(refusals(f).length, 2);
  assertEquals(refusals(f)[0].row.target_user_id, null);
  assertEquals(refusals(f)[0].row.details.telegram_id, 909090);
  assertEquals(f.inserted.filter((i) => i.table === "notifications_log").length, 0);
  tick(16 * 60_000);
  await post(3);
  assertEquals(sent.length, 2);
});

Deno.test("consumeClosedPending: a held 6.0 picker post is consumed with the sentence and one row; 7.0 untouched", async () => {
  const pend6 = { id: "p6", course_id: C6, user_id: "s6", telegram_chat_id: -1004390902020, first_message_id: 500, state: "pending" };
  const pend7 = { id: "p7", course_id: C7, user_id: "s7", telegram_chat_id: -1005, first_message_id: 1, state: "pending" };
  const f = world({ hw_pending_posts: [pend6, pend7] });
  const { d } = deps(f);
  const notes: string[] = [];
  const note = (h: string) => { notes.push(h); return Promise.resolve(); };
  assertEquals((await consumeClosedPending(d, pend6, "picker", "uz", note))?.courseId, C6);
  assertEquals(f.tables.hw_pending_posts[0].state, "expired");
  assertEquals(notes.length, 1);
  assert(notes[0].startsWith("«AI CREATORS CHALLENGE 6.0» kursi yakunlangan"));
  assertEquals(refusals(f).length, 1);
  assertEquals(refusals(f)[0].row.details.pending_id, "p6");
  // the sweep (or a late tap) reaching the same post: refused, nothing more written or said
  assertEquals((await consumeClosedPending(d, pend6, "picker_sweep", "uz", note))?.courseId, C6);
  assertEquals(notes.length, 1);
  assertEquals(refusals(f).length, 1);
  // a running course's post is not touched
  assertEquals(await consumeClosedPending(d, pend7, "picker", "uz", note), null);
  assertEquals(f.tables.hw_pending_posts[1].state, "pending");
});

// ── wiring: every homework entry point of index.ts goes through these, at the right place ──
// Reads index.ts, so it needs --allow-read (`deno test -A`); CI's plain `deno test` skips these four (ignored, visible).
const INDEX = new URL("./index.ts", import.meta.url);
const CAN_READ = Deno.permissions.querySync({ name: "read", path: INDEX }).state === "granted";
const SRC = CAN_READ ? (await Deno.readTextFile(INDEX)).replace(/\r\n/g, "\n") : "";
const fnBody = (name: string): string => {
  const start = SRC.indexOf(`async function ${name}(`);
  assert(start >= 0, `${name} exists`);
  const next = SRC.indexOf("\nasync function ", start + 10);
  return SRC.slice(start, next < 0 ? undefined : next);
};
const before = (body: string, a: string, b: string, what: string) => {
  const i = body.indexOf(a), j = body.indexOf(b);
  assert(i >= 0, `${what}: "${a}" present`);
  assert(j >= 0, `${what}: "${b}" present`);
  assert(i < j, `${what}: "${a}" runs before "${b}"`);
};

Deno.test({ name: "wiring: the DM buttons (hw:mod, hw:start, hw:resub_ask, hw:resub_yes) all pass refuseClosedTask first", ignore: !CAN_READ }, () => {
  const guard = fnBody("refuseOtherCourseTask");
  before(guard, "refuseClosedTask(closedDeps(admin)", "otherCourseTask(admin", "refuseOtherCourseTask");
  before(fnBody("startHomeworkIntent"), "refuseOtherCourseTask(", "bot_homework_intents", "hw:start opens no intent for a closed course");
  for (const p of ["hw:mod", "hw:resub_ask", "hw:resub_yes"]) {
    assert(new RegExp(`refuseOtherCourseTask\\([^\\n]*"${p}"`).test(SRC), `${p} handler calls the guard`);
  }
  const resub = SRC.slice(SRC.indexOf('data.startsWith("hw:resub_yes:")'));
  before(resub, "refuseOtherCourseTask(", 'rpc("start_homework_resubmission"', "hw:resub_yes refuses before reopening the grade");
});

Deno.test({ name: "wiring: the topic post (direct / picker / require_intent / auto) and an explicit intent are refused before anything", ignore: !CAN_READ }, () => {
  const h = fnBody("handleGroupTopicMessage");
  before(h, 'path: "topic_intent"', "if (!intent) {", "the intent gate runs before the direct-post branch");
  before(h, "handleForeignTopicPost(admin, profile, grp", 'path: "topic_post"', "the chat guard decides the topic first");
  before(h, 'path: "topic_post"', "getHomeworkCaptureConfig(admin)", "closed before require_intent / picker");
  before(h, 'path: "topic_post"', "handlePickerPost(", "closed before a pending post is held");
  before(h, 'path: "topic_post"', 'from("homework_submissions")\n      .upsert(', "closed before a submission is written");
  before(fnBody("autoRegisterProvisionalPoster"), 'path: "topic_autoreg"', "registerProvisionalViaEngine(", "nobody registered for a closed course");
});

Deno.test({ name: "wiring: held picker posts (tap and expiry sweep) are consumed before any filing", ignore: !CAN_READ }, () => {
  const fin = fnBody("finalizePendingPost");
  before(fin, "consumeClosedPending(", "Already-graded short-circuit", "finalize: closed first");
  before(fin, "consumeClosedPending(", 'from("homework_submissions").upsert(', "finalize: before the upsert");
  const pk = SRC.slice(SRC.indexOf('if (data.startsWith("hwpk:") && chatId)'));
  before(pk, "consumeClosedPending(", "finalizePendingPost(", "hwpk tap: closed before the picker moves on");
  assert(fnBody("sweepExpiredPendingPosts").includes("finalizePendingPost("), "the sweep goes through finalize");
});

Deno.test({ name: "wiring: the wrong-topic redirect never sends a student to a closed course's topic", ignore: !CAN_READ }, () => {
  const f = fnBody("handleForeignTopicPost");
  before(f, "closedCourseFor(admin, { courseId: grp.course_id })", "pkWrongTopic(", "closed check before the redirect text");
});
