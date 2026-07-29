"""Builders and parsers for the ffmpeg audio filter chains used by exports.

Everything here is pure string work — no subprocesses — so it can be unit
tested without ffmpeg installed. The export service composes these into
``-af`` arguments and runs them through its own ffmpeg wrapper.
"""

from __future__ import annotations

import json

# EBU R128 defaults shared by the measure and apply passes. The true-peak
# ceiling and loudness-range target follow common streaming-master practice.
LOUDNORM_TRUE_PEAK_DB = -1.0
LOUDNORM_RANGE_LU = 11.0

_MEASURED_KEYS = ("input_i", "input_tp", "input_lra", "input_thresh", "target_offset")


def fade_filters(fade_in_s: float, fade_out_s: float, duration_s: float) -> list[str]:
    """afade entries for the requested fades, positioned against the source
    duration. An empty list means no fades were requested."""
    filters: list[str] = []
    if fade_in_s > 0:
        filters.append(f"afade=t=in:st=0:d={fade_in_s:g}")
    if fade_out_s > 0:
        start = max(0.0, duration_s - fade_out_s)
        filters.append(f"afade=t=out:st={start:g}:d={fade_out_s:g}")
    return filters


def atempo_chain(factor: float) -> list[str]:
    """Decompose a tempo factor into atempo stages within [0.5, 2.0].

    atempo accepts a wider range, but audio quality degrades outside that
    band; chaining keeps every stage in the high-quality window while the
    product still equals the requested factor.
    """
    if abs(factor - 1.0) < 1e-6:
        return []
    parts: list[float] = []
    while factor < 0.5:
        parts.append(0.5)
        factor /= 0.5
    while factor > 2.0:
        parts.append(2.0)
        factor /= 2.0
    parts.append(factor)
    return [f"atempo={f:.6g}" for f in parts if abs(f - 1.0) > 1e-6]


def tempo_pitch_filters(
    tempo: float, semitones: float, sample_rate: int, use_rubberband: bool = False
) -> list[str]:
    """Change speed without pitch (atempo) and/or pitch without speed.

    The asetrate trick raises pitch *and* speed by ``ratio``; a compensating
    ``atempo = tempo / ratio`` restores the intended tempo, so one pass covers
    both knobs. When ffmpeg was built with rubberband, that filter does the
    same job with better transient quality.
    """
    if abs(tempo - 1.0) < 1e-6 and abs(semitones) < 1e-6:
        return []
    ratio = 2 ** (semitones / 12)
    if use_rubberband:
        return [f"rubberband=tempo={tempo:.6g}:pitch={ratio:.6g}"]
    if abs(semitones) < 1e-6:
        return atempo_chain(tempo)
    return [
        f"asetrate={round(sample_rate * ratio)}",
        f"aresample={sample_rate}",
        *atempo_chain(tempo / ratio),
    ]


def loudnorm_measure_filter(target_lufs: float) -> str:
    """First pass: analyse only, printing measured stats as JSON to stderr.

    ffmpeg emits that JSON at *info* log level — running this with the usual
    ``-v error`` silences it and the parse below gets nothing.
    """
    return (
        f"loudnorm=I={target_lufs:g}:TP={LOUDNORM_TRUE_PEAK_DB:g}"
        f":LRA={LOUDNORM_RANGE_LU:g}:print_format=json"
    )


def loudnorm_apply_filter(target_lufs: float, measured: dict | None) -> str:
    """Second pass. With measured stats we get linear (constant-gain)
    normalization, which preserves fades and dynamics; without them we fall
    back to single-pass dynamic mode rather than failing the export."""
    base = f"loudnorm=I={target_lufs:g}:TP={LOUDNORM_TRUE_PEAK_DB:g}:LRA={LOUDNORM_RANGE_LU:g}"
    if not measured:
        return base
    return base + (
        f":measured_I={measured['input_i']}"
        f":measured_TP={measured['input_tp']}"
        f":measured_LRA={measured['input_lra']}"
        f":measured_thresh={measured['input_thresh']}"
        f":offset={measured['target_offset']}"
        ":linear=true"
    )


def parse_loudnorm_json(stderr: str) -> dict | None:
    """Extract the measured-stats JSON block loudnorm prints at the end of the
    measure pass. Returns None if it's absent or malformed."""
    start = stderr.rfind("{")
    end = stderr.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        data = json.loads(stderr[start : end + 1])
    except ValueError:
        return None
    if not isinstance(data, dict) or any(k not in data for k in _MEASURED_KEYS):
        return None
    return data
