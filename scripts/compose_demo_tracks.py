"""Compose three original demo tracks as true 4-stem multitracks.

Each track is synthesized from scratch with numpy — drums, bass, harmony
("other") and a formant-synth voice ("vocals") are rendered as separate stems,
and the "original" is their exact sum. That makes them perfect showcase
material for the Stems mixer: solo/mute behaves exactly like a flawless
separation, and everything is original so it can ship publicly.

Writes real backend-shaped projects into data/projects/<uuid>/ so the normal
build_demo.sh pipeline (waveform + analysis + mp3 packaging) applies.

Run with the backend venv python (needs numpy + soundfile; ffmpeg on PATH).
"""

from __future__ import annotations

import json
import subprocess
import sys
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
ROOT = Path(__file__).resolve()
# Allow running from anywhere; the repo root is passed as argv[1].
REPO = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()
RNG = np.random.default_rng(20260729)


# --- Small DSP toolkit ------------------------------------------------------

def tsec(n: int) -> np.ndarray:
    return np.arange(n) / SR


def env_perc(n: int, attack: float, tau: float) -> np.ndarray:
    """Percussive envelope: linear attack then exponential decay."""
    t = tsec(n)
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-np.maximum(t - attack, 0) / tau)


def env_sustain(n: int, attack: float, release: float, level: float = 1.0) -> np.ndarray:
    """Sustained envelope: linear attack, flat, linear release at the end."""
    t = tsec(n)
    dur = n / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    r = np.clip((dur - t) / max(release, 1e-4), 0, 1)
    return level * np.minimum(a, r)


def phase_from_freq(freq: np.ndarray | float, n: int) -> np.ndarray:
    f = np.full(n, freq, dtype=np.float64) if np.isscalar(freq) else freq
    return 2 * np.pi * np.cumsum(f) / SR


def saw_add(freq: np.ndarray | float, n: int, top_hz: float = 12000.0,
            rolloff: float = 1.0) -> np.ndarray:
    """Band-limited sawtooth by additive synthesis (no aliasing)."""
    f0 = float(np.min(freq)) if not np.isscalar(freq) else float(freq)
    nharm = max(1, min(48, int(top_hz / max(f0, 20.0))))
    ph = phase_from_freq(freq, n)
    out = np.zeros(n)
    for k in range(1, nharm + 1):
        out += np.sin(k * ph) / (k ** rolloff)
    return out * (2 / np.pi)


def tri_add(freq: np.ndarray | float, n: int, top_hz: float = 9000.0) -> np.ndarray:
    f0 = float(np.min(freq)) if not np.isscalar(freq) else float(freq)
    nharm = max(1, min(24, int(top_hz / max(f0, 20.0))))
    ph = phase_from_freq(freq, n)
    out = np.zeros(n)
    sign = 1.0
    k = 1
    while k <= nharm:
        out += sign * np.sin(k * ph) / (k * k)
        sign = -sign
        k += 2
    return out * (8 / np.pi ** 2)


def sine(freq: np.ndarray | float, n: int) -> np.ndarray:
    return np.sin(phase_from_freq(freq, n))


def _fft_apply(x: np.ndarray, mag) -> np.ndarray:
    X = np.fft.rfft(x)
    f = np.fft.rfftfreq(x.size, 1 / SR)
    return np.fft.irfft(X * mag(f), x.size)


def lp(x: np.ndarray, fc: float, order: int = 2) -> np.ndarray:
    return _fft_apply(x, lambda f: 1 / np.sqrt(1 + (f / fc) ** (2 * order)))


def hp(x: np.ndarray, fc: float, order: int = 2) -> np.ndarray:
    return _fft_apply(x, lambda f: 1 / np.sqrt(1 + (fc / np.maximum(f, 1e-9)) ** (2 * order)))


def bp_gauss(x: np.ndarray, fc: float, bw: float) -> np.ndarray:
    return _fft_apply(x, lambda f: np.exp(-0.5 * ((f - fc) / bw) ** 2))


def soft_clip(x: np.ndarray, drive: float = 1.0) -> np.ndarray:
    return np.tanh(x * drive) / np.tanh(drive)


# --- Chunked recursive effects (no scipy needed) ----------------------------

def _comb(x: np.ndarray, delay: int, feedback: float, damp: float) -> np.ndarray:
    y = np.zeros(x.size + delay)
    kernel = np.array([1 - damp, damp * 0.7, damp * 0.3])
    for start in range(0, x.size, delay):
        end = min(start + delay, x.size)
        fb = y[start:end]
        fb = np.convolve(fb, kernel, mode="same")
        y[start + delay:end + delay] = x[start:end] + feedback * fb
    return y[delay:delay + x.size]


COMB_DELAYS = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617]
ALLPASS_DELAYS = [556, 441, 341, 225]


def _allpass_simple(x: np.ndarray, delay: int, g: float = 0.5) -> np.ndarray:
    """y[n] = -g*x[n] + x[n-D] + g*y[n-D], computed in D-sized chunks."""
    n = x.size
    xpad = np.concatenate([np.zeros(delay), x])
    y = np.zeros(n + delay)
    for start in range(0, n, delay):
        end = min(start + delay, n)
        y[start + delay:end + delay] = (
            -g * x[start:end]
            + xpad[start:end]
            + g * y[start:end]
        )
    return y[delay:delay + n]


