#!/usr/bin/env bash
# Starts the whole LOCAL demo with one command: Docker (colima), local Supabase, the dashboard on
# http://localhost:3100 and the worker. Nothing is deployed, the remote Supabase project is never used,
# and no live website is changed: GitHub, Vercel, Search Console, IndexNow, email and AI are local mocks.
# Stop it with: bash scripts/demo-down.sh. Start over with fresh demo data: bash scripts/demo-up.sh --reset
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)
mkdir -p .demo/logs
say() { printf '\n==> %s\n' "$1"; }
listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1 || true; }

RESET=0
[ "${1:-}" = "--reset" ] && RESET=1

say "1/7 Checking Docker and the browser the agents use"
if ! docker info >/dev/null 2>&1; then
  if command -v colima >/dev/null 2>&1; then colima start; else
    echo "Docker is not running. Start Docker Desktop or colima, then run this again."; exit 1
  fi
fi
# Lens renders pages in headless Chromium; this is a no op when it is already installed.
npx playwright install chromium >/dev/null

say "2/7 Starting local Supabase"
supabase status >/dev/null 2>&1 || supabase start
eval "$(supabase status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL)=')"
case "$API_URL" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "Refusing to continue: Supabase is not the local stack."; exit 1 ;;
esac

say "3/7 Applying migrations and reference data to the LOCAL database"
supabase migration up --local
psql "$DB_URL" -q -v ON_ERROR_STOP=1 -f supabase/seed.sql
if [ "$RESET" = 1 ]; then
  echo "Resetting: removing the LOCAL demo workspace \"studio-nord\" so it is rebuilt from scratch"
  psql "$DB_URL" -q -v ON_ERROR_STOP=1 -c "delete from public.orgs where slug = 'studio-nord'"
fi

# Everything below talks to the local stack only, with every outside service mocked.
export NEXT_PUBLIC_SUPABASE_URL="$API_URL" SUPABASE_URL="$API_URL"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY"
export SUPABASE_DB_URL="$DB_URL" APP_URL="http://localhost:3100" NEXT_DIST_DIR=".next-demo"
export LLM_MOCK=1 MESSAGING_MOCK=1 BILLING_MOCK=1 ORACLE_MOCK=1 SEARCH_MOCK=1 GITHUB_MOCK=1 VERCEL_MOCK=1
export MOCK_VERCEL_PORT=4700 MOCK_STATE_DIR=.demo/mock-platform WATCH_FIRST_DELAY_S=20 PORT=8190
# Local only: 50 free scans a day from this machine (production keeps the default of 5).
export FREE_SCAN_PER_IP_PER_DAY=50
unset ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY PERPLEXITY_API_KEY RESEND_API_KEY WHATSAPP_TOKEN \
  STRIPE_SECRET_KEY GITHUB_APP_PRIVATE_KEY VERCEL_TOKEN CLOUDFLARE_API_TOKEN GOOGLE_SERVICE_ACCOUNT_JSON 2>/dev/null || true

say "4/7 Preparing the demo account"
DEMO_MOCK_SITE_ID=$(pnpm -s tsx scripts/demo/account.ts | sed -n 's/^DEMO_SITE_ID=//p')
export DEMO_MOCK_SITE_ID
[ -n "$DEMO_MOCK_SITE_ID" ] || { echo "Could not prepare the demo account."; exit 1; }

say "5/7 Building the dashboard (only when the code changed; the first build takes a few minutes)"
STAMP=.demo/web-built
if [ ! -f "apps/web/.next-demo/BUILD_ID" ] || [ ! -f "$STAMP" ] || \
   [ -n "$(find apps/web packages -newer "$STAMP" -type f -not -path '*/node_modules/*' -not -path '*/.next*' -print -quit)" ]; then
  pnpm --filter @autopilot/web build > .demo/logs/web-build.log 2>&1 || { echo "Build failed, see .demo/logs/web-build.log"; exit 1; }
  touch "$STAMP"
fi

say "6/7 Starting the dashboard and the worker"
for port in 3100 8190 4700; do
  pid=$(listening "$port")
  if [ -n "$pid" ]; then
    echo "Port $port is already in use (process $pid). Run: bash scripts/demo-down.sh, then try again."; exit 1
  fi
done
# nohup: the demo keeps running if this terminal window is closed; stop it with demo-down.sh.
(cd apps/web && exec nohup ./node_modules/.bin/next start -p 3100) > .demo/logs/web.log 2>&1 &
echo $! > .demo/web.pid
(cd apps/worker && exec nohup ./node_modules/.bin/tsx src/index.ts) > .demo/logs/worker.log 2>&1 &
echo $! > .demo/worker.pid
for i in $(seq 1 60); do
  if curl -sf -o /dev/null http://localhost:3100/ && curl -sf -o /dev/null http://localhost:8190/health; then break; fi
  sleep 1
  [ "$i" = 60 ] && { echo "The dashboard or worker did not start. See .demo/logs/web.log and .demo/logs/worker.log"; exit 1; }
done
echo "Dashboard: http://localhost:3100   Worker: running   Demo site (mock Vercel): http://127.0.0.1:4700"

say "7/7 Demo data (first time only, about 3 minutes)"
pnpm -s tsx scripts/demo/seed.ts

say "Ready. Logs are in $ROOT/.demo/logs"
pnpm -s tsx scripts/demo/login.ts
