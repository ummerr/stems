import { describe, expect, it } from 'vitest';
import { computeGains, ORIGINAL_ID, type GainInput } from './transport';

const stem = (id: string, over: Partial<GainInput> = {}): GainInput => ({
  id,
  volume: 1,
  muted: false,
  solo: false,
  isOriginal: false,
  ...over,
});

const original = (over: Partial<GainInput> = {}): GainInput => ({
  id: ORIGINAL_ID,
  volume: 1,
  muted: false,
  solo: false,
  isOriginal: true,
  ...over,
});

describe('computeGains (mixer logic)', () => {
  it('passes stem volumes through in stems mode; original silent', () => {
    const g = computeGains([original(), stem('vocals', { volume: 0.8 }), stem('drums')], 'stems');
    expect(g[ORIGINAL_ID]).toBe(0);
    expect(g['vocals']).toBe(0.8);
    expect(g['drums']).toBe(1);
  });

  it('mute drops a stem to zero', () => {
    const g = computeGains([stem('vocals', { muted: true }), stem('drums')], 'stems');
    expect(g['vocals']).toBe(0);
    expect(g['drums']).toBe(1);
  });

  it('solo silences all non-soloed stems', () => {
    const g = computeGains(
      [stem('vocals'), stem('drums', { solo: true }), stem('bass')],
      'stems',
    );
    expect(g['vocals']).toBe(0);
    expect(g['drums']).toBe(1);
    expect(g['bass']).toBe(0);
  });

  it('supports multiple soloed stems', () => {
    const g = computeGains(
      [stem('vocals', { solo: true }), stem('drums', { solo: true }), stem('bass')],
      'stems',
    );
    expect(g['vocals']).toBe(1);
    expect(g['drums']).toBe(1);
    expect(g['bass']).toBe(0);
  });

  it('muted-and-soloed stem stays silent (mute wins)', () => {
    const g = computeGains([stem('vocals', { solo: true, muted: true }), stem('drums')], 'stems');
    expect(g['vocals']).toBe(0);
  });

  it('original audition silences every stem and plays the original', () => {
    const g = computeGains(
      [original({ volume: 0.9 }), stem('vocals', { solo: true }), stem('drums')],
      'original',
    );
    expect(g[ORIGINAL_ID]).toBe(0.9);
    expect(g['vocals']).toBe(0);
    expect(g['drums']).toBe(0);
  });
});
