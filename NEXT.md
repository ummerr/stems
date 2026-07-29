# NEXT — where I left off

> Keep the campfire lit.

## Status
- **Live demo: https://stems-nu.vercel.app** — and it's no longer a shell. Exports run for real in the visitor's browser via FFmpeg WebAssembly (mix render at exact mixer gains + encode to WAV/MP3/FLAC/OGG/M4A, fades, loudnorm, tempo/pitch). Verified end-to-end with Playwright against production.
- **FFmpeg showcase push complete (2026-07-28), all 4 milestones shipped:**
  - M1 export power pack: FLAC/OGG(Opus)/M4A + quality presets, two-pass linear loudnorm (EBU R128), fades — backend filter chains in `services/ffmpeg_filters.py`.
  - M2 ffmpeg.wasm demo exports (single-threaded core, lazy 31 MB, code-split; demo shim answers export POSTs with blob-URL ExportResponses so zero feature code changed).
  - M3 analysis: ebur128 loudness + honest numpy BPM (null under confidence threshold), cached like waveforms, badges in mixer. Demo track: original & drums independently agree on 120.2 BPM.
  - M4 tempo/pitch: atempo chains + asetrate trick, rubberband auto-upgrade if compiled in, "export at current speed" toggle.
- 121 backend tests, 44 frontend tests, all green. Deploys: `vercel deploy --prod --yes`.

## The next ONE thing
→ **Ship it outward.** The demo is showcase-ready: share the URL, put it on the portfolio/README with a screenshot. Optional polish if energy returns: key detection (chroma, the `key: null` slot is reserved), demo-side two-pass loudnorm, or a spectrogram view via ffmpeg `showspectrum`.

## ⚠️ Gotchas
- Local brew ffmpeg has **no libvorbis** (OGG = Opus) and **no rubberband** (pitch = asetrate+atempo; code auto-upgrades if a build has it).
- loudnorm prints its measure JSON at *info* stderr level (`-v error` silences it) and silently outputs 192 kHz without `-ar` — both are handled + regression-tested; don't "simplify" them away.
- `.vercelignore` keeps `data/` (personal audio) and `backend/` out of deploy uploads — don't remove it.
- `vercel link` once auto-added an `experimentalServices` block (FastAPI backend) to vercel.json — reverted; watch for the CLI re-adding it.
- `@ffmpeg/core` only exposes `.` and `./wasm` in its exports map — import via `@ffmpeg/core?url` / `@ffmpeg/core/wasm?url`.
- Playwright smoke scripts live in the session scratchpad (not committed); the demo flow they cover: open project → stem MP3 save → mix WAV with mute → M4A → tempo/pitch options.

## Done since
- *(2026-07-28)* M0–M4 all shipped + deployed; .vercelignore; analysis JSONs bundled into demo; build_demo.sh generates analysis.
