-- The daily ceiling on design work, per site.
--
-- It lived only in an environment variable, which meant changing it needed a redeploy, and a container
-- running with a stale value silently cancelled work that was well inside the real limit. A per site
-- limit belongs with the site in any case: one client may be mid redesign while another is not paying
-- for design at all.
--
-- Null means fall back to the DESIGN_DAILY_CAP_USD environment default, so nothing changes for a site
-- that has never had a limit set.

alter table public.sites
  add column if not exists design_daily_cap_usd numeric(10, 2);

comment on column public.sites.design_daily_cap_usd is
  'Daily ceiling on design work for this site. Null falls back to DESIGN_DAILY_CAP_USD.';
