create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql as $$ select null::uuid $$;
create or replace function auth.role() returns text language sql as $$ select 'service_role'::text $$;

create table courses (id uuid primary key, title text, published boolean default true);
create table groups (id uuid primary key, name text, course_id uuid, tier_id uuid, created_at timestamptz default now());
create table profiles (id uuid primary key, group_id uuid, name text, last_name text, telegram_username text);
create table student_course_groups (user_id uuid, course_id uuid, group_id uuid, is_main boolean, source text,
  updated_at timestamptz default now(), primary key (user_id, course_id));
create unique index student_course_groups_one_main on student_course_groups (user_id) where is_main;
create table enrollments (user_id uuid, course_id uuid, tier_id uuid, enrolled_at timestamptz not null default now(),
  unique (user_id, course_id));
create table admin_actions (id serial, actor_user_id uuid, action text, target_user_id uuid, target_resource_type text,
  target_resource_id uuid, details jsonb, created_at timestamptz default now());
create table xp_events (id serial, user_id uuid, reason text, ref_key text, amount int, created_at timestamptz);
create table user_xp (user_id uuid primary key, total_xp int);
create table lessons (id uuid primary key, module_id uuid);
create table modules (id uuid primary key, course_id uuid);
create table homework_assignments (id uuid primary key, module_id uuid);
create table homework_submissions (id uuid primary key default gen_random_uuid(), user_id uuid, assignment_id uuid,
  score numeric, score_is_stale boolean, submitted_at timestamptz default now());
create table challenge_task_messages (user_id uuid, group_id uuid, outcome text);
create table platform_settings (key text primary key, value jsonb);
create sequence course_move_refusals_seq;

CREATE OR REPLACE FUNCTION public.challenge_config()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select value from platform_settings where key = 'challenge'), '{}'::jsonb);
$function$
;

CREATE OR REPLACE FUNCTION public.challenge_scope_group_ids()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select g.id
  from groups g
  where g.id::text in (select jsonb_array_elements_text(coalesce(public.challenge_config()->'group_ids', '[]'::jsonb)))
     or g.course_id::text in (select jsonb_array_elements_text(coalesce(public.challenge_config()->'course_ids', '[]'::jsonb)));
$function$
;

