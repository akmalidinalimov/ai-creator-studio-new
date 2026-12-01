// 🎓 / 👨‍🏫 Student mode and teacher mode for a person who is BOTH (owner request 2026-12-01: "some of the
// students are becoming our teachers"). Admins ADD the teacher role and the person stays a student; the bot then
// lets them switch which side of the bot they see.
//
// THE CONTRACT (PR A, the migration):
//   user_roles may hold both 'student' and 'teacher' for one user.
//   profiles.bot_mode text: null | 'student' | 'teacher'. null = teacher mode (today's behaviour). Only the bot
//   (service role) writes it.
//   A DUAL user = teacher AND student role, and NOT admin / superadmin. Admins, plain teachers and plain students
//   never see a switch and nothing changes for them.
//
// WHAT THE MODE DECIDES (index.ts getPersona): the UI persona — the reply keyboard, the command routing, the ☰ menu
// button and the "/" list. It is a UI choice only. Two things it does NOT decide:
//   * permission: an inline teacher button already in the chat (🎯 Baholash on a submission DM, a curator question)
//     keeps working in student mode (index.ts getRolePersona), so a mode switch never turns a sent button dead;
//   * homework capture: a post in a group topic is captured by WHOSE topic it is (the student's group → captured as
//     a student; a group they teach → treated as a teacher post), whatever the mode.
//
// Pure helpers + the two DB touches (read the mode tolerantly, write it verifiably), all testable with FakeDb.
import { logHealthOnce } from "../_shared/edge.ts";

export type Locale = "uz" | "ru" | "en";
export type Persona = "student" | "teacher" | "admin";
export type BotMode = "student" | "teacher";

// deno-lint-ignore no-explicit-any
type Db = any;

/** Teacher AND student, and neither admin nor superadmin. */
export function isDual(roles: readonly string[]): boolean {
  const r = new Set(roles);
  return r.has("teacher") && r.has("student") && !r.has("admin") && !r.has("superadmin");
}

/** A stored bot_mode → 'student' | 'teacher' | null (anything else, including a missing column, is null). */
export function normBotMode(v: unknown): BotMode | null {
  return v === "student" || v === "teacher" ? v : null;
}

/**
 * The persona the bot shows. Same precedence as before for everyone (admin > teacher > student); the only new case
 * is a dual user whose bot_mode is 'student'. null / 'teacher' keeps a dual user a teacher (today's behaviour).
 */
export function personaFor(roles: readonly string[], botMode: unknown): Persona {
  if (roles.includes("admin")) return "admin";
  if (roles.includes("teacher")) return isDual(roles) && normBotMode(botMode) === "student" ? "student" : "teacher";
  return "student";
}

// ─────────────────────────── the switch button ───────────────────────────
const TO_STUDENT: Record<Locale, string> = { uz: "🎓 O'quvchi rejimi", ru: "🎓 Режим ученика", en: "🎓 Student mode" };
const TO_TEACHER: Record<Locale, string> = { uz: "👨‍🏫 Ustoz rejimi", ru: "👨‍🏫 Режим учителя", en: "👨‍🏫 Teacher mode" };

export const MODE_COMMAND: Record<BotMode, string> = { student: "/oquvchi", teacher: "/ustoz" };

export const MODE_COPY: Record<Locale, { done: Record<BotMode, string>; failed: string; readOnly: string; notDual: string }> = {
  uz: {
    done: { student: "✅ O'quvchi rejimi yoqildi", teacher: "✅ Ustoz rejimi yoqildi" },
    failed: "⚠️ Rejimni almashtirib bo'lmadi. Birozdan keyin qayta urinib ko'ring.",
    readOnly: "👁 Faqat o'qish rejimi. Chiqish: /admin",
    notDual: "Bu tugma faqat bir vaqtda ham ustoz, ham o'quvchi bo'lganlar uchun.",
  },
  ru: {
    done: { student: "✅ Режим ученика включён", teacher: "✅ Режим учителя включён" },
    failed: "⚠️ Не удалось сменить режим. Попробуйте ещё раз чуть позже.",
    readOnly: "👁 Только просмотр. Выход: /admin",
    notDual: "Эта кнопка только для тех, кто одновременно учитель и ученик.",
  },
  en: {
    done: { student: "✅ Student mode is on", teacher: "✅ Teacher mode is on" },
    failed: "⚠️ Couldn't switch the mode. Please try again in a moment.",
    readOnly: "👁 Read-only mode. Exit: /admin",
    notDual: "This button is only for people who are both a teacher and a student.",
  },
};