def reverb_channel(x: np.ndarray, room: float, damp: float, offset: int = 0) -> np.ndarray:
    wet = np.zeros_like(x)
    for d in COMB_DELAYS:
        wet += _comb(x, d + offset, room, damp)
    wet /= len(COMB_DELAYS)
    for d in ALLPASS_DELAYS:
        wet = _allpass_simple(wet, d + offset, 0.5)
    return wet


def reverb_st(L: np.ndarray, R: np.ndarray, mix: float = 0.25, room: float = 0.82,
              damp: float = 0.35) -> tuple[np.ndarray, np.ndarray]:
    inp = (L + R) * 0.5
    wl = reverb_channel(inp, room, damp, 0)
    wr = reverb_channel(inp, room, damp, 23)
    return L + mix * wl, R + mix * wr


def delay_fx(x: np.ndarray, time_s: float, feedback: float = 0.35) -> np.ndarray:
    """Feedback delay tail (wet only — first echo lands at `time_s`)."""
    d = int(time_s * SR)
    y = np.zeros(x.size + d)
    for start in range(0, x.size, d):
        end = min(start + d, x.size)
        y[start + d:end + d] = x[start:end] + feedback * y[start:end]
    return y[: x.size] * feedback


def chorus_st(x: np.ndarray, rate: float = 0.7, depth_ms: float = 5.0,
              mix: float = 0.45) -> tuple[np.ndarray, np.ndarray]:
    n = x.size
    t = tsec(n)
    base = 0.012 * SR
    depth = depth_ms / 1000 * SR
    idx = np.arange(n)
    dl = idx - (base + depth * (0.5 + 0.5 * np.sin(2 * np.pi * rate * t)))
    dr = idx - (base + depth * (0.5 + 0.5 * np.sin(2 * np.pi * rate * t + np.pi / 2)))
    vl = np.interp(np.clip(dl, 0, n - 1), idx, x)
    vr = np.interp(np.clip(dr, 0, n - 1), idx, x)
    return x + mix * vl, x + mix * vr


# --- Notes ------------------------------------------------------------------

def m2f(midi: float) -> float:
    return 440.0 * 2 ** ((midi - 69) / 12)


NAT_MINOR = [0, 2, 3, 5, 7, 8, 10]
MAJOR = [0, 2, 4, 5, 7, 9, 11]


def deg(root_midi: int, scale: list[int], degree: int) -> int:
    """Scale degree (0-based, negative/octave-crossing OK) to midi."""
    octave, step = divmod(degree, len(scale))
    return root_midi + 12 * octave + scale[step]


class StereoBuf:
    def __init__(self, n: int):
        self.L = np.zeros(n)
        self.R = np.zeros(n)
        self.n = n

    def add(self, start_s: float, mono: np.ndarray, pan: float = 0.0, gain: float = 1.0):
        i0 = int(start_s * SR)
        if i0 >= self.n or i0 < 0:
            return
        seg = mono[: self.n - i0]
        theta = (pan + 1) * np.pi / 4
        self.L[i0:i0 + seg.size] += seg * gain * np.cos(theta)
        self.R[i0:i0 + seg.size] += seg * gain * np.sin(theta)

    def add_st(self, start_s: float, left: np.ndarray, right: np.ndarray, gain: float = 1.0):
        i0 = int(start_s * SR)
        if i0 >= self.n:
            return
        sl = left[: self.n - i0]
        sr = right[: self.n - i0]
        self.L[i0:i0 + sl.size] += sl * gain
        self.R[i0:i0 + sr.size] += sr * gain

    def stereo(self) -> np.ndarray:
        return np.stack([self.L, self.R], axis=1)


# --- Instruments ------------------------------------------------------------

def kick(dur: float = 0.4, f_hi: float = 150, f_lo: float = 46, punch: float = 1.0) -> np.ndarray:
    n = int(dur * SR)
    t = tsec(n)
    f = f_lo + (f_hi - f_lo) * np.exp(-t / 0.028)
    body = np.sin(phase_from_freq(f, n)) * env_perc(n, 0.001, 0.13)
    click = hp(RNG.standard_normal(n) * env_perc(n, 0.0005, 0.004), 1500) * 0.4 * punch
    return soft_clip(body * 1.15 + click, 1.3) * 0.95


def snare(dur: float = 0.28, tone: float = 185, noise_amt: float = 0.9) -> np.ndarray:
    n = int(dur * SR)
    body = sine(tone, n) * env_perc(n, 0.001, 0.05) * 0.6
    nz = RNG.standard_normal(n)
    nz = hp(nz, 900, 1) * env_perc(n, 0.0008, 0.09)
    return (body + noise_amt * nz * 0.7) * 0.9


def gated_snare(dur: float = 0.42, tone: float = 175) -> np.ndarray:
    """Big 80s snare: snare + burst of reverb-ish noise hard-gated."""
    n = int(dur * SR)
    base = snare(dur, tone, 1.0)
    wash = lp(hp(RNG.standard_normal(n), 500, 1), 6500, 1)
    gate = np.ones(n)
    tail = int(0.06 * SR)
    gate[-tail:] = np.linspace(1, 0, tail)
    hold = env_sustain(n, 0.002, 0.02)
    return (base + wash * 0.5 * hold) * gate * 0.9


