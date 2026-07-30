import { describe, expect, it } from 'vitest';
import { BAND_COUNT, type FeatureFrame } from './audioFeatures';
import {
  SKETCH_STYLES,
  createSketch,
  drawChrome,
  rampColor,
  seededRandom,
  type SketchScene,
} from './sketches';

/** jsdom has no canvas backend, so the sketches draw into a recorder that
 *  implements the handful of 2D calls they make. It doubles as the assertion
 *  surface: what a sketch drew is just the op log. */
class RecordingContext {
  ops: string[] = [];
  fillStyle: string | object = '';
  strokeStyle: string | object = '';
  lineWidth = 1;
  lineCap = 'butt';
  font = '';
  textAlign = '';
  textBaseline = '';
  shadowColor = '';
  shadowBlur = 0;
  globalCompositeOperation = 'source-over';

  private log(op: string, ...args: number[]) {
    this.ops.push(args.length ? `${op}(${args.map((a) => a.toFixed(2)).join(',')})` : op);
  }

  fillRect(...a: number[]) { this.log('fillRect', ...a); }
  beginPath() { this.log('beginPath'); }
  closePath() { this.log('closePath'); }
  moveTo(...a: number[]) { this.log('moveTo', ...a); }
  lineTo(...a: number[]) { this.log('lineTo', ...a); }
  arc(...a: number[]) { this.log('arc', ...a); }
  stroke() { this.ops.push(`stroke:${String(this.strokeStyle)}@${this.lineWidth.toFixed(2)}`); }
  fill() { this.ops.push(`fill:${String(this.fillStyle)}`); }
  save() { this.log('save'); }
  restore() { this.log('restore'); }
  translate(...a: number[]) { this.log('translate', ...a); }
  rotate(...a: number[]) { this.log('rotate', ...a); }
  fillText(text: string) { this.ops.push(`text:${text}:${this.font}`); }
  /** Rough but font-size-aware, so the title-shrinking loop can converge. */
  measureText(text: string) {
    return { width: text.length * (Number(this.font.match(/^([\d.]+)px/)?.[1] ?? 10) * 0.55) };
  }
  createLinearGradient() {
    return { addColorStop: () => {} };
  }
}

const asCtx = (r: RecordingContext) => r as unknown as CanvasRenderingContext2D;

const scene: SketchScene = { width: 640, height: 360, fps: 24, scale: 1, title: 'Demo Track' };

function makeFrame(over: Partial<FeatureFrame> = {}): FeatureFrame {
  const bands = new Float32Array(BAND_COUNT);
  bands.forEach((_, i) => (bands[i] = 0.2 + 0.5 * Math.sin(i)));
  return {
    bands,
    rms: 0.4,
    low: 0.5,
    mid: 0.35,
    high: 0.2,
    flux: 0.3,
    onset: false,
    pulse: 0.1,
    ...over,
  };
}

/** Run a sketch for `count` frames and return everything it drew. */
function run(style: (typeof SKETCH_STYLES)[number], count: number, frame = makeFrame()): string[] {
  const ctx = new RecordingContext();
  const sketch = createSketch(style);
  sketch.reset(asCtx(ctx), scene);
  for (let i = 0; i < count; i++) sketch.frame(asCtx(ctx), scene, frame, i);
  return ctx.ops;
}

describe('rampColor', () => {
  it('returns the ramp ends exactly', () => {
    expect(rampColor(0)).toBe('rgba(31, 111, 235, 1)');
    expect(rampColor(1)).toBe('rgba(240, 136, 62, 1)');
  });

  it('interpolates between stops and carries alpha', () => {
    expect(rampColor(1 / 6, 0.5)).toBe('rgba(97, 112, 241, 0.5)');
  });

  it('clamps out-of-range positions', () => {
    expect(rampColor(-3)).toBe(rampColor(0));
    expect(rampColor(9)).toBe(rampColor(1));
  });
});

