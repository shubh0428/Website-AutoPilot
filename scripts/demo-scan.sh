#!/usr/bin/env bash
# Real, read only scan of a public website from this machine, shown live on the Agent Floor of the LOCAL
# demo. Polite: robots.txt respected, one request per second, private paths never opened, autopilot off
# for the scanned site (no changes are ever proposed or made). Needs: bash scripts/demo-up.sh
# Usage: bash scripts/demo-scan.sh [url]        (default https://richkey.ae)
#        SCAN_MAX_PAGES=10 bash scripts/demo-scan.sh https://example.com
set -euo pipefail
cd "$(dirname "$0")/.."
exec pnpm -s tsx scripts/demo/scan.ts "${1:-https://richkey.ae}"
