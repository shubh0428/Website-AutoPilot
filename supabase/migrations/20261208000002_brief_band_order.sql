-- The crawl decides which bands a page has. The client decides what order they run in, and whether
-- to add one the site does not have yet.
--
-- Kept apart from site_structure on purpose: the crawl is a record of what is on the site, and a
-- client reordering their page must not rewrite that record. Re-crawling then stays safe.

alter table public.design_briefs
  add column if not exists band_order text[] not null default '{}',
  add column if not exists added_bands jsonb not null default '[]'::jsonb;

comment on column public.design_briefs.band_order is
  'Band keys in the order the client wants them. Empty means the order the crawler found.';
comment on column public.design_briefs.added_bands is
  'Bands the client asked for that are not on the site today.';
