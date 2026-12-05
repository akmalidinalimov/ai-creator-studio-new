// deno test supabase/functions/telegram-bot-webhook/gated-channel.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  classifyChatMember, gateFor, type GatedDeps, missingUpdates, onJoinRequest, onSelfJoin, parseConfig, recheck,
  type TgResult, withRequiredUpdates,
} from "./gated-channel.ts";

const MONTAJ = -1005865557122, CH7 = -1003974685645, CS = -1004450754958;
const cfg = parseConfig({ enabled: true, channels: [{ chat_id: MONTAJ, title: "CLAUDE MONTAJ", allow_from: [CH7, CS] }] });
const gate = gateFor(cfg, MONTAJ)!;

function fakeDeps(member: Record<number, TgResult>, extra: Record<string, TgResult> = {}) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const rows: Array<Record<string, unknown>> = [];
  const health: Array<[string, Record<string, unknown>]> = [];
  const deps: GatedDeps = {
    tg: (method, body) => {
      calls.push([method, body]);
      if (method === "getChatMember") return Promise.resolve(member[Number(body.chat_id)] ?? { ok: true, result: { status: "left" } });
      return Promise.resolve(extra[method] ?? { ok: true, result: true });
    },
    record: (r) => { rows.push(r as never); return Promise.resolve(); },
    health: (a, d) => { health.push([a, d]); return Promise.resolve(); },
  };
  return { deps, calls, rows, health };
}
const IN = { ok: true, result: { status: "member" } } as TgResult;

Deno.test("config: disabled or unknown chat = no gate", () => {
  assertEquals(gateFor(parseConfig({ enabled: false, channels: [{ chat_id: MONTAJ, allow_from: [CH7] }] }), MONTAJ), null);
  assertEquals(gateFor(cfg, -100123), null);
  assertEquals(gate.allow_from, [CH7, CS]);
});

Deno.test("join request from a 7.0 DARSLIKLAR member is approved", async () => {
  const f = fakeDeps({ [CH7]: IN });
  assertEquals(await onJoinRequest(f.deps, gate, { from: { id: 42, username: "ali" } }), "approved");
  assertEquals(f.calls.map((c) => c[0]), ["getChatMember", "approveChatJoinRequest"]);
  assertEquals(f.rows[0].state, "approved");
  assertEquals(f.rows[0].allowed_via, CH7);
});

Deno.test("join request from a Claude Studio member is approved", async () => {
  const f = fakeDeps({ [CS]: IN });
  assertEquals(await onJoinRequest(f.deps, gate, { from: { id: 43 } }), "approved");
});

Deno.test("join request from a non-member stays pending — never declined", async () => {
  const f = fakeDeps({});
  assertEquals(await onJoinRequest(f.deps, gate, { from: { id: 44 } }), "pending");
  assertEquals(f.calls.some((c) => c[0] === "declineChatJoinRequest" || c[0] === "approveChatJoinRequest"), false);
  assertEquals(f.rows[0].state, "pending");
});

Deno.test("membership unknown (API error) keeps the request pending for the reconciler", async () => {
  const f = fakeDeps({ [CH7]: { ok: false, description: "Too Many Requests" } });
  assertEquals(await onJoinRequest(f.deps, gate, { from: { id: 45 } }), "pending");
  assertEquals(f.rows[0].error, "membership unknown");
});

Deno.test("approve failure is DB-visible and the row stays pending", async () => {
  const f = fakeDeps({ [CH7]: IN }, { approveChatJoinRequest: { ok: false, description: "Bad Request: CHAT_ADMIN_REQUIRED" } });
  assertEquals(await onJoinRequest(f.deps, gate, { from: { id: 46 } }), "pending");
  assertEquals(f.health[0][0], "gated_channel_failed");
});

