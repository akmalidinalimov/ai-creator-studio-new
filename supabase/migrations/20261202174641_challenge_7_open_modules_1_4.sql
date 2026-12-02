-- Challenge 7.0: open modules 1–4 to every student and tell them (owner, 2026-12-02: "open module 4 lesson for everyone";
-- chose "Open modules 1–4 for all" + "Both" announcements).
--
-- 1. ACCESS. Every 7.0 student is on the one tier «AC CHALLENGE 7.0» (149 enrollments, all 5 groups point at it), limit 1.
--    Raise it to 4: modules 1 Tanishish · 2 Rasm (11 lessons) · 3 Video (11) · 4 Claude/Codex (8). Module 5 «AI BILAN
--    DAROMAD TOPISH» stays closed (it opens per student when module 4 is finished — separate PR); the BONUS module stays
--    open (modules.always_open). Everything reads the limit live (has_module_access, lesson-video-url, my_module_limit, the
--    Mini App, the bot, the reminders), so nothing else changes. Guarded on the current value: a replay, or a limit
--    already changed by hand in Admin → Kurslar → Tariflar, is left alone.
-- 2. DM, in each student's language, through the normal broadcast pipeline (one broadcasts row + one pending
--    broadcast_deliveries row per 7.0 student who pressed Start, active, not archived, not staff). Recipients come from
--    student_course_groups, so a student whose 7.0 place is a SECONDARY course is included. The broadcast-drainer defers
--    quiet hours (22–08 Tashkent) to 08:00 and records every outcome. Respects the broadcast kill-switch.
-- 3. Group post (uz) in each 7.0 group's NETWORKING topic, same chat resolution as group_room_targets()
--    (daily_task_chat_id, else group_telegram_chat_id). Groups without students (4-GURUH today) or without a NETWORKING
--    topic (KANAL) are skipped, like group-room. Daytime (08–21 Tashkent): posts at once; otherwise a one-shot cron at
--    the next 08:30 Tashkent calls announce_7_modules_1_4_groups(), which posts once (audit marker) and unschedules
--    itself. Through ops_net_post (purpose 'module_7_1_4_announcement').
-- Numbers in the copy were checked on 2026-12-02: 11 + 11 + 8 = 30 published lessons in modules 2–4; +20 XP per lesson
-- (xp_on_lesson_complete). Replay-safe: one audit marker per part.

-- ── 1. access ──
do $$
declare _n int;
begin
  update public.course_tiers set module_limit = 4
   where id = 'e92b3d8d-b689-48d7-af00-572a8b870b63'
     and course_id = 'a13b606e-11d3-47e5-a2ff-6815790f7311'
     and module_limit = 1;
  get diagnostics _n = row_count;
  if _n = 1 then
    insert into public.admin_actions (actor_user_id, action, details)
    values (null, 'course_tier_module_limit_changed', jsonb_build_object(
      'tier_id', 'e92b3d8d-b689-48d7-af00-572a8b870b63', 'tier', 'AC CHALLENGE 7.0', 'from', 1, 'to', 4,
      'migration', '20261202174641'));
  else
    raise notice '7.0 modules 1-4: tier already changed (module_limit is not 1) — left as it is';
  end if;
end $$;

-- ── 3. the group-post function (2. is below) ──
create or replace function public.announce_7_modules_1_4_groups()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  _marker constant text := 'module_7_1_4_groups_20261202';
  _tok text;
  _g record;
  _posts jsonb := '[]'::jsonb;
  _text constant text :=
    '🎉 <b>2, 3 va 4-modullar ochildi!</b>' || E'\n\n' ||
    'Endi hammangizga ochiq:' || E'\n' ||
    '🎨 «<b>AI bilan professional rasm qilish</b>» — 11 ta dars' || E'\n' ||
    '🎬 «<b>AI bilan pro videolar tayyorlash</b>» — 11 ta dars' || E'\n' ||
    '⚙️ «<b>Claude AI va Codex bilan avtomatlashtirish</b>» — 8 ta dars' || E'\n\n' ||
    '▶️ Boshlash: botdagi «🚀 Ilovani ochish» tugmasi → Darslar.' || E'\n\n' ||
    '📚 Har bir dars — <b>+20 ball</b>.' || E'\n\n' ||
    'Natijalaringizni kutamiz 🚀';
