// deno test supabase/functions/notify-badge-award/badge-name.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { firstName } from "./badge-name.ts";

Deno.test("styled Unicode letters fold to plain letters (the 2026-12-03 undelivered names)", () => {
  assertEquals(firstName("𝐍𝐢𝐥𝐮𝐟𝐚𝐫"), "Nilufar");
  assertEquals(firstName("𝑋𝑢𝑠𝑛𝑖𝑑𝑎"), "Xusnida");
  assertEquals(firstName("𝐚𝐧𝐯𝐚𝐫𝐣𝐨𝐧𝐨𝐯.𝐱"), "anvarjonov");
  assertEquals(firstName("𝓑𝓸𝔃𝓸𝓻𝓸𝓿 𝓑𝓪𝔁𝓽𝓲𝔂𝓸𝓻"), "Bozorov");
  assertEquals(firstName("𝓛𝓪𝓽𝓲𝓹𝓸𝓿𝓪 𝓓𝓲𝓵𝓭𝓸𝓻𝓪"), "Latipova");
});

Deno.test("ordinary names are unchanged (Latin, Uzbek apostrophes, Cyrillic)", () => {
  assertEquals(firstName("Shahlo Alikhanova"), "Shahlo");
  assertEquals(firstName("G'ulomjon"), "G'ulomjon");
  assertEquals(firstName("Oʻgʻiloy"), "Oʻgʻiloy");
  assertEquals(firstName("Дильноза"), "Дильноза");
  assertEquals(firstName("Anna-Maria"), "Anna-Maria");
});

Deno.test("emoji / other scripts / empty -> dropped, fallback Talaba", () => {
  assertEquals(firstName("🌸 Malika 🌸"), "Malika");
  assertEquals(firstName("🌸🌸"), "Talaba");
  assertEquals(firstName("محمد"), "Talaba");
  assertEquals(firstName(null), "Talaba");
  assertEquals(firstName("   "), "Talaba");
});
