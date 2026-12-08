-- The stage by stage briefing flow needs three things the database does not hold yet: what a site is
-- actually made of, what the client asked for section by section, and the pictures available to use.
--
-- Nothing here names an industry, a page or a section. Every row is written from what the crawler
-- found on the site, so a florist and a law firm produce different tabs from the same code.

-- What the site is made of ---------------------------------------------------------------------

create table if not exists public.site_structure (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  url text not null,
  path text not null,
  title text,
  /** Best guess from the Design Brain's page types. Never used as a branch, only shown and ranked. */
  page_type text references public.design_page_types (id),
  /** Where this page sits in the site's own navigation, so the tabs read in a familiar order. */
  nav_order integer not null default 999,
  /**
   * The sections down the page, in order. Each one carries a plain language name, its selector, the
   * words in it now, the pictures in it now and whether anything moves. Shape is in
   * packages/core/src/types.ts as PageSection.
   */
  sections jsonb not null default '[]'::jsonb,
  crawled_at timestamptz not null default now(),
  /**
   * The previous crawl of this same page, kept for exactly one generation so a change can be shown
   * as a difference rather than as a replacement. Older generations are not kept.
   */
  previous jsonb,
  unique (site_id, path)
);
create index if not exists site_structure_site_idx on public.site_structure (site_id, nav_order);

-- What the client asked for --------------------------------------------------------------------

create table if not exists public.design_briefs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  path text not null,
  /** The direction the client chose before any question was asked. */
  direction_id text references public.design_directions (id),
  /** Directions they turned down, so the same ones are never offered again. */
  rejected_directions text[] not null default '{}',
  /**
   * One entry per section, keyed by the section key from site_structure. Each holds what the section
   * should say, which pictures go in it and how it moves. Written on every keystroke, so a brief
   * survives a closed browser.
   */
  answers jsonb not null default '{}'::jsonb,
  /** Which section the client is on, so they resume exactly where they left off. */
  current_section text,
  status text not null default 'in_progress'
    check (status in ('in_progress', 'ready', 'building', 'built', 'abandoned')),
  unique (site_id, path)
);
create index if not exists design_briefs_site_idx on public.design_briefs (site_id, updated_at desc);

-- The pictures available to use ------------------------------------------------------------------

create table if not exists public.site_assets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  /**
   * Where the picture came from. Recorded so a generated picture is never mistaken for one of the
   * client's own photographs, which matters for an interiors or property client especially.
   */
  source text not null check (source in ('uploaded', 'existing', 'generated')),
  storage_path text,
  /** For a picture already on the client's site, its address there. */
  external_url text,
  alt text not null default '',
  width integer,
  height integer,
  bytes integer,
  /** For a generated picture: what it was asked for, so it can be made again or explained. */
  prompt text,
  unique (site_id, storage_path),
  constraint site_assets_has_a_location check (storage_path is not null or external_url is not null)
);
create index if not exists site_assets_site_idx on public.site_assets (site_id, created_at desc);

-- org_id follows site_id, the same way every other tenant table works.
do $$
declare t text;
begin
  foreach t in array array['site_structure', 'design_briefs', 'site_assets'] loop
    execute format(
      'create trigger %I before insert or update of site_id on public.%I
         for each row execute function private.set_org_from_site()', t || '_set_org', t);
  end loop;
end;
$$;

-- Row level security, exactly as the other tenant tables do it.
alter table public.site_structure enable row level security;
alter table public.design_briefs enable row level security;
alter table public.site_assets enable row level security;

do $$
declare t text;
begin
  foreach t in array array['site_structure', 'design_briefs', 'site_assets'] loop
    execute format('create policy %I on public.%I for select to authenticated
                      using (private.is_org_member(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated
                      with check (private.has_org_role(org_id, array[''owner'', ''admin'']))',
                   t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated
                      using (private.has_org_role(org_id, array[''owner'', ''admin'']))
                      with check (private.has_org_role(org_id, array[''owner'', ''admin'']))',
                   t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated
                      using (private.has_org_role(org_id, array[''owner'', ''admin'']))',
                   t || '_delete', t);
  end loop;
end;
$$;

-- The crawl that produces the structure tree is a job like any other.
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
    when 'design_brand' then 'diagnose'
    when 'design_audit' then 'diagnose'
    when 'design_structure' then 'diagnose'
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
    when 'design_brand' then 'Reading your brand'
    when 'design_audit' then 'Checking how your pages work'
    when 'design_structure' then 'Reading what your site is made of'
    when 'design_compose' then 'Designing your page'
    when 'design_build' then 'Turning your chosen design into code'
    when 'design_curate' then 'Testing design patterns'
    else 'Job queued' end;
$$;
