"""Path-safety and filename-sanitization helpers.

Security (spec §17):
- Project IDs are validated as UUIDs before touching the filesystem.
- All asset access is resolved backend-side and confined to the project root;
  path traversal (``..``) can never escape the data directory.
- Export filenames are sanitized so a user-supplied title can't write outside
  the export dir or inject shell/path metacharacters.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path


class UnsafePathError(ValueError):
    """Raised when a resolved path escapes its allowed root."""


def is_valid_project_id(project_id: str) -> bool:
    """A project ID must be a canonical UUID string."""
    try:
        uuid.UUID(str(project_id))
        return True
    except (ValueError, AttributeError, TypeError):
        return False


def new_project_id() -> str:
    return str(uuid.uuid4())


def resolve_within(root: Path, *parts: str) -> Path:
    """Join ``parts`` under ``root`` and guarantee the result stays inside root.

    Raises UnsafePathError if the resolved path would escape ``root`` — this is
    the single choke point that defeats ``../`` traversal in asset identifiers.
    """
    root = root.resolve()
    candidate = root.joinpath(*parts).resolve()
    if root != candidate and root not in candidate.parents:
        raise UnsafePathError(f"path escapes project root: {candidate}")
    return candidate


_SAFE_CHARS = re.compile(r"[^A-Za-z0-9._ -]+")
_MULTI_DOT = re.compile(r"\.{2,}")


def sanitize_filename(name: str, default: str = "export") -> str:
    """Reduce an arbitrary string to a safe single-path-segment filename.

    Strips directory separators, collapses ``..``, removes control/metacharacters,
    and trims length. Never returns an empty string.
    """
    # Keep only the final path segment; drop any directory components.
    name = Path(str(name)).name
    name = _MULTI_DOT.sub(".", name)
    name = _SAFE_CHARS.sub("_", name).strip(" .")
    name = name[:120]
    return name or default