const loc = (l: string): Locale => (l === "ru" || l === "en" ? l : "uz");

/** The button that leads OUT of the persona whose keyboard it sits on (null for an admin keyboard). */
export function switchButtonText(persona: Persona, locale: string): string | null {
  if (persona === "teacher") return TO_STUDENT[loc(locale)];
  if (persona === "student") return TO_TEACHER[loc(locale)];
  return null;
}

/** Any language's switch label → /oquvchi or /ustoz (a dual user may tap a keyboard rendered in an old language). */
export function modeButtonToCommand(text: string): string | null {
  const t = String(text ?? "").trim();
  if (!t) return null;
  if (Object.values(TO_STUDENT).includes(t)) return MODE_COMMAND.student;
  if (Object.values(TO_TEACHER).includes(t)) return MODE_COMMAND.teacher;
  return null;
}

/** /oquvchi → 'student', /ustoz → 'teacher', anything else → null. */
export function modeForCommand(cmd: string): BotMode | null {
  const c = String(cmd ?? "").trim().toLowerCase().split("@")[0];
  if (c === MODE_COMMAND.student) return "student";
  if (c === MODE_COMMAND.teacher) return "teacher";
  return null;
}

// deno-lint-ignore no-explicit-any
type ReplyKeyboard = { keyboard: any[][]; [k: string]: unknown };

/** A copy of a reply keyboard with the switch row appended (the keyboard unchanged for an admin persona). */
export function withModeSwitchRow<K extends ReplyKeyboard>(kb: K, persona: Persona, locale: string): K {
  const text = switchButtonText(persona, locale);
  if (!text || !kb || !Array.isArray(kb.keyboard)) return kb;
  return { ...kb, keyboard: [...kb.keyboard, [{ text }]] };
}

// ─────────────────────────── never grade your own homework ───────────────────────────
// A teacher-and-student user is also a submitter. Every bot grading path (open, retag, score+comment commit, Mini App
// voice-bridge commit) refuses a submission whose user_id is the grader's own profile (PR A adds the DB guard too).
export function isSelfGrade(graderId: string | null | undefined, submissionUserId: string | null | undefined): boolean {
  return !!graderId && !!submissionUserId && String(graderId) === String(submissionUserId);
}

export const SELF_GRADE_COPY: Record<Locale, string> = {
  uz: "⛔ O'z vazifangizni baholay olmaysiz.",
  ru: "⛔ Нельзя оценивать собственное задание.",
  en: "⛔ You can't grade your own homework.",
};

export function selfGradeText(locale: string): string {
  return SELF_GRADE_COPY[loc(locale)];
}

// ─────────────────────────── which private chats belong to a dual user ───────────────────────────
// The keyboard builders only see (chatId, persona), so the webhook remembers, per isolate, which private chats are a
// dual user's and the mode they are in. Filled by every persona lookup of a dual user (index.ts getPersona, which runs
// before any keyboard is sent on the message and callback paths) and by the switch; cleared by the next lookup that
// finds the user no longer dual. Keyed by chat id, so one user's state can never reach another user's keyboard. A
// cold isolate just shows no row until the first lookup; a stale entry can only offer a switch the switch re-checks.
const MAX = 5000;
const chatsByUser = new Map<string, number>();
const dualChats = new Map<number, BotMode>();

