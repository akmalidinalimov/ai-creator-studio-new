// Pins student mode / teacher mode for a teacher-and-student user (role-mode.ts): who is "dual", the persona the
// mode gives (and that nobody else's persona moves), the switch labels in every language, the extra keyboard row,
// the per-chat memory, the tolerant mode read (a missing column = teacher mode, never a crash), the verified write,
// the self-grade rule, and that the ☰ sweep + the live "/" reset agree with the webhook.
// Run: deno test supabase/functions/telegram-bot-webhook/role-mode.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  _resetDualChats,
  dualChatMode,
  forgetDualUser,
  isDual,
  isDualChat,
  isMissingColumn,
  isSelfGrade,
  loadDualState,
  MODE_COPY,
  modeButtonToCommand,
  modeForCommand,
  normBotMode,
  personaFor,
  rememberDualChat,
  selfGradeText,
  switchButtonText,
  withModeSwitchRow,
  writeBotMode,
} from "./role-mode.ts";
import { loadSweepTargets, runMenuSweepTick } from "./menu-sweep.ts";
import { resetChatCommands } from "./menu-button.ts";
import { FakeDb, fakeTelegram, type Row } from "../_bot/testing/fake-db.ts";

Deno.test("isDual: teacher AND student, never admin / superadmin", () => {
  assertEquals(isDual(["teacher", "student"]), true);
  assertEquals(isDual(["student", "teacher"]), true);
  assertEquals(isDual(["teacher"]), false);
  assertEquals(isDual(["student"]), false);
  assertEquals(isDual([]), false);
  assertEquals(isDual(["admin", "teacher", "student"]), false);
  assertEquals(isDual(["superadmin", "teacher", "student"]), false);
});

Deno.test("personaFor: unchanged for admins, plain teachers, plain students; only a dual user in student mode moves", () => {
  // everyone who is not dual: the mode is ignored, whatever is stored
  for (const m of [null, "student", "teacher", "junk"]) {
    assertEquals(personaFor(["admin"], m), "admin");
    assertEquals(personaFor(["admin", "teacher", "student"], m), "admin");
    assertEquals(personaFor(["teacher"], m), "teacher");
    assertEquals(personaFor(["student"], m), "student");
    assertEquals(personaFor([], m), "student");
    assertEquals(personaFor(["superadmin", "teacher", "student"], m), "teacher");
  }
  // dual: null / 'teacher' / anything unknown = teacher mode (today's behaviour); 'student' = student
  assertEquals(personaFor(["teacher", "student"], null), "teacher");
  assertEquals(personaFor(["teacher", "student"], undefined), "teacher");
  assertEquals(personaFor(["teacher", "student"], "teacher"), "teacher");
  assertEquals(personaFor(["teacher", "student"], "STUDENT"), "teacher");
  assertEquals(personaFor(["teacher", "student"], "student"), "student");
  assertEquals(normBotMode("student"), "student");
  assertEquals(normBotMode("teacher"), "teacher");
  assertEquals(normBotMode(""), null);
  assertEquals(normBotMode(1), null);
});

Deno.test("switch labels: the owner's texts, every language maps back to /oquvchi · /ustoz", () => {
  assertEquals(switchButtonText("teacher", "uz"), "🎓 O'quvchi rejimi");
  assertEquals(switchButtonText("student", "uz"), "👨‍🏫 Ustoz rejimi");
  assertEquals(switchButtonText("teacher", "ru"), "🎓 Режим ученика");
  assertEquals(switchButtonText("student", "ru"), "👨‍🏫 Режим учителя");
  assertEquals(switchButtonText("teacher", "en"), "🎓 Student mode");
  assertEquals(switchButtonText("student", "en"), "👨‍🏫 Teacher mode");
  assertEquals(switchButtonText("teacher", "xx"), "🎓 O'quvchi rejimi"); // unknown locale → uz
  assertEquals(switchButtonText("admin", "uz"), null);
  for (const l of ["uz", "ru", "en"]) {
    assertEquals(modeButtonToCommand(switchButtonText("teacher", l)!), "/oquvchi");
    assertEquals(modeButtonToCommand(` ${switchButtonText("student", l)!} `), "/ustoz");
  }
  assertEquals(modeButtonToCommand("👤 Profil"), null);
  assertEquals(modeButtonToCommand(""), null);
  assertEquals(modeForCommand("/oquvchi"), "student");
  assertEquals(modeForCommand("/USTOZ"), "teacher");
  assertEquals(modeForCommand("/ustoz@AiCreatorsBot"), "teacher");
  assertEquals(modeForCommand("/oquvchilar"), null);
  assertEquals(modeForCommand("/start"), null);
  assertEquals(MODE_COPY.uz.done.student, "✅ O'quvchi rejimi yoqildi");
  assertEquals(MODE_COPY.uz.done.teacher, "✅ Ustoz rejimi yoqildi");
});

