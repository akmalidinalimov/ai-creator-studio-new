-- Heal (incident 2026-12-15): one student's homework 3 was filed under module 4 by the picker sweep.
--
-- @sevganiningerkasi posted homework 3 (9 files) in the group topic, tapped module 3 but not the task; the sweep filed
-- it under module 4 (submission 8becdb16…). Her Mini App upload of the same homework then went through as homework 3
-- (submission 7c0f7d9d…, 3 files). Both ungraded. Owner 2026-12-15: put the 9 topic files onto her homework 3 and
-- remove the module-4 copy.
--
-- admin_retag_submission does exactly that and is the path teachers already use ("✏️ Vazifani o'zgartirish"): the
-- module-4 row is MERGED into the homework 3 row (files appended — 3 + 9 = 12, under the cap of 20 since
-- 20261215072400; texts joined), its unsent teacher DMs repointed (both are already sent), its +15 XP event removed, the
-- user_xp total recomputed, and 'homework_retagged' recorded in admin_actions.
--
-- The other 5 ungraded misfiles of the same class are NOT moved: each tapped module's only task already has a GRADED
-- submission, so it is not empty (owner's condition), and the work most likely belongs where it was filed.
--
-- Guarded: runs only while both rows are exactly as reviewed (same student, same tasks, both ungraded, 9 and 3 files —
-- a row that gained files since would risk a merge past the cap); otherwise it says why and does nothing. Replay-safe: once merged the module-4 row is gone and the guard skips.

do $heal$
declare
  _from constant uuid := '8becdb16-cbfb-4bf1-b9a5-eaccbdd82167';   -- filed under module 4 (task e74b68e7…)
  _into constant uuid := '7c0f7d9d-ae83-4268-85cd-3a63d2978aa2';   -- her homework 3 (task 1ee2729c…)
  _hw3  constant uuid := '1ee2729c-7f07-4638-8a67-d120b4897072';
  _m4   constant uuid := 'e74b68e7-55d8-4af8-a5ec-863284835d9b';
  _uid  constant uuid := '07b9cc62-677e-48ed-b89f-6e9223becc05';
  _res jsonb;
  _n int;
begin
  if not exists (select 1 from homework_submissions where id = _from and user_id = _uid and assignment_id = _m4 and score is null
                   and jsonb_array_length(coalesce(media, '[]'::jsonb)) = 9)
     or not exists (select 1 from homework_submissions where id = _into and user_id = _uid and assignment_id = _hw3 and score is null
                   and jsonb_array_length(coalesce(media, '[]'::jsonb)) = 3) then
    raise notice 'heal misfiled hw3: preconditions not met (already healed, graded or changed) — nothing done';
    return;
  end if;

  _res := public.admin_retag_submission(_from, _hw3);
  if _res->>'status' <> 'merged' or (_res->>'submission_id')::uuid <> _into then
    raise exception 'heal misfiled hw3: unexpected retag result %', _res;
  end if;

  -- verify the result of THIS run (the row is gone, the files arrived)
  if exists (select 1 from homework_submissions where id = _from) then
    raise exception 'heal misfiled hw3: module-4 row still present';
  end if;
  select jsonb_array_length(coalesce(media, '[]'::jsonb)) into _n from homework_submissions where id = _into;
  if _n <> 12 then
    raise exception 'heal misfiled hw3: expected 12 files on homework 3, found %', _n;
  end if;
  if not exists (select 1 from admin_actions where action = 'homework_retagged' and target_resource_id = _into
                  and details->>'from_assignment' = _m4::text and created_at > now() - interval '5 minutes') then
    raise exception 'heal misfiled hw3: no homework_retagged audit row';
  end if;
  raise notice 'heal misfiled hw3: merged, homework 3 now has % files', _n;
end
$heal$;
