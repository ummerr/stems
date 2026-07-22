from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.schemas.errors import ErrorDetail
from app.services.reveal import RevealError, reveal_path
from app.services.settings_store import (
    SettingsInfo,
    UserSettings,
    get_settings_store,
)

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("", response_model=SettingsInfo)
def get_settings_info() -> SettingsInfo:
    return get_settings_store().info()


@router.put("", response_model=SettingsInfo)
def update_settings(settings: UserSettings) -> SettingsInfo:
    store = get_settings_store()
    store.save(settings)
    return store.info()


@router.post("/clear-cache")
def clear_cache() -> dict:
    freed = get_settings_store().clear_cache()
    return {"freedBytes": freed}


@router.post("/reveal")
def reveal_data_folder() -> dict:
    store = get_settings_store()
    from pathlib import Path

    try:
        reveal_path(Path(store.info().dataDirectory))
    except RevealError as exc:
        raise HTTPException(
            status_code=400, detail=ErrorDetail(message=str(exc)).model_dump()
        ) from exc
    return {"revealed": True}
