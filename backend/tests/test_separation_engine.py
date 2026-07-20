from __future__ import annotations

import threading
import wave

import pytest

from app.schemas.project import SeparationMode
from app.services.fake_engine import FakeSeparationEngine
from app.services.separation import (
    CancellationToken,
    SeparationCancelled,
    SeparationError,
)


def test_fake_engine_produces_expected_stems(tmp_path):
    engine = FakeSeparationEngine(duration_seconds=0.5)
    events = []
    result = engine.separate(
        input_path="in.wav",
        output_directory=str(tmp_path),
        mode=SeparationMode.four_stem.value,
        progress_callback=lambda s, m: events.append((s, m)),
        cancellation_token=CancellationToken(),
        log_path=str(tmp_path / "sep.log"),
    )
    assert set(result.stem_paths) == {"vocals", "drums", "bass", "other"}
    # Files are real, readable WAVs of ~expected length.
    for path in result.stem_paths.values():
        with wave.open(path, "rb") as w:
            assert w.getnframes() > 0
    # Progress was reported through the interface.
    assert any(stage == "separating" for stage, _ in events)


def test_fake_engine_raises_on_failure(tmp_path):
    engine = FakeSeparationEngine(fail=True)
    with pytest.raises(SeparationError):
        engine.separate(
            input_path="in.wav",
            output_directory=str(tmp_path),
            mode=SeparationMode.two_stem.value,
            progress_callback=lambda s, m: None,
            cancellation_token=CancellationToken(),
        )


def test_fake_engine_honors_cancellation(tmp_path):
    token = CancellationToken()
    engine = FakeSeparationEngine(step_delay=0.3)

    def cancel_soon():
        token.cancel()

    threading.Timer(0.1, cancel_soon).start()
    with pytest.raises(SeparationCancelled):
        engine.separate(
            input_path="in.wav",
            output_directory=str(tmp_path),
            mode=SeparationMode.four_stem.value,
            progress_callback=lambda s, m: None,
            cancellation_token=token,
        )


def test_cancellation_token_flag():
    token = CancellationToken()
    assert not token.is_cancelled()
    token.cancel()
    assert token.is_cancelled()
    with pytest.raises(SeparationCancelled):
        token.raise_if_cancelled()
