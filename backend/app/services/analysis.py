"""Per-track audio analysis: EBU R128 loudness (ffmpeg) and estimated BPM.

Mirrors the waveform service exactly: computed once per track, cached as
versioned JSON under the project's ``analysis/`` dir, cleared by clear-cache.

Loudness comes from ffmpeg's ebur128 filter — integrated LUFS, loudness range
and true peak, the same numbers a mastering engineer would quote. BPM is a
plain numpy onset-autocorrelation estimate over the decoded envelope: good for
steady 4/4 material, and honest enough to return null (below the confidence
threshold) rather than a wrong-looking number for rubato or complex meters.
Musical key detection is deliberately deferred — the ``key`` slot is reserved
so adding it later is only a version bump.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import numpy as np

from app.core.logging_config import get_logger
from app.schemas.project import Project
from app.services.project_store import ProjectStore
from app.services.waveform import _decode_mono, _resolve_track_path

logger = get_logger(__name__)

ANALYSIS_VERSION = 1
BPM_DECODE_RATE = 11025  # enough envelope detail for onsets; still cheap
BPM_SEARCH = (60.0, 200.0)  # candidate range for the autocorrelation peak
BPM_FOLD = (70.0, 180.0)  # octave-fold reported values into this band
BPM_CONFIDENCE_THRESHOLD = 0.15

_EBUR128_PATTERNS = {
    "integratedLufs": re.compile(r"I:\s+(-?[\d.]+)\s+LUFS"),
    "loudnessRange": re.compile(r"LRA:\s+(-?[\d.]+)\s+LU"),
    "truePeakDb": re.compile(r"Peak:\s+(-?[\d.]+)\s+dBFS"),
}


class AnalysisError(Exception):
    """The requested track can't be analysed."""


def get_analysis(store: ProjectStore, project: Project, track_type: str) -> dict:
    """Return the cached analysis for a track, generating + caching if needed."""
    source_path = _resolve_track_path(store, project, track_type)
    if source_path is None or not source_path.exists():
        raise AnalysisError(f"No audio for track '{track_type}'.")

    cache_path = store.asset_path(project.id, "analysis", f"{track_type}.json")
    cached = _read_cache(cache_path)
    if cached is not None:
        return cached

    data = _generate(source_path)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(data), encoding="utf-8")
    return data


def _read_cache(cache_path: Path) -> dict | None:
    if not cache_path.exists():
        return None
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        if data.get("version") == ANALYSIS_VERSION:
            return data
    except (json.JSONDecodeError, OSError):
        pass
    return None


def _generate(source_path: Path) -> dict:
    loudness = measure_loudness(source_path)
    samples = _decode_mono(source_path, rate=BPM_DECODE_RATE)
    bpm, confidence = estimate_bpm(samples, BPM_DECODE_RATE)
    return {
        "version": ANALYSIS_VERSION,
        "bpm": bpm,
        "bpmConfidence": round(confidence, 3),
        "loudness": loudness,
        "key": None,  # reserved: chroma-based key estimation is a future version
    }


# --- Loudness (ffmpeg ebur128) --------------------------------------------
def measure_loudness(source_path: Path) -> dict | None:
    """EBU R128 stats from ffmpeg's ebur128 summary, or None if unavailable.

    The summary rides stderr at info verbosity; a parse failure degrades to
    null rather than failing the whole analysis.
    """
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-nostats",
        "-i",
        str(source_path),
        "-filter_complex",
        "ebur128=peak=true",
        "-f",
        "null",
        "-",
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=120, check=False)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    return parse_ebur128_summary(result.stderr)


def parse_ebur128_summary(stderr: str) -> dict | None:
    """Pull I / LRA / true-peak out of the trailing ``Summary:`` block."""
    idx = stderr.rfind("Summary:")
    if idx == -1:
        return None
    tail = stderr[idx:]
    out: dict[str, float] = {}
    for key, pattern in _EBUR128_PATTERNS.items():
        m = pattern.search(tail)
        if not m:
            return None
        out[key] = float(m.group(1))
    return out


# --- BPM (numpy onset autocorrelation) ------------------------------------
def estimate_bpm(samples: np.ndarray, sample_rate: int) -> tuple[float | None, float]:
    """Estimate tempo from an onset-strength autocorrelation.

    Returns (bpm, confidence); bpm is None when confidence is below the
    threshold — no answer beats a wrong one in the UI.
    """
    hop = max(1, sample_rate // 86)  # ~86 onset frames per second
    fps = sample_rate / hop
    n_frames = samples.size // hop
    if n_frames < int(fps * 4):  # need a few seconds to say anything
        return None, 0.0

    frames = samples[: n_frames * hop].reshape(n_frames, hop)
    rms = np.sqrt((frames.astype(np.float64) ** 2).mean(axis=1))
    onset = np.diff(rms)
    onset = np.maximum(onset, 0.0)  # half-wave rectify: energy rises only
    onset -= onset.mean()

    lag_min = int(round(fps * 60.0 / BPM_SEARCH[1]))
    lag_max = int(round(fps * 60.0 / BPM_SEARCH[0]))
    if lag_max >= onset.size:
        return None, 0.0

    autocorr = np.correlate(onset, onset, mode="full")[onset.size - 1 :]
    if autocorr[0] <= 0:
        return None, 0.0
    autocorr = autocorr / autocorr[0]

    window = autocorr[lag_min : lag_max + 1]
    best = int(np.argmax(window))
    peak = float(window[best])
    confidence = float(max(0.0, peak - float(window.mean())))
    if confidence < BPM_CONFIDENCE_THRESHOLD:
        return None, confidence

    # Parabolic interpolation around the peak for sub-frame lag precision.
    lag = float(lag_min + best)
    if 0 < best < window.size - 1:
        a, b, c = window[best - 1], window[best], window[best + 1]
        denom = a - 2 * b + c
        if abs(denom) > 1e-12:
            lag += 0.5 * float((a - c) / denom)

    bpm = 60.0 * fps / lag
    while bpm < BPM_FOLD[0]:
        bpm *= 2
    while bpm > BPM_FOLD[1]:
        bpm /= 2
    return round(bpm, 1), round(confidence, 3)
