import { describe, expect, it } from 'vitest';
import { BAR_COUNT, CELL_COUNT, decayPeaks, spectrumBands, tiltBands, toCells } from './spectrum';

describe('spectrumBands', () => {
  it('gives one 0..1 level per band', () => {
    const freq = new Uint8Array(64).fill(128);
    const edges = [0, 8, 16, 32, 64];
    const bands = spectrumBands(freq, edges);
    expect(bands).toHaveLength(4);
    for (const b of bands) expect(b).toBeCloseTo(128 / 255, 5);
  });

  it('takes the loudest bin in a band, not the average', () => {
    const freq = new Uint8Array(8); // all zero...
    freq[5] = 255; // ...except one hot bin
    expect(spectrumBands(freq, [0, 4, 8])).toEqual([0, 1]);
  });

  it('never reads past the end of the data', () => {
    const freq = new Uint8Array(4).fill(255);
    // Edges overshoot the array — clamping must not produce NaN or undefined.
    const bands = spectrumBands(freq, [0, 2, 4, 16, 64]);
    expect(bands).toHaveLength(4);
    for (const b of bands) expect(Number.isFinite(b)).toBe(true);
  });

  it('gives an empty band a level of zero rather than NaN', () => {
    const freq = new Uint8Array(8);
    expect(spectrumBands(freq, [4, 4])).toEqual([0]);
  });
});

describe('tiltBands', () => {
  it('leaves the lowest band alone and lifts the highest', () => {
    const flat = new Array(BAR_COUNT).fill(0.4);
    const tilted = tiltBands(flat);
    expect(tilted[0]).toBeCloseTo(0.4, 5);
    expect(tilted[BAR_COUNT - 1]).toBeGreaterThan(flat[BAR_COUNT - 1]);
  });

  it('clamps to 1 so a boosted band cannot overflow the display', () => {
    expect(tiltBands([0.9, 0.9, 0.9])).toEqual([0.9, expect.any(Number), 1]);
    for (const v of tiltBands(new Array(BAR_COUNT).fill(1))) expect(v).toBeLessThanOrEqual(1);
  });
});

describe('decayPeaks', () => {
  it('jumps straight up to a new high', () => {
    expect(decayPeaks([0.2, 0.9], [0.8, 0.1], 0.01)[0]).toBe(0.8);
  });

  it('sinks by the fall rate when the band drops', () => {
    expect(decayPeaks([0.5], [0.1], 0.01)).toEqual([0.49]);
  });

  it('never sinks below the current band level', () => {
    expect(decayPeaks([0.5], [0.495], 0.1)).toEqual([0.495]);
  });

  it('treats a missing previous peak as zero', () => {
    expect(decayPeaks([], [0.3, 0.4])).toEqual([0.3, 0.4]);
  });
});

describe('toCells', () => {
  it('quantizes to whole cells', () => {
    expect(toCells(0, CELL_COUNT)).toBe(0);
    expect(toCells(1, CELL_COUNT)).toBe(CELL_COUNT);
    expect(toCells(0.5, 16)).toBe(8);
  });

  it('clamps out-of-range input', () => {
    expect(toCells(-1, 16)).toBe(0);
    expect(toCells(9, 16)).toBe(16);
  });
});
