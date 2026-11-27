-- Runtime, events and audit tables (spec section 20), plus the per site write lock.

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  parent_run_id uuid references public.agent_runs (id) on delete set null,
  agent text not null,
  job_type text not null,
  idempotency_key text,
  status text not null default 'queued' check (status in (
    'queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled'
  )),
  input jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  error_plain text,
  attempt int not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  model text,
  unique (site_id, idempotency_key)
);
create index agent_runs_site_idx on public.agent_runs (site_id, created_at desc);

create table public.agent_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  run_id uuid references public.agent_runs (id) on delete cascade,
  agent text not null,
  kind text not null check (kind in (
    'status', 'thought_summary', 'tool_call', 'finding', 'change_proposed', 'waiting_approval',
    'published', 'rolled_back', 'error', 'metric'
  )),
  message_plain text not null check (char_length(message_plain) <= 240),
  payload jsonb not null default '{}'::jsonb
);
create index agent_events_site_idx on public.agent_events (site_id, created_at desc);
create index agent_events_agent_idx on public.agent_events (site_id, agent, created_at desc);

create table public.agent_status (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  agent text not null,
  state text not null default 'idle' check (state in (
    'idle', 'queued', 'thinking', 'working', 'waiting_approval', 'blocked', 'error'
  )),
  current_task_plain text,
  progress numeric check (progress is null or (progress >= 0 and progress <= 1)),
  run_id uuid references public.agent_runs (id) on delete set null,
  blocked_by text, -- connection type that is missing, e.g. 'github'
  paused boolean not null default false,
  last_event_at timestamptz,
  today_fixed int not null default 0,
  today_found int not null default 0,
  counters_date date not null default current_date,
  last_change jsonb, -- {label, href}
  unique (site_id, agent)
);

create table public.scores_daily (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  date date not null,
  bot_readability numeric,
  site_health numeric,
  ai_sov numeric,
  citation_share numeric,
  fact_conflicts int,
  lcp_ms int,
  avg_position numeric,
  is_baseline boolean not null default false,
  unique (site_id, date)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  pdf_path text,
  summary_plain text,
  body jsonb not null default '{}'::jsonb,
  sent_to text[] not null default '{}'
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid references public.sites (id) on delete set null,
  actor text not null, -- agent name or user id
  action text not null,
  target text,
  reason text,
  link text
);
create index audit_log_org_idx on public.audit_log (org_id, created_at desc);

-- Insert only: block updates and deletes for every role, the service role included.
-- Deleting a whole org cascades through a separate path (truncate is not used by the app).
create or replace function private.audit_log_immutable()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.orgs o where o.id = old.org_id) then
    return old; -- org cascade delete
  end if;
  raise exception 'audit_log is insert only';
end;
$$;
create trigger audit_log_no_update before update on public.audit_log
  for each row execute function private.audit_log_immutable();
create trigger audit_log_no_delete before delete on public.audit_log
  for each row execute function private.audit_log_immutable();

create table public.events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid references public.orgs (id) on delete cascade,
  site_id uuid references public.sites (id) on delete cascade,
  source text not null check (source in (
    'github', 'vercel', 'gsc', 'schedule', 'oracle', 'platform_watch', 'uptime', 'shopify', 'wordpress',
    'webflow', 'stripe', 'database', 'fact_registry', 'rival', 'gbp', 'user'
  )),
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text unique,
  processed boolean not null default false
);
create index events_unprocessed_idx on public.events (processed, created_at) where not processed;

create table public.free_scans (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  url text not null,
  email text,
  ip_hash text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
  result jsonb,
  lead_created boolean not null default false
);
create index free_scans_ip_idx on public.free_scans (ip_hash, created_at desc);

-- One write job per site at a time. Postgres advisory locks do not survive PostgREST's
-- per request connections, so the lock is a row with an expiry instead.
create table public.site_locks (
  site_id uuid primary key references public.sites (id) on delete cascade,
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  holder text not null,
  locked_until timestamptz not null
);

-- org_id triggers for every site scoped table
do $$
declare
  t text;
begin
  foreach t in array array[
    'site_stack', 'connections', 'db_table_map', 'brand_kits', 'facts', 'fact_conflicts', 'competitors',
    'crawls', 'pages', 'page_snapshots', 'links', 'embeddings', 'issues', 'fixes', 'approvals', 'deploys',
    'rollbacks', 'db_write_batches', 'gsc_daily', 'url_inspections', 'indexnow_pings', 'ga4_daily',
    'prompt_panels', 'prompts', 'ai_runs', 'source_map', 'rank_daily', 'content_calendar', 'reviews',
    'mentions', 'experiments', 'agent_runs', 'agent_events', 'agent_status', 'scores_daily', 'reports',
    'audit_log', 'events', 'site_locks'
  ]
  loop
    execute format(
      'create trigger %I before insert or update of site_id on public.%I
         for each row execute function private.set_org_from_site()',
      t || '_set_org', t
    );
  end loop;
end;
$$;
