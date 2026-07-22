from __future__ import annotations

from enum import Enum

from pydantic import BaseModel

from app.schemas.project import SeparationMode


class JobStatus(str, Enum):
    queued = "queued"
    running = "running"
    complete = "complete"
    failed = "failed"
    cancelled = "cancelled"


class JobStage(str, Enum):
    """Coarse, honest stages (spec §3) — never a fake percentage."""

    preparing = "preparing"          # Preparing audio
    loading_model = "loading_model"  # Loading separation model
    separating = "separating"        # Separating stems
    writing = "writing"              # Writing audio files
    complete = "complete"
    failed = "failed"
    cancelled = "cancelled"


STAGE_LABELS: dict[str, str] = {
    "preparing": "Preparing audio",
    "loading_model": "Loading separation model",
    "separating": "Separating stems",
    "writing": "Writing audio files",
    "complete": "Complete",
    "failed": "Failed",
    "cancelled": "Cancelled",
}


class JobEvent(BaseModel):
    """A single progress update appended to a job's event log and streamed via SSE."""

    stage: JobStage
    message: str
    at: str  # ISO timestamp


class SeparateRequest(BaseModel):
    mode: SeparationMode


class RetryRequest(BaseModel):
    # Optional — falls back to the project's existing separationMode.
    mode: SeparationMode | None = None


class JobResponse(BaseModel):
    id: str
    projectId: str
    type: str
    status: JobStatus
    stage: JobStage
    message: str
    createdAt: str
    startedAt: str | None = None
    completedAt: str | None = None
    error: str | None = None
    mode: SeparationMode | None = None
