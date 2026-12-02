// Pins the "started the bot before joining the group" fix (start-join.ts): the shared onboarding decision, the
// chat_member JOIN leg (no profile + started → onboard; has profile → NO probe; staff → no onboard) and the
// 15-min reconciler (batching, the time budget, a Telegram storm stops the run, outcomes recorded).
// Run: deno test supabase/functions/telegram-bot-webhook/start-join.test.ts
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  type DueRow, handleJoinWithoutProfile, isJoinStatus, type JoinDeps, type Membership, onboardDecision,
  type OnboardOutcome, quietHour, type ReconcileDeps, recordStartRefused, runStartJoinReconcile, START_REFUSED_ACTION,
  type TgUser,
} from "./start-join.ts";
import { FakeDb } from "../_bot/testing/fake-db.ts";

Deno.test("refusal logging: one DB row per person per day, carrying the Telegram id; bad ids write nothing", async () => {
  const db = new FakeDb();
  assert(await recordStartRefused(db, 9100000001));
  assert(!(await recordStartRefused(db, 9100000001)), "a second refusal the same day is not written again");
  assert(await recordStartRefused(db, 9100000002));
  assert(!(await recordStartRefused(db, 0)));
  assert(!(await recordStartRefused(db, Number.NaN)));
  const rows = db.actions(START_REFUSED_ACTION);
  assertEquals(rows.map((r) => r.details.telegram_id), [9100000001, 9100000002]);
  assertEquals(START_REFUSED_ACTION, "bot_start_refused_not_member");
});

Deno.test("refusal logging: a fresh isolate still dedupes through the DB row", async () => {
  const db = new FakeDb({ admin_actions: [{
    id: "x", action: START_REFUSED_ACTION, created_at: new Date().toISOString(),
    details: { telegram_id: 9100000003, dedupe_key: "9100000003" },
  }] });
  assert(!(await recordStartRefused(db, 9100000003)));
  assertEquals(db.actions(START_REFUSED_ACTION).length, 1);
});

const G = { id: "9f8e7d6c-5b4a-4938-8271-605f4e3d2c1b", course_id: "a13b606e-11d3-47e5-a2ff-6815790f7311" };
const MEMBER: Membership = { member: true, staff: false, indeterminate: false, group: G };
const STAFF: Membership = { member: true, staff: true, indeterminate: false, group: G };
const NOT: Membership = { member: false, staff: false, indeterminate: false, group: null };
const STORM: Membership = { member: false, staff: false, indeterminate: true, group: null };

Deno.test("onboardDecision: register only a non-staff member with a group while auto-register is on", () => {
  assertEquals(onboardDecision(MEMBER, true), "register");
  assertEquals(onboardDecision(MEMBER, false), "guest");
  assertEquals(onboardDecision({ ...MEMBER!, group: null }, true), "guest");
  assertEquals(onboardDecision(STAFF, true), "staff");
  assertEquals(onboardDecision(NOT, true), "not_member");
  assertEquals(onboardDecision(STORM, true), "unknown");
  assertEquals(onboardDecision(null, true), "unknown");
});

Deno.test("isJoinStatus: member / admin / creator / restricted-but-member join; left / kicked do not", () => {
  for (const s of ["member", "administrator", "creator"]) assert(isJoinStatus(s));
  assert(isJoinStatus("restricted", true));
  assert(!isJoinStatus("restricted", false));
  assert(!isJoinStatus("left"));
  assert(!isJoinStatus("kicked"));
});

function joinDeps(o: { profile?: boolean; started?: boolean; m?: Membership; onboard?: OnboardOutcome } = {}) {
  const calls: string[] = [];
  const records: Array<[number, string, Record<string, unknown>]> = [];
  const deps: JoinDeps = {
    hasProfile: async (tg) => { calls.push(`hasProfile:${tg}`); return o.profile ?? false; },
    clearNegativeCache: async (tg) => { calls.push(`clear:${tg}`); },
    hasStartedBot: async (tg) => { calls.push(`started:${tg}`); return o.started ?? true; },
    probe: async (tg) => { calls.push(`probe:${tg}`); return o.m === undefined ? MEMBER : o.m; },
    onboard: async (u, _m) => { calls.push(`onboard:${u.id}`); return o.onboard ?? { status: "onboarded", delivered: true, userId: "u1" }; },
    record: async (tg, outcome, detail) => { records.push([tg, outcome, detail]); },
  };
  return { deps, calls, records };
}
const ZARNIGOR: TgUser = { id: 1955131771, username: "zarnigor_azzara", first_name: "Zarnigor", language_code: "uz" };

