#!/usr/bin/env bash
# Starts the optional AI backend (if installed) on 127.0.0.1:8765 and the web app on http://localhost:5173.
# Ctrl+C stops both.
set -euo pipefail
cd "$(dirname "$0")"
[ -d node_modules ] || { echo "Run ./setup.sh first."; exit 1; }
PIDS=()
cleanup() { for p in "${PIDS[@]:-}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM
if [ -x backend/.venv/bin/python ]; then
  (cd backend && exec .venv/bin/python -m app) &
  PIDS+=($!)
else
  echo "AI backend not installed: starting in browser-only mode (./setup.sh installs it)."
fi
npm run dev -- --host 127.0.0.1 &
PIDS+=($!)
wait -n "${PIDS[@]}"
