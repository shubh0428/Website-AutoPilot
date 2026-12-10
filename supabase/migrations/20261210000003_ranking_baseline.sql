-- A ranking baseline that means something.
--
-- The dashboard was comparing one day against one day. For a site this size that is noise: a third
-- of the days carry fewer than five impressions, so the starting point read 2.33 off three
-- impressions and the latest day read 18.7 off none. Shown side by side that looks like a collapse,
-- and it is nothing at all.
--
-- A position is an average over impressions, so days are combined the same way Google does it:
-- weighted by how often the site was actually shown. Done that way across the whole history this
-- site comes to 5.48, against the 5.42 Search Console reports for its own 90 day window.

create or replace view public.search_position_summary
with (security_invoker = true) as
with windows as (
  select
    s.site_id,
    -- The four weeks up to now, which is what a person means by "where I rank".
    sum(s.avg_position * s.impressions) filter (where s.date > current_date - 28) as recent_weight,
    sum(s.impressions) filter (where s.date > current_date - 28) as recent_impressions,
    min(s.date) filter (where s.date > current_date - 28) as recent_from,
    max(s.date) filter (where s.date > current_date - 28) as recent_to,
    -- The four weeks before the earliest day on record, which is where they started.
    sum(s.avg_position * s.impressions) filter (where s.date <= b.first_date + 28) as base_weight,
    sum(s.impressions) filter (where s.date <= b.first_date + 28) as base_impressions,
    min(s.date) filter (where s.date <= b.first_date + 28) as base_from,
    max(s.date) filter (where s.date <= b.first_date + 28) as base_to
  from public.scores_daily s
  join lateral (
    select min(d.date) as first_date
    from public.scores_daily d
    where d.site_id = s.site_id and d.impressions > 0
  ) b on true
  where s.impressions > 0
  group by s.site_id
)
select
  site_id,
  round((recent_weight / nullif(recent_impressions, 0))::numeric, 2) as recent_position,
  recent_impressions,
  recent_from,
  recent_to,
  round((base_weight / nullif(base_impressions, 0))::numeric, 2) as baseline_position,
  base_impressions as baseline_impressions,
  base_from as baseline_from,
  base_to as baseline_to
from windows;

comment on view public.search_position_summary is
  'Where a site ranks now against where it started, averaged over impressions the way Google does it, because a single day on a small site is noise.';

grant select on public.search_position_summary to authenticated;

-- A day the site was never shown has no position to report. Storing one invents a number.
update public.scores_daily set avg_position = null
where avg_position is not null and coalesce(impressions, 0) = 0;
