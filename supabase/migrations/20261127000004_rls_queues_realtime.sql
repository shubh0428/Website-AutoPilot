-- Row Level Security on every table, RPCs, pgmq queues, Realtime and Storage (spec sections 17, 20, 22).

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

-- Reference tables: readable by everyone, written only by migrations and the service role.
do $$
declare
  t text;
begin
  foreach t in array array['rules', 'agents', 'bots', 'niche_prompt_templates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to anon, authenticated using (true)', t || '_read', t);
  end loop;
end;
$$;

alter table public.orgs enable row level security;
create policy orgs_select on public.orgs for select to authenticated
  using (private.is_org_member(id));
create policy orgs_update on public.orgs for update to authenticated
  using (private.has_org_role(id, array['owner', 'admin']))
  with check (private.has_org_role(id, array['owner', 'admin']));

alter table public.org_members enable row level security;
create policy org_members_select on public.org_members for select to authenticated
  using (private.is_org_member(org_id));
create policy org_members_insert on public.org_members for insert to authenticated
  with check (private.has_org_role(org_id, array['owner', 'admin']));
create policy org_members_update on public.org_members for update to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin']))
  with check (private.has_org_role(org_id, array['owner', 'admin']));
create policy org_members_delete on public.org_members for delete to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin']));

alter table public.sites enable row level security;
create policy sites_select on public.sites for select to authenticated
  using (private.is_org_member(org_id));
create policy sites_insert on public.sites for insert to authenticated
  with check (private.has_org_role(org_id, array['owner', 'admin']));
create policy sites_update on public.sites for update to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin']))
  with check (private.has_org_role(org_id, array['owner', 'admin']));
create policy sites_delete on public.sites for delete to authenticated
  using (private.has_org_role(org_id, array['owner']));

-- Tenant tables members can read and owners or admins can change.
do $$
declare
  t text;
begin
  foreach t in array array[
    'site_stack', 'connections', 'db_table_map', 'brand_kits', 'facts', 'fact_conflicts', 'competitors',
    'pages', 'issues', 'prompt_panels', 'prompts', 'content_calendar', 'reviews', 'mentions', 'experiments'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_org_member(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.has_org_role(org_id, array[''owner'', ''admin'']))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (private.has_org_role(org_id, array[''owner'', ''admin''])) with check (private.has_org_role(org_id, array[''owner'', ''admin'']))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.has_org_role(org_id, array[''owner'', ''admin'']))', t || '_delete', t);
  end loop;
end;
$$;

-- Tenant tables members can only read; the worker writes them with the service role.
do $$
declare
  t text;
begin
  foreach t in array array[
    'crawls', 'page_snapshots', 'links', 'embeddings', 'fixes', 'deploys', 'rollbacks', 'db_write_batches',
    'gsc_daily', 'url_inspections', 'indexnow_pings', 'ga4_daily', 'ai_runs', 'source_map', 'rank_daily',
    'agent_runs', 'agent_events', 'agent_status', 'scores_daily', 'reports', 'audit_log', 'events'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_org_member(org_id))', t || '_select', t);
  end loop;
end;
$$;

-- Approvals: approvers decide, they never create or delete.
alter table public.approvals enable row level security;
create policy approvals_select on public.approvals for select to authenticated
  using (private.is_org_member(org_id));
create policy approvals_update on public.approvals for update to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin', 'approver']))
  with check (private.has_org_role(org_id, array['owner', 'admin', 'approver']));

-- Service role only (no policies): free_scans, site_locks.
alter table public.free_scans enable row level security;
alter table public.site_locks enable row level security;

revoke update, delete, truncate on public.audit_log from anon, authenticated;

-- ---------------------------------------------------------------------------
-- New sites get one agent_status row per agent so the floor always shows 22 cards.
-- ---------------------------------------------------------------------------

create or replace function private.seed_agent_status()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.agent_status (org_id, site_id, agent, state, current_task_plain)
  select new.org_id, new.id, a.name, 'idle', null from public.agents a
  on conflict (site_id, agent) do nothing;
  return new;
