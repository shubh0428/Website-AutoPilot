-- A confirmed fact cannot contradict another confirmed fact.
--
-- This was possible, and it happened: for one client, `location` and `office_address` were both
-- confirmed as "Faridabad, Haryana" while `office_location` was confirmed as "Noida". Every agent
-- that reads the registry then has to choose, and whichever it picks it is writing a claim about
-- somebody's business that half the registry disagrees with. On a tenth client nobody is reading
-- an explanation of how the choice was made.
--
-- So contradictions are refused at the point of confirming, and recorded for a person to settle.

-- Which keys describe the same thing.
--
-- An explicit list, not a pattern. "location" and "project_location" look alike and mean different
-- things: one is where the business is, the other is where a job was. Guessing from the name is how
-- a registry ends up refusing true facts, which is worse than the problem being solved.
create table if not exists private.fact_subjects (
  key text primary key,
  subject text not null,
  /** What a person is told when two keys in this group disagree. */
  plain text not null
);

insert into private.fact_subjects (key, subject, plain) values
  ('location', 'business_address', 'where the business is based'),
  ('office_location', 'business_address', 'where the business is based'),
  ('office_address', 'business_address', 'where the business is based'),
  ('business_address', 'business_address', 'where the business is based'),
  ('headquarters', 'business_address', 'where the business is based'),
  ('city', 'business_address', 'where the business is based'),
  ('founder', 'founder_name', 'the founder''s name'),
  ('founder_name', 'founder_name', 'the founder''s name'),
  ('founder_role', 'founder_role', 'the founder''s title'),
  ('founder_title', 'founder_role', 'the founder''s title'),
  ('founded', 'founded', 'the year the business started'),
  ('founded_year', 'founded', 'the year the business started'),
  ('phone', 'phone', 'the phone number'),
  ('telephone', 'phone', 'the phone number'),
  ('email', 'email', 'the email address'),
  ('business_name', 'business_name', 'the name of the business'),
  ('company_name', 'business_name', 'the name of the business'),
  ('brand_name', 'business_name', 'the name of the business')
on conflict (key) do update set subject = excluded.subject, plain = excluded.plain;

/** Values compared the way a person would: ignoring case, spacing and surrounding punctuation. */
create or replace function private.fact_value_text(_value jsonb)
returns text
language sql immutable
as $$
  select lower(btrim(regexp_replace(
    case when jsonb_typeof(_value) = 'string' then _value #>> '{}' else _value::text end,
    '\s+', ' ', 'g'), ' .,'));
$$;

/**
 * Refuses a confirmation that contradicts one already made, and records the clash.
 *
 * The value is kept, but not as confirmed, and the clash is written down for a person to settle.
 * Refusing the whole write instead would undo the record of the clash in the same breath, since a
 * failed statement takes its own inserts with it, and would also throw away a value somebody
 * bothered to supply. Agents only ever act on confirmed facts, so an unconfirmed one changes
 * nothing on a client's site while it waits to be settled.
 *
 * The existing fact is left alone: it has already been relied on, and flipping it underneath
 * whatever used it would be the worse outcome.
 */
create or replace function private.facts_must_agree()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  _subject text;
  _plain text;
  _clash record;
begin
  if not new.confirmed then
    return new;
  end if;
  select s.subject, s.plain into _subject, _plain from private.fact_subjects s where s.key = new.key;
  if _subject is null then
    return new;
  end if;

  select f.key, f.value into _clash
  from public.facts f
  join private.fact_subjects s on s.key = f.key
  where f.site_id = new.site_id
    and s.subject = _subject
    and f.confirmed
    and f.id is distinct from new.id
    and private.fact_value_text(f.value) is distinct from private.fact_value_text(new.value)
  limit 1;

  if _clash.key is null then
    return new;
  end if;

  -- Recorded so it appears for a person to settle rather than only failing in a log.
  insert into public.fact_conflicts (site_id, key, values, status)
  values (
    new.site_id,
    _subject,
    jsonb_build_array(
      jsonb_build_object('value', _clash.value, 'where_found', jsonb_build_array('your confirmed facts: ' || _clash.key)),
      jsonb_build_object('value', new.value, 'where_found', jsonb_build_array('being confirmed now: ' || new.key))
    ),
    'open'
  );

  new.confirmed := false;
  raise warning '% was not confirmed as %: % is already confirmed as %, and both describe %. Settle which is right first.',
    new.key, new.value #>> '{}', _clash.key, _clash.value #>> '{}', _plain;
  return new;
end;
$$;

drop trigger if exists facts_must_agree on public.facts;
create trigger facts_must_agree before insert or update of value, confirmed on public.facts
  for each row execute function private.facts_must_agree();
