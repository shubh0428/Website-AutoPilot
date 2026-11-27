-- C05: add crawler hits in one statement so two log batches arriving together never lose counts.
create or replace function public.add_bot_visits(_site uuid, _rows jsonb)
returns int
language sql security definer set search_path = ''
as $$
  with incoming as (
    select (r ->> 'date')::date as date, r ->> 'bot' as bot, r ->> 'path' as path, (r ->> 'hits')::int as hits
    from jsonb_array_elements(_rows) r
  ), upserted as (
    insert into public.bot_visits (site_id, date, bot, path, hits)
    select _site, date, bot, path, hits from incoming
    on conflict (site_id, date, bot, path) do update set hits = public.bot_visits.hits + excluded.hits
    returning 1
  )
  select count(*)::int from upserted;
$$;
revoke all on function public.add_bot_visits(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.add_bot_visits(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