Deno.test("withModeSwitchRow: one row appended for teacher / student, admin untouched, the input never mutated", () => {
  const kb = { keyboard: [[{ text: "a" }], [{ text: "b" }]], resize_keyboard: true, is_persistent: true };
  const t = withModeSwitchRow(kb, "teacher", "uz");
  assertEquals(t.keyboard.length, 3);
  assertEquals(t.keyboard[2], [{ text: "🎓 O'quvchi rejimi" }]);
  assertEquals([t.resize_keyboard, t.is_persistent], [true, true]);
  assertEquals(withModeSwitchRow(kb, "student", "ru").keyboard[2], [{ text: "👨‍🏫 Режим учителя" }]);
  assertEquals(withModeSwitchRow(kb, "admin", "uz"), kb);
  assertEquals(kb.keyboard.length, 2);
});

Deno.test("dual chats: remembered per user with their mode, moved when the chat changes, forgotten when no longer dual", () => {
  _resetDualChats();
  assertEquals([isDualChat(111), dualChatMode(111)], [false, null]);
  rememberDualChat("u1", 111, "teacher");
  assertEquals([isDualChat(111), dualChatMode(111)], [true, "teacher"]);
  rememberDualChat("u1", 111, "student"); // the switch
  assertEquals(dualChatMode(111), "student");
  rememberDualChat("u1", 222, "student"); // a new Telegram account for the same profile
  assertEquals([isDualChat(111), isDualChat(222)], [false, true]);
  rememberDualChat("u2", -100123, "teacher"); // never a group chat
  rememberDualChat("u3", null, "teacher");
  assertEquals(isDualChat(-100123), false);
  forgetDualUser("u1");
  assertEquals([isDualChat(222), dualChatMode(222)], [false, null]);
  forgetDualUser("nobody"); // no-op
  _resetDualChats();
});

Deno.test("loadDualState: reads mode + chat; a missing column is teacher mode, never a throw, and DB-visible once", async () => {
  const db = new FakeDb({
    profiles: [
      { id: "p1", bot_mode: "student", telegram_id: 501 },
      { id: "p2", bot_mode: null, telegram_id: 502 },
      { id: "p3", bot_mode: "weird", telegram_id: null },
    ],
    admin_actions: [],
  });
  assertEquals(await loadDualState(db, "p1"), { mode: "student", chatId: 501 });
  assertEquals(await loadDualState(db, "p2"), { mode: null, chatId: 502 });
  assertEquals(await loadDualState(db, "p3"), { mode: null, chatId: null });
  assertEquals(await loadDualState(db, "missing"), { mode: null, chatId: null });

  // PR C deployed before PR A: "column profiles.bot_mode does not exist"
  const cold = {
    from: (t: string) => {
      const q = db.from(t);
      if (t !== "profiles") return q;
      // deno-lint-ignore no-explicit-any
      const qq = q as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const sel = qq.select.bind(qq);
      qq.select = (cols: string) => {
        if (String(cols).includes("bot_mode")) {
          return { eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: "column profiles.bot_mode does not exist", code: "42703" } }) }) };
        }
        return sel(cols);
      };
      return qq;
    },
  };
  assertEquals(await loadDualState(cold, "p1"), { mode: null, chatId: 501 });
  assertEquals(await loadDualState(cold, "p2"), { mode: null, chatId: 502 });
  assertEquals(db.actions("bot_mode_read_failed").length, 1); // once a day, not once per message

  const broken = { from: () => { throw new Error("boom"); } };
  assertEquals(await loadDualState(broken, "p1"), { mode: null, chatId: null });
});

