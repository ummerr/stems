# Stems

A local-first desktop web app that splits a song into musical stems (vocals, drums,
bass, other — or just vocals + instrumental) for remixing. Powered by
[Demucs](https://github.com/adefossez/demucs). Everything runs on your machine:
**no cloud, no accounts, no uploads.**

> Status: **Phase 4 (Export) complete.** Import, split, mix, and export all work.
> Project history polish and settings land in the final phase.

## What works today

- Import an audio file (MP3, WAV, M4A, FLAC, AIFF) by drag-and-drop or file picker.
- See its duration, size, sample rate, channels, and format before processing.
- Choose a separation mode (2-stem or 4-stem) and **split the song with Demucs**.
- Watch a live Processing screen: stage indicator, elapsed time, and activity log.
- **Cancel** an in-progress split — the Demucs process is terminated cleanly and
  no half-written stems are left behind.
- **Mix the stems**: a synchronized player with play/pause, a global timeline and
  seek, per-stem volume, mute, and solo, a reset button, and click-to-seek
  waveforms for every track.
- Audition the **original** track as an alternate source (it's never mixed into
  the stems).
- **Export** a single stem, all stems as a ZIP, or a rendered custom mix that
  respects your volume/mute/solo settings (clip-safe, original excluded), as
  **WAV or MP3**.
- Browse, **reopen**, and delete previously imported projects (survives restarts).
- A dependency banner tells you if FFmpeg or Demucs is missing.

Playback decodes each stem into a single Web Audio graph and starts them on one
shared clock, so stems stay sample-accurately in sync through seeks and while you
toggle mute/solo. Waveforms are precomputed on the backend and cached per project.

On Apple Silicon, separation uses the MPS (GPU) backend automatically, falling
back to CPU if an operation isn't supported.

## Requirements

- **macOS** (developed/tested on Apple Silicon; should work elsewhere with minor tweaks)
- **Python 3.10+**
- **Node 18+**
- **FFmpeg** — used to read and convert audio. Install with `brew install ffmpeg`.

## Setup

```bash
make install
```

This verifies your toolchain, creates a Python virtualenv under `backend/.venv`,
installs the backend packages (including Demucs + PyTorch — the first run downloads
a lot), and installs the frontend packages.

If FFmpeg is missing, `make install` stops and tells you the exact command to run
(`brew install ffmpeg`). It never modifies global system configuration on your behalf.

## Run

```bash
make dev
```

Starts the backend on <http://127.0.0.1:8000> and the frontend on
<http://127.0.0.1:5173>. Open the frontend URL in your browser. `Ctrl-C` stops both.

## Commands

| Command | What it does |
| --- | --- |
| `make install` | Verify deps, build backend venv, install frontend packages |
| `make dev` | Run backend + frontend together |
| `make test` | Backend + frontend unit tests (does **not** run the Demucs model) |
| `make test-integration` | Optional slow test that runs the real Demucs model |
| `make lint` | Ruff (backend) + typecheck & ESLint (frontend) |
| `make format` | Auto-format backend and frontend |
| `make clean` | Remove venv, node_modules, and caches (keeps your project data) |

## Where your data lives

Everything is under `data/` in the repo (gitignored):

```
data/projects/<project-id>/
  project.json        # source of truth for this project
  source/original.*   # your imported file
  stems/              # generated stems (later phases)
  waveform/           # cached waveform peaks (later phases)
  exports/            # exported files (later phases)
  logs/separation.log # per-job log, preserved on failure
```

`project.json` is the single source of truth — there is no database. Deleting a
project is just removing its directory.

## Architecture

- **Backend:** Python + FastAPI. Demucs and FFmpeg are invoked as subprocesses
  (argument arrays, never shell strings) behind service interfaces. Bound to
  `127.0.0.1` only.
- **Frontend:** React + TypeScript + Vite. The Web Audio API drives synchronized
  stem playback (later phase). The dev server proxies `/api` to the backend.

## Troubleshooting

- **"Some processing tools are missing" banner** — install what it names.
  FFmpeg: `brew install ffmpeg`. Demucs: re-run `make install`.
- **"Could not reach the Stems backend"** — the backend isn't running. Use `make dev`.
- **First split is slow** — Demucs downloads model weights on first use and loads
  PyTorch; later runs are faster.

## Privacy

Audio files, metadata, and filenames never leave your machine. No analytics, no
network calls except Demucs downloading its model weights on first use.
