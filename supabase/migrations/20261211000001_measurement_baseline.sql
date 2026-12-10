-- A dated starting point that cannot be changed afterwards.
--
-- Every claim we make to a client is "it was X, now it is Y". That is only worth anything if X was
-- written down before the work started and nothing can quietly move it since. Until now the
-- starting point lived in scores_daily, which Radar upserts on every run: the number a client was
-- shown as their starting point could change under them, and nobody would know.
--
-- So these rows are append only. Not by convention, by trigger: an update or a delete raises, and a
-- trigger applies to the service role too, which is what the worker runs as.

create table if not exists public.measurement_baselines (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  /** What this starting point is for, so a site can have more than one without them colliding. */
  label text not null,
  /** The day the measurement window opens. */
  taken_on date not null,
  /** Where the figures came from and over what window, so the number can be checked later. */
  method text not null,
  /** Average position, weighted by impressions the way Google weights it. */
  avg_position numeric,
  clicks integer,
  impressions integer,
  /** How many pages Google says are indexed, and out of how many we submitted. */
  indexed_pages integer,
  submitted_pages integer,
  /** Largest contentful paint on the home page, in milliseconds. */
  lcp_ms integer,
  /** The window the search figures were averaged over. */
  window_from date,
  window_to date,
  /** Everything else worth keeping, so a figure added later does not need a new column. */
  detail jsonb not null default '{}'::jsonb,
  unique (site_id, label)
);

create trigger measurement_baselines_set_org before insert on public.measurement_baselines
  for each row execute function private.set_org_from_site();

/**
 * Refuses any change to a starting point once it is written.
 *
 * A baseline that can be edited is not a baseline, it is a current value with a nicer name.
 */
create or replace function private.baselines_are_final()
returns trigger
language plpgsql
as $$
begin
  raise exception 'A measurement baseline cannot be % once it is written. Take a new one with a different label.',
    case when tg_op = 'DELETE' then 'deleted' else 'changed' end;
end;
$$;

drop trigger if exists measurement_baselines_final on public.measurement_baselines;
create trigger measurement_baselines_final before update or delete on public.measurement_baselines
  for each row execute function private.baselines_are_final();

alter table public.measurement_baselines enable row level security;

create policy measurement_baselines_select on public.measurement_baselines for select to authenticated
  using (private.is_org_member(org_id));
create policy measurement_baselines_insert on public.measurement_baselines for insert to authenticated
  with check (private.has_org_role(org_id, array['owner', 'admin']));

-- How many pages Google says are indexed, captured each day alongside the rest.
alter table public.scores_daily
  add column if not exists indexed_pages integer,
  add column if not exists submitted_pages integer;

comment on column public.scores_daily.indexed_pages is
  'Pages Google reports as indexed that day, from the URL Inspection API.';
comment on column public.scores_daily.submitted_pages is
  'Pages in the sitemap that day, so the indexed count has a denominator.';
