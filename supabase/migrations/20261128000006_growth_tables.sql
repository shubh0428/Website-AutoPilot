-- P7: tables and job types for the remaining agents, triggers T01 to T14 and capabilities C02 to C16.

create or replace function private.queue_for(_job_type text)
returns text
language sql immutable
as $$
  select case _job_type
    when 'demo' then 'scan'
    when 'full_scan' then 'scan'
    when 'diagnose' then 'diagnose'
    when 'fix' then 'fix'
    when 'content' then 'fix'
    when 'architect' then 'fix'
    when 'translate' then 'fix'
    when 'ledger' then 'diagnose'
    when 'publish' then 'publish'
    when 'rollback' then 'publish'
    when 'watch' then 'watch'
    when 'radar' then 'watch'
    when 'uptime' then 'watch'
    when 'experiment' then 'watch'
    when 'bot_logs' then 'watch'
    when 'oracle_panel' then 'oracle'
    when 'rival_watch' then 'oracle'
    when 'platform_watch' then 'oracle'
    when 'herald' then 'oracle'
    when 'learning' then 'report'
    when 'report' then 'report'
    when 'webhook' then 'webhook'
    when 'pr_guard' then 'webhook'
    else null end;
$$;

create or replace function private.job_label(_job_type text)
returns text
language sql immutable
as $$
  select case _job_type
    when 'demo' then 'Test job queued'
    when 'full_scan' then 'Full scan queued'
    when 'oracle_panel' then 'AI answers panel queued'
    when 'report' then 'Weekly report queued'
    when 'watch' then 'Health check queued'
    when 'radar' then 'Search data pull queued'
    when 'fix' then 'Fix queued'
    when 'content' then 'Content writing queued'
    when 'architect' then 'New pages queued'
    when 'translate' then 'Translation sync queued'
    when 'ledger' then 'Fact check queued'
    when 'publish' then 'Publish queued'
    when 'rollback' then 'Rollback queued'
    when 'uptime' then 'Uptime check queued'
    when 'experiment' then 'Title experiment check queued'
    when 'bot_logs' then 'Bot visit log check queued'
    when 'rival_watch' then 'Competitor watch queued'
    when 'platform_watch' then 'Platform watch queued'
    when 'herald' then 'Reputation check queued'
    when 'learning' then 'Cross client learning queued'
    when 'pr_guard' then 'Pull request check queued'
    else 'Job queued' end;
$$;

-- C05: which pages search and AI crawlers actually visit (from hosting logs).
create table public.bot_visits (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  date date not null,
  bot text not null,
  path text not null,
  hits int not null default 0,
  unique (site_id, date, bot, path)
);

-- C07: lead attribution WITHOUT personal data: only where a lead came from (spec section 17).
create table public.lead_attribution (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  received_at timestamptz not null default now(),
  landing_page text,
  channel text,
  source text
);

-- C15: language versions and when each was last synced with its source page.
create table public.translations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  source_url text not null,
  lang text not null,
  target_url text not null,
  source_hash text,
  synced_at timestamptz,
  status text not null default 'in_sync' check (status in ('in_sync', 'stale', 'syncing')),
  unique (site_id, source_url, lang)
);

-- T13: uptime and certificate checks.
create table public.uptime_checks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  status int,
  ms int,
  ok boolean not null,
  cert_days_left int,
  error text
);
create index uptime_checks_site_idx on public.uptime_checks (site_id, created_at desc);

-- Outbound messages (C08 outreach, C09 review requests, approvals, reports). Drafted by agents, sent only
-- after approval. Recipients are stored as a hash plus a masked label, never in clear text.
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'gbp')),
  purpose text not null check (purpose in ('outreach', 'review_request', 'gbp_post', 'review_reply', 'report', 'approval')),
  to_hash text,
  to_label text,
  subject text,
  body text not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'sent', 'failed', 'rejected')),
  fix_id uuid references public.fixes (id) on delete set null,
  sent_at timestamptz,
  provider_ref text
);

-- C13: cross client learning store (anonymised, no site ids): which fix formats move results.
create table public.playbook (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  niche text not null,
  kind text not null, -- fix agent or content format
  variant text not null,
  successes int not null default 0,
  trials int not null default 0,
  mean_uplift numeric,
  unique (niche, kind, variant)
);

-- T10: competitor pages seen, to spot new ones.
create table public.competitor_pages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  site_id uuid not null references public.sites (id) on delete cascade,
  competitor_domain text not null,
  url text not null,
  first_seen_at timestamptz not null default now(),
  unique (site_id, url)
);

