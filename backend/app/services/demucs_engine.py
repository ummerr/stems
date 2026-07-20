"""Demucs-backed implementation of the SeparationEngine Protocol.

All Demucs-specific knowledge lives here (spec: "Keep Demucs-specific logic
isolated"). Demucs is run as a controlled subprocess with an argument array —
never an interpolated shell string — and its full stdout/stderr is streamed to
the per-job ``separation.log`` so a failure is always diagnosable.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

from app.core.logging_config import get_logger
from app.schemas.project import STEM_TYPES, SeparationMode
from app.services.separation import (
    CancellationToken,
    ProgressCallback,
    SeparationCancelled,
    SeparationError,
    SeparationResult,
)

logger = get_logger(__name__)

DEFAULT_MODEL = "htdemucs"

# Demucs' native stem name for the "everything but vocals" track in two-stem mode.
_TWO_STEM_OTHER_SRC = "no_vocals"
_TWO_STEM_OTHER_DST = "instrumental"


def _select_device() -> str:
    """Prefer Apple-Silicon MPS when present, else CPU.

    We pair this with PYTORCH_ENABLE_MPS_FALLBACK=1 on the subprocess so any op
    Demucs uses that MPS doesn't support falls back to CPU instead of crashing.
    """
    try:
        import torch

        if torch.backends.mps.is_available():
            return "mps"
        if torch.cuda.is_available():
            return "cuda"
    except Exception:
        pass
    return "cpu"


class DemucsSeparationEngine:
    def __init__(self, model: str = DEFAULT_MODEL, device: str | None = None) -> None:
        self.model = model
        self.device = device  # None => auto-select per run

    def separate(
        self,
        input_path: str,
        output_directory: str,
        mode: str,
        progress_callback: ProgressCallback,
        cancellation_token: CancellationToken,
        log_path: str | None = None,
    ) -> SeparationResult:
        device = self.device or _select_device()
        try:
            return self._run(
                input_path, output_directory, mode, progress_callback,
                cancellation_token, log_path, device,
            )
        except SeparationError:
            # Automatic one-shot fallback: an MPS run that failed for a non-cancel
            # reason often succeeds on CPU. Retry once, transparently.
            if device == "mps" and not cancellation_token.is_cancelled():
                logger.warning("MPS separation failed; retrying on CPU")
                progress_callback("loading_model", "Retrying on CPU…")
                return self._run(
                    input_path, output_directory, mode, progress_callback,
                    cancellation_token, log_path, "cpu",
                )
            raise

    def _run(
        self,
        input_path: str,
        output_directory: str,
        mode: str,
        progress_callback: ProgressCallback,
        cancellation_token: CancellationToken,
        log_path: str | None,
        device: str,
    ) -> SeparationResult:
        cancellation_token.raise_if_cancelled()
        sep_mode = SeparationMode(mode)
        out_root = Path(output_directory)
        out_root.mkdir(parents=True, exist_ok=True)

        # Demucs writes into <tmp>/<model>/<stem>.wav; keep it isolated so a
        # cancelled/failed run leaves no half-written stems in the project.
        tmp_out = out_root / ".demucs_tmp"
        if tmp_out.exists():
            shutil.rmtree(tmp_out, ignore_errors=True)
        tmp_out.mkdir(parents=True, exist_ok=True)

        cmd = [
            sys.executable, "-m", "demucs",
            "-n", self.model,
            "-d", device,
            "-o", str(tmp_out),
            "--filename", "{stem}.{ext}",
        ]
        if sep_mode is SeparationMode.two_stem:
            cmd += ["--two-stems", "vocals"]
        cmd.append(str(input_path))

        env = dict(os.environ)
        env["PYTORCH_ENABLE_MPS_FALLBACK"] = "1"

        progress_callback("loading_model", f"Loading separation model ({device})…")

        log_file = open(log_path, "a", encoding="utf-8") if log_path else None
        if log_file:
            log_file.write(f"\n$ {' '.join(cmd)}\n")
            log_file.flush()

        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
                env=env,
                start_new_session=True,  # own process group => killable as a unit
            )
        except FileNotFoundError as exc:
            if log_file:
                log_file.close()
            raise SeparationError("Could not launch Demucs (is it installed?)") from exc

        cancellation_token.bind_process(proc.pid)
        seen_separating = False
        try:
            assert proc.stdout is not None
            for raw in proc.stdout:
                if log_file:
                    log_file.write(raw)
                    log_file.flush()
                line = raw.strip()
                if not line:
                    continue
                lower = line.lower()
                if not seen_separating and ("%|" in line or "separating" in lower):
                    seen_separating = True
                    progress_callback("separating", "Separating stems…")
                elif "downloading" in lower:
                    progress_callback("loading_model", "Downloading model weights…")
        finally:
            proc.wait()
            cancellation_token.unbind_process()
            if log_file:
                log_file.flush()
                log_file.close()

        if cancellation_token.is_cancelled():
            shutil.rmtree(tmp_out, ignore_errors=True)
            raise SeparationCancelled()

        if proc.returncode != 0:
            shutil.rmtree(tmp_out, ignore_errors=True)
            raise SeparationError(
                f"Demucs exited with code {proc.returncode}. See separation.log for details."
            )

        # Collect + rename stems into the project stems dir.
        progress_callback("writing", "Writing audio files…")
        result = self._collect_stems(tmp_out, out_root, sep_mode)
        shutil.rmtree(tmp_out, ignore_errors=True)
        return result

    def _collect_stems(
        self, tmp_out: Path, out_root: Path, mode: SeparationMode
    ) -> SeparationResult:
        model_dir = tmp_out / self.model
        if not model_dir.is_dir():
            # Some models nest differently; fall back to the first subdir with wavs.
            candidates = [p for p in tmp_out.glob("*") if p.is_dir()]
            model_dir = candidates[0] if candidates else tmp_out

        expected = STEM_TYPES[mode]
        stem_paths: dict[str, str] = {}
        for stem in expected:
            src_name = _TWO_STEM_OTHER_SRC if stem == _TWO_STEM_OTHER_DST else stem
            src = model_dir / f"{src_name}.wav"
            if not src.exists():
                raise SeparationError(
                    f"Expected stem '{stem}' was not produced by Demucs."
                )
            dst = out_root / f"{stem}.wav"
            shutil.move(str(src), str(dst))
            stem_paths[stem] = str(dst)

        return SeparationResult(stem_paths=stem_paths)


def wait_for_pid_exit(pid: int, timeout: float = 5.0) -> bool:
    """Poll until a pid is gone or timeout elapses. Used by cancellation escalation."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        except PermissionError:
            return True
        time.sleep(0.1)
    return False
