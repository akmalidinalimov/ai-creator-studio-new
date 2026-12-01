import { describe, it, expect } from "vitest";
import { onlyActive, preferActive, resolveActiveCourse, studentCoursesFromRows, type StudentCourseRow } from "./activeCourse";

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
