-- Full audit log (spec section 17): every settings, fact, rule, team and connection change made from the
-- dashboard is recorded with who did it. Plus member emails for the team screen and facts.confirmed_at.

alter table public.facts add column if not exists confirmed_at timestamptz;

create or replace function private.audit_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  _row jsonb := to_jsonb(coalesce(new, old));
  _old jsonb := case when tg_op = 'INSERT' then '{}'::jsonb else to_jsonb(old) end;
  _new jsonb := case when tg_op = 'DELETE' then '{}'::jsonb else to_jsonb(new) end;
  _changed text[];
  _org uuid := coalesce((_row ->> 'org_id')::uuid, case when tg_table_name = 'sites' then (_row ->> 'org_id')::uuid end);
  _site uuid := case when tg_table_name = 'sites' then (_row ->> 'id')::uuid else (_row ->> 'site_id')::uuid end;
  _actor text := (select auth.uid())::text;
begin
  -- Only changes made by signed in users; the worker logs its own actions explicitly.
  if _actor is null then
    return coalesce(new, old);
  end if;
  select array_agg(k order by k) into _changed
  from jsonb_object_keys(_old || _new) k
  where k not in ('id', 'created_at', 'org_id', 'site_id') and (_old -> k) is distinct from (_new -> k);
  if tg_op = 'UPDATE' and _changed is null then
    return new;
  end if;
  insert into public.audit_log (org_id, site_id, actor, action, target, reason)
  values (
    _org,
    _site,
    _actor,
    tg_table_name || '.' || lower(tg_op),
    coalesce(_row ->> 'key', _row ->> 'rule_id', _row ->> 'email', _row ->> 'type', _row ->> 'table_name', _row ->> 'topic', _row ->> 'id'),
    case when tg_op = 'UPDATE' then 'Changed: ' || array_to_string(_changed, ', ') else null end
  );
  return coalesce(new, old);
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['sites', 'facts', 'fact_conflicts', 'rule_overrides', 'org_members', 'org_invites', 'connections', 'db_table_map', 'brand_kits', 'competitors', 'content_calendar', 'issues']
  loop
    execute format(
      'create trigger %I after insert or update or delete on public.%I for each row execute function private.audit_change()',
      t || '_audit', t
    );
  end loop;
end;
$$;

-- Team screen: emails of the members of an org the caller belongs to (auth.users is not readable directly).
create or replace function public.org_member_emails(_org uuid)
returns table (user_id uuid, email text, role text, joined_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, u.email::text, m.role, m.created_at
  from public.org_members m join auth.users u on u.id = m.user_id
  where m.org_id = _org and private.is_org_member(_org)
  order by m.created_at;
$$;
revoke all on function public.org_member_emails(uuid) from public, anon;
grant execute on function public.org_member_emails(uuid) to authenticated;

notify pgrst, 'reload schema';
