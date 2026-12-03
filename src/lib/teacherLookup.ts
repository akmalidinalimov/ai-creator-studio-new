// Who does the admin mean by the "teacher" field of the group editor (AdminGroups.tsx)?
//
// 2026-12-03 identity audit (F7): the field matched profiles.telegram_username EXACTLY (case-sensitive) and gave the
// first hit the teacher role. A username is not owned: it can be stale on a profile whose owner renamed away, and a
// profile with no Telegram link can never be signed in by the bot as staff (staff link only by Telegram id, #353).
// So: a numeric input is a Telegram id; an @username matches case-insensitively and must be UNIQUE and LINKED.
export type TeacherInput = { kind: "telegram_id"; id: number } | { kind: "username"; username: string } | null;
export type TeacherRow = { id: string; telegram_id: number | string | null; telegram_username: string | null; name?: string | null };
export type TeacherPick =
  | { ok: true; id: string; name: string | null }
  | { ok: false; reason: "not_found" | "ambiguous" | "not_linked" };

export function parseTeacherInput(raw: string): TeacherInput {
  const v = (raw || "").trim().replace(/^@+/, "");
  if (!v) return null;
  if (/^\d+$/.test(v)) return { kind: "telegram_id", id: Number(v) };
  return { kind: "username", username: v.toLowerCase() };
}

/** LIKE metacharacters escaped, so `ilike(col, escapeLike(u))` is a case-insensitive EXACT match (usernames contain "_"). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => "\\" + c); // same as supabase/functions/_shared/username.ts likeEscape
}

export function pickTeacher(rows: TeacherRow[], input: Exclude<TeacherInput, null>): TeacherPick {
  const hits = input.kind === "telegram_id"
    ? rows.filter((r) => r.telegram_id !== null && String(r.telegram_id) === String(input.id))
    : rows.filter((r) => (r.telegram_username || "").replace(/^@+/, "").toLowerCase() === input.username);
  if (hits.length === 0) return { ok: false, reason: "not_found" };
  if (hits.length > 1) return { ok: false, reason: "ambiguous" };
  const h = hits[0];
  if (h.telegram_id === null || String(h.telegram_id).trim() === "") return { ok: false, reason: "not_linked" };
  return { ok: true, id: h.id, name: h.name ?? null };
}

export const TEACHER_PICK_ERROR: Record<"not_found" | "ambiguous" | "not_linked", string> = {
  not_found: "Bu Telegram ID / username bilan foydalanuvchi topilmadi.",
  ambiguous: "Bu username bir nechta profilda bor — ustozni Telegram ID bilan kiriting.",
  not_linked: "Bu profil Telegram hisobiga ulanmagan: ustozni Telegram ID bilan kiriting (bot xodimni faqat ID orqali taniydi).",
};
