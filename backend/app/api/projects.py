from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, UploadFile

from app.schemas.errors import ErrorDetail
from app.schemas.project import Project, ProjectSummary
from app.services.import_service import ImportError_, import_audio
from app.services.project_store import ProjectNotFoundError, get_project_store
from app.services.reveal import RevealError, reveal_path

router = APIRouter(prefix="/api/projects", tags=["projects"])


@router.get("", response_model=list[ProjectSummary])
def list_projects() -> list[ProjectSummary]:
    return get_project_store().list_summaries()


@router.get("/{project_id}", response_model=Project)
def get_project(project_id: str) -> Project:
    try:
        return get_project_store().get(project_id)
    except ProjectNotFoundError:
        raise HTTPException(status_code=404, detail=_err("Project not found.")) from None


@router.post("/import", response_model=Project, status_code=201)
async def import_project(file: UploadFile = File(...)) -> Project:
    store = get_project_store()
    filename = file.filename or "upload"
    try:
        # UploadFile.file is a SpooledTemporaryFile — a sync binary stream.
        project = import_audio(store, filename=filename, stream=file.file)
        return project
    except ImportError_ as exc:
        raise HTTPException(
            status_code=400,
            detail=_err(
                str(exc),
                reason="The file may be unsupported, corrupt, or too large.",
                next_action="Try a different file (MP3, WAV, M4A, FLAC, or AIFF).",
            ),
        ) from exc
    except RuntimeError as exc:  # ffprobe missing
        raise HTTPException(
            status_code=503,
            detail=_err(
                "Cannot read audio because FFmpeg is not installed.",
                reason=str(exc),
                next_action="Install FFmpeg (brew install ffmpeg) and restart the backend.",
            ),
        ) from exc
    finally:
        await file.close()


@router.delete("/{project_id}", status_code=204)
def delete_project(project_id: str) -> None:
    try:
        get_project_store().delete(project_id)
    except ProjectNotFoundError:
        raise HTTPException(status_code=404, detail=_err("Project not found.")) from None


@router.post("/{project_id}/reveal")
def reveal_project(project_id: str) -> dict:
    store = get_project_store()
    try:
        project_dir = store.project_dir(project_id)
    except ProjectNotFoundError:
        raise HTTPException(status_code=404, detail=_err("Project not found.")) from None
    if not project_dir.exists():
        raise HTTPException(status_code=404, detail=_err("Project folder not found."))
    try:
        reveal_path(project_dir)
    except RevealError as exc:
        raise HTTPException(status_code=400, detail=_err(str(exc))) from exc
    return {"revealed": True}


def _err(message: str, reason: str | None = None, next_action: str | None = None) -> dict:
    return ErrorDetail(message=message, reason=reason, nextAction=next_action).model_dump()
