// The modules a student may open in one course — the SAME rule as SQL public.effective_module_limit()
// (20261202175500) and src/lib/nextLesson.ts effectiveModuleLimit():
//   the tier's module_limit (NULL = every module), raised by enrollments.unlocked_through — the modules the student
//   opened by watching every lesson of the module before (course_tiers.auto_unlock_next).
// Never a bare Math.max: an unlimited tier (null) must stay unlimited.

/** Columns to select from `enrollments` so effectiveModuleLimitOf() can read a row. */
export const ENROLLMENT_LIMIT_SELECT = "unlocked_through, course_tiers(module_limit)";

export function effectiveModuleLimit(tierLimit: unknown, unlockedThrough: unknown): number | null {
  if (typeof tierLimit !== "number") return null;
  return typeof unlockedThrough === "number" ? Math.max(tierLimit, unlockedThrough) : tierLimit;
}

/** The effective limit of an enrollments row selected with ENROLLMENT_LIMIT_SELECT (null row = no clamp). */
export function effectiveModuleLimitOf(row: unknown): number | null {
  const r = row as { unlocked_through?: unknown; course_tiers?: { module_limit?: unknown } | null } | null | undefined;
  return effectiveModuleLimit(r?.course_tiers?.module_limit, r?.unlocked_through);
}