def hat(dur: float = 0.05, bright: float = 8000) -> np.ndarray:
    n = int(dur * SR)
    return hp(RNG.standard_normal(n), bright, 2) * env_perc(n, 0.0005, dur / 3.2) * 0.5


def open_hat(dur: float = 0.32) -> np.ndarray:
    n = int(dur * SR)
    return hp(RNG.standard_normal(n), 7000, 2) * env_perc(n, 0.001, 0.11) * 0.45


def clap(dur: float = 0.3) -> np.ndarray:
    n = int(dur * SR)
    out = np.zeros(n)
    for off in (0.0, 0.011, 0.023):
        i = int(off * SR)
        m = int(0.012 * SR)
        out[i:i + m] += RNG.standard_normal(m) * np.exp(-np.arange(m) / (0.004 * SR))
    tail = RNG.standard_normal(n) * env_perc(n, 0.02, 0.06) * 0.5
    return bp_gauss(out + tail, 1500, 900) * 1.6


def shaker(dur: float = 0.09) -> np.ndarray:
    n = int(dur * SR)
    return bp_gauss(RNG.standard_normal(n), 6500, 2200) * env_perc(n, 0.012, 0.03) * 0.5


def tom(freq: float = 120, dur: float = 0.35) -> np.ndarray:
    n = int(dur * SR)
    t = tsec(n)
    f = freq * (1 + 0.6 * np.exp(-t / 0.04))
    return np.sin(phase_from_freq(f, n)) * env_perc(n, 0.002, 0.12) * 0.8


def pluck_bass(freq: float, dur: float, cutoff: float = 950, sub: float = 0.6) -> np.ndarray:
    n = int(dur * SR)
    body = lp(saw_add(freq, n, 6000), cutoff, 2)
    subosc = sine(freq / 2, n) * sub
    e = env_perc(n, 0.004, dur * 0.55)
    tail = env_sustain(n, 0.004, 0.03)
    return (body + subosc) * np.maximum(e, 0.25 * tail) * 0.9


def deep_bass(freq: float, dur: float) -> np.ndarray:
    n = int(dur * SR)
    x = sine(freq, n) + 0.35 * sine(freq * 2, n) + 0.12 * saw_add(freq, n, 1800)
    return soft_clip(x, 1.2) * env_sustain(n, 0.008, 0.05, 0.9)


def sub_bass(freq: float, dur: float) -> np.ndarray:
    n = int(dur * SR)
    x = tri_add(freq, n, 900) + 0.5 * sine(freq, n)
    return x * env_sustain(n, 0.02, 0.12, 0.8)


def supersaw_pad(midis: list[int], dur: float, cutoff: float = 2600,
                 attack: float = 0.4, release: float = 0.8) -> np.ndarray:
    n = int(dur * SR)
    out = np.zeros(n)
    for m in midis:
        f = m2f(m)
        for cents in (-9, -3, 4, 8):
            fr = f * 2 ** (cents / 1200)
            # top capped at 4.5k — the lowpass below eats everything higher anyway
            out += saw_add(fr, n, 4500) / (2.2 * len(midis))
    out = lp(out, cutoff, 1)
    return out * env_sustain(n, attack, release, 0.9)


def arp_pluck(freq: float, dur: float, cutoff: float = 3600) -> np.ndarray:
    n = int(dur * SR)
    x = saw_add(freq, n, 9000) + 0.4 * saw_add(freq * 1.005, n, 9000)
    return lp(x, cutoff, 2) * env_perc(n, 0.002, dur * 0.4) * 0.8


def epiano(midis: list[int], dur: float, bright: float = 2.4, humanize: float = 0.0) -> np.ndarray:
    """FM Rhodes-ish: 1:1 modulator with decaying index + tine partial."""
    n = int(dur * SR)
    out = np.zeros(n)
    t = tsec(n)
    for i, m in enumerate(midis):
        f = m2f(m) * 2 ** (RNG.uniform(-3, 3) / 1200)
        off = int((RNG.uniform(0, humanize)) * SR)
        idx = bright * np.exp(-t / 0.45)
        tone = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t))
        tine = 0.22 * np.sin(2 * np.pi * f * 4 * t) * np.exp(-t / 0.06)
        note = (tone + tine) * env_perc(n, 0.003, dur * 0.5) / max(len(midis) * 0.8, 1)
        if off > 0:
            note = np.concatenate([np.zeros(off), note[:-off]])
        out += note
    return out


def stab(midis: list[int], dur: float) -> np.ndarray:
    """House chord stab — bright epiano into a fast envelope."""
    x = epiano(midis, dur, bright=3.2)
    n = x.size
    return x * env_perc(n, 0.002, 0.22) * 1.4


def vinyl_crackle(n: int, density: float = 9.0, hiss: float = 0.0025) -> np.ndarray:
    out = RNG.standard_normal(n) * hiss
    n_pops = int(density * n / SR)
    pos = RNG.integers(0, n - 100, n_pops)
    amps = RNG.uniform(0.02, 0.14, n_pops) * RNG.choice([-1, 1], n_pops)
    for p, a in zip(pos, amps):
        m = int(RNG.uniform(0.0006, 0.002) * SR)
        out[p:p + m] += a * np.exp(-np.arange(m) / (0.0004 * SR))
    return lp(out, 7500, 1)


