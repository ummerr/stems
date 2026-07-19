"""Application configuration and settings.

Settings default to sensible values so the app works with zero configuration.
Everything is local: the data directory holds all projects, caches and logs.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# Repo root = backend/app/core/config.py -> parents[3]
REPO_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="STEMS_", env_file=".env", extra="ignore")

    # --- Networking (local only) ---
    host: str = "127.0.0.1"
    port: int = 8000
    # Frontend dev origins allowed via CORS.
    cors_origins: list[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]

    # --- Storage ---
    data_dir: Path = REPO_ROOT / "data"

    # --- User-facing defaults (Settings screen overrides these later) ---
    default_separation_mode: str = "four_stem"
    default_export_format: str = "wav"
    copy_source_into_project: bool = True
    max_concurrent_jobs: int = 1

    @property
    def projects_dir(self) -> Path:
        return self.data_dir / "projects"

    @property
    def cache_dir(self) -> Path:
        return self.data_dir / "cache"

    @property
    def logs_dir(self) -> Path:
        return self.data_dir / "logs"

    def ensure_dirs(self) -> None:
        for d in (self.data_dir, self.projects_dir, self.cache_dir, self.logs_dir):
            d.mkdir(parents=True, exist_ok=True)


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.ensure_dirs()
    return settings
