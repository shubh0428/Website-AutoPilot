-- Work spanning every client runs against one client's site, because that is where a global job is
-- attached. Those events are now marked internal when they are written, so they stay out of that
-- client's popups and Live Console. Rows written before that change still carry no mark, so a client
-- can still read our housekeeping in their log. They are marked here.
--
-- Matching is on the exact sentences those two jobs write, so no event about a client's own site is
-- touched. The per site line "... changed. Doctor will re-check your site" is deliberately left alone:
-- that one really is about their site.

update public.agent_events
set payload = jsonb_set(payload, '{internal}', 'true'::jsonb)
where payload ->> 'internal' is distinct from 'true'
  and (
    message_plain like 'Checking % official Google and AI platform pages for changes'
    or message_plain ~ '^[0-9]+ platform page(s)? changed; [0-9]+ site re-check(s)? queued$'
    or message_plain like 'No Google or AI platform changes today'
    or message_plain like 'Learning from results across all clients'
    or message_plain like 'Playbook updated: % patterns across % niches'
    or message_plain like 'No finished results to learn from yet'
  );
