"""Optional slow integration test — runs the REAL Demucs model.

Excluded from `make test`; run with `make test-integration`. Synthesizes a short
stereo tone (no ffmpeg or external fixture required), separates it, and checks
that real stem files are produced, readable, and roughly the source length.
"""

from __future__ import annotations

import time
import wave

import numpy as np
import pytest

from app.schemas.project import SeparationMode
from app.services.demucs_engine import DemucsSeparationEngine
from app.services.separation import CancellationToken


def _write_stereo_tone(path, seconds=3.0, sample_rate=44100):
    t = np.linspace(0, seconds, int(seconds * sample_rate), endpoint=False)
    left = 0.2 * np.sin(2 * np.pi * 220 * t)
    right = 0.2 * np.sin(2 * np.pi * 330 * t)
    stereo = np.stack([left, right], axis=1)
    pcm = (stereo * 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(pcm.tobytes())


@pytest.mark.slow
def test_real_demucs_four_stem(tmp_path):
    src = tmp_path / "tone.wav"
    _write_stereo_tone(src, seconds=3.0)
    out = tmp_path / "stems"

    engine = DemucsSeparationEngine()
    events = []
    start = time.monotonic()
    result = engine.separate(
        input_path=str(src),
        output_directory=str(out),
        mode=SeparationMode.four_stem.value,
        progress_callback=lambda s, m: events.append((s, m)),
        cancellation_token=CancellationToken(),
        log_path=str(tmp_path / "separation.log"),
    )
    elapsed = time.monotonic() - start
    print(f"\nreal demucs four-stem took {elapsed:.1f}s")

    assert set(result.stem_paths) == {"vocals", "drums", "bass", "other"}
    for path in result.stem_paths.values():
        with wave.open(path, "rb") as w:
            dur = w.getnframes() / w.getframerate()
            # Stems should be within ~0.5s of the 3s source.
            assert abs(dur - 3.0) < 0.5
