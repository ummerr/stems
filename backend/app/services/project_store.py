"""Project persistence — the filesystem *is* the database.

Each project lives in ``data/projects/<uuid>/`` and owns a ``project.json`` that
is the single source of truth (per the locked plan decision). Listing history is
a directory scan; there is no separate index to drift out of sync. Deleting a
project is ``rm -rf`` on its directory — nothing is orphaned.

Directory layout (spec §7):
    data/projects/<id>/
        project.json
        source/original.<ext>
        stems/            (written by separation)
        waveform/         (cached peaks)
        exports/
        logs/separation.log
"""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from app.core.config import get_settings
from app.core.logging_config import get_logger
from app.schemas.project import (
    Project,
    ProjectStatus,
    ProjectSummary,
)
from app.utils.paths import (
    is_valid_project_id,
    new_project_id,
    resolve_within,
)
from app.utils.timeutil import now_iso

logger = get_logger(__name__)

PROJECT_JSON = "project.json"


class ProjectNotFoundError(KeyError):
    pass


class ProjectStore:
    def __init__(self, projects_dir: Path | None = None) -> None:
        self._root = projects_dir or get_settings().projects_dir
        self._root.mkdir(parents=True, exist_ok=True)

    # --- Path helpers -----------------------------------------------------
    def project_dir(self, project_id: str) -> Path:
        if not is_valid_project_id(project_id):
            raise ProjectNotFoundError(project_id)
        return self._root / project_id

    def _project_json_path(self, project_id: str) -> Path:
        return self.project_dir(project_id) / PROJECT_JSON

    def asset_path(self, project_id: str, *parts: str) -> Path:
        """Resolve a project-relative asset path, confined to the project dir."""
        return resolve_within(self.project_dir(project_id), *parts)

    # --- CRUD -------------------------------------------------------------
    def create(
        self,
        *,
        title: str,
        source_filename: str,
        source_suffix: str,
    ) -> Project:
        project_id = new_project_id()
        pdir = self._root / project_id
        for sub in ("source", "stems", "waveform", "exports", "logs"):
            (pdir / sub).mkdir(parents=True, exist_ok=True)

        source_rel = f"source/original{source_suffix.lower()}"
        ts = now_iso()
        project = Project(
            id=project_id,
            title=title,
            sourceFilename=source_filename,
            sourcePath=source_rel,
            createdAt=ts,
            updatedAt=ts,
            status=ProjectStatus.imported,
        )
        self.save(project)
        logger.info("created project %s (%s)", project_id, title)
        return project

    def save(self, project: Project) -> Project:
        project.updatedAt = now_iso()
        path = self._project_json_path(project.id)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(project.model_dump_json(indent=2), encoding="utf-8")
        tmp.replace(path)  # atomic write
        return project

    def get(self, project_id: str) -> Project:
        path = self._project_json_path(project_id)
        if not path.exists():
            raise ProjectNotFoundError(project_id)
        data = json.loads(path.read_text(encoding="utf-8"))
        return Project.model_validate(data)

    def exists(self, project_id: str) -> bool:
        try:
            return self._project_json_path(project_id).exists()
        except ProjectNotFoundError:
            return False

    def delete(self, project_id: str) -> None:
        pdir = self.project_dir(project_id)
        if not pdir.exists():
            raise ProjectNotFoundError(project_id)
        shutil.rmtree(pdir)
        logger.info("deleted project %s", project_id)

    # --- History ----------------------------------------------------------
    def list_summaries(self) -> list[ProjectSummary]:
        summaries: list[ProjectSummary] = []
        for child in self._root.iterdir():
            if not child.is_dir() or not is_valid_project_id(child.name):
                continue
            pj = child / PROJECT_JSON
            if not pj.exists():
                continue
            try:
                project = Project.model_validate(json.loads(pj.read_text(encoding="utf-8")))
            except (json.JSONDecodeError, ValueError) as exc:
                logger.warning("skipping unreadable project %s: %s", child.name, exc)
                continue
            summaries.append(
                ProjectSummary(
                    id=project.id,
                    title=project.title,
                    sourceFilename=project.sourceFilename,
                    createdAt=project.createdAt,
                    updatedAt=project.updatedAt,
                    status=project.status,
                    separationMode=project.separationMode,
                    durationSeconds=project.durationSeconds,
                    directorySizeBytes=_dir_size(child),
                )
            )
        summaries.sort(key=lambda s: s.createdAt, reverse=True)
        return summaries

    # --- Startup reconciliation ------------------------------------------
    def reconcile_on_startup(self) -> int:
        """Any project left in a running/queued state from a previous run is
        interrupted — the in-memory job that owned it is gone. Returns count."""
        count = 0
        for summary in self.list_summaries():
            if summary.status in (ProjectStatus.running, ProjectStatus.queued):
                project = self.get(summary.id)
                project.status = ProjectStatus.interrupted
                project.error = "Backend restarted while this job was in progress."
                self.save(project)
                count += 1
        if count:
            logger.info("reconciled %d interrupted project(s) on startup", count)
        return count


def _dir_size(path: Path) -> int | None:
    try:
        total = 0
        for p in path.rglob("*"):
            if p.is_file():
                total += p.stat().st_size
        return total
    except OSError:
        return None


_store: ProjectStore | None = None


def get_project_store() -> ProjectStore:
    global _store
    if _store is None:
        _store = ProjectStore()
    return _store
