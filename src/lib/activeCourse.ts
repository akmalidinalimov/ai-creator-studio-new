// The student's "active course" (owner, 2026-11-29: "students should be able to keep both of the courses and there
// should be a switch somewhere … drop down menu … easy to navigate through").
//
// A student's courses are their student_course_groups rows: the MAIN one (mirrors profiles.group_id) and any second
// course (an admin's "Kursga qo'shish", the auto-add, or the old course kept by a move — 20261201050203). A student with
// ONE course sees nothing new: activeCourseId is null and every page keeps its old "most active course" choice.
// With two or more, the TopNav dropdown picks one; the Dashboard's resume card, the Darslar page and the homework list
// follow it. The pick is remembered on this device (localStorage, per user); the default is the main course.
// Rating/leaderboards are NOT switched: the rating is kept per main group.
//
// Pure helpers only (unit-tested); the hook is src/hooks/useActiveCourse.ts.

export interface StudentCourse {
  id: string;
  title: string;
  isMain: boolean;
}

/** A student_course_groups row with its course embedded (null when the course is unpublished: RLS hides it). */
export interface StudentCourseRow {
  course_id: string;
  is_main: boolean;
  courses: { id?: string; title?: string | null } | null;
}

export const activeCourseStorageKey = (uid: string) => `student.activeCourse.${uid}`;

/** The window event every useActiveCourse() listens to, so the TopNav pick re-renders the page under it. */
export const ACTIVE_COURSE_EVENT = "aic:active-course";

/**
 * The courses the switcher offers: readable (published) ones only, the main course first, then by title. A course the
 * student cannot open on the website (unpublished) is left out, so the dropdown never leads to an empty page.
 */
export function studentCoursesFromRows(rows: readonly StudentCourseRow[]): StudentCourse[] {
  const seen = new Set<string>();
  const out: StudentCourse[] = [];
  for (const r of rows) {
    if (!r.courses || seen.has(r.course_id)) continue;
    seen.add(r.course_id);
    out.push({ id: r.course_id, title: (r.courses.title || "").trim() || "Kurs", isMain: r.is_main });
  }
  return out.sort((a, b) => (Number(b.isMain) - Number(a.isMain)) || a.title.localeCompare(b.title));
}

/**
 * The active course: null with fewer than two courses (nothing changes for a one-course student); otherwise the saved
 * pick when it is still one of their courses, else the main course, else the first.
 */
export function resolveActiveCourse(courses: readonly StudentCourse[], saved: string | null | undefined): string | null {
  if (courses.length < 2) return null;
  if (saved && courses.some((c) => c.id === saved)) return saved;
  return (courses.find((c) => c.isMain) ?? courses[0]).id;
}

/**
 * The rows of the active course when there are any, else all rows (the resume card / Darslar page: if the active course
 * has no readable row, the old "most active course" choice still applies instead of an empty page).
 */
export function preferActive<T>(rows: readonly T[], activeCourseId: string | null, courseOf: (r: T) => string | null | undefined): T[] {
  if (!activeCourseId) return rows.slice();
  const mine = rows.filter((r) => courseOf(r) === activeCourseId);
  return mine.length ? mine : rows.slice();
}

/** Strict filter (the homework list): only the active course's rows; everything when no course is active. */
export function onlyActive<T>(rows: readonly T[], activeCourseId: string | null, courseOf: (r: T) => string | null | undefined): T[] {
  return activeCourseId ? rows.filter((r) => courseOf(r) === activeCourseId) : rows.slice();
}
