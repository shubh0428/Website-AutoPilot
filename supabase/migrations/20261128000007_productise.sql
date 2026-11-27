-- P9 Productise: billing, white label, 24 hour undo, kill switch safety work, signed approval links,
-- onboarding progress.

-- Billing (per site per month, tiers by pages, languages and AI prompt panels: spec section 30).
alter table public.orgs
  add column if not exists billing_customer_id text,
  add column if not exists billing_subscription_id text,
  add column if not exists billing_status text not null default 'trial'
    check (billing_status in ('trial', 'active', 'past_due', 'canceled')),
  add column if not exists trial_ends_at timestamptz default (now() + interval '14 days');

-- Onboarding wizard progress (spec section 9, 8 steps).
alter table public.sites
  add column if not exists onboarding_step int not null default 1 check (onboarding_step between 1 and 8),
  add column if not exists onboarding_done_at timestamptz;

-- One click approval links sent by email or WhatsApp. Only a hash of the token is stored.
create table public.approval_links (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  approval_id uuid not null references public.approvals (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_sha256 text not null unique,
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_at timestamptz
);
create trigger approval_links_set_org before insert or update of site_id on public.approval_links
  for each row execute function private.set_org_from_site();
alter table public.approval_links enable row level security; -- service role only
grant all on public.approval_links to service_role;

-- "Undo last 24 hours" (spec section 17 and 22): queue a rollback for every live change from the last
-- 24 hours, newest first. Owners and admins only. Rollbacks run even while the kill switch is on.
create or replace function public.undo_last_24h(_site uuid)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid := private.site_org(_site);
  _f record;
  _n int := 0;
begin
  if _org is null or (coalesce((select auth.role()) = 'service_role', false) is false
     and not private.has_org_role(_org, array['owner', 'admin'])) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  for _f in
    select id from public.fixes
    where site_id = _site and status = 'live' and live_at > now() - interval '24 hours'
    order by live_at desc
  loop
    perform private.enqueue_site_job(_site, 'rollback',
      jsonb_build_object('fix_id', _f.id, 'reason', 'Undo last 24 hours', 'safety', true),
      'undo-' || _f.id::text, (select auth.uid())::text, _n * 5);
    _n := _n + 1;
  end loop;
  insert into public.audit_log (org_id, site_id, actor, action, target, reason)
  values (_org, _site, coalesce((select auth.uid())::text, 'system'), 'undo_last_24h', _site::text, _n || ' changes queued for rollback');
  return _n;
end;
$$;
revoke all on function public.undo_last_24h(uuid) from public, anon;
grant execute on function public.undo_last_24h(uuid) to authenticated, service_role;

-- Kill switch on also turns the edge layer off (spec section 17): queue a safety job the worker runs
-- even while the switch is on.
create or replace function private.on_kill_switch()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.kill_switch and not old.kill_switch
     and exists (select 1 from public.connections c where c.site_id = new.id and c.type = 'edge' and c.status = 'connected') then
    perform private.enqueue_site_job(new.id, 'rollback', jsonb_build_object('edge_disable', true, 'safety', true),
      'edge-off-' || extract(epoch from now())::bigint::text, 'kill_switch');
  end if;
  return new;
end;
$$;
create trigger sites_kill_switch_edge after update of kill_switch on public.sites
  for each row execute function private.on_kill_switch();

-- Safety jobs (rollbacks, edge off) keep running when the kill switch cancels everything else.
create or replace function public.set_kill_switch(_site uuid, _on boolean, _reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid := private.site_org(_site);
  _actor text := coalesce((select auth.uid())::text, 'system');
begin
  if _org is null then
    raise exception 'site not found' using errcode = 'P0002';
  end if;
  if coalesce((select auth.role()) = 'service_role', false) is false
     and not private.has_org_role(_org, array['owner', 'admin']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.sites
    set kill_switch = _on,
        status = case when _on then 'paused' else (case when autopilot_enabled then 'autopilot' else 'onboarding' end) end
    where id = _site;
  if _on then
    update public.agent_runs set status = 'cancelled', finished_at = now(), error_plain = 'Stopped by the kill switch'
      where site_id = _site and status in ('queued', 'running', 'waiting')
        and not coalesce((input ->> 'safety')::boolean, false);
    update public.agent_status set state = 'idle', current_task_plain = 'Paused by the kill switch', progress = null
      where site_id = _site;
  end if;
  insert into public.audit_log (org_id, site_id, actor, action, target, reason)
  values (_org, _site, _actor, case when _on then 'kill_switch.on' else 'kill_switch.off' end, _site::text,
    coalesce(_reason, case when _on then 'All agents paused' else 'Agents resumed' end));
end;
$$;

notify pgrst, 'reload schema';
