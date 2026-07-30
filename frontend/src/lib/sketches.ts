/**
 * Generative sketches — canvas drawings that react to the music, frame by
 * frame, from the analysis in audioFeatures.
 *
 * Unlike the FFmpeg visualizer styles (showwaves and friends), these are
 * hand-drawn: each sketch owns a little state that evolves across frames, so
 * the picture accumulates rather than restarting every frame. Everything is
 * deterministic — same mix, same video — because the only randomness comes
 * from a seeded PRNG.
 */

import type { FeatureFrame } from './audioFeatures';

export type SketchStyle = 'bloom' | 'flow' | 'terrain' | 'orbit';

export const SKETCH_STYLES: readonly SketchStyle[] = ['bloom', 'flow', 'terrain', 'orbit'];

export const SKETCH_LABEL: Record<SketchStyle, string> = {
  bloom: 'Bloom',
  flow: 'Ink flow',
  terrain: 'Terrain',
  orbit: 'Harmonograph',
};

/** Matches the app's dark UI, and the BG of the FFmpeg-built styles. */
export const SKETCH_BG = '#0d1117';
const BG_RGB = '13, 17, 23';

/** Family name the sketch canvas asks for; registered by sketchVideo. */
export const SKETCH_FONT = 'StemsSketch';

export interface SketchScene {
  width: number;
  height: number;
  fps: number;
  /** Sizes below are authored in 640-wide units; multiply by this. */
  scale: number;
  title: string;
}

export interface Sketch {
  /** Paint the starting canvas, once, before the first frame. */
  reset(ctx: CanvasRenderingContext2D, scene: SketchScene): void;
  frame(ctx: CanvasRenderingContext2D, scene: SketchScene, f: FeatureFrame, index: number): void;
}

// --- Shared helpers -------------------------------------------------------

/** The palette every sketch samples: app blue → violet → pink → amber. */
const RAMP: ReadonlyArray<readonly [number, number, number]> = [
  [31, 111, 235],
  [163, 113, 247],
  [247, 120, 186],
  [240, 136, 62],
];

/** Sample the palette at 0..1. Returned as rgba() so alpha is free. */
export function rampColor(t: number, alpha = 1): string {
  const x = Math.min(1, Math.max(0, t)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x));
  const k = x - i;
  const [ar, ag, ab] = RAMP[i];
  const [br, bg, bb] = RAMP[i + 1];
  const mix = (a: number, b: number) => Math.round(a + (b - a) * k);
  return `rgba(${mix(ar, br)}, ${mix(ag, bg)}, ${mix(ab, bb)}, ${+alpha.toFixed(3)})`;
}

/** Veil the previous frame instead of clearing it — the trails are the whole
 *  point. Lower alpha = longer memory. */
function veil(ctx: CanvasRenderingContext2D, scene: SketchScene, alpha: number): void {
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = `rgba(${BG_RGB}, ${alpha})`;
  ctx.fillRect(0, 0, scene.width, scene.height);
}

/** One heavier veil every this many frames — see fade(). */
const FADE_PERIOD = 12;

/**
 * Fade the previous frame by `perFrame`, spread unevenly on purpose.
 *
 * Canvas compositing is 8-bit: a veil thin enough for long trails stops
 * converging once (colour − background) × alpha rounds below half a level,
 * and everything the sketch ever drew freezes into a permanent grey haze in
 * the shape of its own bounding box. Paying most of the fade in one stronger
 * pass per period clears that residue while keeping the average fade — and
 * so the trail length — the same.
 */
function fade(
  ctx: CanvasRenderingContext2D,
  scene: SketchScene,
  perFrame: number,
  index: number,
): void {
  const burst = index % FADE_PERIOD === 0;
  veil(ctx, scene, burst ? Math.min(0.6, perFrame * FADE_PERIOD * 0.5) : perFrame * 0.5);
}

function clear(ctx: CanvasRenderingContext2D, scene: SketchScene): void {
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = SKETCH_BG;
  ctx.fillRect(0, 0, scene.width, scene.height);
}

