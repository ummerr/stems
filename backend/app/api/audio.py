from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, JSONResponse

from app.schemas.errors import ErrorDetail
from app.services.analysis import AnalysisError, get_analysis
from app.services.project_store import ProjectNotFoundError, get_project_store
from app.services.waveform import WaveformError, get_waveform
from app.utils.paths import UnsafePathError

router = APIRouter(prefix="/api/projects", tags=["audio"])

# Stem types that may be requested; validated to keep the path resolver honest.
_ALLOWED_STEMS = {"vocals", "drums", "bass", "other", "instrumental"}


@router.get("/{project_id}/audio/original")
def get_original(project_id: str) -> FileResponse:
    project, store = _load(project_id)
    path = store.asset_path(project_id, project.sourcePath)
    if not path.exists():
        raise HTTPException(status_code=404, detail=_err("Source audio is missing."))
    # FileResponse honors Range requests (206 + Accept-Ranges) so seeking works.
    return FileResponse(path, filename=project.sourceFilename)


@router.get("/{project_id}/audio/stems/{stem_type}")
def get_stem(project_id: str, stem_type: str) -> FileResponse:
    if stem_type not in _ALLOWED_STEMS:
        raise HTTPException(status_code=404, detail=_err("Unknown stem."))
    project, store = _load(project_id)
    try:
        path = store.asset_path(project_id, "stems", f"{stem_type}.wav")
    except UnsafePathError:
        raise HTTPException(status_code=400, detail=_err("Invalid stem path.")) from None
    if not path.exists():
        raise HTTPException(
            status_code=404,
            detail=_err(f"Stem '{stem_type}' has not been generated for this project."),
        )
    return FileResponse(path, media_type="audio/wav", filename=f"{stem_type}.wav")


@router.get("/{project_id}/waveforms/{track_type}")
def get_track_waveform(project_id: str, track_type: str) -> JSONResponse:
    project, store = _load(project_id)
    try:
        data = get_waveform(store, project, track_type)
    except WaveformError as exc:
        raise HTTPException(status_code=404, detail=_err(str(exc))) from exc
    return JSONResponse(data)


@router.get("/{project_id}/analysis/{track_type}")
def get_track_analysis(project_id: str, track_type: str) -> JSONResponse:
    project, store = _load(project_id)
    try:
        data = get_analysis(store, project, track_type)
    except AnalysisError as exc:
        raise HTTPException(status_code=404, detail=_err(str(exc))) from exc
    return JSONResponse(data)


def _load(project_id: str):
    store = get_project_store()
    try:
        return store.get(project_id), store
    except ProjectNotFoundError:
        raise HTTPException(status_code=404, detail=_err("Project not found.")) from None


def _err(message: str) -> dict:
    return ErrorDetail(message=message).model_dump()
