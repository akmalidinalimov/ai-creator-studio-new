// The first name drawn on a badge card by Cloudinary's Arial text overlay (index.ts badgeImageUrl).
//
// 2026-12-03: 83 badge cards (19 students, since 2026-07-23) never arrived — Telegram answered "failed to get HTTP URL
// content" because Cloudinary could not render the name. Every one of those students writes their name in Unicode
// "mathematical" styled letters (𝐍𝐢𝐥𝐮𝐟𝐚𝐫, 𝑋𝑢𝑠𝑛𝑖𝑑𝑎, 𝓑𝓸𝔃𝓸𝓻𝓸𝓿). Those ARE \p{L} letters, so the old filter kept them,
// and Arial has no glyphs for them. NFKC folds them back to plain letters (𝐍𝐢𝐥𝐮𝐟𝐚𝐫 -> Nilufar); after that only the
// scripts Arial draws are kept (Latin incl. Uzbek, Cyrillic), plus marks, digits, spaces, hyphen, apostrophes.
// Anything else (emoji, flags, other scripts) is dropped; a name with nothing left becomes "Talaba".
export function sanitizeName(n: string | null): string {
  return (n || "").normalize("NFKC")
    .replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{M}\p{Nd}\s'’ʻʼ-]/gu, " ")
    .replace(/\s+/g, " ").trim();
}

export function firstName(n: string | null): string {
  return sanitizeName(n).split(/\s+/)[0] || "Talaba";
}