Deno.test("writeBotMode: verified — an error or a 0-row write is never a success", async () => {
  const db = new FakeDb({ profiles: [{ id: "p1", bot_mode: null }] });
  assertEquals(await writeBotMode(db, "p1", "student"), { ok: true });
  assertEquals(db.rows("profiles")[0].bot_mode, "student");
  assertEquals(await writeBotMode(db, "p1", "teacher"), { ok: true });
  assertEquals(db.rows("profiles")[0].bot_mode, "teacher");
  assertEquals(await writeBotMode(db, "nobody", "student"), { ok: false, reason: "no_row_updated" });
  db.failOn.add("profiles");
  const r = await writeBotMode(db, "p1", "student");
  assertEquals(r.ok, false);
  assertEquals(db.rows("profiles")[0].bot_mode, "teacher");
});

Deno.test("isSelfGrade: only the grader's own submission", () => {
  assertEquals(isSelfGrade("u1", "u1"), true);
  assertEquals(isSelfGrade("u1", "u2"), false);
  assertEquals(isSelfGrade(null, "u1"), false);
  assertEquals(isSelfGrade("u1", undefined), false);
  assertEquals(selfGradeText("uz"), "⛔ O'z vazifangizni baholay olmaysiz.");
  assert(selfGradeText("ru").startsWith("⛔"));
});

// ─────────────── the ☰ sweep agrees with getPersona (menu-sweep.ts loadSweepTargets) ───────────────
const BASE = "https://www.aicreator.academy";
const C = "c0000000-0000-4000-8000-000000000005";
const G = "g0000000-0000-4000-8000-000000000051";
const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function world(modes: Record<number, unknown>, opts: { noModeColumn?: boolean } = {}) {
  const prof = (n: number, o: Row = {}): Row => ({
    id: id(n), telegram_id: 1000 + n, preferred_locale: "uz", status: "active", archived_at: null, group_id: G,
    ...(opts.noModeColumn ? {} : { bot_mode: modes[n] ?? null }), ...o,
  });
  const db = new FakeDb({
    platform_settings: [
      { key: "student_miniapp", value: { enabled: true } },
      { key: "teacher_miniapp", value: { enabled: true } },
    ],
    app_settings: [],
    courses: [{ id: C, published: true }],
    groups: [{ id: G, course_id: C }],
    user_roles: [
      { user_id: id(1), role: "student" },
      { user_id: id(2), role: "teacher" }, // plain teacher (no group)
      { user_id: id(3), role: "teacher" }, // dual, student mode
      { user_id: id(3), role: "student" },
      { user_id: id(4), role: "teacher" }, // dual, teacher mode (null)
      { user_id: id(4), role: "student" },
      { user_id: id(5), role: "admin" }, // admin + teacher + student: admin, never dual
      { user_id: id(5), role: "teacher" },
      { user_id: id(5), role: "student" },
      { user_id: id(6), role: "superadmin" }, // superadmin + teacher + student: a teacher, never dual
      { user_id: id(6), role: "teacher" },
      { user_id: id(6), role: "student" },
    ],
    profiles: [prof(1), prof(2, { group_id: null }), prof(3), prof(4), prof(5, { group_id: null }), prof(6)],
    admin_actions: [],
  });
  return db;
}

