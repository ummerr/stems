/**
 * Pure filter-graph builders for in-browser video exports. String assembly
 * only — no FFmpeg imports — so every graph is unit-testable, the same
 * approach as the backend's ffmpeg_filters.py and buildDemoMixFilters.
 *
 * Every graph ends in a [v] video branch (always terminated by
 * format=yuv420p — x264's broadly-playable pixel format) and an [aout]
 * audio branch. Input 0 is always the rendered mix as raw f32le stereo.
 */

import type { VideoResolution, VideoStyle } from '../types';
import type { SketchStyle } from './sketches';

export interface VideoPreset {
  width: number;
  height: number;
  fps: number;
  label: string;
}

export const VIDEO_PRESETS: Record<VideoResolution, VideoPreset> = {
  '640x360': { width: 640, height: 360, fps: 24, label: '360p' },
  '1280x720': { width: 1280, height: 720, fps: 24, label: '720p HD' },
};

/** Where ensureFont() writes the bundled font inside FFmpeg's MEMFS. */
export const FONT_PATH = '/font.ttf';

// Brand palette (matches the app's dark UI).
const BG = '#0d1117';
const TITLE_COLOR = '#e6edf3';
const BADGE_COLOR = '#7d8590';
const WAVE_COLORS = '#2f81f7|#a371f7';

export interface VideoGraphSpec {
  preset: VideoPreset;
  title: string;
  /** Fades + tempo/pitch (buildShapingFilters) — applied before any split so
   *  visuals and soundtrack see the same signal. */
  shaping: string[];
  /** Loudnorm (buildLoudnormFilter) — soundtrack branch only. */
  loudnorm: string[];
}

export interface StemCellSpec {
  label: string;
  color: string;
  muted: boolean;
}

/** yuv420p requires even dimensions; every derived size goes through this. */
function even(n: number): number {
  return Math.round(n / 2) * 2;
}

/** UI dimensions are designed at 640-wide; scale linearly for other presets. */
function px(preset: VideoPreset, at640: number): number {
  return Math.round((at640 * preset.width) / 640);
}

function chain(filters: string[]): string {
  return filters.length ? filters.join(',') : 'anull';
}

/** Escape a user string for a single-quoted drawtext text= value. Quoting
 *  handles every filter-graph delimiter except the quote itself, which ends
 *  the quoted run, appears escaped, and reopens it (shell-style). Drawtext's
 *  own %-expansion is disabled with expansion=none, so nothing else is
 *  special. Newlines are collapsed — titles are single-line. */
export function escapeDrawtext(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/'/g, "'\\''");
}

interface TextSpec {
  text: string;
  fontsize: number;
  color: string;
  x: string | number;
  y: string | number;
  box?: { color: string; borderw: number };
}

export function drawTextFilter(spec: TextSpec): string {
  const parts = [
    `fontfile=${FONT_PATH}`,
    `text='${escapeDrawtext(spec.text)}'`,
    'expansion=none',
    `fontcolor=${spec.color}`,
    `fontsize=${spec.fontsize}`,
    `x=${spec.x}`,
    `y=${spec.y}`,
  ];
  if (spec.box) {
    parts.push('box=1', `boxcolor=${spec.box.color}`, `boxborderw=${spec.box.borderw}`);
  }
  return `drawtext=${parts.join(':')}`;
}

function titleText(spec: VideoGraphSpec, opts?: { boxed?: boolean; y?: string }): string {
  const p = spec.preset;
  return drawTextFilter({
    text: spec.title,
    fontsize: px(p, 28),
    color: TITLE_COLOR,
    x: '(w-text_w)/2',
    y: opts?.y ?? String(px(p, 24)),
    box: opts?.boxed ? { color: `${BG}@0.55`, borderw: px(p, 10) } : undefined,
  });
}

function badgeText(spec: VideoGraphSpec): string {
  const p = spec.preset;
  return drawTextFilter({
    text: 'stems',
    fontsize: px(p, 15),
    color: BADGE_COLOR,
    x: `w-text_w-${px(p, 20)}`,
    y: `h-text_h-${px(p, 16)}`,
  });
}

/** `[0:a]shaping,asplit[a0][av]; [a0]loudnorm[aout];` — the shared audio
 *  head: one branch feeds the visualizer, the other becomes the soundtrack. */
function audioHead(spec: VideoGraphSpec): string[] {
  return [
    `[0:a]${[...spec.shaping, 'asplit=2'].join(',')}[a0][av]`,
    `[a0]${chain(spec.loudnorm)}[aout]`,
  ];
}

