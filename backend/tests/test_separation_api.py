from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

import app.api.projects as projects_api
import app.api.separation as separation_api
from app.main import create_app
from app.services.fake_engine import FakeSeparationEngine
from app.services.job_manager import JobManager
from app.services.project_store import ProjectStore


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    store = ProjectStore(projects_dir=tmp_path / "projects")
    manager = JobManager(engine=FakeSeparationEngine(step_delay=0.2), store=store)
    monkeypatch.setattr(projects_api, "get_project_store", lambda: store)
    monkeypatch.setattr(separation_api, "get_project_store", lambda: store)
    monkeypatch.setattr(separation_api, "get_job_manager", lambda: manager)
    client = TestClient(create_app())
    yield client, store, manager
    manager.shutdown()


def _make_project(store: ProjectStore):
    p = store.create(title="Song", source_filename="song.wav", source_suffix=".wav")
    store.asset_path(p.id, p.sourcePath).write_bytes(b"RIFF0000WAVE")
    return p


def test_start_separation_returns_job(ctx):
    client, store, _ = ctx
    p = _make_project(store)
    r = client.post(f"/api/projects/{p.id}/separate", json={"mode": "four_stem"})
    assert r.status_code == 202
    body = r.json()
    assert body["projectId"] == p.id
    assert body["status"] in ("queued", "running")


def test_start_separation_unknown_project_404(ctx):
    client, _, _ = ctx
    r = client.post(
        "/api/projects/123e4567-e89b-12d3-a456-426614174000/separate",
        json={"mode": "four_stem"},
    )
    assert r.status_code == 404


def test_duplicate_separation_409(ctx):
    client, store, _ = ctx
    p = _make_project(store)
    r1 = client.post(f"/api/projects/{p.id}/separate", json={"mode": "four_stem"})
    assert r1.status_code == 202
    r2 = client.post(f"/api/projects/{p.id}/separate", json={"mode": "four_stem"})
    assert r2.status_code == 409


def test_get_and_cancel_job(ctx):
    client, store, manager = ctx
    p = _make_project(store)
    job_id = client.post(f"/api/projects/{p.id}/separate", json={"mode": "four_stem"}).json()["id"]

    r = client.get(f"/api/jobs/{job_id}")
    assert r.status_code == 200

    rc = client.post(f"/api/jobs/{job_id}/cancel")
    assert rc.status_code == 200

    job = manager.get(job_id)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and not manager.is_terminal(job):
        time.sleep(0.02)
    assert job.status.value == "cancelled"


def test_get_unknown_job_404(ctx):
    client, _, _ = ctx
    r = client.get("/api/jobs/does-not-exist")
    assert r.status_code == 404


def test_retry_failed_project(ctx):
    client, store, manager = ctx
    from app.schemas.project import ProjectStatus, SeparationMode

    p = _make_project(store)
    p.status = ProjectStatus.failed
    p.separationMode = SeparationMode.four_stem
    p.error = "boom"
    store.save(p)

    r = client.post(f"/api/projects/{p.id}/retry", json={})
    assert r.status_code == 202
    body = r.json()
    assert body["projectId"] == p.id
    assert body["mode"] == "four_stem"  # reused the project's mode


def test_retry_unknown_project_404(ctx):
    client, _, _ = ctx
    r = client.post(
        "/api/projects/123e4567-e89b-12d3-a456-426614174000/retry", json={}
    )
    assert r.status_code == 404


def test_retry_missing_source_400(ctx):
    client, store, _ = ctx
    from app.schemas.project import ProjectStatus, SeparationMode

    p = store.create(title="NoSrc", source_filename="x.wav", source_suffix=".wav")
    # No source file written.
    p.status = ProjectStatus.failed
    p.separationMode = SeparationMode.four_stem
    store.save(p)
    r = client.post(f"/api/projects/{p.id}/retry", json={})
    assert r.status_code == 400


def test_sse_events_stream_to_completion(ctx):
    client, store, manager = ctx
    p = _make_project(store)
    job_id = client.post(f"/api/projects/{p.id}/separate", json={"mode": "two_stem"}).json()["id"]

    # Consume the SSE stream; it ends when the job hits a terminal state.
    with client.stream("GET", f"/api/jobs/{job_id}/events") as resp:
        assert resp.status_code == 200
        saw_done = False
        for line in resp.iter_lines():
            if line and "terminal" in line and "true" in line:
                saw_done = True
                break
    assert saw_done
    assert manager.get(job_id).status.value == "complete"
