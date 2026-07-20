from __future__ import annotations

import struct
import wave

import pytest

from app.schemas.project import Project, ProjectStatus, StemInfo
from app.services.project_store import ProjectStore
from app.services.waveform import PEAK_COUNT, WaveformError, _peaks, get_waveform


def _write_wav(path, seconds=1.0, sample_rate=8000, amp=8000):
    frames = int(seconds * sample_rate)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        # A simple ramp so peaks aren't all identical.
        w.writeframes(struct.pack(f"<{frames}h", *[(i % 100) * amp // 100 for i in range(frames)]))


def _project_with_stem(store: ProjectStore) -> Project:
    p = store.create(title="T", source_filename="t.wav", source_suffix=".wav")
    _write_wav(store.asset_path(p.id, p.sourcePath), seconds=2.0)
    stem_path = store.asset_path(p.id, "stems", "vocals.wav")
    _write_wav(stem_path, seconds=2.0)
    p.status = ProjectStatus.complete
    p.stems = [StemInfo(type="vocals", path="stems/vocals.wav", durationSeconds=2.0)]
    store.save(p)
    return p


def test_peaks_shape_and_normalization():
    import numpy as np

    samples = np.sin(np.linspace(0, 100, 50000)).astype("float32")
    peaks = _peaks(samples, 500)
    assert len(peaks) == 500
    assert max(peaks) <= 1.0 and min(peaks) >= 0.0
    assert max(peaks) == pytest.approx(1.0, abs=0.01)


def test_generate_and_cache_stem_waveform(store):
    p = _project_with_stem(store)
    data = get_waveform(store, p, "vocals")
    assert data["length"] == PEAK_COUNT
    assert data["durationSeconds"] == pytest.approx(2.0, abs=0.1)
    # Cached to disk.
    cache = store.asset_path(p.id, "waveform", "vocals.json")
    assert cache.exists()

    # Second call reads cache (mutate file to prove no regeneration).
    cache.write_text('{"version": 1, "peaks": [0.5], "length": 1, "durationSeconds": 2.0}')
    again = get_waveform(store, p, "vocals")
    assert again["length"] == 1


def test_original_waveform(store):
    p = _project_with_stem(store)
    data = get_waveform(store, p, "original")
    assert data["length"] == PEAK_COUNT


def test_unknown_track_raises(store):
    p = _project_with_stem(store)
    with pytest.raises(WaveformError):
        get_waveform(store, p, "nonexistent")