export type VisualizerStyle = Exclude<VideoStyle, 'stemgrid' | 'cover' | SketchStyle>;

/** V1: full-mix visualizer — one audio-reactive filter fills the frame. */
export function buildVisualizerGraph(style: VisualizerStyle, spec: VideoGraphSpec): string {
  const { width: w, height: h, fps } = spec.preset;
  const finish = `${titleText(spec)},${badgeText(spec)},format=yuv420p[v]`;
  const parts = audioHead(spec);
  switch (style) {
    case 'waves': {
      const vizH = even(h * 0.72);
      parts.push(
        `[av]showwaves=s=${w}x${vizH}:mode=cline:rate=${fps}:colors=${WAVE_COLORS}[viz]`,
        `color=c=${BG}:s=${w}x${h}:r=${fps}[bg]`,
        `[bg][viz]overlay=x=0:y=(H-h)/2:shortest=1[ovr]`,
        `[ovr]${finish}`,
      );
      break;
    }
    case 'spectrum':
      parts.push(
        `[av]showspectrum=s=${w}x${h}:mode=combined:slide=scroll:scale=cbrt:color=intensity:fps=${fps}[viz]`,
        `[viz]${finish}`,
      );
      break;
    case 'cqt':
      parts.push(
        `[av]showcqt=s=${w}x${h}:fps=${fps}:axis=0:sono_g=4:bar_g=2:count=2[viz]`,
        `[viz]${finish}`,
      );
      break;
    case 'scope': {
      const sz = even(h * (5 / 6));
      parts.push(
        `[av]avectorscope=s=${sz}x${sz}:rate=${fps}:draw=line:scale=cbrt:zoom=1.5[viz]`,
        `color=c=${BG}:s=${w}x${h}:r=${fps}[bg]`,
        `[bg][viz]overlay=x=(W-w)/2:y=(H-h)/2:shortest=1[ovr]`,
        `[ovr]${finish}`,
      );
      break;
    }
  }
  return parts.join(';');
}

/** V2: per-stem waveform grid — 2×2 for four stems, stacked rows otherwise.
 *  Inputs 1..N are per-stem mono PCM (already at mixer gain); input 0 stays
 *  the stereo soundtrack. Muted stems keep their cell — dimmed, flat-lined —
 *  so the grid shape never changes. */
export function buildStemGridGraph(spec: VideoGraphSpec, stems: StemCellSpec[]): string {
  if (stems.length < 2 || stems.length > 4) {
    throw new Error(`stem grid needs 2–4 stems, got ${stems.length}`);
  }
  const { width: w, height: h, fps } = spec.preset;
  const grid2x2 = stems.length === 4;
  const cw = grid2x2 ? w / 2 : w;
  const ch = grid2x2 ? h / 2 : even(h / stems.length);
  const parts = [`[0:a]${chain([...spec.shaping, ...spec.loudnorm])}[aout]`];
  stems.forEach((stem, i) => {
    const alpha = stem.muted ? '@0.3' : '';
    const label = drawTextFilter({
      text: (stem.muted ? `${stem.label} (muted)` : stem.label).toUpperCase(),
      fontsize: px(spec.preset, 16),
      color: `${stem.color}${stem.muted ? '@0.4' : ''}`,
      x: px(spec.preset, 12),
      y: px(spec.preset, 10),
    });
    parts.push(
      `[${i + 1}:a]${[
        ...spec.shaping,
        `showwaves=s=${cw}x${ch}:mode=cline:rate=${fps}:colors=${stem.color}${alpha}`,
      ].join(',')}[w${i}]`,
      `[w${i}]drawbox=x=0:y=0:w=iw:h=ih:color=${stem.color}@${stem.muted ? 0.25 : 0.85}:t=2,${label}[c${i}]`,
    );
  });
  const cells = stems.map((_, i) => `[c${i}]`).join('');
  const stack = grid2x2
    ? `xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0`
    : `vstack=inputs=${stems.length}`;
  parts.push(
    `${cells}${stack}[grid]`,
    `[grid]${titleText(spec, { boxed: true, y: `h-text_h-${px(spec.preset, 18)}` })},format=yuv420p[v]`,
  );
  return parts.join(';');
}

export interface CoverSpec extends VideoGraphSpec {
  /** Mix duration before tempo is applied. */
  durationS: number;
  tempo: number;
  /** True when input 1 is a user image; otherwise an animated gradient. */
  hasImage: boolean;
}