Deno.test("join: no profile + pressed Start before → cache cleared, probed, onboarded, recorded", async () => {
  const { deps, calls, records } = joinDeps();
  assertEquals(await handleJoinWithoutProfile(deps, ZARNIGOR, "member"), "onboarded");
  assertEquals(calls, ["hasProfile:1955131771", "clear:1955131771", "started:1955131771", "probe:1955131771", "onboard:1955131771"]);
  assertEquals(records, [[1955131771, "onboarded", { via: "join", delivered: true, user_id: "u1" }]]);
});

Deno.test("join: a user WITH a profile is never probed (CLAUDE.md member rule) and nothing is recorded", async () => {
  const { deps, calls, records } = joinDeps({ profile: true });
  assertEquals(await handleJoinWithoutProfile(deps, ZARNIGOR, "member"), "has_profile");
  assertEquals(calls, ["hasProfile:1955131771"]);
  assertEquals(records.length, 0);
});

Deno.test("join: promoted to administrator/creator → staff, no profile read, no probe, no onboarding", async () => {
  for (const st of ["administrator", "creator"]) {
    const { deps, calls } = joinDeps();
    assertEquals(await handleJoinWithoutProfile(deps, ZARNIGOR, st), "staff_join");
    assertEquals(calls, []);
  }
});

Deno.test("join: staff found by the probe (admin in another chat) → onboard decides staff, recorded, nobody registered", async () => {
  const { deps, records } = joinDeps({ m: STAFF, onboard: { status: "staff", delivered: false } });
  assertEquals(await handleJoinWithoutProfile(deps, ZARNIGOR, "member"), "staff");
  assertEquals(records[0][1], "staff");
});

Deno.test("join: never pressed Start → negative cache still cleared, but no probe and no DM", async () => {
  const { deps, calls, records } = joinDeps({ started: false });
  assertEquals(await handleJoinWithoutProfile(deps, ZARNIGOR, "member"), "never_started");
  assert(calls.includes("clear:1955131771"));
  assert(!calls.some((c) => c.startsWith("probe") || c.startsWith("onboard")));
  assertEquals(records.length, 0);
});

Deno.test("join: Telegram storm / not-yet-visible membership → recorded for the reconciler, no onboarding", async () => {
  const a = joinDeps({ m: STORM });
  assertEquals(await handleJoinWithoutProfile(a.deps, ZARNIGOR, "member"), "unknown");
  assertEquals(a.records[0][1], "unknown");
  assert(!a.calls.some((c) => c.startsWith("onboard")));
  const b = joinDeps({ m: NOT });
  assertEquals(await handleJoinWithoutProfile(b.deps, ZARNIGOR, "member"), "not_member");
  assertEquals(b.records[0][1], "not_member");
});

function reconcileDeps(rows: DueRow[], o: {
  profiles?: Set<number>; probe?: (tg: number) => Membership; onboard?: (u: TgUser) => OnboardOutcome; clockStep?: number; t0?: number;
} = {}) {
  let t = o.t0 ?? Date.UTC(2026, 11, 2, 8, 0); // 13:00 Tashkent — not quiet
  const probed: number[] = [];
  const onboarded: TgUser[] = [];
  const records: Array<[number, string, string]> = [];
  let beat: Record<string, unknown> | null = null;
  let dueArgs: [number, number] | null = null;
  const deps: ReconcileDeps = {
    due: async (limit, max) => { dueArgs = [limit, max]; return rows.slice(0, limit); },
    hasProfile: async (tg) => o.profiles?.has(tg) ?? false,
    probe: async (tg) => { probed.push(tg); return o.probe ? o.probe(tg) : NOT; },
    onboard: async (u) => { onboarded.push(u); return o.onboard ? o.onboard(u) : { status: "onboarded", delivered: true }; },
    record: async (tg, sig, outcome) => { records.push([tg, sig, outcome]); },
    heartbeat: async (s) => { beat = s; },
    now: () => { const v = t; t += o.clockStep ?? 1000; return v; },
  };
  return { deps, probed, onboarded, records, beat: () => beat, dueArgs: () => dueArgs };
}
const row = (tg: number, from: TgUser | null = null, attempts = 0): DueRow =>
  ({ telegram_id: tg, sig_at: "2026-12-01T16:10:13Z", attempts, from_user: from });

