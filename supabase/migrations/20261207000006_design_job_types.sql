-- The database keeps its own list of job types, so a job the worker can run is still refused until it
-- is named here too. These are the Design Studio jobs.
--
-- Queues are reused rather than new ones added: the worker takes one job at a time whichever queue it
-- came from, and a new queue would only add moving parts without changing what runs when.

create or replace function private.queue_for(_job_type text) returns text
language sql immutable set search_path = '' as $$
  select case _job_type
    when 'demo' then 'scan'
    when 'full_scan' then 'scan'
    when 'diagnose' then 'diagnose'
    when 'fix' then 'fix'
    when 'content' then 'fix'
    when 'architect' then 'fix'
    when 'translate' then 'fix'
    when 'ledger' then 'diagnose'
    when 'publish' then 'publish'
    when 'rollback' then 'publish'
    when 'watch' then 'watch'
    when 'radar' then 'watch'
    when 'uptime' then 'watch'
    when 'experiment' then 'watch'
    when 'bot_logs' then 'watch'
    when 'oracle_panel' then 'oracle'
    when 'rival_watch' then 'oracle'
    when 'platform_watch' then 'oracle'
    when 'herald' then 'oracle'
    when 'learning' then 'report'
    when 'report' then 'report'
    when 'deliver' then 'report'
    when 'webhook' then 'webhook'
    when 'pr_guard' then 'webhook'
    -- Design Studio. Reading and judging go to diagnose, building goes to fix, and our own pattern
    -- testing goes to oracle, which is where our other supplier facing work already runs.
    when 'design_brand' then 'diagnose'
    when 'design_audit' then 'diagnose'
    when 'design_compose' then 'fix'
    when 'design_build' then 'fix'
    when 'design_curate' then 'oracle'
    else null end;
$$;

create or replace function private.job_label(_job_type text) returns text
language sql immutable set search_path = '' as $$
  select case _job_type
    when 'demo' then 'Test job queued'
    when 'full_scan' then 'Full scan queued'
    when 'oracle_panel' then 'AI answers panel queued'
    when 'report' then 'Weekly report queued'
    when 'watch' then 'Health check queued'
    when 'radar' then 'Search data pull queued'
    when 'fix' then 'Fix queued'
    when 'content' then 'Content writing queued'
    when 'architect' then 'New pages queued'
    when 'translate' then 'Translation sync queued'
    when 'ledger' then 'Fact check queued'
    when 'publish' then 'Publish queued'
    when 'rollback' then 'Rollback queued'
    when 'uptime' then 'Uptime check queued'
    when 'experiment' then 'Title experiment check queued'
    when 'bot_logs' then 'Bot visit log check queued'
    when 'rival_watch' then 'Competitor watch queued'
    when 'platform_watch' then 'Platform watch queued'
    when 'herald' then 'Reputation check queued'
    when 'learning' then 'Cross client learning queued'
    when 'pr_guard' then 'Pull request check queued'
    -- Written the way a client would describe it, because they read these on their dashboard.
    when 'design_brand' then 'Reading your brand'
    when 'design_audit' then 'Checking how your pages work'
    when 'design_compose' then 'Designing your page'
    when 'design_build' then 'Turning your chosen design into code'
    when 'design_curate' then 'Testing design patterns'
    else 'Job queued' end;
$$;
