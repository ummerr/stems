from __future__ import annotations

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

import app.api.exports as exports_api
from app.main import create_app
from app.schemas.project import ProjectStatus, StemInfo
from app.services.project_store import ProjectStore


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    store = ProjectStore(projects_dir=tmp_path / "projects")
    monkeypatch.setattr(exports_api, "get_project_store", lambda: store)
    return TestClient(create_app()), store


def _complete_project(store: ProjectStore, sr=44100):
    p = store.create(title="Song", source_filename="s.wav", source_suffix=".wav")
    for i, name in enumerate(["vocals", "drums", "bass", "other"]):
        t = np.linspace(0, 1.0, sr, endpoint=False)
        data = np.stack([0.2 * np.sin(2 * np.pi * (220 + i * 100) * t)] * 2, axis=1)
        sf.write(str(store.asset_path(p.id, "stems", f"{name}.wav")), data.astype("float32"), sr)
    p.status = ProjectStatus.complete
    p.stems = [
        StemInfo(type=n, path=f"stems/{n}.wav", durationSeconds=1.0)
        for n in ["vocals", "drums", "bass", "other"]
    ]
    store.save(p)
    return p


def test_export_stem_then_download(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.post(f"/api/projects/{p.id}/exports/stem", json={"stem": "vocals", "format": "wav"})
    assert r.status_code == 200
    body = r.json()
    assert body["filename"].endswith(".wav")

    dl = client.get(body["downloadUrl"])
    assert dl.status_code == 200
    assert dl.headers["content-disposition"].startswith("attachment")
    assert len(dl.content) > 0


def test_export_mix_with_tracks(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.post(
        f"/api/projects/{p.id}/exports/mix",
        json={
            "format": "wav",
            "tracks": {
                "vocals": {"gain": 0.8, "muted": False},
                "drums": {"gain": 1.0, "muted": True},
            },
        },
    )
    assert r.status_code == 200
    assert client.get(r.json()["downloadUrl"]).status_code == 200


def test_export_mix_all_muted_400(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.post(
        f"/api/projects/{p.id}/exports/mix",
        json={"format": "wav", "tracks": {n: {"gain": 1, "muted": True} for n in
              ["vocals", "drums", "bass", "other"]}},
    )
    assert r.status_code == 400


def test_export_all_zip_download(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.post(f"/api/projects/{p.id}/exports/all", json={"format": "wav"})
    assert r.status_code == 200
    assert r.json()["format"] == "zip"
    assert client.get(r.json()["downloadUrl"]).status_code == 200


def test_download_unknown_export_404(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.get(f"/api/projects/{p.id}/exports/123e4567-e89b-12d3-a456-426614174000")
    assert r.status_code == 404


def test_export_unknown_project_404(ctx):
    client, _ = ctx
    r = client.post(
        "/api/projects/123e4567-e89b-12d3-a456-426614174000/exports/all",
        json={"format": "wav"},
    )
    assert r.status_code == 404


def test_export_accepts_options_and_rejects_bad_values(ctx):
    client, store = ctx
    p = _complete_project(store)

    r = client.post(
        f"/api/projects/{p.id}/exports/mix",
        json={
            "format": "wav",
            "tracks": {},
            "options": {"quality": "high", "fadeInSeconds": 1.0},
        },
    )
    assert r.status_code == 200

    r = client.post(
        f"/api/projects/{p.id}/exports/mix",
        json={"format": "wav", "tracks": {}, "options": {"loudnessTargetLufs": 5}},
    )
    assert r.status_code == 422
