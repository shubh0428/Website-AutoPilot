-- Work that spans every client, watching our suppliers' documentation and learning from results across
-- all clients, had nowhere of its own to run. A global job borrowed the oldest active client's site, so
-- our runs, our events and our model spend were recorded against that client, counted towards their
-- daily budget and shown in the cost figures on their Agent Floor.
--
-- This gives that work a home: one reserved organisation and one reserved site that we own.
--
-- Why a reserved row rather than allowing no site at all: site_id is not null on agent_runs,
-- agent_events and the rest, and every row level security policy is written in terms of the
-- organisation behind the site. A reserved row keeps every constraint and every policy exactly as they
-- are. Nothing about tenant isolation changes.
--
-- The reserved organisation has no members, and sites_select requires membership, so no client can see
-- it and it cannot appear in any site picker or count. autopilot_enabled stays false, which keeps it
-- out of enqueue_for_autopilot_sites and the other scheduled loops without changing them.

insert into public.orgs (name, slug)
select 'Autopilot Core', 'autopilot-platform'
where not exists (select 1 from public.orgs where slug = 'autopilot-platform');

insert into public.sites (org_id, url, domain, name, status, autopilot_enabled, daily_budget_usd)
select o.id, 'https://platform.internal/', 'platform.internal', 'Autopilot Core platform', 'paused', false, 50
from public.orgs o
where o.slug = 'autopilot-platform'
  and not exists (select 1 from public.sites where domain = 'platform.internal');

/** The site our own global work belongs to. */
create or replace function private.platform_site() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from public.sites s
  join public.orgs o on o.id = s.org_id
  where o.slug = 'autopilot-platform' and s.domain = 'platform.internal'
  limit 1
$$;
revoke all on function private.platform_site() from public, anon, authenticated;

-- Global jobs now run under the reserved site. If it is somehow missing, nothing is queued rather than
-- a client's site being borrowed again.
create or replace function private.enqueue_global(_job_type text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _site uuid := private.platform_site();
begin
  if _site is null then
    raise warning 'no platform site, skipping global job %', _job_type;
    return null;
  end if;
  return private.enqueue_site_job(_site, _job_type, jsonb_build_object('global', true),
    _job_type || '-' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'), 'schedule');
end;
$$;
revoke all on function private.enqueue_global(text) from public, anon, authenticated;

-- Move the work already recorded against a client, rather than deleting it: it is our real cost history
-- and we want to keep it, just under our own name. Only rows from the two global job types are moved,
-- and only their own events, so nothing about the client's own site is touched.
do $$
declare
  _platform uuid := private.platform_site();
  _org uuid;
  _runs uuid[];
begin
  if _platform is null then
    raise exception 'platform site missing, refusing to move rows';
  end if;
  select org_id into _org from public.sites where id = _platform;

  select coalesce(array_agg(id), '{}') into _runs
  from public.agent_runs
  where job_type in ('platform_watch', 'learning') and site_id <> _platform;

  -- The organisation moves with the site in the same statement, because a row may never name a site
  -- and an organisation that disagree.
  update public.agent_events set site_id = _platform, org_id = _org where run_id = any(_runs);
  update public.agent_events set site_id = _platform, org_id = _org
  where payload ->> 'internal' = 'true' and site_id <> _platform;
  update public.agent_runs set site_id = _platform, org_id = _org where id = any(_runs);
end;
$$;
