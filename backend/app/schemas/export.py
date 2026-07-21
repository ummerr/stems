from __future__ import annotations

from pydantic import BaseModel, Field

from app.services.export import ExportFormat


class TrackMixSpec(BaseModel):
    gain: float = Field(default=1.0, ge=0.0, le=4.0)
    muted: bool = False


class StemExportRequest(BaseModel):
    stem: str
    format: ExportFormat = ExportFormat.wav


class AllExportRequest(BaseModel):
    format: ExportFormat = ExportFormat.wav


class MixExportRequest(BaseModel):
    format: ExportFormat = ExportFormat.wav
    # Per-stem gain/mute. Solo is resolved to a muted-set by the client.
    tracks: dict[str, TrackMixSpec] = Field(default_factory=dict)


class ExportResponse(BaseModel):
    exportId: str
    filename: str
    sizeBytes: int
    format: str
    downloadUrl: str
