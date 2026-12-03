// First-time @username -> profile linking is for STUDENTS only (2026-12-03 audit, F1).
//
// Before: a profile with no telegram_id and a teacher/admin/superadmin role skipped the membership gate entirely, so
// whoever first wrote to the bot under that @ became the teacher/admin (and got a web session through /start login).
// A username is not owned: a stale, renamed-away or mistyped @ is claimable by anyone who renames to it. Gating a
// teacher on "member of a chat of a group they teach" is not enough either — every STUDENT of that group passes.
// So, exactly like the Mini App (tg-miniapp-auth: "staff profiles are never auto-linked by username"), a staff profile
// is linked only by its Telegram id. A refused claim is recorded (staff_username_link_refused, an 'alert' signal in
// ops_signal_registry) with the claimer's Telegram id, so an admin can link the real person explicitly.

export const STAFF_ROLES = ["admin", "superadmin", "teacher"] as const;

export function isStaffProfile(roles: readonly string[]): boolean {
  return roles.some((r) => (STAFF_ROLES as readonly string[]).includes(r));
}

/** Did a guarded `.update(...).is("telegram_id", null).select("id")` actually link the row? 0 rows = someone else won. */
export function linkedOne(rows: unknown, error: unknown): boolean {
  return !error && Array.isArray(rows) && rows.length === 1;
}