Deno.test("sweep: a dual user in student mode is a student (and their teacher '/' list is dropped); nobody else moves", async () => {
  const modes = { 3: "student", 5: "student", 6: "student" };
  const { targets, error } = await loadSweepTargets(world(modes));
  assertEquals(error, null);
  assertEquals(targets.map((t) => [t.id, t.role, !!t.resetCommands]), [
    [id(1), "student", false],
    [id(2), "teacher", false],
    [id(3), "student", true],
    [id(4), "teacher", false],
    [id(5), "admin", false],
    [id(6), "teacher", false],
  ]);

  const tg = fakeTelegram();
  const r = await runMenuSweepTick(world(modes), { base: BASE, call: tg.call, sleep: () => Promise.resolve(), batch: 50 });
  assertEquals(r.done, true);
  const forChat = (chat: number) => tg.calls.filter((c) => (c.payload.chat_id === chat) || ((c.payload.scope as Row)?.chat_id === chat));
  // id(3): student ☰, then deleteMyCommands on their own chat — no teacher setMyCommands
  assertEquals(forChat(1003).map((c) => c.method), ["setChatMenuButton", "deleteMyCommands"]);
  assertEquals((forChat(1003)[0].payload.menu_button as Row).web_app.url, `${BASE}/dashboard`);
  // id(4): teacher ☰ + teacher list, exactly as before
  assertEquals(forChat(1004).map((c) => c.method), ["setChatMenuButton", "setMyCommands"]);
});

Deno.test("sweep: bot_mode not readable (column not there yet) = everyone as before, the pass still runs", async () => {
  const db = world({}, { noModeColumn: true });
  // deno-lint-ignore no-explicit-any
  const cold: any = {
    from: (t: string) => {
      const q = db.from(t);
      if (t !== "profiles") return q;
      // deno-lint-ignore no-explicit-any
      const qq = q as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const sel = qq.select.bind(qq);
      qq.select = (cols: string) => {
        if (String(cols).includes("bot_mode")) {
          return { in: () => Promise.resolve({ data: null, error: { message: "column profiles.bot_mode does not exist" } }) };
        }
        return sel(cols);
      };
      return qq;
    },
  };
  const { targets, error } = await loadSweepTargets(cold);
  assertEquals(error, null);
  assertEquals(targets.find((t) => t.id === id(3))?.role, "teacher");
  assertEquals(targets.some((t) => t.resetCommands), false);
});

Deno.test("resetChatCommands: deleteMyCommands on that chat only; a failure is recorded, a blocked chat is not", async () => {
  const db = new FakeDb({ admin_actions: [] });
  const tg = fakeTelegram();
  assertEquals(await resetChatCommands(db, tg.call, 777, "live"), "ok");
  assertEquals(tg.calls, [{ method: "deleteMyCommands", payload: { scope: { type: "chat", chat_id: 777 } } }]);
  assertEquals(await resetChatCommands(db, tg.call, -100777, "live"), "ok"); // never a group
  assertEquals(tg.calls.length, 1);

  const blocked = fakeTelegram(() => ({ ok: false, status: 403, error: "Forbidden: bot was blocked by the user" }));
  assertEquals(await resetChatCommands(db, blocked.call, 777, "live"), "unreachable");
  assertEquals(db.actions("menu_button_sync_failed").length, 0);

  const down = fakeTelegram(() => ({ ok: false, status: 500, error: "Internal Server Error" }));
  assertEquals(await resetChatCommands(db, down.call, 777, "live"), "failed");
  assertEquals(db.actions("menu_button_sync_failed").length, 1);
  assertEquals(db.actions("menu_button_sync_failed")[0].details.method, "deleteMyCommands");
});

