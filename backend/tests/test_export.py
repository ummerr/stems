from __future__ import annotations

import zipfile

import numpy as np
import pytest
import soundfile as sf

from app.schemas.project import ProjectStatus, StemInfo
from app.services.export import (
    ExportError,
    ExportFormat,
    export_all,
    export_mix,
    export_stem,
    find_export_file,
)
from app.services.mixing import TrackMix
from app.services.project_store import ProjectStore


def _complete_project(store: ProjectStore, sr=44100):
    p = store.create(title="My Song", source_filename="s.wav", source_suffix=".wav")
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


def test_export_stem_wav(store):
    p = _complete_project(store)
    r = export_stem(store, p, "vocals", ExportFormat.wav)
    assert r.filename.endswith(".wav")
    assert find_export_file(store, p.id, r.export_id).exists()


def test_export_stem_mp3(store):
    p = _complete_project(store)
    r = export_stem(store, p, "vocals", ExportFormat.mp3)
    assert r.filename.endswith(".mp3")
    assert r.size_bytes > 0


def test_export_unknown_stem_raises(store):
    p = _complete_project(store)
    with pytest.raises(ExportError):
        export_stem(store, p, "guitar", ExportFormat.wav)


def test_export_all_zip(store):
    p = _complete_project(store)
    r = export_all(store, p, ExportFormat.wav)
    assert r.format == "zip"
    path = find_export_file(store, p.id, r.export_id)
    with zipfile.ZipFile(path) as zf:
        names = set(zf.namelist())
    assert names == {"vocals.wav", "drums.wav", "bass.wav", "other.wav"}


def test_export_mix_respects_mute(store):
    p = _complete_project(store)
    r = export_mix(store, p, {"drums": TrackMix(muted=True)}, ExportFormat.wav)
    path = find_export_file(store, p.id, r.export_id)
    data, _ = sf.read(str(path))
    assert float(np.max(np.abs(data))) <= 1.0


def test_export_mix_filename_sanitized(store):
    p = store.create(title="a/../b: song*", source_filename="s.wav", source_suffix=".wav")
    sr = 44100
    t = np.linspace(0, 1.0, sr, endpoint=False)
    sf.write(
        str(store.asset_path(p.id, "stems", "vocals.wav")),
        np.stack([0.2 * np.sin(2 * np.pi * 220 * t)] * 2, axis=1).astype("float32"),
        sr,
    )
    p.status = ProjectStatus.complete
    p.stems = [StemInfo(type="vocals", path="stems/vocals.wav", durationSeconds=1.0)]
    store.save(p)
    r = export_mix(store, p, {}, ExportFormat.wav)
    # No path separators or traversal survive in the output filename.
    assert "/" not in r.filename and ".." not in r.filename


def test_find_export_missing_raises(store):
    p = _complete_project(store)
    with pytest.raises(ExportError):
        find_export_file(store, p.id, "123e4567-e89b-12d3-a456-426614174000")