def tape_wobble(x: np.ndarray, rate: float = 0.5, depth_cents: float = 9.0) -> np.ndarray:
    n = x.size
    t = tsec(n)
    mod = 2 ** ((depth_cents * np.sin(2 * np.pi * rate * t)) / 1200)
    src_pos = np.cumsum(mod)
    src_pos *= (n - 1) / src_pos[-1]
    return np.interp(src_pos, np.arange(n), x)


# --- Formant voice ----------------------------------------------------------

FORMANTS: dict[str, list[tuple[float, float, float]]] = {
    "a": [(700, 110, 1.0), (1220, 130, 0.40), (2600, 170, 0.18)],
    "e": [(480, 95, 1.0), (1750, 140, 0.30), (2450, 160, 0.15)],
    "i": [(310, 75, 1.0), (2020, 150, 0.18), (2960, 180, 0.10)],
    "o": [(500, 95, 1.0), (850, 110, 0.32), (2500, 160, 0.07)],
    "u": [(370, 85, 1.0), (870, 110, 0.16), (2250, 150, 0.04)],
    "m": [(260, 55, 1.0), (900, 130, 0.05), (2200, 160, 0.02)],
}


def sing(midi_note: float, dur: float, vowel: str = "a", vib_cents: float = 16.0,
         attack: float = 0.06, release: float = 0.14) -> np.ndarray:
    n = int(dur * SR)
    t = tsec(n)
    f0 = m2f(midi_note)
    vib_ramp = np.clip((t - 0.18) / 0.35, 0, 1)
    drift_pts = RNG.uniform(-7, 7, 6)
    drift = np.interp(t, np.linspace(0, dur, 6), drift_pts)
    cents = vib_cents * np.sin(2 * np.pi * 5.4 * t) * vib_ramp + drift
    f = f0 * 2 ** (cents / 1200)
    src = saw_add(f, n, 4800, rolloff=1.15)
    out = np.zeros(n)
    for fc, bw, amp in FORMANTS[vowel]:
        out += bp_gauss(src, fc, bw) * amp
    breath = bp_gauss(RNG.standard_normal(n), 2600, 1600) * 0.012
    e = env_sustain(n, attack, release)
    x = (out * 1.9 + breath) * e
    peak = np.max(np.abs(x)) or 1.0
    return x / peak * 0.8


def sing_stack(buf: StereoBuf, start_s: float, midi_note: float, dur: float,
               vowel: str, gain: float = 1.0, harmony: float | None = None):
    """Lead + slightly detuned double L/R (+ optional harmony note)."""
    lead = sing(midi_note, dur, vowel)
    buf.add(start_s, lead, pan=0.0, gain=gain)
    dl = sing(midi_note + 0.06, dur, vowel)
    dr = sing(midi_note - 0.05, dur, vowel)
    buf.add(start_s, dl, pan=-0.55, gain=gain * 0.38)
    buf.add(start_s, dr, pan=0.55, gain=gain * 0.38)
    if harmony is not None:
        h = sing(harmony, dur, vowel)
        buf.add(start_s, h, pan=0.25, gain=gain * 0.45)


# --- Track assembly helpers -------------------------------------------------

def normalize_stems(stems: dict[str, np.ndarray], targets_db: dict[str, float]):
    """Scale each stem to a target RMS (over its active region)."""
    for name, x in stems.items():
        active = np.abs(x) > 1e-4
        if not active.any():
            continue
        rms = np.sqrt(np.mean(x[active] ** 2))
        want = 10 ** (targets_db[name] / 20)
        stems[name] = x * (want / max(rms, 1e-9))


def finalize(stems: dict[str, np.ndarray]) -> tuple[dict[str, np.ndarray], np.ndarray]:
    mix = sum(stems.values())
    peak = np.max(np.abs(mix))
    c = 0.891 / max(peak, 1e-9)  # -1 dBFS
    stems = {k: v * c for k, v in stems.items()}
    return stems, mix * c


# --- Track 1: Midnight Freeway (synthwave, 96 BPM, A minor) ----------------

