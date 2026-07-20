from __future__ import annotations

import struct
import wave

import pytest
from fastapi.testclient import TestClient

import app.api.audio as audio_api
from app.main import create_app
from app.schemas.project import ProjectStatus, StemInfo
from app.services.project_store import ProjectStore


def _write_wav(path, seconds=1.0, sample_rate=8000):
    frames = int(seconds * sample_rate)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(struct.pack(f"<{frames}h", *([1000] * frames)))


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    store = ProjectStore(projects_dir=tmp_path / "projects")
    monkeypatch.setattr(audio_api, "get_project_store", lambda: store)
    client = TestClient(create_app())
    return client, store


def _complete_project(store: ProjectStore):
    p = store.create(title="T", source_filename="t.wav", source_suffix=".wav")
    _write_wav(store.asset_path(p.id, p.sourcePath), seconds=2.0)
    _write_wav(store.asset_path(p.id, "stems", "vocals.wav"), seconds=2.0)
    p.status = ProjectStatus.complete
    p.stems = [StemInfo(type="vocals", path="stems/vocals.wav", durationSeconds=2.0)]
    store.save(p)
    return p


def test_serve_stem_supports_range(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.get(
        f"/api/projects/{p.id}/audio/stems/vocals", headers={"Range": "bytes=0-99"}
    )
    assert r.status_code == 206
    assert r.headers.get("accept-ranges") == "bytes"
    assert len(r.content) == 100


def test_serve_original(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.get(f"/api/projects/{p.id}/audio/original")
    assert r.status_code == 200


def test_unknown_stem_404(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.get(f"/api/projects/{p.id}/audio/stems/guitar")
    assert r.status_code == 404


def test_missing_stem_file_404(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.get(f"/api/projects/{p.id}/audio/stems/drums")
    assert r.status_code == 404


def test_waveform_endpoint(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.get(f"/api/projects/{p.id}/waveforms/vocals")
    assert r.status_code == 200
    body = r.json()
    assert body["length"] > 0 and len(body["peaks"]) == body["length"]


def test_waveform_unknown_track_404(ctx):
    client, store = ctx
    p = _complete_project(store)
    r = client.get(f"/api/projects/{p.id}/waveforms/guitar")
    assert r.status_code == 404