Deno.test("reconcile: members onboarded with their stored Telegram identity, non-members recorded, heartbeat written", async () => {
  const r = reconcileDeps([row(1955131771, ZARNIGOR), row(7470100625), row(6845640926)], {
    probe: (tg) => tg === 1955131771 ? MEMBER : NOT,
  });
  const out = await runStartJoinReconcile(r.deps);
  assertEquals(r.probed, [1955131771, 7470100625, 6845640926]);
  assertEquals(r.onboarded.map((u) => [u.id, u.username]), [[1955131771, "zarnigor_azzara"]]);
  assertEquals(r.records.map((x) => x[2]), ["onboarded", "not_member", "not_member"]);
  assertEquals([out.onboarded, out.delivered, out.not_member], [1, 1, 2]);
  assertEquals(r.beat()?.probed, 3);
});

Deno.test("reconcile: the batch bounds the due list and the probes; the attempt cap is passed to the due-list", async () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(1000 + i));
  const r = reconcileDeps(rows);
  const out = await runStartJoinReconcile(r.deps, { batch: 5, maxAttempts: 3 });
  assertEquals(r.dueArgs(), [5, 3]);
  assertEquals(r.probed.length, 5);
  assertEquals(out.due, 5);
  // the batch is clamped: never more than 25 people per run, never fewer than 1
  const r2 = reconcileDeps(rows);
  await runStartJoinReconcile(r2.deps, { batch: 500 });
  assertEquals(r2.dueArgs()?.[0], 25);
});

Deno.test("reconcile: an indeterminate probe stops the run; that one person gets a counted 'unknown' try (no starvation)", async () => {
  const r = reconcileDeps([row(1), row(2), row(3)], { probe: (tg) => tg === 2 ? STORM : NOT });
  const out = await runStartJoinReconcile(r.deps);
  assertEquals(out.stopped, "indeterminate");
  assertEquals(r.probed, [1, 2]);
  assertEquals(r.records.map((x) => [x[0], x[2]]), [[1, "not_member"], [2, "unknown"]]);
  assert(!r.onboarded.length);
});

Deno.test("reconcile: someone registered meanwhile is recorded has_profile and never probed", async () => {
  const r = reconcileDeps([row(1), row(2)], { profiles: new Set([1]) });
  await runStartJoinReconcile(r.deps);
  assertEquals(r.probed, [2]);
  assertEquals(r.records[0].slice(0), [1, "2026-12-01T16:10:13Z", "has_profile"]);
});

Deno.test("reconcile: the time budget stops the run", async () => {
  const r = reconcileDeps([row(1), row(2), row(3), row(4)], { clockStep: 25_000 });
  const out = await runStartJoinReconcile(r.deps, { budgetMs: 60_000 });
  assertEquals(out.stopped, "time_budget");
  assert(r.probed.length < 4);
});

Deno.test("reconcile: quiet hours (22:00–08:00 Tashkent) probe and DM nobody, but still heartbeat", async () => {
  const r = reconcileDeps([row(1955131771, ZARNIGOR)], { probe: () => MEMBER, t0: Date.UTC(2026, 11, 2, 18, 0) }); // 23:00
  const out = await runStartJoinReconcile(r.deps);
  assertEquals(out.quiet, true);
  assertEquals(r.probed.length, 0);
  assertEquals(r.dueArgs(), null);
  assert(r.beat() !== null);
  assert(quietHour(Date.UTC(2026, 11, 2, 2, 59)));   // 07:59 Tashkent
  assert(!quietHour(Date.UTC(2026, 11, 2, 3, 0)));   // 08:00 Tashkent
});

Deno.test("reconcile: staff and guests are counted apart from onboarded", async () => {
  const r = reconcileDeps([row(1), row(2)], {
    probe: () => MEMBER,
    onboard: (u) => u.id === 1 ? { status: "staff", delivered: false } : { status: "guest", delivered: true },
  });
  const out = await runStartJoinReconcile(r.deps);
  assertEquals([out.staff, out.guest, out.onboarded, out.delivered], [1, 1, 0, 1]);
  assertEquals(r.records.map((x) => x[2]), ["staff", "guest"]);
});
