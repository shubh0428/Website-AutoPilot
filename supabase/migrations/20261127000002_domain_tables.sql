-- Knowledge, crawl, diagnosis, search, GEO and growth tables (spec section 20).

-- ---------------------------------------------------------------------------
-- Reference data (global, read only for signed in users; seeded from packages)
-- ---------------------------------------------------------------------------

create table public.rules (
  id text primary key check (id ~ '^R[0-9]{3}$'),
  created_at timestamptz not null default now(),
  family text not null,
  name text not null,
  cost_text text not null,
  default_tier text not null check (default_tier in ('green', 'amber', 'red')),
  owner_agents text[] not null,
  detect text,
  version int not null default 1,
  enabled boolean not null default true
);

create table public.agents (
  name text primary key,
  created_at timestamptz not null default now(),
  layer text not null check (layer in ('command', 'sense', 'diagnose', 'fix', 'grow', 'ship')),
  subtitle text not null,
  job text not null,
  owns text[] not null default '{}',
  sort int not null default 0
);

create table public.bots (
  key text primary key,
  created_at timestamptz not null default now(),
  token text not null,
  owner text not null,
  purpose text not null,
  user_agent text not null
);

create table public.niche_prompt_templates (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  niche text not null unique,
  prompts jsonb not null -- [{text, intent, is_brand}]
);

-- ---------------------------------------------------------------------------
-- Knowledge and memory
-- ---------------------------------------------------------------------------

create table public.brand_kits (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null unique references public.sites (id) on delete cascade,
  voice jsonb not null default '{}'::jsonb,
  colors jsonb not null default '{}'::jsonb,
  fonts jsonb not null default '{}'::jsonb,
  banned_claims text[] not null default '{}',
  logo_path text
);

create table public.facts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  key text not null,
  value jsonb not null,
  source_url text,
  confirmed boolean not null default false,
  confirmed_by uuid references auth.users (id) on delete set null,
  valid_from timestamptz not null default now(),
  unique (site_id, key)
);

create table public.fact_conflicts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  key text not null,
  values jsonb not null, -- [{value, where_found: [url]}]
  status text not null default 'open' check (status in ('open', 'resolved', 'ignored'))
);
create index fact_conflicts_site_idx on public.fact_conflicts (site_id, status);

create table public.competitors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  name text not null,
  domain text not null,
  source text not null default 'user' check (source in ('user', 'oracle', 'serp')),
  unique (site_id, domain)
);

-- ---------------------------------------------------------------------------
-- Crawl and pages
-- ---------------------------------------------------------------------------

create table public.crawls (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  kind text not null check (kind in ('free_scan', 'full', 'incremental', 'post_deploy')),
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  started_at timestamptz,
  finished_at timestamptz,
  stats jsonb not null default '{}'::jsonb
);
create index crawls_site_idx on public.crawls (site_id, created_at desc);

create table public.pages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  url text not null,
  path text not null,
  page_type text not null default 'other' check (page_type in (
    'home', 'product', 'project', 'location', 'blog', 'legal', 'other'
  )),
  status_code int,
  indexable boolean,
  inbound_links int not null default 0,
  depth int,
  last_seen_at timestamptz,
  unique (site_id, url)
);

create table public.page_snapshots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  page_id uuid not null references public.pages (id) on delete cascade,
  crawl_id uuid references public.crawls (id) on delete cascade,
  ua text not null,
  mode text not null default 'raw' check (mode in ('raw', 'rendered')),
  raw_html_path text,
  rendered_html_path text,
  title text,
  meta_description text,
  h1 text[] not null default '{}',
  word_count int,
  jsonld jsonb,
  links_out int,
  screenshot_path text,
  lighthouse jsonb,
  axe jsonb
);
create index page_snapshots_page_idx on public.page_snapshots (page_id, created_at desc);

create table public.links (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  crawl_id uuid references public.crawls (id) on delete cascade,
  from_page_id uuid references public.pages (id) on delete cascade,
  to_url text not null,
  status_code int,
  internal boolean not null
);
create index links_site_idx on public.links (site_id, crawl_id);

create table public.embeddings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  page_id uuid references public.pages (id) on delete cascade,
  chunk text not null,
  embedding extensions.vector(1536) not null
);

-- ---------------------------------------------------------------------------
-- Diagnosis and fixes
-- ---------------------------------------------------------------------------

create table public.issues (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  rule_id text not null references public.rules (id),
  page_id uuid references public.pages (id) on delete set null,
  page_url text,
  fingerprint text not null, -- rule + page + finding, for dedupe across scans
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  title_plain text not null,
  evidence jsonb not null default '{}'::jsonb,
  verified boolean not null default false,
  status text not null default 'open' check (status in (
    'open', 'fixing', 'awaiting_approval', 'fixed', 'wont_fix', 'regressed'
  )),
  owner_agent text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique (site_id, fingerprint)
);
create index issues_site_status_idx on public.issues (site_id, status);

