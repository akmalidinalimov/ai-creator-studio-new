import { describe, it, expect } from "vitest";
import { chooseCourse, onlyActive, preferActive, resolveActiveCourse, studentCoursesFromRows, type StudentCourseRow } from "./activeCourse";

const rows: StudentCourseRow[] = [
  { course_id: "cs", is_main: false, courses: { id: "cs", title: "CLAUDE STUDIO" } },
  { course_id: "c7", is_main: true, courses: { id: "c7", title: "AI CREATORS CHALLENGE 7.0" } },
  { course_id: "c6", is_main: false, courses: null }, // unpublished: RLS hides the course
];

describe("studentCoursesFromRows", () => {
  it("main first, unpublished left out", () => {
    expect(studentCoursesFromRows(rows)).toEqual([
      { id: "c7", title: "AI CREATORS CHALLENGE 7.0", isMain: true },
      { id: "cs", title: "CLAUDE STUDIO", isMain: false },
    ]);
  });
});

describe("resolveActiveCourse", () => {
  const cs = studentCoursesFromRows(rows);
  it("one course (or none): no active course, pages keep their old choice", () => {
    expect(resolveActiveCourse(cs.slice(0, 1), "c7")).toBeNull();
    expect(resolveActiveCourse([], null)).toBeNull();
  });
  it("the saved pick wins while it is still one of the courses; else the main course", () => {
    expect(resolveActiveCourse(cs, "cs")).toBe("cs");
    expect(resolveActiveCourse(cs, "gone")).toBe("c7");
    expect(resolveActiveCourse(cs, null)).toBe("c7");
  });
});

describe("filters", () => {
  const items = [{ c: "c7" }, { c: "cs" }, { c: null }];
  it("preferActive falls back to everything when the active course has no row", () => {
    expect(preferActive(items, "cs", (i) => i.c)).toEqual([{ c: "cs" }]);
    expect(preferActive(items, "zz", (i) => i.c)).toEqual(items);
    expect(preferActive(items, null, (i) => i.c)).toEqual(items);
  });
  it("onlyActive is strict", () => {
    expect(onlyActive(items, "zz", (i) => i.c)).toEqual([]);
    expect(onlyActive(items, null, (i) => i.c)).toEqual(items);
  });
});

describe("chooseCourse (Darslar / Kursim — owner 2026-12-01: it showed AI CREATORS 5.0)", () => {
  const rows = [
    { id: "c5", published: false, active: 9 }, // old course, most recently active (an admin/teacher can read it)
    { id: "c7", published: true, active: 1 },
    { id: "cs", published: true, active: 5 },
  ];
  const mostActive = (pool: typeof rows) => pool.slice().sort((a, b) => b.active - a.active)[0];
  it("the linked course wins, even an unpublished one the user is enrolled in", () => {
    expect(chooseCourse(rows, { requested: "C7" }, mostActive)?.id).toBe("c7");
    expect(chooseCourse(rows, { requested: "c5" }, mostActive)?.id).toBe("c5");
  });
  it("then the switcher's pick, then the main course", () => {
    expect(chooseCourse(rows, { active: "cs", main: "c7" }, mostActive)?.id).toBe("cs");
    expect(chooseCourse(rows, { main: "c7" }, mostActive)?.id).toBe("c7");
  });
  it("an old (unpublished) course is never the default, even when it was the most active", () => {
    expect(chooseCourse(rows, {}, mostActive)?.id).toBe("cs");
    expect(chooseCourse(rows, { main: "c5" }, mostActive)?.id).toBe("cs");
    expect(chooseCourse([rows[0]], {}, mostActive)).toBeNull();
  });
  it("a link to a course the user is not enrolled in falls back to the normal rule", () => {
    expect(chooseCourse(rows, { requested: "c8", main: "c7" }, mostActive)?.id).toBe("c7");
  });
});
