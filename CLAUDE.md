# AI Creators — project instructions

Production Supabase project: `cdyidatkegxwhtuoqxly` (ACADEMY). Vercel deploys from `main`.
Self-merges to `main` require the owner's explicit "merge it" per PR.

## Deploys & migrations (autonomous-ops pipeline — since 2026-07-12)

- Merges to `main` auto-deploy via `.github/workflows/deploy-supabase.yml`: changed edge
  functions deploy directly (ALL when `supabase/config.toml` changes); NEW migration files apply
  ONLY when the merged PR carries the `migration-approved` label, and are ledgered in
  `ops_applied_migrations` (never `db push`, never re-applied). **Do NOT deploy functions or
  apply migrations manually anymore** — commit, PR, merge; the pipeline does the rest.
- Telegram approve flow: `ops-notify` edge fn DMs admins with `ops:a:<pr#>`/`ops:reject:<pr#>`
  buttons; the bot webhook's `ops:` callback (admin-only, impersonation-denied) verifies the PR
  (label `ops-agent`, branch `ops/*`, same-repo head, must NOT touch `.github/**`) and requires
  **CI check-runs green** (`checksAllGreen` in `telegram-bot-webhook/ops-approve.ts` — this IS
  the merge gate; the repo is on the GitHub Free plan, no server-side branch protection), then
  two-tap confirm → squash-merge.
- Secrets: `ops_github_pat()` / `ops_notify_secret()` read Vault (owner-inserted values); NULL =
  flow gracefully dormant. Kill-switches: remove the Vault secret (merges impossible), disable
  the workflow in the Actions UI, `platform_settings.ops_agent.enabled` (Phase 4 dispatch).
- Agent-authored PRs (Phase 3+) always land on `ops/*` branches with the `ops-agent` label and
  may never touch `.github/**`, `supabase/migrations/**`, or secrets.

## The incident doctrine (self-learning loop) — MANDATORY

When ANY bug, complaint, or anomaly is encountered, never fix just the instance. Run the full loop:

1. **Reproduce & root-cause from evidence** — query `webhook_inbox` (every Telegram update is
   persisted raw), `homework_teacher_dm_queue.error`, `admin_actions`, function logs
   (`/analytics/endpoints/logs.all`), and the tables themselves. No fix without a verified
   failure sequence.
2. **Fan out the class** — before writing the fix, enumerate every sibling scenario: same bug in
   other code paths, other callback prefixes, other flows (bot flow / picker / auto / web), race
   variants, and quantify blast radius with SQL (how many students/rows affected, since when).
   Precedent: one 84-byte callback bug → audit of every button found two more dead screens.
3. **Fix the class, not the case** — shared engines over per-path patches; one pending rule used
   by every view; atomic SQL (claims, jsonb appends) over read-modify-write.
4. **Heal history** — a fixed bug usually left damage behind. Write the backfill/reconciler that
   repairs old rows (idempotent, ref-key/cycle-deduped), run it, verify counts.
5. **Add a detector** — every failure class gets an automated signal that fires BEFORE the next
   complaint: DB-side watchdog (SQL + pg_net → Telegram DM to admins), a field in
   `hw_dm_health_stats()`, and/or the out-of-band GitHub verifier
   (`.github/workflows/hw-dm-health.yml`, daily 03:25 UTC — unreachable = alert, by design).
   **Rule: new features must emit DB-visible health signals** — errors that live only in
   function logs are invisible to the watchdog layer.
6. **Record the lesson** — update the auto-memory files (esp. `homework-capture-incident`) with
   root cause + kill-switch + detector location, so the next session starts smarter.

Reliability architecture to preserve (do not regress): triggers are the instant path, hourly/15-min
reconcilers re-derive from source-of-truth tables, SQL fallbacks deliver when the edge stack is
down, watchdogs alert humans, and the GitHub verifier audits from OUTSIDE Supabase daily. Every
leg must stay independent of the thing it watches.

## Prevention hierarchy — before you build a watchdog (self-learning loop, part 2)

A watchdog only *detects* what already escaped. Most recurring failures are a few repeatable footgun
patterns, so the leverage is to make the *class* impossible-or-loud **by construction** rather than
watch each instance. When a failure recurs, work DOWN this hierarchy and add a watchdog only for what
genuinely can't be prevented upstream:

1. **Unrepresentable (primitive/type).** Route it through a paved-road primitive so the bad state
   can't be written. Writes → `mutate()` / `mutateMany()` / `saveWithToast()` (`src/lib/mutate.ts`):
   a 0-row RLS-filtered write is `not_saved`, never a false "saved" (and an impersonation no-op is an
   expected result — never beacon it). Telegram sends → `sendTelegram()`
   (`supabase/functions/_shared/telegram-send.ts`): every non-delivery is DB-visible by construction.
   Edge scaffolding → `_shared/edge.ts` (`corsHeaders` / `json` / `logHealth`). **Never hand-roll a
   raw `supabase…update()/upsert()` or `fetch("…api.telegram.org…")`** — `npm run lint:footguns`
   finds and (once the legacy sites are migrated) forbids them.
2. **Invariant (DB).** A property that must never be bypassed by *any* code path belongs in a
   CHECK / trigger / RLS, not in hoped-for app code (see the existing guards).
3. **Author-time (lint/types).** A lint rule (the footguns config) or a strict type that fails in the
   editor + CI. Prefer un-writable over caught-at-runtime.
4. **CI test.** A test on the mutation path with the REAL data shapes (a *video/document* homework,
   an RLS-blocked write) — not just the happy case.
5. **Runtime watchdog.** The backstop, for genuinely emergent properties only (drift, spikes,
   delivery liveness). NOT for "did this one write/send succeed" — that is layer 1's job now.

