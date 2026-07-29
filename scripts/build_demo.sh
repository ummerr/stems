#!/usr/bin/env bash
# Package one completed project into static demo assets for the hosted build.
#
# The deployed site has no backend, so everything the mixer needs is baked into
# frontend/public/demo/: MP3s for the original and each stem (WAV would be ~60MB
# and is pointless over the network), the cached waveform peaks, and a manifest
# the demo API shim serves in place of /api/projects/<id>.
#
# Usage: scripts/build_demo.sh <project-id> [bitrate]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ID="${1:-}"
BITRATE="${2:-128k}"
SRC="$ROOT/data/projects/$PROJECT_ID"
OUT="$ROOT/frontend/public/demo"

if [ -z "$PROJECT_ID" ]; then
  echo "usage: scripts/build_demo.sh <project-id> [bitrate]" >&2
  echo "" >&2
  echo "Completed projects:" >&2
  for p in "$ROOT"/data/projects/*/project.json; do
    [ -e "$p" ] || continue
    python3 -c "
import json,sys
d=json.load(open(sys.argv[1]))
if d.get('status')=='complete':
    print(f\"  {d['id']}  {d['title'][:60]}\")
" "$p" >&2
  done
  exit 1
fi

if [ ! -f "$SRC/project.json" ]; then
  echo "No such project: $PROJECT_ID" >&2
  exit 1
fi
if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg is required to transcode demo assets." >&2
  exit 1
fi

echo "Packaging $PROJECT_ID → frontend/public/demo/ (mp3 $BITRATE)"
rm -rf "$OUT"
mkdir -p "$OUT/stems" "$OUT/waveform"

# Original — already mp3 in most cases, but re-encode so the demo bitrate is
# predictable regardless of what was imported.
SOURCE_PATH="$SRC/$(python3 -c "import json;print(json.load(open('$SRC/project.json'))['sourcePath'])")"
ffmpeg -nostdin -loglevel error -y -i "$SOURCE_PATH" -b:a "$BITRATE" "$OUT/original.mp3"
echo "  original.mp3"

for wav in "$SRC"/stems/*.wav; do
  [ -e "$wav" ] || continue
  name="$(basename "$wav" .wav)"
  ffmpeg -nostdin -loglevel error -y -i "$wav" -b:a "$BITRATE" "$OUT/stems/$name.mp3"
  echo "  stems/$name.mp3"
done

# Waveform peaks are already small JSON — copy as-is.
cp "$SRC"/waveform/*.json "$OUT/waveform/" 2>/dev/null || true

# Analysis (BPM/loudness) — generate if missing, then copy. Runs through the
# backend service so demo numbers match what the local app would show.
mkdir -p "$OUT/analysis"
(cd "$ROOT" && backend/.venv/bin/python - "$PROJECT_ID" <<'PY'
import sys
from app.services.analysis import get_analysis
from app.services.project_store import get_project_store

store = get_project_store()
project = store.get(sys.argv[1])
for track in ["original", *[s.type for s in project.stems]]:
    try:
        get_analysis(store, project, track)
    except Exception as e:  # decoration only — skip tracks that can't analyse
        print(f"  analysis skipped for {track}: {e}", file=sys.stderr)
PY
) || echo "  (analysis generation skipped)"
cp "$SRC"/analysis/*.json "$OUT/analysis/" 2>/dev/null || true

# Manifest: the project record the shim serves, with stem paths rewritten to the
# demo's mp3 layout so nothing points at the backend's wav paths.
python3 - "$SRC/project.json" "$OUT/manifest.json" <<'PY'
import json, sys
src, dst = sys.argv[1], sys.argv[2]
p = json.load(open(src))
p["sourcePath"] = "original.mp3"
for stem in p.get("stems", []):
    stem["path"] = f"stems/{stem['type']}.mp3"
json.dump(p, open(dst, "w"), indent=2)
print(f"  manifest.json  ({p['title']})")
PY

echo
du -sh "$OUT"
echo "Done. Build with: VITE_DEMO=1 npm --prefix frontend run build"