/** V3: cover-art video — image with a slow Ken-Burns drift (or an animated
 *  gradient when no image is given), a waveform strip, and a boxed title. */
export function buildCoverGraph(spec: CoverSpec): string {
  const { width: w, height: h, fps } = spec.preset;
  const outDur = spec.durationS / spec.tempo;
  const frames = Math.ceil(outDur * fps);
  const stripH = even(h * 0.2);
  const pad = px(spec.preset, 28);
  const bg = spec.hasImage
    ? // Scale to 2× then zoompan down — zoompan's x/y rounding jitters when
      // input and output sizes match, and the headroom smooths the drift.
      `[1:v]scale=${2 * w}:${2 * h}:force_original_aspect_ratio=increase,crop=${2 * w}:${2 * h},` +
      `zoompan=z=1+0.12*on/${frames}:x=(iw-iw/zoom)/2:y=(ih-ih/zoom)/2:d=${frames}:s=${w}x${h}:fps=${fps},` +
      `eq=brightness=-0.06:saturation=1.05[bg]`
    : `gradients=s=${w}x${h}:c0=#1b2452:c1=#5b21b6:c2=#0e7490:nb_colors=3:speed=0.015:duration=${outDur.toFixed(2)}:rate=${fps}[bg]`;
  const title = titleText(spec, {
    boxed: true,
    y: `h-text_h-${px(spec.preset, 108)}`,
  });
  return [
    ...audioHead(spec),
    bg,
    `[av]showwaves=s=${w}x${stripH}:mode=cline:rate=${fps}:colors=#ffffff@0.85[strip]`,
    `[bg][strip]overlay=x=0:y=H-h-${pad}:shortest=1[ovr]`,
    `[ovr]${title},${badgeText(spec)},format=yuv420p[v]`,
  ].join(';');
}

/** The output tail shared by every video export: H.264 + AAC, faststart so
 *  the file scrubs before it's fully downloaded. veryfast measured ~4×
 *  realtime at 360p on the single-threaded core while halving file size vs
 *  ultrafast (which hit ~11× but shipped 2× the bytes) — encode speed isn't
 *  the bottleneck, downloads are. */
export function buildVideoOutputArgs(maxDurationS?: number): string[] {
  return [
    '-map', '[v]',
    '-map', '[aout]',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '28',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '44100',
    ...(maxDurationS ? ['-t', String(maxDurationS)] : []),
    '-movflags', '+faststart',
    '-shortest',
  ];
}

export interface SketchMuxSpec {
  /** MEMFS name of the pre-rendered visuals: an Annex-B H.264 elementary
   *  stream, or an image2 pattern like `sketch%05d.jpg`. */
  videoInput: string;
  /** MEMFS name of the raw f32le stereo mix. */
  audioInput: string;
  sampleRate: number;
  /** True for the H.264 stream — the frames are already encoded, so the whole
   *  job is a remux and libx264 never runs. */
  copyVideo: boolean;
  maxDurationS?: number;
}

/**
 * The FFmpeg job behind a sketch export: take frames the browser already
 * drew, take the mix as raw PCM, shape and normalize the audio, and mux the
 * two into an MP4. Unlike the visualizer graphs there is no video filtering
 * here — the picture was finished on the canvas.
 */
export function buildSketchArgs(spec: VideoGraphSpec, mux: SketchMuxSpec): string[] {
  const audio = chain([...spec.shaping, ...spec.loudnorm]);
  return [
    '-framerate', String(spec.preset.fps),
    ...(mux.copyVideo ? [] : ['-start_number', '0']),
    '-i', mux.videoInput,
    '-f', 'f32le',
    '-ar', String(mux.sampleRate),
    '-ac', '2',
    '-i', mux.audioInput,
    '-filter_complex', `[1:a]${audio}[aout]`,
    '-map', '0:v',
    '-map', '[aout]',
    ...(mux.copyVideo
      ? ['-c:v', 'copy']
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p']),
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '44100',
    ...(mux.maxDurationS ? ['-t', String(mux.maxDurationS)] : []),
    '-movflags', '+faststart',
    '-shortest',
  ];
}

/** ffmpeg.wasm reports progress as out_time over the *input* duration; with
 *  a tempo change the output is durationS/tempo long, so rescale to 0..1. */
export function computeVideoRatio(raw: number, tempo: number): number {
  return Math.min(1, Math.max(0, raw * tempo));
}
