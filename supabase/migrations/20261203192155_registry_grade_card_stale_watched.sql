-- Registry correction (data only). grade_card_stale_pending is grade-card-reconcile's half-hourly note that a student is
-- waiting for a REGRADE (score_is_stale) — not a delivery fault. grading_sla_watchdog (:17) already alerts on those
-- (its body reads score_is_stale), so it is 'watched', with a ceiling just above the 48 runs a day can write.
update public.ops_signal_registry
   set verdict = 'watched', watched_by = 'grading_sla_watchdog (:17, reads score_is_stale)', ceiling_24h = 60,
       note = 'grade-card-reconcile: students waiting for a regrade (score_is_stale), logged every 30 min while any wait.',
       updated_at = now()
 where action = 'grade_card_stale_pending' and verdict = 'alert';
