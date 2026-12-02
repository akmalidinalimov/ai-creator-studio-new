import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { effectiveModuleLimit, effectiveModuleLimitOf } from "./module-limit.ts";

Deno.test("an unlimited tier stays unlimited, whatever was earned (never a bare Math.max)", () => {
  assertEquals(effectiveModuleLimit(null, 9), null);
  assertEquals(effectiveModuleLimit(undefined, 3), null);
  assertEquals(effectiveModuleLimit(null, null), null);
});

Deno.test("a limited tier: the larger of the tier limit and the modules earned", () => {
  assertEquals(effectiveModuleLimit(4, null), 4);
  assertEquals(effectiveModuleLimit(4, 2), 4); // the owner raised the tier past what was earned
  assertEquals(effectiveModuleLimit(4, 5), 5); // module 5 earned by finishing module 4
  assertEquals(effectiveModuleLimit(1, undefined), 1);
});

Deno.test("reads an enrollments row (unlocked_through + course_tiers(module_limit)); a missing row = no clamp", () => {
  assertEquals(effectiveModuleLimitOf({ unlocked_through: 5, course_tiers: { module_limit: 4 } }), 5);
  assertEquals(effectiveModuleLimitOf({ unlocked_through: null, course_tiers: { module_limit: 4 } }), 4);
  assertEquals(effectiveModuleLimitOf({ unlocked_through: 7, course_tiers: null }), null);
  assertEquals(effectiveModuleLimitOf(null), null);
});
