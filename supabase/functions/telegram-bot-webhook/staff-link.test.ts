// deno test supabase/functions/telegram-bot-webhook/staff-link.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isStaffProfile, linkedOne } from "./staff-link.ts";

Deno.test("staff profiles (teacher/admin/superadmin, alone or with student) are never linked by @username", () => {
  for (const r of [["teacher"], ["admin"], ["superadmin"], ["student", "teacher"], ["teacher", "admin"]]) {
    assertEquals(isStaffProfile(r), true, r.join(","));
  }
});

Deno.test("students and roleless profiles go to the member gate", () => {
  assertEquals(isStaffProfile(["student"]), false);
  assertEquals(isStaffProfile([]), false);
});

Deno.test("a guarded link counts only when exactly one row changed (race loser gets no session)", () => {
  assertEquals(linkedOne([{ id: "x" }], null), true);
  assertEquals(linkedOne([], null), false);
  assertEquals(linkedOne(null, null), false);
  assertEquals(linkedOne([{ id: "x" }], { message: "boom" }), false);
});