CREATE OR REPLACE FUNCTION public.course_move_facts(_user_id uuid, _from_group_id uuid, _to_group_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with k as (
    select fg.id as from_group_id, fg.name as from_group, fg.course_id as from_group_course_id,
           tg.id as to_group_id, tg.name as to_group, tg.course_id as to_course_id, tc.title as to_course,
           case when fg.course_id is not null then 'move'
                when tg.course_id is not null then 'placement'
           end as kind
      from (select 1) as one
      left join public.groups fg on fg.id = _from_group_id
      left join public.groups tg on tg.id = _to_group_id
      left join public.courses tc on tc.id = tg.course_id
  ),
  counted as (
    select m.course_id, hs.submitted_at, (hs.score is null or coalesce(hs.score_is_stale, false)) as waiting
      from k
      join public.homework_submissions hs on hs.user_id = _user_id
      join public.homework_assignments a on a.id = hs.assignment_id
      join public.modules m on m.id = a.module_id
     where _user_id is not null
       and ((k.kind = 'move' and m.course_id = k.from_group_course_id)
         or (k.kind = 'placement' and m.course_id is not null and m.course_id <> k.to_course_id))
  ),
  src as (
    select c.course_id
      from counted c
     group by c.course_id
     order by count(*) filter (where c.waiting) desc, max(c.submitted_at) desc nulls last, c.course_id
     limit 1
  ),
  n as (select count(*) filter (where waiting)::int as waiting, count(*)::int as total from counted)
  select jsonb_build_object(
    'user_id', _user_id,
    'student', coalesce((select coalesce(nullif(btrim(coalesce(p.name, '') || ' ' || coalesce(p.last_name, '')), ''),
                                         '@' || nullif(btrim(p.telegram_username), ''))
                           from public.profiles p where p.id = _user_id), 'Talaba'),
    'kind', k.kind,
    'from_group_id', k.from_group_id, 'from_group', k.from_group,
    'from_course_id', case when k.kind = 'placement' then (select course_id from src) else k.from_group_course_id end,
    'from_course', case
       when k.kind = 'move' then (select c.title from public.courses c where c.id = k.from_group_course_id)
       when k.kind = 'placement' and n.waiting > 0 then
         (select string_agg(c.title, ', ' order by c.title) from public.courses c
           where c.id in (select course_id from counted where waiting))
       when k.kind = 'placement' then (select c.title from public.courses c where c.id = (select course_id from src))
     end,
    'to_group_id', k.to_group_id, 'to_group', k.to_group, 'to_course_id', k.to_course_id, 'to_course', k.to_course,
    'cross', coalesce(k.to_group_id is not null and k.to_course_id is not null
                      and k.from_group_id is distinct from k.to_group_id
                      and case k.kind when 'move' then k.from_group_course_id <> k.to_course_id
                                      when 'placement' then n.total > 0
                                      else false end, false),
    'old_course_waiting', coalesce(n.waiting, 0))
  from k, n;
$function$
;

CREATE OR REPLACE FUNCTION public.profiles_course_move_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _f jsonb;
  _waiting int;
  _override boolean;
begin
  -- old.group_id may be NULL (or a group without a course): course_move_facts judges that as a placement.
  _f := public.course_move_facts(new.id, old.group_id, new.group_id);
  if not coalesce((_f->>'cross')::boolean, false) then
    return null;   -- same course, a target without a course, or a placement with no other-course history
  end if;
  _waiting := coalesce((_f->>'old_course_waiting')::int, 0);
  _override := coalesce(current_setting('app.course_move_override', true), '') = 'on';
  if _waiting > 0 and not _override then
    perform nextval('public.course_move_refusals_seq');
    raise exception using
      errcode = 'P0001',
      message = format('cross_course_refused: %s boshqa kursga (%s) o''tkazilmadi: eski kursda (%s) %s ta vazifa hali baholanmagan. Avval ustoz ularni baholashi kerak. Hech kim ko''chirilmadi.',
                       _f->>'student', coalesce(_f->>'to_course', '?'), coalesce(_f->>'from_course', '?'), _waiting),
      detail = _f::text,
      hint = 'Challenge 6.0 faqat yangi o''quvchilar uchun (20260930181010).';
  end if;
  -- Allowed (nothing waits in the old course(s), or the owner's transaction-local override): record it.
  begin
    insert into public.admin_actions (actor_user_id, action, target_user_id, target_resource_type, target_resource_id, details)
    values (auth.uid(), 'cross_course_move', new.id, 'profile', new.id,
            _f || jsonb_build_object('override', _override, 'jwt_role', auth.role()));
  exception when others then
    raise warning 'cross_course_move audit row failed: %', sqlerrm;
  end;
  return null;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.rating_content_only(_course_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select _course_id is not null and coalesce((
    select (ps.value -> 'content_only_course_ids') ? _course_id::text
    from public.platform_settings ps
    where ps.key = 'rating_mode' and jsonb_typeof(ps.value -> 'content_only_course_ids') = 'array'
  ), false);
$function$
;

CREATE OR REPLACE FUNCTION public.rating_content_since(_course_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _v text;
begin
  if not public.rating_content_only(_course_id) then return null; end if;
  select ps.value ->> 'since' into _v from public.platform_settings ps where ps.key = 'rating_mode';
  begin
    return coalesce(_v::timestamptz, '-infinity'::timestamptz);
  exception when others then
    return '-infinity'::timestamptz;
  end;
end
$function$
;

CREATE OR REPLACE FUNCTION public.scg_check_group_course()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare _c uuid;
begin
  select course_id into _c from public.groups where id = new.group_id;
  if _c is null or _c <> new.course_id then
    raise exception 'student_course_groups: group % is not in course %', new.group_id, new.course_id
      using errcode = 'check_violation';
  end if;
  return new;
end
$function$
;

CREATE OR REPLACE FUNCTION public.scg_mirror_main_group()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare _course uuid;
begin
  if tg_op = 'UPDATE' and new.group_id is not distinct from old.group_id then return new; end if;
  begin
    select course_id into _course from public.groups where id = new.group_id;
    if new.group_id is null or _course is null then
      delete from public.student_course_groups where user_id = new.id and is_main;
      return new;
    end if;
    -- a secondary row of the new main course is replaced by the main row
    delete from public.student_course_groups where user_id = new.id and course_id = _course and not is_main;
    update public.student_course_groups
       set course_id = _course, group_id = new.group_id, source = 'main', updated_at = now()
     where user_id = new.id and is_main;
    if not found then
      insert into public.student_course_groups (user_id, course_id, group_id, is_main, source)
      values (new.id, _course, new.group_id, true, 'main');
    end if;
  exception when others then
    -- never fail the student's group assignment over the mirror; the drift is caught by student_course_groups_health
    raise warning 'scg_mirror_main_group(%): %', new.id, sqlerrm;
  end;
  return new;
end
$function$
;

CREATE OR REPLACE FUNCTION public.sync_group_enrollment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  _course uuid;
  _tier uuid;
begin
  if new.group_id is null then
    return new;
  end if;
  select g.course_id, g.tier_id into _course, _tier
  from public.groups g where g.id = new.group_id;
  if _course is null then
    return new;
  end if;
  insert into public.enrollments (user_id, course_id, tier_id)
  values (new.id, _course, _tier)
  on conflict (user_id, course_id) do update
    set tier_id = excluded.tier_id;  -- group tier is authoritative for its course
  return new;
end;
$function$
;

-- stub: course content resolver (lesson_complete:<lesson>, homework_*:<assignment>)
create or replace function public.xp_event_is_course_content(_reason text, _ref text, _course uuid) returns boolean
language sql stable as $$
  select case
    when _reason = 'lesson_complete' then exists (select 1 from lessons l join modules m on m.id = l.module_id
                                                  where l.id = split_part(_ref, ':', 2)::uuid and m.course_id = _course)
    when _reason in ('homework_submit','homework_high_score') then exists (
      select 1 from homework_assignments a join modules m on m.id = a.module_id
       where a.id = split_part(_ref, ':', 2)::uuid and m.course_id = _course)
    else false end
$$;

CREATE OR REPLACE FUNCTION public.user_course_content_xp_since(_uid uuid, _course_id uuid, _since timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(sum(e.amount), 0)::int
  from public.xp_events e
  where e.user_id = _uid
    and e.reason in ('lesson_complete', 'homework_submit', 'homework_high_score')
    and (_since is null or e.created_at >= _since)
    and public.xp_event_is_course_content(e.reason, e.ref_key, _course_id);
$function$
;

CREATE OR REPLACE FUNCTION public.user_course_join_floor(_uid uuid, _course_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select ec.enrolled_at
  from enrollments ec
  where ec.user_id = _uid
    and ec.course_id = _course_id
    and (
      exists (select 1 from enrollments eo
              where eo.user_id = _uid
                and eo.course_id <> _course_id
                and eo.enrolled_at < ec.enrolled_at)
      or exists (select 1 from xp_events e
                 where e.user_id = _uid
                   and e.created_at < ec.enrolled_at
                   and case
                         when e.reason = 'lesson_complete' then exists (
                           select 1 from lessons l join modules m on m.id = l.module_id
                           where l.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id <> _course_id)
                         when e.reason in ('homework_submit', 'homework_high_score') then exists (
                           select 1 from homework_assignments a join modules m on m.id = a.module_id
                           where a.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id <> _course_id)
                         else false
                       end)
    );
$function$
;

CREATE OR REPLACE FUNCTION public.user_group_rating_xp_all(_uid uuid, _course_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select x.total_xp from user_xp x where x.user_id = _uid), 0)
       - coalesce((
           select sum(e.amount)::int
           from xp_events e
           where e.user_id = _uid
             and e.reason in ('lesson_complete', 'homework_submit', 'homework_high_score')
             and (
               (e.reason = 'lesson_complete' and exists (
                 select 1 from lessons l join modules m on m.id = l.module_id
                 where l.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id <> _course_id))
               or (e.reason in ('homework_submit', 'homework_high_score') and exists (
                 select 1 from homework_assignments a join modules m on m.id = a.module_id
                 where a.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id <> _course_id))
             )
         ), 0)
       -- Prior-course floor (20260929192010). user_course_join_floor() is NULL unless the student
       -- came to this course from another one; then XP created before they enrolled here does not
       -- count here. Kept: lessons/homework that resolve to a course (this course counts; another
       -- course is already subtracted above, so nothing is subtracted twice) and challenge_* points
       -- (awarded only while the student is in a challenge-scope group, back-dated to the message).
       - coalesce((
           select sum(e.amount)::int
           from xp_events e
           where e.user_id = _uid
             and e.created_at < (select public.user_course_join_floor(_uid, _course_id))
             and case
                   when starts_with(e.reason, 'challenge_') then false
                   when e.reason = 'lesson_complete' then not exists (
                     select 1 from lessons l join modules m on m.id = l.module_id
                     where l.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id is not null)
                   when e.reason in ('homework_submit', 'homework_high_score') then not exists (
                     select 1 from homework_assignments a join modules m on m.id = a.module_id
                     where a.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id is not null)
                   else true
                 end
         ), 0);
$function$
;

CREATE OR REPLACE FUNCTION public.user_group_rating_xp_since_all(_uid uuid, _course_id uuid, _since timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((
           select sum(e.amount)::int from xp_events e
           where e.user_id = _uid and e.created_at >= _since
         ), 0)
       - coalesce((
           select sum(e.amount)::int
           from xp_events e
           where e.user_id = _uid
             and e.created_at >= _since
             and e.reason in ('lesson_complete', 'homework_submit', 'homework_high_score')
             and (
               (e.reason = 'lesson_complete' and exists (
                 select 1 from lessons l join modules m on m.id = l.module_id
                 where l.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id <> _course_id))
               or (e.reason in ('homework_submit', 'homework_high_score') and exists (
                 select 1 from homework_assignments a join modules m on m.id = a.module_id
                 where a.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id <> _course_id))
             )
         ), 0)
       -- Prior-course floor (20260929192010). user_course_join_floor() is NULL unless the student
       -- came to this course from another one; then XP created before they enrolled here does not
       -- count here. Kept: lessons/homework that resolve to a course (this course counts; another
       -- course is already subtracted above, so nothing is subtracted twice) and challenge_* points
       -- (awarded only while the student is in a challenge-scope group, back-dated to the message).
       - coalesce((
           select sum(e.amount)::int
           from xp_events e
           where e.user_id = _uid and e.created_at >= _since
             and e.created_at < (select public.user_course_join_floor(_uid, _course_id))
             and case
                   when starts_with(e.reason, 'challenge_') then false
                   when e.reason = 'lesson_complete' then not exists (
                     select 1 from lessons l join modules m on m.id = l.module_id
                     where l.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id is not null)
                   when e.reason in ('homework_submit', 'homework_high_score') then not exists (
                     select 1 from homework_assignments a join modules m on m.id = a.module_id
                     where a.id = split_part(e.ref_key, ':', 2)::uuid and m.course_id is not null)
                   else true
                 end
         ), 0);
$function$
;

CREATE OR REPLACE FUNCTION public.user_group_rating_xp(_uid uuid, _course_id uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case
    when z.cs is null then public.user_group_rating_xp_all(_uid, _course_id)
    else public.user_group_rating_xp_all(_uid, _course_id)
       - public.user_group_rating_xp_since_all(_uid, _course_id, z.cs)
       + public.user_course_content_xp_since(_uid, _course_id, z.cs)
  end
  from (select public.rating_content_since(_course_id) as cs) z;
$function$
;

create trigger trg_profiles_aa_course_move_guard after update of group_id on profiles for each row
  when (old.group_id is distinct from new.group_id and new.group_id is not null) execute function profiles_course_move_guard();
create trigger trg_profiles_scg_mirror after insert or update of group_id on profiles for each row execute function scg_mirror_main_group();
create trigger trg_profiles_sync_group_enrollment after insert or update of group_id on profiles for each row
  when (new.group_id is not null) execute function sync_group_enrollment();
create trigger trg_scg_check_group_course before insert or update on student_course_groups for each row execute function scg_check_group_course();

-- data
insert into platform_settings values
  ('challenge', '{"course_ids":["00000000-0000-0000-0000-0000000000c6"]}'),
  ('rating_mode', '{"since":"2026-10-08T09:24:41Z","content_only_course_ids":["00000000-0000-0000-0000-0000000000c6","00000000-0000-0000-0000-0000000000c7"]}');
insert into courses values ('00000000-0000-0000-0000-0000000000c5','AI CREATORS 5.0',false),
  ('00000000-0000-0000-0000-0000000000c6','AI CREATORS CHALLENGE 6.0',false),
  ('00000000-0000-0000-0000-0000000000c7','AI CREATORS CHALLENGE 7.0',true);
insert into groups values ('00000000-0000-0000-0000-00000000005a','1-GURUH PRE 5.0','00000000-0000-0000-0000-0000000000c5',null,'2026-06-01'),
  ('00000000-0000-0000-0000-00000000006a','AC CHALLENGE | 1-GURUH','00000000-0000-0000-0000-0000000000c6',null,'2026-09-20'),
  ('00000000-0000-0000-0000-00000000007a','AC CHALLENGE 7.0 | 1-GURUH','00000000-0000-0000-0000-0000000000c7',null,'2026-10-30');
insert into modules values ('00000000-0000-0000-0000-0000000006d1','00000000-0000-0000-0000-0000000000c6'),
  ('00000000-0000-0000-0000-0000000007d1','00000000-0000-0000-0000-0000000000c7');
insert into lessons values ('00000000-0000-0000-0000-00000000611e','00000000-0000-0000-0000-0000000006d1'),
  ('00000000-0000-0000-0000-00000000711e','00000000-0000-0000-0000-0000000007d1');
insert into homework_assignments values ('00000000-0000-0000-0000-0000000006a1','00000000-0000-0000-0000-0000000006d1');
-- u1: 6.0 student with challenge points + a 6.0 lesson + WAITING 6.0 homework
insert into profiles (id, group_id, name) values ('00000000-0000-0000-0000-0000000000a1', null, 'Ali');
update profiles set group_id = '00000000-0000-0000-0000-00000000006a' where id = '00000000-0000-0000-0000-0000000000a1';
update enrollments set enrolled_at = '2026-09-25' where user_id = '00000000-0000-0000-0000-0000000000a1';
insert into xp_events (user_id, reason, ref_key, amount, created_at) values
  ('00000000-0000-0000-0000-0000000000a1','challenge_chat','ch_chat:1:1',50,'2026-10-02'),
  ('00000000-0000-0000-0000-0000000000a1','lesson_complete','lesson_complete:00000000-0000-0000-0000-00000000611e',10,'2026-10-03'),
  ('00000000-0000-0000-0000-0000000000a1','daily_active','d:1',5,'2026-10-04');
insert into user_xp values ('00000000-0000-0000-0000-0000000000a1', 65);
insert into homework_submissions (user_id, assignment_id, score) values ('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000006a1', null);
-- u2: 6.0 student ALREADY enrolled in 7.0 earlier (pre-enrollment) with challenge points
insert into profiles (id, group_id, name) values ('00000000-0000-0000-0000-0000000000a2', null, 'Vali');
update profiles set group_id = '00000000-0000-0000-0000-00000000006a' where id = '00000000-0000-0000-0000-0000000000a2';
update enrollments set enrolled_at = '2026-09-25' where user_id = '00000000-0000-0000-0000-0000000000a2';
insert into enrollments (user_id, course_id, enrolled_at) values ('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000c7','2026-09-01');
insert into xp_events (user_id, reason, ref_key, amount, created_at) values
  ('00000000-0000-0000-0000-0000000000a2','challenge_chat','ch_chat:2:1',40,'2026-10-02');
insert into user_xp values ('00000000-0000-0000-0000-0000000000a2', 40);