def build_midnight_freeway() -> tuple[dict[str, np.ndarray], float]:
    bpm = 96.0
    beat = 60 / bpm
    bar = 4 * beat
    bars = 36
    total = bars * bar + 3.0
    n = int(total * SR)

    drums = StereoBuf(n)
    bass = StereoBuf(n)
    other = StereoBuf(n)
    vocals = StereoBuf(n)

    prog = [
        [57, 60, 64, 69],   # Am add octave
        [53, 57, 60, 65],   # F
        [55, 60, 64, 67],   # C
        [50, 55, 59, 62],   # G
    ]
    prog_roots = [45, 41, 48, 43]   # A2, F2, C3, G2

    def section(b: int) -> str:
        if b < 4: return "intro"
        if b < 12: return "verse"
        if b < 20: return "chorus"
        if b < 24: return "break"
        if b < 32: return "chorus2"
        return "outro"

    # Pads: every bar, chord of the cycle
    for b in range(bars):
        sec = section(b)
        chord = prog[b % 4]
        t0 = b * bar
        cutoff = {"intro": 1500, "verse": 2100, "chorus": 3000, "break": 1800,
                  "chorus2": 3000, "outro": 1400}[sec]
        pad = supersaw_pad(chord, bar * 1.05, cutoff=cutoff, attack=0.5, release=1.0)
        pl, pr = chorus_st(pad, 0.55, 5.0, 0.5)
        other.add_st(t0, pl, pr, gain=0.5 if sec in ("intro", "break", "outro") else 0.38)

    # Arp: 16ths on chord tones, skips intro's first 2 bars
    arp_pat = [0, 1, 2, 3, 2, 1, 3, 2, 0, 2, 1, 3, 2, 3, 1, 2]
    for b in range(bars):
        sec = section(b)
        if sec == "intro" and b < 2:
            continue
        chord = prog[b % 4]
        tones = chord + [chord[0] + 12, chord[1] + 12]
        for i in range(16):
            t0 = b * bar + i * beat / 4
            m = tones[arp_pat[i] % len(tones)] + 12
            vel = 0.55 + 0.35 * (i % 4 == 0) + RNG.uniform(-0.06, 0.06)
            note = arp_pluck(m2f(m), beat * 0.6,
                             cutoff=2400 if sec in ("intro", "break", "outro") else 4200)
            pan = 0.35 * np.sin(i * 0.9)
            other.add(t0, note, pan=pan, gain=0.30 * vel)
            other.add(t0 + beat * 0.75, note * 0.32, pan=-pan, gain=0.30 * vel)  # echo

    # Drums
    for b in range(bars):
        sec = section(b)
        if sec in ("intro", "break", "outro"):
            if sec == "break" and b == 23:  # fill into chorus2
                for i, f in enumerate((170, 140, 110, 95)):
                    drums.add(b * bar + (2 + i * 0.5) * beat, tom(f, 0.3),
                              pan=(i - 1.5) * 0.25, gain=0.8)
            continue
        t0 = b * bar
        for pos in (0, 2):
            drums.add(t0 + pos * beat, kick(0.4), gain=1.0)
        drums.add(t0 + 3.5 * beat, kick(0.3, punch=0.7), gain=0.7)
        for pos in (1, 3):
            drums.add(t0 + pos * beat, gated_snare(0.45), gain=0.9)
        for i in range(8):
            g = 0.5 + (0.2 if i % 2 == 0 else 0) + RNG.uniform(-0.05, 0.05)
            drums.add(t0 + i * beat / 2, hat(0.05), pan=0.3, gain=g * 0.5)
        if sec.startswith("chorus"):
            drums.add(t0 + 2.5 * beat, open_hat(), pan=-0.25, gain=0.4)
        if b % 8 == 7:  # turn-around fill
            drums.add(t0 + 3.25 * beat, snare(0.15), gain=0.5)
            drums.add(t0 + 3.75 * beat, snare(0.15), gain=0.6)

    # Bass: driving 8ths, root notes, octave on the 8th
    for b in range(bars):
        sec = section(b)
        if sec == "intro" and b < 2:
            continue
        r = prog_roots[b % 4]
        t0 = b * bar
        if sec in ("break", "outro", "intro"):
            bass.add(t0, sub_bass(m2f(r), bar * 0.95), gain=0.8)
            continue
        for i in range(8):
            m = r + (12 if i == 7 else 0)
            g = 1.0 if i % 2 == 0 else 0.85
            bass.add(t0 + i * beat / 2, pluck_bass(m2f(m), beat * 0.52), gain=0.85 * g)

    # Vocal phrases in choruses + break ooh's
    # Melody in A natural minor; phrase spans 4 bars, sung twice per chorus.
    phrase = [
        (0.0, 1.5, 76, "a", None),   # E5
        (1.5, 0.5, 72, "e", None),   # C5
        (2.0, 2.0, 74, "o", 69),     # D5 (+A4 harmony)
        (4.0, 1.0, 76, "a", None),
        (5.0, 1.0, 79, "e", 76),     # G5
        (6.0, 2.0, 76, "a", 72),
        (8.0, 1.5, 72, "o", None),
        (9.5, 0.5, 71, "e", None),   # B4
        (10.0, 2.0, 69, "a", 64),    # A4
        (12.0, 3.5, 71, "u", 67),    # B4 long
    ]
    for start_bar in (12, 24):
        base = start_bar * bar
        for (tb, db_, m, vw, h) in phrase:
            sing_stack(vocals, base + tb * beat, m - 12, db_ * beat * 0.98, vw,
                       gain=0.9, harmony=(h - 12) if h else None)
    # Break: low ooh pads
    for i, m in enumerate((57, 53, 55, 55)):
        sing_stack(vocals, (20 + i) * bar, m, bar * 0.9, "o", gain=0.55, harmony=m + 3)
    for i, m in enumerate((57, 53, 55, 55)):
        sing_stack(vocals, (32 + i) * bar, m, bar * 0.9, "u", gain=0.5)

    stems = {
        "drums": drums.stereo(), "bass": bass.stereo(),
        "other": other.stereo(), "vocals": vocals.stereo(),
    }
    # Space: reverb on vocals + other
    for name, (mix_amt, room) in {"vocals": (0.34, 0.86), "other": (0.22, 0.8)}.items():
        L, R = stems[name][:, 0], stems[name][:, 1]
        L, R = reverb_st(L, R, mix_amt, room)
        stems[name] = np.stack([L, R], axis=1)
    return stems, bpm


