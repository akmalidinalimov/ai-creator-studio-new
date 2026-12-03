// Resolve an @username to the Telegram account behind it BEFORE matching or creating a profile (unit-tested).
//
// Why this exists (2026-12-03, the Barno twin): an admin added the teacher @AI_Barno to «AC CHALLENGE 7.0 | 3-GURUH».
// This engine matched profiles by telegram_username only; Barno's real account (telegram_id 5254716648, the one the bot
// loads) still carried her OLD name @A_Barnoshka — she had renamed herself 2 days earlier — so the engine created a
// second, username-only account and made IT the group's teacher. The bot resolves people by telegram_id, so it told
// her she taught nothing, and the twin could never be linked (the real account already held the id). Usernames
// change; telegram_id does not.
//
// The fix: every @username of a request is looked up in webhook_inbox (resolve_telegram_usernames, migration
// 20261203080703): the Telegram user who most recently sent us an update under that name (last 30 days) and the
// profile holding that telegram_id. If one exists, THAT profile is the person: the row is applied to it (role,
// group, account type) and its telegram_username is updated, instead of a twin being created. Each such decision is
// written to admin_actions ('username_identity_reused' / 'username_identity_refused').
//
// Rules:
//   * an explicit telegram_user_id in the row wins (the bot's own auto-register sends one): no lookup is used;
//   * the holder is archived -> the row is REFUSED: reviving an archived account, or creating its twin, are both
//     a human decision;
//   * the name was seen but nobody holds the id -> today's behaviour (username match / create);
//   * the lookup itself fails -> today's behaviour, and a DB-visible platform_error_log row (graceful is not silent).

import { likeEscape } from "../_shared/username.ts";

export type InboxIdentity = {
  username: string;            // lowercased, no "@"
  telegram_id: number;
  last_seen: string | null;
  holder_id: string | null;    // the profile holding telegram_id, if any
  holder_username: string | null;
  holder_archived: boolean;
};

export type IdentityLookup = { byUsername: Map<string, InboxIdentity>; error: string | null };

export type IdentityDecision =
  | { kind: "none" }                                   // nothing known, or an explicit telegram_user_id: today's path
  | { kind: "unheld"; identity: InboxIdentity }        // seen on Telegram, no profile holds the id: today's path
  | { kind: "reuse_holder"; identity: InboxIdentity }  // the person already has a profile: apply the row to it
  | { kind: "holder_archived"; identity: InboxIdentity }; // their profile is archived: refuse the row

export const IDENTITY_LOOKUP_DAYS = 30;

/** "@Some_Name " -> "some_name" (what webhook_inbox.from_username is compared with). */
export function normUsername(raw: unknown): string {
  return String(raw ?? "").trim().replace(/^@+/, "").trim().toLowerCase();
}

// deno-lint-ignore no-explicit-any
type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: any }> };

/** One call for the whole request: every distinct username of the rows. Never throws. */
export async function lookupUsernameIdentities(
  admin: RpcClient,
  rawUsernames: unknown[],
  days = IDENTITY_LOOKUP_DAYS,
): Promise<IdentityLookup> {
  const byUsername = new Map<string, InboxIdentity>();
  const names = [...new Set(rawUsernames.map(normUsername).filter((u) => u.length > 0))];
  if (names.length === 0) return { byUsername, error: null };
  try {
    const { data, error } = await admin.rpc("resolve_telegram_usernames", { p_usernames: names, p_days: days });
    if (error) return { byUsername, error: String(error.message ?? error) };
    for (const r of (Array.isArray(data) ? data : [])) {
      const u = normUsername(r?.username);
      const tid = Number(r?.telegram_id);
      if (!u || !Number.isFinite(tid) || tid <= 0) continue;
      byUsername.set(u, {
        username: u,
        telegram_id: tid,
        last_seen: r?.last_seen ?? null,
        holder_id: r?.holder_id ?? null,
        holder_username: r?.holder_username ?? null,
        holder_archived: r?.holder_archived === true,
      });
    }
    return { byUsername, error: null };
  } catch (e) {
    return { byUsername, error: e instanceof Error ? e.message : String(e) };
  }
}

/** What to do with one row (pure). `explicitTelegramId`: the row's own telegram_user_id, if any. */
export function decideUsernameIdentity(
  explicitTelegramId: number | undefined,
  rawUsername: unknown,
  lookup: Map<string, InboxIdentity>,
): IdentityDecision {
  if (explicitTelegramId !== undefined) return { kind: "none" };
  const u = normUsername(rawUsername);
  if (!u) return { kind: "none" };
  const identity = lookup.get(u);
  if (!identity) return { kind: "none" };
  if (!identity.holder_id) return { kind: "unheld", identity };
  if (identity.holder_archived) return { kind: "holder_archived", identity };
  return { kind: "reuse_holder", identity };
}

/**
 * The Telegram account this row is KNOWN to be for: its own telegram_user_id, else the account the inbox saw using the
 * @username ("unheld": nobody's profile holds it yet). null = unknown.
 */
export function knownTelegramId(explicitTelegramId: number | undefined, decision: IdentityDecision): number | null {
  if (explicitTelegramId !== undefined) return explicitTelegramId;
  return decision.kind === "unheld" ? Number(decision.identity.telegram_id) : null;
}

/**
 * A stored @username (or the tg-<username>@telegram.local placeholder email made from it) outlives a rename: the
 * profile it finds can belong to the @'s PREVIOUS owner. It is someone else's when it is already linked to a Telegram
 * account different from the one this row is known to be for. Applying a role/group to it would hand it to the wrong
 * person, so such a row is refused (2026-12-03 audit, F4/F5).
 */
export function belongsToSomeoneElse(known: number | null, profileTelegramId: number | string | null | undefined): boolean {
  if (known === null || profileTelegramId === null || profileTelegramId === undefined) return false;
  const p = String(profileTelegramId).trim();
  return p !== "" && p !== String(known);
}

// deno-lint-ignore no-explicit-any
type QueryClient = { from: (t: string) => any };

/**
 * Another profile (not `selfId`) holding `username` case-insensitively — the unique index
 * uniq_profiles_telegram_username_lower would refuse the write. Returns its id, or null. A failed read returns null
 * (the write then reports the database's own error, as before).
 */
export async function usernameHeldElsewhere(admin: QueryClient, username: string, selfId: string): Promise<string | null> {
  const u = normUsername(username);
  if (!u) return null;
  try {
    const { data } = await admin.from("profiles").select("id, telegram_username")
      .ilike("telegram_username", likeEscape(u)).neq("id", selfId).limit(5);
    // deno-lint-ignore no-explicit-any
    const hit = (Array.isArray(data) ? data : []).find((p: any) => normUsername(p?.telegram_username) === u);
    return hit?.id ?? null;
  } catch {
    return null;
  }
}
