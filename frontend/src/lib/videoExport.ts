/**
 * In-browser video exports for the hosted demo. Same FFmpeg WebAssembly
 * engine as the audio exports — the wasm core ships with libx264, drawtext
 * and the audio-visualization filters, so every video here is genuinely
 * encoded by FFmpeg in the visitor's browser.
 *
 * Dynamically imported (like ffmpegExport) so neither FFmpeg nor the bundled
 * font touch the main bundle.
 */

import type { FFmpeg } from '@ffmpeg/ffmpeg';
import fontUrl from '../assets/Barlow-SemiBold.ttf?url';
import type {
  ExportOptions,
  ExportResponse,
  Project,
  TrackMixSpec,
  VideoExportOptions,
  VideoStyle,
} from '../types';
import { applyFadeEnvelope, extractFeatures, toMono } from './audioFeatures';
import { SKETCH_STYLES, type SketchStyle } from './sketches';
import { renderSketchFrames } from './sketchVideo';
import {
  buildLoudnormFilter,
  buildShapingFilters,
  decodeStem,
  getFFmpeg,
  interleaveClipSafe,
  renderMix,
  resetEngine,
  runFFmpegJob,
  toResponse,
  type JobInput,
} from './ffmpegExport';
import {
  FONT_PATH,
  VIDEO_PRESETS,
  buildCoverGraph,
  buildSketchArgs,
  buildStemGridGraph,
  buildVideoOutputArgs,
  buildVisualizerGraph,
  computeVideoRatio,
  type StemCellSpec,
  type VideoGraphSpec,
  type VisualizerStyle,
} from './videoFilters';
import { STEM_COLOR, STEM_LABEL } from './stemMeta';
import { IDLE_PHASE, setExportPhase as setPhase } from './exportProgress';

const DECODE_RATE = 44100;

export interface CoverImage {
  bytes: Uint8Array;
  ext: 'png' | 'jpg';
}

/** Thrown (and treated as a non-error by the UI) when the user cancels. */
export class VideoExportCancelled extends Error {
  constructor() {
    super('video export cancelled');
    this.name = 'VideoExportCancelled';
  }
}

let cancelRequested = false;

/** Abort the in-flight render: terminates the wasm engine (the only way to
 *  stop a running exec) and lets the next export load a fresh one. */
export function cancelVideoExport(): void {
  cancelRequested = true;
  void resetEngine();
}

// --- Font -----------------------------------------------------------------
// The wasm FS has no system fonts; drawtext needs a real font file. Fetched
// once per page, written once per engine instance (terminate() wipes MEMFS).
let fontBytesPromise: Promise<Uint8Array> | null = null;
const fontWritten = new WeakMap<FFmpeg, Promise<void>>();

function fetchFontBytes(): Promise<Uint8Array> {
  if (!fontBytesPromise) {
    fontBytesPromise = fetch(fontUrl)
      .then(async (res) => {
        if (!res.ok) throw new Error(`font download failed (${res.status})`);
        return new Uint8Array(await res.arrayBuffer());
      })
      .catch((e) => {
        fontBytesPromise = null;
        throw e;
      });
  }
  return fontBytesPromise;
}

async function ensureFont(ffmpeg: FFmpeg): Promise<void> {
  let written = fontWritten.get(ffmpeg);
  if (!written) {
    // writeFile transfers the buffer to the worker (detaching it), so each
    // engine instance must get its own copy of the cached bytes.
    written = fetchFontBytes().then((bytes) => ffmpeg.writeFile(FONT_PATH, bytes.slice()).then(() => {}));
    fontWritten.set(ffmpeg, written);
  }
  return written;
}

// --- PCM helpers ----------------------------------------------------------
/** Downmix an AudioBuffer to mono s16 at a given gain — the visualization
 *  branches don't need stereo or float, and s16 mono is a quarter the bytes. */
export function floatToS16Mono(buf: AudioBuffer, gain: number, frames: number): Int16Array {
  const out = new Int16Array(frames);
  const channels = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const n = Math.min(frames, buf.length);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (const data of channels) sum += data[i];
    const v = Math.max(-1, Math.min(1, (sum / channels.length) * gain));
    out[i] = Math.round(v * 32767);
  }
  return out;
}

async function renderStemPcm(
  project: Project,
  stem: string,
  gain: number,
  frames: number,
): Promise<Int16Array> {
  const buf = await decodeStem(project, stem);
  return floatToS16Mono(buf, gain, frames);
}

// --- Sketches -------------------------------------------------------------
export function isSketchStyle(style: VideoStyle): style is SketchStyle {
  return (SKETCH_STYLES as readonly string[]).includes(style);
}

/** Publish a phase with a straight-line ETA from the work done so far. */
function phaseReporter(kind: 'sketch' | 'video'): (ratio: number) => void {
  const startedAt = performance.now();
  return (ratio) => {
    const elapsed = (performance.now() - startedAt) / 1000;
    const etaSeconds = ratio > 0.03 ? Math.round((elapsed / ratio) * (1 - ratio)) : null;
    setPhase({ kind, ratio, etaSeconds });
  };
}

/**
 * V4: generative sketch videos. The mix is analysed into per-frame spectra
 * and onsets, a canvas sketch draws every frame from those features, and
 * FFmpeg's only job is to mux the finished picture with the shaped
 * soundtrack — with WebCodecs available that mux is a stream copy, so the
 * render costs about what the drawing costs and nothing more.
 */
