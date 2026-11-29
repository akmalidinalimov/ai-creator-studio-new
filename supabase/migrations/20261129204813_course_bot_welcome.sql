-- Per-course bot welcome (owner, 2026-11-29: "whenever students start the bot by meeting the requirement, send them
-- a welcome message and quickly remind them how it's going to go throughout the course"; next modules open "one
-- module every week"; existing 7.0 students get the corrected welcome too).
--
-- Incident found on the way: the ladder welcome (telegram-bot-webhook nmWelcomeChallenge) had the title
-- "AI CREATORS CHALLENGE 6.0" hard-coded, so every 7.0 and CLAUDE STUDIO newcomer was welcomed to 6.0. The bot now
-- uses the course's own title, and this text when it is set.
--
--   1. courses.bot_welcome text: plain text the admin edits in Admin → Sozlamalar («👋 Botdagi xush kelibsiz
--      matni»); {ism} = name, {modul} = open modules, **qalin** = bold (course-welcome.ts escapes everything else).
--      Courses are already readable/updatable through the table grants + RLS ("courses admin write").
--   2. The 7.0 text — every statement is true on 2026-11-29: module 1 open (tier limit 1) + the BONUS module always
--      open, next modules weekly (owner), homework in the group's «UYGA VAZIFA» topic (modules 1–4 and BONUS have
--      homework), questions in «KURATORGA SAVOLLAR», «NETWORKING», rating = lessons +20 / homework +15 / 9–10 grade
--      +25 (rating_mode content_only), the «📣 Kurs Telegrami» / «🎁 Bonus darslar» buttons, and the membership rule
--      (left BOTH the channel and the group → lessons close after 24 h).
--   3. Heal: ONE broadcast of the course reminder to the current 7.0 students (enrolled, active, linked to Telegram,
--      not staff, access not lapsed). Neutral wording: only students who joined through the bot's /start path ever saw
--      the wrong "6.0" welcome, so the message does not claim an earlier mistake (review), through the normal broadcast queue (broadcast-drainer: retries, blocked/never-started recorded).
--      Quiet hours as createBroadcast: 22:00–08:00 Tashkent → it starts at 08:00. Once: guarded by an admin_actions
--      marker, so a replay never sends twice.

alter table public.courses add column if not exists bot_welcome text;

update public.courses
   set bot_welcome = $w$🎉 {ism}, **AI CREATORS CHALLENGE 7.0**ga xush kelibsiz!

Hisobingiz ochildi. Kurs qanday o'tishini qisqacha aytib beraman 👇

**📚 Darslar**
Hozir {modul} va BONUS modul (AI bilan multfilm) ochiq.
Keyingi modullar har hafta bittadan ochiladi.
Ko'rish uchun «📚 Davom etish» tugmasini bosing.

**📝 Uyga vazifa**
Modullardagi vazifalarni guruhingizdagi «UYGA VAZIFA» mavzusiga yuboring — ustozlarimiz baholaydi.

**❓ Savollar va suhbat**
Savolingizni guruhdagi «KURATORGA SAVOLLAR» mavzusiga yozing.
Tanishish va fikr almashish uchun — «NETWORKING».

**⭐ Reyting**
Ball faqat darslar va vazifalardan qo'shiladi: dars tugatish +20, vazifa topshirish +15, 9–10 baho +25.
O'z ballaringiz: «👤 Profil» → «📊 Statistika».

**📣 Kanal va guruh**
«📣 Kurs Telegrami» tugmasida kurs kanali va guruhingiz bor.
Kanaldan ham, guruhdan ham chiqib ketsangiz, 24 soatdan keyin darslar yopiladi.

Ismingizni tekshirib qo'ying: «👤 Profil» → «✏️ Ismni o'zgartirish» (reytingda shu ism chiqadi).
Savol bo'lsa — «❓ Yordam».

Eng qiziq sayohatimiz endi boshlanyapti 🚀$w$
 where id = 'a13b606e-11d3-47e5-a2ff-6815790f7311' and bot_welcome is null;

