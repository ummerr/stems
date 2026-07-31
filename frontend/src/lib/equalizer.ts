/** Graphic-EQ maths and presets, kept pure so they can be unit-tested away
 *  from the Web Audio graph. The filter nodes themselves live in
 *  `lib/transport.ts`. */

/** Winamp's ten band centres, in Hz. The top three sit less than an octave
 *  apart, which is why their filters overlap heavily — that is faithful, not
 *  a mistake. */
export const EQ_FREQUENCIES = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];

export const EQ_BAND_COUNT = EQ_FREQUENCIES.length;

/** Slider travel, in dB, for both the bands and the preamp. */
export const EQ_RANGE_DB = 12;

/** Roughly one octave of bandwidth. */
export const EQ_Q = 1.0;

/** Short labels for the band axis — 1000 reads better as "1K". */
export function bandLabel(hz: number): string {
  return hz >= 1000 ? `${hz / 1000}K` : String(hz);
}

/** Amplitude multiplier for a decibel value. 0 dB is unity. */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

/** Clamp a slider value into the legal ±EQ_RANGE_DB travel. */
export function clampDb(db: number, range = EQ_RANGE_DB): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(-range, Math.min(range, db));
}

export interface EqPreset {
  id: string;
  label: string;
  preamp: number;
  bands: number[];
}

/** The classic Winamp preset list, plus one that earns its place in a stem
 *  mixer: "Vocal boost" carves the bands either side of the voice. */
export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', label: 'Flat', preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'rock', label: 'Rock', preamp: 0, bands: [5, 3, -3, -5, -2, 2, 5, 7, 7, 7] },
  { id: 'pop', label: 'Pop', preamp: 0, bands: [-2, 3, 5, 5, 3, -1, -2, -2, -1, -1] },
  { id: 'jazz', label: 'Jazz', preamp: 0, bands: [4, 3, 1, 2, -2, -2, 0, 1, 3, 4] },
  { id: 'classical', label: 'Classical', preamp: 0, bands: [5, 4, 3, 2, -2, -2, 0, 2, 3, 4] },
  { id: 'dance', label: 'Dance', preamp: 0, bands: [6, 5, 2, 0, 0, -3, -4, -4, 0, 0] },
  { id: 'bass', label: 'Full Bass', preamp: -2, bands: [8, 8, 8, 5, 1, -4, -7, -9, -9, -9] },
  { id: 'treble', label: 'Full Treble', preamp: -2, bands: [-9, -9, -9, -4, 1, 6, 9, 9, 9, 10] },
  { id: 'laptop', label: 'Laptop', preamp: 0, bands: [4, 8, 3, -2, -1, 1, 3, 6, 8, 9] },
  { id: 'vocal', label: 'Vocal boost', preamp: 0, bands: [-2, -3, -3, 1, 4, 4, 3, 1, 0, -1] },
];

export const FLAT_BANDS: number[] = new Array(EQ_BAND_COUNT).fill(0);

/** Normalize a preset to exactly EQ_BAND_COUNT clamped values. */
export function resolveEqPreset(preset: EqPreset): { preamp: number; bands: number[] } {
  const bands = Array.from(
    { length: EQ_BAND_COUNT },
    (_, i) => clampDb(preset.bands[i] ?? 0),
  );
  return { preamp: clampDb(preset.preamp), bands };
}

/** Which preset the current sliders match, if any — so the list can show the
 *  active entry after a preset is applied and light nothing once you drag. */
export function matchEqPreset(
  preamp: number,
  bands: number[],
  presets: EqPreset[] = EQ_PRESETS,
): EqPreset | null {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
  return (
    presets.find((p) => {
      const r = resolveEqPreset(p);
      return near(r.preamp, preamp) && r.bands.every((v, i) => near(v, bands[i] ?? 0));
    }) ?? null
  );
}

/**
 * Sample the EQ response across the display for the curve preview.
 *
 * This is a drawing aid, not a transfer function: each band contributes a
 * gaussian bump around its centre on a log-frequency axis, which traces the
 * shape a listener expects without pretending to model the real biquad
 * cascade. Returns `steps` values in dB.
 */
export function eqCurve(bands: number[], steps = 64, range = EQ_RANGE_DB): number[] {
  const lo = Math.log10(EQ_FREQUENCIES[0]);
  const hi = Math.log10(EQ_FREQUENCIES[EQ_BAND_COUNT - 1]);
  const centres = EQ_FREQUENCIES.map((f) => (Math.log10(f) - lo) / (hi - lo));
  // Wide enough that adjacent bands blend instead of showing ten separate humps.
  const width = 1 / EQ_BAND_COUNT;

  const out: number[] = [];
  for (let s = 0; s < steps; s++) {
    const x = steps === 1 ? 0 : s / (steps - 1);
    let sum = 0;
    let weight = 0;
    for (let b = 0; b < EQ_BAND_COUNT; b++) {
      const d = (x - centres[b]) / width;
      const w = Math.exp(-d * d);
      sum += (bands[b] ?? 0) * w;
      weight += w;
    }
    out.push(clampDb(weight > 0 ? sum / weight : 0, range));
  }
  return out;
}
