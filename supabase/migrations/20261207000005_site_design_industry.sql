-- Which industry profile a site's designs are drawn from.
--
-- Kept apart from the existing `niche`, which is free text written during onboarding and is used for
-- search and content. This one has to match a row in design_industries exactly, because it chooses the
-- page blueprints, so it is a foreign key rather than a hint. The client confirms it in the brief chat.

alter table public.sites
  add column if not exists design_industry text references public.design_industries (id);

comment on column public.sites.design_industry is
  'The Design Brain industry profile for this site. Confirmed by the client in the design brief.';
