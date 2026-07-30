import { describe, expect, it } from 'vitest';
import {
  atempoChain,
  buildDemoMixFilters,
  buildLoudnormFilter,
  buildShapingFilters,
  interleaveClipSafe,
} from './ffmpegExport';
import { DEFAULT_EXPORT_OPTIONS } from '../types';

/** jsdom has no AudioBuffer; a minimal stand-in is enough for the pure math. */
function fakeBuffer(channels: number[][]): AudioBuffer {
  const data = channels.map((c) => Float32Array.from(c));
  return {
    numberOfChannels: data.length,
    length: data[0].length,
    getChannelData: (i: number) => data[i],
  } as unknown as AudioBuffer;
}

describe('interleaveClipSafe', () => {
  it('interleaves stereo frames L R L R', () => {
    const out = interleaveClipSafe(
      fakeBuffer([
        [0.1, 0.2],
        [0.3, 0.4],
      ]),
    );
    expect(Array.from(out)).toEqual([
      expect.closeTo(0.1),
      expect.closeTo(0.3),
      expect.closeTo(0.2),
      expect.closeTo(0.4),
    ]);
  });

  it('duplicates mono into both channels', () => {
    const out = interleaveClipSafe(fakeBuffer([[0.5, -0.5]]));
    expect(Array.from(out)).toEqual([0.5, 0.5, -0.5, -0.5]);
  });

  it('rescales when the peak exceeds full scale', () => {
    const out = interleaveClipSafe(
      fakeBuffer([
        [2.0, 0.5],
        [1.0, -0.5],
      ]),
    );
    const peak = Math.max(...Array.from(out).map(Math.abs));
    expect(peak).toBeCloseTo(1.0);
    expect(out[0]).toBeCloseTo(1.0); // 2.0 / 2.0
    expect(out[1]).toBeCloseTo(0.5); // 1.0 / 2.0
  });

  it('leaves in-range audio untouched', () => {
    const out = interleaveClipSafe(fakeBuffer([[0.9], [-0.9]]));
    expect(out[0]).toBeCloseTo(0.9);
    expect(out[1]).toBeCloseTo(-0.9);
  });
});

describe('atempoChain', () => {
  it.each([0.25, 0.4, 1.5, 2.0, 3.7])('keeps every stage in [0.5, 2] for %s', (factor) => {
    const product = atempoChain(factor)
      .map((f) => Number(f.split('=')[1]))
      .reduce((a, b) => {
        expect(b).toBeGreaterThanOrEqual(0.5);
        expect(b).toBeLessThanOrEqual(2.0);
        return a * b;
      }, 1);
    expect(product).toBeCloseTo(factor, 4);
  });

  it('is empty at unity', () => {
    expect(atempoChain(1)).toEqual([]);
  });
});

describe('buildDemoMixFilters', () => {
  it('is empty for default options', () => {
    expect(buildDemoMixFilters(DEFAULT_EXPORT_OPTIONS, 90)).toEqual([]);
    expect(buildDemoMixFilters(undefined, 90)).toEqual([]);
  });

  it('orders fades before tempo before loudnorm', () => {
    const filters = buildDemoMixFilters(
      {
        ...DEFAULT_EXPORT_OPTIONS,
        fadeInSeconds: 1,
        fadeOutSeconds: 2,
        tempo: 1.5,
        loudnessNormalize: true,
      },
      90,
    );
    expect(filters).toEqual([
      'afade=t=in:st=0:d=1',
      'afade=t=out:st=88:d=2',
      'atempo=1.5',
      'loudnorm=I=-14:TP=-1:LRA=11',
    ]);
  });

  it('uses the asetrate trick for pitch, compensating tempo', () => {
    const filters = buildDemoMixFilters(
      { ...DEFAULT_EXPORT_OPTIONS, pitchSemitones: 12 },
      90,
    );
    expect(filters).toEqual(['asetrate=88200', 'aresample=44100', 'atempo=0.5']);
  });

  // Video exports split the chain so loudnorm can stay off the visualizer
  // branch; the two halves must still compose to exactly the audio chain.
  it('equals shaping + loudnorm composed', () => {
    const options = {
      ...DEFAULT_EXPORT_OPTIONS,
      fadeInSeconds: 1,
      fadeOutSeconds: 2,
      tempo: 1.5,
      pitchSemitones: -3,
      loudnessNormalize: true,
    };
    expect(buildDemoMixFilters(options, 90)).toEqual([
      ...buildShapingFilters(options, 90),
      ...buildLoudnormFilter(options),
    ]);
    expect(buildLoudnormFilter(DEFAULT_EXPORT_OPTIONS)).toEqual([]);
    expect(buildLoudnormFilter(undefined)).toEqual([]);
  });
});
