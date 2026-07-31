/** Band math for the Winamp spectrum analyzer.
 *
 *  Kept pure and out of the render loop so it can be unit-tested — the canvas
 *  component only owns the rAF loop and the drawing. */

/** Winamp's main-window analyzer is 19 bars wide. */
export const BAR_COUNT = 19;

/** Vertical resolution of one bar. The display is a grid of lit cells, not a
 *  smooth column — that quantization is most of the look. */
export const CELL_COUNT = 16;

/**
 * Max-pool an FFT magnitude array into `edges.length - 1` bands.
 *
 * Max rather than mean on purpose: averaging over a wide high band buries
 * cymbals and hi-hats under the mostly-empty bins around them, and the bars go
 * limp exactly where Winamp's were liveliest.
 *
 * @param freq  byte magnitudes from `AnalyserNode.getByteFrequencyData` (0–255)
 * @param edges bin boundaries from `bandEdges()`, length = bands + 1
 * @returns one 0–1 level per band
 */
export function spectrumBands(freq: Uint8Array, edges: number[]): number[] {
  const bands: number[] = [];
  for (let b = 0; b < edges.length - 1; b++) {
    const lo = Math.min(edges[b], freq.length);
    const hi = Math.min(Math.max(edges[b + 1], lo + 1), freq.length);
    let peak = 0;
    for (let i = lo; i < hi; i++) {
      if (freq[i] > peak) peak = freq[i];
    }
    bands.push(peak / 255);
  }
  return bands;
}

/**
 * Tilt the spectrum so the display reads evenly across the range.
 *
 * Music is bass-heavy; without this the low bars peg at full height and the
 * top third of the display never lights. The boost rises linearly with band
 * index — a cheap stand-in for a pink-noise correction curve, and enough for a
 * decoration that nobody reads as a measurement.
 */
export function tiltBands(bands: number[], topBoost = 1.9): number[] {
  const n = bands.length;
  if (n < 2) return bands.slice();
  return bands.map((v, i) => Math.min(1, v * (1 + (topBoost - 1) * (i / (n - 1)))));
}

/**
 * Advance the falling peak caps.
 *
 * A cap jumps straight to a new high, then sinks at a constant rate — the
 * behaviour that makes the analyzer read as mechanical rather than fluid.
 * Returns a new array; `peaks` is not mutated.
 *
 * @param peaks current cap heights, 0–1
 * @param bands this frame's band levels, 0–1
 * @param fall  how far a cap sinks this frame, in 0–1 units
 */
export function decayPeaks(peaks: number[], bands: number[], fall = 0.012): number[] {
  return bands.map((v, i) => {
    const prev = peaks[i] ?? 0;
    return v >= prev ? v : Math.max(v, prev - fall);
  });
}

/** Quantize a 0–1 level to whole lit cells, so bars step instead of sliding. */
export function toCells(level: number, cells = CELL_COUNT): number {
  return Math.max(0, Math.min(cells, Math.round(level * cells)));
}
