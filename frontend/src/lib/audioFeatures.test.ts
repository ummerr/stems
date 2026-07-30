import { describe, expect, it } from 'vitest';
import {
  BAND_COUNT,
  applyFadeEnvelope,
  bandEdges,
  estimateBeatPeriod,
  extractFeatures,
  fft,
  markOnsets,
  percentile,
  type FeatureFrame,
} from './audioFeatures';

const RATE = 44100;

/** A sine at `hz`, optionally gated so only some seconds are audible. */
function tone(hz: number, seconds: number, amp = 0.5, gate?: (t: number) => number): Float32Array {
  const out = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    out[i] = Math.sin(2 * Math.PI * hz * t) * amp * (gate ? gate(t) : 1);
  }
  return out;
}

describe('fft', () => {
  it('puts a pure sine in the bin matching its frequency', () => {
    const n = 1024;
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    const bin = 64;
    for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * bin * i) / n);
    fft(re, im);
    const mags = Array.from({ length: n / 2 }, (_, k) => Math.hypot(re[k], im[k]));
    const peak = mags.indexOf(Math.max(...mags));
    expect(peak).toBe(bin);
    // n/2 for a unit cosine, and nothing meaningful anywhere else.
    expect(mags[peak]).toBeCloseTo(n / 2, 0);
    expect(mags[bin + 8]).toBeLessThan(1);
  });

  it('rejects lengths that are not powers of two', () => {
    expect(() => fft(new Float32Array(6), new Float32Array(6))).toThrow();
  });
});

describe('bandEdges', () => {
  it('produces one more edge than bands, ascending', () => {
    const edges = bandEdges(RATE);
    expect(edges).toHaveLength(BAND_COUNT + 1);
    for (let i = 1; i < edges.length; i++) expect(edges[i]).toBeGreaterThan(edges[i - 1]);
  });

  it('never lets a low band collapse to zero bins', () => {
    // At 44.1k the bottom bands are narrower than one bin; each must still own one.
    const widths = bandEdges(RATE).slice(1).map((e, i) => e - bandEdges(RATE)[i]);
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(1);
  });
});

describe('percentile', () => {
  it('picks the value at the requested rank', () => {
    expect(percentile([5, 1, 3, 2, 4], 0)).toBe(1);
    expect(percentile([5, 1, 3, 2, 4], 1)).toBe(5);
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
  });

  it('is zero for an empty sample', () => {
    expect(percentile([], 0.9)).toBe(0);
  });
});

describe('applyFadeEnvelope', () => {
  it('ramps in from silence and out to silence', () => {
    const buf = new Float32Array(RATE).fill(1);
    applyFadeEnvelope(buf, RATE, 0.5, 0.5);
    expect(buf[0]).toBe(0);
    expect(buf[buf.length - 1]).toBe(0);
    expect(buf[RATE / 2]).toBeCloseTo(1, 1);
  });

  it('leaves the signal alone with no fades set', () => {
    const buf = new Float32Array(100).fill(0.5);
    applyFadeEnvelope(buf, RATE);
    expect(Array.from(buf).every((v) => v === 0.5)).toBe(true);
  });
});

describe('extractFeatures', () => {
  it('emits one frame per requested video frame', () => {
    const features = extractFeatures(tone(440, 1), RATE, 24, 24);
    expect(features.frames).toHaveLength(24);
    expect(features.fps).toBe(24);
    expect(features.bandCount).toBe(BAND_COUNT);
  });

  it('lands a bass tone in the low bands and a hiss in the high ones', () => {
    const low = extractFeatures(tone(60, 1), RATE, 24, 24).frames[12];
    const high = extractFeatures(tone(9000, 1), RATE, 24, 24).frames[12];
    expect(low.low).toBeGreaterThan(low.high);
    expect(high.high).toBeGreaterThan(high.low);
  });

  it('normalizes to the track, so a quiet mix still fills the frame', () => {
    const loud = extractFeatures(tone(440, 1, 0.9), RATE, 24, 24).frames[12];
    const quiet = extractFeatures(tone(440, 1, 0.02), RATE, 24, 24).frames[12];
    expect(quiet.rms).toBeCloseTo(loud.rms, 2);
    expect(quiet.mid).toBeCloseTo(loud.mid, 2);
  });

  it('finds an onset on each pulse of a steady 2 Hz beat', () => {
    // 8 s of 120 bpm-ish eighth-note blips: silence between 60 ms bursts.
    const beat = 0.5;
    const signal = tone(220, 8, 0.8, (t) => (t % beat < 0.06 ? 1 : 0));
    const features = extractFeatures(signal, RATE, 24, 8 * 24);
    const onsets = features.frames.filter((f) => f.onset).length;
    expect(onsets).toBeGreaterThanOrEqual(12);
    expect(onsets).toBeLessThanOrEqual(20);
    expect(features.beatPeriod).toBeCloseTo(beat, 1);
  });

  it('keeps every value in the range the sketches assume', () => {
    const features = extractFeatures(tone(440, 2, 0.9), RATE, 24, 48);
    for (const f of features.frames) {
      expect(f.rms).toBeGreaterThanOrEqual(0);
      expect(f.rms).toBeLessThanOrEqual(1);
      expect(f.pulse).toBeLessThanOrEqual(1);
      expect(f.flux).toBeLessThanOrEqual(1);
      // 1.35 is the clamp; allow the float32 round-trip that stores it.
      expect(Math.max(...f.bands)).toBeLessThanOrEqual(1.351);
      expect(Math.min(...f.bands)).toBeGreaterThanOrEqual(0);
    }
  });

  it('survives an all-silent mix without dividing by zero', () => {
    const features = extractFeatures(new Float32Array(RATE), RATE, 24, 24);
    expect(features.frames.every((f) => Number.isFinite(f.rms) && f.rms === 0)).toBe(true);
    expect(features.beatPeriod).toBeNull();
  });
});

describe('markOnsets', () => {
  const frame = (flux: number): FeatureFrame => ({
    bands: new Float32Array(BAND_COUNT),
    rms: 0,
    low: 0,
    mid: 0,
    high: 0,
    flux,
    onset: false,
    pulse: 0,
  });

  it('holds off retriggering inside the refractory window', () => {
    // Two spikes one frame apart at 24 fps = 42 ms, under the 110 ms guard.
    const frames = [0, 0, 0, 1, 1, 0, 0, 0].map(frame);
    markOnsets(frames, 24);
    expect(frames.filter((f) => f.onset)).toHaveLength(1);
  });

  it('decays the pulse by half over its half-life', () => {
    // 25 fps × the 0.16 s half-life = exactly 4 frames per halving.
    const frames = [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0].map(frame);
    markOnsets(frames, 25);
    const peak = frames.findIndex((f) => f.pulse === 1);
    expect(peak).toBeGreaterThan(-1);
    expect(frames[peak + 4].pulse).toBeCloseTo(0.5, 4);
    expect(frames[peak + 8].pulse).toBeCloseTo(0.25, 4);
  });

  it('reports no beat when there is nothing to measure', () => {
    const frames = [0, 0, 0].map(frame);
    expect(estimateBeatPeriod(frames, 24)).toBeNull();
  });
});