export function rememberDualChat(userId: string, chatId: number | null | undefined, mode: BotMode): void {
  const c = Number(chatId);
  if (!userId || !(c > 0)) return;
  if (dualChats.size >= MAX) { dualChats.clear(); chatsByUser.clear(); }
  const prev = chatsByUser.get(userId);
  if (prev !== undefined && prev !== c) dualChats.delete(prev);
  chatsByUser.set(userId, c);
  dualChats.set(c, mode);
}

export function forgetDualUser(userId: string): void {
  const c = chatsByUser.get(userId);
  if (c === undefined) return;
  chatsByUser.delete(userId);
  dualChats.delete(c);
}

export function isDualChat(chatId: number | null | undefined): boolean {
  return dualChats.has(Number(chatId));
}

/** The last mode this isolate saw for a dual user (null: none). */
export function lastKnownMode(userId: string): BotMode | null {
  const c = chatsByUser.get(userId);
  return c === undefined ? null : (dualChats.get(c) ?? null);
}

/** The mode a dual user's private chat is in (null: not a known dual chat). */
export function dualChatMode(chatId: number | null | undefined): BotMode | null {
  return dualChats.get(Number(chatId)) ?? null;
}

/** Test hook. */
export function _resetDualChats(): void {
  dualChats.clear();
  chatsByUser.clear();
}

// ─────────────────────────── the DB touches ───────────────────────────
/**
 * A dual user's mode and private chat. TOLERANT: if bot_mode cannot be read (e.g. this code runs before the PR A
 * migration adds the column) the mode is null = teacher mode, today's behaviour — never a crash. That read failure
 * is DB-visible once a day ('bot_mode_read_failed'). Called only for dual users, so nobody else pays for it.
 */
export async function loadDualState(admin: Db, userId: string): Promise<{ mode: BotMode | null; chatId: number | null }> {
  try {
    const { data, error } = await admin.from("profiles").select("bot_mode, telegram_id").eq("id", userId).maybeSingle();
    if (!error) return { mode: normBotMode(data?.bot_mode), chatId: Number(data?.telegram_id) || null };
    // Only a MISSING column (PR A not applied yet) means teacher mode; a transient error keeps the last mode this
    // isolate saw, so a blip never flips a student-mode user's keyboard back to the teacher one.
    const missing = isMissingColumn(error);
    await logHealthOnce(admin, "bot_mode_read_failed", missing ? "profiles.bot_mode:missing" : "profiles.bot_mode:error", {
      error: String(error?.message ?? error).slice(0, 200), missing_column: missing,
    }, { source: "telegram-bot-webhook" });
    const fallback = missing ? null : lastKnownMode(userId);
    const { data: d2 } = await admin.from("profiles").select("telegram_id").eq("id", userId).maybeSingle();
    return { mode: fallback, chatId: Number(d2?.telegram_id) || null };
  } catch (_e) {
    return { mode: lastKnownMode(userId), chatId: null };
  }
}

/** Postgres 42703 undefined_column (or PostgREST's message for it). */
export function isMissingColumn(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown } | null;
  if (!e) return false;
  if (String(e.code ?? "") === "42703") return true;
  const m = String(e.message ?? "");
  return /bot_mode/.test(m) && /does not exist|could not find/i.test(m);
}

export type ModeWrite = { ok: true } | { ok: false; reason: string };

/**
 * profiles.bot_mode = mode, VERIFIED: a write that errors or touches no row is a failure, never a false "switched".
 * The caller records the failure (index.ts 'bot_mode_switch_failed') and tells the user it did not happen.
 */
export async function writeBotMode(admin: Db, userId: string, mode: BotMode): Promise<ModeWrite> {
  try {
    const { data, error } = await admin.from("profiles").update({ bot_mode: mode }).eq("id", userId).select("id");
    if (error) return { ok: false, reason: String(error.message ?? error).slice(0, 200) };
    if (!Array.isArray(data) || data.length === 0) return { ok: false, reason: "no_row_updated" };
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: String((e as Error)?.message ?? e).slice(0, 200) };
  }
}
