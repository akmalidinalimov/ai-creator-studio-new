// Gated channels (2026-12-04, owner): CLAUDE MONTAJ admits only members of the course lesson channels
// (AC CHALLENGE 7.0 | DARSLIKLAR, CLAUDE STUDIO | DARSLIKLAR).
//
//   • join REQUEST (the "request to join" link)  → member of an allowed channel: approved at once;
//                                                   otherwise left PENDING, silently (owner: "keep as request")
//   • direct JOIN (an old open link)              → left alone (owner 2026-12-05). Only when a channel sets
//                                                   remove_non_members: true is a non-member removed (ban + unban).
//   • added by an admin / approved by an admin    → never touched
//   • every 15 min (reconcile)                     → pending requests and unverified joins are re-checked, so someone
//                                                   who joins a DARSLIKLAR channel later is approved without asking
//                                                   again; also keeps chat_join_request in the webhook's
//                                                   allowed_updates and creates the request link once.
// Config + kill-switch: platform_settings.gated_channels. Every person/outcome: public.gated_channel_joins.
// Pure decisions + injected I/O (gated-channel.test.ts runs it with fakes).

export type GatedChannel = {
  chat_id: number; title: string; allow_from: number[]; invite_link?: string | null;
  /** remove non-members who join directly (open link). Default OFF — owner 2026-12-05: "leave them, we add them manually". */
  remove_non_members?: boolean;
};
export type GatedConfig = { enabled: boolean; channels: GatedChannel[] };

export function parseConfig(v: unknown): GatedConfig {
  const o = (v && typeof v === "object") ? v as Record<string, unknown> : {};
  const channels = Array.isArray(o.channels) ? o.channels : [];
  return {
    enabled: o.enabled !== false,
    channels: channels.flatMap((c) => {
      const x = (c && typeof c === "object") ? c as Record<string, unknown> : {};
      const id = Number(x.chat_id);
      const allow = (Array.isArray(x.allow_from) ? x.allow_from : []).map(Number).filter(Number.isSafeInteger);
      if (!Number.isSafeInteger(id) || allow.length === 0) return [];
      return [{ chat_id: id, title: String(x.title ?? id), allow_from: allow,
               invite_link: typeof x.invite_link === "string" && x.invite_link ? x.invite_link : null,
               remove_non_members: x.remove_non_members === true }];
    }),
  };
}

export function gateFor(cfg: GatedConfig, chatId: number): GatedChannel | null {
  if (!cfg.enabled) return null;
  return cfg.channels.find((c) => c.chat_id === chatId) ?? null;
}

/** getChatMember status → in the chat? (restricted counts only while is_member) */
export function isInChat(result: { status?: string; is_member?: boolean } | null | undefined): boolean {
  const st = result?.status;
  return st === "member" || st === "administrator" || st === "creator" || (st === "restricted" && result?.is_member === true);
}

/** Member of ANY allowed channel → true; none, all answered → false; none, some unanswered → null (unknown). */
export function memberOfAny(answers: Array<boolean | null>): boolean | null {
  if (answers.some((a) => a === true)) return true;
  if (answers.some((a) => a === null)) return null;
  return false;
}

export type JoinState = "pending" | "approved" | "allowed" | "removed" | "unverified" | "gone";

/** A join request: approve a member; keep everyone else pending (unknown = pending too, the reconciler re-checks). */
export function decideRequest(m: boolean | null): "approve" | "keep_pending" {
  return m === true ? "approve" : "keep_pending";
}

export type ChatMemberUpdate = {
  chat?: { id?: number };
  from?: { id?: number };
  old_chat_member?: { status?: string; is_member?: boolean };
  new_chat_member?: { status?: string; is_member?: boolean; user?: { id?: number; is_bot?: boolean; username?: string } };
  via_join_request?: boolean;
};

/**
 * A chat_member update in a gated channel: what kind of event is it?
 *   self_join   — the person joined by themselves through an open link: must be checked
 *   admitted    — joined through an approved join request, or added by someone else (an admin): leave alone
 *   left        — left / was removed
 *   other       — no membership change we care about (promotion, bot, …)
 */
