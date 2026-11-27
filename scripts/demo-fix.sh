#!/usr/bin/env bash
# Runs the full fix pipeline on the LOCAL demo site against mock GitHub and Vercel: fix drafted, pull
# request opened, Judge checks, then it waits for YOU to approve or reject in the dashboard. Approved
# fixes are published, the Search Console and IndexNow mocks are told, Sentinel watches, and one fix is
# rolled back on purpose. Needs: bash scripts/demo-up.sh
set -euo pipefail
cd "$(dirname "$0")/.."
exec pnpm -s tsx scripts/demo/fix.ts
