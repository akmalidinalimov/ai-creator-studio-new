import { assert, assertEquals, assertStringIncludes } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { curatorName, type GroupStat, renderEvening, renderMorning, roomsFromConfig, runOnce, tashkentDate, tashkentMidnight } from "./room.ts";
import { EVENING_OPENERS, MORNING_OPENERS, pick, tashkentDayNumber } from "./texts.ts";

type Row = Record<string, any>;
const NOW = Date.parse("2026-10-11T16:00:00Z"); // Sunday 21:00 Tashkent
const g = (name: string, t: Partial<GroupStat["teachers"][number]>, x: Partial<GroupStat>): GroupStat => ({
  group_id: name, group_name: `AC CHALLENGE | ${name}`, teachers: [{ id: name, name: null, last_name: null, username: null, ...t }],
  graded: 0, submitted: 0, pending: 0, asked: 0, answered: 0, open: 0, oldest_min: 0, median_min: null, ...x,
});
// yesterday's real numbers (2026-10-10)
export const SAMPLE: GroupStat[] = [
  g("1-GURUH", { name: "Rano", username: "Rano_suvonqulovna" }, { graded: 21, submitted: 8, pending: 8, asked: 10, answered: 10, open: 0, median_min: 6.2 }),
  g("2-GURUH", { name: "Gulhayo", username: "gulhayoaxtamovna" }, { graded: 15, submitted: 9, pending: 1, asked: 2, answered: 1, open: 0, median_min: 14 }),
  g("3-GURUH", { name: "Feruza", username: "peluja_ai" }, { graded: 41, submitted: 15, pending: 12, asked: 11, answered: 5, open: 7, oldest_min: 190, median_min: 2.9 }),
  g("4-GURUH", { name: "Н.", username: "nigorakm" }, { graded: 10, submitted: 8, pending: 1, asked: 31, answered: 23, open: 8, oldest_min: 75, median_min: 4.1 }),
];

Deno.test("evening: per-curator numbers, team total, the day's star and the fastest answers; zeros are never singled out", () => {
  const t = renderEvening(SAMPLE, NOW);
  assertStringIncludes(t, "<b>Feruza</b> · 3-GURUH");
  assertStringIncludes(t, "✅ Baholandi: <b>41</b> ta vazifa");
  assertStringIncludes(t, "💬 Javob berildi: <b>5</b> ta savol (oʻrtacha 3 daqiqa)");
  assertStringIncludes(t, "⏳ Ertaga: 12 ta vazifa · 7 ta savol");
  assertStringIncludes(t, "🤝 Jamoa boʻlib bugun: <b>87</b> ta vazifa va <b>39</b> ta savol");
  assertStringIncludes(t, "🏆 Kun yulduzi: <b>Feruza</b> — 41 ta vazifa");
  assertStringIncludes(t, "🏅 <b>Kun qahramonlari</b>");
  assertStringIncludes(t, "⚡ Eng tez javoblar: <b>Feruza</b>");
  assertStringIncludes(t, "💬 Eng koʻp javob: <b>@nigorakm</b> — 23 ta savol");
  assertStringIncludes(t, "<b>@nigorakm</b> · 4-GURUH");          // initials only → the @username
  const quiet = renderEvening([g("5-GURUH", { name: "Ali" }, {})], NOW);
  assertStringIncludes(quiet, "✅ Baholandi: <b>0</b> ta vazifa");
  assert(!quiet.includes("Kun yulduzi") && !quiet.includes("Eng tez"));
  assert(t.length < 4096);
});

Deno.test("morning: greeting, yesterday's team result, today's queue per group, the longest wait", () => {
  const t = renderMorning(SAMPLE, NOW);
  assertStringIncludes(t, "Yakshanba");                              // a Sunday line
  assertStringIncludes(t, "📊 <b>Kechagi natija</b>\n✅ 87 ta vazifa baholandi\n💬 39 ta savolga javob berildi");
  assertStringIncludes(t, "• 3-GURUH · Feruza — 12 ta vazifa · 7 ta savol");
  assertStringIncludes(t, "⏳ Eng uzoq kutayotgan savol: <b>3 soat</b>");
  const empty = renderMorning([g("1-GURUH", { name: "Rano" }, {})], NOW);
  assertStringIncludes(empty, "Navbat boʻsh");
  assert(!empty.includes("Kechagi natija"));
});

