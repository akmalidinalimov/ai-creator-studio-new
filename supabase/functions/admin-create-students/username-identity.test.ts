// Tests for the @username -> Telegram account resolution in front of admin-create-students' match/create. Run:
//   deno test supabase/functions/admin-create-students/username-identity.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  belongsToSomeoneElse,
  decideUsernameIdentity,
  knownTelegramId,
  type InboxIdentity,
  lookupUsernameIdentities,
  normUsername,
  usernameHeldElsewhere,
} from "./username-identity.ts";

const A = "9343a836-a805-4118-a2f7-573244a1c11d"; // Barno's real account (holds telegram_id 5254716648)
const B = "e9d6b783-81a8-4655-97c8-2085aec051aa"; // the username-only twin the engine created on 2026-12-01

// deno-lint-ignore no-explicit-any
function rpcClient(reply: { data?: any; error?: any; throws?: boolean }) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      if (reply.throws) return Promise.reject(new Error("network down"));
      return Promise.resolve({ data: reply.data ?? null, error: reply.error ?? null });
    },
  };
}

const barno: InboxIdentity = {
  username: "ai_barno", telegram_id: 5254716648, last_seen: "2026-12-03T07:21:51Z",
  holder_id: A, holder_username: "A_Barnoshka", holder_archived: false,
};
const map = (...xs: InboxIdentity[]) => new Map(xs.map((x) => [x.username, x]));

Deno.test("normUsername: '@AI_Barno ' / 'ai_barno' / '@@x' are compared the way webhook_inbox is", () => {
  assertEquals(normUsername("@AI_Barno "), "ai_barno");
  assertEquals(normUsername("ai_barno"), "ai_barno");
  assertEquals(normUsername("@@X_y"), "x_y");
  assertEquals(normUsername(undefined), "");
  assertEquals(normUsername(null), "");
});

Deno.test("THE BARNO CASE: @AI_Barno resolves to the account that still carries @A_Barnoshka -> reuse it, no twin", () => {
  const d = decideUsernameIdentity(undefined, "@AI_Barno", map(barno));
  assertEquals(d.kind, "reuse_holder");
  if (d.kind === "reuse_holder") {
    assertEquals(d.identity.holder_id, A);
    assertEquals(d.identity.holder_username, "A_Barnoshka");
  }
});

Deno.test("an explicit telegram_user_id in the row wins (the bot's auto-register): the lookup is not used", () => {
  assertEquals(decideUsernameIdentity(5254716648, "AI_Barno", map(barno)).kind, "none");
  assertEquals(decideUsernameIdentity(777, "AI_Barno", map(barno)).kind, "none");
});

Deno.test("no username, or a name the bot has not seen in 30 days -> today's path", () => {
  assertEquals(decideUsernameIdentity(undefined, "", map(barno)).kind, "none");
  assertEquals(decideUsernameIdentity(undefined, undefined, map(barno)).kind, "none");
  assertEquals(decideUsernameIdentity(undefined, "brand_new_teacher", map(barno)).kind, "none");
});

Deno.test("seen on Telegram but nobody holds the id (a newcomer) -> unheld: today's path (username match / create)", () => {
  const d = decideUsernameIdentity(undefined, "newbie", map({ ...barno, username: "newbie", holder_id: null, holder_username: null }));
  assertEquals(d.kind, "unheld");
});

Deno.test("the holder is archived -> refused (no revival, no twin)", () => {
  const d = decideUsernameIdentity(undefined, "AI_Barno", map({ ...barno, holder_archived: true }));
  assertEquals(d.kind, "holder_archived");
});

Deno.test("lookup: ONE rpc for the request, usernames normalised and de-duplicated, rows mapped", async () => {
  const c = rpcClient({
    data: [
      { username: "ai_barno", telegram_id: "5254716648", last_seen: "2026-12-03T07:21:51Z", holder_id: A, holder_username: "A_Barnoshka", holder_archived: false },
      { username: "newbie", telegram_id: 42, last_seen: null, holder_id: null, holder_username: null, holder_archived: null },
      { username: "", telegram_id: 1 },                       // junk rows are skipped
      { username: "bad", telegram_id: null },
    ],
  });
  const r = await lookupUsernameIdentities(c, ["@AI_Barno", "ai_barno", " Newbie ", "", undefined, null]);
  assertEquals(c.calls.length, 1);
  assertEquals(c.calls[0].fn, "resolve_telegram_usernames");
  assertEquals(c.calls[0].args, { p_usernames: ["ai_barno", "newbie"], p_days: 30 });
  assertEquals(r.error, null);
  assertEquals(r.byUsername.size, 2);
  assertEquals(r.byUsername.get("ai_barno")?.telegram_id, 5254716648);
  assertEquals(r.byUsername.get("ai_barno")?.holder_id, A);
  assertEquals(r.byUsername.get("newbie")?.holder_id, null);
  assertEquals(r.byUsername.get("newbie")?.holder_archived, false);
});

