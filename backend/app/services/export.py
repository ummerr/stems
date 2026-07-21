"""Export orchestration: single stem, all-stems ZIP, and rendered mix.

Each export gets its own ``exports/<export_id>/`` directory holding a single
output file, so a later GET can serve it by id without a separate registry.
WAV is written directly; MP3 is encoded with ffmpeg (argument array, never a
shell string). Streaming the download is handled by the route layer.
"""

from __future__ import annotations

import shutil
import subprocess
import tempfile
import zipfile
from dataclasses import dataclass
from enum import Enum
from pathlib import Path

from app.core.logging_config import get_logger
from app.schemas.project import Project
from app.services.mixing import TrackMix, render_mix, write_wav
from app.services.project_store import ProjectStore
from app.utils.paths import new_project_id, sanitize_filename

logger = get_logger(__name__)


class ExportFormat(str, Enum):
    wav = "wav"
    mp3 = "mp3"


class ExportError(Exception):
    pass


@dataclass
class ExportResult:
    export_id: str
    filename: str
    path: str
    size_bytes: int
    format: str


def export_stem(
    store: ProjectStore, project: Project, stem_type: str, fmt: ExportFormat
) -> ExportResult:
    stem = _find_stem(project, stem_type)
    src = store.asset_path(project.id, stem.path)
    if not src.exists():
        raise ExportError(f"Stem '{stem_type}' file is missing.")

    export_id, export_dir = _new_export_dir(store, project.id)
    base = sanitize_filename(f"{project.title} - {stem_type}")
    out = export_dir / f"{base}.{fmt.value}"
    _encode(src, out, fmt)
    return _result(export_id, out, fmt)


def export_all(store: ProjectStore, project: Project, fmt: ExportFormat) -> ExportResult:
    if not project.stems:
        raise ExportError("This project has no stems to export.")

    export_id, export_dir = _new_export_dir(store, project.id)
    zip_name = sanitize_filename(f"{project.title} - stems") + ".zip"
    zip_path = export_dir / zip_name

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        member_paths: list[Path] = []
        for stem in project.stems:
            src = store.asset_path(project.id, stem.path)
            if not src.exists():
                continue
            member = tmp_dir / f"{sanitize_filename(stem.type)}.{fmt.value}"
            _encode(src, member, fmt)
            member_paths.append(member)
        if not member_paths:
            raise ExportError("No stem files were available to export.")
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            for member in member_paths:
                zf.write(member, arcname=member.name)

    return _result(export_id, zip_path, ExportFormat.wav, override_format="zip")


def export_mix(
    store: ProjectStore,
    project: Project,
    tracks: dict[str, TrackMix],
    fmt: ExportFormat,
) -> ExportResult:
    stem_paths = {
        stem.type: str(store.asset_path(project.id, stem.path))
        for stem in project.stems
        if store.asset_path(project.id, stem.path).exists()
    }
    if not stem_paths:
        raise ExportError("This project has no stem files to mix.")

    mix = render_mix(stem_paths, tracks)

    export_id, export_dir = _new_export_dir(store, project.id)
    base = sanitize_filename(f"{project.title} - mix")

    if fmt is ExportFormat.wav:
        out = export_dir / f"{base}.wav"
        write_wav(mix, out)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            wav_tmp = Path(tmp) / "mix.wav"
            write_wav(mix, wav_tmp)
            out = export_dir / f"{base}.mp3"
            _encode(wav_tmp, out, fmt)
    return _result(export_id, out, fmt)


# --- Export retrieval -----------------------------------------------------
def find_export_file(store: ProjectStore, project_id: str, export_id: str) -> Path:
    """Resolve the single file inside exports/<export_id>/, path-safety enforced."""
    export_dir = store.asset_path(project_id, "exports", export_id)
    if not export_dir.is_dir():
        raise ExportError("Export not found.")
    files = [p for p in export_dir.iterdir() if p.is_file()]
    if not files:
        raise ExportError("Export not found.")
    return files[0]


# --- Internals ------------------------------------------------------------
def _new_export_dir(store: ProjectStore, project_id: str) -> tuple[str, Path]:
    export_id = new_project_id()
    export_dir = store.asset_path(project_id, "exports", export_id)
    export_dir.mkdir(parents=True, exist_ok=True)
    return export_id, export_dir


def _encode(src: Path, out: Path, fmt: ExportFormat) -> None:
    if fmt is ExportFormat.wav:
        # Source stems are already WAV; a copy preserves them losslessly.
        if src.suffix.lower() == ".wav":
            shutil.copyfile(src, out)
        else:
            _run_ffmpeg(["-i", str(src), str(out)])
        return
    # MP3 via libmp3lame, high-quality VBR.
    _run_ffmpeg(["-i", str(src), "-codec:a", "libmp3lame", "-q:a", "2", str(out)])


def _run_ffmpeg(args: list[str]) -> None:
    cmd = ["ffmpeg", "-y", "-v", "error", *args]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=300, check=False)
    except FileNotFoundError as exc:
        raise ExportError("ffmpeg not found — cannot encode export") from exc
    except subprocess.TimeoutExpired as exc:
        raise ExportError("Encoding timed out") from exc
    if result.returncode != 0:
        raise ExportError(result.stderr.strip() or "ffmpeg failed to encode the export")


def _find_stem(project: Project, stem_type: str):
    for stem in project.stems:
        if stem.type == stem_type:
            return stem
    raise ExportError(f"Unknown stem '{stem_type}' for this project.")


def _result(
    export_id: str, path: Path, fmt: ExportFormat, override_format: str | None = None
) -> ExportResult:
    return ExportResult(
        export_id=export_id,
        filename=path.name,
        path=str(path),
        size_bytes=path.stat().st_size,
        format=override_format or fmt.value,
    )
