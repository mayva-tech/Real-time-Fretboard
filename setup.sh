#!/usr/bin/env bash
# Fretboard Live setup for Linux and macOS.
#   ./setup.sh               web app + optional AI backend
#   ./setup.sh --cpu         install the smaller CPU-only PyTorch build (Linux)
#   ./setup.sh --no-backend  web app only (browser-only mode)
#   ./setup.sh --model       also download the htdemucs_6s separation model (~ tens of MB)
# Installs only into this folder (node_modules, backend/.venv). Changes no system settings.
set -euo pipefail
cd "$(dirname "$0")"
CPU=0; BACKEND=1; MODEL=0
for a in "$@"; do
  case "$a" in
    --cpu) CPU=1 ;; --no-backend) BACKEND=0 ;; --model) MODEL=1 ;;
    *) echo "Unknown option $a"; exit 2 ;;
  esac
done
fail() { echo "ERROR: $*" >&2; exit 1; }
warn() { echo "WARNING: $*" >&2; }

command -v node >/dev/null || fail "Node.js 20+ is required: https://nodejs.org/"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 20 ] || fail "Node.js 20+ is required (found $(node --version))."
echo "Installing web app dependencies…"
npm ci

[ "$BACKEND" = 1 ] || { echo "Done (browser-only mode). Start with: npm run dev"; exit 0; }

PY=""
for c in python3.13 python3.12 python3.11 python3.10 python3; do
  if command -v "$c" >/dev/null && "$c" -c 'import sys; sys.exit(0 if (3,10) <= sys.version_info[:2] <= (3,13) else 1)' 2>/dev/null; then PY="$c"; break; fi
done
[ -n "$PY" ] || fail "Python 3.10–3.13 is required for the AI backend (or run ./setup.sh --no-backend)."
command -v ffmpeg >/dev/null || warn "FFmpeg not found: WAV/FLAC/OGG/AIFF/MP3 still work, M4A/AAC need FFmpeg (apt install ffmpeg / brew install ffmpeg)."

echo "Creating backend/.venv with $PY…"
"$PY" -m venv backend/.venv
VPY=backend/.venv/bin/python
"$VPY" -m pip install --upgrade pip >/dev/null
if [ "$CPU" = 1 ]; then
  "$VPY" -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
fi
"$VPY" -m pip install -r backend/requirements.txt
(cd backend && .venv/bin/python -m app.cli devices)
if [ "$MODEL" = 1 ]; then
  (cd backend && .venv/bin/python -m app.cli models download htdemucs_6s)
else
  echo "Model not downloaded. Download it from the AI Song Studio page, or: (cd backend && .venv/bin/python -m app.cli models download htdemucs_6s)"
fi
echo "Done. Start everything with ./start.sh"
