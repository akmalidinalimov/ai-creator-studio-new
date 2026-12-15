-- The homework picker remembers the module the student tapped (incident 2026-12-15).
--
-- A student posted homework 3 in the group topic, tapped "M3" in the picker three times, never tapped the task, and
-- 5 minutes later the expiry sweep filed it under module 4 — its guess (the module of her last-watched lesson). The
-- module tap was never stored, so the sweep could not honor it. 60-day blast radius: 136 pickers with a module tap
-- and no task tap; 23 of them (19 students) filed into a DIFFERENT module than the one tapped, 6 still ungraded
-- (healed separately).
--
-- picked_module_id: set by telegram-bot-webhook on every module tap (hwpk:<id>:m:<i>); the sweep's guess
-- (chooseGuessLeaf) files the post INSIDE that module when it is open and still has open work (a task not submitted or
-- not graded yet); a tapped module whose tasks are all graded keeps the old guess. A module that is deleted
-- later just clears it (the sweep then guesses as before).
-- hw_pending_posts is written by every topic post: never queue the bot behind this ALTER (nullable, no default →
-- no rewrite; a brief ACCESS EXCLUSIVE). If the lock is not free in 5 s the apply fails unledgered and is retried.
set lock_timeout = '5s';

alter table public.hw_pending_posts
  add column if not exists picked_module_id uuid references public.modules(id) on delete set null;

comment on column public.hw_pending_posts.picked_module_id is
  'Module the student tapped in the in-group picker; the expiry sweep files the post inside it (2026-12-15).';

-- Never-fires detector: the sweep left an open, tapped module that still has open work (chooseGuessLeaf honors such a tap by
-- construction). Any occurrence is a regression, so the unwatched-signal watchdog (:35) alerts above 0 a day.
insert into public.ops_signal_registry (action, verdict, watched_by, ceiling_24h, note, updated_at)
values ('hw_sweep_pick_lost', 'alert', null, 0,
        'picker sweep filed a post outside the module the student tapped (should never happen since 2026-12-15).', now())
on conflict (action) do update
  set verdict = excluded.verdict, ceiling_24h = excluded.ceiling_24h, note = excluded.note, updated_at = now();

-- Self-test (reads only)
do $check$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'hw_pending_posts' and column_name = 'picked_module_id') then
    raise exception 'picker: picked_module_id missing';
  end if;
  if not public.ops_is_failure_signal('hw_sweep_pick_lost') then
    raise exception 'picker: hw_sweep_pick_lost is not seen as a failure signal by the watchdog';
  end if;
  if not exists (select 1 from public.ops_signal_registry where action = 'hw_sweep_pick_lost' and verdict = 'alert') then
    raise exception 'picker: registry row missing';
  end if;
end
$check$;
