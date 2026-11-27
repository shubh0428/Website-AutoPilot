#!/usr/bin/env bash
# Serves the built web app against the LOCAL Supabase stack (for the self check and manual QA).
set -euo pipefail
eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
export NEXT_PUBLIC_SUPABASE_URL="$API_URL" SUPABASE_URL="$API_URL" NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export APP_URL="http://localhost:${PORT:-3100}" LLM_MOCK=1 MESSAGING_MOCK=1
if [ "${1:-}" = "worker" ]; then exec pnpm --filter @autopilot/worker start; fi
if [ "${1:-}" = "dev" ]; then exec pnpm --filter @autopilot/web exec next dev -p "${PORT:-3100}"; fi
if [ "${1:-}" = "build" ]; then pnpm --filter @autopilot/web build; fi
exec pnpm --filter @autopilot/web exec next start -p "${PORT:-3100}"
