-- The daily snapshot, and the per page indexing record behind its indexed count.
--
-- A measurement window needs the same figures captured every day whether or not anybody is looking.
-- This schedule is deliberately left running while the other fourteen stay paused: it only reads,
-- it changes nothing on a client site, and a day it does not run is a hole in the record that can
-- never be filled, because Search Console will not tell us later what it thought yesterday.

create table if not exists public.index_checks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  date date not null,
  url text not null,
  /** Google's own words, kept unchanged so the reason survives any rewording of ours. */
  verdict text,
  coverage_state text,
  unique (site_id, date, url)
);
create index if not exists index_checks_site_date_idx on public.index_checks (site_id, date);

create trigger index_checks_set_org before insert or update of site_id on public.index_checks
  for each row execute function private.set_org_from_site();

alter table public.index_checks enable row level security;

create policy index_checks_select on public.index_checks for select to authenticated
  using (private.is_org_member(org_id));

-- The snapshot is a job like any other, so the two lookups that decide which queue a job runs on and
-- what the client is told it is doing both have to learn about it. Each is rewritten whole rather
-- than patched, because a case expression cannot be appended to.
create or replace function private.queue_for(_job_type text)
returns text
language sql immutable set search_path = ''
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
    when 'snapshot' then 'watch'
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
    when 'design_brand' then 'diagnose'
    when 'design_audit' then 'diagnose'
    when 'design_structure' then 'diagnose'
    when 'design_compose' then 'fix'
    when 'design_build' then 'fix'
    when 'design_curate' then 'oracle'
    else null end;
$$;

create or replace function private.job_label(_job_type text)
returns text
language sql immutable set search_path = ''
as $$
  select case _job_type
    when 'demo' then 'Test job queued'
    when 'full_scan' then 'Full scan queued'
    when 'oracle_panel' then 'AI answers panel queued'
    when 'report' then 'Weekly report queued'
    when 'watch' then 'Health check queued'
    when 'radar' then 'Search data pull queued'
    when 'snapshot' then 'Taking today''s measurements'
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
    when 'design_brand' then 'Reading your brand'
    when 'design_audit' then 'Checking how your pages work'
    when 'design_structure' then 'Reading what your site is made of'
    when 'design_compose' then 'Designing your page'
    when 'design_build' then 'Turning your chosen design into code'
    when 'design_curate' then 'Testing design patterns'
    else 'Job queued' end;
$$;

/** Queues the daily snapshot for every site Autopilot is running. */
create or replace function private.enqueue_daily_snapshots()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  _n integer := 0;
  _site record;
begin
  for _site in
    select s.id from public.sites s
    where s.autopilot_enabled and not s.kill_switch and s.domain <> 'platform.internal'
  loop
    perform private.enqueue_site_job(
      _site.id, 'snapshot', '{}'::jsonb,
      'snapshot-' || _site.id || '-' || to_char(now(), 'YYYYMMDD'), 'schedule');
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;
revoke all on function private.enqueue_daily_snapshots() from public, anon, authenticated;

-- 06:40 UTC: after Search Console has settled the previous day, before anybody reads a report.
select cron.schedule('autopilot-snapshot-daily', '40 6 * * *', 'select private.enqueue_daily_snapshots()');