# --- Track 2: Chrome Tide (deep house, 122 BPM, F minor) --------------------

def build_chrome_tide() -> tuple[dict[str, np.ndarray], float]:
    bpm = 122.0
    beat = 60 / bpm
    bar = 4 * beat
    bars = 40
    total = bars * bar + 2.5
    n = int(total * SR)

    drums = StereoBuf(n)
    bass = StereoBuf(n)
    other = StereoBuf(n)
    vocals = StereoBuf(n)

    # Fm9 – Dbmaj7 – Abmaj7 – Ebmaj7 (1 bar each)
    prog = [
        [53, 56, 60, 63, 67],  # F Ab C Eb G
        [49, 53, 56, 60],      # Db F Ab C
        [56, 60, 63, 67],      # Ab C Eb G
        [51, 55, 58, 62],      # Eb G Bb D
    ]
    prog_roots = [41, 37, 44, 39]  # F2 Db2 Ab2 Eb2

    def section(b: int) -> str:
        if b < 4: return "intro"
        if b < 12: return "groove"
        if b < 20: return "vocal"
        if b < 28: return "break"
        if b < 36: return "drop"
        return "outro"

    beat_times = [b * bar + p * beat for b in range(bars) for p in range(4)
                  if section(b) not in ("break",)]

    # Drums: four-on-floor
    for b in range(bars):
        sec = section(b)
        t0 = b * bar
        if sec == "break":
            if b == 27:
                for i in range(8):  # snare roll into the drop
                    g = 0.3 + 0.6 * i / 8
                    drums.add(t0 + (2 + i * 0.25) * beat, snare(0.12), gain=g)
            continue
        for p in range(4):
            drums.add(t0 + p * beat, kick(0.34, 140, 44), gain=1.0)
        if sec != "intro":
            for p in (1, 3):
                drums.add(t0 + p * beat, clap(), pan=0.1, gain=0.55)
        for p in range(4):
            drums.add(t0 + (p + 0.5) * beat, open_hat(0.24), pan=-0.2, gain=0.4)
        for i in range(16):
            if i % 2 == 0:
                continue
            drums.add(t0 + i * beat / 4, shaker(), pan=0.35, gain=0.35 + RNG.uniform(-0.05, 0.08))

    # Bass: rolling octaves, ducked after each kick
    for b in range(bars):
        sec = section(b)
        if sec == "intro" and b < 2:
            continue
        r = prog_roots[b % 4]
        t0 = b * bar
        if sec == "break":
            bass.add(t0, sub_bass(m2f(r), bar), gain=0.7)
            continue
        pat = [0, 12, 0, 0, 12, 0, 12, 0]
        for i, off in enumerate(pat):
            g = 0.9 if off else 1.0
            bass.add(t0 + i * beat / 2, deep_bass(m2f(r + off), beat * 0.48), gain=0.8 * g)

    # Chord stabs on the offbeats + break pads
    stab_hits = [0.5, 1.75, 2.5, 3.75]
    for b in range(bars):
        sec = section(b)
        chord = prog[b % 4]
        t0 = b * bar
        if sec == "intro":
            continue
        if sec == "break":
            pad = supersaw_pad([m - 0 for m in chord], bar * 1.1, cutoff=1900,
                               attack=0.8, release=1.2)
            pl, pr = chorus_st(pad, 0.4, 6.0, 0.5)
            other.add_st(t0, pl, pr, gain=0.5)
            continue
        for h in stab_hits:
            note = stab([m + 12 for m in chord[1:]], beat * 0.8)
            other.add(t0 + h * beat, note, pan=RNG.uniform(-0.2, 0.2), gain=0.5)

    # Riser into the drop (white noise sweep, in "other")
    rise_bars = 2
    rn = int(rise_bars * bar * SR)
    sweep = RNG.standard_normal(rn) * np.linspace(0.02, 0.35, rn)
    sweep = hp(sweep, 400, 1) * env_sustain(rn, rise_bars * bar * 0.9, 0.1)
    other.add(26 * bar, sweep, pan=0.0, gain=0.5)

    # Vocal chops: minor-pentatonic stabs with delay
    chop_notes = [65, 63, 60, 68, 65, 63]  # F4 Eb4 C4 Ab4...
    chop_pat = [(0.0, "e"), (0.75, "o"), (1.5, "a"), (2.5, "e"), (3.25, "o")]
    for b in range(bars):
        sec = section(b)
        if sec not in ("vocal", "drop"):
            continue
        t0 = b * bar
        for i, (pos, vw) in enumerate(chop_pat):
            if (b + i) % 3 == 2:
                continue
            m = chop_notes[(b * 2 + i) % len(chop_notes)]
            note = sing(m, beat * 0.42, vw, vib_cents=6, attack=0.01, release=0.05)
            note = note + delay_fx(note, beat * 0.75, 0.4)
            vocals.add(t0 + pos * beat, note, pan=0.2 * np.sin(i * 2.1), gain=0.85)
    # Long vocal note over the break
    sing_stack(vocals, 28 * bar - 2 * beat, 68, 4 * beat, "a", gain=0.8, harmony=63)
    sing_stack(vocals, 30 * bar, 65, 6 * beat, "o", gain=0.7, harmony=60)

    stems = {
        "drums": drums.stereo(), "bass": bass.stereo(),
        "other": other.stereo(), "vocals": vocals.stereo(),
    }

    # Sidechain pump on bass + other
    duck_env = np.ones(n)
    t_rel = int(0.22 * SR)
    curve = 1 - 0.55 * np.exp(-np.arange(t_rel) / (0.07 * SR))
    for bt in beat_times:
        i = int(bt * SR)
        seg = min(t_rel, n - i)
        if seg > 0:
            duck_env[i:i + seg] = np.minimum(duck_env[i:i + seg], curve[:seg])
    for name in ("bass", "other"):
        stems[name] = stems[name] * duck_env[:, None]

    for name, (mix_amt, room) in {"vocals": (0.3, 0.85), "other": (0.16, 0.78)}.items():
        L, R = stems[name][:, 0], stems[name][:, 1]
        L, R = reverb_st(L, R, mix_amt, room)
        stems[name] = np.stack([L, R], axis=1)
    return stems, bpm


