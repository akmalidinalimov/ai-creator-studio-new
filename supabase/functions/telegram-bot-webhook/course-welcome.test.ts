// Pins the per-course bot welcome renderer (course-welcome.ts).
// Run: deno test supabase/functions/telegram-bot-webhook/course-welcome.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { openModulesText, renderCourseWelcome } from "./course-welcome.ts";

Deno.test("empty or missing text → null (the built-in welcome is used)", () => {
  assertEquals(renderCourseWelcome(null, "Ali", 1), null);
  assertEquals(renderCourseWelcome("   ", "Ali", 1), null);
});

Deno.test("placeholders and bold", () => {
  assertEquals(
    renderCourseWelcome("Salom {ism}! Hozir {modul} ochiq. **Omad!**", "Ali", 1),
    "Salom <b>Ali</b>! Hozir <b>1-modul</b> ochiq. <b>Omad!</b>",
  );
  assertEquals(renderCourseWelcome("{modul}", "Ali", 3), "<b>1–3-modullar</b>");
});

Deno.test("HTML in the template and in the name is escaped (Telegram can never refuse the message)", () => {
  assertEquals(renderCourseWelcome("a < b & c > d {ism}", "<Ali&>", 1), "a &lt; b &amp; c &gt; d <b>&lt;Ali&amp;&gt;</b>");
  assertEquals(renderCourseWelcome("<b>x</b>", "A", 1), "&lt;b&gt;x&lt;/b&gt;");
});

Deno.test("an unmatched ** stays literal", () => {
  assertEquals(renderCourseWelcome("**yarim", "A", 1), "**yarim");
});

Deno.test("openModulesText", () => {
  assertEquals(openModulesText(1), "1-modul");
  assertEquals(openModulesText(0), "1-modul");
  assertEquals(openModulesText(2), "1–2-modullar");
});
