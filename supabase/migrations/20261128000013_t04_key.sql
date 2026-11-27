-- T04: the job key used whole seconds, so two edits of one fact in the same second (for example
-- confirming and then correcting it) queued one sync. Key each change by its value and time instead.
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
        'ledger-' || new.id::text || '-' || md5(new.value::text || clock_timestamp()::text), 'fact_registry');
    end if;
  end if;
  return new;
end;
$$;