export function classifyChatMember(cm: ChatMemberUpdate): "self_join" | "admitted" | "left" | "other" {
  const user = cm.new_chat_member?.user;
  if (!user?.id || user.is_bot) return "other";
  const was = isInChat(cm.old_chat_member as never);
  const now = isInChat(cm.new_chat_member as never);
  if (!was && now) {
    if (cm.via_join_request === true) return "admitted";
    if (cm.from?.id && cm.from.id !== user.id) return "admitted";
    if (cm.new_chat_member?.status !== "member") return "admitted"; // joined straight in as admin/creator
    return "self_join";
  }
  if (was && !now) return "left";
  return "other";
}

/** A self-join: keep a member, remove a non-member, re-check later when unknown. */
export function decideSelfJoin(m: boolean | null): "keep" | "remove" | "recheck" {
  return m === true ? "keep" : m === false ? "remove" : "recheck";
}

// ---------------------------------------------------------------- I/O (injected)
export type TgResult = { ok: boolean; result?: unknown; description?: string };
export type GatedDeps = {
  tg: (method: string, body: Record<string, unknown>) => Promise<TgResult>;
  record: (row: { chat_id: number; telegram_id: number; username: string | null; kind: "request" | "direct";
                  state: JoinState; allowed_via?: number | null; error?: string | null; checked: boolean }) => Promise<void>;
  health: (action: string, details: Record<string, unknown>, dedupe?: string) => Promise<void>;
};

/** Member of any allowed channel? One getChatMember per channel; an API failure is "unknown" (null), never "no". */
export async function checkAllowed(deps: GatedDeps, gate: GatedChannel, tgId: number): Promise<{ m: boolean | null; via: number | null }> {
  const answers: Array<boolean | null> = [];
  for (const ch of gate.allow_from) {
    const r = await deps.tg("getChatMember", { chat_id: ch, user_id: tgId }).catch(() => ({ ok: false } as TgResult));
    if (!r.ok) {
      // Any error is UNKNOWN, never "not a member": Telegram also says "user not found" when it cannot resolve the
      // user, and a wrong "no" would REMOVE someone. A real non-member comes back ok:true with status "left".
      answers.push(null);
      continue;
    }
    const inChat = isInChat(r.result as never);
    answers.push(inChat);
    if (inChat) return { m: true, via: ch };
  }
  return { m: memberOfAny(answers), via: null };
}

export async function onJoinRequest(deps: GatedDeps, gate: GatedChannel,
  req: { from?: { id?: number; username?: string; is_bot?: boolean } }): Promise<JoinState | null> {
  const id = Number(req.from?.id);
  if (!Number.isSafeInteger(id) || req.from?.is_bot) return null;
  const username = req.from?.username ?? null;
  const { m, via } = await checkAllowed(deps, gate, id);
  if (decideRequest(m) === "approve") {
    const r = await deps.tg("approveChatJoinRequest", { chat_id: gate.chat_id, user_id: id }).catch(() => ({ ok: false, description: "transport" }));
    if (r.ok || /USER_ALREADY_PARTICIPANT/i.test(String(r.description))) {
      await deps.record({ chat_id: gate.chat_id, telegram_id: id, username, kind: "request", state: "approved", allowed_via: via, checked: true });
      return "approved";
    }
    if (/HIDE_REQUESTER_MISSING/i.test(String(r.description))) { // request withdrawn / already handled
      await deps.record({ chat_id: gate.chat_id, telegram_id: id, username, kind: "request", state: "gone", error: r.description, checked: true });
      return "gone";
    }
    await deps.health("gated_channel_failed", { step: "approve", chat_id: gate.chat_id, telegram_id: id, error: String(r.description || "").slice(0, 200) },
      `approve:${gate.chat_id}:${id}`);
    await deps.record({ chat_id: gate.chat_id, telegram_id: id, username, kind: "request", state: "pending", error: String(r.description || "approve failed").slice(0, 200), checked: true });
    return "pending";
  }
  await deps.record({ chat_id: gate.chat_id, telegram_id: id, username, kind: "request", state: "pending",
                      error: m === null ? "membership unknown" : null, checked: true });
  return "pending";
}

