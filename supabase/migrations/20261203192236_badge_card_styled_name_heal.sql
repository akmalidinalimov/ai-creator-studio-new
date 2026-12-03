-- Heal: badge cards Cloudinary could not draw because the student's name is written in Unicode "mathematical"
-- styled letters (𝐍𝐢𝐥𝐮𝐟𝐚𝐫, 𝓑𝓸𝔃𝓸𝓻𝓸𝓿). Telegram answered "failed to get HTTP URL content" (Cloudinary: 400 "Invalid
-- encoding in transformation"), notify-badge-award marked the row terminal and the card never arrived: 83 cards,
-- 19 students since 2026-07-23. Root-cause fix in the same PR: notify-badge-award/badge-name.ts folds the name with
-- NFKC first (𝐍𝐢𝐥𝐮𝐟𝐚𝐫 -> Nilufar).
--
-- Re-queued: the rows of the last 14 days (2026-11-19 on; 48 at review time) whose badge the student still holds and
-- that no other row delivered. Older ones stay as they are (a July badge arriving in December is noise). They are
-- scheduled for the next 10:00 Tashkent, so the fixed function (deployed right after this migration) sends them in
-- daytime — and never sooner than 1 h from now, so the old function (running every minute until the deploy finishes)
-- cannot re-fail them. Idempotent: a re-run finds no terminal rows left in the window. Also: the registry row for
-- teacher_daily_report_unreachable, the new signal teacher-daily-digest writes in this PR.
do $$
declare
  _at timestamptz;
  _n int;
begin
  _at := case when (now() at time zone 'Asia/Tashkent')::time < time '10:00'
              then date_trunc('day', now() at time zone 'Asia/Tashkent') + interval '10 hours'
              else date_trunc('day', now() at time zone 'Asia/Tashkent') + interval '1 day 10 hours'
         end at time zone 'Asia/Tashkent';
  _at := greatest(_at, now() + interval '1 hour');

  select count(*) into _n
    from public.badge_award_queue q
   where q.error ilike '%failed to get HTTP URL content%'
     and q.sent_at is not null
     and q.created_at >= timestamptz '2026-11-19 00:00:00+00';
  -- 48 at review time; far more means the filter is wrong: skip the heal (recorded), never block the migration queue
  if _n > 120 then
    insert into public.admin_actions (actor_user_id, action, details)
    values (null, 'badge_card_styled_name_heal', jsonb_build_object('skipped', true, 'candidates', _n));
    return;
  end if;

  update public.badge_award_queue q
     set sent_at = null, error = null, attempts = 0, last_attempt_at = null, scheduled_for = _at
   where q.error ilike '%failed to get HTTP URL content%'
     and q.sent_at is not null
     and q.created_at >= timestamptz '2026-11-19 00:00:00+00'
     and exists (select 1 from public.user_badges ub where ub.user_id = q.user_id and ub.badge_id = q.badge_id)
     and not exists (select 1 from public.badge_award_queue q2
                      where q2.user_id = q.user_id and q2.badge_id = q.badge_id and q2.id <> q.id
                        and q2.sent_at is not null and q2.error is null);
  get diagnostics _n = row_count;

  insert into public.admin_actions (actor_user_id, action, details)
  values (null, 'badge_card_styled_name_heal', jsonb_build_object('requeued', _n, 'scheduled_for', _at,
          'cause', 'Cloudinary cannot draw Unicode mathematical-styled names; fixed by NFKC in notify-badge-award'));
end $$;

-- the daily report's recipient non-delivery (blocked bot / left) is now its own, expected signal; a non-recipient
-- failure keeps teacher_daily_report_failed, which alerts.
insert into public.ops_signal_registry (action, verdict, watched_by, ceiling_24h, note) values
  ('teacher_daily_report_unreachable', 'expected', null, 6,
   'teacher daily report not deliverable to the recipient (blocked the bot / never pressed Start). 2 retired teachers did this daily for 60 days.')
on conflict (action) do nothing;
