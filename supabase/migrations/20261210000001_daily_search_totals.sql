-- The true daily clicks and impressions for a site.
--
-- Search Console anonymises most queries: ask for data with the query dimension and you only get the
-- rows it is willing to name, which for this client is 64 impressions out of 628. That subset is the
-- right thing to keep in gsc_daily, because rankings are per query. It is the wrong thing to show
-- somebody as their traffic.
--
-- The totals come from a second pull that does not ask for the query, and live here next to the
-- average position that is already recorded each day.

alter table public.scores_daily
  add column if not exists clicks integer,
  add column if not exists impressions integer;

comment on column public.scores_daily.clicks is
  'Clicks from search that day, including the queries Google will not name.';
comment on column public.scores_daily.impressions is
  'Times the site was shown in search that day, including the queries Google will not name.';
