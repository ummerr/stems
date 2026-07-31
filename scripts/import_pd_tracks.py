"""Import famous public-domain recordings as real Demucs-separated demo tracks.

The showcase needed music people actually recognise, but the demo is deployed
publicly and its stems are downloadable — so every track here is one whose
sound recording AND underlying composition are in the US public domain.

Why these are public domain (checked 2026-07-30):
  * Sound recordings — the Music Modernization Act gives recordings first
    published 1923-1946 a 100-year term, so everything published through 1925
    is public domain as of 2026-01-01. Pre-1923 recordings entered the public
    domain on 2022-01-01. All three sides below were published 1907-1925.
  * Compositions — published before 1930, so their 95-year copyright has run.
    "Vesti la giubba" (Leoncavallo, 1892), "Livery Stable Blues" (1917),
    "St. Louis Blues" (W.C. Handy, 1914).

Each is an excerpt, not the whole side: 85 seconds keeps the deployed demo
payload small, and the mixer only ever showcased ~80 s tracks anyway.

These are acoustic recordings — cut by a horn onto wax, no microphone. That is
the point as much as the music is: there is almost nothing below ~100 Hz for
Demucs to put in the bass stem, and no drum kit in the modern sense, so the
separation tells the truth about the source rather than flattering it.

Run with the backend venv python (needs demucs + soundfile + numpy; ffmpeg on
PATH), from the repo root:

    backend/.venv/bin/python scripts/import_pd_tracks.py [--work DIR]

Downloads and separations are cached in the work dir, so re-runs are cheap.
Afterwards package each one:

    scripts/build_demo.sh <project-id> <slug>
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
EXCERPT_SECONDS = 85
STEM_TYPES = ("vocals", "drums", "bass", "other")


@dataclass(frozen=True)
class Source:
    slug: str
    title: str
    # archive.org identifier + the file within it, so provenance is checkable.
    item: str
    filename: str
    start: int  # excerpt start, seconds into the transfer
    gain_db: float  # measured to land the excerpt near -18 LUFS
    declick: bool = False  # 78 surface clicks eating the headroom
    extra_filters: tuple[str, ...] = field(default_factory=tuple)


SOURCES = (
    Source(
        slug="st-louis-blues",
        title="St. Louis Blues",
        item="the-st-louis-blues",
        filename="The St Louis Blues.wav",
        start=6,
        gain_db=2.5,
    ),
    Source(
        slug="livery-stable-blues",
        title="Livery Stable Blues",
        item="original-dixieland-jass-band-livery-stable-blues-victor-18255-b",
        filename="Original Dixieland Jass Band - Livery Stable Blues - Victor 18255-B.wav",
        start=5,
        gain_db=0.0,
    ),
    Source(
        slug="vesti-la-giubba",
        title="Vesti la giubba",
        item="78_pagliacci-vesti-la-giubba-on-with-the-play_enrico-caruso-ruggiero-leoncavallo_gbia7040707a",
        filename="Pagliacci-Vesti la giubba (On With the Pla.flac",
        start=100,
        gain_db=7.0,
        declick=True,
        # +7 dB puts the rare 78 transients over full scale; the limiter keeps
        # the excerpt's level useful without clipping them flat.
        extra_filters=("alimiter=limit=0.891:level=disabled",),
    ),
)


def run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True)


def download(src: Source, work: Path) -> Path:
    ext = Path(src.filename).suffix
    dst = work / f"raw_{src.slug}{ext}"
    if dst.exists():
        print(f"  cached  {dst.name}")
        return dst
    url = f"https://archive.org/download/{src.item}/{urllib.parse.quote(src.filename)}"
    print(f"  fetch   {url}")
    with urllib.request.urlopen(url, timeout=300) as r, open(dst, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    return dst


def make_excerpt(src: Source, raw: Path, work: Path) -> Path:
    """Trim, downmix to 44.1k stereo, and set a sane level."""
    out = work / f"mix_{src.slug}.wav"
    if out.exists():
        print(f"  cached  {out.name}")
        return out
    filters = []
    if src.declick:
        filters.append("adeclick")
    filters.append(f"volume={src.gain_db}dB")
    filters.extend(src.extra_filters)
    run([
        "ffmpeg", "-nostdin", "-v", "error", "-y",
        "-ss", str(src.start), "-t", str(EXCERPT_SECONDS), "-i", str(raw),
        "-af", ",".join(filters), "-ac", "2", "-ar", str(SR), "-c:a", "pcm_s16le",
        str(out),
    ])
    x, _ = sf.read(out)
    peak = 20 * np.log10(np.max(np.abs(x)))
    print(f"  excerpt {out.name}  {EXCERPT_SECONDS}s  peak {peak:.1f} dBFS")
    if peak > -0.5:
        print("    warning: excerpt is at or near full scale — check for clipping")
    return out


def separate(src: Source, mix: Path, work: Path) -> Path:
    """4-stem Demucs, the same htdemucs model the backend uses."""
    out = work / "sep" / "htdemucs" / mix.stem
    if all((out / f"{s}.wav").exists() for s in STEM_TYPES):
        print(f"  cached  stems for {src.slug}")
        return out
    print(f"  demucs  {src.slug} (this takes ~25 s per track on CPU)")
    run([
        sys.executable, "-m", "demucs", "-n", "htdemucs", "-d", "cpu",
        "-o", str(work / "sep"), str(mix),
    ])
    return out


def install(src: Source, mix: Path, stems_dir: Path, repo: Path) -> str:
    """Write a backend-shaped project so build_demo.sh can package it."""
    # uuid5 keeps ids stable across re-runs, so index.json doesn't churn.
    pid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"stems-demo/{src.slug}"))
    pdir = repo / "data" / "projects" / pid
    (pdir / "stems").mkdir(parents=True, exist_ok=True)
    (pdir / "source").mkdir(exist_ok=True)

    x, _ = sf.read(mix)
    duration = len(x) / SR
    for stem in STEM_TYPES:
        y, sr = sf.read(stems_dir / f"{stem}.wav")
        if sr != SR:
            raise SystemExit(f"unexpected stem rate {sr} for {src.slug}/{stem}")
        sf.write(pdir / "stems" / f"{stem}.wav", y.astype(np.float32), SR, subtype="PCM_16")
    run([
        "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(mix),
        "-b:a", "192k", str(pdir / "source" / "original.mp3"),
    ])

    size = sum(f.stat().st_size for f in pdir.rglob("*") if f.is_file())
    project = {
        "id": pid,
        "title": src.title,
        "sourceFilename": f"{src.title}.mp3",
        "sourcePath": "source/original.mp3",
        "createdAt": "2026-07-30T09:00:00Z",
        "updatedAt": "2026-07-30T09:00:00Z",
        "status": "complete",
        "separationMode": "four_stem",
        "durationSeconds": round(duration, 6),
        "sampleRate": SR,
        "channels": 2,
        "sizeBytes": size,
        "format": "mp3",
        "stems": [
            {"type": t, "path": f"stems/{t}.wav", "durationSeconds": round(duration, 6)}
            for t in STEM_TYPES
        ],
        "error": None,
    }
    (pdir / "project.json").write_text(json.dumps(project, indent=2))

    total = np.sqrt(np.mean(x**2))
    for stem in STEM_TYPES:
        y, _ = sf.read(pdir / "stems" / f"{stem}.wav")
        share = np.sqrt(np.mean(y**2)) / total
        print(f"    {stem:7s} {100 * share:5.1f}% of mix rms")
    print(f"    {duration:.1f}s → {pid}")
    return pid


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--work", type=Path, default=None, help="cache dir for downloads/separations")
    ap.add_argument("--repo", type=Path, default=Path.cwd())
    args = ap.parse_args()

    work = args.work or Path(tempfile.gettempdir()) / "stems-pd-import"
    work.mkdir(parents=True, exist_ok=True)
    print(f"work dir: {work}")

    ids = {}
    for src in SOURCES:
        print(f"\n{src.title} ({src.item})")
        raw = download(src, work)
        mix = make_excerpt(src, raw, work)
        stems_dir = separate(src, mix, work)
        ids[src.slug] = install(src, mix, stems_dir, args.repo)

    print("\nPackage each into the demo:")
    for slug, pid in ids.items():
        print(f"  scripts/build_demo.sh {pid} {slug}")
    print()
    print(json.dumps(ids, indent=2))


if __name__ == "__main__":
    main()
