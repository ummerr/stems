# NEXT — where I left off

> Keep the campfire lit.

## Status
- **Live demo: https://stems-nu.vercel.app** — audio exports (WAV/MP3/FLAC/OGG/M4A, fades, loudnorm, tempo/pitch) AND now **music-video exports**, all rendered by FFmpeg WebAssembly in the visitor's browser.
- **Video push complete (2026-07-29), V0–V3 shipped:**
  - V0 plumbing: multi-input `runFFmpegJob`, pure graph builders in `lib/videoFilters.ts` (unit-tested string assembly, same pattern as `ffmpeg_filters.py`), bundled Barlow SemiBold (OFL) written into MEMFS for drawtext, `render`/`video` progress phases with ETA, cancel via `terminate()` + engine reset.
  - V1–V3 styles (🎬 Video panel in the mixer, demo-only): waveform / spectrogram / note-spectrum (CQT) / vectorscope full-mix visualizers; **stem grid** (per-stem waveforms at mixer gains, 2×2 xstack or stacked rows, muted cells dimmed); **cover art** (uploaded image with zoompan Ken-Burns drift, or animated `gradients` background) — all MP4 H.264 `veryfast` crf28 yuv420p + AAC, faststart.
  - Measured on the 90 s track: ~17–25 s at 360p (spectrogram ~2 min — the scroll filter, not x264); 720p ≈ 3–4×. The already-shipped wasm core had every needed encoder/filter compiled in — zero new binary deps.
- **V4 shipped (2026-07-30): generative sketch videos.** Four canvas styles — Bloom (radial spectrum flower + onset rings), Ink flow (particles in a flow field), Terrain (scrolling wireframe spectrum landscape), Harmonograph (pendulum pen driven by low/mid/high) — drawn frame by frame in JS from real analysis, not from a stock FFmpeg visualizer.
  - `lib/audioFeatures.ts`: radix-2 FFT → 32 log-spaced bands, RMS, spectral-flux onsets with an adaptive threshold + refractory, decaying `pulse`. Levels normalize to the track's own 95th percentile, so a quiet mix still fills the frame.
  - `lib/sketchVideo.ts`: sketch draws to an offscreen canvas → **WebCodecs** encodes H.264 Annex-B → FFmpeg muxes with `-c:v copy`, so libx264 never runs. Measured **~7.5 s for the 90 s track at *both* 360p and 720p** — the fastest styles by far. Falls back to a JPEG sequence + libx264 where WebCodecs is missing (33 s / 88 s; verified, MEMFS holds 2160 frames fine).
  - Verified end-to-end in Chrome: all four styles ffprobe as H.264 Baseline + AAC-LC at the right duration/frame count, cancel-mid-draw → retry works, tempo 1.25× yields 72.1 s with video and audio in lockstep, and the six filter-graph styles are unregressed.
- **Demo is now a four-track gallery** (parallel session, same day): `public/demo/index.json` + per-project dirs (too-late = real Demucs split, plus three multitrack originals), `DemoShowcase` on the home screen, `build_demo.sh` packages a catalog.
- 121 backend tests, 130 frontend tests, all green. Deploys: `vercel deploy --prod --yes`.

## The next ONE thing
→ **Ship it outward.** Share the URL, portfolio/README with a screenshot — the stem-grid video makes the best thumbnail. Deferred video ideas (V4): WebM/VP8 alt container, animated-WebP preview thumbnails, karaoke captions via libass (needs timed lyrics), backend parity with videotoolbox HW encode.

## ⚠️ Gotchas
- Local brew ffmpeg has **no libvorbis** (OGG = Opus) and **no rubberband** (pitch = asetrate+atempo; code auto-upgrades if a build has it).
- loudnorm prints its measure JSON at *info* stderr level (`-v error` silences it) and silently outputs 192 kHz without `-ar` — both are handled + regression-tested; don't "simplify" them away.
- `.vercelignore` keeps `data/` (personal audio) and `backend/` out of deploy uploads — don't remove it.
- `vercel link` once auto-added an `experimentalServices` block (FastAPI backend) to vercel.json — reverted; watch for the CLI re-adding it.
- `@ffmpeg/core` only exposes `.` and `./wasm` in its exports map — import via `@ffmpeg/core?url` / `@ffmpeg/core/wasm?url`.
- `ffmpeg.writeFile` **transfers** the buffer to the worker (detaches it) — anything cached and re-written (the font!) must be `.slice()`d per engine instance, or the render after a cancel dies with DataCloneError. Regression-relevant; don't "optimize away" the copy in `ensureFont`.
- Canvas trails have an **8-bit rounding floor**: a low-alpha veil stops converging once (colour − bg) × alpha rounds under half a level, and the sketch freezes into a permanent grey haze shaped like its own bounding box. `fade()` in sketches.ts pays most of the fade in one stronger pass every 12th frame to clear it — don't "simplify" it back to a flat per-frame veil.
- Sketch styles mux with `-c:v copy`, which only stays valid while the WebCodecs config is a **Baseline** profile (no B-frames, so decode order == presentation order in a raw Annex-B stream). The codec candidate list is ordered deliberately.
- Export blob URLs are pooled **per slot** (`toResponse(..., 'audio' | 'video')`): a new export only revokes previous ones of its own kind, and video URLs get no expiry timer — the inline preview player holds them until it's discarded or the next render supersedes it. Merging the pools back would revoke the URL a `<video>` is mid-playback on.
- drawtext titles: quoting handles all delimiters except `'` (escaped shell-style) and `%`-expansion is off via `expansion=none` — see `escapeDrawtext` tests before touching.
- Playwright smoke scripts live in the session scratchpad (not committed); flows covered: audio exports (stem/mix/formats) + video (render→download, cancel→retry, all six styles, ffprobe checks on output).

## Done since
- *(2026-07-30)* Demo starter-content push: 3 original synth multitracks composed + packaged, multi-project demo shim (`demo.ts` routes by id, exports thread `project` through ffmpegExport/videoExport), showcase home page with waveform-sparkline cards, DependencyBanner suppressed in demo. 78 frontend tests green; Playwright-verified incl. a real wasm MP3 mix export.
- *(2026-07-28)* M0–M4 all shipped + deployed; .vercelignore; analysis JSONs bundled into demo; build_demo.sh generates analysis.
- *(2026-07-29)* V0–V3 video export suite + four-track demo gallery, both live.

## Auto session log
- **2026-07-28** — session ended: 0 file(s) dirty, 6 commit(s) unpushed. Last touched: `(committed, unpushed)`. <!-- campfire:2026-07-28 -->
- **2026-07-29** — session ended: 42 file(s) dirty, 0 commit(s) unpushed. Last touched: `NEXT.md`. <!-- campfire:2026-07-29 -->
- **2026-07-30** — session ended: 1 file(s) dirty, 3 commit(s) unpushed. Last touched: `NEXT.md`. <!-- campfire:2026-07-30 -->
