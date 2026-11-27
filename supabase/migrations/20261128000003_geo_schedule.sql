-- P5: the weekly AI answers panel (spec section 13, trigger T09) for every site on autopilot.
select cron.schedule('autopilot-oracle-weekly', '0 3 * * 1', $$select private.enqueue_for_autopilot_sites('oracle_panel')$$);
