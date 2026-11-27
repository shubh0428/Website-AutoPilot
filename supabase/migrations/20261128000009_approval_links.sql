-- One click approval from an email link (P9): the same decision path as decide_approval, run as the
-- link's user without a browser session. Links are single use, expire after 7 days, and the user must
-- still be an owner, admin or approver.

create or replace function private.decide_approval_as(_approval uuid, _decision text, _reason text, _uid uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _a public.approvals%rowtype;
  _f public.fixes%rowtype;
  _run uuid;
begin
  if _decision not in ('approved', 'rejected') then
    raise exception 'decision must be approved or rejected' using errcode = '22023';
  end if;
  select * into _a from public.approvals where id = _approval for update;
  if _a.id is null then
    raise exception 'approval not found' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.org_members m where m.org_id = _a.org_id and m.user_id = _uid
                 and m.role in ('owner', 'admin', 'approver')) then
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

create or replace function public.decide_approval(_approval uuid, _decision text, _reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.decide_approval_as(_approval, _decision, _reason, (select auth.uid()));
end;
$$;

create or replace function public.decide_approval_by_link(_token_sha256 text, _decision text, _reason text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _l public.approval_links%rowtype;
begin
  select * into _l from public.approval_links where token_sha256 = _token_sha256 for update;
  if _l.id is null or _l.used_at is not null or _l.expires_at < now() then
    raise exception 'this link is no longer valid' using errcode = 'P0001';
  end if;
  update public.approval_links set used_at = now() where id = _l.id;
  perform private.decide_approval_as(_l.approval_id, _decision, _reason, _l.user_id);
  return _l.approval_id;
end;
$$;

revoke all on function private.decide_approval_as(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.decide_approval_by_link(text, text, text) from public, anon, authenticated;
grant execute on function public.decide_approval_by_link(text, text, text) to service_role;

notify pgrst, 'reload schema';
