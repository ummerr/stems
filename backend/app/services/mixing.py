"""Render a custom stem mix down to a single audio buffer.

Sums the selected stems with per-track gain, honoring muted tracks (solo is
resolved to a muted-set by the client, per the API contract). The original track
is never part of a stem mix (spec §10). Clipping is prevented by rescaling the
sum when its peak would exceed full scale.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from app.core.logging_config import get_logger

logger = get_logger(__name__)


@dataclass
class TrackMix:
    gain: float = 1.0
    muted: bool = False


@dataclass
class RenderedMix:
    samples: np.ndarray  # shape (frames, channels), float32 in [-1, 1]
    sample_rate: int


class MixingError(Exception):
    pass


def render_mix(stem_paths: dict[str, str], tracks: dict[str, TrackMix]) -> RenderedMix:
    """Mix the given stems. ``tracks`` maps stem type -> gain/muted.

    A stem not present in ``tracks`` defaults to unity gain, unmuted. Muted or
    zero-gain stems are skipped. Raises MixingError if nothing is audible.
    """
    accumulated: np.ndarray | None = None
    sample_rate: int | None = None
    channels = 1

    for stem_type, path in stem_paths.items():
        spec = tracks.get(stem_type, TrackMix())
        if spec.muted or spec.gain <= 0:
            continue

        data, sr = sf.read(str(path), dtype="float32", always_2d=True)
        if sample_rate is None:
            sample_rate = sr
        elif sr != sample_rate:
            # Demucs stems share a rate; guard anyway rather than mis-mix.
            raise MixingError(
                f"Stem '{stem_type}' sample rate {sr} != {sample_rate}."
            )
        channels = max(channels, data.shape[1])
        scaled = data * spec.gain

        if accumulated is None:
            accumulated = scaled
        else:
            accumulated = _add_aligned(accumulated, scaled)

    if accumulated is None or sample_rate is None:
        raise MixingError("No audible stems to export (all muted or zero gain).")

    accumulated = _to_channels(accumulated, channels)
    accumulated = _prevent_clipping(accumulated)
    return RenderedMix(samples=accumulated.astype(np.float32), sample_rate=sample_rate)


def write_wav(mix: RenderedMix, out_path: str | Path) -> None:
    sf.write(str(out_path), mix.samples, mix.sample_rate, subtype="PCM_16")


def _add_aligned(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Sum two (frames, channels) arrays, padding the shorter with silence."""
    if a.shape[1] != b.shape[1]:
        ch = max(a.shape[1], b.shape[1])
        a = _to_channels(a, ch)
        b = _to_channels(b, ch)
    n = max(a.shape[0], b.shape[0])
    if a.shape[0] < n:
        a = np.pad(a, ((0, n - a.shape[0]), (0, 0)))
    if b.shape[0] < n:
        b = np.pad(b, ((0, n - b.shape[0]), (0, 0)))
    return a + b


def _to_channels(data: np.ndarray, channels: int) -> np.ndarray:
    if data.shape[1] == channels:
        return data
    if data.shape[1] == 1 and channels > 1:
        return np.repeat(data, channels, axis=1)
    if data.shape[1] > channels:
        return data[:, :channels]
    # Fewer channels than target (and not mono): pad by repeating the last.
    pad = np.repeat(data[:, -1:], channels - data.shape[1], axis=1)
    return np.concatenate([data, pad], axis=1)


def _prevent_clipping(data: np.ndarray) -> np.ndarray:
    peak = float(np.max(np.abs(data))) if data.size else 0.0
    if peak > 1.0:
        logger.info("mix peak %.3f exceeds 1.0 — rescaling to prevent clipping", peak)
        data = data / peak
    return data
