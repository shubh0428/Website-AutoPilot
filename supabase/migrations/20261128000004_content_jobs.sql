-- P6: content job type (C01 content calendar autopilot) and a daily content run for sites on autopilot.

create or replace function private.queue_for(_job_type text)
returns text
language sql immutable
as $$
  select case _job_type
    when 'demo' then 'scan'
    when 'full_scan' then 'scan'
    when 'diagnose' then 'diagnose'
    when 'fix' then 'fix'
    when 'content' then 'fix'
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
    when 'content' then 'Content writing queued'
    when 'publish' then 'Publish queued'
    when 'rollback' then 'Rollback queued'
    else 'Job queued' end;
$$;

-- Clients confirm the table map; content tables then get a publish column and URL pattern in meta.
alter table public.db_table_map add column if not exists meta jsonb not null default '{}'::jsonb;

select cron.schedule('autopilot-content-daily', '30 6 * * *', $$select private.enqueue_for_autopilot_sites('content')$$);

-- Make the Data API see the new column right away.
notify pgrst, 'reload schema';
