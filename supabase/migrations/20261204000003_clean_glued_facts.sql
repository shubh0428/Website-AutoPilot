-- Some pages put a phone number, an email address and a city next to each other with nothing between
-- them, so the reader swallowed all three as one address. The reader now cuts such a run back to the
-- real address. These rows were stored before that, so the bad values are removed here: an open question
-- built on a value that was never real is closed, and any stored fact holding one is dropped so the next
-- run reads it again cleanly.

-- A value that is not a plausible address: it keeps running after the ending.
create or replace function private.looks_glued(_value text) returns boolean
language sql immutable set search_path = '' as $$
  select _value ~ '@' and _value !~* '^[a-z0-9._%+-]+@[a-z0-9.-]+\.(com|net|org|in|co|io|uk|us|ae|me|ai|dev|app|design|studio|email|info|biz)$'
$$;

update public.fact_conflicts c
set values = filtered.values, status = case when jsonb_array_length(filtered.values) < 2 then 'resolved' else c.status end
from (
  select id, coalesce(jsonb_agg(v) filter (where not private.looks_glued(v ->> 'value')), '[]'::jsonb) as values
  from public.fact_conflicts, lateral jsonb_array_elements(values) as v
  where key = 'email'
  group by id
) as filtered
where c.id = filtered.id and c.key = 'email';

delete from public.facts where key = 'email' and private.looks_glued(value #>> '{}');
