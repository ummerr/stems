import { describe, expect, it } from 'vitest';
import { floatToS16Mono } from './videoExport';

/** jsdom has no AudioBuffer; a minimal stand-in is enough for the pure math. */
function fakeBuffer(channels: number[][]): AudioBuffer {
  const data = channels.map((c) => Float32Array.from(c));
  return {
    numberOfChannels: data.length,
    length: data[0].length,
    getChannelData: (i: number) => data[i],
  } as unknown as AudioBuffer;
}

describe('floatToS16Mono', () => {
  it('averages channels and scales to s16', () => {
    const out = floatToS16Mono(fakeBuffer([[1.0, 0.0], [0.0, -1.0]]), 1, 2);
    expect(Array.from(out)).toEqual([Math.round(0.5 * 32767), Math.round(-0.5 * 32767)]);
  });

  it('applies gain and clamps at full scale', () => {
    const out = floatToS16Mono(fakeBuffer([[0.8, -0.8]]), 2, 2);
    expect(Array.from(out)).toEqual([32767, -32767]);
  });

  it('zero-pads to the requested frame count', () => {
    const out = floatToS16Mono(fakeBuffer([[0.5]]), 1, 3);
    expect(out).toHaveLength(3);
    expect(out[1]).toBe(0);
    expect(out[2]).toBe(0);
  });
});
