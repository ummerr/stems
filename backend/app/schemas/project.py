from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, Field


class SeparationMode(str, Enum):
    two_stem = "two_stem"
    four_stem = "four_stem"


class ProjectStatus(str, Enum):
    imported = "imported"      # audio present, not yet separated
    queued = "queued"
    running = "running"
    complete = "complete"
    failed = "failed"
    cancelled = "cancelled"
    interrupted = "interrupted"  # was running when backend restarted


# The stem types produced per mode, in display order.
STEM_TYPES: dict[SeparationMode, list[str]] = {
    SeparationMode.four_stem: ["vocals", "drums", "bass", "other"],
    SeparationMode.two_stem: ["vocals", "instrumental"],
}


class StemInfo(BaseModel):
    type: str
    path: str
    durationSeconds: float | None = None


class AudioMetadata(BaseModel):
    durationSeconds: float | None = None
    sampleRate: int | None = None
    channels: int | None = None
    format: str | None = None
    codec: str | None = None
    sizeBytes: int | None = None


class Project(BaseModel):
    """Canonical project record — serialized verbatim to project.json."""

    id: str
    title: str
    sourceFilename: str
    sourcePath: str
    createdAt: str
    updatedAt: str
    status: ProjectStatus = ProjectStatus.imported
    separationMode: SeparationMode | None = None
    durationSeconds: float | None = None
    sampleRate: int | None = None
    channels: int | None = None
    sizeBytes: int | None = None
    format: str | None = None
    stems: list[StemInfo] = Field(default_factory=list)
    error: str | None = None


class ProjectSummary(BaseModel):
    """Lighter record for the history list."""

    id: str
    title: str
    sourceFilename: str
    createdAt: str
    updatedAt: str
    status: ProjectStatus
    separationMode: SeparationMode | None = None
    durationSeconds: float | None = None
    directorySizeBytes: int | None = None
