-- Two columns that were added straight to the running database and never written down.
--
-- They worked in production and existed nowhere else, so a fresh database did not have them and
-- every fix failed to save against it. Migrations are the only way to change the schema, for
-- exactly this reason: the database somebody rebuilds has to match the one that is running.

alter table public.fixes add column if not exists change_hash text;
comment on column public.fixes.change_hash is
  'Fingerprint of the file changes, so the same change proposed from two different pages is only raised once.';
create index if not exists fixes_change_hash_idx on public.fixes (site_id, change_hash)
  where change_hash is not null;

alter table public.scores_daily add column if not exists click_rate numeric;
comment on column public.scores_daily.click_rate is
  'Clicks as a share of impressions that day. A position on its own says nothing about whether the listing earns the click.';
