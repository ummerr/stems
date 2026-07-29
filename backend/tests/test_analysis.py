from __future__ import annotations

import numpy as np
import pytest
import soundfile as sf

from app.schemas.project import ProjectStatus, StemInfo
from app.services.analysis import (
    ANALYSIS_VERSION,
    AnalysisError,
    estimate_bpm,
    get_analysis,
    parse_ebur128_summary,
)
from tests.conftest import requires_ffmpeg

# Trimmed real tail of `ffmpeg -filter_complex ebur128=peak=true -f null -`.
EBUR128_STDERR = """\
[Parsed_ebur128_0 @ 0x158604480] Summary:

  Integrated loudness:
    I:         -17.6 LUFS
    Threshold: -28.2 LUFS

  Loudness range:
    LRA:         6.9 LU
    Threshold: -38.2 LUFS
    LRA low:   -22.7 LUFS
    LRA high:  -15.8 LUFS

  True peak:
    Peak:       -1.4 dBFS
"""


def _click_track(bpm: float, seconds: float, sr: int) -> np.ndarray:
    """Synthetic kick-ish click train at an exact tempo."""
    samples = np.zeros(int(seconds * sr), dtype=np.float32)
    period = int(sr * 60.0 / bpm)
    n = sr // 20
    click = (np.sin(2 * np.pi * 60 * np.arange(n) / sr) * np.linspace(1, 0, n)).astype(np.float32)
    for start in range(0, samples.size - click.size, period):
        samples[start : start + click.size] += click
    return samples


def test_parse_ebur128_summary():
    loudness = parse_ebur128_summary(EBUR128_STDERR)
    assert loudness == {"integratedLufs": -17.6, "loudnessRange": 6.9, "truePeakDb": -1.4}


def test_parse_ebur128_summary_rejects_garbage():
    assert parse_ebur128_summary("") is None
    assert parse_ebur128_summary("Summary:\n nothing useful") is None


def test_estimate_bpm_click_track():
    sr = 11025
    bpm, confidence = estimate_bpm(_click_track(120.0, 20.0, sr), sr)
    assert bpm is not None
    assert 118.0 <= bpm <= 122.0
    assert confidence > 0.15


def test_estimate_bpm_rejects_noise():
    rng = np.random.default_rng(42)
    sr = 11025
    bpm, _ = estimate_bpm(rng.normal(0, 0.1, sr * 20).astype(np.float32), sr)
    assert bpm is None


def test_estimate_bpm_too_short():
    bpm, confidence = estimate_bpm(np.zeros(1000, dtype=np.float32), 11025)
    assert bpm is None
    assert confidence == 0.0


def _project_with_stem(store, samples: np.ndarray, sr: int):
    p = store.create(title="Song", source_filename="s.wav", source_suffix=".wav")
    sf.write(str(store.asset_path(p.id, "stems", "vocals.wav")), samples, sr)
    p.status = ProjectStatus.complete
    p.stems = [StemInfo(type="vocals", path="stems/vocals.wav", durationSeconds=len(samples) / sr)]
    store.save(p)
    return p


@requires_ffmpeg
def test_get_analysis_generates_and_caches(store):
    sr = 44100
    p = _project_with_stem(store, _click_track(100.0, 12.0, sr), sr)

    data = get_analysis(store, p, "vocals")
    assert data["version"] == ANALYSIS_VERSION
    assert data["loudness"] is not None
    assert data["loudness"]["integratedLufs"] < 0
    assert data["key"] is None

    cache = store.asset_path(p.id, "analysis", "vocals.json")
    assert cache.exists()
    # Second call must come from cache (same object content, no regeneration).
    assert get_analysis(store, p, "vocals") == data


def test_get_analysis_unknown_track_raises(store):
    p = _project_with_stem(store, np.zeros(11025, dtype=np.float32), 11025)
    with pytest.raises(AnalysisError):
        get_analysis(store, p, "guitar")
