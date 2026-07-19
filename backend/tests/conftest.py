from __future__ import annotations

from pathlib import Path

import pytest

from app.services.project_store import ProjectStore


@pytest.fixture
def store(tmp_path: Path) -> ProjectStore:
    """A ProjectStore rooted in an isolated temp directory."""
    return ProjectStore(projects_dir=tmp_path / "projects")
