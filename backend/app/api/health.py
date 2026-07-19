from __future__ import annotations

from fastapi import APIRouter

from app.schemas.health import HealthResponse
from app.services.dependency_check import dependency_status

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    status = dependency_status()
    return HealthResponse(
        status="ok",
        demucsAvailable=status["demucsAvailable"],
        ffmpegAvailable=status["ffmpegAvailable"],
        ffmpegVersion=status["ffmpegVersion"],
        ready=status["ready"],
    )
