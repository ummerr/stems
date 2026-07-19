from __future__ import annotations

from pydantic import BaseModel


class HealthResponse(BaseModel):
    status: str = "ok"
    demucsAvailable: bool
    ffmpegAvailable: bool
    ffmpegVersion: str | None = None
    ready: bool