end;
$$;
create trigger sites_seed_agent_status after insert on public.sites
  for each row execute function private.seed_agent_status();

-- ---------------------------------------------------------------------------
-- Queues (pgmq). One queue per job family (spec section 20).
-- ---------------------------------------------------------------------------

do $$
declare
  q text;
begin
  foreach q in array array['scan', 'diagnose', 'fix', 'publish', 'watch', 'oracle', 'report', 'webhook'] loop
    if not exists (select 1 from pgmq.list_queues() l where l.queue_name = q) then
      perform pgmq.create(q);
    end if;
  end loop;
end;
$$;

create or replace function public.enqueue_job(_queue text, _message jsonb, _delay int default 0)
returns bigint
language sql security definer set search_path = ''
as $$
  select pgmq.send(_queue, _message, _delay);
$$;

create or replace function public.read_jobs(_queue text, _vt int default 120, _qty int default 1)
returns table (msg_id bigint, read_ct int, enqueued_at timestamptz, message jsonb)
language sql security definer set search_path = ''
as $$
  select r.msg_id, r.read_ct, r.enqueued_at, r.message from pgmq.read(_queue, _vt, _qty) r;
$$;

create or replace function public.ack_job(_queue text, _msg_id bigint)
returns boolean
language sql security definer set search_path = ''
as $$
  select pgmq.delete(_queue, _msg_id);
$$;

create or replace function public.archive_job(_queue text, _msg_id bigint)
returns boolean
language sql security definer set search_path = ''
as $$
  select pgmq.archive(_queue, _msg_id);
$$;

create or replace function public.retry_job_later(_queue text, _msg_id bigint, _delay_seconds int)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform pgmq.set_vt(_queue, _msg_id, _delay_seconds);
end;
$$;

create or replace function public.queue_depths()
returns table (queue_name text, depth bigint)
language sql security definer set search_path = ''
as $$
  select m.queue_name, m.queue_length from pgmq.metrics_all() m;
$$;

-- Per site write lock with expiry.
create or replace function public.acquire_site_lock(_site uuid, _holder text, _ttl_seconds int default 900)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  _ok boolean;
begin
  insert into public.site_locks (site_id, holder, locked_until)
  values (_site, _holder, now() + make_interval(secs => _ttl_seconds))
  on conflict (site_id) do update
    set holder = excluded.holder, locked_until = excluded.locked_until, created_at = now()
    where public.site_locks.locked_until < now() or public.site_locks.holder = excluded.holder
  returning true into _ok;
  return coalesce(_ok, false);
end;
$$;

create or replace function public.release_site_lock(_site uuid, _holder text)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.site_locks where site_id = _site and holder = _holder;
$$;

