-- "Who used this @username most recently?" — answered by an index instead of reading 60 days of raw Telegram updates.
--
-- Evidence (2026-12-03): support_agent_row_failed x25 in 7 days, 12 support tickets never diagnosed, every one
-- "support_user_snapshot: canceling statement due to statement timeout" (8 s PostgREST limit). The snapshot calls
-- identity_split_pairs(), whose `seen` CTE sorts every webhook_inbox row of 60 days by lower(from_username):
-- EXPLAIN ANALYZE = 6.4 s, almost all of it the heap scan of 59k WIDE rows (283 MB table: raw update payloads), then an
-- external-merge sort. The same `distinct on (lower(w.from_username)) … order by lower(w.from_username), received_at
-- desc` shape is in username_twin_pairs() and resolve_telegram_usernames() (20261203080703) and in
-- admin-create-students' @ -> Telegram id lookup, so all of them pay it.
--
-- A covering index on the time range those queries filter by, carrying the two columns they read, turns the 6.2 s
-- heap scan into an index-only scan (verified in PGlite: Seq/Bitmap Heap Scan -> Index Only Scan for the exact query;
-- an index keyed on lower(from_username) was NOT chosen for the 60-day query). The sort that follows is of ~60k
-- narrow tuples. Partial: only rows that have both a username and a sender.
-- A plain CREATE INDEX (the pipeline applies a file as one query, where CONCURRENTLY is not allowed) holds a SHARE
-- lock on webhook_inbox while it builds — a few seconds of webhook inserts waiting, which Telegram tolerates. The
-- lock_timeout makes it fail fast instead of queueing behind a long transaction (re-run with the deploy's `since`).
set local lock_timeout = '5s';  -- same form as the applied 20261202042534 (the file runs as one implicit transaction)
create index if not exists webhook_inbox_sender_recent_idx
  on public.webhook_inbox (received_at desc)
  include (from_username, from_user_id)
  where from_username is not null and from_user_id is not null;