export async function onSelfJoin(deps: GatedDeps, gate: GatedChannel, user: { id: number; username?: string }): Promise<JoinState> {
  const { m, via } = await checkAllowed(deps, gate, user.id);
  const d = decideSelfJoin(m);
  const username = user.username ?? null;
  if (d === "keep") {
    await deps.record({ chat_id: gate.chat_id, telegram_id: user.id, username, kind: "direct", state: "allowed", allowed_via: via, checked: true });
    return "allowed";
  }
  if (d === "recheck") {
    await deps.record({ chat_id: gate.chat_id, telegram_id: user.id, username, kind: "direct", state: "unverified", error: "membership unknown", checked: true });
    return "unverified";
  }
  // remove: ban then unban (only_if_banned) — out of the channel, but free to send a join request later
  const b = await deps.tg("banChatMember", { chat_id: gate.chat_id, user_id: user.id, revoke_messages: false })
    .catch(() => ({ ok: false, description: "transport" } as TgResult));
  if (!b.ok) {
    await deps.health("gated_channel_failed", { step: "remove", chat_id: gate.chat_id, telegram_id: user.id, error: String(b.description || "").slice(0, 200) },
      `remove:${gate.chat_id}:${user.id}`);
    await deps.record({ chat_id: gate.chat_id, telegram_id: user.id, username, kind: "direct", state: "unverified", error: String(b.description || "ban failed").slice(0, 200), checked: true });
    return "unverified";
  }
  const u = await deps.tg("unbanChatMember", { chat_id: gate.chat_id, user_id: user.id, only_if_banned: true })
    .catch(() => ({ ok: false, description: "transport" } as TgResult));
  if (!u.ok) {
    // still out of the channel, but banned: they could not even send a join request — make it visible
    await deps.health("gated_channel_failed", { step: "unban", chat_id: gate.chat_id, telegram_id: user.id, error: String(u.description || "").slice(0, 200) },
      `unban:${gate.chat_id}:${user.id}`);
  }
  await deps.record({ chat_id: gate.chat_id, telegram_id: user.id, username, kind: "direct", state: "removed", error: u.ok ? null : "unban failed", checked: true });
  return "removed";
}

/** Re-check one due row (pending request / unverified direct join). */
export async function recheck(deps: GatedDeps, gate: GatedChannel,
  row: { telegram_id: number; username: string | null; kind: "request" | "direct" }): Promise<JoinState | null> {
  if (row.kind === "direct" && !gate.remove_non_members) return null; // removal off: a direct joiner is left alone
  if (row.kind === "request") return await onJoinRequest(deps, gate, { from: { id: row.telegram_id, username: row.username ?? undefined } });
  // a direct join: still in the channel? (they may have left, or an admin removed them)
  const r = await deps.tg("getChatMember", { chat_id: gate.chat_id, user_id: row.telegram_id }).catch(() => ({ ok: false } as TgResult));
  if (r.ok && !isInChat(r.result as never)) {
    await deps.record({ chat_id: gate.chat_id, telegram_id: row.telegram_id, username: row.username, kind: "direct", state: "gone", checked: true });
    return "gone";
  }
  return await onSelfJoin(deps, gate, { id: row.telegram_id, username: row.username ?? undefined });
}

/** allowed_updates must include these two, or join requests / joins never reach the bot (no error anywhere). */
export const REQUIRED_UPDATES = ["chat_join_request", "chat_member"] as const;

export function missingUpdates(allowed: unknown): string[] {
  // Telegram returns no allowed_updates field when the default set is in use — which excludes both of ours
  const list = Array.isArray(allowed) ? allowed.map(String) : [];
  return REQUIRED_UPDATES.filter((u) => !list.includes(u));
}

/** Telegram's default set (what an empty allowed_updates means), so adding ours never drops one we already get. */
export const TELEGRAM_DEFAULT_UPDATES = [
  "message", "edited_message", "channel_post", "edited_channel_post", "business_connection", "business_message",
  "edited_business_message", "deleted_business_messages", "inline_query", "chosen_inline_result", "callback_query",
  "shipping_query", "pre_checkout_query", "purchased_paid_media", "poll", "poll_answer", "my_chat_member",
  "chat_boost", "removed_chat_boost",
];

export function withRequiredUpdates(allowed: unknown): string[] {
  const base = Array.isArray(allowed) && allowed.length ? allowed.map(String) : [...TELEGRAM_DEFAULT_UPDATES];
  return [...new Set([...base, ...REQUIRED_UPDATES])];
}