# --- Track 3: Paper Lanterns (lofi, 76 BPM, C minor) ------------------------

def build_paper_lanterns() -> tuple[dict[str, np.ndarray], float]:
    bpm = 76.0
    beat = 60 / bpm
    bar = 4 * beat
    bars = 24
    total = bars * bar + 3.0
    n = int(total * SR)

    drums = StereoBuf(n)
    bass = StereoBuf(n)
    other = StereoBuf(n)
    vocals = StereoBuf(n)

    swing = 0.062 * beat  # push every offbeat 8th late

    # Cm9 – Abmaj7 – Ebmaj7 – Bb7 (1 bar each)
    prog = [
        [48, 55, 58, 62, 67],  # C G Bb D G
        [44, 51, 56, 60],      # Ab Eb Ab C
        [51, 55, 58, 62],      # Eb G Bb D
        [46, 50, 53, 58],      # Bb D F Bb
    ]
    prog_roots = [36, 32, 39, 34]  # C2 Ab1 Eb2 Bb1

    def section(b: int) -> str:
        if b < 4: return "intro"
        if b < 12: return "a"
        if b < 20: return "b"
        return "outro"

    # Keys: two lazy hits per bar (1 and the 3&), humanized
    for b in range(bars):
        chord = prog[b % 4]
        t0 = b * bar
        c1 = epiano(chord, bar * 0.7, bright=2.0, humanize=0.02)
        other.add(t0 + RNG.uniform(0, 0.02), c1, pan=-0.12, gain=0.8)
        c2 = epiano([m + (12 if i > 1 else 0) for i, m in enumerate(chord[:4])],
                    bar * 0.45, bright=1.7, humanize=0.025)
        other.add(t0 + 2.5 * beat + swing + RNG.uniform(0, 0.02), c2, pan=0.18, gain=0.55)

    # Little answering melody on keys in section b
    lick = [(0.0, 0.75, 79), (0.75, 0.75, 77), (1.5, 1.0, 75), (3.0, 1.0, 72)]
    for b in (13, 17):
        t0 = b * bar
        for (tb, db_, m) in lick:
            note = epiano([m], db_ * beat * 1.1, bright=2.2)
            other.add(t0 + tb * beat, note, pan=0.3, gain=0.5)

    # Drums: boom-bap with swing
    for b in range(bars):
        sec = section(b)
        if sec == "intro" and b < 2:
            continue
        t0 = b * bar
        drums.add(t0, kick(0.35, 120, 48, punch=0.5), gain=0.9)
        drums.add(t0 + 2.5 * beat + swing, kick(0.3, 110, 50, punch=0.4), gain=0.7)
        if b % 4 == 3:
            drums.add(t0 + 3.75 * beat + swing, kick(0.25, 100, 52, punch=0.3), gain=0.5)
        for p in (1, 3):
            late = 0.018 * beat
            drums.add(t0 + p * beat + late, snare(0.22, 165, 0.8), gain=0.75)
        for i in range(8):
            tpos = t0 + i * beat / 2 + (swing if i % 2 else 0)
            g = (0.5 if i % 2 == 0 else 0.32) + RNG.uniform(-0.06, 0.06)
            drums.add(tpos, hat(0.045, 7000), pan=0.25, gain=g * lp_gain(sec))
    # ghost shaker in b
    for b in range(12, 20):
        for i in range(4):
            drums.add(b * bar + (i + 0.75) * beat, shaker(0.07), pan=-0.3, gain=0.2)

    # Bass: warm subs, roots with an approach note
    for b in range(bars):
        sec = section(b)
        if sec == "intro":
            continue
        r = prog_roots[b % 4]
        nxt = prog_roots[(b + 1) % 4]
        t0 = b * bar
        bass.add(t0 + 0.02, sub_bass(m2f(r + 12), 2.2 * beat), gain=0.9)
        bass.add(t0 + 2.5 * beat + swing, sub_bass(m2f(r + 12), 0.9 * beat), gain=0.7)
        # walk toward the next root
        approach = nxt + 12 + (2 if nxt > r else -1)
        bass.add(t0 + 3.5 * beat + swing, sub_bass(m2f(approach), 0.45 * beat), gain=0.55)

    # Vocals: soft hums, sparse; melody rises in section b
    hum_a = [(0, 63, "m", 4), (1, 60, "m", 4), (2, 62, "u", 4), (3, 58, "m", 4)]
    for (i, m, vw, dur_b) in hum_a:
        sing_stack(vocals, (4 + i * 2) * bar, m, dur_b * beat, vw, gain=0.55, harmony=m - 5)
    mel = [
        (0.0, 1.5, 67, "u"), (1.5, 1.0, 70, "o"), (2.5, 1.5, 72, "u"),
        (4.0, 2.0, 70, "o"), (6.0, 2.0, 67, "m"),
        (8.0, 1.5, 72, "u"), (9.5, 1.0, 75, "o"), (10.5, 1.5, 74, "u"),
        (12.0, 3.5, 70, "m"),
    ]
    for start_bar in (12, 16):
        base = start_bar * bar
        for (tb, db_, m, vw) in mel:
            sing_stack(vocals, base + tb * beat, m - 12 + (0 if start_bar == 12 else 0),
                       db_ * beat * 0.95, vw, gain=0.62,
                       harmony=(m - 15) if db_ >= 2 else None)
    # outro hum
    sing_stack(vocals, 20 * bar, 60, 2 * bar, "m", gain=0.5, harmony=55)

    stems = {
        "drums": drums.stereo(), "bass": bass.stereo(),
        "other": other.stereo(), "vocals": vocals.stereo(),
    }

    # Lofi treatment: tape wobble + lowpass on keys, crackle bed in other
    for ch in (0, 1):
        stems["other"][:, ch] = lp(tape_wobble(stems["other"][:, ch], 0.45, 8.0), 6500, 1)
    ck = vinyl_crackle(n, 8.0)
    stems["other"][:, 0] += ck * 0.9
    stems["other"][:, 1] += np.roll(ck, 977) * 0.9
    for ch in (0, 1):
        stems["drums"][:, ch] = lp(stems["drums"][:, ch], 9000, 1)

    for name, (mix_amt, room) in {"vocals": (0.3, 0.82), "other": (0.14, 0.72)}.items():
        L, R = stems[name][:, 0], stems[name][:, 1]
        L, R = reverb_st(L, R, mix_amt, room)
        stems[name] = np.stack([L, R], axis=1)
    return stems, bpm


