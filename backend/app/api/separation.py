from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from app.schemas.errors import ErrorDetail
from app.schemas.job import JobResponse, RetryRequest, SeparateRequest
from app.services.job_manager import DuplicateJobError, Job, get_job_manager
from app.services.project_store import ProjectNotFoundError, get_project_store

router = APIRouter(prefix="/api", tags=["separation"])


def _job_response(job: Job) -> JobResponse:
    return JobResponse(
        id=job.id,
        projectId=job.project_id,
        type=job.type,
        status=job.status,
        stage=job.stage,
        message=job.message,
        createdAt=job.created_at,
        startedAt=job.started_at,
        completedAt=job.completed_at,
        error=job.error,
        mode=job.mode,
    )


@router.post("/projects/{project_id}/separate", response_model=JobResponse, status_code=202)
def start_separation(project_id: str, req: SeparateRequest) -> JobResponse:
    store = get_project_store()
    try:
        store.get(project_id)
    except ProjectNotFoundError:
        raise HTTPException(status_code=404, detail=_err("Project not found.")) from None

    manager = get_job_manager()
    try:
        job = manager.submit_separation(project_id, req.mode)
    except DuplicateJobError:
        raise HTTPException(
            status_code=409,
            detail=_err(
                "A separation is already in progress for this song.",
                reason="Only one split can run per project at a time.",
                next_action="Wait for it to finish, or cancel it first.",
            ),
        ) from None
    return _job_response(job)


@router.post("/projects/{project_id}/retry", response_model=JobResponse, status_code=202)
def retry_separation(project_id: str, req: RetryRequest) -> JobResponse:
    """Re-run separation for a project that failed, was cancelled, or interrupted."""
    store = get_project_store()
    try:
        project = store.get(project_id)
    except ProjectNotFoundError:
        raise HTTPException(status_code=404, detail=_err("Project not found.")) from None

    source = store.asset_path(project_id, project.sourcePath)
    if not source.exists():
        raise HTTPException(
            status_code=400,
            detail=_err(
                "The original audio for this project is missing.",
                next_action="Re-import the song to split it again.",
            ),
        )

    mode = req.mode or project.separationMode
    if mode is None:
        raise HTTPException(status_code=400, detail=_err("No separation mode to retry with."))

    manager = get_job_manager()
    try:
        job = manager.submit_separation(project_id, mode)
    except DuplicateJobError:
        raise HTTPException(
            status_code=409,
            detail=_err("A separation is already in progress for this song."),
        ) from None
    return _job_response(job)


@router.get("/jobs/{job_id}", response_model=JobResponse)
def get_job(job_id: str) -> JobResponse:
    job = get_job_manager().get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=_err("Job not found."))
    return _job_response(job)


@router.post("/jobs/{job_id}/cancel", response_model=JobResponse)
def cancel_job(job_id: str) -> JobResponse:
    manager = get_job_manager()
    job = manager.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=_err("Job not found."))
    manager.cancel(job_id)
    return _job_response(job)


@router.get("/jobs/{job_id}/events")
async def job_events(job_id: str) -> StreamingResponse:
    manager = get_job_manager()
    job = manager.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=_err("Job not found."))

    async def event_stream():
        last = 0
        # Replay any events already recorded, then stream new ones until terminal.
        while True:
            events = job.events[last:]
            for ev in events:
                yield _sse(ev.model_dump(mode="json"))
            last += len(events)
            if manager.is_terminal(job):
                yield _sse(
                    {
                        "stage": job.stage.value,
                        "message": job.message,
                        "status": job.status.value,
                        "terminal": True,
                        "error": job.error,
                    },
                    event="done",
                )
                break
            await asyncio.sleep(0.4)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _sse(data: dict, event: str | None = None) -> str:
    prefix = f"event: {event}\n" if event else ""
    return f"{prefix}data: {json.dumps(data)}\n\n"


def _err(message: str, reason: str | None = None, next_action: str | None = None) -> dict:
    return ErrorDetail(message=message, reason=reason, nextAction=next_action).model_dump()
