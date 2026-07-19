#!/usr/bin/env bash
# Start backend (uvicorn :8000) and frontend (vite :5173) together.
# Ctrl-C stops both.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT/backend"
FRONTEND_DIR="$ROOT/frontend"
VENV="$BACKEND_DIR/.venv"

if [ ! -x "$VENV/bin/python" ]; then
  echo "Backend venv missing. Run 'make install' first." >&2
  exit 1
fi
if [ ! -d "$FRONTEND_DIR/node_modules" ]; then
  echo "Frontend packages missing. Run 'make install' first." >&2
  exit 1
fi

pids=()
cleanup() {
  echo
  echo "Shutting down…"
  for pid in "${pids[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

echo "Starting backend on http://127.0.0.1:8000 …"
( cd "$BACKEND_DIR" && "$VENV/bin/python" -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000 ) &
pids+=("$!")

echo "Starting frontend on http://127.0.0.1:5173 …"
( cd "$FRONTEND_DIR" && npm run dev ) &
pids+=("$!")

echo
echo "Stems is starting. Open http://127.0.0.1:5173 in your browser."
echo "Press Ctrl-C to stop both."
wait
