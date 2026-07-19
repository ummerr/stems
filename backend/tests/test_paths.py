from __future__ import annotations

import pytest

from app.utils.paths import (
    UnsafePathError,
    is_valid_project_id,
    resolve_within,
    sanitize_filename,
)


def test_valid_project_id():
    assert is_valid_project_id("123e4567-e89b-12d3-a456-426614174000")
    assert not is_valid_project_id("../etc")
    assert not is_valid_project_id("not-a-uuid")
    assert not is_valid_project_id("")


def test_resolve_within_allows_nested(tmp_path):
    root = tmp_path / "proj"
    root.mkdir()
    p = resolve_within(root, "stems", "vocals.wav")
    assert str(p).startswith(str(root.resolve()))


def test_resolve_within_blocks_traversal(tmp_path):
    root = tmp_path / "proj"
    root.mkdir()
    with pytest.raises(UnsafePathError):
        resolve_within(root, "..", "secret.txt")
    with pytest.raises(UnsafePathError):
        resolve_within(root, "../../etc/passwd")


def test_sanitize_filename():
    assert sanitize_filename("my song.wav") == "my song.wav"
    assert sanitize_filename("../../etc/passwd") == "passwd"
    assert sanitize_filename("a/b/c.mp3") == "c.mp3"
    assert sanitize_filename("..") == "export"
    assert sanitize_filename("") == "export"
    assert "/" not in sanitize_filename("evil/../name")
    # long names are truncated
    assert len(sanitize_filename("x" * 500)) <= 120
