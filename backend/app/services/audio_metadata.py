"""Audio import validation and metadata inspection via ffprobe.

Uses ffprobe (part of FFmpeg) with an argument array — never an interpolated
shell string — to read duration, sample rate, channels, codec and container
format from a user-supplied file. This is also how we reject files that are not
readable audio.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from app.schemas.project import AudioMetadata

# Container extensions we accept for import (spec §3).
SUPPORTED_EXTENSIONS = {".mp3", ".wav", ".m4a", ".flac", ".aif", ".aiff"}


class UnsupportedAudioError(ValueError):
    """File type is not a supported audio container."""


class UnreadableAudioError(ValueError):
    """File exists but ffprobe could not decode it as audio."""


def is_supported_extension(filename: str) -> bool:
    return Path(filename).suffix.lower() in SUPPORTED_EXTENSIONS


def probe(path: str | Path) -> AudioMetadata:
    """Run ffprobe on ``path`` and return normalized metadata.

    Raises UnreadableAudioError if ffprobe fails or the file has no audio stream.
    """
    path = Path(path)
    cmd = [
        "ffprobe",
        "-v", "error",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=30, check=False)
    except FileNotFoundError as exc:  # ffprobe not installed
        raise RuntimeError("ffprobe not found — install FFmpeg") from exc
    except subprocess.TimeoutExpired as exc:
        raise UnreadableAudioError("ffprobe timed out reading the file") from exc

    if result.returncode != 0:
        raise UnreadableAudioError(result.stderr.strip() or "ffprobe could not read the file")

    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError as exc:
        raise UnreadableAudioError("ffprobe returned unparseable output") from exc

    audio_streams = [s for s in data.get("streams", []) if s.get("codec_type") == "audio"]
    if not audio_streams:
        raise UnreadableAudioError("no audio stream found in file")

    stream = audio_streams[0]
    fmt = data.get("format", {})

    duration = _to_float(fmt.get("duration")) or _to_float(stream.get("duration"))
    sample_rate = _to_int(stream.get("sample_rate"))
    channels = _to_int(stream.get("channels"))
    size = _to_int(fmt.get("size"))
    if size is None and path.exists():
        size = path.stat().st_size

    return AudioMetadata(
        durationSeconds=duration,
        sampleRate=sample_rate,
        channels=channels,
        format=fmt.get("format_name"),
        codec=stream.get("codec_name"),
        sizeBytes=size,
    )


def _to_float(value) -> float | None:
    try:
        return float(value) if value is not None else None
    except (ValueError, TypeError):
        return None


def _to_int(value) -> int | None:
    try:
        return int(value) if value is not None else None
    except (ValueError, TypeError):
        return None
