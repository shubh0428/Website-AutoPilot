-- Our cross client work exists to serve clients: watching our suppliers' documentation so their sites
-- stay correct, and learning from their results. With no client switched on there is nothing to serve
-- and nothing to learn from, so running it would be paying a model bill for no one.
--
-- A global job is now queued only when at least one client site is genuinely working: autopilot on, not
-- paused, not killed. The reserved platform site is not a client, so it never counts towards that.

/** True when at least one client site is switched on and running. */
create or replace function private.has_active_client() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sites s
    where s.autopilot_enabled
      and not s.kill_switch
      and s.status <> 'paused'
      and s.id <> coalesce(private.platform_site(), '00000000-0000-0000-0000-000000000000'::uuid)
  )
$$;
revoke all on function private.has_active_client() from public, anon, authenticated;

create or replace function private.enqueue_global(_job_type text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _site uuid := private.platform_site();
begin
  if _site is null then
    raise warning 'no platform site, skipping global job %', _job_type;
    return null;
  end if;
  if not private.has_active_client() then
    raise notice 'no client site is switched on, skipping global job %', _job_type;
    return null;
  end if;
  return private.enqueue_site_job(_site, _job_type, jsonb_build_object('global', true),
    _job_type || '-' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'), 'schedule');
end;
$$;
revoke all on function private.enqueue_global(text) from public, anon, authenticated;
