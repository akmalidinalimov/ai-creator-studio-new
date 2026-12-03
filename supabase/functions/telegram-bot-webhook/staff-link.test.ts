// deno test supabase/functions/telegram-bot-webhook/staff-link.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { chatIdFromGroupUrl, decideStaffUsernameLink, type StaffLinkDeps } from "./staff-link.ts";

const TG = 5254716648;
const G1 = "https://t.me/c/4395060189/12", G2 = "https://t.me/c/3714608284/7";
function deps(roles: string[], urls: Array<string | null>, member: Record<string, boolean | null>) {
  const probed: string[] = [];
  const d: StaffLinkDeps = {
    roles: () => Promise.resolve(roles),
    teachingGroupUrls: () => Promise.resolve(urls),
    isMember: (c) => { probed.push(c); return Promise.resolve(c in member ? member[c] : false); },
  };
  return { d, probed };
}

Deno.test("chatIdFromGroupUrl", () => {
  assertEquals(chatIdFromGroupUrl(G1), "-1004395060189");
  assertEquals(chatIdFromGroupUrl("https://t.me/c/4395060189"), "-1004395060189");
  assertEquals(chatIdFromGroupUrl("https://t.me/+invite"), null);
  assertEquals(chatIdFromGroupUrl(null), null);
});

Deno.test("admin / superadmin profiles are never linked by username", async () => {
  for (const r of [["admin"], ["superadmin"], ["teacher", "admin"]]) {
    const { d, probed } = deps(r, [G1], { "-1004395060189": true });
    assertEquals((await decideStaffUsernameLink(d, TG)).kind, "refuse");
    assertEquals(probed.length, 0);
  }
});

Deno.test("students (and roleless) go to the general gate", async () => {
  assertEquals((await decideStaffUsernameLink(deps(["student"], [G1], {}).d, TG)).kind, "not_staff");
  assertEquals((await decideStaffUsernameLink(deps([], [], {}).d, TG)).kind, "not_staff");
});

Deno.test("teacher: linked only from the chat of a group they teach", async () => {
  const yes = await decideStaffUsernameLink(deps(["teacher"], [G1, G2], { "-1003714608284": true }).d, TG);
  assertEquals(yes, { kind: "allow", chat_id: "-1003714608284" });
  const no = await decideStaffUsernameLink(deps(["teacher"], [G1, G2], {}).d, TG);
  assertEquals(no, { kind: "refuse", reason: "not_in_teaching_chat", chats: ["-1004395060189", "-1003714608284"] });
});

Deno.test("teacher: an indeterminate probe fails closed (not cached as a 'no')", async () => {
  const r = await decideStaffUsernameLink(deps(["teacher"], [G1], { "-1004395060189": null }).d, TG);
  assertEquals(r.kind === "refuse" && r.reason, "indeterminate");
});

Deno.test("teacher with no verifiable teaching chat: the general member gate, never a free pass", async () => {
  const r = await decideStaffUsernameLink(deps(["teacher"], [null, "https://t.me/+abc"], {}).d, TG);
  assertEquals(r.kind, "general_gate");
});

Deno.test("duplicate chats are probed once", async () => {
  const { d, probed } = deps(["teacher"], [G1, "https://t.me/c/4395060189/99"], {});
  await decideStaffUsernameLink(d, TG);
  assertEquals(probed, ["-1004395060189"]);
});