-- One call to log an agent event and move its card (used by the worker).
create or replace function public.record_agent_event(
  _site uuid,
  _run uuid,
  _agent text,
  _kind text,
  _message text,
  _payload jsonb default '{}'::jsonb,
  _state text default null,
  _progress numeric default null,
  _task text default null,
  _found_delta int default 0,
  _fixed_delta int default 0,
  _last_change jsonb default null,
  _blocked_by text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _id uuid;
begin
  insert into public.agent_events (site_id, run_id, agent, kind, message_plain, payload)
  values (_site, _run, _agent, _kind, left(_message, 240), coalesce(_payload, '{}'::jsonb))
  returning id into _id;

  insert into public.agent_status (site_id, agent, state, current_task_plain, progress, run_id, last_event_at,
    today_found, today_fixed, counters_date, last_change, blocked_by)
  values (_site, _agent, coalesce(_state, 'idle'), coalesce(_task, _message), _progress, _run, now(),
    greatest(_found_delta, 0), greatest(_fixed_delta, 0), current_date, _last_change, _blocked_by)
  on conflict (site_id, agent) do update set
    state = coalesce(_state, public.agent_status.state),
    current_task_plain = case when _state is null and _task is null then public.agent_status.current_task_plain
                              else coalesce(_task, _message) end,
    progress = case when _state is null then coalesce(_progress, public.agent_status.progress) else _progress end,
    run_id = coalesce(_run, public.agent_status.run_id),
    last_event_at = now(),
    today_found = case when public.agent_status.counters_date = current_date
                       then public.agent_status.today_found else 0 end + greatest(_found_delta, 0),
    today_fixed = case when public.agent_status.counters_date = current_date
                       then public.agent_status.today_fixed else 0 end + greatest(_fixed_delta, 0),
    counters_date = current_date,
    last_change = coalesce(_last_change, public.agent_status.last_change),
    blocked_by = case when _state = 'blocked' then _blocked_by when _state is not null then null
                      else public.agent_status.blocked_by end;
  return _id;
end;
$$;

-- Users start jobs through this function: it checks role and kill switch, records the run,
-- puts the Conductor card in "queued" and sends the message to the right queue.
create or replace function public.request_job(
  _site uuid,
  _job_type text,
  _input jsonb default '{}'::jsonb,
  _idempotency_key text default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _org uuid;
  _kill boolean;
  _queue text;
  _run uuid;
  _key text := coalesce(_idempotency_key, gen_random_uuid()::text);
  _is_service boolean := coalesce((select auth.role()) = 'service_role', false);
  _label text;
begin
  select s.org_id, s.kill_switch into _org, _kill from public.sites s where s.id = _site;
  if _org is null then
    raise exception 'site not found' using errcode = 'P0002';
  end if;
  if not _is_service and not private.has_org_role(_org, array['owner', 'admin', 'approver']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if _kill then
    raise exception 'autopilot is paused for this site (kill switch is on)' using errcode = 'P0001';
  end if;

  _queue := case _job_type
    when 'demo' then 'scan'
    when 'full_scan' then 'scan'
    when 'diagnose' then 'diagnose'
    when 'fix' then 'fix'
    when 'publish' then 'publish'
    when 'rollback' then 'publish'
    when 'watch' then 'watch'
    when 'oracle_panel' then 'oracle'
    when 'report' then 'report'
    else null end;
  if _queue is null then
    raise exception 'unknown job type %', _job_type using errcode = '22023';
  end if;

  select r.id into _run from public.agent_runs r where r.site_id = _site and r.idempotency_key = _key;
  if _run is not null then
    return _run; -- idempotent: same key, same run
  end if;

  insert into public.agent_runs (site_id, agent, job_type, idempotency_key, status, input)
  values (_site, 'Conductor', _job_type, _key, 'queued', coalesce(_input, '{}'::jsonb))
  returning id into _run;

  _label := case _job_type
    when 'demo' then 'Test job queued'
    when 'full_scan' then 'Full scan queued'
    when 'oracle_panel' then 'AI answers panel queued'
    when 'report' then 'Weekly report queued'
    when 'watch' then 'Health check queued'
    else 'Job queued' end;

  perform public.record_agent_event(_site, _run, 'Conductor', 'status', _label,
    jsonb_build_object('phase', 'queued', 'job_type', _job_type), 'queued', null, _label);

  perform pgmq.send(_queue, jsonb_build_object(
    'site_id', _site, 'job_type', _job_type, 'input', coalesce(_input, '{}'::jsonb),
    'idempotency_key', _key, 'requested_by', (select auth.uid())::text, 'run_id', _run
  ), 0);

  return _run;
end;
$$;

-- Workspace creation for a signed in user: the creator becomes the owner.
create or replace function public.create_org(_name text, _slug text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _uid uuid := (select auth.uid());
  _org uuid;
begin
  if _uid is null then
    raise exception 'sign in first' using errcode = '42501';
  end if;
  insert into public.orgs (name, slug) values (_name, _slug) returning id into _org;
  insert into public.org_members (org_id, user_id, role) values (_org, _uid, 'owner');
  insert into public.audit_log (org_id, actor, action, target, reason)
  values (_org, _uid::text, 'org.created', _slug, 'Workspace created');
  return _org;
end;
$$;

-- Kill switch: owners and admins only. The worker watches sites.kill_switch and aborts runs.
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
      where site_id = _site and status in ('queued', 'running', 'waiting');
    update public.agent_status set state = 'idle', current_task_plain = 'Paused by the kill switch', progress = null
      where site_id = _site;
  end if;
  insert into public.audit_log (org_id, site_id, actor, action, target, reason)
  values (_org, _site, _actor, case when _on then 'kill_switch.on' else 'kill_switch.off' end, _site::text,
    coalesce(_reason, case when _on then 'All agents paused' else 'Agents resumed' end));
end;
$$;

-- Vault wrappers: secrets go in, only the service role can read them back.
create or replace function public.store_secret(_name text, _secret text, _description text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _id uuid;
begin
  select s.id into _id from vault.secrets s where s.name = _name;
  if _id is null then
    _id := vault.create_secret(_secret, _name, coalesce(_description, ''));
  else
    perform vault.update_secret(_id, _secret, _name, coalesce(_description, ''));
  end if;
  return _id;
end;
$$;

create or replace function public.read_secret(_id uuid)
returns text
language sql security definer set search_path = ''
as $$
  select d.decrypted_secret from vault.decrypted_secrets d where d.id = _id;
$$;

-- Lock down: queue, lock, event, vault functions are for the service role only.
revoke all on function public.enqueue_job(text, jsonb, int) from public, anon, authenticated;
revoke all on function public.read_jobs(text, int, int) from public, anon, authenticated;
revoke all on function public.ack_job(text, bigint) from public, anon, authenticated;
revoke all on function public.archive_job(text, bigint) from public, anon, authenticated;
revoke all on function public.retry_job_later(text, bigint, int) from public, anon, authenticated;
revoke all on function public.queue_depths() from public, anon, authenticated;
revoke all on function public.acquire_site_lock(uuid, text, int) from public, anon, authenticated;
revoke all on function public.release_site_lock(uuid, text) from public, anon, authenticated;
revoke all on function public.record_agent_event(uuid, uuid, text, text, text, jsonb, text, numeric, text, int, int, jsonb, text) from public, anon, authenticated;
revoke all on function public.store_secret(text, text, text) from public, anon, authenticated;
revoke all on function public.read_secret(uuid) from public, anon, authenticated;
grant execute on function public.enqueue_job(text, jsonb, int) to service_role;
grant execute on function public.read_jobs(text, int, int) to service_role;
grant execute on function public.ack_job(text, bigint) to service_role;
grant execute on function public.archive_job(text, bigint) to service_role;
grant execute on function public.retry_job_later(text, bigint, int) to service_role;
grant execute on function public.queue_depths() to service_role;
grant execute on function public.acquire_site_lock(uuid, text, int) to service_role;
grant execute on function public.release_site_lock(uuid, text) to service_role;
grant execute on function public.record_agent_event(uuid, uuid, text, text, text, jsonb, text, numeric, text, int, int, jsonb, text) to service_role;
grant execute on function public.store_secret(text, text, text) to service_role;
grant execute on function public.read_secret(uuid) to service_role;

revoke all on function public.request_job(uuid, text, jsonb, text) from public, anon;
revoke all on function public.create_org(text, text) from public, anon;
revoke all on function public.set_kill_switch(uuid, boolean, text) from public, anon;
grant execute on function public.request_job(uuid, text, jsonb, text) to authenticated, service_role;
grant execute on function public.create_org(text, text) to authenticated;
grant execute on function public.set_kill_switch(uuid, boolean, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Realtime: the Agent Floor subscribes to these by site_id (RLS applies).
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table
  public.agent_events, public.agent_status, public.fixes, public.approvals, public.issues;

-- ---------------------------------------------------------------------------
-- Storage buckets (all private; the UI gets signed URLs from server code).
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values
  ('screenshots', 'screenshots', false),
  ('snapshots', 'snapshots', false),
  ('reports', 'reports', false),
  ('client-snapshots', 'client-snapshots', false),
  ('assets', 'assets', false),
  ('brochures', 'brochures', false)
on conflict (id) do nothing;
