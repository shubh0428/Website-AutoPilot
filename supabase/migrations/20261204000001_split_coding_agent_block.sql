-- One blocked reason used to mean two different things: no AI key, and no automatic fix for this case.
-- The second now has its own reason, "coding_agent", so the floor stops telling owners to connect a key
-- they already have. Rows written before that change still carry the old reason, so they are corrected
-- here. Only rows whose own message says the coding agent is needed are touched.

update public.agent_status
set blocked_by = 'coding_agent'
where blocked_by = 'anthropic'
  and state = 'blocked'
  and current_task_plain like '%needs the coding agent%';

update public.agent_events
set payload = jsonb_set(payload, '{blocked_by}', '"coding_agent"'::jsonb)
where payload ->> 'blocked_by' = 'anthropic'
  and message_plain like '%needs the coding agent%';
