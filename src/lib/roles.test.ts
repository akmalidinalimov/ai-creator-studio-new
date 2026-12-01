import { describe, it, expect, beforeEach } from "vitest";
import { effectiveRole, isDualRole, resolveRole } from "./roles";
import { appModeKey, modeHome, readAppMode, writeAppMode } from "./appMode";

describe("isDualRole", () => {
  it("teacher + student (no admin) is dual", () => {
    expect(isDualRole(["student", "teacher"])).toBe(true);
    expect(isDualRole(["teacher", "student"])).toBe(true);
  });
  it("a single role is not dual", () => {
    expect(isDualRole(["student"])).toBe(false);
    expect(isDualRole(["teacher"])).toBe(false);
    expect(isDualRole([])).toBe(false);
    expect(isDualRole(null)).toBe(false);
    expect(isDualRole(undefined)).toBe(false);
  });
  it("admins and superadmins are never dual, whatever else they hold", () => {
    expect(isDualRole(["admin", "teacher", "student"])).toBe(false);
    expect(isDualRole(["superadmin", "teacher", "student"])).toBe(false);
  });
});

describe("effectiveRole", () => {
  it("a dual user follows the mode; the default is teacher", () => {
    const dual = ["student", "teacher"];
    expect(effectiveRole(dual, "student")).toBe("student");
    expect(effectiveRole(dual, "teacher")).toBe("teacher");
    expect(effectiveRole(dual, null)).toBe("teacher");
    expect(effectiveRole(dual, undefined)).toBe("teacher");
  });
  it("everyone else ignores the mode (same as resolveRole)", () => {
    const cases: string[][] = [[], ["student"], ["teacher"], ["admin"], ["superadmin"], ["admin", "teacher", "student"], ["superadmin", "student"]];
    for (const roles of cases) {
      for (const mode of ["student", "teacher", null] as const) {
        expect(effectiveRole(roles, mode)).toBe(resolveRole(roles));
      }
    }
    expect(effectiveRole(null, "student")).toBeNull();
  });
  it("a plain teacher stays a teacher even with a stored student mode", () => {
    expect(effectiveRole(["teacher"], "student")).toBe("teacher");
  });
  it("an admin who is also teacher+student stays admin in student mode", () => {
    expect(effectiveRole(["admin", "teacher", "student"], "student")).toBe("admin");
  });
});

describe("appMode storage", () => {
  beforeEach(() => window.localStorage.clear());
  it("defaults to teacher when nothing is stored or no user", () => {
    expect(readAppMode("u1")).toBe("teacher");
    expect(readAppMode(null)).toBe("teacher");
  });
  it("round-trips per user", () => {
    writeAppMode("u1", "student");
    expect(window.localStorage.getItem(appModeKey("u1"))).toBe("student");
    expect(readAppMode("u1")).toBe("student");
    expect(readAppMode("u2")).toBe("teacher");
    writeAppMode("u1", "teacher");
    expect(readAppMode("u1")).toBe("teacher");
  });
  it("an unknown stored value reads as teacher", () => {
    window.localStorage.setItem(appModeKey("u1"), "admin");
    expect(readAppMode("u1")).toBe("teacher");
  });
});

describe("modeHome", () => {
  it("student mode always starts at the student dashboard", () => {
    expect(modeHome("student", true)).toBe("/dashboard");
    expect(modeHome("student", false)).toBe("/dashboard");
  });
  it("teacher mode starts at the teacher Mini App inside Telegram, the panel on the web", () => {
    expect(modeHome("teacher", true)).toBe("/tg/teacher");
    expect(modeHome("teacher", false)).toBe("/admin/dashboard");
  });
});
