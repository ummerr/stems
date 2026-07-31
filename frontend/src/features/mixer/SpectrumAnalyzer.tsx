import { useEffect, useRef } from 'react';
import { bandEdges } from '../../lib/audioFeatures';
import { BAR_COUNT, CELL_COUNT, decayPeaks, spectrumBands, tiltBands, toCells } from './spectrum';

/* The backing store is drawn at Winamp's true 76×32 and upscaled by CSS with
   image-rendering: pixelated, so every cell lands on a hard pixel block
   instead of being resampled into a gradient. */
const BAR_W = 3;
const BAR_GAP = 1;
const CELL_H = 1;
const CELL_GAP = 1;
const CANVAS_W = BAR_COUNT * (BAR_W + BAR_GAP) - BAR_GAP; // 75
const CANVAS_H = CELL_COUNT * (CELL_H + CELL_GAP); // 32

/** Cells this high and above burn amber, then red — the classic three-zone
 *  ramp, rather than a smooth gradient. */
const AMBER_AT = 10;
const RED_AT = 14;

/** Frames of silence to coast through after a pause, so the bars fall to the
 *  floor instead of freezing mid-air. */
const IDLE_FRAMES = 24;

interface Props {
  getAnalyser: () => AnalyserNode | null;
  getSampleRate: () => number;
  playing: boolean;
  /** Audio finished decoding — before this the controller has no analyser. */
  ready: boolean;
}

interface Palette {
  green: string;
  amber: string;
  red: string;
  dim: string;
  peak: string;
}

function readPalette(): Palette {
  const s = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    green: get('--lcd', '#18e018'),
    amber: get('--lcd-amber', '#e0c018'),
    red: get('--lcd-red', '#e03018'),
    dim: get('--lcd-dim', '#0a7a0a'),
    peak: '#c8c8d0',
  };
}

function cellColor(cell: number, p: Palette): string {
  if (cell >= RED_AT) return p.red;
  if (cell >= AMBER_AT) return p.amber;
  return p.green;
}

function draw(ctx: CanvasRenderingContext2D, bands: number[], peaks: number[], p: Palette): void {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  for (let b = 0; b < BAR_COUNT; b++) {
    const x = b * (BAR_W + BAR_GAP);
    const lit = toCells(bands[b] ?? 0);
    for (let c = 0; c < lit; c++) {
      ctx.fillStyle = cellColor(c, p);
      ctx.fillRect(x, CANVAS_H - (c + 1) * (CELL_H + CELL_GAP), BAR_W, CELL_H);
    }
    const cap = toCells(peaks[b] ?? 0);
    if (cap > 0) {
      ctx.fillStyle = p.peak;
      ctx.fillRect(x, CANVAS_H - cap * (CELL_H + CELL_GAP), BAR_W, CELL_H);
    }
  }
}

/** A flat row of dim cells — what the display shows at rest, and the whole of
 *  it under reduced-motion. */
function drawIdle(ctx: CanvasRenderingContext2D, p: Palette): void {
  ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
  ctx.fillStyle = p.dim;
  for (let b = 0; b < BAR_COUNT; b++) {
    ctx.fillRect(b * (BAR_W + BAR_GAP), CANVAS_H - CELL_H, BAR_W, CELL_H);
  }
}

/** Winamp's 19-bar spectrum display, tapped off the master bus. */
export function SpectrumAnalyzer({ getAnalyser, getSampleRate, playing, ready }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = readPalette();
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const analyser = ready ? getAnalyser() : null;

    if (reduced || !analyser) {
      drawIdle(ctx, palette);
      return;
    }

    const freq = new Uint8Array(analyser.frequencyBinCount);
    const edges = bandEdges(getSampleRate(), analyser.fftSize, BAR_COUNT);
    let peaks: number[] = new Array(BAR_COUNT).fill(0);
    let idle = 0;
    let raf = 0;

    const frame = () => {
      analyser.getByteFrequencyData(freq);
      const bands = tiltBands(spectrumBands(freq, edges));
      peaks = decayPeaks(peaks, bands);
      draw(ctx, bands, peaks, palette);

      const settled = bands.every((v) => v < 0.01) && peaks.every((v) => v < 0.01);
      idle = settled ? idle + 1 : 0;
      // Park the loop once the display has emptied and nothing is playing.
      // Flipping `playing` re-runs this effect and starts it again.
      if (!playing && idle > IDLE_FRAMES) {
        drawIdle(ctx, palette);
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, ready, getAnalyser, getSampleRate]);

  return (
    <canvas
      ref={canvasRef}
      className="wa-analyzer"
      aria-hidden
      // decorative: the time and position readouts carry the real information
    />
  );
}