Deno.test("two days in a row never open the same way; names and group names are escaped", () => {
  const d = tashkentDayNumber(NOW);
  for (let i = 0; i < 30; i++) {
    assert(pick(MORNING_OPENERS, d + i).head + pick(MORNING_OPENERS, d + i).body !== pick(MORNING_OPENERS, d + i + 1).head + pick(MORNING_OPENERS, d + i + 1).body);
    assert(pick(EVENING_OPENERS, d + i).body !== pick(EVENING_OPENERS, d + i + 1).body);
  }
  assertEquals(curatorName(g("x", { name: "<b>Ali</b>" }, {})), "&lt;b&gt;Ali&lt;/b&gt;");
  assertEquals(curatorName(g("x", { name: null, username: null }, {})), "Ustoz");
  assertEquals(tashkentDate(Date.parse("2026-10-11T19:30:00Z")), "2026-10-12");              // 00:30 Tashkent
  assertEquals(tashkentMidnight(NOW).toISOString(), "2026-10-10T19:00:00.000Z");
  assertEquals(tashkentMidnight(NOW, -1).toISOString(), "2026-10-09T19:00:00.000Z");
});

function world(o: { claimed?: boolean; cfg?: Row | null; failSend?: boolean } = {}) {
  const sent: Row[] = [];
  const updates: Row[] = [];
  const actions: Row[] = [];
  const rpcs: Row[] = [];
  const from = (table: string) => {
    let patch: Row | null = null;
    const b: any = {
      select: () => b, eq: () => b,
      update: (p: Row) => { patch = p; return b; },
      insert: (p: Row) => { if (table === "admin_actions") actions.push(p); return Promise.resolve({ error: null }); },
      maybeSingle: () => Promise.resolve({ data: o.cfg === null ? null : { value: o.cfg ?? { enabled: true, chat_id: -1004449580466, course_ids: ["c6"] } }, error: null }),
      then: (res: any) => { if (patch) updates.push({ table, patch }); return res({ error: null }); },
    };
    return b;
  };
  const rpc = (fn: string, args: Row) => {
    rpcs.push({ fn, args });
    if (fn === "teacher_room_claim_room") return Promise.resolve({ data: o.claimed ?? true, error: null });
    if (fn === "teacher_room_stats_for") return Promise.resolve({ data: SAMPLE, error: null });
    return Promise.resolve({ data: null, error: null });
  };
  const send = (_m: string, p: Row) => {
    sent.push(p);
    return Promise.resolve(o.failSend ? { ok: false, result: null, error: "Forbidden: bot was kicked" } : { ok: true, result: { message_id: 77 }, error: null });
  };
  return { admin: { from, rpc }, send, sent, updates, actions, rpcs };
}

Deno.test("runOnce: claims the day once, uses the right window, records the message", async () => {
  const w = world();
  const out = await runOnce({ admin: w.admin, send: w.send, now: () => NOW }, "evening");
  assertEquals(out.status, "ok");
  assertEquals(w.sent[0].chat_id, -1004449580466);
  assertEquals(w.sent[0].parse_mode, "HTML");
  const stats = w.rpcs.find((r) => r.fn === "teacher_room_stats_for")!;
  assertEquals(stats.args._from, "2026-10-10T19:00:00.000Z");            // today 00:00 Tashkent
  assertEquals(w.updates.at(-1)!.patch.message_id, 77);

  const m = world();
  await runOnce({ admin: m.admin, send: m.send, now: () => NOW }, "morning");
  const ms = m.rpcs.find((r) => r.fn === "teacher_room_stats_for")!;
  assertEquals([ms.args._from, ms.args._to], ["2026-10-09T19:00:00.000Z", "2026-10-10T19:00:00.000Z"]);   // yesterday
});

Deno.test("runOnce: already sent today → nothing; switched off → nothing; a failed send is recorded and DB-visible", async () => {
  const a = world({ claimed: false });
  assertEquals((await runOnce({ admin: a.admin, send: a.send, now: () => NOW }, "morning")).status, "already");
  assertEquals(a.sent.length, 0);
  const off = world({ cfg: { enabled: false, chat_id: -1 } });
  assertEquals((await runOnce({ admin: off.admin, send: off.send, now: () => NOW }, "morning")).status, "disabled");
  const f = world({ failSend: true });
  assertEquals((await runOnce({ admin: f.admin, send: f.send, now: () => NOW }, "evening")).status, "send_failed");
  assertStringIncludes(f.updates.at(-1)!.patch.error, "kicked");
  assert(f.actions.some((x) => x.action === "teacher_room_post_failed"));
});

// ── one room per course (20261202042534, owner 2026-12-02) ──
const ROOMS = {
  enabled: true,
  rooms: [
    { key: "kuratorlar_6", chat_id: -1004449580466, course_ids: ["c6"], challenge: true },
    { key: "kuratorlar_7", chat_id: -1005621724187, course_ids: ["c7"], title: "AI CREATORS CHALLENGE 7.0", challenge: true },
    { key: "kuratorlar_7_claude", chat_id: -1005621724187, course_ids: ["cs"], title: "CLAUDE STUDIO", challenge: false },
  ],
};

