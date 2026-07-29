"""Persisted user settings.

Editable preferences live in ``data/settings.json`` layered over the built-in
defaults from ``config.Settings``. Kept deliberately small — the app works with
zero configuration, and these just tune defaults (spec §14).
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from pydantic import BaseModel, Field

from app.core.config import get_settings
from app.core.logging_config import get_logger
from app.schemas.project import SeparationMode

logger = get_logger(__name__)

SETTINGS_FILE = "settings.json"


class UserSettings(BaseModel):
    defaultSeparationMode: SeparationMode = SeparationMode.four_stem
    defaultExportFormat: str = "wav"
    copySourceIntoProject: bool = True
    maxConcurrentJobs: int = Field(default=1, ge=1, le=4)


class SettingsInfo(UserSettings):
    """What the API returns — editable settings plus read-only context."""

    projectStorageDirectory: str
    dataDirectory: str


class SettingsStore:
    def __init__(self, data_dir: Path | None = None) -> None:
        self._data_dir = data_dir or get_settings().data_dir
        self._path = self._data_dir / SETTINGS_FILE

    def load(self) -> UserSettings:
        if not self._path.exists():
            return UserSettings()
        try:
            return UserSettings.model_validate(json.loads(self._path.read_text("utf-8")))
        except (json.JSONDecodeError, ValueError) as exc:
            logger.warning("invalid settings.json, using defaults: %s", exc)
            return UserSettings()

    def save(self, settings: UserSettings) -> UserSettings:
        self._data_dir.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".json.tmp")
        tmp.write_text(settings.model_dump_json(indent=2), encoding="utf-8")
        tmp.replace(self._path)
        return settings

    def info(self) -> SettingsInfo:
        base = self.load()
        s = get_settings()
        return SettingsInfo(
            **base.model_dump(),
            projectStorageDirectory=str(s.projects_dir),
            dataDirectory=str(s.data_dir),
        )

    def clear_cache(self) -> int:
        """Delete regenerable data (the cache dir + per-project waveform caches).

        Leaves source audio, stems, exports and project.json untouched. Returns
        the number of bytes freed.
        """
        s = get_settings()
        freed = 0
        # Global cache dir contents.
        if s.cache_dir.exists():
            freed += _dir_size(s.cache_dir)
            for child in s.cache_dir.iterdir():
                _remove(child)
        # Per-project waveform/analysis caches (regenerated on demand).
        for project_dir in s.projects_dir.glob("*"):
            for cache_name in ("waveform", "analysis"):
                cache = project_dir / cache_name
                if cache.is_dir():
                    freed += _dir_size(cache)
                    for child in cache.iterdir():
                        _remove(child)
        logger.info("cleared cache, freed %d bytes", freed)
        return freed


def _dir_size(path: Path) -> int:
    total = 0
    for p in path.rglob("*"):
        if p.is_file():
            try:
                total += p.stat().st_size
            except OSError:
                pass
    return total


def _remove(path: Path) -> None:
    try:
        if path.is_dir():
            shutil.rmtree(path, ignore_errors=True)
        else:
            path.unlink(missing_ok=True)
    except OSError:
        pass


_store: SettingsStore | None = None


def get_settings_store() -> SettingsStore:
    global _store
    if _store is None:
        _store = SettingsStore()
    return _store
