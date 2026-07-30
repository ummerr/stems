/**
 * Per-frame audio analysis for the generative sketch videos.
 *
 * FFmpeg's stock visualizers (showwaves, showcqt, …) read the audio
 * themselves; a canvas sketch can't, so this module turns the rendered mix
 * into one feature frame per video frame: a log-spaced spectrum, loudness,
 * and onset detection. Pure maths over a Float32Array — no Web Audio, no
 * canvas — so it runs (and is tested) anywhere.
 */

/** Log-spaced spectrum bands handed to the sketches. */
export const BAND_COUNT = 32;

const FFT_SIZE = 4096;
const BAND_LOW_HZ = 32;
const BAND_HIGH_HZ = 16000;
/** Onsets closer than this are one event — stops a snare's tail retriggering. */
const ONSET_REFRACTORY_S = 0.11;
/** Time constant of the decaying "kick" the sketches animate against. */
const PULSE_HALF_LIFE_S = 0.16;

export interface FeatureFrame {
  /** Band magnitudes, normalized so a typical loud passage sits near 1. */
  bands: Float32Array;
  /** Broadband level, 0..1. */
  rms: number;
  /** Aggregates over the low / mid / high thirds of the spectrum. */
  low: number;
  mid: number;
  high: number;
  /** Positive spectral flux, normalized — how much the spectrum just moved. */
  flux: number;
  /** True on the frame an onset was picked. */
  onset: boolean;
  /** 1 at an onset, decaying exponentially — what most sketches animate on. */
  pulse: number;
}

export interface AudioFeatures {
  fps: number;
  bandCount: number;
  frames: FeatureFrame[];
  /** Median onset spacing in seconds, or null when the track is too sparse. */
  beatPeriod: number | null;
}

/** In-place iterative radix-2 Cooley–Tukey FFT; length must be a power of 2. */
export function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  if (n !== im.length || (n & (n - 1)) !== 0) {
    throw new Error(`fft needs matching power-of-two arrays, got ${n}/${im.length}`);
  }
  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const vr = re[b] * cr - im[b] * ci;
        const vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr;
        im[b] = im[a] - vi;
        re[a] += vr;
        im[a] += vi;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Downmix an AudioBuffer to a single mono Float32Array. */
export function toMono(buf: AudioBuffer): Float32Array {
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const data = buf.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += data[i];
  }
  if (buf.numberOfChannels > 1) {
    for (let i = 0; i < out.length; i++) out[i] /= buf.numberOfChannels;
  }
  return out;
}

/** Apply the export's fade in/out to a mono copy, in place. The sketches read
 *  their energy from this signal, so a fade-out visibly dims the drawing the
 *  same way it dims the soundtrack. */
export function applyFadeEnvelope(
  mono: Float32Array,
  sampleRate: number,
  fadeInSeconds = 0,
  fadeOutSeconds = 0,
): Float32Array {
  const n = mono.length;
  const rampIn = Math.min(n, Math.round(fadeInSeconds * sampleRate));
  for (let i = 0; i < rampIn; i++) mono[i] *= i / rampIn;
  const rampOut = Math.min(n, Math.round(fadeOutSeconds * sampleRate));
  for (let i = 0; i < rampOut; i++) mono[n - 1 - i] *= i / rampOut;
  return mono;
}

/** Bin index where each band starts; the last entry closes the final band. */
export function bandEdges(sampleRate: number, fftSize = FFT_SIZE, bands = BAND_COUNT): number[] {
  const nyquistBin = fftSize / 2;
  const ratio = BAND_HIGH_HZ / BAND_LOW_HZ;
  const edges: number[] = [];
  for (let b = 0; b <= bands; b++) {
    const hz = BAND_LOW_HZ * Math.pow(ratio, b / bands);
    const bin = Math.round((hz * fftSize) / sampleRate);
    // Every band must own at least one bin, or the low end collapses to zero.
    edges.push(Math.min(nyquistBin, Math.max(bin, (edges[b - 1] ?? 0) + 1)));
  }
  return edges;
}

/** Value at a percentile of an unsorted sample, used to normalize levels to
 *  the track rather than to a fixed scale — quiet mixes still fill the frame. */
export function percentile(values: ArrayLike<number>, p: number): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values as ArrayLike<number>).sort();
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[idx];
}

const hann = (() => {
  const w = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
  return w;
})();

/**
 * Analyse `mono` into `frameCount` feature frames at `fps`.
 *
 * Levels are normalized against the track's own 95th percentile, so the
 * sketches look the same whether the source is a -6 LUFS master or a quiet
 * bedroom mix; the shape of the music is what varies, not its gain staging.
 */
