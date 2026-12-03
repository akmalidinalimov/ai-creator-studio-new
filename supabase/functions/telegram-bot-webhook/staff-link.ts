// First-time @username -> profile linking for STAFF profiles (2026-12-03 audit, F1).
//
// Before: a profile with no telegram_id and a teacher/admin/superadmin role skipped the membership gate entirely, so
// whoever first wrote to the bot under that @ became the teacher (and got a web session through /start). A username is
// not owned: a stale or mistyped @ an admin typed is claimable by anyone who renames to it.
//
// Now:
//   • admin / superadmin profiles are NEVER linked by username (owners link them by Telegram id);
//   • a teacher profile is linked only when the claimer is a member of the chat of a group that teacher teaches
//     (groups.teacher_id or group_teachers) — the one fact an impostor cannot fake;
//   • a teacher with no group chat to verify against falls through to the general member gate (as for students),
//     so a newly added teacher who is in our groups is not locked out.
// Indeterminate probes fail closed. Pure decision; the I/O is injected (tested in staff-link.test.ts).

export type StaffLinkDecision =
  | { kind: "not_staff" }                 // caller applies the general membership gate
  | { kind: "general_gate" }              // teacher without a verifiable teaching chat: general gate too
  | { kind: "allow"; chat_id: string }
  | { kind: "refuse"; reason: "admin_role" | "not_in_teaching_chat" | "indeterminate"; chats: string[] };

export type StaffLinkDeps = {
  roles: () => Promise<string[]>;
  teachingGroupUrls: () => Promise<Array<string | null | undefined>>;
  isMember: (chatId: string, tgId: number) => Promise<boolean | null>;
};

/** t.me/c/<internal>/<thread> -> "-100<internal>" (the bot's chat id). */
export function chatIdFromGroupUrl(url: string | null | undefined): string | null {
  const m = /\/c\/(\d+)(?:\/|$)/.exec(String(url || ""));
  return m ? `-100${m[1]}` : null;
}

export async function decideStaffUsernameLink(deps: StaffLinkDeps, tgId: number): Promise<StaffLinkDecision> {
  const roles = await deps.roles();
  if (roles.includes("admin") || roles.includes("superadmin")) return { kind: "refuse", reason: "admin_role", chats: [] };
  if (!roles.includes("teacher")) return { kind: "not_staff" };
  const chats = [...new Set((await deps.teachingGroupUrls()).map(chatIdFromGroupUrl).filter((c): c is string => !!c))];
  if (chats.length === 0) return { kind: "general_gate" };
  let unknown = false;
  for (const c of chats) {
    const m = await deps.isMember(c, tgId);
    if (m === true) return { kind: "allow", chat_id: c };
    if (m === null) unknown = true;
  }
  return { kind: "refuse", reason: unknown ? "indeterminate" : "not_in_teaching_chat", chats };
}
