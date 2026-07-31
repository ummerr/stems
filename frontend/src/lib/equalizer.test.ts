import { describe, expect, it } from 'vitest';
import {
  EQ_BAND_COUNT,
  EQ_PRESETS,
  EQ_RANGE_DB,
  bandLabel,
  clampDb,
  dbToGain,
  eqCurve,
  matchEqPreset,
  resolveEqPreset,
} from './equalizer';

describe('dbToGain', () => {
  it('maps 0 dB to unity', () => {
    expect(dbToGain(0)).toBe(1);
  });

  it('maps +6 dB to roughly double amplitude', () => {
    expect(dbToGain(6)).toBeCloseTo(2, 1);
  });

  it('maps -6 dB to roughly half', () => {
    expect(dbToGain(-6)).toBeCloseTo(0.5, 1);
  });
});

describe('clampDb', () => {
  it('holds values inside the slider travel', () => {
    expect(clampDb(30)).toBe(EQ_RANGE_DB);
    expect(clampDb(-30)).toBe(-EQ_RANGE_DB);
    expect(clampDb(3)).toBe(3);
  });

  it('treats NaN as flat rather than propagating it into the audio graph', () => {
    expect(clampDb(NaN)).toBe(0);
    expect(clampDb(Infinity)).toBe(0);
  });
});

describe('bandLabel', () => {
  it('abbreviates kilohertz', () => {
    expect(bandLabel(60)).toBe('60');
    expect(bandLabel(1000)).toBe('1K');
    expect(bandLabel(16000)).toBe('16K');
  });
});

describe('resolveEqPreset', () => {
  it('always yields exactly one value per band', () => {
    for (const p of EQ_PRESETS) {
      expect(resolveEqPreset(p).bands).toHaveLength(EQ_BAND_COUNT);
    }
  });

  it('clamps presets that reach past the slider travel', () => {
    // "Full Treble" asks for +10 on the top band; travel is ±12, so it stands.
    const treble = resolveEqPreset(EQ_PRESETS.find((p) => p.id === 'treble')!);
    for (const v of treble.bands) expect(Math.abs(v)).toBeLessThanOrEqual(EQ_RANGE_DB);

    const wild = resolveEqPreset({ id: 'x', label: 'x', preamp: 99, bands: [99, -99] });
    expect(wild.preamp).toBe(EQ_RANGE_DB);
    expect(wild.bands[0]).toBe(EQ_RANGE_DB);
    expect(wild.bands[1]).toBe(-EQ_RANGE_DB);
    expect(wild.bands[2]).toBe(0); // missing entries fall back to flat
  });
});

describe('matchEqPreset', () => {
  it('identifies a preset that is exactly loaded', () => {
    const rock = EQ_PRESETS.find((p) => p.id === 'rock')!;
    const r = resolveEqPreset(rock);
    expect(matchEqPreset(r.preamp, r.bands)?.id).toBe('rock');
  });

  it('returns null once a band has been dragged away', () => {
    const r = resolveEqPreset(EQ_PRESETS.find((p) => p.id === 'rock')!);
    const nudged = [...r.bands];
    nudged[4] += 2;
    expect(matchEqPreset(r.preamp, nudged)).toBeNull();
  });

  it('matches flat sliders to the Flat preset', () => {
    expect(matchEqPreset(0, new Array(EQ_BAND_COUNT).fill(0))?.id).toBe('flat');
  });
});

describe('eqCurve', () => {
  it('returns the requested number of samples', () => {
    expect(eqCurve(new Array(EQ_BAND_COUNT).fill(0), 40)).toHaveLength(40);
  });

  it('is flat at zero when every band is flat', () => {
    for (const v of eqCurve(new Array(EQ_BAND_COUNT).fill(0))) expect(v).toBeCloseTo(0, 6);
  });

  it('follows a constant boost across the whole span', () => {
    for (const v of eqCurve(new Array(EQ_BAND_COUNT).fill(6))) expect(v).toBeCloseTo(6, 6);
  });

  it('leans low when only the bottom bands are lifted', () => {
    const bands = new Array(EQ_BAND_COUNT).fill(0);
    bands[0] = EQ_RANGE_DB;
    bands[1] = EQ_RANGE_DB;
    const curve = eqCurve(bands, 32);
    expect(curve[0]).toBeGreaterThan(curve[curve.length - 1]);
    expect(curve[0]).toBeGreaterThan(1);
  });

  it('never exceeds the slider travel', () => {
    const bands = new Array(EQ_BAND_COUNT).fill(EQ_RANGE_DB);
    for (const v of eqCurve(bands)) expect(Math.abs(v)).toBeLessThanOrEqual(EQ_RANGE_DB + 1e-9);
  });

  it('handles a single-sample request without dividing by zero', () => {
    const [only] = eqCurve(new Array(EQ_BAND_COUNT).fill(3), 1);
    expect(Number.isFinite(only)).toBe(true);
  });
});