**Graceful is not silent:** every fallback path (an "open in Telegram", a "not available", a "try
again") MUST also emit a counter/signal, or a broken feature hides behind a friendly HTTP 200.

**A signal nobody reads is not a signal.** Every failure-like `admin_actions` action (name matches
`ops_is_failure_signal()`: fail/error/refused/denied/stale/missing/…) needs a row in `ops_signal_registry` in the
SAME PR: `watched` (+ the watchdog that alerts on it), `expected` (+ why it is normal), or `alert` (this watchdog is
its watcher). `unwatched_signal_watchdog` (:35) DMs admins about any failure signal with no row, and about any
registered one over its `ceiling_24h`. Precedent: Barno's twin logged `teacher_question_teacher_unreachable` 87 times
in 3 days and nobody saw it.

**A deploy self-test must not be able to mutate what it is checking.** Gate the CALL, not the
assertion. `run_the_function(); if (flag_is_off and result <> 0) then raise;` only fires on the
disabled path — if the flag is ON at deploy time the function does its real work and the migration
commits it as a *passing* test. Write `if flag_is_off then run_and_assert else record_skipped end if`.
Where a function has no inert mode, run it inside a sub-block that raises a sentinel immediately
after, so PL/pgSQL's implicit savepoint rolls the writes back on the SUCCESS path too — and check
first that it takes no advisory lock, because a lock is NOT released by a savepoint rollback.
Corollaries, each of which has already cost a real bug here: **a "now()" argument does not make a
function inert** (`now()` is transaction-start time, and live traffic commits inside the window);
**an argument that gates one code path may not gate another** (`award_teacher_engagement_xp(0)`
bounds its answered-question section but not its queue-clear section); and **never self-test a
function whose guard needs a JWT** (`auth.uid()` is NULL in a migration, so an admin-only RPC raises
every single deploy — a permanent false alarm that trains people to ignore the real ones).

**Verify the comment against the database before writing a guard to match it.** The most expensive
class of bug in this codebase has not been bad logic, it has been a confident sentence that was
wrong, with correct-looking code written to satisfy it. `grade-card-reconcile` checked
`score == null` because its own comment said "a resubmission nulls score"; the graded branch of
`start_homework_resubmission()` actually KEEPS the score and only flags `score_is_stale`, so the
guard never fired for the case it existed for and a student was told their replaced grade three
times. Read the function, the trigger, or the raw payload — then write the guard.

## SQL, grants and outbound HTTP — rules the lint enforces

`npm run lint:footguns` (CI, blocking) runs `scripts/check-migration-grants.mjs`, rules E1–E10, on
every migration named at or after its cutoff. Each rule exists because the mistake reached production:

- **Grants go to PUBLIC.** anon/authenticated inherit PUBLIC, so `REVOKE ... FROM anon` alone is a
  no-op that looks exactly like a fix. Write `revoke execute on function f(...) from public, anon,
  authenticated;` then grant only the roles that need it. When reading `proacl`, the PUBLIC entry is
  the one with an EMPTY grantee (`=X/postgres`); `LIKE '%=X%'` also matches `postgres=X` and has
  produced a wrong answer here. Default privileges: only the GLOBAL form
  (`alter default privileges for role postgres revoke execute on functions from public`) works; the
  `IN SCHEMA` form merges onto the global default and is a no-op.
- **No raw `net.http_post` — use `public.ops_net_post(p_url, p_body, p_headers, p_purpose,
  p_timeout_ms)`.** A raw call records no URL, so its failures arrive "unattributed" and cannot be
  traced (159 untraceable alerts during the stale-project incident). E8 fails a raw call in a
  migration; `raw_outbound_watchdog` alarms on one created outside migrations (dashboard cron jobs).
  Always pass `p_headers` with `Content-Type` — ops_net_post's default is `{}`.
- **Never drop, rename or reshape `ops_net_post`** (E9). ~52 call sites — every watchdog's alert
  channel — depend on its exact name, parameter order (cron jobs call it positionally), types and
  defaults, and pg_depend cannot see them, so Postgres would allow the drop. A deliberate change
  updates `OPS_NET_POST_SHAPE` in the lint and checks every caller in `pg_proc` and `cron.job`.
- **No new edge cron job on minute `:00`** (E12). Every `SUPABASE_EDGE_RUNTIME_SERVICE_DEGRADED` on record hit the
  first seconds of an hour, when up to 19 calls started together. Pick an unused minute. A job that fires once a day
  gets a second fire (`0,20`) only if the function has a duplicate guard; otherwise a refused call simply loses the
  run, and the alert names it.
- **Name a migration with the current timestamp.** An older name is grandfathered only if it is in
  the frozen `scripts/migrations-grandfathered.txt` (E10); otherwise it would skip every rule while
  the pipeline still applies it.
- **No foreign project refs, no inline credentials** (E6, E7). Production was built on 2026-07-05 by
  replaying the original project's migrations, and a function kept POSTing a secret to the OLD
  project (`wpdztrijasgmxgliwddr`, still alive, not ours) for twelve weeks.
- A line that only NAMES a forbidden call (a detector pattern, a notice) can carry a
  `-- lint:allow E8: <reason>` comment — in a comment, with a real reason, visible in review.

**Migrations that rewrite live function text:** start from the LIVE definition
(`pg_get_functiondef`), never the repo's copy — the database drifts from the repo. And pin the exact
inputs you verified (md5 of each body) instead of trying to prove arbitrary text safe with a
hand-written SQL lexer: three review rounds of #189 each found a new lexer corner until the migration
pinned its 37 verified texts and refused everything else.

## Verification bar

- E2E-verify on prod with synthetic users (create via `admin-create-students` with
  `x-internal-secret`; DELETE them after; assert zero residue).
- After any XP-touching change, confirm totals settle (xp_events are ref-key idempotent; the
  hourly `reconcile_all_xp()` must never double-award).
- Telegram constraints to check on every new button: callback_data ≤ 64 bytes (two UUIDs never
  fit — use positions/indices), bots can't DM users who never pressed Start (~70% of students),
  group-visible buttons need server-side owner locks.

## Members vs. non-members: forgiving sandbox vs. strict gate

The Telegram **group membership is the trust boundary** (enforced in `telegram-bot-webhook`
2026-07-13). Two asymmetric contracts — keep every future change on this axis:

- **Non-members are gated hard.** An unknown Telegram user who isn't a member of any
  active-course group gets ONE plain sentence (`nmNotMember`) — no keyboards, no buttons, no
  enrollment links, no account. First-time username→profile linking (bot AND website-login
  paths) requires membership, because usernames are squattable (account-takeover class).
  Gate/refusal events are DB-visible (`admin_actions`: `username_link_refused`,
  `membership_gate_indeterminate`).
- **Members get a forgiving sandbox.** A registered student — or any group member — resolves by
  `telegram_id` and NEVER hits a gate, throttle, or membership probe (those run only for users
  with no profile). Their fumbling is expected and must stay cheap and un-flagged:
  - Wrong/stale/expired button taps → friendly message, never an error, work never lost
    (`pkNotYours`/`pkExpired`/`pkGradedAlready`; retag preserves score+history).
  - Posting homework in another group's topic → in-thread redirect hint (rate-limited 15 min).
  - Posting anything in their OWN group's non-homework topics → **leave them alone.** It's their
    space; the bot must NOT police or comment on general-chat posts. Silence is correct here.
  - Member activity must never inflate an owner-facing anomaly/health flag. The uncaptured
    detector already excludes anything that created a pending post or submission (picker mode
    creates one for every homework-topic media), so member chatter doesn't trip it — preserve
    that property when touching detectors.
  - Never apply the expensive `getChatMember` sweep or the unregistered-reply throttle to a
    user who already has a profile.
