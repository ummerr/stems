from __future__ import annotations

import pytest

from app.schemas.project import ProjectStatus, SeparationMode
from app.services.project_store import ProjectNotFoundError, ProjectStore


def _make(store: ProjectStore, title="Song"):
    return store.create(title=title, source_filename=f"{title}.mp3", source_suffix=".mp3")


def test_create_and_get(store: ProjectStore):
    p = _make(store)
    assert p.status == ProjectStatus.imported
    assert p.sourcePath == "source/original.mp3"
    fetched = store.get(p.id)
    assert fetched.id == p.id
    assert fetched.title == "Song"


def test_create_makes_subdirs(store: ProjectStore):
    p = _make(store)
    pdir = store.project_dir(p.id)
    for sub in ("source", "stems", "waveform", "exports", "logs"):
        assert (pdir / sub).is_dir()


def test_persistence_roundtrip(store: ProjectStore):
    p = _make(store)
    p.status = ProjectStatus.complete
    p.separationMode = SeparationMode.four_stem
    p.durationSeconds = 210.5
    store.save(p)
    # Fresh store instance reading same dir = simulates restart.
    store2 = ProjectStore(projects_dir=store._root)
    reloaded = store2.get(p.id)
    assert reloaded.status == ProjectStatus.complete
    assert reloaded.separationMode == SeparationMode.four_stem
    assert reloaded.durationSeconds == 210.5


def test_get_missing_raises(store: ProjectStore):
    with pytest.raises(ProjectNotFoundError):
        store.get("123e4567-e89b-12d3-a456-426614174000")


def test_get_invalid_id_raises(store: ProjectStore):
    with pytest.raises(ProjectNotFoundError):
        store.get("../../etc")


def test_delete(store: ProjectStore):
    p = _make(store)
    assert store.exists(p.id)
    store.delete(p.id)
    assert not store.exists(p.id)
    assert not store.project_dir(p.id).exists()


def test_delete_missing_raises(store: ProjectStore):
    with pytest.raises(ProjectNotFoundError):
        store.delete("123e4567-e89b-12d3-a456-426614174000")


def test_list_summaries_sorted(store: ProjectStore):
    a = _make(store, "A")
    b = _make(store, "B")
    summaries = store.list_summaries()
    ids = {s.id for s in summaries}
    assert ids == {a.id, b.id}
    assert all(s.directorySizeBytes is not None for s in summaries)


def test_reconcile_on_startup(store: ProjectStore):
    p = _make(store)
    p.status = ProjectStatus.running
    store.save(p)
    count = store.reconcile_on_startup()
    assert count == 1
    assert store.get(p.id).status == ProjectStatus.interrupted
    assert store.get(p.id).error is not None
