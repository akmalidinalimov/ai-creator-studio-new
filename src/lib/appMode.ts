// Per-device student/teacher mode of a dual user (see isDualRole in ./roles). Stored in localStorage under
// `app.mode.<userId>`; anything missing or unreadable means "teacher" (the behaviour before the switch existed).
// Storage can be unavailable (private mode, blocked site data) — reads then fall back to the default and
// writes are dropped; the page never depends on them.
import type { AppMode } from "./roles";

export const appModeKey = (userId: string) => `app.mode.${userId}`;

export function readAppMode(userId: string | null | undefined): AppMode {
  if (!userId) return "teacher";
  try {
    return window.localStorage.getItem(appModeKey(userId)) === "student" ? "student" : "teacher";
  } catch {
    return "teacher";
  }
}

export function writeAppMode(userId: string | null | undefined, mode: AppMode): void {
  if (!userId) return;
  try {
    window.localStorage.setItem(appModeKey(userId), mode);
  } catch { /* no storage: the mode lasts for this page load only */ }
}

/** Where each mode starts: the student app, or the teacher home (Mini App shell inside Telegram, panel on the web). */
export function modeHome(mode: AppMode, isMiniApp: boolean): string {
  if (mode === "student") return "/dashboard";
  return isMiniApp ? "/tg/teacher" : "/admin/dashboard";
}
