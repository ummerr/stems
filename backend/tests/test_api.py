from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient

import app.api.projects as projects_api
from app.main import create_app
from app.services.project_store import ProjectStore


@pytest.fixture
def client(tmp_path, monkeypatch):
    store = ProjectStore(projects_dir=tmp_path / "projects")
    # Point the API's project store at the isolated temp store.
    monkeypatch.setattr(projects_api, "get_project_store", lambda: store)
    return TestClient(create_app())


def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert "demucsAvailable" in body and "ffmpegAvailable" in body


def test_list_projects_empty(client):
    r = client.get("/api/projects")
    assert r.status_code == 200
    assert r.json() == []


def test_import_rejects_unsupported_type(client):
    files = {"file": ("notes.txt", io.BytesIO(b"hello"), "text/plain")}
    r = client.post("/api/projects/import", files=files)
    assert r.status_code == 400
    assert "Unsupported" in r.json()["detail"]["message"]


def test_get_missing_project_404(client):
    r = client.get("/api/projects/123e4567-e89b-12d3-a456-426614174000")
    assert r.status_code == 404


def test_delete_missing_project_404(client):
    r = client.delete("/api/projects/123e4567-e89b-12d3-a456-426614174000")
    assert r.status_code == 404
