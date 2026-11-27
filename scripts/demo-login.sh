#!/usr/bin/env bash
# Prints the LOCAL demo login email and a fresh one time sign in link (terminal only).
set -euo pipefail
cd "$(dirname "$0")/.."
exec pnpm -s tsx scripts/demo/login.ts
