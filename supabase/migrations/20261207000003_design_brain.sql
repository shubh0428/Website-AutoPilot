-- The Design Brain: the knowledge that drives every design recommendation.
--
-- Two kinds of table live here, and they have different rules.
--
-- Shared knowledge (industries, page types, section types, design directions, patterns, blueprints) is
-- ours, not any client's. It carries no org_id. Every signed in user may read it, because the dashboard
-- shows blueprint outlines and pattern names. Only the service role may change it.
--
-- Client data (brand kits, recommendations, feedback) carries site_id and org_id and follows exactly the
-- same row level security as every other tenant table, through private.is_org_member and
-- private.has_org_role.

-- Shared knowledge ---------------------------------------------------------------------------------

create table if not exists public.design_industries (
  id text primary key,
  name text not null,
  sub_industries text[] not null default '{}',
  audience text not null,
  buying_trigger text not null,
  trust_signals text[] not null default '{}',
  best_directions text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists public.design_page_types (
  id text primary key,
  name text not null,
  purpose text not null
);

create table if not exists public.design_section_types (
  id text primary key,
  name text not null,
  purpose text not null,
  carries_key_text boolean not null default true
);

create table if not exists public.design_directions (
  id text primary key,
  name text not null,
  summary text not null,
  type_pairing text not null,
  colour_approach text not null,
  spacing_density text not null,
  image_treatment text not null,
  -- Each 0 to 10, as Taste Skill uses.
  dial_variance smallint not null check (dial_variance between 0 and 10),
  dial_motion smallint not null check (dial_motion between 0 and 10),
  dial_density smallint not null check (dial_density between 0 and 10),
  allowed_pattern_families text[] not null default '{}',
  banned_tells text[] not null default '{}',
  updated_at timestamptz not null default now()
);

create table if not exists public.design_patterns (
  id text primary key,
  name text not null,
  section_type text not null references public.design_section_types (id),
  description text not null,
  source text not null,
  -- Only a licence we may ship, or the marker that says this is inspiration we must rebuild ourselves.
  licence text not null check (licence in
    ('MIT', 'Apache-2.0', 'BSD-3-Clause', 'ISC', 'GSAP-standard', 'inspiration-only')),
  pinned_version text,
  install_method text not null check (install_method in
    ('shadcn_registry', 'npm', 'vendored_file', 'our_own')),
  dependencies text[] not null default '{}',
  weight_kb numeric(8, 2) not null default 0,
  motion_level smallint not null check (motion_level between 0 and 2),
  mood_tags text[] not null default '{}',
  -- Industry id to a score of 0 to 5. A missing key means unscored, which is not the same as zero.
  industry_fit jsonb not null default '{}'::jsonb,
  reduced_motion_fallback text not null,
  mobile_behaviour text not null,
  preview_image text,
  test_lab jsonb not null default '{}'::jsonb,
  status text not null default 'candidate'
    check (status in ('candidate', 'testing', 'approved', 'parked')),
  status_reason text,
  inspiration text,
  results_memory jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  -- A parked pattern must say why, so nobody has to guess later whether it was a licence problem.
  constraint design_patterns_parked_needs_reason
    check (status <> 'parked' or status_reason is not null),
  -- Inspiration may never be installed as a dependency. It has to be rebuilt as our own code.
  constraint design_patterns_inspiration_not_installed
    check (licence <> 'inspiration-only' or install_method = 'our_own')
);
create index if not exists design_patterns_section_idx on public.design_patterns (section_type);
create index if not exists design_patterns_status_idx on public.design_patterns (status);

create table if not exists public.design_page_blueprints (
  id text primary key,
  industry_id text not null references public.design_industries (id) on delete cascade,
  page_type text not null references public.design_page_types (id),
  direction_id text not null references public.design_directions (id) on delete cascade,
  sections jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft', 'approved')),
  updated_at timestamptz not null default now(),
  unique (industry_id, page_type, direction_id)
);
create index if not exists design_blueprints_lookup_idx
  on public.design_page_blueprints (industry_id, page_type);

-- Client data --------------------------------------------------------------------------------------

create table if not exists public.design_brand_kits (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  logo_paths text[] not null default '{}',
  colour_tokens jsonb not null default '{}'::jsonb,
  fonts jsonb not null default '{}'::jsonb,
  tone_of_voice text not null default '',
  imagery_rules text[] not null default '{}',
  motion_level smallint not null default 1 check (motion_level between 0 and 2),
  dos text[] not null default '{}',
  donts text[] not null default '{}',
  -- Only the client sets this. Until it is true, nothing may be built on this kit.
  approved boolean not null default false,
  approved_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (site_id)
);

create table if not exists public.design_recommendations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  run_id uuid references public.agent_runs (id) on delete set null,
  page_type text not null references public.design_page_types (id),
  page_url text,
  direction_id text not null references public.design_directions (id),
  blueprint_id text references public.design_page_blueprints (id),
  -- What Composer built: the rendered option, its screenshots and the patterns it used.
  option_label text not null check (option_label in ('calm', 'lively', 'bold')),
  preview_path text,
  screenshot_desktop text,
  screenshot_mobile text,
  patterns_used text[] not null default '{}',
  critic_scores jsonb not null default '{}'::jsonb,
  ai_tells_found text[] not null default '{}',
  guardrails jsonb not null default '{}'::jsonb,
  status text not null default 'proposed'
    check (status in ('proposed', 'rejected_by_critic', 'shown', 'picked', 'not_quite', 'built')),
  regeneration_of uuid references public.design_recommendations (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index if not exists design_recs_site_idx on public.design_recommendations (site_id, created_at desc);

create table if not exists public.design_feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  recommendation_id uuid not null references public.design_recommendations (id) on delete cascade,
  verdict text not null check (verdict in ('liked', 'disliked', 'mixed')),
  -- What the client said was off, in their own words and as a tag we can learn from.
  reasons text[] not null default '{}',
  note text,
  dials_before jsonb not null default '{}'::jsonb,
  dials_after jsonb not null default '{}'::jsonb,
  regeneration_count integer not null default 0
);
create index if not exists design_feedback_site_idx on public.design_feedback (site_id, created_at desc);

-- org_id follows site_id, the same way every other tenant table works.
do $$
declare t text;
begin
  foreach t in array array['design_brand_kits', 'design_recommendations', 'design_feedback'] loop
    execute format(
      'create trigger %I before insert or update of site_id on public.%I
         for each row execute function private.set_org_from_site()', t || '_set_org', t);
  end loop;
end;
$$;

-- Row level security -------------------------------------------------------------------------------

alter table public.design_industries enable row level security;
alter table public.design_page_types enable row level security;
alter table public.design_section_types enable row level security;
alter table public.design_directions enable row level security;
alter table public.design_patterns enable row level security;
alter table public.design_page_blueprints enable row level security;
alter table public.design_brand_kits enable row level security;
alter table public.design_recommendations enable row level security;
alter table public.design_feedback enable row level security;

-- Shared knowledge: any signed in user may read it, nobody may change it except the service role.
do $$
declare t text;
begin
  foreach t in array array['design_industries', 'design_page_types', 'design_section_types',
                           'design_directions', 'design_patterns', 'design_page_blueprints'] loop
    execute format('create policy %I on public.%I for select to authenticated using (true)',
                   t || '_select', t);
  end loop;
end;
$$;

-- Client data: exactly the same rules as the rest of the tenant tables.
do $$
declare t text;
begin
  foreach t in array array['design_brand_kits', 'design_recommendations', 'design_feedback'] loop
    execute format('create policy %I on public.%I for select to authenticated
                      using (private.is_org_member(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated
                      with check (private.has_org_role(org_id, array[''owner'', ''admin'']))',
                   t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated
                      using (private.has_org_role(org_id, array[''owner'', ''admin'']))
                      with check (private.has_org_role(org_id, array[''owner'', ''admin'']))',
                   t || '_update', t);
  end loop;
end;
$$;

-- The Design tab is switched on per site, so we can tie it to a plan later.
alter table public.sites add column if not exists features jsonb not null default '{}'::jsonb;