export function extractFeatures(
  mono: Float32Array,
  sampleRate: number,
  fps: number,
  frameCount: number,
): AudioFeatures {
  const count = Math.max(1, frameCount);
  const hop = sampleRate / fps;
  const edges = bandEdges(sampleRate);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);

  // Pass 1: raw band magnitudes + RMS.
  const raw = new Float32Array(count * BAND_COUNT);
  const rms = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const start = Math.round(i * hop) - FFT_SIZE / 2;
    for (let k = 0; k < FFT_SIZE; k++) {
      const s = start + k;
      re[k] = s >= 0 && s < mono.length ? mono[s] * hann[k] : 0;
      im[k] = 0;
    }
    let sum = 0;
    const rmsFrom = Math.max(0, Math.round(i * hop));
    const rmsTo = Math.min(mono.length, rmsFrom + Math.round(hop));
    for (let s = rmsFrom; s < rmsTo; s++) sum += mono[s] * mono[s];
    rms[i] = Math.sqrt(sum / Math.max(1, rmsTo - rmsFrom));

    fft(re, im);
    for (let b = 0; b < BAND_COUNT; b++) {
      const from = edges[b];
      const to = Math.max(from + 1, edges[b + 1]);
      let power = 0;
      for (let bin = from; bin < to; bin++) power += re[bin] * re[bin] + im[bin] * im[bin];
      // Amplitude, then a mild compressive curve — linear magnitudes leave the
      // top two octaves invisible next to a kick drum.
      raw[i * BAND_COUNT + b] = Math.pow(Math.sqrt(power / (to - from)), 0.62);
    }
  }

  // Pass 2: normalize, then derive flux from the normalized spectrum.
  const bandNorm = percentile(raw, 0.95) || 1;
  const rmsNorm = percentile(rms, 0.95) || 1;
  const flux = new Float32Array(count);
  const frames: FeatureFrame[] = [];
  for (let i = 0; i < count; i++) {
    const bands = new Float32Array(BAND_COUNT);
    let f = 0;
    for (let b = 0; b < BAND_COUNT; b++) {
      const v = Math.min(1.35, raw[i * BAND_COUNT + b] / bandNorm);
      bands[b] = v;
      if (i > 0) f += Math.max(0, v - Math.min(1.35, raw[(i - 1) * BAND_COUNT + b] / bandNorm));
    }
    flux[i] = f / BAND_COUNT;
    const mean = (from: number, to: number) => {
      let s = 0;
      for (let b = from; b < to; b++) s += bands[b];
      return s / (to - from);
    };
    frames.push({
      bands,
      rms: Math.min(1, rms[i] / rmsNorm),
      low: mean(0, 10),
      mid: mean(10, 22),
      high: mean(22, BAND_COUNT),
      flux: 0,
      onset: false,
      pulse: 0,
    });
  }

  const fluxNorm = percentile(flux, 0.92) || 1;
  for (let i = 0; i < count; i++) frames[i].flux = Math.min(1, flux[i] / fluxNorm);

  markOnsets(frames, fps);
  return { fps, bandCount: BAND_COUNT, frames, beatPeriod: estimateBeatPeriod(frames, fps) };
}

/** Peak-pick onsets from the flux curve against a local moving mean, then lay
 *  the decaying pulse over them. Mutates `frames` in place. */
export function markOnsets(frames: FeatureFrame[], fps: number): void {
  const window = Math.max(2, Math.round(fps * 0.4));
  let lastOnset = -Infinity;
  for (let i = 1; i < frames.length; i++) {
    const from = Math.max(0, i - window);
    const to = Math.min(frames.length, i + window + 1);
    let mean = 0;
    for (let k = from; k < to; k++) mean += frames[k].flux;
    mean /= to - from;
    const f = frames[i].flux;
    const isPeak =
      f >= frames[i - 1].flux && f >= (frames[i + 1]?.flux ?? 0) && f > mean * 1.5 + 0.05;
    if (isPeak && (i - lastOnset) / fps >= ONSET_REFRACTORY_S) {
      frames[i].onset = true;
      lastOnset = i;
    }
  }
  const decay = Math.pow(0.5, 1 / (fps * PULSE_HALF_LIFE_S));
  let pulse = 0;
  for (const frame of frames) {
    pulse = Math.max(frame.onset ? 1 : 0, pulse * decay);
    frame.pulse = pulse;
  }
}

/** Median spacing between onsets, when there are enough to mean anything. */
export function estimateBeatPeriod(frames: FeatureFrame[], fps: number): number | null {
  const onsets: number[] = [];
  frames.forEach((f, i) => f.onset && onsets.push(i));
  if (onsets.length < 8) return null;
  const gaps = onsets.slice(1).map((v, i) => (v - onsets[i]) / fps);
  gaps.sort((a, b) => a - b);
  const median = gaps[gaps.length >> 1];
  return median >= 0.15 && median <= 2 ? median : null;
}
