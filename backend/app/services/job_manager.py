"""In-memory background job manager for separation.

Jobs are ephemeral (they don't survive a restart — that's what project-status
reconciliation is for). A ThreadPoolExecutor with ``max_concurrent`` workers
gives queue semantics for free: extra jobs sit in ``queued`` until a worker frees
up. By default only one compute-heavy separation runs at a time (spec §11).

Threading model: the worker thread mutates a Job and appends to its event log;
the SSE endpoint and REST handlers read Job state from the event loop thread.
Reads/appends are coarse and GIL-guarded; a lock protects the job registry and
the per-project active-job index.
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

from app.core.config import get_settings
from app.core.logging_config import get_logger
from app.schemas.job import STAGE_LABELS, JobEvent, JobStage, JobStatus
from app.schemas.project import ProjectStatus, SeparationMode, StemInfo
from app.services.audio_metadata import probe
from app.services.project_store import ProjectStore, get_project_store
from app.services.separation import (
    CancellationToken,
    SeparationCancelled,
    SeparationEngine,
    SeparationError,
)
from app.utils.paths import new_project_id
from app.utils.timeutil import now_iso

logger = get_logger(__name__)

_TERMINAL = {JobStatus.complete, JobStatus.failed, JobStatus.cancelled}


class DuplicateJobError(Exception):
    """A separation is already active for this project."""


@dataclass
class Job:
    id: str
    project_id: str
    mode: SeparationMode
    type: str = "separation"
    status: JobStatus = JobStatus.queued
    stage: JobStage = JobStage.preparing
    message: str = "Queued"
    created_at: str = field(default_factory=now_iso)
    started_at: str | None = None
    completed_at: str | None = None
    error: str | None = None
    events: list[JobEvent] = field(default_factory=list)
    _token: CancellationToken = field(default_factory=CancellationToken)

    def add_event(self, stage: str, message: str) -> None:
        self.stage = JobStage(stage)
        self.message = message
        self.events.append(JobEvent(stage=self.stage, message=message, at=now_iso()))


class JobManager:
    def __init__(
        self,
        engine: SeparationEngine,
        store: ProjectStore | None = None,
        max_concurrent: int | None = None,
    ) -> None:
        self._engine = engine
        self._store = store or get_project_store()
        workers = max_concurrent or get_settings().max_concurrent_jobs
        self._executor = ThreadPoolExecutor(max_workers=max(1, workers))
        self._jobs: dict[str, Job] = {}
        self._active_by_project: dict[str, str] = {}
        self._lock = threading.Lock()

    # --- Public API -------------------------------------------------------
    def submit_separation(self, project_id: str, mode: SeparationMode) -> Job:
        with self._lock:
            active = self._active_by_project.get(project_id)
            if active and self._jobs[active].status not in _TERMINAL:
                raise DuplicateJobError(project_id)

            job = Job(id=new_project_id(), project_id=project_id, mode=mode)
            self._jobs[job.id] = job
            self._active_by_project[project_id] = job.id

        # Reflect the queued/soon-running state on the project immediately.
        project = self._store.get(project_id)
        project.status = ProjectStatus.running
        project.separationMode = mode
        project.error = None
        self._store.save(project)

        job.add_event(JobStage.preparing, STAGE_LABELS["preparing"])
        self._executor.submit(self._run, job)
        logger.info("queued separation job %s for project %s (%s)", job.id, project_id, mode)
        return job

    def get(self, job_id: str) -> Job | None:
        return self._jobs.get(job_id)

    def get_active_for_project(self, project_id: str) -> Job | None:
        with self._lock:
            jid = self._active_by_project.get(project_id)
        return self._jobs.get(jid) if jid else None

    def cancel(self, job_id: str) -> bool:
        job = self._jobs.get(job_id)
        if job is None or job.status in _TERMINAL:
            return False
        logger.info("cancelling job %s", job_id)
        job._token.cancel()
        # If it was still queued (never started), finalize now — the worker will
        # short-circuit when it checks the token, but we don't want it to linger.
        if job.status == JobStatus.queued:
            self._finalize_cancelled(job)
        return True

    def is_terminal(self, job: Job) -> bool:
        return job.status in _TERMINAL

    # --- Worker -----------------------------------------------------------
    def _run(self, job: Job) -> None:
        if job._token.is_cancelled():
            self._finalize_cancelled(job)
            return

        job.status = JobStatus.running
        job.started_at = now_iso()
        try:
            project = self._store.get(job.project_id)
        except Exception as exc:  # project deleted between submit and run
            self._finalize_failed(job, f"Project not found: {exc}")
            return

        input_path = str(self._store.asset_path(job.project_id, project.sourcePath))
        stems_dir = str(self._store.asset_path(job.project_id, "stems"))
        log_path = str(self._store.asset_path(job.project_id, "logs", "separation.log"))

        try:
            result = self._engine.separate(
                input_path=input_path,
                output_directory=stems_dir,
                mode=job.mode.value,
                progress_callback=job.add_event,
                cancellation_token=job._token,
                log_path=log_path,
            )
        except SeparationCancelled:
            self._finalize_cancelled(job)
            return
        except SeparationError as exc:
            self._finalize_failed(job, str(exc))
            return
        except Exception as exc:  # unexpected — keep detail in logs
            logger.exception("separation job %s crashed", job.id)
            self._finalize_failed(job, f"Unexpected error: {exc}")
            return

        self._finalize_complete(job, result.stem_paths)

    # --- Finalizers -------------------------------------------------------
    def _finalize_complete(self, job: Job, stem_paths: dict[str, str]) -> None:
        project = self._store.get(job.project_id)
        stems: list[StemInfo] = []
        for stem_type, abs_path in stem_paths.items():
            rel = f"stems/{stem_type}.wav"
            duration = None
            try:
                duration = probe(abs_path).durationSeconds
            except Exception:
                pass
            stems.append(StemInfo(type=stem_type, path=rel, durationSeconds=duration))
        project.stems = stems
        project.status = ProjectStatus.complete
        project.error = None
        self._store.save(project)

        job.status = JobStatus.complete
        job.completed_at = now_iso()
        job.add_event(JobStage.complete, STAGE_LABELS["complete"])
        logger.info("job %s complete (%d stems)", job.id, len(stems))

    def _finalize_failed(self, job: Job, error: str) -> None:
        job.status = JobStatus.failed
        job.error = error
        job.completed_at = now_iso()
        job.add_event(JobStage.failed, error)
        try:
            project = self._store.get(job.project_id)
            project.status = ProjectStatus.failed
            project.error = error
            self._store.save(project)
        except Exception:
            pass
        logger.warning("job %s failed: %s", job.id, error)

    def _finalize_cancelled(self, job: Job) -> None:
        job.status = JobStatus.cancelled
        job.completed_at = now_iso()
        job.add_event(JobStage.cancelled, STAGE_LABELS["cancelled"])
        try:
            project = self._store.get(job.project_id)
            # Keep the source + project record; just drop back to cancelled.
            project.status = ProjectStatus.cancelled
            project.error = None
            self._store.save(project)
        except Exception:
            pass
        logger.info("job %s cancelled", job.id)

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)


# --- Module singleton ----------------------------------------------------
_manager: JobManager | None = None


def get_job_manager() -> JobManager:
    global _manager
    if _manager is None:
        from app.services.demucs_engine import DemucsSeparationEngine
        from app.services.settings_store import get_settings_store

        # Concurrency comes from persisted settings; applied at first use / restart.
        max_jobs = get_settings_store().load().maxConcurrentJobs
        _manager = JobManager(engine=DemucsSeparationEngine(), max_concurrent=max_jobs)
    return _manager


def set_job_manager(manager: JobManager) -> None:
    """Test/DI hook to install a manager backed by a fake engine."""
    global _manager
    _manager = manager
