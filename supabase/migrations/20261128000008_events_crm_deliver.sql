-- CRM webhook events (C07, C09) and the deliver job that sends approved messages (P9).

alter table public.events drop constraint if exists events_source_check;
alter table public.events add constraint events_source_check check (source in (
  'github', 'vercel', 'gsc', 'schedule', 'oracle', 'platform_watch', 'uptime', 'shopify', 'wordpress',
  'webflow', 'stripe', 'database', 'fact_registry', 'rival', 'gbp', 'user', 'crm', 'cms', 'logs'
));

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
    else null end;
$$;

notify pgrst, 'reload schema';
