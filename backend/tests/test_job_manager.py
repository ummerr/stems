from __future__ import annotations

import time

import pytest

from app.schemas.job import JobStatus
from app.schemas.project import ProjectStatus, SeparationMode
from app.services.fake_engine import FakeSeparationEngine
from app.services.job_manager import DuplicateJobError, JobManager
from app.services.project_store import ProjectStore


def _project_with_source(store: ProjectStore):
    p = store.create(title="Song", source_filename="song.wav", source_suffix=".wav")
    store.asset_path(p.id, p.sourcePath).write_bytes(b"RIFF0000WAVE")
    return p


def _wait_terminal(mgr: JobManager, job, timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if mgr.is_terminal(job):
            return
        time.sleep(0.01)
    raise AssertionError(f"job did not finish; status={job.status}")


def test_successful_job_completes_and_writes_stems(store):
    p = _project_with_source(store)
    mgr = JobManager(engine=FakeSeparationEngine(), store=store)
    job = mgr.submit_separation(p.id, SeparationMode.four_stem)
    _wait_terminal(mgr, job)

    assert job.status == JobStatus.complete
    stages = [e.stage.value for e in job.events]
    assert "separating" in stages and stages[-1] == "complete"

    project = store.get(p.id)
    assert project.status == ProjectStatus.complete
    assert {s.type for s in project.stems} == {"vocals", "drums", "bass", "other"}
    for stem in project.stems:
        assert store.asset_path(p.id, stem.path).exists()
    mgr.shutdown()


def test_two_stem_mode(store):
    p = _project_with_source(store)
    mgr = JobManager(engine=FakeSeparationEngine(), store=store)
    job = mgr.submit_separation(p.id, SeparationMode.two_stem)
    _wait_terminal(mgr, job)
    project = store.get(p.id)
    assert {s.type for s in project.stems} == {"vocals", "instrumental"}
    mgr.shutdown()


def test_failed_job_records_error(store):
    p = _project_with_source(store)
    mgr = JobManager(engine=FakeSeparationEngine(fail=True), store=store)
    job = mgr.submit_separation(p.id, SeparationMode.four_stem)
    _wait_terminal(mgr, job)
    assert job.status == JobStatus.failed
    assert job.error
    assert store.get(p.id).status == ProjectStatus.failed
    mgr.shutdown()


def test_duplicate_job_rejected(store):
    p = _project_with_source(store)
    # Slow engine so the first job is still active when we submit the second.
    mgr = JobManager(engine=FakeSeparationEngine(step_delay=0.3), store=store)
    job1 = mgr.submit_separation(p.id, SeparationMode.four_stem)
    with pytest.raises(DuplicateJobError):
        mgr.submit_separation(p.id, SeparationMode.four_stem)
    _wait_terminal(mgr, job1)
    # After completion a new job is allowed again.
    job2 = mgr.submit_separation(p.id, SeparationMode.two_stem)
    _wait_terminal(mgr, job2)
    assert job2.status == JobStatus.complete
    mgr.shutdown()


def test_cancellation_mid_run(store):
    p = _project_with_source(store)
    mgr = JobManager(engine=FakeSeparationEngine(step_delay=0.5), store=store)
    job = mgr.submit_separation(p.id, SeparationMode.four_stem)
    # Let it start, then cancel.
    time.sleep(0.15)
    assert mgr.cancel(job.id) is True
    _wait_terminal(mgr, job)
    assert job.status == JobStatus.cancelled
    project = store.get(p.id)
    assert project.status == ProjectStatus.cancelled
    # Source file is preserved.
    assert store.asset_path(p.id, project.sourcePath).exists()
    mgr.shutdown()


def test_cancel_unknown_job_returns_false(store):
    mgr = JobManager(engine=FakeSeparationEngine(), store=store)
    assert mgr.cancel("nope") is False
    mgr.shutdown()


def test_get_active_for_project(store):
    p = _project_with_source(store)
    mgr = JobManager(engine=FakeSeparationEngine(step_delay=0.2), store=store)
    job = mgr.submit_separation(p.id, SeparationMode.four_stem)
    active = mgr.get_active_for_project(p.id)
    assert active is not None and active.id == job.id
    _wait_terminal(mgr, job)
    mgr.shutdown()