begin
  -- the one-shot never runs twice, whatever happens below
  perform cron.unschedule(jobid) from cron.job where jobname = 'announce-7-modules-1-4-groups';
  if exists (select 1 from public.admin_actions where action = 'group_announcement_posted' and details->>'marker' = _marker) then
    return jsonb_build_object('status', 'already');
  end if;
  select value->>'bot_token' into _tok from public.platform_settings where key = 'telegram';
  if coalesce(_tok, '') = '' then
    insert into public.admin_actions (actor_user_id, action, details)
    values (null, 'group_announcement_failed', jsonb_build_object('marker', _marker, 'error', 'no bot token'));
    return jsonb_build_object('status', 'no_token');
  end if;
  for _g in
    select g.name, x.chat, g.networking_thread_id thread
      from public.groups g
      cross join lateral (select coalesce(g.daily_task_chat_id, public.group_telegram_chat_id(g.id)) as chat) x
     where g.course_id = 'a13b606e-11d3-47e5-a2ff-6815790f7311'
       and x.chat is not null and g.networking_thread_id is not null
       and exists (select 1 from public.student_course_groups s join public.profiles p on p.id = s.user_id
                    where s.group_id = g.id and p.status = 'active' and p.archived_at is null)
     order by g.name
  loop
    perform public.ops_net_post(
      p_url        := 'https://api.telegram.org/bot' || _tok || '/sendMessage',
      p_body       := jsonb_build_object('chat_id', _g.chat, 'message_thread_id', _g.thread, 'text', _text,
                                         'parse_mode', 'HTML', 'disable_web_page_preview', true),
      p_headers    := jsonb_build_object('Content-Type', 'application/json'),
      p_purpose    := 'module_7_1_4_announcement',
      p_timeout_ms := 10000);
    _posts := _posts || jsonb_build_object('group', _g.name, 'chat', _g.chat, 'thread', _g.thread);
  end loop;
  insert into public.admin_actions (actor_user_id, action, details)
  values (null, 'group_announcement_posted', jsonb_build_object('marker', _marker, 'migration', '20261202174641', 'posts', _posts));
  return jsonb_build_object('status', 'posted', 'posts', _posts);
end
$function$;

revoke execute on function public.announce_7_modules_1_4_groups() from public, anon, authenticated;
grant execute on function public.announce_7_modules_1_4_groups() to service_role;

-- ── 2. DMs + scheduling 3. ──
do $$
declare
  _course constant uuid := 'a13b606e-11d3-47e5-a2ff-6815790f7311';
  _marker_dm constant text := 'module_7_1_4_dm_20261202';
  _uz constant text :=
    '🎉 <b>2, 3 va 4-modullar ochildi!</b>' || E'\n\n' ||
    'Endi sizga ochiq:' || E'\n' ||
    '🎨 «<b>AI bilan professional rasm qilish</b>» — 11 ta dars' || E'\n' ||
    '🎬 «<b>AI bilan pro videolar tayyorlash</b>» — 11 ta dars' || E'\n' ||
    '⚙️ «<b>Claude AI va Codex bilan avtomatlashtirish</b>» — 8 ta dars' || E'\n\n' ||
    '▶️ Boshlash: «🚀 Ilovani ochish» tugmasi → Darslar.' || E'\n\n' ||
    '📚 Har bir dars — <b>+20 ball</b>.' || E'\n\n' ||
    'Omad! Natijalaringizni kutamiz 🚀';
  _ru constant text :=
    '🎉 <b>Открыты модули 2, 3 и 4!</b>' || E'\n\n' ||
    'Теперь вам доступны:' || E'\n' ||
    '🎨 «<b>AI bilan professional rasm qilish</b>» (изображения с AI) — 11 уроков' || E'\n' ||
    '🎬 «<b>AI bilan pro videolar tayyorlash</b>» (видео с AI) — 11 уроков' || E'\n' ||
    '⚙️ «<b>Claude AI va Codex bilan avtomatlashtirish</b>» (автоматизация) — 8 уроков' || E'\n\n' ||
    '▶️ Как начать: кнопка «🚀 Ilovani ochish» → Darslar.' || E'\n\n' ||
    '📚 Каждый урок — <b>+20 баллов</b>.' || E'\n\n' ||
    'Удачи! Ждём ваши результаты 🚀';
  _en constant text :=
    '🎉 <b>Modules 2, 3 and 4 are open!</b>' || E'\n\n' ||
    'Now open to you:' || E'\n' ||
    '🎨 «<b>AI bilan professional rasm qilish</b>» (images with AI) — 11 lessons' || E'\n' ||
    '🎬 «<b>AI bilan pro videolar tayyorlash</b>» (video with AI) — 11 lessons' || E'\n' ||
    '⚙️ «<b>Claude AI va Codex bilan avtomatlashtirish</b>» (automation) — 8 lessons' || E'\n\n' ||
    '▶️ To start: the «🚀 Ilovani ochish» button → Darslar.' || E'\n\n' ||
    '📚 Each lesson — <b>+20 points</b>.' || E'\n\n' ||
    'Good luck! We can''t wait to see your results 🚀';
  _bid uuid;
  _n int;
  _local timestamp := now() at time zone 'Asia/Tashkent';
  _at date;