def lp_gain(sec: str) -> float:
    return 0.8 if sec in ("intro", "outro") else 1.0


# --- Project installation ---------------------------------------------------

TARGETS_DB = {"drums": -15.0, "bass": -16.0, "other": -16.5, "vocals": -18.5}


def install(title: str, slug: str, build) -> str:
    print(f"— {title}")
    stems, bpm = build()
    normalize_stems(stems, TARGETS_DB)
    stems, mix = finalize(stems)

    pid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"stems-demo/{slug}"))
    pdir = REPO / "data" / "projects" / pid
    (pdir / "stems").mkdir(parents=True, exist_ok=True)
    (pdir / "source").mkdir(exist_ok=True)

    dur = mix.shape[0] / SR
    for name, x in stems.items():
        sf.write(pdir / "stems" / f"{name}.wav", x.astype(np.float32), SR, subtype="PCM_16")
    mix_wav = pdir / "source" / "mix.wav"
    sf.write(mix_wav, mix.astype(np.float32), SR, subtype="PCM_16")
    subprocess.run(
        ["ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", str(mix_wav),
         "-b:a", "192k", str(pdir / "source" / "original.mp3")],
        check=True,
    )
    mix_wav.unlink()

    size = sum(f.stat().st_size for f in pdir.rglob("*") if f.is_file())
    project = {
        "id": pid,
        "title": title,
        "sourceFilename": f"{title}.mp3",
        "sourcePath": "source/original.mp3",
        "createdAt": "2026-07-29T09:00:00Z",
        "updatedAt": "2026-07-29T09:00:00Z",
        "status": "complete",
        "separationMode": "four_stem",
        "durationSeconds": round(dur, 6),
        "sampleRate": SR,
        "channels": 2,
        "sizeBytes": size,
        "format": "mp3",
        "stems": [
            {"type": t, "path": f"stems/{t}.wav", "durationSeconds": round(dur, 6)}
            for t in ("vocals", "drums", "bass", "other")
        ],
        "error": None,
    }
    (pdir / "project.json").write_text(json.dumps(project, indent=2))
    for name, x in stems.items():
        rms = np.sqrt(np.mean(x[np.abs(x) > 1e-4] ** 2))
        print(f"    {name:7s} rms {20*np.log10(rms):6.1f} dBFS  peak {20*np.log10(np.max(np.abs(x))):6.1f} dBFS")
    print(f"    {dur:.1f}s @ {bpm:g} BPM → {pid}")
    return pid


def main():
    ids = {}
    ids["midnight-freeway"] = install("Midnight Freeway", "midnight-freeway", build_midnight_freeway)
    ids["chrome-tide"] = install("Chrome Tide", "chrome-tide", build_chrome_tide)
    ids["paper-lanterns"] = install("Paper Lanterns", "paper-lanterns", build_paper_lanterns)
    print(json.dumps(ids, indent=2))


if __name__ == "__main__":
    main()
