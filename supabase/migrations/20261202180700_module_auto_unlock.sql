-- AI CREATORS CHALLENGE 7.0: the NEXT MODULE OPENS BY ITSELF when a student has watched every lesson of the module
-- before it (owner, 2026-12-02: "open next module when someone finishes the previous module automatically";
-- chose "finished = watched all lessons" and "a personal bot DM when it opens").
--
-- THE RULE (per student, opt-in per tier)
--   A tier with course_tiers.auto_unlock_next = true and a module_limit opens modules 1..module_limit to everyone (as
--   before). On top of that, when a student has completed (lesson_progress.completed_at) EVERY published lesson of
--   their LAST open module (the "frontier", rank = their effective limit), the next module opens for THEM:
--   enrollments.unlocked_through is raised by one, and it repeats while the newly opened module is also complete.
--   Modules are ranked exactly as has_module_access ranks them: row_number() over (order by position, created_at).
--   A module counts only while it is ACCESSIBLE (has_module_access at that moment) — students may write their own
--   lesson_progress rows, so completions of a still-locked module can never chain the ladder forward.
--   Only the tier «AC CHALLENGE 7.0» is switched on. Every other tier keeps auto_unlock_next = false, so a PAID
--   limit (5.0 Premium = 5 modules) can never be passed by watching videos.
--
-- THE EFFECTIVE LIMIT (one helper, used by every reader)
--   effective_module_limit(tier_limit, unlocked_through) = NULL when the tier is unlimited (NULL), else
--   greatest(tier_limit, coalesce(unlocked_through, 0)). NEVER a bare greatest(): it ignores NULL and would turn an
--   unlimited tier into a limited one. Earned modules stay open if the owner later raises the tier limit or switches
--   the flag off — content a student has opened is never taken back.
--   Every live reader of course_tiers.module_limit is rewritten from its md5-pinned live text (CLAUDE.md): an
--   unexpected live body refuses the whole migration. Patched: has_module_access (lesson-video-url, quizzes, the
--   homework picker, the support facts), is_module_tier_locked, my_module_limit (CoursePage, LessonPage),
--   profile_stats, question_assist_platform_facts, support_user_snapshot. Not patched, on purpose:
--   student_assignable_homework (only a comment names module_limit; it calls has_module_access),
--   admin_course_group_stats (a per-GROUP aggregate on the group's tier; a student's extra module is not counted in
--   the group's %), tier_config_mismatches / tier_config_watchdog (tier configuration, not access).
--   The app, the bot and the reminders read the same two columns through the same rule (this PR's code change).
--
-- INSTANT PATH + RECONCILER + DETECTOR (CLAUDE.md reliability architecture)
--   * trg_module_auto_unlock (AFTER INSERT OR UPDATE OF completed_at ON lesson_progress) → module_auto_unlock().
--     It never raises into the student's progress write: a failure is caught and recorded as admin_actions
--     'module_auto_unlock_failed'.
--   * reconcile_module_unlocks(), hourly at :51, re-derives every opted-in enrollment from lesson_progress with the
--     SAME engine. Every fix is recorded ('module_unlock_reconciled'); a fix can be legitimate (a lesson published or
--     unpublished later, the flag or the limit changed), so only a run that fixed 3+ enrollments DMs up to 3 admins
--     (then the instant path is likely missing completions). State in
--     app_settings.module_unlock_reconcile_state.
--   * Every unlock is one admin_actions 'module_auto_unlocked' row (user, course, module, source, dm outcome).
--
-- THE DM (owner: "a personal bot DM the moment their next module opens")
--   Reuses the broadcast pipeline: one broadcasts row per opened MODULE (created on the first unlock, found again
--   through module_unlock_broadcasts), one broadcast_deliveries row per student. The broadcast-drainer (every
--   minute) sends it, defers quiet hours (22–08 Tashkent) to 08:00, records every outcome, and broadcast_watchdog
--   alerts on stuck deliveries. Texts in uz / ru / en (the drainer picks the student's language). Skipped (and
--   recorded in the unlock row's dm field): the broadcast kill-switch is off ('kill_switch'), a staff account —
--   admin / superadmin / teacher, incl. a teacher who is also a student — ('staff'; the unlock itself still happens),
--   the student never pressed Start ('no_start'), an inactive/archived account ('inactive').
--   ONE DM PER RUN: when one run opens several modules (a chain, the backfill, the reconciler), every module gets its
--   own module_auto_unlocked row, but only the LAST non-always-open module opened is DM'd; the others are recorded
--   as dm 'superseded'.
--
-- KILL-SWITCH: course_tiers.auto_unlock_next = false for the tier (Admin → Kurslar → Tariflar checkbox). Nothing new
-- opens. EARNED MODULES ARE HONOURED REGARDLESS OF THE FLAG (owner design: switching off never re-locks a student):
-- every reader uses effective_module_limit(), which does not look at the flag. unlocked_through is a cache of what
-- lesson_progress already proves: if an enrollment is deleted and re-inserted (sync_group_enrollment, an admin
-- re-placement), the column starts NULL again and the next completion or the hourly reconciler re-derives it from
-- lesson_progress — while the flag is on. With the flag off, a re-inserted enrollment falls back to the tier limit.
--
-- HEALS HISTORY: the backfill below runs the engine once for every opted-in enrollment (source 'backfill').

set local lock_timeout = '15s';

-- ── 1. columns ──────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.enrollments add column if not exists unlocked_through int;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'enrollments_unlocked_through_chk') then
    alter table public.enrollments add constraint enrollments_unlocked_through_chk
      check (unlocked_through is null or unlocked_through >= 1);
  end if;
end $$;
comment on column public.enrollments.unlocked_through is
  'Modules opened for THIS student by finishing the previous one (course_tiers.auto_unlock_next). Access = effective_module_limit(course_tiers.module_limit, unlocked_through). Written only by module_auto_unlock().';

alter table public.course_tiers add column if not exists auto_unlock_next boolean not null default false;
comment on column public.course_tiers.auto_unlock_next is
  'true: a student who has watched every lesson of their last open module gets the next module (enrollments.unlocked_through).';

-- unlocked_through grants access, so students must never be able to write it: enrollments has RLS and no UPDATE
-- policy for them (only admin insert/select/delete). Assert that, so a later policy change cannot open it silently.
do $$ begin
  if not (select relrowsecurity from pg_class where oid = 'public.enrollments'::regclass) then
    raise exception 'ABORT: RLS is off on public.enrollments — unlocked_through would be writable by students';
  end if;
  if exists (select 1 from pg_policy where polrelid = 'public.enrollments'::regclass and polcmd in ('w', '*')) then
    raise exception 'ABORT: public.enrollments has an UPDATE/ALL policy — review it against unlocked_through first';
  end if;
end $$;

-- ── 2. the one rule ─────────────────────────────────────────────────────────────────────────────────────────────
do $$ begin
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'effective_module_limit') then
    if not exists (select 1 from pg_proc where oid = to_regprocedure('public.effective_module_limit(integer, integer)')) then
      raise exception 'ABORT: another public.effective_module_limit overload exists';
    end if;
  end if;
end $$;

create or replace function public.effective_module_limit(_tier_limit int, _unlocked_through int)
returns int language sql immutable set search_path to 'public', 'pg_temp' as $function$
  -- NULL tier limit = every module. Never a bare greatest(): it ignores NULL.
  select case when _tier_limit is null then null else greatest(_tier_limit, coalesce(_unlocked_through, 0)) end
$function$;
comment on function public.effective_module_limit(int, int) is
  'Modules a student may open: NULL = all; else greatest(tier limit, modules earned). Mirrored in src/lib/nextLesson.ts and _shared/module-limit.ts.';

-- ── 3. every reader of course_tiers.module_limit → the effective limit (md5-pinned live texts) ──────────────────────
do $mig$
declare
  _fn record;
  _def text;
  _new text;
begin
  for _fn in
    select * from (values
      ('public.has_module_access(uuid, uuid)', '5ef62554181cb66c75effc7229bf6809',
       'select true, ct.module_limit into _enrolled, _limit',
       'select true, public.effective_module_limit(ct.module_limit, e.unlocked_through) /* auto unlock */ into _enrolled, _limit'),
      ('public.is_module_tier_locked(uuid, uuid)', '7c3ecdb26471aa89939b60c7c77c19ee',
       'SELECT ct.module_limit INTO _limit',
       'SELECT public.effective_module_limit(ct.module_limit, e.unlocked_through) /* auto unlock */ INTO _limit'),
      ('public.my_module_limit(uuid)', 'cfb45df43e4d098b81e1db2fd7ce9013',
       'SELECT ct.module_limit INTO _lim',
       'SELECT public.effective_module_limit(ct.module_limit, e.unlocked_through) /* auto unlock */ INTO _lim'),
      ('public.profile_stats(uuid)', '8f16de08be60f1dd99dcb2ed88087457',
       E'my_limit as (\n    select ct.module_limit\n',
       E'my_limit as (\n    select public.effective_module_limit(ct.module_limit, e.unlocked_through) /* auto unlock */ as module_limit\n'),
      ('public.question_assist_platform_facts(bigint, integer)', '50ab0bdd707df2f689bb8b0ea8495ab2',
       'select true, ct.module_limit into _enrolled, _limit',
       'select true, public.effective_module_limit(ct.module_limit, e.unlocked_through) /* auto unlock */ into _enrolled, _limit'),
      ('public.support_user_snapshot(uuid)', '032e9d1876d62ead55ced2d2e4b112ad',
       '''module_limit'', t.module_limit))',
       '''module_limit'', public.effective_module_limit(t.module_limit, e.unlocked_through) /* auto unlock */, '
         || '''tier_module_limit'', t.module_limit))')
    ) v(sig, pin, old_text, new_text)
  loop
    _def := pg_get_functiondef(_fn.sig::regprocedure);
    continue when position('/* auto unlock */' in _def) > 0;   -- replay: already patched
    if md5(_def) <> _fn.pin then
      raise exception '% differs from the verified live body (md5 %, pinned %) — refusing', _fn.sig, md5(_def), _fn.pin;
    end if;
    if (length(_def) - length(replace(_def, _fn.old_text, ''))) / length(_fn.old_text) <> 1 then
      raise exception '%: anchor not found exactly once', _fn.sig;
    end if;
    execute replace(_def, _fn.old_text, _fn.new_text);
    if position('/* auto unlock */' in pg_get_functiondef(_fn.sig::regprocedure)) = 0 then
      raise exception '%: patch did not land', _fn.sig;
    end if;
  end loop;
end
$mig$;

-- ── 4. the DM: one broadcast per opened module ──────────────────────────────────────────────────────────────────
create table if not exists public.module_unlock_broadcasts (
  module_id uuid primary key references public.modules(id) on delete cascade,
  broadcast_id uuid not null references public.broadcasts(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.module_unlock_broadcasts enable row level security;   -- no policy: server-side only
comment on table public.module_unlock_broadcasts is
  'The broadcasts row that carries the "module opened" DM of each module (module_auto_unlock). One per module.';

create or replace function public.queue_module_unlock_dm(_user uuid, _course uuid, _module uuid)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  _p record;
  _bid uuid;
  _title text;
  _esc text;
  _body text;
  _ru text;
  _en text;
begin
  if coalesce((select (value->>'enabled')::boolean from public.platform_settings where key = 'broadcast'), false) is not true then
    return 'kill_switch';
  end if;
  if exists (select 1 from public.user_roles r where r.user_id = _user and r.role in ('admin', 'superadmin', 'teacher')) then
    return 'staff';   -- staff (incl. a teacher who is also a student) get no student DM; the unlock still happens
  end if;
  select p.telegram_id, p.telegram_write_access_at, p.status::text as status, p.archived_at into _p
    from public.profiles p where p.id = _user;
  if not found or _p.telegram_id is null or _p.telegram_write_access_at is null then
    return 'no_start';   -- bots cannot DM someone who never pressed Start
  end if;
  if _p.status <> 'active' or _p.archived_at is not null then
    return 'inactive';
  end if;

  select broadcast_id into _bid from public.module_unlock_broadcasts where module_id = _module;
  if _bid is null then
    select title into _title from public.modules where id = _module;
    _esc := replace(replace(replace(coalesce(_title, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;');
    _body := '🔓 <b>Yangi modul ochildi!</b>' || E'\n\n'
          || 'Oldingi modul darslarini to''liq ko''rib chiqdingiz — zo''r! 👏' || E'\n\n'
          || 'Endi «<b>' || _esc || '</b>» moduli sizga ochiq.' || E'\n\n'
          || 'Pastdagi tugmani bosing va davom eting 🚀';
    _ru := '🔓 <b>Открыт новый модуль!</b>' || E'\n\n'
          || 'Вы досмотрели все уроки предыдущего модуля — отлично! 👏' || E'\n\n'
          || 'Теперь вам открыт модуль «<b>' || _esc || '</b>».' || E'\n\n'
          || 'Нажмите кнопку ниже и продолжайте 🚀';
    _en := '🔓 <b>A new module is open!</b>' || E'\n\n'
          || 'You watched every lesson of the previous module — great job! 👏' || E'\n\n'
          || 'The module «<b>' || _esc || '</b>» is now open to you.' || E'\n\n'
          || 'Tap the button below and keep going 🚀';
    insert into public.broadcasts (course_id, created_by, image_path, body_uz, body_ru, body_en,
                                   button_label, button_url, mode, status, started_at, total)
    values (_course, null, null, _body, _ru, _en,
            '▶️ Darslarni ochish', 'https://aicreator.academy/lessons?course=' || _course::text,
            'all', 'sending', now(), 0)
    returning id into _bid;
    -- two students finishing the same module at once: the unique key decides; the loser drops its row and uses
    -- the winner's (READ COMMITTED: the insert waits for the other transaction, then sees its row).
    insert into public.module_unlock_broadcasts (module_id, broadcast_id) values (_module, _bid)
    on conflict (module_id) do nothing;
    if not found then
      delete from public.broadcasts where id = _bid;
      select broadcast_id into _bid from public.module_unlock_broadcasts where module_id = _module;
    else
      insert into public.admin_actions (actor_user_id, action, details)
      values (null, 'broadcast_created', jsonb_build_object(
        'broadcast_id', _bid, 'course_id', _course, 'module_id', _module, 'mode', 'all', 'total', 0,
        'has_image', false, 'source', 'module_auto_unlock'));
    end if;
  end if;

  if exists (select 1 from public.broadcast_deliveries d where d.broadcast_id = _bid and d.user_id = _user) then
    return 'already';
  end if;
  insert into public.broadcast_deliveries (broadcast_id, user_id, telegram_id, scheduled_for)
  values (_bid, _user, _p.telegram_id::text, now());
  update public.broadcasts set total = total + 1, status = 'sending', finished_at = null where id = _bid;
  return 'queued';
end
$function$;
revoke execute on function public.queue_module_unlock_dm(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.queue_module_unlock_dm(uuid, uuid, uuid) to service_role;

-- ── 5. the engine (used by the trigger, the reconciler and the backfill) ────────────────────────────────────────
create or replace function public.module_auto_unlock(_user uuid, _course uuid, _source text default 'trigger')
returns int
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  _e record;
  _mods uuid[];
  _eff int;
  _front uuid;
  _next uuid;
  _total int;
  _done int;
  _opened int := 0;
  _dm text;
  _steps jsonb := '[]'::jsonb;   -- every module opened in this run: {module, through, front}
  _target uuid;                  -- the one module that is DM'd: the LAST non-always-open module opened
  _s jsonb;
begin
  -- a tier that did not opt in returns before taking any lock
  if not exists (select 1 from public.enrollments e join public.course_tiers ct on ct.id = e.tier_id
                  where e.user_id = _user and e.course_id = _course
                    and ct.auto_unlock_next and ct.module_limit is not null) then
    return 0;
  end if;
  -- the row lock serialises two unlocks of one student (two lessons completed at once)
  select e.id, e.unlocked_through, ct.module_limit, ct.auto_unlock_next into _e
    from public.enrollments e join public.course_tiers ct on ct.id = e.tier_id
   where e.user_id = _user and e.course_id = _course
   for no key update of e;
  if not found or not _e.auto_unlock_next or _e.module_limit is null then
    return 0;
  end if;

  _mods := array(select m.id from public.modules m where m.course_id = _course order by m.position, m.created_at);
  _eff := public.effective_module_limit(_e.module_limit, _e.unlocked_through);

  while _eff < coalesce(cardinality(_mods), 0) loop
    _front := _mods[_eff];               -- the student's last open module
    exit when not public.has_module_access(_user, _front);
    select count(*) into _total from public.lessons l where l.module_id = _front and l.published;
    select count(*) into _done
      from public.lessons l join public.lesson_progress lp on lp.lesson_id = l.id and lp.user_id = _user
     where l.module_id = _front and l.published and lp.completed_at is not null;
    exit when _total = 0 or _done < _total;

    _eff := _eff + 1;
    _next := _mods[_eff];
    update public.enrollments set unlocked_through = _eff
     where id = _e.id and coalesce(unlocked_through, 0) < _eff;
    _opened := _opened + 1;
    _steps := _steps || jsonb_build_object('module', _next, 'through', _eff, 'front', _front);
    if not exists (select 1 from public.modules where id = _next and always_open) then   -- an always-open one was open already
      _target := _next;
    end if;
  end loop;

  if _opened = 0 then return 0; end if;
  -- one DM per run, for the last module that was really closed before
  if _target is not null then
    begin
      _dm := public.queue_module_unlock_dm(_user, _course, _target);
    exception when others then
      _dm := 'failed: ' || left(sqlerrm, 200);
    end;
  end if;
  for _s in select * from jsonb_array_elements(_steps) loop
    insert into public.admin_actions (actor_user_id, action, target_user_id, details)
    values (null, 'module_auto_unlocked', _user, jsonb_build_object(
      'course_id', _course, 'module_id', _s->>'module', 'unlocked_through', (_s->>'through')::int,
      'completed_module_id', _s->>'front', 'source', _source,
      'dm', case when (_s->>'module')::uuid = _target then _dm
                 when exists (select 1 from public.modules where id = (_s->>'module')::uuid and always_open) then 'always_open'
                 else 'superseded' end));
  end loop;
  return _opened;
end
$function$;
revoke execute on function public.module_auto_unlock(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.module_auto_unlock(uuid, uuid, text) to service_role;

create or replace function public.trg_module_auto_unlock()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  _course uuid;
begin
  if NEW.completed_at is null then return NEW; end if;
  if TG_OP = 'UPDATE' and OLD.completed_at is not null then return NEW; end if;
  -- EVERYTHING below runs in one sub-block: nothing (the course lookup, the opt-in check, the engine) may abort the
  -- student's lesson_progress write. A failure is recorded; the hourly reconciler retries.
  begin
    select m.course_id into _course from public.lessons l join public.modules m on m.id = l.module_id where l.id = NEW.lesson_id;
    if _course is null then return NEW; end if;
    -- cheap exit for every course that does not opt in
    if not exists (select 1 from public.enrollments e join public.course_tiers ct on ct.id = e.tier_id
                    where e.user_id = NEW.user_id and e.course_id = _course
                      and ct.auto_unlock_next and ct.module_limit is not null) then
      return NEW;
    end if;
    perform public.module_auto_unlock(NEW.user_id, _course, 'trigger');
  exception when others then
    begin
      insert into public.admin_actions (actor_user_id, action, target_user_id, details)
      values (null, 'module_auto_unlock_failed', NEW.user_id, jsonb_build_object(
        'course_id', _course, 'lesson_id', NEW.lesson_id, 'source', 'trigger', 'error', left(sqlerrm, 300)));
    exception when others then null;
    end;
  end;
  return NEW;
end
$function$;
revoke execute on function public.trg_module_auto_unlock() from public, anon, authenticated;

drop trigger if exists trg_module_auto_unlock on public.lesson_progress;
create trigger trg_module_auto_unlock
  after insert or update of completed_at on public.lesson_progress
  for each row execute function public.trg_module_auto_unlock();

-- ── 6. the reconciler + detector ────────────────────────────────────────────────────────────────────────────────
create or replace function public.reconcile_module_unlocks()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  _r record;
  _k int;
  _checked int := 0;
  _fixed int := 0;
  _errors int := 0;
  _last_error text;
  _today text := (now() at time zone 'Asia/Tashkent')::date::text;
  _prev jsonb := (select value from public.app_settings where key = 'module_unlock_reconcile_state');
  _alert boolean := false;
  _msg text;
  _tok text;
  _admin record;
begin
  for _r in
    select e.user_id, e.course_id
      from public.enrollments e join public.course_tiers ct on ct.id = e.tier_id
     where ct.auto_unlock_next and ct.module_limit is not null
  loop
    _checked := _checked + 1;
    begin
      _k := public.module_auto_unlock(_r.user_id, _r.course_id, 'reconciler');
      if _k > 0 then _fixed := _fixed + 1; end if;
    exception when others then
      _errors := _errors + 1;
      _last_error := left(sqlerrm, 200);
      insert into public.admin_actions (actor_user_id, action, target_user_id, details)
      values (null, 'module_auto_unlock_failed', _r.user_id, jsonb_build_object(
        'course_id', _r.course_id, 'source', 'reconciler', 'error', _last_error));
    end;
  end loop;

  if _fixed > 0 then
    insert into public.admin_actions (actor_user_id, action, details)
    values (null, 'module_unlock_reconciled', jsonb_build_object('fixed', _fixed, 'checked', _checked));
    -- a single fix can be legitimate (a lesson published or unpublished later, the flag or the limit changed), so
    -- fixes are always logged but only 3+ in one run page the admins
    if _fixed >= 3 then _alert := true; end if;
  end if;
  if _errors > 0 and coalesce(_prev->>'errors_alerted_for', '') <> _today then
    _alert := true;   -- errors alert once a day
  end if;

  if _alert then
    _msg := '⚠️ Modul avto-ochilishi: '
         || case when _fixed > 0 then _fixed || ' ta talabaga keyingi modul soatlik tekshiruvda ochildi (3 tadan ko''p: '
                 || 'trigger o''tkazib yuborgan bo''lishi mumkin; 1-2 tasi odatiy — dars keyin e''lon qilingan yoki tarif o''zgargan). ' else '' end
         || case when _errors > 0 then _errors || ' ta xato: ' || coalesce(_last_error, '') || '. ' else '' end
         || E'\n\nTekshirish: admin_actions (module_auto_unlock_failed / module_unlock_reconciled).';
    select value->>'bot_token' into _tok from public.platform_settings where key = 'telegram';
    if coalesce(_tok, '') <> '' then
      for _admin in
        select distinct p.telegram_id from public.profiles p
          join public.user_roles ro on ro.user_id = p.id and ro.role in ('admin', 'superadmin')
         where p.telegram_id is not null and p.status = 'active' limit 3
      loop
        begin
          perform public.ops_net_post(
            p_url        := 'https://api.telegram.org/bot' || _tok || '/sendMessage',
            p_body       := jsonb_build_object('chat_id', _admin.telegram_id, 'text', left(_msg, 3900)),
            p_headers    := jsonb_build_object('Content-Type', 'application/json'),
            p_purpose    := 'module_unlock_reconcile',
            p_timeout_ms := 5000);
        exception when others then null;
        end;
      end loop;
    end if;
  end if;

  insert into public.app_settings (key, value)
  values ('module_unlock_reconcile_state', jsonb_build_object(
    'checked_at', now(), 'checked', _checked, 'fixed', _fixed, 'errors', _errors, 'last_error', _last_error,
    'errors_alerted_for', case when _errors > 0 and _alert then to_jsonb(_today)
                               else coalesce(_prev->'errors_alerted_for', 'null'::jsonb) end))
  on conflict (key) do update set value = excluded.value;
  return jsonb_build_object('checked', _checked, 'fixed', _fixed, 'errors', _errors);
end
$function$;
revoke execute on function public.reconcile_module_unlocks() from public, anon, authenticated;
grant execute on function public.reconcile_module_unlocks() to service_role;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'module-unlock-reconcile';
  perform cron.schedule('module-unlock-reconcile', '51 * * * *', $cmd$ select public.reconcile_module_unlocks() $cmd$);
end $$;

-- ── 7. switch it on for «AC CHALLENGE 7.0», self-test, heal history ─────────────────────────────────────────────
do $$
declare
  _tier constant uuid := 'e92b3d8d-b689-48d7-af00-572a8b870b63';
  _course constant uuid := (select course_id from public.course_tiers where id = 'e92b3d8d-b689-48d7-af00-572a8b870b63');
  _u uuid;
  _lim int;
  _front uuid;
  _next uuid;
  _after int;
  _n int;
  _healed int := 0;
  _r record;
  _selftest text := 'skipped';
begin
  if _course is null or not exists (select 1 from public.courses where id = _course and title = 'AI CREATORS CHALLENGE 7.0') then
    raise exception 'ABORT: tier % is not the AI CREATORS CHALLENGE 7.0 tier', _tier;
  end if;
  update public.course_tiers set auto_unlock_next = true where id = _tier and not auto_unlock_next;
  if (select count(*) from public.course_tiers where auto_unlock_next) <> 1 then
    raise exception 'ABORT: auto_unlock_next must be on for exactly the 7.0 tier';
  end if;

  -- a. the rule itself
  if public.effective_module_limit(null, 9) is not null or public.effective_module_limit(null, null) is not null
     or public.effective_module_limit(4, null) <> 4 or public.effective_module_limit(4, 2) <> 4
     or public.effective_module_limit(4, 5) <> 5 then
    raise exception 'SELFTEST: effective_module_limit truth table is wrong';
  end if;

  -- b. what is written outside the rolled-back test below must not change (replay-safe: compare, don't assume empty)
  select count(*) into _n from public.enrollments where unlocked_through is not null;

  -- c. the engine on a real 7.0 student, inside a block that always rolls back (sentinel): their frontier module's
  --    lessons are marked complete, the trigger must open the next module, and every reader must see it. The
  --    broadcast kill-switch is turned off INSIDE the rolled-back block, so the DM path returns 'kill_switch' before
  --    it writes anything (the DM path itself is covered by the PGlite check). The engine takes no advisory lock;
  --    its row locks die with the rolled-back subtransaction.
  select module_limit into _lim from public.course_tiers where id = _tier;
  select m.id into _front from (select id, row_number() over (order by position, created_at) rnk
                                   from public.modules where course_id = _course) m where m.rnk = _lim;
  select m.id into _next from (select id, row_number() over (order by position, created_at) rnk
                                  from public.modules where course_id = _course) m where m.rnk = _lim + 1;
  -- a plain student of the tier who can open the frontier module today and has not finished it yet
  select e.user_id into _u
    from public.enrollments e
    join public.profiles p on p.id = e.user_id
   where e.tier_id = _tier and coalesce(e.unlocked_through, 0) <= _lim   -- their frontier IS module _lim
     and p.status = 'active' and p.archived_at is null
     and public.has_role(e.user_id, 'student'::app_role)
     and not exists (select 1 from public.user_roles r where r.user_id = e.user_id and r.role in ('admin', 'superadmin', 'teacher'))
     and _front is not null and public.has_module_access(e.user_id, _front)
     and exists (select 1 from public.lessons l where l.module_id = _front and l.published
                  and not exists (select 1 from public.lesson_progress lp
                                   where lp.lesson_id = l.id and lp.user_id = e.user_id and lp.completed_at is not null))
   order by (p.telegram_write_access_at is null) desc, e.enrolled_at
   limit 1;
  if _u is not null and _front is not null and _next is not null
     and not exists (select 1 from public.modules where id = _next and always_open) then
    begin
      update public.platform_settings set value = value || '{"enabled": false}'::jsonb where key = 'broadcast';
      if public.has_module_access(_u, _next) then
        raise exception 'SELFTEST: module % is open to % before the test', _next, _u;
      end if;
      insert into public.lesson_progress (user_id, lesson_id, completed_at)
      select _u, l.id, now() from public.lessons l where l.module_id = _front and l.published
      on conflict (user_id, lesson_id) do update set completed_at = coalesce(public.lesson_progress.completed_at, excluded.completed_at);
      perform public.module_auto_unlock(_u, _course, 'selftest');   -- in case every lesson was already complete
      select unlocked_through into _after from public.enrollments where user_id = _u and course_id = _course;
      if coalesce(_after, 0) < _lim + 1 then
        raise exception 'SELFTEST: finishing module % did not open the next one (unlocked_through %)', _lim, _after;
      end if;
      if not public.has_module_access(_u, _next) or public.is_module_tier_locked(_u, _next) then
        raise exception 'SELFTEST: the readers do not see the opened module';
      end if;
      if not exists (select 1 from public.admin_actions where action = 'module_auto_unlocked' and target_user_id = _u
                       and details->>'module_id' = _next::text) then
        raise exception 'SELFTEST: no module_auto_unlocked row';
      end if;
      raise exception 'module_auto_unlock_selftest_ok';
    exception when others then
      if sqlerrm <> 'module_auto_unlock_selftest_ok' then raise; end if;
    end;
    _selftest := 'ok';
  end if;

  -- d. a tier that did not opt in never moves (5.0 Premium, 6.0, CLAUDE STUDIO)
  for _r in
    select e.user_id, e.course_id from public.enrollments e join public.course_tiers ct on ct.id = e.tier_id
     where not ct.auto_unlock_next and ct.module_limit is not null limit 50
  loop
    if public.module_auto_unlock(_r.user_id, _r.course_id, 'selftest') <> 0 then
      raise exception 'SELFTEST: a non-opted-in tier was unlocked (%)', _r.user_id;
    end if;
  end loop;
  if (select count(*) from public.enrollments where unlocked_through is not null) <> _n then
    raise exception 'SELFTEST: unlocked_through was written outside the rolled-back test';
  end if;

  -- e. heal history: every 7.0 student who already watched their last open module gets the next one (and a DM)
  for _r in
    select e.user_id, e.course_id from public.enrollments e join public.course_tiers ct on ct.id = e.tier_id
     where ct.auto_unlock_next and ct.module_limit is not null
  loop
    _n := public.module_auto_unlock(_r.user_id, _r.course_id, 'backfill');
    if _n > 0 then _healed := _healed + 1; end if;
  end loop;

  insert into public.admin_actions (actor_user_id, action, details)
  values (null, 'module_auto_unlock_installed', jsonb_build_object(
    'migration', '20261202180700', 'tier_id', _tier, 'selftest', _selftest, 'backfill_students', _healed));
  raise notice 'module auto-unlock: selftest %, backfill opened a module for % student(s)', _selftest, _healed;
end $$;
