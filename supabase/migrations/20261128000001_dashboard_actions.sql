-- P2 dashboard actions: rule tier overrides, team invites, approval decisions, pausing agents.

create table public.rule_overrides (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  rule_id text not null references public.rules (id),
  tier text check (tier in ('green', 'amber', 'red')),
  enabled boolean not null default true,
  unique (site_id, rule_id)
);
create trigger rule_overrides_set_org before insert or update of site_id on public.rule_overrides
  for each row execute function private.set_org_from_site();
alter table public.rule_overrides enable row level security;
create policy rule_overrides_select on public.rule_overrides for select to authenticated
  using (private.is_org_member(org_id));
create policy rule_overrides_write on public.rule_overrides for all to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin']))
  with check (private.has_org_role(org_id, array['owner', 'admin']));
grant select, insert, update, delete on public.rule_overrides to authenticated;
grant all on public.rule_overrides to service_role;

create table public.org_invites (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null default 'viewer' check (role in ('admin', 'approver', 'viewer')),
  invited_by uuid references auth.users (id) on delete set null,
  accepted_at timestamptz,
  unique (org_id, email)
);
alter table public.org_invites enable row level security;
create policy org_invites_select on public.org_invites for select to authenticated
  using (private.is_org_member(org_id));
create policy org_invites_write on public.org_invites for all to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin']))
  with check (private.has_org_role(org_id, array['owner', 'admin']));
grant select, insert, update, delete on public.org_invites to authenticated;
grant all on public.org_invites to service_role;

-- Turns pending invites for the signed in user's email into memberships. Called after sign in.
create or replace function public.accept_invites()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  _uid uuid := (select auth.uid());
  _email text;
  _n int := 0;
begin
  if _uid is null then
    return 0;
  end if;
  select lower(u.email) into _email from auth.users u where u.id = _uid;
  with pending as (
    update public.org_invites i set accepted_at = now()
    where lower(i.email) = _email and i.accepted_at is null
    returning i.org_id, i.role
  ), added as (
    insert into public.org_members (org_id, user_id, role)
    select p.org_id, _uid, p.role from pending p
    on conflict (org_id, user_id) do nothing
    returning 1
  )
  select count(*) into _n from added;
  return _n;
end;
$$;
revoke all on function public.accept_invites() from public, anon;
grant execute on function public.accept_invites() to authenticated;

-- Approve or reject a change. Approve queues the publish job; reject feeds brand voice memory (C14).
create or replace function public.decide_approval(_approval uuid, _decision text, _reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _a public.approvals%rowtype;
  _f public.fixes%rowtype;
  _uid uuid := (select auth.uid());
  _run uuid;
begin
  if _decision not in ('approved', 'rejected') then
    raise exception 'decision must be approved or rejected' using errcode = '22023';
  end if;
  select * into _a from public.approvals where id = _approval for update;
  if _a.id is null then
    raise exception 'approval not found' using errcode = 'P0002';
  end if;
  if not private.has_org_role(_a.org_id, array['owner', 'admin', 'approver']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if _a.status <> 'pending' then
    raise exception 'this change was already decided' using errcode = 'P0001';
  end if;
  select * into _f from public.fixes where id = _a.fix_id for update;

  update public.approvals
    set status = _decision, decided_by = _uid, decided_at = now(), reason = _reason
    where id = _approval;

  if _decision = 'approved' then
    update public.fixes set status = 'approved' where id = _f.id;
    insert into public.agent_runs (site_id, agent, job_type, idempotency_key, status, input)
    values (_f.site_id, 'Courier', 'publish', 'publish-' || _f.id::text, 'queued', jsonb_build_object('fix_id', _f.id))
    on conflict (site_id, idempotency_key) do update set status = 'queued'
    returning id into _run;
    perform pgmq.send('publish', jsonb_build_object(
      'site_id', _f.site_id, 'job_type', 'publish', 'input', jsonb_build_object('fix_id', _f.id),
      'idempotency_key', 'publish-' || _f.id::text, 'requested_by', _uid::text, 'run_id', _run
    ), 0);
    perform public.record_agent_event(_f.site_id, _run, 'Judge', 'status',
      left('Approved: ' || coalesce(nullif(_f.title_plain, ''), 'a change') || '. Courier will publish it.', 240),
      jsonb_build_object('approval_id', _approval, 'fix_id', _f.id, 'handoff', jsonb_build_object('from', 'Judge', 'to', 'Courier')),
      'idle', null, 'Approved, handed to Courier');
  else
    update public.fixes set status = 'failed',
      judge_report = coalesce(judge_report, '{}'::jsonb) || jsonb_build_object('rejected', true, 'reason', _reason)
      where id = _f.id;
    if _f.issue_id is not null then
      update public.issues set status = 'open' where id = _f.issue_id;
    end if;
    insert into public.experiments (site_id, kind, page_id, variant, result)
    values (_f.site_id, 'fix_outcome', null,
      jsonb_build_object('fix_id', _f.id, 'agent', _f.agent, 'kind', _f.kind),
      jsonb_build_object('decision', 'rejected', 'reason', _reason));
    perform public.record_agent_event(_f.site_id, null, 'Judge', 'status',
      left('Rejected: ' || coalesce(nullif(_f.title_plain, ''), 'a change') || '. Strategist will remember this.', 240),
      jsonb_build_object('approval_id', _approval, 'fix_id', _f.id), 'idle', null, 'Rejected by the owner');
  end if;

  insert into public.audit_log (org_id, site_id, actor, action, target, reason)
  values (_a.org_id, _f.site_id, _uid::text, 'approval.' || _decision, _f.id::text, _reason);
end;
$$;
revoke all on function public.decide_approval(uuid, text, text) from public, anon;
grant execute on function public.decide_approval(uuid, text, text) to authenticated;

-- Pause or resume one agent on one site ("Pause this agent" in the agent drawer).
create or replace function public.set_agent_paused(_site uuid, _agent text, _paused boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid := private.site_org(_site);
begin
  if _org is null or not private.has_org_role(_org, array['owner', 'admin']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.agent_status set paused = _paused,
    current_task_plain = case when _paused then 'Paused by the owner' else 'Waiting for the next job' end,
    state = 'idle', progress = null, last_event_at = now()
    where site_id = _site and agent = _agent;
  insert into public.audit_log (org_id, site_id, actor, action, target, reason)
  values (_org, _site, (select auth.uid())::text, case when _paused then 'agent.paused' else 'agent.resumed' end, _agent, null);
end;
$$;
revoke all on function public.set_agent_paused(uuid, text, boolean) from public, anon;
grant execute on function public.set_agent_paused(uuid, text, boolean) to authenticated;
