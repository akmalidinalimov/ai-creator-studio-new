-- Registry rows for the failure signals of the 2026-12-03 identity-takeover fix (CLAUDE.md: a new failure signal ships
-- with its ops_signal_registry row). Data only; idempotent.
--   • telegram_web_login_refused — telegram-auth (the old Telegram-widget web login) now signs in ONLY by telegram_id.
--     Nothing in the web app calls it, so ANY attempt is worth a look (probing for the removed @username fallback).
--   • username_identity_refused — admin-create-students refused a row: archived holder, or (new) the stored @ /
--     placeholder email belongs to the @'s previous owner, linked to another Telegram account. The admin sees why.
--   • username_link_refused — now also written for staff profiles the bot refuses to link by @ (admin profile, or a
--     teacher who is not in any of their groups' chats); still watched by username_link_stuck_watchdog.
insert into public.ops_signal_registry (action, verdict, watched_by, ceiling_24h, note) values
  ('telegram_web_login_refused', 'alert', null, 0,
   'telegram-auth web widget login for a Telegram id with no linked profile. The endpoint is unused by the app: any hit may be probing.'),
  ('username_identity_refused', 'expected', null, 10,
   'admin-create-students refused a row (archived holder / stale @ or email of another Telegram account); the admin sees the reason.')
on conflict (action) do nothing;

update public.ops_signal_registry
   set note = note || ' Since 2026-12-03 also staff refusals (details.staff = true).', updated_at = now()
 where action = 'username_link_refused' and note not like '%staff refusals%';
