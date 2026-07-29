"""Export orchestration: single stem, all-stems ZIP, and rendered mix.

Each export gets its own ``exports/<export_id>/`` directory holding a single
output file, so a later GET can serve it by id without a separate registry.
Plain WAV is written directly; every other format — and any filtered WAV —
goes through ffmpeg (argument array, never a shell string). Streaming the
download is handled by the route layer.

Post-processing (loudness normalization, fades) applies to the mix export
only: stem and ZIP exports stay faithful copies of what Demucs produced.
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
from app.services.dependency_check import encoder_available, filter_available
from app.services.ffmpeg_filters import (
    fade_filters,
    loudnorm_apply_filter,
    loudnorm_measure_filter,
    parse_loudnorm_json,
    tempo_pitch_filters,
)
from app.services.mixing import TrackMix, render_mix, write_wav
from app.services.project_store import ProjectStore
from app.utils.paths import new_project_id, sanitize_filename

logger = get_logger(__name__)


class ExportFormat(str, Enum):
    wav = "wav"
    mp3 = "mp3"
    flac = "flac"
    ogg = "ogg"  # Opus in an Ogg container; brew ffmpeg ships libopus, not libvorbis
    m4a = "m4a"


class QualityPreset(str, Enum):
    standard = "standard"
    high = "high"
    max = "max"


@dataclass
class ExportOptions:
    """Encoding quality plus mix-only post-processing switches."""

    quality: QualityPreset = QualityPreset.standard
    loudness_normalize: bool = False
    loudness_target_lufs: float = -14.0
    fade_in_seconds: float = 0.0
    fade_out_seconds: float = 0.0
    tempo: float = 1.0  # speed factor, pitch preserved
    pitch_semitones: float = 0.0  # pitch shift, duration preserved

    def wants_post_processing(self) -> bool:
        return (
            self.loudness_normalize
            or self.fade_in_seconds > 0
            or self.fade_out_seconds > 0
            or abs(self.tempo - 1.0) > 1e-6
            or abs(self.pitch_semitones) > 1e-6
        )


# Codec arguments per format and preset. "standard" for MP3 reproduces the
# pre-options default (-q:a 2) so old clients get byte-identical behavior.
_CODEC_ARGS: dict[ExportFormat, dict[QualityPreset, list[str]]] = {
    ExportFormat.mp3: {
        QualityPreset.standard: ["-codec:a", "libmp3lame", "-q:a", "2"],
        QualityPreset.high: ["-codec:a", "libmp3lame", "-q:a", "0"],
        QualityPreset.max: ["-codec:a", "libmp3lame", "-b:a", "320k"],
    },
    ExportFormat.flac: {p: ["-codec:a", "flac"] for p in QualityPreset},  # lossless
    ExportFormat.ogg: {
        QualityPreset.standard: ["-codec:a", "libopus", "-b:a", "128k"],
        QualityPreset.high: ["-codec:a", "libopus", "-b:a", "192k"],
        QualityPreset.max: ["-codec:a", "libopus", "-b:a", "256k"],
    },
    ExportFormat.m4a: {
        QualityPreset.standard: ["-codec:a", "aac", "-b:a", "160k"],
        QualityPreset.high: ["-codec:a", "aac", "-b:a", "224k"],
        QualityPreset.max: ["-codec:a", "aac", "-b:a", "256k"],
    },
}

# The encoder each compressed format needs, for a friendly error when a
# non-Homebrew ffmpeg build lacks one.
_REQUIRED_ENCODER: dict[ExportFormat, str] = {
    ExportFormat.mp3: "libmp3lame",
    ExportFormat.ogg: "libopus",
    ExportFormat.m4a: "aac",
    ExportFormat.flac: "flac",
}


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
    store: ProjectStore,
    project: Project,
    stem_type: str,
    fmt: ExportFormat,
    quality: QualityPreset = QualityPreset.standard,
) -> ExportResult:
    stem = _find_stem(project, stem_type)
    src = store.asset_path(project.id, stem.path)
    if not src.exists():
        raise ExportError(f"Stem '{stem_type}' file is missing.")

    export_id, export_dir = _new_export_dir(store, project.id)
    base = sanitize_filename(f"{project.title} - {stem_type}")
    out = export_dir / f"{base}.{fmt.value}"
    _encode(src, out, fmt, quality)
    return _result(export_id, out, fmt)


def export_all(
    store: ProjectStore,
    project: Project,
    fmt: ExportFormat,
    quality: QualityPreset = QualityPreset.standard,
) -> ExportResult:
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
            _encode(src, member, fmt, quality)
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
    options: ExportOptions | None = None,
) -> ExportResult:
    options = options or ExportOptions()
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

    if fmt is ExportFormat.wav and not options.wants_post_processing():
        out = export_dir / f"{base}.wav"
        write_wav(mix, out)
        return _result(export_id, out, fmt)

    duration_s = mix.samples.shape[0] / mix.sample_rate
    with tempfile.TemporaryDirectory() as tmp:
        wav_tmp = Path(tmp) / "mix.wav"
        write_wav(mix, wav_tmp)

        # Order matters: fades are placed against the duration the user heard,
        # then time/pitch stretch, then loudnorm measures the final signal.
        filters = fade_filters(options.fade_in_seconds, options.fade_out_seconds, duration_s)
        filters += tempo_pitch_filters(
            options.tempo,
            options.pitch_semitones,
            mix.sample_rate,
            use_rubberband=filter_available("rubberband"),
        )
        output_args: list[str] = []
        if options.loudness_normalize:
            measured = _measure_loudnorm(wav_tmp, filters, options.loudness_target_lufs)
            filters = [*filters, loudnorm_apply_filter(options.loudness_target_lufs, measured)]
            # loudnorm resamples to 192 kHz internally; pin the original rate.
            output_args = ["-ar", str(mix.sample_rate)]

        out = export_dir / f"{base}.{fmt.value}"
        _encode(wav_tmp, out, fmt, options.quality, audio_filters=filters, output_args=output_args)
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


def _encode(
    src: Path,
    out: Path,
    fmt: ExportFormat,
    quality: QualityPreset = QualityPreset.standard,
    audio_filters: list[str] | None = None,
    output_args: list[str] | None = None,
) -> None:
    filter_args = ["-af", ",".join(audio_filters)] if audio_filters else []
    extra = output_args or []

    if fmt is ExportFormat.wav:
        if not filter_args and not extra and src.suffix.lower() == ".wav":
            # Source stems are already WAV; a copy preserves them losslessly.
            shutil.copyfile(src, out)
            return
        _run_ffmpeg(["-i", str(src), *filter_args, "-codec:a", "pcm_s16le", *extra, str(out)])
        return

    encoder = _REQUIRED_ENCODER[fmt]
    if not encoder_available(encoder):
        raise ExportError(
            f"This ffmpeg build lacks the '{encoder}' encoder needed for "
            f"{fmt.value.upper()}. Install ffmpeg via Homebrew (brew install ffmpeg)."
        )
    codec = list(_CODEC_ARGS[fmt][quality])
    if fmt is ExportFormat.m4a:
        codec += ["-movflags", "+faststart"]
    _run_ffmpeg(["-i", str(src), *filter_args, *codec, *extra, str(out)])


def _measure_loudnorm(src: Path, pre_filters: list[str], target_lufs: float) -> dict | None:
    """First loudnorm pass: analyse the (faded) mix, returning measured stats.

    Must run at info verbosity — loudnorm prints its JSON to stderr at info
    level, so the usual ``-v error`` would silence it entirely.
    """
    chain = [*pre_filters, loudnorm_measure_filter(target_lufs)]
    proc = _run_ffmpeg(
        ["-i", str(src), "-af", ",".join(chain), "-f", "null", "-"], verbosity="info"
    )
    measured = parse_loudnorm_json(proc.stderr)
    if measured is None:
        logger.warning(
            "loudnorm measure pass produced no parseable stats; "
            "falling back to single-pass normalization"
        )
    return measured


def _run_ffmpeg(args: list[str], verbosity: str = "error") -> subprocess.CompletedProcess:
    cmd = ["ffmpeg", "-y", "-hide_banner", "-nostats", "-v", verbosity, *args]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=300, check=False)
    except FileNotFoundError as exc:
        raise ExportError("ffmpeg not found — cannot encode export") from exc
    except subprocess.TimeoutExpired as exc:
        raise ExportError("Encoding timed out") from exc
    if result.returncode != 0:
        raise ExportError(result.stderr.strip() or "ffmpeg failed to encode the export")
    return result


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
