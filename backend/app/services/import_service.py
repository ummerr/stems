"""Import orchestration: take an uploaded audio file and create a project.

Streams the upload to the project's source directory, probes it with ffprobe,
and records the metadata on the project. If the file is not readable audio the
half-created project is rolled back so it never appears in history.
"""

from __future__ import annotations

from pathlib import Path
from typing import BinaryIO

from app.core.logging_config import get_logger
from app.schemas.project import Project, ProjectStatus
from app.services import audio_metadata
from app.services.project_store import ProjectStore

logger = get_logger(__name__)

# Guard against absurd uploads filling the disk (spec §12 disk-space concern).
MAX_UPLOAD_BYTES = 1_500_000_000  # 1.5 GB


class ImportError_(ValueError):
    """Import failed for a reason worth showing the user."""


def import_audio(
    store: ProjectStore,
    *,
    filename: str,
    stream: BinaryIO,
) -> Project:
    if not audio_metadata.is_supported_extension(filename):
        raise ImportError_(
            f"Unsupported file type '{Path(filename).suffix}'. "
            "Supported: MP3, WAV, M4A, FLAC, AIFF."
        )

    title = Path(filename).stem
    suffix = Path(filename).suffix
    project = store.create(title=title, source_filename=filename, source_suffix=suffix)
    dest = store.asset_path(project.id, project.sourcePath)

    try:
        _stream_to_file(stream, dest)
        meta = audio_metadata.probe(dest)
    except Exception as exc:
        # Roll back — never leave a broken project in history.
        logger.warning("import failed for %s, rolling back: %s", filename, exc)
        try:
            store.delete(project.id)
        except Exception:
            pass
        if isinstance(exc, audio_metadata.UnreadableAudioError):
            raise ImportError_(
                "That file could not be read as audio. It may be corrupt or "
                "an unsupported codec."
            ) from exc
        raise

    project.durationSeconds = meta.durationSeconds
    project.sampleRate = meta.sampleRate
    project.channels = meta.channels
    project.sizeBytes = meta.sizeBytes
    project.format = meta.format
    project.status = ProjectStatus.imported
    store.save(project)
    logger.info("imported %s -> project %s (%.1fs)", filename, project.id,
                meta.durationSeconds or 0.0)
    return project


def _stream_to_file(stream: BinaryIO, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    written = 0
    with dest.open("wb") as out:
        while True:
            chunk = stream.read(1024 * 1024)
            if not chunk:
                break
            written += len(chunk)
            if written > MAX_UPLOAD_BYTES:
                out.close()
                dest.unlink(missing_ok=True)
                raise ImportError_("File is too large to import (over 1.5 GB).")
            out.write(chunk)
    if written == 0:
        raise ImportError_("The uploaded file was empty.")
