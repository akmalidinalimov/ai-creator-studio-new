import { describe, expect, it } from "vitest";
import { escapeLike, parseTeacherInput, pickTeacher } from "./teacherLookup";

const rows = [
  { id: "a", telegram_id: 5254716648, telegram_username: "AI_Barno", name: "Barno" },
  { id: "b", telegram_id: null, telegram_username: "new_teacher", name: "Yangi" },
  { id: "c", telegram_id: 1, telegram_username: "dup", name: "X" },
  { id: "d", telegram_id: 2, telegram_username: "DUP", name: "Y" },
];

describe("teacher lookup (group editor)", () => {
  it("parses id vs @username", () => {
    expect(parseTeacherInput(" 5254716648 ")).toEqual({ kind: "telegram_id", id: 5254716648 });
    expect(parseTeacherInput("@AI_Barno")).toEqual({ kind: "username", username: "ai_barno" });
    expect(parseTeacherInput("  ")).toBeNull();
  });
  it("matches @username case-insensitively and returns the person", () => {
    expect(pickTeacher(rows, { kind: "username", username: "ai_barno" })).toEqual({ ok: true, id: "a", name: "Barno" });
  });
  it("refuses a profile with no Telegram link (the bot can never sign it in as staff)", () => {
    expect(pickTeacher(rows, { kind: "username", username: "new_teacher" })).toEqual({ ok: false, reason: "not_linked" });
  });
  it("refuses an ambiguous @ and an unknown one", () => {
    expect(pickTeacher(rows, { kind: "username", username: "dup" })).toEqual({ ok: false, reason: "ambiguous" });
    expect(pickTeacher(rows, { kind: "username", username: "nobody" })).toEqual({ ok: false, reason: "not_found" });
  });
  it("finds by Telegram id", () => {
    expect(pickTeacher(rows, { kind: "telegram_id", id: 2 })).toEqual({ ok: true, id: "d", name: "Y" });
  });
  it("escapes LIKE metacharacters", () => {
    // input: a_b%c\   expected: a\_b\%c\\
    expect(escapeLike("a_b%c\\")).toBe("a\\_b\\%c\\\\");
  });
});
