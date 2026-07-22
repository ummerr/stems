"""Stems backend entrypoint.

A local-only FastAPI app. Bound to 127.0.0.1 by the dev launcher; CORS is
restricted to the Vite dev origins. No audio, metadata, or filenames ever leave
the machine.
"""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import audio, exports, health, projects, separation
from app.api import settings as settings_api
from app.core.config import get_settings
from app.core.logging_config import configure_logging, get_logger
from app.services.project_store import get_project_store

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    settings = get_settings()
    settings.ensure_dirs()
    # Startup reconciliation: mark orphaned running/queued projects as interrupted.
    get_project_store().reconcile_on_startup()
    logger.info("Stems backend ready — data dir: %s", settings.data_dir)
    yield
    # Shutdown: stop any in-flight worker so the process exits promptly.
    import app.services.job_manager as jm

    if jm._manager is not None:
        jm._manager.shutdown()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="Stems", version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(health.router)
    app.include_router(projects.router)
    app.include_router(separation.router)
    app.include_router(audio.router)
    app.include_router(exports.router)
    app.include_router(settings_api.router)
    return app


app = create_app()
