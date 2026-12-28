-- Owner request 2026-12-28: open module 5 ("AI BILAN DAROMAD TOPISH", lessons 5.1–5.4) of
-- AI CREATORS CHALLENGE 7.0 to every student on the "AC CHALLENGE 7.0" tier.
--
-- Access = effective_module_limit(course_tiers.module_limit, enrollments.unlocked_through), modules ranked
-- row_number() over (order by position, created_at). The tier limit was 4 (positions 0–3), so 127 of 180
-- students could not open module 5; 53 had it already via auto-unlock (unlocked_through 5/6). Raising the
-- tier limit to 5 opens it for everyone. The bonus module (position 5) is always_open and unaffected.
-- course_tiers has no triggers; no DM or broadcast is sent by this change.
--
-- Pinned to the verified row: the exact tier id AND module_limit = 4, so a replay, or a limit the owner has
-- since changed by hand in the admin panel, is left alone.

do $$
declare
  _n int;
begin
  update public.course_tiers
     set module_limit = 5
   where id = 'e92b3d8d-b689-48d7-af00-572a8b870b63'
     and module_limit = 4;
  get diagnostics _n = row_count;

  if _n = 1 then
    insert into public.admin_actions (actor_user_id, action, details)
    values (null, 'course_tier_module_limit_set', jsonb_build_object(
      'tier_id', 'e92b3d8d-b689-48d7-af00-572a8b870b63', 'tier', 'AC CHALLENGE 7.0',
      'from', 4, 'to', 5, 'reason', 'owner request 2026-12-28: open module 5 to all 7.0 students'));
  end if;
  raise notice 'open_module5_challenge7: % tier row(s) updated', _n;
end $$;
