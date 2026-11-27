-- Explicit Data API grants. Newer Supabase projects do not expose new tables by default,
-- so access is granted here and RLS policies decide which rows each role sees.

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant select on public.rules, public.agents, public.bots, public.niche_prompt_templates to anon;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- audit_log stays insert only for users (no update or delete grant).
revoke update, delete, truncate on public.audit_log from authenticated;

-- Future tables created by migrations get the same baseline; each migration still enables RLS.
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
