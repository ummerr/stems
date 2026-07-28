import { describe, expect, it } from 'vitest';
import { interleaveClipSafe } from './ffmpegExport';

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
