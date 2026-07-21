from __future__ import annotations

import numpy as np
import pytest
import soundfile as sf

from app.services.mixing import MixingError, TrackMix, render_mix


def _write(path, freq, seconds=1.0, sr=44100, amp=0.3, channels=2):
    t = np.linspace(0, seconds, int(seconds * sr), endpoint=False)
    mono = amp * np.sin(2 * np.pi * freq * t)
    data = np.stack([mono] * channels, axis=1).astype("float32")
    sf.write(str(path), data, sr)
    return str(path)


def _stems(tmp_path):
    return {
        "vocals": _write(tmp_path / "vocals.wav", 220),
        "drums": _write(tmp_path / "drums.wav", 330),
        "bass": _write(tmp_path / "bass.wav", 110),
        "other": _write(tmp_path / "other.wav", 440),
    }


def test_render_mix_sums_stems(tmp_path):
    stems = _stems(tmp_path)
    mix = render_mix(stems, {})
    assert mix.sample_rate == 44100
    assert mix.samples.shape[1] == 2
    assert mix.samples.dtype == np.float32


def test_muted_stem_excluded(tmp_path):
    stems = _stems(tmp_path)
    muted = {n: TrackMix(muted=True) for n in ("drums", "bass", "other")}
    only_vocals = render_mix(stems, muted)
    ref = render_mix({"vocals": stems["vocals"]}, {})
    # Muting the other three should equal a vocals-only mix.
    np.testing.assert_allclose(only_vocals.samples, ref.samples, atol=1e-6)


def test_gain_applied(tmp_path):
    stems = {"vocals": _write(tmp_path / "vocals.wav", 220, amp=0.3)}
    full = render_mix(stems, {})
    half = render_mix(stems, {"vocals": TrackMix(gain=0.5)})
    np.testing.assert_allclose(half.samples, full.samples * 0.5, atol=1e-6)


def test_clip_prevention(tmp_path):
    # Four loud stems summed would exceed 1.0; render must rescale.
    stems = {n: _write(tmp_path / f"{n}.wav", 220, amp=0.9) for n in ["a", "b", "c", "d"]}
    mix = render_mix(stems, {})
    assert float(np.max(np.abs(mix.samples))) <= 1.0 + 1e-6


def test_all_muted_raises(tmp_path):
    stems = _stems(tmp_path)
    with pytest.raises(MixingError):
        render_mix(stems, {n: TrackMix(muted=True) for n in stems})


def test_differing_lengths_pad(tmp_path):
    stems = {
        "short": _write(tmp_path / "short.wav", 220, seconds=0.5),
        "long": _write(tmp_path / "long.wav", 330, seconds=1.0),
    }
    mix = render_mix(stems, {})
    # Result length matches the longer stem.
    assert mix.samples.shape[0] == 44100