Deno.test("loadDualState: a TRANSIENT read error keeps the last mode seen; only a missing column means teacher", async () => {
  _resetDualChats();
  rememberDualChat("p1", 501, "student");
  const db = new FakeDb({ profiles: [{ id: "p1", telegram_id: 501 }], admin_actions: [] });
  const failing = (err: { message: string; code?: string }) => ({
    from: (t: string) => {
      const q = db.from(t);
      if (t !== "profiles") return q;
      // deno-lint-ignore no-explicit-any
      const qq = q as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const sel = qq.select.bind(qq);
      qq.select = (cols: string) => String(cols).includes("bot_mode")
        ? { eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: err }) }) }
        : sel(cols);
      return qq;
    },
  });
  assertEquals(await loadDualState(failing({ message: "upstream timeout", code: "57014" }), "p1"), { mode: "student", chatId: 501 });
  assertEquals(await loadDualState(failing({ message: "column profiles.bot_mode does not exist", code: "42703" }), "p1"), { mode: null, chatId: 501 });
  assertEquals(await loadDualState({ from: () => { throw new Error("boom"); } }, "p1"), { mode: "student", chatId: null });
  // (the missing-column key was already logged today by the test above: once a day per isolate)
  assertEquals(db.actions("bot_mode_read_failed").some((r) => r.details.missing_column === false), true);
  assertEquals(isMissingColumn({ code: "42703" }), true);
  assertEquals(isMissingColumn({ message: "Could not find the 'bot_mode' column of 'profiles'" }), true);
  assertEquals(isMissingColumn({ message: "timeout" }), false);
  assertEquals(isMissingColumn(null), false);
  assertEquals(MODE_COPY.ru.readOnly.includes("Faqat"), false);
  assertEquals(MODE_COPY.en.readOnly.includes("Faqat"), false);
  _resetDualChats();
});

Deno.test("sweep: the dual lookup is never fatal — a failing student-role read sweeps everyone as before", async () => {
  const db = world({ 3: "student" });
  // deno-lint-ignore no-explicit-any
  const flaky: any = {
    from: (t: string) => {
      const q = db.from(t);
      if (t !== "user_roles") return q;
      // deno-lint-ignore no-explicit-any
      const qq = q as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const eq = qq.eq.bind(qq);
      qq.eq = (c: string, v: unknown) => c === "role" && v === "student"
        ? { in: () => Promise.resolve({ data: null, error: { message: "timeout" } }) }
        : eq(c, v);
      return qq;
    },
  };
  const { targets, error } = await loadSweepTargets(flaky);
  assertEquals(error, null);
  assertEquals(targets.find((t) => t.id === id(3))?.role, "teacher");
  assertEquals(targets.length, 6);
});

Deno.test("sweep: dual lookups are chunked (no unbounded .in())", async () => {
  const n = 250;
  const tid = (i: number) => `b0000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  const db = new FakeDb({
    platform_settings: [], app_settings: [], courses: [], groups: [], admin_actions: [],
    user_roles: Array.from({ length: n }, (_, i) => [{ user_id: tid(i), role: "teacher" }, { user_id: tid(i), role: "student" }]).flat(),
    profiles: Array.from({ length: n }, (_, i) => ({
      id: tid(i), telegram_id: 5000 + i, preferred_locale: "uz", status: "active", archived_at: null, bot_mode: i % 2 ? "student" : null,
    })),
  });
  let maxIn = 0;
  // deno-lint-ignore no-explicit-any
  const spy: any = {
    from: (t: string) => {
      const q = db.from(t);
      // deno-lint-ignore no-explicit-any
      const qq = q as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const inn = qq.in.bind(qq);
      const sel = qq.select.bind(qq);
      let cols = "";
      qq.select = (c: string) => { cols = String(c ?? ""); return sel(c); };
      // the NEW reads only: user_roles by user_id, profiles' bot_mode (the staff profile read is pre-existing)
      qq.in = (c: string, vs: unknown[]) => {
        if ((t === "user_roles" && c === "user_id") || (t === "profiles" && cols.includes("bot_mode"))) maxIn = Math.max(maxIn, vs.length);
        return inn(c, vs);
      };
      return qq;
    },
  };
  const { targets, error } = await loadSweepTargets(spy);
  assertEquals(error, null);
  assertEquals(targets.filter((t) => t.role === "student" && t.resetCommands).length, n / 2);
  assertEquals(targets.filter((t) => t.role === "teacher").length, n / 2);
  assertEquals(maxIn, 100);
});
