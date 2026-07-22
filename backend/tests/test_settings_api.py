from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

import app.api.settings as settings_api
from app.main import create_app
from app.services.settings_store import SettingsStore


@pytest.fixture
def client(tmp_path, monkeypatch):
    import app.core.config as config

    s = config.Settings(data_dir=tmp_path / "data")
    s.ensure_dirs()
    monkeypatch.setattr(config, "get_settings", lambda: s)
    import app.services.settings_store as ss

    monkeypatch.setattr(ss, "get_settings", lambda: s)
    store = SettingsStore(data_dir=s.data_dir)
    monkeypatch.setattr(settings_api, "get_settings_store", lambda: store)
    return TestClient(create_app())


def test_get_settings(client):
    r = client.get("/api/settings")
    assert r.status_code == 200
    body = r.json()
    assert body["defaultSeparationMode"] == "four_stem"
    assert "dataDirectory" in body


def test_update_settings(client):
    r = client.put(
        "/api/settings",
        json={
            "defaultSeparationMode": "two_stem",
            "defaultExportFormat": "mp3",
            "copySourceIntoProject": False,
            "maxConcurrentJobs": 2,
        },
    )
    assert r.status_code == 200
    assert r.json()["defaultSeparationMode"] == "two_stem"
    # Persisted across requests.
    assert client.get("/api/settings").json()["maxConcurrentJobs"] == 2


def test_update_settings_validates_range(client):
    r = client.put(
        "/api/settings",
        json={
            "defaultSeparationMode": "four_stem",
            "defaultExportFormat": "wav",
            "copySourceIntoProject": True,
            "maxConcurrentJobs": 99,
        },
    )
    assert r.status_code == 422  # exceeds max


def test_clear_cache(client):
    r = client.post("/api/settings/clear-cache")
    assert r.status_code == 200
    assert "freedBytes" in r.json()
