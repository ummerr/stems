from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from app.schemas.errors import ErrorDetail
from app.schemas.export import (
    AllExportRequest,
    ExportResponse,
    MixExportRequest,
    StemExportRequest,
)
from app.services.export import (
    ExportError,
    ExportResult,
    export_all,
    export_mix,
    export_stem,
    find_export_file,
)
from app.services.mixing import MixingError, TrackMix
from app.services.project_store import ProjectNotFoundError, get_project_store
from app.utils.paths import UnsafePathError, is_valid_project_id

router = APIRouter(prefix="/api/projects", tags=["exports"])


@router.post("/{project_id}/exports/stem", response_model=ExportResponse)
def create_stem_export(project_id: str, req: StemExportRequest) -> ExportResponse:
    project, store = _load(project_id)
    try:
        result = export_stem(store, project, req.stem, req.format, req.options.quality)
    except ExportError as exc:
        raise HTTPException(status_code=400, detail=_err(str(exc))) from exc
    return _response(project_id, result)


@router.post("/{project_id}/exports/all", response_model=ExportResponse)
def create_all_export(project_id: str, req: AllExportRequest) -> ExportResponse:
    project, store = _load(project_id)
    try:
        result = export_all(store, project, req.format, req.options.quality)
    except ExportError as exc:
        raise HTTPException(status_code=400, detail=_err(str(exc))) from exc
    return _response(project_id, result)


@router.post("/{project_id}/exports/mix", response_model=ExportResponse)
def create_mix_export(project_id: str, req: MixExportRequest) -> ExportResponse:
    project, store = _load(project_id)
    tracks = {k: TrackMix(gain=v.gain, muted=v.muted) for k, v in req.tracks.items()}
    try:
        result = export_mix(store, project, tracks, req.format, req.options.to_options())
    except (ExportError, MixingError) as exc:
        raise HTTPException(
            status_code=400,
            detail=_err(
                str(exc),
                next_action="Un-mute at least one stem, then export again.",
            ),
        ) from exc
    return _response(project_id, result)


@router.get("/{project_id}/exports/{export_id}")
def download_export(project_id: str, export_id: str) -> FileResponse:
    _, store = _load(project_id)
    if not is_valid_project_id(export_id):
        raise HTTPException(status_code=404, detail=_err("Export not found."))
    try:
        path = find_export_file(store, project_id, export_id)
    except (ExportError, UnsafePathError):
        raise HTTPException(status_code=404, detail=_err("Export not found.")) from None
    # attachment => browser downloads to the user's chosen location.
    return FileResponse(path, filename=path.name, media_type="application/octet-stream")


def _load(project_id: str):
    store = get_project_store()
    try:
        return store.get(project_id), store
    except ProjectNotFoundError:
        raise HTTPException(status_code=404, detail=_err("Project not found.")) from None


def _response(project_id: str, result: ExportResult) -> ExportResponse:
    return ExportResponse(
        exportId=result.export_id,
        filename=result.filename,
        sizeBytes=result.size_bytes,
        format=result.format,
        downloadUrl=f"/api/projects/{project_id}/exports/{result.export_id}",
    )


def _err(message: str, next_action: str | None = None) -> dict:
    return ErrorDetail(message=message, nextAction=next_action).model_dump()