do $heal$
declare
  _c constant uuid := 'a13b606e-11d3-47e5-a2ff-6815790f7311';
  _b uuid;
  _n int;
  _at timestamptz;
  _hour int := extract(hour from (now() at time zone 'Asia/Tashkent'))::int;
  _body text := $b$Assalomu alaykum! 👋

Siz <b>AI CREATORS CHALLENGE 7.0</b> o'quvchisisiz 🙂
Kurs qanday o'tishini qisqacha eslatib o'tamiz 👇

<b>📚 Darslar</b>
Hozir 1-modul va BONUS modul (AI bilan multfilm) ochiq.
Keyingi modullar har hafta bittadan ochiladi.
Ko'rish uchun «📚 Davom etish» tugmasini bosing.

<b>📝 Uyga vazifa</b>
Modullardagi vazifalarni guruhingizdagi «UYGA VAZIFA» mavzusiga yuboring — ustozlarimiz baholaydi.

<b>❓ Savollar va suhbat</b>
Savolingizni guruhdagi «KURATORGA SAVOLLAR» mavzusiga yozing.
Tanishish va fikr almashish uchun — «NETWORKING».

<b>⭐ Reyting</b>
Ball faqat darslar va vazifalardan qo'shiladi: dars tugatish +20, vazifa topshirish +15, 9–10 baho +25.
O'z ballaringiz: «👤 Profil» → «📊 Statistika».

<b>📣 Kanal va guruh</b>
«📣 Kurs Telegrami» tugmasida kurs kanali va guruhingiz bor.
Kanaldan ham, guruhdan ham chiqib ketsangiz, 24 soatdan keyin darslar yopiladi.

Savol bo'lsa — «❓ Yordam».
Eng qiziq sayohatimiz endi boshlanyapti 🚀$b$;
begin
  if exists (select 1 from public.admin_actions where action = 'course_welcome_heal_broadcast'
               and details->>'course_id' = _c::text) then
    raise notice 'course welcome heal: already sent — skipped';
    return;
  end if;
  if not exists (select 1 from public.courses where id = _c) then
    raise notice 'course welcome heal: course 7.0 not found — skipped';
    return;
  end if;
  -- quiet hours (createBroadcast's scheduledStart): 08:00–22:00 Tashkent now, else the next 08:00 Tashkent (03:00 UTC)
  _at := case when _hour >= 8 and _hour < 22 then now()
              else (date_trunc('day', now() at time zone 'UTC') + interval '3 hours') at time zone 'UTC'
                   + case when now() >= (date_trunc('day', now() at time zone 'UTC') + interval '3 hours') at time zone 'UTC'
                          then interval '1 day' else interval '0' end
         end;

  insert into public.broadcasts (course_id, created_by, body_uz, mode, status, started_at)
  values (_c, null, _body, 'all', 'sending', now())
  returning id into _b;

  insert into public.broadcast_deliveries (broadcast_id, user_id, telegram_id, scheduled_for)
  select _b, p.id, p.telegram_id::text, _at
    from public.profiles p
   where p.id in (select e.user_id from public.enrollments e where e.course_id = _c)
     and p.telegram_id is not null and p.status = 'active' and p.archived_at is null
     and not exists (select 1 from public.user_roles r where r.user_id = p.id and r.role in ('teacher', 'admin', 'superadmin'))
     -- not someone whose access lapsed (left both the channel and the group): "1-modul ochiq" would be untrue for them
     and not exists (select 1 from public.course_memberships m where m.user_id = p.id and m.course_id = _c and m.member = false);
  get diagnostics _n = row_count;

  update public.broadcasts set total = _n, status = case when _n = 0 then 'done' else 'sending' end,
         finished_at = case when _n = 0 then now() end
   where id = _b;

  insert into public.admin_actions (actor_user_id, action, details)
  values (null, 'course_welcome_heal_broadcast', jsonb_build_object('migration', '20261129204813', 'course_id', _c,
          'broadcast_id', _b, 'recipients', _n, 'scheduled_for', _at));
end $heal$;