create table public.fixes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  issue_id uuid references public.issues (id) on delete set null,
  agent text not null,
  tier text not null check (tier in ('green', 'amber', 'red')),
  mode text not null check (mode in ('github', 'cms', 'database', 'edge', 'fix_pack')),
  status text not null default 'drafting' check (status in (
    'drafting', 'testing', 'failed', 'awaiting_approval', 'approved', 'publishing', 'live', 'rolled_back'
  )),
  title_plain text not null default '',
  why_plain text not null default '',
  kind text check (kind in ('code', 'content', 'db_rows', 'edge_config', 'profile')),
  payload jsonb not null default '{}'::jsonb,
  attempt int not null default 1,
  branch text,
  pr_url text,
  preview_url text,
  live_ref text,
  diff_summary jsonb not null default '{}'::jsonb,
  judge_report jsonb not null default '{}'::jsonb,
  before_metrics jsonb not null default '{}'::jsonb,
  after_metrics jsonb not null default '{}'::jsonb,
  live_at timestamptz
);
create index fixes_site_status_idx on public.fixes (site_id, status);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  fix_id uuid not null references public.fixes (id) on delete cascade,
  requested_to uuid[] not null default '{}',
  channel text not null default 'dashboard' check (channel in ('dashboard', 'email', 'whatsapp')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired')),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  reason text
);
create index approvals_site_status_idx on public.approvals (site_id, status);

create table public.deploys (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  fix_id uuid references public.fixes (id) on delete set null,
  provider text not null,
  deployment_id text,
  url text,
  state text,
  is_rollback boolean not null default false
);

create table public.rollbacks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  deploy_id uuid references public.deploys (id) on delete set null,
  fix_id uuid references public.fixes (id) on delete set null,
  reason text not null,
  triggered_by text not null check (triggered_by in ('sentinel', 'user')),
  metrics jsonb not null default '{}'::jsonb
);

create table public.db_write_batches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  fix_id uuid references public.fixes (id) on delete set null,
  table_name text not null,
  snapshot_path text not null,
  rows_affected int not null default 0,
  undone boolean not null default false
);

-- ---------------------------------------------------------------------------
-- Search and GEO
-- ---------------------------------------------------------------------------

create table public.gsc_daily (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  date date not null,
  page text not null default '',
  query text not null default '',
  country text not null default '',
  device text not null default '',
  clicks int not null default 0,
  impressions int not null default 0,
  ctr numeric not null default 0,
  position numeric,
  unique (site_id, date, page, query, country, device)
);

create table public.url_inspections (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  url text not null,
  verdict text,
  coverage_state text,
  google_canonical text,
  user_canonical text,
  rich_results jsonb,
  inspected_at timestamptz not null default now()
);
create index url_inspections_site_idx on public.url_inspections (site_id, url, inspected_at desc);

create table public.indexnow_pings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  urls text[] not null,
  status text not null
);

create table public.ga4_daily (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  date date not null,
  channel text not null,
  source text not null default '',
  page text not null default '',
  sessions int not null default 0,
  conversions int not null default 0,
  unique (site_id, date, channel, source, page)
);

create table public.prompt_panels (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  name text not null,
  language text not null default 'en',
  niche text
);

create table public.prompts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  panel_id uuid not null references public.prompt_panels (id) on delete cascade,
  text text not null,
  intent text not null check (intent in ('discovery', 'comparison', 'brand', 'product', 'local')),
  is_brand boolean not null default false
);

create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  prompt_id uuid not null references public.prompts (id) on delete cascade,
  assistant text not null check (assistant in (
    'openai', 'anthropic', 'gemini', 'perplexity', 'google_ai_overview', 'google_ai_mode', 'copilot'
  )),
  run_no int not null default 1,
  answer_text text,
  answer_path text,
  mentioned boolean not null default false,
  position int,
  competitors text[] not null default '{}',
  cited_urls text[] not null default '{}',
  accuracy_flags jsonb not null default '[]'::jsonb,
  sentiment text,
  is_mock boolean not null default false,
  run_at timestamptz not null default now()
);
create index ai_runs_site_idx on public.ai_runs (site_id, run_at desc);

create table public.source_map (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  domain text not null,
  times_cited int not null default 0,
  kind text check (kind in ('portal', 'news', 'review', 'directory', 'competitor', 'developer', 'forum', 'own', 'other')),
  unique (site_id, domain)
);

create table public.rank_daily (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  keyword text not null,
  engine text not null default 'google',
  location text not null default '',
  position int,
  url text,
  date date not null,
  unique (site_id, keyword, engine, location, date)
);

-- ---------------------------------------------------------------------------
-- Growth
-- ---------------------------------------------------------------------------

create table public.content_calendar (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  topic text not null,
  target_query text,
  intent text,
  status text not null default 'idea' check (status in (
    'idea', 'approved', 'drafting', 'review', 'scheduled', 'published'
  )),
  publish_at timestamptz,
  page_id uuid references public.pages (id) on delete set null
);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  platform text not null,
  rating numeric,
  text text,
  author text,
  replied boolean not null default false,
  reply_draft text
);

create table public.mentions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  url text not null,
  title text,
  linked boolean not null default false,
  outreach_status text not null default 'none' check (outreach_status in (
    'none', 'drafted', 'approved', 'sent', 'linked', 'declined'
  )),
  unique (site_id, url)
);

create table public.experiments (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  kind text not null check (kind in ('title', 'format', 'fix_outcome')),
  page_id uuid references public.pages (id) on delete set null,
  variant jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  result jsonb
);