describe('seededRandom', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = Array.from({ length: 50 }, seededRandom(7));
    const b = Array.from({ length: 50 }, seededRandom(7));
    expect(a).toEqual(b);
    expect(Math.min(...a)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...a)).toBeLessThan(1);
  });

  it('diverges for different seeds', () => {
    expect(seededRandom(1)()).not.toBe(seededRandom(2)());
  });
});

describe('sketches', () => {
  it.each(SKETCH_STYLES)('%s clears to the background on reset', (style) => {
    const ctx = new RecordingContext();
    createSketch(style).reset(asCtx(ctx), scene);
    expect(ctx.ops).toContain('fillRect(0.00,0.00,640.00,360.00)');
  });

  it.each(SKETCH_STYLES)('%s draws something on every frame', (style) => {
    const ctx = new RecordingContext();
    const sketch = createSketch(style);
    sketch.reset(asCtx(ctx), scene);
    for (let i = 0; i < 5; i++) {
      const before = ctx.ops.length;
      sketch.frame(asCtx(ctx), scene, makeFrame(), i);
      expect(ctx.ops.slice(before).some((op) => op.startsWith('stroke') || op.startsWith('fill:'))).toBe(true);
    }
  });

  it.each(SKETCH_STYLES)('%s renders identically for the same input', (style) => {
    expect(run(style, 12)).toEqual(run(style, 12));
  });

  it.each(SKETCH_STYLES)('%s produces finite geometry', (style) => {
    const numbers = run(style, 12)
      .flatMap((op) => op.match(/-?\d+\.\d+/g) ?? [])
      .map(Number);
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers.every(Number.isFinite)).toBe(true);
  });

  it.each(SKETCH_STYLES)('%s reacts to loudness', (style) => {
    const quiet = run(style, 8, makeFrame({ rms: 0.02, low: 0.02, mid: 0.02, high: 0.02 }));
    const loud = run(style, 8, makeFrame({ rms: 1, low: 1, mid: 1, high: 1 }));
    expect(loud).not.toEqual(quiet);
  });

  it('bloom throws a ring on an onset', () => {
    const calm = run('bloom', 4, makeFrame({ onset: false }));
    const hit = run('bloom', 4, makeFrame({ onset: true }));
    expect(hit.filter((o) => o.startsWith('arc')).length).toBeGreaterThan(
      calm.filter((o) => o.startsWith('arc')).length,
    );
  });

  it('terrain fills each ridge opaquely so near rows occlude far ones', () => {
    const ops = run('terrain', 6);
    expect(ops.filter((o) => o === 'fill:#0d1117').length).toBeGreaterThanOrEqual(6);
  });

  it('orbit keeps the pen connected between frames', () => {
    const ops = run('orbit', 3);
    // Frames after the first resume from the previous pen position.
    expect(ops.filter((o) => o.startsWith('moveTo')).length).toBeGreaterThanOrEqual(2);
  });
});

describe('drawChrome', () => {
  it('draws the title and the badge', () => {
    const ctx = new RecordingContext();
    drawChrome(asCtx(ctx), scene);
    expect(ctx.ops.some((o) => o.startsWith('text:Demo Track:'))).toBe(true);
    expect(ctx.ops.some((o) => o.startsWith('text:stems:'))).toBe(true);
  });

  it('shrinks a long title rather than letting it run into the badge', () => {
    const long = { ...scene, title: 'A'.repeat(60) };
    const ctx = new RecordingContext();
    drawChrome(asCtx(ctx), long);
    const size = (ops: string[]) =>
      Number(ops.find((o) => o.startsWith('text:A'))!.match(/:(\d+(?:\.\d+)?)px/)![1]);
    const plain = new RecordingContext();
    drawChrome(asCtx(plain), { ...scene, title: 'A' });
    expect(size(ctx.ops)).toBeLessThan(size(plain.ops));
  });
});
