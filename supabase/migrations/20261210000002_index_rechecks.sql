-- Re-checking a page we tried to get indexed, on day 1, 3, 7 and 14.
--
-- Getting a page indexed is not something that either succeeds or fails the moment a change goes
-- live. Google decides in its own time, so a claim that a fix worked has to be checked days later or
-- it is just a hope. These rows are what turn "we linked the page" into "Google crawled it on the
-- third day and indexed it on the seventh".

create table if not exists public.index_rechecks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  site_id uuid not null references public.sites (id) on delete cascade,
  org_id uuid not null references public.orgs (id) on delete cascade,
  url text not null,
  /** What was done to try to get it indexed, in plain words, so the record explains itself later. */
  action text not null,
  /** What Google said before we touched it. The before half of every claim. */
  before_verdict text,
  before_coverage text,
  /** When the next look is due. Null once every check has been done. */
  due_at timestamptz,
  /** Which check this is: 1, 3, 7 or 14 days after the change. */
  day integer not null default 1 check (day in (1, 3, 7, 14)),
  checked_at timestamptz,
  after_verdict text,
  after_coverage text,
  unique (site_id, url, day)
);
create index if not exists index_rechecks_due_idx on public.index_rechecks (due_at) where due_at is not null;

create trigger index_rechecks_set_org before insert or update of site_id on public.index_rechecks
  for each row execute function private.set_org_from_site();

alter table public.index_rechecks enable row level security;

create policy index_rechecks_select on public.index_rechecks for select to authenticated
  using (private.is_org_member(org_id));
create policy index_rechecks_insert on public.index_rechecks for insert to authenticated
  with check (private.has_org_role(org_id, array['owner', 'admin']));
create policy index_rechecks_update on public.index_rechecks for update to authenticated
  using (private.has_org_role(org_id, array['owner', 'admin']))
  with check (private.has_org_role(org_id, array['owner', 'admin']));

/**
 * Books the four checks for one page, counting from now.
 *
 * Re-booking the same page replaces its outstanding checks rather than adding a second set, so a
 * page fixed twice does not end up checked eight times.
 */
create or replace function private.book_index_rechecks(_site uuid, _url text, _action text,
                                                       _verdict text, _coverage text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  _days integer[] := array[1, 3, 7, 14];
  _d integer;
begin
  foreach _d in array _days loop
    insert into public.index_rechecks (site_id, url, action, before_verdict, before_coverage, day, due_at)
    values (_site, _url, _action, _verdict, _coverage, _d, now() + (_d || ' days')::interval)
    on conflict (site_id, url, day) do update
      set action = excluded.action,
          before_verdict = excluded.before_verdict,
          before_coverage = excluded.before_coverage,
          due_at = excluded.due_at,
          checked_at = null,
          after_verdict = null,
          after_coverage = null;
  end loop;
  return array_length(_days, 1);
end;
$$;
revoke all on function private.book_index_rechecks(uuid, text, text, text, text) from public, anon, authenticated;