Deno.test("chat_member classification", () => {
  const u = { id: 7 };
  assertEquals(classifyChatMember({ from: u, old_chat_member: { status: "left" }, new_chat_member: { status: "member", user: u } }), "self_join");
  assertEquals(classifyChatMember({ from: u, via_join_request: true, old_chat_member: { status: "left" }, new_chat_member: { status: "member", user: u } }), "admitted");
  assertEquals(classifyChatMember({ from: { id: 1 }, old_chat_member: { status: "left" }, new_chat_member: { status: "member", user: u } }), "admitted");
  assertEquals(classifyChatMember({ from: u, old_chat_member: { status: "member" }, new_chat_member: { status: "left", user: u } }), "left");
  assertEquals(classifyChatMember({ from: u, old_chat_member: { status: "left" }, new_chat_member: { status: "member", user: { id: 9, is_bot: true } } }), "other");
});

Deno.test("self-join by a non-member: removed (ban + unban, so a later request is possible)", async () => {
  const f = fakeDeps({});
  assertEquals(await onSelfJoin(f.deps, gate, { id: 50 }), "removed");
  assertEquals(f.calls.filter((c) => c[0] !== "getChatMember").map((c) => c[0]), ["banChatMember", "unbanChatMember"]);
  assertEquals(f.calls.find((c) => c[0] === "unbanChatMember")![1].only_if_banned, true);
});

Deno.test("self-join by a member is kept; unknown is never removed", async () => {
  assertEquals(await onSelfJoin(fakeDeps({ [CS]: IN }).deps, gate, { id: 51 }), "allowed");
  const f = fakeDeps({ [CH7]: { ok: false, description: "Internal Server Error" } });
  assertEquals(await onSelfJoin(f.deps, gate, { id: 52 }), "unverified");
  assertEquals(f.calls.some((c) => c[0] === "banChatMember"), false);
});

Deno.test("'user not found' is UNKNOWN, never a reason to remove", async () => {
  const f = fakeDeps({ [CH7]: { ok: false, description: "Bad Request: user not found" } });
  assertEquals(await onSelfJoin(f.deps, gate, { id: 53 }), "unverified");
  assertEquals(f.calls.some((c) => c[0] === "banChatMember"), false);
});

Deno.test("a non-string invite_link in the config is ignored", () => {
  const c = parseConfig({ channels: [{ chat_id: MONTAJ, allow_from: [CH7], invite_link: 5 }] });
  assertEquals(c.channels[0].invite_link, null);
});

Deno.test("reconcile: a pending request is approved once the person joins a DARSLIKLAR channel", async () => {
  const f = fakeDeps({ [CH7]: IN });
  assertEquals(await recheck(f.deps, gate, { telegram_id: 60, username: null, kind: "request" }), "approved");
});

Deno.test("reconcile: an unverified direct joiner who already left is closed as gone", async () => {
  const f = fakeDeps({ [MONTAJ]: { ok: true, result: { status: "left" } } });
  const gateOn = { ...gate, remove_non_members: true }; // only a channel that opted into removal re-checks direct joins
  assertEquals(await recheck(f.deps, gateOn, { telegram_id: 61, username: null, kind: "direct" }), "gone");
});

Deno.test("allowed_updates: adds chat_join_request + chat_member without dropping anything", () => {
  assertEquals(missingUpdates(["message", "chat_member"]), ["chat_join_request"]);
  assertEquals(missingUpdates(undefined), ["chat_join_request", "chat_member"]);
  const merged = withRequiredUpdates(["message", "callback_query", "chat_member", "my_chat_member", "message_reaction"]);
  assertEquals(merged.includes("message_reaction") && merged.includes("chat_join_request") && merged.includes("callback_query"), true);
  assertEquals(withRequiredUpdates([]).includes("message"), true);
});

Deno.test("removal is OFF by default: config without remove_non_members never removes", () => {
  assertEquals(gate.remove_non_members, false);
  const on = parseConfig({ channels: [{ chat_id: MONTAJ, allow_from: [CH7], remove_non_members: true }] });
  assertEquals(on.channels[0].remove_non_members, true);
});

Deno.test("reconcile with removal off: a direct joiner row is left alone (no Telegram calls)", async () => {
  const f = fakeDeps({});
  assertEquals(await recheck(f.deps, gate, { telegram_id: 70, username: null, kind: "direct" }), null);
  assertEquals(f.calls.length, 0);
});
