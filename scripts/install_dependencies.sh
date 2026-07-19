#!/usr/bin/env bash
# Verify system dependencies and set up Stems for local development.
# Does NOT modify global system configuration — if a system tool (e.g. ffmpeg)
# is missing, it prints the command to install it and stops.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_DIR="$ROOT/backend"
FRONTEND_DIR="$ROOT/frontend"
VENV="$BACKEND_DIR/.venv"

green() { printf "  \033[32m✓\033[0m %s\n" "$1"; }
red()   { printf "  \033[31m✗\033[0m %s\n" "$1"; }
info()  { printf "  \033[36m→\033[0m %s\n" "$1"; }
bold()  { printf "\033[1m%s\033[0m\n" "$1"; }

FAIL=0

bold "Checking system dependencies"

# --- Python ---
if command -v python3 >/dev/null 2>&1; then
  PYV="$(python3 -c 'import sys; print(".".join(map(str, sys.version_info[:3])))')"
  PYOK="$(python3 -c 'import sys; print(1 if sys.version_info[:2] >= (3,10) else 0)')"
  if [ "$PYOK" = "1" ]; then green "python3 $PYV"; else red "python3 $PYV (need >= 3.10)"; FAIL=1; fi
else
  red "python3 not found — install Python 3.10+"; FAIL=1
fi

# --- Node ---
if command -v node >/dev/null 2>&1; then
  green "node $(node --version)"
else
  red "node not found — install Node 18+ (https://nodejs.org)"; FAIL=1
fi

if command -v npm >/dev/null 2>&1; then
  green "npm $(npm --version)"
else
  red "npm not found — comes with Node"; FAIL=1
fi

# --- FFmpeg (system tool; we do NOT auto-install it) ---
if command -v ffmpeg >/dev/null 2>&1; then
  green "ffmpeg $(ffmpeg -version 2>/dev/null | head -1 | awk '{print $3}')"
else
  red "ffmpeg not found"
  info "Install it, then re-run 'make install':"
  if command -v brew >/dev/null 2>&1; then
    info "    brew install ffmpeg"
  else
    info "    see https://ffmpeg.org/download.html"
  fi
  FAIL=1
fi

# --- Writable data dir ---
if [ -w "$ROOT/data" ]; then green "data/ is writable"; else red "data/ is not writable"; FAIL=1; fi

if [ "$FAIL" = "1" ]; then
  echo
  red "Missing prerequisites above. Install them and re-run 'make install'."
  exit 1
fi

echo
bold "Setting up backend (Python venv)"
if [ ! -d "$VENV" ]; then
  python3 -m venv "$VENV"
  green "created $VENV"
fi
"$VENV/bin/pip" install --upgrade pip >/dev/null
info "installing backend packages (this pulls torch + demucs; first run is large)…"
"$VENV/bin/pip" install -e "$BACKEND_DIR[dev]"
green "backend ready"

echo
bold "Setting up frontend (npm)"
( cd "$FRONTEND_DIR" && npm install )
green "frontend ready"

echo
bold "Done. Start the app with:  make dev"
