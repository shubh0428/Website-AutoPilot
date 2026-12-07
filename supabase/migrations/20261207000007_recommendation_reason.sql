-- The one line a client reads under each design option.
--
-- Without this the dashboard had nothing per option to show and fell back to the style description,
-- which is the same sentence for all three. A client comparing three versions was told the same thing
-- three times, which is no help at all in choosing.

alter table public.design_recommendations
  add column if not exists reason text;

comment on column public.design_recommendations.reason is
  'One plain sentence saying what makes this option different from the other two.';
