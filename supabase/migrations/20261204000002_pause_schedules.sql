-- Before the demo the worker does not need to run around the clock. The uptime check alone woke it
-- every 5 minutes and opened a browser each time, which is most of the compute bill on a small plan.
-- These two functions turn every autopilot schedule off and back on together, so pausing is one call
-- and nothing is forgotten when it is time to turn them back on.

create or replace function private.set_schedules(_on boolean) returns int
language plpgsql security definer set search_path = '' as $$
declare _job record; _n int := 0;
begin
  for _job in select jobid from cron.job where jobname like 'autopilot-%' and active <> _on loop
    perform cron.alter_job(_job.jobid, active := _on);
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

create or replace function private.pause_schedules() returns int
language sql security definer set search_path = '' as $$ select private.set_schedules(false) $$;

create or replace function private.resume_schedules() returns int
language sql security definer set search_path = '' as $$ select private.set_schedules(true) $$;

revoke all on function private.set_schedules(boolean) from public, anon, authenticated;
revoke all on function private.pause_schedules() from public, anon, authenticated;
revoke all on function private.resume_schedules() from public, anon, authenticated;

-- Paused now: scans are started by hand until the demo is done.
select private.pause_schedules();
