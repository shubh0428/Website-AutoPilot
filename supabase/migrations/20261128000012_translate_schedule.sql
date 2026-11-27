-- C15: check language versions against their source pages once a day; the job exits quickly on
-- sites with one language.
select cron.schedule('autopilot-translate-daily', '30 5 * * *', $$select private.enqueue_for_autopilot_sites('translate')$$);
