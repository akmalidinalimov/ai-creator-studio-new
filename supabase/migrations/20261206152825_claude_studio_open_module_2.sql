-- CLAUDE STUDIO: open module 2 to every student (owner, 2026-12-06: "open the Claude Studio second module lessons";
-- told the module is still empty, chose "Open it now" — lessons uploaded later appear at once).
-- All 19 CLAUDE STUDIO students are on the one tier «CLAUDE STUDIO» (limit 1). Raise it to 2: modules
-- 1 «CLAUDE FUNKSIYALARI BILAN TANISHI» (5 lessons) and 2 «2-MODUL UYGA VAZIFASI» (0 lessons today). The limit counts
-- modules in position order and is read live everywhere (has_module_access, lesson-video-url, the Mini App, the bot), so
-- nothing else changes. No announcement (not requested). Guarded on the current value: a replay, or a limit already
-- changed by hand in Admin → Kurslar → Tariflar, is left alone.
do $$
declare _n int;
begin
  update public.course_tiers set module_limit = 2
   where id = 'd7e70b11-8369-4b1e-94de-9e4ae66654fa'
     and course_id = '36e79750-6dd6-4f1d-ac6f-c74c7237ec86'
     and module_limit = 1;
  get diagnostics _n = row_count;
  if _n = 1 then
    insert into public.admin_actions (actor_user_id, action, details)
    values (null, 'course_tier_module_limit_changed', jsonb_build_object(
      'tier_id', 'd7e70b11-8369-4b1e-94de-9e4ae66654fa', 'tier', 'CLAUDE STUDIO', 'from', 1, 'to', 2,
      'migration', 'claude_studio_open_module_2'));
  else
    raise notice 'CLAUDE STUDIO module 2: tier already changed (module_limit is not 1) — left as it is';
  end if;
end $$;