async function exportSketch(
  style: SketchStyle,
  spec: VideoGraphSpec,
  rendered: AudioBuffer,
  mixBytes: Uint8Array,
  audioOptions: ExportOptions | undefined,
  tempo: number,
  maxDurationS?: number,
): Promise<Uint8Array> {
  const { fps } = spec.preset;
  const durationS = rendered.length / DECODE_RATE;
  const mono = applyFadeEnvelope(
    toMono(rendered),
    DECODE_RATE,
    audioOptions?.fadeInSeconds ?? 0,
    audioOptions?.fadeOutSeconds ?? 0,
  );
  const features = extractFeatures(mono, DECODE_RATE, fps, Math.ceil(durationS * fps) + 1);

  const outDurationS = Math.min(durationS / tempo, maxDurationS ?? Infinity);
  const drawn = await renderSketchFrames({
    style,
    preset: spec.preset,
    title: spec.title,
    features,
    frameCount: Math.max(1, Math.ceil(outDurationS * fps)),
    tempo,
    onProgress: phaseReporter('sketch'),
    shouldCancel: () => cancelRequested,
  });

  const inputs: JobInput[] = [{ name: 'in.pcm', bytes: mixBytes }];
  let videoInput: string;
  if (drawn.kind === 'h264') {
    videoInput = 'sketch.h264';
    inputs.push({ name: videoInput, bytes: drawn.bytes });
  } else {
    videoInput = 'sketch%05d.jpg';
    drawn.frames.forEach((bytes, i) =>
      inputs.push({ name: `sketch${String(i).padStart(5, '0')}.jpg`, bytes }),
    );
  }
  const report = phaseReporter('video');
  return runFFmpegJob(
    inputs,
    buildSketchArgs(spec, {
      videoInput,
      audioInput: 'in.pcm',
      sampleRate: DECODE_RATE,
      copyVideo: drawn.kind === 'h264',
      maxDurationS,
    }),
    'out.mp4',
    (raw) => report(computeVideoRatio(raw, tempo)),
  );
}

// --- Export ---------------------------------------------------------------
export async function demoExportVideo(
  project: Project,
  tracks: Record<string, TrackMixSpec>,
  audioOptions: ExportOptions | undefined,
  videoOptions: VideoExportOptions,
  coverImage?: CoverImage | null,
  maxDurationS?: number,
): Promise<ExportResponse> {
  cancelRequested = false;
  try {
    setPhase({ kind: 'render' });
    const rendered = await renderMix(project, tracks);
    const durationS = rendered.length / DECODE_RATE;
    const tempo = audioOptions?.tempo ?? 1;
    const preset = VIDEO_PRESETS[videoOptions.resolution];
    const spec: VideoGraphSpec = {
      preset,
      title: videoOptions.title.trim() || project.title,
      shaping: buildShapingFilters(audioOptions, durationS),
      loudnorm: buildLoudnormFilter(audioOptions),
    };

    const mixPcm = interleaveClipSafe(rendered);
    const mixBytes = new Uint8Array(mixPcm.buffer, mixPcm.byteOffset, mixPcm.byteLength);

    if (isSketchStyle(videoOptions.style)) {
      const drawn = await exportSketch(
        videoOptions.style,
        spec,
        rendered,
        mixBytes,
        audioOptions,
        tempo,
        maxDurationS,
      );
      return toResponse(drawn, `${spec.title} - ${videoOptions.style}.mp4`, 'mp4', 'video');
    }

    const inputs: JobInput[] = [{ name: 'in.pcm', bytes: mixBytes }];
    const inputArgs = ['-f', 'f32le', '-ar', String(DECODE_RATE), '-ac', '2', '-i', 'in.pcm'];
    let graph: string;

    if (videoOptions.style === 'stemgrid') {
      const stems = project.stems.map((s) => s.type);
      const cells: StemCellSpec[] = [];
      for (const [i, stem] of stems.entries()) {
        const mix = tracks[stem];
        const muted = !mix || mix.muted || mix.gain <= 0;
        const pcm = muted
          ? new Int16Array(rendered.length)
          : await renderStemPcm(project, stem, mix.gain, rendered.length);
        inputs.push({
          name: `stem${i}.pcm`,
          bytes: new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength),
        });
        inputArgs.push('-f', 's16le', '-ar', String(DECODE_RATE), '-ac', '1', '-i', `stem${i}.pcm`);
        cells.push({
          label: STEM_LABEL[stem] ?? stem,
          color: STEM_COLOR[stem] ?? '#2f81f7',
          muted,
        });
      }
      graph = buildStemGridGraph(spec, cells);
    } else if (videoOptions.style === 'cover') {
      if (coverImage) {
        inputs.push({ name: `cover.${coverImage.ext}`, bytes: coverImage.bytes });
        inputArgs.push('-i', `cover.${coverImage.ext}`);
      }
      graph = buildCoverGraph({ ...spec, durationS, tempo, hasImage: !!coverImage });
    } else {
      graph = buildVisualizerGraph(videoOptions.style as VisualizerStyle, spec);
    }

    await ensureFont(await getFFmpeg());
    const startedAt = performance.now();
    const bytes = await runFFmpegJob(
      inputs,
      [...inputArgs, '-filter_complex', graph, ...buildVideoOutputArgs(maxDurationS)],
      'out.mp4',
      (raw) => {
        const ratio = computeVideoRatio(raw, tempo);
        const elapsed = (performance.now() - startedAt) / 1000;
        const etaSeconds = ratio > 0.03 ? Math.round((elapsed / ratio) * (1 - ratio)) : null;
        setPhase({ kind: 'video', ratio, etaSeconds });
      },
    );
    return toResponse(bytes, `${spec.title} - ${videoOptions.style}.mp4`, 'mp4', 'video');
  } catch (e) {
    if (cancelRequested) throw new VideoExportCancelled();
    throw e;
  } finally {
    cancelRequested = false;
    setPhase(IDLE_PHASE);
  }
}
