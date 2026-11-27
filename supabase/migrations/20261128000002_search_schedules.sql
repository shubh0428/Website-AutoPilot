-- P4: one internal path to queue site jobs (users, webhooks and pg_cron), plus the daily and weekly schedules.

-- Job type to queue. Later migrations replace only this function when they add job types.
create or replace function private.queue_for(_job_type text)
returns text
language sql immutable
as $$
  select case _job_type
    when 'demo' then 'scan'
    when 'full_scan' then 'scan'
    when 'diagnose' then 'diagnose'
    when 'fix' then 'fix'
    when 'publish' then 'publish'
    when 'rollback' then 'publish'
    when 'watch' then 'watch'
    when 'radar' then 'watch'
    when 'oracle_panel' then 'oracle'
    when 'report' then 'report'
    when 'webhook' then 'webhook'
    else null end;
$$;

create or replace function private.job_label(_job_type text)
returns text
language sql immutable
as $$
  select case _job_type
    when 'demo' then 'Test job queued'
    when 'full_scan' then 'Full scan queued'
    when 'oracle_panel' then 'AI answers panel queued'
    when 'report' then 'Weekly report queued'
    when 'watch' then 'Health check queued'
    when 'radar' then 'Search data pull queued'
    when 'fix' then 'Fix queued'
    when 'publish' then 'Publish queued'
    when 'rollback' then 'Rollback queued'
    else 'Job queued' end;
$$;

-- Records the run, moves the Conductor card to queued and sends the message. No permission check:
-- callers (request_job, webhooks, schedules) check before calling.
create or replace function private.enqueue_site_job(
  _site uuid, _job_type text, _input jsonb, _key text, _requested_by text, _delay int default 0
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _queue text := private.queue_for(_job_type);
  _run uuid;
  _label text := private.job_label(_job_type);
begin
  if _queue is null then
    raise exception 'unknown job type %', _job_type using errcode = '22023';
  end if;
  select r.id into _run from public.agent_runs r where r.site_id = _site and r.idempotency_key = _key;
  if _run is not null then
    return _run;
  end if;
  insert into public.agent_runs (site_id, agent, job_type, idempotency_key, status, input)
  values (_site, 'Conductor', _job_type, _key, 'queued', coalesce(_input, '{}'::jsonb))
  returning id into _run;
  perform public.record_agent_event(_site, _run, 'Conductor', 'status', _label,
    jsonb_build_object('phase', 'queued', 'job_type', _job_type), 'queued', null, _label);
  perform pgmq.send(_queue, jsonb_build_object(
    'site_id', _site, 'job_type', _job_type, 'input', coalesce(_input, '{}'::jsonb),
    'idempotency_key', _key, 'requested_by', _requested_by, 'run_id', _run
  ), _delay);
  return _run;
end;
$$;

create or replace function public.request_job(
  _site uuid,
  _job_type text,
  _input jsonb default '{}'::jsonb,
  _idempotency_key text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _kill boolean;
  _is_service boolean := coalesce((select auth.role()) = 'service_role', false);
begin
  select s.org_id, s.kill_switch into _org, _kill from public.sites s where s.id = _site;
  if _org is null then
    raise exception 'site not found' using errcode = 'P0002';
  end if;
  if not _is_service and not private.has_org_role(_org, array['owner', 'admin', 'approver']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if _kill then
    raise exception 'autopilot is paused for this site (kill switch is on)' using errcode = 'P0001';
  end if;
  return private.enqueue_site_job(_site, _job_type, _input, coalesce(_idempotency_key, gen_random_uuid()::text),
    (select auth.uid())::text);
end;
$$;

-- Queue one job for every site on autopilot (used by pg_cron). Idempotent per site and day.
create or replace function private.enqueue_for_autopilot_sites(_job_type text)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  _s record;
  _n int := 0;
begin
  for _s in select id from public.sites where autopilot_enabled and not kill_switch loop
    perform private.enqueue_site_job(_s.id, _job_type, '{}'::jsonb,
      _job_type || '-' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'), 'schedule');
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

-- T14: Monday 9am in each client's own time zone.
create or replace function private.enqueue_weekly_reports()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  _s record;
  _n int := 0;
begin
  for _s in
    select id, timezone from public.sites
    where autopilot_enabled and not kill_switch
      and extract(isodow from now() at time zone timezone) = 1
      and extract(hour from now() at time zone timezone) = 9
  loop
    perform private.enqueue_site_job(_s.id, 'report', jsonb_build_object('weekly', true),
      'report-' || to_char(now() at time zone _s.timezone, 'IYYY-IW'), 'schedule');
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

revoke all on function private.enqueue_site_job(uuid, text, jsonb, text, text, int) from public, anon, authenticated;
revoke all on function private.enqueue_for_autopilot_sites(text) from public, anon, authenticated;
revoke all on function private.enqueue_weekly_reports() from public, anon, authenticated;

-- Schedules (UTC). Radar pulls Search Console, Bing and GA4 daily; Sentinel checks live changes daily;
-- weekly reports go out Monday 9am local time (checked hourly).
select cron.schedule('autopilot-radar-daily', '15 5 * * *', $$select private.enqueue_for_autopilot_sites('radar')$$);
select cron.schedule('autopilot-watch-daily', '45 5 * * *', $$select private.enqueue_for_autopilot_sites('watch')$$);
select cron.schedule('autopilot-weekly-reports', '0 * * * *', $$select private.enqueue_weekly_reports()$$);