/** mulberry32 — small, fast, and seeded, so every render is reproducible. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

// --- Bloom ----------------------------------------------------------------
/** A radial spectrum flower: bands become petals mirrored about the
 *  horizontal, the whole bloom turns with the bass, and every onset throws a
 *  ring outward. */
function bloomSketch(): Sketch {
  let angle = 0;
  let rings: { r: number; a: number }[] = [];
  return {
    reset(ctx, scene) {
      angle = 0;
      rings = [];
      clear(ctx, scene);
    },
    frame(ctx, scene, f) {
      veil(ctx, scene, 0.22);
      const cx = scene.width / 2;
      const cy = scene.height / 2;
      const radius = Math.min(scene.width, scene.height) / 2;
      const core = radius * (0.15 + 0.09 * f.rms);
      angle += 0.004 + 0.03 * f.low;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.lineCap = 'round';
      const n = f.bands.length;
      const tips: Array<[number, number]> = [];
      for (let b = 0; b < n; b++) {
        // Tilt the spectrum upward before drawing: music slopes off with
        // frequency, and untilted the bloom is a fan of bass petals with the
        // whole top half of the circle sitting flat.
        const v = Math.min(1, f.bands[b] * (1 + 1.7 * (b / (n - 1))));
        const a = (b / (n - 1)) * Math.PI;
        // Bands can exceed 1 on transients; clamp the reach so a kick doesn't
        // fire petals off the edge of the frame.
        const len = core + v * radius * 0.72;
        ctx.strokeStyle = rampColor(b / (n - 1), 0.12 + 0.7 * v);
        ctx.lineWidth = (1 + 5 * v) * scene.scale;
        for (const side of [1, -1]) {
          ctx.beginPath();
          ctx.moveTo(Math.cos(a * side) * core * 0.75, Math.sin(a * side) * core * 0.75);
          ctx.lineTo(Math.cos(a * side) * len, Math.sin(a * side) * len);
          ctx.stroke();
          tips.push([Math.cos(a * side) * len, Math.sin(a * side) * len]);
        }
      }
      // Trace the petal tips so the bloom reads as one silhouette.
      tips.sort((p, q) => Math.atan2(p[1], p[0]) - Math.atan2(q[1], q[0]));
      ctx.beginPath();
      tips.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.strokeStyle = rampColor(0.55, 0.1 + 0.22 * f.pulse);
      ctx.lineWidth = 0.8 * scene.scale;
      ctx.stroke();
      ctx.restore();

      if (f.onset) rings.push({ r: core, a: 0.45 + 0.45 * f.flux });
      rings = rings.filter((ring) => ring.a > 0.02 && ring.r < radius * 2);
      for (const ring of rings) {
        ring.r += (2.5 + 11 * f.high) * scene.scale;
        ring.a *= 0.94;
        ctx.beginPath();
        ctx.arc(cx, cy, ring.r, 0, Math.PI * 2);
        ctx.strokeStyle = rampColor(0.75, ring.a);
        ctx.lineWidth = 1.5 * scene.scale;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(cx, cy, core * (0.2 + 0.16 * f.pulse), 0, Math.PI * 2);
      ctx.fillStyle = rampColor(0.05, 0.85);
      ctx.fill();
    },
  };
}

// --- Ink flow -------------------------------------------------------------
/** Particles advected through a slowly turning flow field, drawn as ink
 *  strokes. Loudness sets their speed, the mids twist the field, and onsets
 *  reseed a handful from the centre so the drawing keeps renewing. */
interface Particle {
  x: number;
  y: number;
  band: number;
}

function flowSketch(): Sketch {
  const random = seededRandom(0x5eed);
  let particles: Particle[] = [];
  return {
    reset(ctx, scene) {
      clear(ctx, scene);
      const count = Math.round(1100 * Math.max(1, scene.scale * 0.8));
      particles = Array.from({ length: count }, () => ({
        x: random() * scene.width,
        y: random() * scene.height,
        band: Math.floor(random() * 32),
      }));
    },
    frame(ctx, scene, f, index) {
      fade(ctx, scene, 0.06, index);
      const t = index / scene.fps;
      const speed = (0.9 + 4.2 * f.rms) * scene.scale;
      const swirl = 1.3 + 3.2 * f.mid;
      const n = f.bands.length;
      ctx.lineCap = 'round';
      for (const p of particles) {
        const v = f.bands[p.band % n];
        const nx = p.x / scene.width;
        const ny = p.y / scene.height;
        // A cheap stand-in for curl noise: three drifting sinusoids summed.
        const field =
          Math.sin(nx * swirl * 3 + t * 0.5) +
          Math.cos(ny * swirl * 2.3 - t * 0.37) +
          0.9 * Math.sin((nx + ny) * 4.1 + t * 0.21);
        const a = field * Math.PI + f.pulse * 1.7;
        const step = speed * (0.45 + v);
        const x = p.x + Math.cos(a) * step;
        const y = p.y + Math.sin(a) * step;
        if (x < 0 || x > scene.width || y < 0 || y > scene.height) {
          p.x = random() * scene.width;
          p.y = random() * scene.height;
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(x, y);
        ctx.strokeStyle = rampColor(p.band / (n - 1), 0.16 + 0.6 * v);
        ctx.lineWidth = (0.7 + 2.4 * v) * scene.scale;
        ctx.stroke();
        p.x = x;
        p.y = y;
      }
      if (f.onset) {
        const burst = Math.round(particles.length * 0.08);
        const r = Math.min(scene.width, scene.height) * 0.12;
        for (let i = 0; i < burst; i++) {
          const p = particles[Math.floor(random() * particles.length)];
          const a = random() * Math.PI * 2;
          p.x = scene.width / 2 + Math.cos(a) * r;
          p.y = scene.height / 2 + Math.sin(a) * r;
          p.band = Math.floor(random() * n);
        }
      }
    },
  };
}

// --- Terrain --------------------------------------------------------------
/** The last few seconds of spectra as a wireframe landscape receding to a
 *  horizon. Rows are drawn back to front and filled with the background, so
 *  near ridges occlude far ones — painter's algorithm, no depth buffer. */
const TERRAIN_ROWS = 56;

function terrainSketch(): Sketch {
  let history: Float32Array[] = [];
  return {
    reset(ctx, scene) {
      history = [];
      clear(ctx, scene);
    },
    frame(ctx, scene, f) {
      history.push(f.bands);
      if (history.length > TERRAIN_ROWS) history.shift();

      const { width: w, height: h } = scene;
      const horizon = h * 0.34;
      const sky = ctx.createLinearGradient(0, 0, 0, horizon);
      sky.addColorStop(0, SKETCH_BG);
      sky.addColorStop(1, rampColor(0.35, 0.13 + 0.25 * f.high));
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = SKETCH_BG;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, horizon);

      // A low sun on the horizon, breathing with the level.
      ctx.beginPath();
      ctx.arc(w / 2, horizon, Math.min(w, h) * (0.1 + 0.05 * f.rms), 0, Math.PI * 2);
      ctx.fillStyle = rampColor(0.85, 0.18 + 0.3 * f.pulse);
      ctx.fill();

      const rows = history.length;
      for (let j = 0; j < rows; j++) {
        const row = history[rows - 1 - j];
        // depth: 0 at the horizon, 1 at the near edge.
        const depth = rows === 1 ? 1 : j / (rows - 1);
        const y0 = horizon + Math.pow(depth, 1.7) * (h - horizon);
        const spread = 0.3 + 0.95 * Math.pow(depth, 1.1);
        const amp = h * 0.12 * (0.25 + 0.75 * depth);
        const n = row.length;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const x = w / 2 + (i / (n - 1) - 0.5) * w * spread;
          const y = y0 - row[i] * amp;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        const right = w / 2 + 0.5 * w * spread;
        const left = w / 2 - 0.5 * w * spread;
        ctx.lineTo(right, h);
        ctx.lineTo(left, h);
        ctx.closePath();
        ctx.fillStyle = SKETCH_BG;
        ctx.fill();
        ctx.strokeStyle = rampColor(1 - depth * 0.85, 0.22 + 0.7 * depth);
        ctx.lineWidth = (0.5 + 1.3 * depth) * scene.scale;
        ctx.stroke();
      }
    },
  };
}

// --- Harmonograph ---------------------------------------------------------
/** A pen tracing a four-pendulum figure whose frequencies are pulled around
 *  by the bass, mids and highs. The canvas fades very slowly, so the frame
 *  you end on is a finished drawing rather than a snapshot. */
function orbitSketch(): Sketch {
  let phase = 0;
  let f1 = 2;
  let f2 = 3;
  let f3 = 2.5;
  let hue = 0;
  let last: [number, number] | null = null;
  return {
    reset(ctx, scene) {
      phase = 0;
      f1 = 2;
      f2 = 3;
      f3 = 2.5;
      hue = 0;
      last = null;
      clear(ctx, scene);
    },
    frame(ctx, scene, f, index) {
      fade(ctx, scene, 0.055, index);
      const cx = scene.width / 2;
      const cy = scene.height / 2;
      const radius = Math.min(scene.width, scene.height) * (0.3 + 0.09 * f.rms);
      // Ease the frequencies rather than snapping — a jumped ratio breaks the
      // curve into unrelated scribbles.
      f1 = lerp(f1, 2 + 3.4 * f.low, 0.03);
      f2 = lerp(f2, 3 + 4.2 * f.mid, 0.03);
      f3 = lerp(f3, 2 + 5.5 * f.high, 0.03);
      hue = (hue + 0.0022 + 0.02 * f.pulse) % 1;

      // Ink budget: the pen is fast, and at full opacity it fills its own
      // bounding box with grey inside ten seconds instead of drawing on it.
      const steps = 14 + Math.round(70 * f.rms);
      const dt = 0.0065;
      ctx.lineCap = 'round';
      ctx.strokeStyle = rampColor(hue, 0.3 + 0.35 * f.pulse);
      ctx.lineWidth = (0.7 + 1.4 * f.rms) * scene.scale;
      ctx.beginPath();
      if (last) ctx.moveTo(last[0], last[1]);
      for (let s = 0; s < steps; s++) {
        phase += dt;
        const x = cx + radius * (0.58 * Math.sin(f1 * phase) + 0.42 * Math.sin(f3 * phase + 1.2));
        const y = cy + radius * (0.58 * Math.cos(f2 * phase) + 0.42 * Math.sin(f1 * phase * 0.5 + 0.7));
        if (!last && s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        last = [x, y];
      }
      ctx.stroke();

      if (f.onset) {
        ctx.beginPath();
        ctx.arc(last![0], last![1], (3 + 9 * f.flux) * scene.scale, 0, Math.PI * 2);
        ctx.fillStyle = rampColor(hue, 0.5);
        ctx.fill();
      }
    },
  };
}

const BUILDERS: Record<SketchStyle, () => Sketch> = {
  bloom: bloomSketch,
  flow: flowSketch,
  terrain: terrainSketch,
  orbit: orbitSketch,
};

export function createSketch(style: SketchStyle): Sketch {
  return BUILDERS[style]();
}

/** Title and badge, drawn onto the composited frame (never onto the sketch's
 *  own canvas — the per-frame veil would smear the type). */
export function drawChrome(ctx: CanvasRenderingContext2D, scene: SketchScene): void {
  const px = (n: number) => (n * scene.width) / 640;
  const baseline = scene.height - px(24);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.textBaseline = 'alphabetic';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
  ctx.shadowBlur = px(12);

  ctx.textAlign = 'right';
  ctx.font = `${px(13)}px "${SKETCH_FONT}", system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(125, 133, 144, 0.9)';
  const badge = 'stems';
  ctx.fillText(badge, scene.width - px(22), baseline);

  // Shrink the title until it clears the badge instead of overrunning it.
  const room = scene.width - px(22 + 26) - ctx.measureText(badge).width - px(18);
  ctx.textAlign = 'left';
  const setSize = (size: number) => {
    ctx.font = `${size}px "${SKETCH_FONT}", system-ui, sans-serif`;
    return size;
  };
  let size = setSize(px(23));
  while (size > px(11) && ctx.measureText(scene.title).width > room) {
    size = setSize(size - px(1));
  }
  ctx.fillStyle = 'rgba(230, 237, 243, 0.94)';
  ctx.fillText(scene.title, px(26), baseline);
  ctx.restore();
}