Deno.test("rooms: the old single-room config is the room kuratorlar_6; a room list is read as given", () => {
  const legacy = roomsFromConfig({ chat_id: -1004449580466, course_ids: ["c6"] });
  assertEquals(legacy, [{ key: "kuratorlar_6", chat_id: -1004449580466, thread_id: null, course_ids: ["c6"], title: null, challenge: true }]);
  const r = roomsFromConfig(ROOMS);
  assertEquals(r.map((x) => [x.key, x.chat_id, x.course_ids[0], x.title, x.challenge]), [
    ["kuratorlar_6", -1004449580466, "c6", null, true],
    ["kuratorlar_7", -1005621724187, "c7", "AI CREATORS CHALLENGE 7.0", true],
    ["kuratorlar_7_claude", -1005621724187, "cs", "CLAUDE STUDIO", false],
  ]);
});

Deno.test("runOnce: every room is claimed, reported and sent on its own (7.0 + CLAUDE STUDIO share one chat)", async () => {
  const w = world({ cfg: ROOMS });
  const out = await runOnce({ admin: w.admin, send: w.send, now: () => NOW }, "evening");
  assertEquals(out.status, "ok");
  assertEquals(w.sent.map((p) => p.chat_id), [-1004449580466, -1005621724187, -1005621724187]);
  const claims = w.rpcs.filter((r) => r.fn === "teacher_room_claim_room").map((r) => r.args._room);
  assertEquals(claims, ["kuratorlar_6", "kuratorlar_7", "kuratorlar_7_claude"]);
  const courses = w.rpcs.filter((r) => r.fn === "teacher_room_stats_for").map((r) => r.args._course_ids[0]);
  assertEquals(courses, ["c6", "c7", "cs"]);
  assert(!String(w.sent[0].text).includes("📚"), "the 6.0 room keeps its old look (no title)");
  assertStringIncludes(w.sent[1].text, "📚 <b>AI CREATORS CHALLENGE 7.0</b>");
  assertStringIncludes(w.sent[2].text, "📚 <b>CLAUDE STUDIO</b>");
});

Deno.test("a non-challenge room never uses the lines about «the Challenge» (CLAUDE STUDIO), on any day", () => {
  for (let d = 0; d < 60; d++) {
    const t = NOW + d * 86_400_000;
    for (const text of [renderMorning(SAMPLE, t, { challenge: false }), renderEvening(SAMPLE, t, { challenge: false })]) {
      assert(!/challenge/i.test(text), `day ${d}: ${text.slice(0, 80)}`);
    }
  }
});

Deno.test("one room failing does not stop the others; the run says partial", async () => {
  const w = world({ cfg: { ...ROOMS, rooms: [...ROOMS.rooms, { key: "", chat_id: 0, course_ids: [] }] } });
  const out = await runOnce({ admin: w.admin, send: w.send, now: () => NOW }, "morning");
  assertEquals(out.status, "partial");
  assertEquals(w.sent.length, 3);
  assert(w.actions.some((x) => x.action === "teacher_room_post_failed"));
});

Deno.test("roomsFromConfig: the 2026-12-03 config (kuratorlar_6 removed) never brings it back from the legacy keys", () => {
  // live platform_settings.teacher_room after 20261203070143: rooms lost kuratorlar_6, the legacy top-level keys stayed
  const cfg = {
    rooms: [
      { key: "kuratorlar_7", title: "AI CREATORS CHALLENGE 7.0", chat_id: -1005621724187, challenge: true, thread_id: null,
        course_ids: ["a13b606e-11d3-47e5-a2ff-6815790f7311"] },
      { key: "kuratorlar_7_claude", title: "CLAUDE STUDIO", chat_id: -1005621724187, challenge: false, thread_id: null,
        course_ids: ["36e79750-6dd6-4f1d-ac6f-c74c7237ec86"] },
    ],
    chat_id: -1004449580466, enabled: true, thread_id: null, course_ids: ["f502f631-2104-4834-b6c2-702cd3080e27"],
    evening_hour: 21, morning_hour: 9,
  };
  const r = roomsFromConfig(cfg);
  assertEquals(r.map((x) => x.key), ["kuratorlar_7", "kuratorlar_7_claude"]);
  assert(!r.some((x) => x.chat_id === -1004449580466 || x.course_ids.includes("f502f631-2104-4834-b6c2-702cd3080e27")));
});
