#!/usr/bin/env bash
# Stops the LOCAL demo started by scripts/demo-up.sh: the dashboard, the worker (with its mock GitHub and
# Vercel servers) and local Supabase. Data is kept: the database keeps its rows and the mock repo state
# is saved in .demo/mock-platform, so the next demo-up continues where you left off.
# Docker (colima) keeps running; stop it yourself with `colima stop` if you like.
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd)

stop_tree() {
  local pid=$1 child
  for child in $(pgrep -P "$pid" 2>/dev/null); do stop_tree "$child"; done
  kill "$pid" 2>/dev/null || true
}

for name in web worker; do
  f=".demo/$name.pid"
  if [ -f "$f" ]; then
    pid=$(cat "$f")
    if kill -0 "$pid" 2>/dev/null; then
      echo "Stopping the $name (process $pid)"
      stop_tree "$pid"
    fi
    rm -f "$f"
  fi
done

# The dashboard and worker can outlive their launcher process, so also stop whatever listens on the demo
# ports, but only when it was started from this project folder (never someone else's app).
sleep 1
for port in 3100 8190 4700; do
  pid=$(lsof -nP -iTCP:"$port" -sTCP:LISTEN -t 2>/dev/null | head -1)
  [ -z "$pid" ] && continue
  cwd=$(lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p')
  case "$cwd" in
    "$ROOT"*) echo "Stopping the demo process on port $port (process $pid)"; stop_tree "$pid" ;;
    *) echo "Port $port is used by another app (process $pid), left alone." ;;
  esac
done
sleep 2

echo "Stopping local Supabase (data is kept)"
supabase stop >/dev/null 2>&1 || true
echo "Demo stopped."
