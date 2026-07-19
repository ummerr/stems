"""Runtime dependency detection for the health endpoint and dependency banner.

Checks whether the external tools Stems relies on are actually usable, so the
UI can warn the user *before* they try to split a song.
"""

from __future__ import annotations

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