-- T11: official platform pages watched for changes (global).
create table public.platform_watch (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  url text not null unique,
  label text not null,
  content_hash text,
  checked_at timestamptz,
  changed_at timestamptz
);
insert into public.platform_watch (url, label) values
  ('https://developers.google.com/search/updates', 'Google Search Central updates'),
  ('https://developers.google.com/search/docs/crawling-indexing/overview-google-crawlers', 'Google crawlers'),
  ('https://platform.openai.com/docs/bots', 'OpenAI crawlers'),
  ('https://support.anthropic.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler', 'Anthropic crawlers'),
  ('https://docs.perplexity.ai/guides/bots', 'Perplexity crawlers'),
  ('https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0', 'Bing crawlers')
on conflict (url) do nothing;

do $$
declare
  t text;
begin
  foreach t in array array['bot_visits', 'lead_attribution', 'translations', 'uptime_checks', 'messages', 'competitor_pages'] loop
    execute format('create trigger %I before insert or update of site_id on public.%I for each row execute function private.set_org_from_site()', t || '_set_org', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_org_member(org_id))', t || '_select', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end;
$$;

-- Owners and admins approve or reject drafted messages from the dashboard.
create policy messages_update on public.messages for update to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin', 'approver']))
  with check (private.has_org_role(org_id, array['owner', 'admin', 'approver']));
grant update on public.messages to authenticated;

alter table public.playbook enable row level security;
create policy playbook_read on public.playbook for select to authenticated using (true);
grant select on public.playbook to authenticated;
grant all on public.playbook to service_role;

alter table public.platform_watch enable row level security;
create policy platform_watch_read on public.platform_watch for select to authenticated using (true);
grant select on public.platform_watch to authenticated;
grant all on public.platform_watch to service_role;

-- T04: a confirmed fact changes, so every page, schema block, llms.txt and profile showing it is updated.
create or replace function private.on_fact_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.confirmed and (tg_op = 'INSERT' or old.value is distinct from new.value or not old.confirmed) then
    insert into public.events (site_id, source, type, payload)
    values (new.site_id, 'fact_registry', 'fact_changed',
      jsonb_build_object('key', new.key, 'value', new.value, 'old_value', case when tg_op = 'UPDATE' then old.value end));
    if exists (select 1 from public.sites s where s.id = new.site_id and not s.kill_switch) then
      perform private.enqueue_site_job(new.site_id, 'ledger', jsonb_build_object('fact_key', new.key, 'trigger', 'T04'),
        'ledger-' || new.id::text || '-' || extract(epoch from now())::bigint::text, 'fact_registry');
    end if;
  end if;
  return new;
end;
$$;
create trigger facts_t04 after insert or update on public.facts for each row execute function private.on_fact_change();

-- Schedules: uptime every 5 minutes (T13), daily competitor, platform, bot log and experiment checks,
-- weekly cross client learning (C13) and reputation checks (T12).
select cron.schedule('autopilot-uptime', '*/5 * * * *', $$select private.enqueue_for_autopilot_sites_every('uptime', 5)$$);
select cron.schedule('autopilot-rival-daily', '0 4 * * *', $$select private.enqueue_for_autopilot_sites('rival_watch')$$);
select cron.schedule('autopilot-bot-logs-daily', '20 4 * * *', $$select private.enqueue_for_autopilot_sites('bot_logs')$$);
select cron.schedule('autopilot-experiments-daily', '40 5 * * *', $$select private.enqueue_for_autopilot_sites('experiment')$$);
select cron.schedule('autopilot-herald-daily', '10 6 * * *', $$select private.enqueue_for_autopilot_sites('herald')$$);

-- Uptime runs more often than once a day, so its idempotency key uses the time bucket.
create or replace function private.enqueue_for_autopilot_sites_every(_job_type text, _minutes int)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  _s record;
  _n int := 0;
  _bucket text := (floor(extract(epoch from now()) / (_minutes * 60)))::bigint::text;
begin
  for _s in select id from public.sites where autopilot_enabled and not kill_switch loop
    perform private.enqueue_site_job(_s.id, _job_type, '{}'::jsonb, _job_type || '-' || _bucket, 'schedule');
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;
revoke all on function private.enqueue_for_autopilot_sites_every(text, int) from public, anon, authenticated;

-- Platform watch and learning are global jobs: one run a day or week, carried by the oldest site on autopilot.
create or replace function private.enqueue_global(_job_type text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _site uuid;
begin
  select id into _site from public.sites where autopilot_enabled and not kill_switch order by created_at limit 1;
  if _site is null then
    return null;
  end if;
  return private.enqueue_site_job(_site, _job_type, jsonb_build_object('global', true),
    _job_type || '-' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'), 'schedule');
end;
$$;
revoke all on function private.enqueue_global(text) from public, anon, authenticated;
select cron.schedule('autopilot-platform-watch-daily', '0 2 * * *', $$select private.enqueue_global('platform_watch')$$);
select cron.schedule('autopilot-learning-weekly', '0 1 * * 0', $$select private.enqueue_global('learning')$$);

alter publication supabase_realtime add table public.messages;
notify pgrst, 'reload schema';
