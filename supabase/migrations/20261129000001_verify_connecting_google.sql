-- A Search Console or GA4 card must not sit on "Connecting". Radar's pull verifies it, but the daily Radar
-- run only covers sites with autopilot on. This runs Radar every 10 minutes for any site that has a Google
-- card still connecting, whatever its autopilot setting, so the card turns Connected or says what is missing.
create or replace function private.enqueue_radar_for_connecting()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  _s record;
  _n int := 0;
begin
  for _s in
    select distinct c.site_id
    from public.connections c
    join public.sites s on s.id = c.site_id
    where c.type in ('gsc', 'ga4')
      and c.status = 'connecting'
      and coalesce(c.last_checked_at, c.created_at) < now() - interval '1 minute'
      and not s.kill_switch
  loop
    perform private.enqueue_site_job(_s.site_id, 'radar', jsonb_build_object('reason', 'verify_connection'),
      'radar-verify-' || _s.site_id::text || '-' || (extract(epoch from now())::bigint / 600)::text, 'schedule');
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;
revoke all on function private.enqueue_radar_for_connecting() from public, anon, authenticated;

select cron.schedule('autopilot-radar-verify-connecting', '*/10 * * * *', $$select private.enqueue_radar_for_connecting()$$);
