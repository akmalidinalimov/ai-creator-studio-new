// "Started the bot before joining the group, never onboarded" (2026-12-02, @zarnigor_azzara).
//
// A person who presses /start BEFORE they are in any active-course chat is correctly refused (nmNotMember, the
// membership gate). When they join the group a few minutes later nothing used to onboard them: the chat_member
// handler only acts on REGISTERED users, and the refusal wrote no DB row. 14 people in one week pressed /start and
// still had no profile.
//
// Two legs, one engine (index.ts onboardMemberWithoutAccount, the same function the DM /start path uses):
//   * instant  — a chat_member JOIN of someone WITHOUT a profile who has pressed Start before (handleJoinWithoutProfile)
//   * reconcile — every 15 min, independent of join updates (a join update can be missed): re-probe the refused /
//                 historical /start senders in small bounded batches with a per-person attempt cap (runStartJoinReconcile)
// Every outcome is recorded (bot_start_join_record → bot_start_join_probes); the detector is bot_start_join_watchdog().
//
// The CLAUDE.md member rule still holds: the expensive getChatMember sweep runs ONLY for users WITHOUT a profile.
// Pure except for the injected I/O, so start-join.test.ts runs it with fakes.

import { logHealthOnce } from "../_shared/edge.ts";

/** admin_actions action of a DM refusal (nmNotMember). The reconciler's due-list and the watchdog read it. */
export const START_REFUSED_ACTION = "bot_start_refused_not_member";

/**
 * Make an nmNotMember refusal DB-visible. One row per person per Tashkent day (logHealthOnce dedupe key = the
 * Telegram id), so repeated taps cannot flood admin_actions; the reconciler takes the latest /start from
 * webhook_inbox anyway. Best-effort: never throws, never blocks the reply.
 */
export async function recordStartRefused(admin: unknown, tgId: number): Promise<boolean> {
  if (!Number.isSafeInteger(tgId) || tgId <= 0) return false;
  return await logHealthOnce(admin, START_REFUSED_ACTION, String(tgId), { telegram_id: tgId },
    { source: "telegram-bot-webhook" });
}

export type Membership = {
  member: boolean;
  staff: boolean;
  indeterminate?: boolean;
  group: { id: string; course_id: string } | null;
} | null;

/** What the shared engine should do with this membership answer. null / indeterminate = Telegram storm, unknown. */
export type OnboardDecision = "register" | "guest" | "staff" | "not_member" | "unknown";

export function onboardDecision(m: Membership, autoRegister: boolean): OnboardDecision {
  if (!m || m.indeterminate) return "unknown";
  if (!m.member) return "not_member";
  if (m.staff) return "staff";                    // U4: staff are never auto-registered as students
  if (!m.group || !autoRegister) return "guest";  // a member the bot gives no account to waits for sales
  return "register";
}

/** Result of the shared onboarding engine. */
export type OnboardOutcome = {
  status: "onboarded" | "guest" | "staff";
  delivered: boolean;      // the DM went out (Telegram accepted it)
  userId?: string | null;
};

export type TgUser = { id: number; username?: string; first_name?: string; last_name?: string; language_code?: string; is_bot?: boolean };

/** The recorded outcomes (bot_start_join_probes.last_outcome; the SQL CHECK lists the same set). */
export type ProbeOutcome = "onboarded" | "guest" | "staff" | "not_member" | "unknown" | "has_profile";

export interface JoinDeps {
  hasProfile(tgId: number): Promise<boolean>;
  clearNegativeCache(tgId: number): Promise<void>;
  /** A private update from them is in webhook_inbox: they pressed Start, so the bot may DM them. */
  hasStartedBot(tgId: number): Promise<boolean>;
  /** resolveMembershipGroup — uncached, every active-course chat. */
  probe(tgId: number): Promise<Membership>;
  onboard(user: TgUser, m: Membership): Promise<OnboardOutcome>;
  record(tgId: number, outcome: ProbeOutcome, detail: Record<string, unknown>): Promise<void>;
}

export type JoinResult =
  | "staff_join" | "has_profile" | "never_started" | "unknown" | "not_member"
  | "onboarded" | "guest" | "staff";

/** A chat_member status that means "is in the chat now". */
export function isJoinStatus(status: unknown, isMember?: unknown): boolean {
  return status === "member" || status === "administrator" || status === "creator" ||
    (status === "restricted" && isMember === true);
}

/**
 * The instant leg: someone JOINED an active-course chat (the caller already filtered bots and non-joins).
 * Order matters: the profile check comes BEFORE any probe — a registered user never pays for a getChatMember sweep.
 */
