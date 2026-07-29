"""Waveform summary generation and caching.

Produces a small, fixed-size amplitude envelope for a track (not full-resolution
audio) so the UI can draw a navigable waveform without shipping raw samples
(spec §18). Decoding goes through ffmpeg so any container/codec works, and the
result is cached as JSON under the project's ``waveform/`` dir so it is computed
once, not on every open.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np

from app.core.logging_config import get_logger
from app.schemas.project import Project
from app.services.project_store import ProjectStore

logger = get_logger(__name__)

WAVEFORM_VERSION = 1
PEAK_COUNT = 1200          # number of buckets in the envelope
DECODE_SAMPLE_RATE = 8000  # plenty for a visual overview; keeps decode cheap

# Track types that map to the original vs a generated stem.
_ORIGINAL = "original"


class WaveformError(Exception):
    """The requested track can't be turned into a waveform."""


def get_waveform(store: ProjectStore, project: Project, track_type: str) -> dict:
    """Return the cached waveform for a track, generating + caching if needed."""
    source_path = _resolve_track_path(store, project, track_type)
    if source_path is None or not source_path.exists():
        raise WaveformError(f"No audio for track '{track_type}'.")

    cache_path = store.asset_path(project.id, "waveform", f"{track_type}.json")
    cached = _read_cache(cache_path)
    if cached is not None:
        return cached

    data = _generate(source_path)
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(data), encoding="utf-8")
    return data


def _resolve_track_path(store: ProjectStore, project: Project, track_type: str) -> Path | None:
    if track_type == _ORIGINAL:
        return store.asset_path(project.id, project.sourcePath)
    known = {s.type for s in project.stems}
    if track_type in known:
        return store.asset_path(project.id, "stems", f"{track_type}.wav")
    return None


def _read_cache(cache_path: Path) -> dict | None:
    if not cache_path.exists():
        return None
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        if data.get("version") == WAVEFORM_VERSION and "peaks" in data:
            return data
    except (json.JSONDecodeError, OSError):
        pass
    return None


def _generate(source_path: Path) -> dict:
    samples = _decode_mono(source_path)
    if samples.size == 0:
        peaks = [0.0] * PEAK_COUNT
        duration = 0.0
    else:
        duration = samples.size / DECODE_SAMPLE_RATE
        peaks = _peaks(samples, PEAK_COUNT)
    return {
        "version": WAVEFORM_VERSION,
        "peaks": peaks,
        "length": len(peaks),
        "durationSeconds": duration,
        "sampleRate": DECODE_SAMPLE_RATE,
    }


def _decode_mono(source_path: Path, rate: int = DECODE_SAMPLE_RATE) -> np.ndarray:
    """Decode an audio file to mono float32 PCM at ``rate``.

    Tries libsndfile (soundfile) first — it handles WAV/FLAC/AIFF without a
    subprocess and works even if ffmpeg isn't installed — then falls back to
    ffmpeg for compressed containers (MP3/M4A).
    """
    sf_samples = _decode_with_soundfile(source_path, rate)
    if sf_samples is not None:
        return sf_samples
    return _decode_with_ffmpeg(source_path, rate)


def _decode_with_soundfile(source_path: Path, rate: int = DECODE_SAMPLE_RATE) -> np.ndarray | None:
    try:
        import soundfile as sf
    except Exception:
        return None
    try:
        data, sr = sf.read(str(source_path), dtype="float32", always_2d=True)
    except Exception:
        return None  # unsupported codec — caller falls back to ffmpeg
    mono = data.mean(axis=1)
    if sr != rate and mono.size:
        # Cheap linear resample to the target rate for a consistent envelope.
        target_n = int(round(mono.size * rate / sr))
        if target_n > 0:
            idx = np.linspace(0, mono.size - 1, target_n)
            mono = np.interp(idx, np.arange(mono.size), mono).astype(np.float32)
    return mono


def _decode_with_ffmpeg(source_path: Path, rate: int = DECODE_SAMPLE_RATE) -> np.ndarray:
    """Decode any audio file to mono float32 PCM via ffmpeg."""
    cmd = [
        "ffmpeg",
        "-v", "error",
        "-i", str(source_path),
        "-ac", "1",
        "-ar", str(rate),
        "-f", "f32le",
        "-",
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, timeout=120, check=False)
    except FileNotFoundError as exc:
        raise WaveformError("ffmpeg not found — cannot render waveform") from exc
    except subprocess.TimeoutExpired as exc:
        raise WaveformError("Timed out decoding audio for waveform") from exc

    if result.returncode != 0:
        raise WaveformError(
            result.stderr.decode("utf-8", "ignore").strip() or "ffmpeg failed to decode audio"
        )
    return np.frombuffer(result.stdout, dtype="<f4")


def _peaks(samples: np.ndarray, count: int) -> list[float]:
    """Downsample to ``count`` normalized peak magnitudes in [0, 1]."""
    n = samples.size
    if n <= count:
        env = np.abs(samples)
        padded = np.zeros(count, dtype=np.float32)
        padded[:env.size] = env
        env = padded
    else:
        # Trim to an exact multiple, then take max-abs per bucket.
        bucket = n // count
        trimmed = samples[: bucket * count]
        env = np.abs(trimmed.reshape(count, bucket)).max(axis=1)

    peak = float(env.max()) if env.size else 0.0
    if peak > 0:
        env = env / peak
    return [round(float(x), 4) for x in env]
