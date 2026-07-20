"""A fake separation engine for the default test suite.

Produces silent WAV stems near-instantly so the whole job lifecycle (progress,
completion, cancellation, project updates) can be tested without running the
real Demucs model (spec §16: "the normal automated test suite does not require
running Demucs").
"""

from __future__ import annotations

import struct
import time
import wave
from pathlib import Path

from app.schemas.project import STEM_TYPES, SeparationMode
from app.services.separation import (
    CancellationToken,
    ProgressCallback,
    SeparationCancelled,
    SeparationError,
    SeparationResult,
)


class FakeSeparationEngine:
    def __init__(
        self,
        *,
        duration_seconds: float = 1.0,
        step_delay: float = 0.0,
        fail: bool = False,
    ) -> None:
        self.duration_seconds = duration_seconds
        self.step_delay = step_delay  # lets tests exercise mid-run cancellation
        self.fail = fail

    def separate(
        self,
        input_path: str,
        output_directory: str,
        mode: str,
        progress_callback: ProgressCallback,
        cancellation_token: CancellationToken,
        log_path: str | None = None,
    ) -> SeparationResult:
        sep_mode = SeparationMode(mode)
        out_root = Path(output_directory)
        out_root.mkdir(parents=True, exist_ok=True)

        if log_path:
            Path(log_path).write_text(
                f"fake engine: separating {input_path} ({mode})\n", encoding="utf-8"
            )

        stages = [
            ("preparing", "Preparing audio…"),
            ("loading_model", "Loading separation model…"),
            ("separating", "Separating stems…"),
        ]
        for stage, msg in stages:
            cancellation_token.raise_if_cancelled()
            progress_callback(stage, msg)
            if self.step_delay:
                _interruptible_sleep(self.step_delay, cancellation_token)

        if self.fail:
            raise SeparationError("fake engine was told to fail")

        progress_callback("writing", "Writing audio files…")
        stem_paths: dict[str, str] = {}
        for stem in STEM_TYPES[sep_mode]:
            cancellation_token.raise_if_cancelled()
            dst = out_root / f"{stem}.wav"
            _write_silent_wav(dst, self.duration_seconds)
            stem_paths[stem] = str(dst)

        return SeparationResult(stem_paths=stem_paths)


def _interruptible_sleep(seconds: float, token: CancellationToken) -> None:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if token.is_cancelled():
            raise SeparationCancelled()
        time.sleep(0.01)


def _write_silent_wav(path: Path, seconds: float, sample_rate: int = 8000) -> None:
    frames = int(seconds * sample_rate)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(struct.pack(f"<{frames}h", *([0] * frames)))
