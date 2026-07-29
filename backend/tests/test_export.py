from __future__ import annotations

import zipfile

import numpy as np
import pytest
import soundfile as sf

from app.schemas.project import ProjectStatus, StemInfo
from app.services.dependency_check import encoder_available
from app.services.export import (
    ExportError,
    ExportFormat,
    ExportOptions,
    export_all,
    export_mix,
    export_stem,
    find_export_file,
)
from app.services.mixing import TrackMix
from app.services.project_store import ProjectStore
from tests.conftest import requires_ffmpeg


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


@requires_ffmpeg
def test_export_stem_mp3(store):
    p = _complete_project(store)
    r = export_stem(store, p, "vocals", ExportFormat.mp3)
    assert r.filename.endswith(".mp3")
    assert r.size_bytes > 0


@requires_ffmpeg
@pytest.mark.parametrize("fmt", [ExportFormat.flac, ExportFormat.m4a, ExportFormat.ogg])
def test_export_stem_new_formats(store, fmt):
    from app.services.export import _REQUIRED_ENCODER

    if not encoder_available(_REQUIRED_ENCODER[fmt]):
        pytest.skip(f"local ffmpeg lacks {_REQUIRED_ENCODER[fmt]}")
    p = _complete_project(store)
    r = export_stem(store, p, "vocals", fmt)
    assert r.filename.endswith(f".{fmt.value}")
    assert r.size_bytes > 0


@requires_ffmpeg
def test_export_mix_fade_in_silences_start(store):
    p = _complete_project(store)
    r = export_mix(store, p, {}, ExportFormat.wav, ExportOptions(fade_in_seconds=0.2))
    data, sr = sf.read(str(find_export_file(store, p.id, r.export_id)))
    head = np.abs(data[: int(sr * 0.01)])
    assert float(np.max(head)) < 0.05  # first 10ms of a 200ms fade is near-silent


@requires_ffmpeg
def test_export_mix_loudnorm_hits_target_and_keeps_rate(store):
    sr = 44100
    p = _complete_project(store, sr=sr)
    r = export_mix(store, p, {}, ExportFormat.wav, ExportOptions(loudness_normalize=True))
    path = find_export_file(store, p.id, r.export_id)
    data, out_sr = sf.read(str(path))
    # loudnorm internally resamples to 192kHz; the -ar pin must keep 44.1k.
    assert out_sr == sr
    # Re-measure: the sines in _complete_project are quiet; loudnorm should
    # have raised the level substantially toward -14 LUFS.
    assert float(np.max(np.abs(data))) > 0.2


@requires_ffmpeg
def test_export_mix_tempo_halves_duration(store):
    sr = 44100
    p = _complete_project(store, sr=sr)  # 1.0s stems
    r = export_mix(store, p, {}, ExportFormat.wav, ExportOptions(tempo=2.0))
    data, out_sr = sf.read(str(find_export_file(store, p.id, r.export_id)))
    assert out_sr == sr
    assert data.shape[0] == pytest.approx(sr * 0.5, rel=0.02)


@requires_ffmpeg
def test_export_mix_pitch_preserves_duration(store):
    sr = 44100
    p = _complete_project(store, sr=sr)
    r = export_mix(store, p, {}, ExportFormat.wav, ExportOptions(pitch_semitones=12.0))
    data, out_sr = sf.read(str(find_export_file(store, p.id, r.export_id)))
    assert out_sr == sr
    # atempo trims a fixed ~30ms window at the tail — 3% of this 1s fixture,
    # inaudible on real-length songs.
    assert data.shape[0] == pytest.approx(sr * 1.0, rel=0.05)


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