begin
  if exists (select 1 from public.admin_actions where action = 'broadcast_created' and details->>'marker' = _marker_dm) then
    raise notice '7.0 modules 1-4 DMs already queued';
  elsif coalesce((select (value->>'enabled')::boolean from public.platform_settings where key = 'broadcast'), false) is not true then
    raise notice 'broadcast kill-switch is off, no DMs queued';
  else
    insert into public.broadcasts (course_id, created_by, image_path, body_uz, body_ru, body_en,
                                   button_label, button_url, mode, status, started_at)
    values (_course, null, null, _uz, _ru, _en, null, null, 'all', 'sending', now())
    returning id into _bid;

    insert into public.broadcast_deliveries (broadcast_id, user_id, telegram_id, scheduled_for)
    select distinct on (p.telegram_id) _bid, p.id, p.telegram_id, now()
      from public.student_course_groups s
      join public.groups g on g.id = s.group_id
      join public.profiles p on p.id = s.user_id
     where g.course_id = _course
       and p.telegram_id is not null
       and p.telegram_write_access_at is not null
       and p.status = 'active' and p.archived_at is null
       and not exists (select 1 from public.user_roles r
                        where r.user_id = p.id and r.role in ('admin', 'superadmin', 'teacher'))
     order by p.telegram_id, p.created_at desc;
    get diagnostics _n = row_count;
    if _n > 400 then
      raise exception 'ABORT: % recipients — more than the whole 7.0 cohort', _n;
    end if;
    update public.broadcasts set total = _n,
           status = case when _n = 0 then 'done' else status end,
           finished_at = case when _n = 0 then now() end
     where id = _bid;
    insert into public.admin_actions (actor_user_id, action, details)
    values (null, 'broadcast_created', jsonb_build_object(
      'broadcast_id', _bid, 'course_id', _course, 'mode', 'all', 'total', _n, 'has_image', false,
      'marker', _marker_dm, 'migration', '20261202174641'));
  end if;

  -- group posts: now in daytime, else a one-shot at the next 08:30 Tashkent
  if extract(hour from _local) between 8 and 21 then
    perform public.announce_7_modules_1_4_groups();
  else
    _at := case when _local::time < time '08:30' then _local::date else _local::date + 1 end;
    perform cron.unschedule(jobid) from cron.job where jobname = 'announce-7-modules-1-4-groups';
    perform cron.schedule('announce-7-modules-1-4-groups',
      format('30 3 %s %s *', extract(day from _at)::int, extract(month from _at)::int),   -- 03:30 UTC = 08:30 Tashkent
      $cmd$ select public.announce_7_modules_1_4_groups() $cmd$);
    raise notice '7.0 modules 1-4 group posts scheduled for % 08:30 Tashkent', _at;
  end if;
end $$;