export async function handleJoinWithoutProfile(deps: JoinDeps, user: TgUser, status: string): Promise<JoinResult> {
  // made an admin of the chat = staff; never onboarded as a student (the engine's U4 rule), and no probe needed
  if (status === "administrator" || status === "creator") return "staff_join";
  if (await deps.hasProfile(user.id)) return "has_profile";
  // a stale "not a member" answer must not outlive the join (the 3-min negative cache would refuse a /start now)
  await deps.clearNegativeCache(user.id);
  // never pressed Start: the bot cannot DM them, and their first /start onboards them through the normal path
  if (!(await deps.hasStartedBot(user.id))) return "never_started";
  const m = await deps.probe(user.id);
  const d = onboardDecision(m, true);
  if (d === "unknown") {
    await deps.record(user.id, "unknown", { via: "join" });   // the reconciler retries
    return "unknown";
  }
  if (d === "not_member") {
    // getChatMember can lag the join update by a moment; the reconciler re-probes them
    await deps.record(user.id, "not_member", { via: "join" });
    return "not_member";
  }
  const out = await deps.onboard(user, m);
  await deps.record(user.id, out.status, { via: "join", delivered: out.delivered, user_id: out.userId ?? null });
  return out.status;
}

export type DueRow = { telegram_id: number; sig_at: string; attempts: number; from_user: TgUser | null };

export interface ReconcileDeps {
  due(limit: number, maxAttempts: number): Promise<DueRow[]>;
  hasProfile(tgId: number): Promise<boolean>;
  probe(tgId: number): Promise<Membership>;
  onboard(user: TgUser, m: Membership): Promise<OnboardOutcome>;
  record(tgId: number, sigAt: string, outcome: ProbeOutcome, detail: Record<string, unknown>): Promise<void>;
  heartbeat(summary: Record<string, unknown>): Promise<void>;
  now(): number;
}

// budget: under the cron's 60 s ops_net_post timeout (a slow run is cut short, the next run continues)
export const RECONCILE_DEFAULTS = { batch: 8, maxAttempts: 12, budgetMs: 45_000 };

/** No unprompted student DMs 22:00–08:00 Tashkent (UTC+5) — the same rule as course-membership-check. */
export function quietHour(nowMs: number): boolean {
  const h = new Date(nowMs + 5 * 3_600_000).getUTCHours();
  return h >= 22 || h < 8;
}

/**
 * The reconciler leg. Bounded three ways: `batch` people per run (each probe is one getChatMember per active-course
 * chat, ~7–16 calls), a wall-clock budget, and the per-person attempt cap the SQL due-list enforces. An indeterminate
 * probe (every chat errored: a 429 storm, or one account Telegram cannot answer for, e.g. deleted) stops the run, and
 * that ONE person is recorded 'unknown' — a counted try, so they rotate to the back and hit the cap instead of
 * sorting first forever and starving everyone behind them; a real storm costs one try per run.
 */
export async function runStartJoinReconcile(
  deps: ReconcileDeps,
  opts: Partial<typeof RECONCILE_DEFAULTS> = {},
): Promise<Record<string, unknown>> {
  const batch = Math.min(Math.max(Math.floor(opts.batch ?? RECONCILE_DEFAULTS.batch), 1), 25);
  const maxAttempts = Math.min(Math.max(Math.floor(opts.maxAttempts ?? RECONCILE_DEFAULTS.maxAttempts), 1), 50);
  const budgetMs = opts.budgetMs ?? RECONCILE_DEFAULTS.budgetMs;
  const started = deps.now();
  const out = {
    due: 0, probed: 0, onboarded: 0, delivered: 0, guest: 0, staff: 0, not_member: 0, has_profile: 0,
    stopped: null as string | null, quiet: quietHour(started), batch, max_attempts: maxAttempts,
  };
  if (out.quiet) {
    await deps.heartbeat(out);
    return out;
  }
  const rows = await deps.due(batch, maxAttempts);
  out.due = rows.length;
  for (const r of rows.slice(0, batch)) {
    if (deps.now() - started > budgetMs) { out.stopped = "time_budget"; break; }
    const tg = Number(r.telegram_id);
    if (!Number.isSafeInteger(tg) || tg <= 0) continue;
    // registered meanwhile (in-topic auto-register, a later /start, sales): done, and never probed
    if (await deps.hasProfile(tg)) {
      out.has_profile++;
      await deps.record(tg, r.sig_at, "has_profile", { via: "reconcile" });
      continue;
    }
    const m = await deps.probe(tg);
    out.probed++;
    const d = onboardDecision(m, true);
    if (d === "unknown") {
      out.stopped = "indeterminate";
      await deps.record(tg, r.sig_at, "unknown", { via: "reconcile", attempt: (r.attempts ?? 0) + 1 });
      break;
    }
    if (d === "not_member") {
      out.not_member++;
      await deps.record(tg, r.sig_at, "not_member", { via: "reconcile", attempt: (r.attempts ?? 0) + 1 });
      continue;
    }
    const user: TgUser = { ...(r.from_user ?? {}), id: tg };
    const res = await deps.onboard(user, m);
    if (res.status === "onboarded") out.onboarded++;
    else if (res.status === "staff") out.staff++;
    else out.guest++;
    if (res.delivered) out.delivered++;
    await deps.record(tg, r.sig_at, res.status, { via: "reconcile", delivered: res.delivered, user_id: res.userId ?? null });
  }
  await deps.heartbeat(out);
  return out;
}
