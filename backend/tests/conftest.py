from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from app.services.project_store import ProjectStore

# Tests that shell out to the real ffmpeg binary opt in with this marker so
# the suite still passes on a machine without ffmpeg installed.
requires_ffmpeg = pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="ffmpeg not installed")


@pytest.fixture
def store(tmp_path: Path) -> ProjectStore:
    """A ProjectStore rooted in an isolated temp directory."""
    return ProjectStore(projects_dir=tmp_path / "projects")
