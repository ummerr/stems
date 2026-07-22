from __future__ import annotations

from pathlib import Path

import pytest

from app.schemas.project import SeparationMode
from app.services.reveal import RevealError, reveal_path
from app.services.settings_store import SettingsStore, UserSettings


@pytest.fixture
def settings_store(tmp_path, monkeypatch):
    # Point config at an isolated data dir so cache clearing is contained.
    import app.core.config as config
    import app.services.reveal as reveal
    import app.services.settings_store as ss

    s = config.Settings(data_dir=tmp_path / "data")
    s.ensure_dirs()
    monkeypatch.setattr(config, "get_settings", lambda: s)
    monkeypatch.setattr(ss, "get_settings", lambda: s)
    monkeypatch.setattr(reveal, "get_settings", lambda: s)
    return SettingsStore(data_dir=s.data_dir), s


def test_defaults_when_no_file(settings_store):
    store, _ = settings_store
    loaded = store.load()
    assert loaded.defaultSeparationMode == SeparationMode.four_stem
    assert loaded.maxConcurrentJobs == 1


def test_save_and_reload(settings_store):
    store, _ = settings_store
    store.save(
        UserSettings(
            defaultSeparationMode=SeparationMode.two_stem,
            defaultExportFormat="mp3",
            copySourceIntoProject=False,
            maxConcurrentJobs=2,
        )
    )
    reloaded = SettingsStore(data_dir=store._data_dir).load()
    assert reloaded.defaultSeparationMode == SeparationMode.two_stem
    assert reloaded.defaultExportFormat == "mp3"
    assert reloaded.maxConcurrentJobs == 2


def test_info_includes_paths(settings_store):
    store, s = settings_store
    info = store.info()
    assert info.dataDirectory == str(s.data_dir)
    assert info.projectStorageDirectory == str(s.projects_dir)


def test_clear_cache_removes_waveforms(settings_store):
    store, s = settings_store
    # Create a project with a waveform cache + a stem that must survive.
    proj = s.projects_dir / "123e4567-e89b-12d3-a456-426614174000"
    (proj / "waveform").mkdir(parents=True)
    (proj / "stems").mkdir(parents=True)
    (proj / "waveform" / "vocals.json").write_text("[1,2,3]")
    (proj / "stems" / "vocals.wav").write_bytes(b"RIFF")
    (s.cache_dir / "blob.bin").write_bytes(b"x" * 1000)

    freed = store.clear_cache()
    assert freed > 0
    assert not (proj / "waveform" / "vocals.json").exists()
    assert (proj / "stems" / "vocals.wav").exists()  # stems preserved
    assert not (s.cache_dir / "blob.bin").exists()


def test_reveal_rejects_outside_data_dir(settings_store):
    _, s = settings_store
    with pytest.raises(RevealError):
        reveal_path(Path("/etc"))


def test_reveal_rejects_missing_path(settings_store):
    _, s = settings_store
    with pytest.raises(RevealError):
        reveal_path(s.data_dir / "does-not-exist")
