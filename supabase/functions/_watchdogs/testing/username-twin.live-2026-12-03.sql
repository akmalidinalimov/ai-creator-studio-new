-- LIVE pg_get_functiondef, byte for byte, 2026-12-03 (md5-asserted by username-twin-check.ts): xp_level_for, award_xp,
-- reconcile_all_xp, teacher_group_pairs, xp_on_student_module_impact, teacher_engagement_xp_candidates,
-- sync_primary_group_teacher, identity_split_pairs, student_group_for_course, homework_group_for_submission,
-- reconcile_teacher_dm_queue. Do not edit.
CREATE OR REPLACE FUNCTION public.xp_level_for(_total integer)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$ select greatest(1, floor((50 + sqrt(2500 + 200.0 * greatest(_total, 0))) / 100))::int $function$;

CREATE OR REPLACE FUNCTION public.award_xp(_user uuid, _amount integer, _reason text, _ref text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _inserted boolean;
begin
  if _user is null or _amount is null or _amount <= 0 then return; end if;
  insert into public.xp_events (user_id, amount, reason, ref_key)
  values (_user, _amount, _reason, _ref)
  on conflict (user_id, ref_key) do nothing;
  get diagnostics _inserted = row_count;
  if _inserted then
    insert into public.user_xp as ux (user_id, total_xp, level, updated_at)
    values (_user, _amount, public.xp_level_for(_amount), now())
    on conflict (user_id) do update
      set total_xp = ux.total_xp + excluded.total_xp,
          level = public.xp_level_for(ux.total_xp + excluded.total_xp),
          updated_at = now();
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_all_xp()
 RETURNS TABLE(source text, awarded integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _lc int := 0; _hs int := 0; _hh int := 0; _da int := 0;
begin
  insert into public.xp_events (user_id, amount, reason, ref_key, created_at)
  select lp.user_id, 20, 'lesson_complete', 'lesson:' || lp.lesson_id::text, coalesce(lp.completed_at, now())
  from public.lesson_progress lp join auth.users u on u.id = lp.user_id
  where lp.completed_at is not null
  on conflict (user_id, ref_key) do nothing;
  get diagnostics _lc = row_count;

  insert into public.xp_events (user_id, amount, reason, ref_key, created_at)
  select hs.user_id, 15, 'homework_submit', 'hw_submit:' || hs.assignment_id::text, coalesce(hs.submitted_at, now())
  from public.homework_submissions hs join auth.users u on u.id = hs.user_id
  on conflict (user_id, ref_key) do nothing;
  get diagnostics _hs = row_count;

  insert into public.xp_events (user_id, amount, reason, ref_key, created_at)
  select hs.user_id, 25, 'homework_high_score', 'hw_score:' || hs.assignment_id::text, coalesce(hs.scored_at, hs.submitted_at, now())
  from public.homework_submissions hs join auth.users u on u.id = hs.user_id
  where hs.score is not null and hs.score >= 9
  on conflict (user_id, ref_key) do nothing;
  get diagnostics _hh = row_count;

  insert into public.xp_events (user_id, amount, reason, ref_key, created_at)
  select d.user_id, 5, 'daily_active', 'day:' || d.watch_date::text,
         coalesce(d.updated_at, (d.watch_date + time '12:00') at time zone 'UTC')
  from public.daily_watch_summary d join auth.users u on u.id = d.user_id
  on conflict (user_id, ref_key) do nothing;
  get diagnostics _da = row_count;

  -- Only rebuild totals when something was actually filled (normally 0 → no-op).
  if (_lc + _hs + _hh + _da) > 0 then
    insert into public.user_xp (user_id, total_xp, level, updated_at)
    select e.user_id, sum(e.amount)::int, public.xp_level_for(sum(e.amount)::int), now()
    from public.xp_events e
    group by e.user_id
    on conflict (user_id) do update
      set total_xp = excluded.total_xp, level = excluded.level, updated_at = now();
  end if;

  return query values
    ('lesson_complete', _lc), ('homework_submit', _hs),
    ('homework_high_score', _hh), ('daily_active', _da);
end;
$function$;

CREATE OR REPLACE FUNCTION public.teacher_group_pairs()
 RETURNS TABLE(group_id uuid, teacher_id uuid, is_primary boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- (20260930183000) primary ∪ co-teachers, one row per (group, teacher)
  select x.group_id, x.teacher_id, bool_or(x.is_primary)
  from (
    select g.id, g.teacher_id, true from public.groups g where g.teacher_id is not null
    union all
    select gt.group_id, gt.teacher_id, false from public.group_teachers gt
  ) as x(group_id, teacher_id, is_primary)
  group by x.group_id, x.teacher_id;
$function$;

CREATE OR REPLACE FUNCTION public.xp_on_student_module_impact()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _teacher uuid;
begin
  -- Every teacher of the student's group, co-teachers too (20260930183000); each is paid once per student
  -- and module (award_xp is idempotent per teacher and ref key).
  for _teacher in
    select tp.teacher_id
    from public.profiles p
    join public.teacher_group_pairs() tp on tp.group_id = p.group_id
    where p.id = new.profile_id
    order by tp.is_primary desc, tp.teacher_id
  loop
    begin
      perform public.award_xp(_teacher, 25, 'teacher_impact',
        'timpact:mod:' || new.profile_id::text || ':' || new.module_id::text);
    exception when others then
      raise warning 'xp_on_student_module_impact skipped (%, %, %): %', new.profile_id, new.module_id, _teacher, sqlerrm;
    end;
  end loop;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.teacher_engagement_xp_candidates(p_lookback_hours integer DEFAULT 26)
 RETURNS TABLE(teacher_id uuid, amount integer, reason text, ref_key text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with tg as (
    select pr.group_id as gid, pr.teacher_id as tid, pr.is_primary, p.telegram_id as t_tgid
    from public.teacher_group_pairs() pr
    join public.profiles p on p.id = pr.teacher_id
  ),
  staff_ids as (
    select distinct ur.user_id as sid from public.user_roles ur
    where ur.role in ('teacher'::app_role, 'admin'::app_role, 'superadmin'::app_role)
  ),
  dq as (
    select distinct tg.gid, gme.telegram_chat_id as chat, gme.telegram_thread_id as thread, gme.sent_at as q_at
    from public.group_message_events gme
    join tg on tg.gid = gme.group_id
    where gme.sent_at >= now() - make_interval(hours => p_lookback_hours)
      and gme.profile_id is not null and gme.profile_id not in (select sid from staff_ids)
      and (gme.mentions_teacher or gme.has_ustoz
           or (gme.reply_to_user_id is not null and tg.t_tgid is not null and gme.reply_to_user_id = tg.t_tgid
               and gme.reply_to_message_id is distinct from gme.telegram_thread_id))
  ),
  answered as (
    select dq.gid, dq.chat, dq.q_at, a.profile_id as aid
    from dq
    join lateral (
      select x.sent_at, x.profile_id
      from public.group_message_events x
      where x.telegram_chat_id = dq.chat and x.telegram_thread_id is not distinct from dq.thread
        and x.sent_at > dq.q_at and x.profile_id in (select sid from staff_ids)
      order by x.sent_at, x.telegram_message_id
      limit 1
    ) a on true
    where a.sent_at - dq.q_at <= interval '6 hours'
  ),
  answer_pay as (
    select distinct on (k.ref) k.ref, k.tid
    from (
      select 'tanswer:' || an.chat::text || ':' || ((extract(epoch from an.q_at) * 1000000)::bigint)::text as ref,
             coalesce((select tg.tid from tg where tg.gid = an.gid and tg.tid = an.aid),
                      (select tg.tid from tg where tg.gid = an.gid and tg.is_primary)) as tid
      from answered an
    ) k
    where k.tid is not null
    order by k.ref, k.tid
  ),
  qc as (
    select t.tid
    from (select distinct tg.tid from tg) t
    where exists (
        select 1 from public.homework_submissions hs
        where hs.scored_by = t.tid
          and (hs.scored_at at time zone 'Asia/Tashkent')::date = (now() at time zone 'Asia/Tashkent')::date)
      and not exists (
        select 1 from public.homework_submissions hs2
        join public.profiles pr on pr.id = hs2.user_id
        join tg g2 on g2.gid = pr.group_id
        where g2.tid = t.tid and hs2.score is null and hs2.submitted_at is not null)
  )
  select ap.tid, 8, 'teacher_answer', ap.ref
  from answer_pay ap
  where not exists (select 1 from public.xp_events e where e.ref_key = ap.ref and e.reason = 'teacher_answer')
  union all
  select qc.tid, 20, 'teacher_queue_clear',
         'tqueueclear:' || qc.tid::text || ':' || ((now() at time zone 'Asia/Tashkent')::date)::text
  from qc;
$function$;

CREATE OR REPLACE FUNCTION public.sync_primary_group_teacher()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'UPDATE' and new.teacher_id is distinct from old.teacher_id and old.teacher_id is not null then
    delete from public.group_teachers
     where group_id = new.id and teacher_id = old.teacher_id and is_primary = true;
  end if;
  if new.teacher_id is not null then
    insert into public.group_teachers (group_id, teacher_id, is_primary, created_by)
    values (new.id, new.teacher_id, true, auth.uid())
    on conflict (group_id, teacher_id) do update set is_primary = true;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.identity_split_pairs()
 RETURNS TABLE(a_id uuid, b_id uuid, username text, a_group uuid, b_group uuid, b_empty boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  -- B: a profile known only by username (telegram_id NULL); A: the profile of the Telegram user the bot has seen
  -- using that username. Both active, not archived. b_empty: B never did anything (safe to retire).
  with seen as (
    select distinct on (lower(w.from_username)) lower(w.from_username) as uname, w.from_user_id as tid
      from public.webhook_inbox w
     where w.from_username is not null and w.from_user_id is not null
       and w.received_at > now() - interval '60 days'
     order by lower(w.from_username), w.received_at desc
  )
  select a.id, b.id, b.telegram_username, a.group_id, b.group_id,
         not exists (select 1 from public.xp_events e where e.user_id = b.id)
         and not exists (select 1 from public.homework_submissions h where h.user_id = b.id)
         and not exists (select 1 from public.lesson_progress l where l.user_id = b.id)
         and not exists (select 1 from public.challenge_task_submissions s where s.user_id = b.id)
    from public.profiles b
    join seen on seen.uname = lower(replace(b.telegram_username, '@', ''))
    join public.profiles a on a.telegram_id = seen.tid and a.id <> b.id
   where b.telegram_id is null
     and b.status = 'active' and b.archived_at is null
     and a.status = 'active' and a.archived_at is null
     and not exists (select 1 from public.user_roles r where r.user_id in (a.id, b.id)
                      and r.role in ('admin', 'superadmin', 'teacher'))
$function$;

CREATE OR REPLACE FUNCTION public.student_group_for_course(_uid uuid, _course uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(
    (select s.group_id from public.student_course_groups s
      where s.user_id = _uid and s.course_id = _course and not s.is_main),
    (select p.group_id from public.profiles p where p.id = _uid));
$function$;

CREATE OR REPLACE FUNCTION public.homework_group_for_submission(_sid uuid)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(
    (select public.student_group_for_course(hs.user_id, m.course_id)
       from public.homework_submissions hs
       join public.homework_assignments a on a.id = hs.assignment_id
       join public.modules m on m.id = a.module_id
      where hs.id = _sid),
    -- a task row that cannot be resolved falls back to the main group (never NULL into a teacher check)
    (select p.group_id from public.homework_submissions hs join public.profiles p on p.id = hs.user_id where hs.id = _sid));
$function$;

CREATE OR REPLACE FUNCTION public.reconcile_teacher_dm_queue()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _n1 int := 0; _n2 int := 0;
  _tash timestamptz := now() + interval '5 hours';
  _hour int := extract(hour from _tash)::int;
  _sched timestamptz;
  _bot_username text;
begin
  if _hour >= 22 then _sched := date_trunc('day', _tash) + interval '1 day' + interval '8 hours' - interval '5 hours';
  elsif _hour < 8 then _sched := date_trunc('day', _tash) + interval '8 hours' - interval '5 hours';
  else _sched := now(); end if;

  select value->>'bot_username' into _bot_username from platform_settings where key = 'telegram';
  _bot_username := coalesce(_bot_username, ''); -- degraded-but-still-valid https URL, mirrors submit-homework's own fallback

  -- Pass 1: RE-OPEN the existing row when the same (submission, teacher, url) row exists but
  -- predates the cycle (unique index forbids a duplicate insert). The drainer redelivers it.
  with cycles as (
    select hs.id, hs.user_id, hs.attempt_number, hs.submitted_at,
           case when hs.source = 'miniapp'
                then 'https://t.me/' || _bot_username || '?start=hw_' || hs.id::text || '_' || coalesce(hs.attempt_number, 1)::text
                else hs.telegram_message_url end as expected_url
    from homework_submissions hs
    where hs.source in ('telegram_topic', 'miniapp')
      and (hs.score is null or hs.score_is_stale)
      and hs.submitted_at > now() - interval '48 hours'
      and hs.submitted_at < now() - interval '10 minutes'
  )
  update homework_teacher_dm_queue q set
    sent_at = null, error = null, retry_count = 0,
    scheduled_for = _sched, queued_for_quiet_hours = (_hour >= 22 or _hour < 8),
    created_at = now(),
    assignment_title = case when q.assignment_title like '%(tiklandi)%' then q.assignment_title
                            else q.assignment_title || ' (tiklandi)' end
  from cycles hs
  join profiles p on p.id = hs.user_id
  join (
    select g.id, g.teacher_id from groups g where g.teacher_id is not null
    union
    select gt.group_id as id, gt.teacher_id from group_teachers gt
  ) g on g.id = public.homework_group_for_submission(hs.id) /* multi-course PR2 */
  where q.submission_id = hs.id and q.teacher_id = g.teacher_id
    and q.message_url = hs.expected_url
    and not exists (select 1 from homework_teacher_dm_queue q2
                     where q2.submission_id = hs.id and q2.teacher_id = g.teacher_id
                       and q2.created_at >= hs.submitted_at - interval '2 minutes');
  get diagnostics _n1 = row_count;

  -- Pass 2: INSERT for cycles whose URL is new (no matching row exists).
  with cycles as (
    select hs.id, hs.user_id, hs.attempt_number, hs.submitted_at, hs.assignment_id,
           case when hs.source = 'miniapp'
                then 'https://t.me/' || _bot_username || '?start=hw_' || hs.id::text || '_' || coalesce(hs.attempt_number, 1)::text
                else hs.telegram_message_url end as expected_url
    from homework_submissions hs
    where hs.source in ('telegram_topic', 'miniapp')
      and (hs.score is null or hs.score_is_stale)
      and hs.submitted_at > now() - interval '48 hours'
      and hs.submitted_at < now() - interval '10 minutes'
  )
  insert into homework_teacher_dm_queue
    (submission_id, teacher_id, student_id, group_id, module_id, assignment_id,
     module_number, task_number, assignment_title, student_name, message_url,
     scheduled_for, queued_for_quiet_hours)
  select hs.id, g.teacher_id, hs.user_id, g.id, a.module_id, a.id,
         m.position + 1, case when a.parent_id is not null then coalesce(a.sap_number, a.task_number, 1) else coalesce(a.task_number, 1) end,
         a.title || ' (tiklandi)',
         (coalesce(nullif(trim(coalesce(p.name,'') || ' ' || coalesce(p.last_name,'')), ''), '—')
           || case when coalesce(p.telegram_username,'') <> '' then ' (@' || replace(p.telegram_username,'@','') || ')' else '' end),
         hs.expected_url,
         _sched, (_hour >= 22 or _hour < 8)
  from cycles hs
  join profiles p on p.id = hs.user_id
  join (
    select g.id, g.teacher_id from groups g where g.teacher_id is not null
    union
    select gt.group_id as id, gt.teacher_id from group_teachers gt
  ) g on g.id = public.homework_group_for_submission(hs.id) /* multi-course PR2 */
  join homework_assignments a on a.id = hs.assignment_id
  join modules m on m.id = a.module_id
  where hs.expected_url is not null
    and not exists (select 1 from homework_teacher_dm_queue q2
                     where q2.submission_id = hs.id and q2.teacher_id = g.teacher_id
                       and q2.created_at >= hs.submitted_at - interval '2 minutes')
    and not exists (select 1 from homework_teacher_dm_queue q3
                     where q3.submission_id = hs.id and q3.teacher_id = g.teacher_id and q3.message_url = hs.expected_url)
  on conflict do nothing;
  get diagnostics _n2 = row_count;

  if (_n1 + _n2) > 0 then raise log 'reconcile_teacher_dm_queue: reopened %, inserted %', _n1, _n2; end if;
  return _n1 + _n2;
end;
$function$;
