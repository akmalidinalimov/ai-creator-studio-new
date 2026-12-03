-- Registry rows for the failure signals of the 2026-12-03 identity-takeover fix (CLAUDE.md: a new failure signal ships
-- with its ops_signal_registry row). Data only; idempotent.
--   • telegram_web_login_refused — telegram-auth (the old Telegram-widget web login) now signs in ONLY by telegram_id.
--     Nothing in the web app calls it, so ANY attempt is worth a look (probing for the removed @username fallback).
--   • username_identity_refused — admin-create-students refused a row: archived holder, or (new) the stored @ /
--     placeholder email belongs to the @'s previous owner, linked to another Telegram account. The admin sees why.
--   • staff_username_link_refused — the bot refused to link a STAFF profile (teacher/admin) by @username: staff are
--     linked only by Telegram id now. 'alert': an admin must link the real person (details carry the claimer's id)
--     — or it was an impostor. One row per profile+claimer per day (logHealthOnce).
insert into public.ops_signal_registry (action, verdict, watched_by, ceiling_24h, note) values
  ('telegram_web_login_refused', 'alert', null, 0,
   'telegram-auth web widget login for a Telegram id with no linked profile. The endpoint is unused by the app: any hit may be probing.'),
  ('username_identity_refused', 'expected', null, 10,
   'admin-create-students refused a row (archived holder / stale @ or email of another Telegram account / an automatic caller reaching an unlinked staff profile by @); the admin sees the reason.'),
  ('staff_username_link_refused', 'alert', null, 0,
   'bot refused to link a staff profile by @username (staff link only by Telegram id). Admin: link the real person by Telegram id, or it was an impostor.')
on conflict (action) do nothing;
