"""Runtime dependency detection for the health endpoint and dependency banner.

Checks whether the external tools Stems relies on are actually usable, so the
UI can warn the user *before* they try to split a song.
"""

from __future__ import annotations

import re
import shutil
import subprocess
from functools import lru_cache


def _tool_on_path(name: str) -> bool:
    return shutil.which(name) is not None


def ffmpeg_available() -> bool:
    return _tool_on_path("ffmpeg") and _tool_on_path("ffprobe")


@lru_cache
def demucs_available() -> bool:
    """True if the demucs Python package can be imported.

    Cached because importing torch is comparatively expensive; the availability
    of an installed package doesn't change during a process lifetime.
    """
    try:
        import demucs  # noqa: F401

        return True
    except Exception:
        return False


@lru_cache
def _ffmpeg_encoders() -> frozenset[str]:
    """Names of the audio/video encoders compiled into the local ffmpeg.

    Cached: the installed build doesn't change during a process lifetime.
    Lines look like " A....D flac    FLAC (Free Lossless Audio Codec)".
    """
    try:
        out = subprocess.run(
            ["ffmpeg", "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except Exception:
        return frozenset()
    names = set()
    for line in out.stdout.splitlines():
        m = re.match(r"^\s*[VAS][FSXBD.]{5}\s+(\S+)", line)
        if m:
            names.add(m.group(1))
    return frozenset(names)


def encoder_available(name: str) -> bool:
    return name in _ffmpeg_encoders()


@lru_cache
def _ffmpeg_filters() -> frozenset[str]:
    """Names of the filters compiled into the local ffmpeg.

    Lines look like " ..C atempo    A->A    Adjust audio tempo."
    """
    try:
        out = subprocess.run(
            ["ffmpeg", "-hide_banner", "-filters"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except Exception:
        return frozenset()
    names = set()
    for line in out.stdout.splitlines():
        m = re.match(r"^\s*[TSC.]{3}\s+(\S+)\s+", line)
        if m:
            names.add(m.group(1))
    return frozenset(names)


def filter_available(name: str) -> bool:
    return name in _ffmpeg_filters()


def ffmpeg_version() -> str | None:
    if not _tool_on_path("ffmpeg"):
        return None
    try:
        out = subprocess.run(
            ["ffmpeg", "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        first = out.stdout.splitlines()[0] if out.stdout else ""
        return first or None
    except Exception:
        return None


def dependency_status() -> dict:
    ff = ffmpeg_available()
    dm = demucs_available()
    return {
        "ffmpegAvailable": ff,
        "demucsAvailable": dm,
        "ffmpegVersion": ffmpeg_version(),
        "ready": ff and dm,
    }