Deno.test("lookup: no usernames in the request -> no rpc at all", async () => {
  const c = rpcClient({ data: [] });
  const r = await lookupUsernameIdentities(c, [undefined, "", "  "]);
  assertEquals(c.calls.length, 0);
  assertEquals(r.error, null);
  assertEquals(r.byUsername.size, 0);
});

Deno.test("lookup: an rpc error or a throw is returned (the caller logs it), never thrown; decisions fall back to today's path", async () => {
  const e1 = await lookupUsernameIdentities(rpcClient({ error: { message: "function does not exist" } }), ["AI_Barno"]);
  assertEquals(e1.error, "function does not exist");
  assertEquals(decideUsernameIdentity(undefined, "AI_Barno", e1.byUsername).kind, "none");
  const e2 = await lookupUsernameIdentities(rpcClient({ throws: true }), ["AI_Barno"]);
  assertEquals(e2.error, "network down");
  assertEquals(e2.byUsername.size, 0);
});

// A fake PostgREST builder for the username-conflict read.
// deno-lint-ignore no-explicit-any
function profilesClient(rows: any[], opts: { throws?: boolean } = {}) {
  const seen: Record<string, unknown> = {};
  const builder = {
    select(_c: string) { return builder; },
    ilike(col: string, v: string) { seen.ilike = [col, v]; return builder; },
    neq(col: string, v: string) { seen.neq = [col, v]; return builder; },
    limit(n: number) {
      seen.limit = n;
      if (opts.throws) return Promise.reject(new Error("boom"));
      const [, like] = seen.ilike as [string, string];
      const needle = like.replace(/\\(.)/g, "$1").toLowerCase();
      const self = (seen.neq as [string, string])[1];
      return Promise.resolve({ data: rows.filter((r) => r.id !== self && String(r.telegram_username).toLowerCase() === needle), error: null });
    },
  };
  return { seen, from(t: string) { seen.table = t; return builder; } };
}

Deno.test("username conflict: the stale twin still holding @AI_Barno is found (case-insensitive, LIKE-escaped)", async () => {
  const c = profilesClient([{ id: B, telegram_username: "AI_Barno" }, { id: A, telegram_username: "A_Barnoshka" }]);
  assertEquals(await usernameHeldElsewhere(c, "@ai_barno", A), B);
  assertEquals(c.seen.table, "profiles");
  assertEquals(c.seen.ilike, ["telegram_username", "ai\\_barno"]);
  assertEquals(c.seen.neq, ["id", A]);
});

Deno.test("username conflict: free name, the profile's own name, or a failed read -> null (the write proceeds as before)", async () => {
  assertEquals(await usernameHeldElsewhere(profilesClient([]), "AI_Barno", A), null);
  assertEquals(await usernameHeldElsewhere(profilesClient([{ id: A, telegram_username: "AI_Barno" }]), "AI_Barno", A), null);
  assertEquals(await usernameHeldElsewhere(profilesClient([{ id: B, telegram_username: "AI_Barno" }], { throws: true }), "AI_Barno", A), null);
  assertEquals(await usernameHeldElsewhere(profilesClient([{ id: B, telegram_username: "AI_Barno" }]), "", A), null);
});

Deno.test("LIKE wildcard: 'a_ice1' does not match 'alice1' (the escaped needle is literal)", async () => {
  assertEquals(await usernameHeldElsewhere(profilesClient([{ id: B, telegram_username: "alice1" }]), "a_ice1", A), null);
});

Deno.test("knownTelegramId: explicit id wins; else the inbox account of an unheld @; else unknown", () => {
  const unheld = decideUsernameIdentity(undefined, "@new_teacher", map({ ...barno, username: "new_teacher", holder_id: null }));
  assertEquals(unheld.kind, "unheld");
  assertEquals(knownTelegramId(undefined, unheld), 5254716648);
  assertEquals(knownTelegramId(777, unheld), 777);
  assertEquals(knownTelegramId(undefined, { kind: "none" }), null);
  assertEquals(knownTelegramId(undefined, decideUsernameIdentity(undefined, "@ai_barno", map(barno))), null); // reuse_holder
});

Deno.test("belongsToSomeoneElse: a stale @/email match linked to ANOTHER Telegram account is refused", () => {
  assertEquals(belongsToSomeoneElse(5254716648, 111), true);       // the @'s previous owner
  assertEquals(belongsToSomeoneElse(5254716648, "111"), true);
  assertEquals(belongsToSomeoneElse(5254716648, 5254716648), false); // same person
  assertEquals(belongsToSomeoneElse(5254716648, "5254716648"), false);
  assertEquals(belongsToSomeoneElse(5254716648, null), false);     // username-only profile: may be the same person
  assertEquals(belongsToSomeoneElse(null, 111), false);            // nothing known: today's path
  assertEquals(belongsToSomeoneElse(5254716648, " "), false);
});
