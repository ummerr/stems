"""Pure unit tests for filter-chain building and ffmpeg stderr parsing.

Nothing here runs ffmpeg — canned strings stand in for its output.
"""

from __future__ import annotations

import pytest

from app.services.export import _CODEC_ARGS, ExportFormat, ExportOptions, QualityPreset
from app.services.ffmpeg_filters import (
    atempo_chain,
    fade_filters,
    loudnorm_apply_filter,
    loudnorm_measure_filter,
    parse_loudnorm_json,
    tempo_pitch_filters,
)

# Trimmed real output of a loudnorm print_format=json measure pass.
MEASURE_STDERR = """\
[Parsed_loudnorm_0 @ 0x600000d1c000]
{
\t"input_i" : "-27.61",
\t"input_tp" : "-14.46",
\t"input_lra" : "2.30",
\t"input_thresh" : "-37.85",
\t"output_i" : "-14.03",
\t"output_tp" : "-1.62",
\t"output_lra" : "2.30",
\t"output_thresh" : "-24.26",
\t"normalization_type" : "dynamic",
\t"target_offset" : "0.03"
}
"""


def test_fade_filters_both_ends():
    chain = fade_filters(1.5, 2.0, 60.0)
    assert chain == ["afade=t=in:st=0:d=1.5", "afade=t=out:st=58:d=2"]


def test_fade_filters_none_requested():
    assert fade_filters(0.0, 0.0, 60.0) == []


def test_fade_out_never_starts_negative():
    chain = fade_filters(0.0, 10.0, 4.0)
    assert chain == ["afade=t=out:st=0:d=10"]


def test_loudnorm_measure_filter_shape():
    f = loudnorm_measure_filter(-14.0)
    assert f.startswith("loudnorm=I=-14:TP=-1:LRA=11")
    assert "print_format=json" in f


def test_parse_loudnorm_json_extracts_block():
    measured = parse_loudnorm_json(MEASURE_STDERR)
    assert measured is not None
    assert measured["input_i"] == "-27.61"
    assert measured["target_offset"] == "0.03"


def test_parse_loudnorm_json_rejects_garbage():
    assert parse_loudnorm_json("no json here") is None
    assert parse_loudnorm_json('{"unrelated": 1}') is None
    assert parse_loudnorm_json("") is None


def test_loudnorm_apply_uses_measured_linear():
    measured = parse_loudnorm_json(MEASURE_STDERR)
    f = loudnorm_apply_filter(-14.0, measured)
    assert "measured_I=-27.61" in f
    assert "linear=true" in f


def test_loudnorm_apply_falls_back_to_single_pass():
    f = loudnorm_apply_filter(-14.0, None)
    assert f == "loudnorm=I=-14:TP=-1:LRA=11"


@pytest.mark.parametrize("fmt", [f for f in ExportFormat if f is not ExportFormat.wav])
def test_codec_args_cover_every_preset(fmt):
    for preset in QualityPreset:
        args = _CODEC_ARGS[fmt][preset]
        assert "-codec:a" in args


def test_mp3_standard_matches_legacy_default():
    # Old clients sent no options; standard must reproduce the historical -q:a 2.
    assert _CODEC_ARGS[ExportFormat.mp3][QualityPreset.standard][-2:] == ["-q:a", "2"]


def test_options_post_processing_detection():
    assert not ExportOptions().wants_post_processing()
    assert ExportOptions(loudness_normalize=True).wants_post_processing()
    assert ExportOptions(fade_in_seconds=0.5).wants_post_processing()
    assert ExportOptions(fade_out_seconds=3.0).wants_post_processing()
    assert ExportOptions(tempo=1.25).wants_post_processing()
    assert ExportOptions(pitch_semitones=-3).wants_post_processing()


@pytest.mark.parametrize("factor", [0.25, 0.4, 0.5, 0.75, 1.0, 1.5, 2.0, 3.7, 4.0])
def test_atempo_chain_decomposition(factor):
    chain = atempo_chain(factor)
    product = 1.0
    for entry in chain:
        value = float(entry.split("=")[1])
        assert 0.5 <= value <= 2.0
        product *= value
    assert product == pytest.approx(factor, rel=1e-4)


def test_atempo_chain_identity_is_empty():
    assert atempo_chain(1.0) == []


def test_tempo_pitch_filters_tempo_only():
    assert tempo_pitch_filters(1.5, 0.0, 44100) == ["atempo=1.5"]


def test_tempo_pitch_filters_pitch_only_preserves_duration():
    # +12 semitones: asetrate doubles pitch and speed; atempo 0.5 restores it.
    chain = tempo_pitch_filters(1.0, 12.0, 44100)
    assert chain == ["asetrate=88200", "aresample=44100", "atempo=0.5"]


def test_tempo_pitch_filters_combined():
    # tempo 2.0 with +12 semitones: asetrate already doubles speed, so no
    # atempo stage is needed at all.
    chain = tempo_pitch_filters(2.0, 12.0, 44100)
    assert chain == ["asetrate=88200", "aresample=44100"]


def test_tempo_pitch_filters_rubberband_path():
    chain = tempo_pitch_filters(1.5, -5.0, 44100, use_rubberband=True)
    assert len(chain) == 1
    assert chain[0].startswith("rubberband=tempo=1.5:pitch=0.7")


def test_tempo_pitch_filters_identity_is_empty():
    assert tempo_pitch_filters(1.0, 0.0, 44100) == []
