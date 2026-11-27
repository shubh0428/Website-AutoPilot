-- Autopilot Core foundation: extensions, private helpers, tenancy tables (spec section 20).
-- Conventions: every table has id uuid pk, created_at; tenant tables carry org_id and site_id.
-- Enumerations are text columns with check constraints so new values ship as small migrations.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema extensions;
create extension if not exists pgmq;
create extension if not exists pg_cron;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Tenancy and access
-- ---------------------------------------------------------------------------

create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (char_length(name) between 1 and 120),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,46}[a-z0-9])?$'),
  plan text not null default 'trial' check (plan in ('trial', 'starter', 'growth', 'scale', 'agency')),
  white_label jsonb not null default '{}'::jsonb
);

create table public.org_members (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null default 'viewer' check (role in ('owner', 'admin', 'approver', 'viewer')),
  unique (org_id, user_id)
);
create index org_members_user_idx on public.org_members (user_id);

create table public.sites (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  url text not null,
  domain text not null,
  name text not null,
  status text not null default 'scanning' check (status in ('scanning', 'onboarding', 'autopilot', 'paused')),
  autopilot_enabled boolean not null default false,
  kill_switch boolean not null default false,
  timezone text not null default 'UTC',
  language text not null default 'en',
  niche text,
  approval_mode text not null default 'strict' check (approval_mode in ('strict', 'standard', 'trusted')),
  trust_month_started date default current_date,
  daily_budget_usd numeric(10, 2) not null default 5,
  auto_merge boolean not null default false,
  unique (org_id, domain)
);
create index sites_org_idx on public.sites (org_id);

-- ---------------------------------------------------------------------------
-- Private helpers (security definer, fixed search_path, used by RLS policies)
-- ---------------------------------------------------------------------------

create or replace function private.is_org_member(_org uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.org_members m
    where m.org_id = _org and m.user_id = (select auth.uid())
  );
$$;

create or replace function private.has_org_role(_org uuid, _roles text[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.org_members m
    where m.org_id = _org and m.user_id = (select auth.uid()) and m.role = any (_roles)
  );
$$;

create or replace function private.site_org(_site uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select s.org_id from public.sites s where s.id = _site;
$$;

-- Fill org_id from site_id so writers only need to know the site. Rejects a mismatched org_id.
create or replace function private.set_org_from_site()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
begin
  if new.site_id is null then
    return new;
  end if;
  select s.org_id into _org from public.sites s where s.id = new.site_id;
  if _org is null then
    raise exception 'site % does not exist', new.site_id;
  end if;
  if new.org_id is not null and new.org_id <> _org then
    raise exception 'org_id does not match the site''s org';
  end if;
  new.org_id := _org;
  return new;
end;
$$;

grant execute on all functions in schema private to authenticated, service_role;

-- Tables that belong to one site. org_id is filled by trigger, site_id is required.
create table public.site_stack (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null unique references public.sites (id) on delete cascade,
  host text,
  framework text,
  cms text,
  database text,
  builder text,
  cdn text,
  confidence jsonb not null default '{}'::jsonb,
  evidence jsonb not null default '{}'::jsonb,
  confirmed boolean not null default false
);

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  type text not null check (type in (
    'github', 'vercel', 'netlify', 'cloudflare', 'wordpress', 'shopify', 'webflow', 'sanity', 'contentful',
    'strapi', 'database', 'gsc', 'bing', 'ga4', 'gbp', 'dns', 'edge', 'whatsapp', 'email', 'crm'
  )),
  status text not null default 'not_connected' check (status in (
    'not_connected', 'connecting', 'connected', 'needs_attention', 'revoked'
  )),
  scopes text[] not null default '{}',
  vault_secret_id uuid, -- reference to Vault, never the secret
  meta jsonb not null default '{}'::jsonb,
  last_checked_at timestamptz,
  unique (site_id, type)
);

create table public.db_table_map (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  table_name text not null,
  label text not null check (label in ('content', 'user', 'lead', 'payment', 'system')),
  columns jsonb not null default '[]'::jsonb,
  reason text,
  confirmed boolean not null default false,
  unique (site_id, table_name)
);
