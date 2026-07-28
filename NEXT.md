# NEXT — where I left off

> Keep the campfire lit.

## Status
- **Live demo:** https://stems-nu.vercel.app (Vercel project `stems`, linked to github.com/ummerr/stems; CLI deploys via `vercel deploy --prod`). Frontend-only demo mode — mixer/playback real, import/split refused.
- **Deploy story decided (2026-07-28):** showcase demo on Vercel + documented local run path. Next: make the demo's exports REAL via ffmpeg.wasm.
- Phase 5 complete locally: import → Demucs split → synced mixer → export (WAV/MP3), history, settings, retry/reveal.

## The FFmpeg showcase push (approved plan: ~/.claude/plans/vectorized-launching-candle.md)
- [x] M0 — Deploy demo to Vercel (stems-nu.vercel.app)
- [ ] M1 — Export power pack: FLAC/OGG(Opus)/M4A, quality presets, two-pass loudnorm, fades
- [ ] M2 — ffmpeg.wasm in-browser exports on the live demo + redeploy
- [ ] M3 — Track analysis: BPM + LUFS badges in mixer
- [ ] M4 — Tempo/pitch exports (atempo / asetrate)

## ⚠️ Gotchas
- Local brew ffmpeg has **no libvorbis** (OGG = Opus) and **no rubberband** (pitch = asetrate+atempo).
- `.vercelignore` keeps `data/` (personal audio) and `backend/` out of deploy uploads — don't remove it.
- `vercel link` once auto-added an `experimentalServices` block (FastAPI backend) to vercel.json — reverted; watch for the CLI re-adding it.
- The Vercel deploy does NOT split songs — only the local app does.

## Done since
- *(2026-07-28)* M0: created Vercel project, deployed, aliased stems-nu.vercel.app, added .vercelignore.
