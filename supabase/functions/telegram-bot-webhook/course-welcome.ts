// The per-course bot welcome (courses.bot_welcome, owner 2026-11-29): sent once when a channel/group member presses
// /start and the bot opens their account. The admin writes PLAIN text in Admin → Sozlamalar; this turns it into safe
// Telegram HTML:
//   - everything is HTML-escaped first (a stray "<" must never make Telegram refuse the whole message)
//   - **qalin** → <b>qalin</b>
//   - {ism} → the student's name, {modul} → the open modules ("1-modul" / "1–3-modullar")
// Empty / missing text = null → the caller sends the built-in welcome (with the course's title).

import { clip } from "../_shared/text-safe.ts";

// Telegram's limit is 4096 AFTER escaping (& → &amp; grows the text): 3000 raw characters leave room for that and the
// name. clip() never splits an emoji / surrogate pair (the utf16-cut-telegram incident).
const MAX = 3000;

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** "1-modul" for one open module, "1–N-modullar" for more. */
export function openModulesText(open: number): string {
  return open <= 1 ? "1-modul" : `1–${open}-modullar`;
}

/** Render the admin's welcome text, or null when there is none. `name` is raw (escaped here). */
export function renderCourseWelcome(template: string | null | undefined, name: string, open: number): string | null {
  const raw = String(template ?? "").trim();
  if (!raw) return null;
  let out = escapeHtml(clip(raw, MAX));
  out = out.replace(/\*\*([^*\n][^*]*?)\*\*/g, "<b>$1</b>");
  out = out.replaceAll("{ism}", `<b>${escapeHtml(name)}</b>`).replaceAll("{modul}", `<b>${openModulesText(open)}</b>`);
  return out;
}
