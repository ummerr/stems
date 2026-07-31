/**
 * In-browser exports for the hosted demo, powered by FFmpeg compiled to
 * WebAssembly.
 *
 * The demo has no backend, but exports here are real: the mix is rendered by
 * an OfflineAudioContext at the exact gains the user hears (same semantics as
 * the live transport graph), then FFmpeg encodes the PCM — so every exported
 * file was genuinely written by FFmpeg, in the visitor's browser.
 *
 * The ~31 MB single-threaded core (no SharedArrayBuffer / COOP-COEP
 * requirements) is lazy-loaded on the first export and cached immutably by
 * the host, so nothing FFmpeg-related is downloaded until it's needed.
 */

import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { zipSync } from 'fflate';
import coreJsUrl from '@ffmpeg/core?url';
import coreWasmUrl from '@ffmpeg/core/wasm?url';
import type {
  ExportFormat,
  ExportOptions,
  ExportResponse,
  Project,
  QualityPreset,
  TrackMixSpec,
} from '../types';
import { demoAssetBase } from './demo';
import { IDLE_PHASE, setExportPhase as setPhase } from './exportProgress';

const DECODE_RATE = 44100;

// Same encoder and bitrate choices as the local backend (ogg = Opus); the
// wasm core's configure flags include libmp3lame, libopus and the native
// aac/flac coders.
const BITRATES: Record<'mp3' | 'ogg' | 'm4a', Record<QualityPreset, string>> = {
  mp3: { standard: '192k', high: '256k', max: '320k' },
  ogg: { standard: '128k', high: '192k', max: '256k' },
  m4a: { standard: '160k', high: '224k', max: '256k' },
};

function encodeArgs(format: Exclude<ExportFormat, 'wav'>, quality: QualityPreset): string[] {
  switch (format) {
    case 'mp3':
      return ['-c:a', 'libmp3lame', '-b:a', BITRATES.mp3[quality]];
    case 'flac':
      return ['-c:a', 'flac'];
    case 'ogg':
      return ['-c:a', 'libopus', '-b:a', BITRATES.ogg[quality]];
    case 'm4a':
      return ['-c:a', 'aac', '-b:a', BITRATES.m4a[quality], '-movflags', '+faststart'];
  }
}

const MIME: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  m4a: 'audio/mp4',
  zip: 'application/zip',
  mp4: 'video/mp4',
};

// --- Engine singleton -----------------------------------------------------
let enginePromise: Promise<FFmpeg> | null = null;

// Where 'progress' events go. The engine is single-threaded — one job runs at
// a time — so a module-level sink swapped per job is race-free. Video jobs
// route progress to the 'video' phase; audio jobs keep the default.
type ProgressSink = (ratio: number) => void;
const defaultSink: ProgressSink = (ratio) => setPhase({ kind: 'encode', ratio });
let progressSink: ProgressSink = defaultSink;

/** Terminate the engine (aborting any in-flight exec) and forget it, so the
 *  next export loads a fresh instance. Used by video-export cancel. */
export async function resetEngine(): Promise<void> {
  const pending = enginePromise;
  enginePromise = null;
  progressSink = defaultSink;
  if (pending) {
    try {
      (await pending).terminate();
    } catch {
      // engine never finished loading — nothing to terminate
    }
  }
}

export function getFFmpeg(): Promise<FFmpeg> {
  if (!enginePromise) {
    enginePromise = (async () => {
      const ffmpeg = new FFmpeg();
      const received: Record<string, { got: number; total: number }> = {};
      const onDownload = ({ url, received: got, total }: { url: string | URL; received: number; total: number }) => {
        received[String(url)] = { got, total };
        const sums = Object.values(received);
        setPhase({
          kind: 'engine',
          loadedBytes: sums.reduce((a, s) => a + s.got, 0),
          totalBytes: sums.reduce((a, s) => a + s.total, 0),
        });
      };
      // Blob URLs keep the worker same-origin and give us download progress.
      const [coreURL, wasmURL] = await Promise.all([
        toBlobURL(coreJsUrl, 'text/javascript', true, onDownload),
        toBlobURL(coreWasmUrl, 'application/wasm', true, onDownload),
      ]);
      await ffmpeg.load({ coreURL, wasmURL });
      ffmpeg.on('progress', ({ progress }) => {
        progressSink(Math.min(1, Math.max(0, progress)));
      });
      return ffmpeg;
    })().catch((e) => {
      enginePromise = null; // allow retry after a failed download
      throw e;
    });
  }
  return enginePromise;
}

// --- Audio helpers --------------------------------------------------------
async function fetchStemBytes(project: Project, stem: string): Promise<Uint8Array> {
  const base = await demoAssetBase(project.id);
  const res = await fetch(`${base}/stems/${stem}.mp3`);
  if (!res.ok) throw new Error(`demo stem '${stem}' missing (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function decodeStem(project: Project, stem: string): Promise<AudioBuffer> {
  const bytes = await fetchStemBytes(project, stem);
  // Decode on an offline context pinned to 44.1k so the device's output rate
  // (often 48k) never skews the render.
  const scratch = new OfflineAudioContext(2, 1, DECODE_RATE);
  return scratch.decodeAudioData(bytes.buffer as ArrayBuffer);
}

export async function renderMix(
  project: Project,
  tracks: Record<string, TrackMixSpec>,
): Promise<AudioBuffer> {
  const audible = Object.entries(tracks).filter(([, t]) => !t.muted && t.gain > 0);
  if (audible.length === 0) {
    throw new Error('No audible stems to export (all muted or zero gain).');
  }
  const buffers = await Promise.all(audible.map(([stem]) => decodeStem(project, stem)));
  const frames = Math.max(...buffers.map((b) => b.length));
  const ctx = new OfflineAudioContext(2, frames, DECODE_RATE);
  buffers.forEach((buf, i) => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = audible[i][1].gain;
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(0);
  });
  return ctx.startRendering();
}

/** Interleave an AudioBuffer to stereo f32 frames, rescaling if the summed
 *  peak exceeds full scale (same clip-safety rule as the backend mixer). */
export function interleaveClipSafe(buf: AudioBuffer): Float32Array {
  const channels = Math.min(2, buf.numberOfChannels) || 1;
  const out = new Float32Array(buf.length * 2);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(Math.min(c, channels - 1));
    for (let i = 0; i < buf.length; i++) out[i * 2 + c] = data[i];
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    const a = Math.abs(out[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1) {
    for (let i = 0; i < out.length; i++) out[i] /= peak;
  }
  return out;
}

/** Decompose a tempo factor into atempo stages within its high-quality
 *  [0.5, 2.0] band — same math as the backend's ffmpeg_filters.py. */
export function atempoChain(factor: number): string[] {
  if (Math.abs(factor - 1) < 1e-6) return [];
  const parts: number[] = [];
  while (factor < 0.5) {
    parts.push(0.5);
    factor /= 0.5;
  }
  while (factor > 2.0) {
    parts.push(2.0);
    factor /= 2.0;
  }
  parts.push(factor);
  return parts.filter((f) => Math.abs(f - 1) > 1e-6).map((f) => `atempo=${+f.toFixed(6)}`);
}

/** Fades → tempo/pitch, mirroring the backend's order. Video exports apply
 *  this chain before splitting audio to the visualizer, so the visuals see
 *  the same signal the soundtrack carries. */
export function buildShapingFilters(options: ExportOptions | undefined, durationS: number): string[] {
  if (!options) return [];
  const filters: string[] = [];
  if (options.fadeInSeconds > 0) {
    filters.push(`afade=t=in:st=0:d=${options.fadeInSeconds}`);
  }
  if (options.fadeOutSeconds > 0) {
    const start = Math.max(0, durationS - options.fadeOutSeconds);
    filters.push(`afade=t=out:st=${+start.toFixed(3)}:d=${options.fadeOutSeconds}`);
  }
  const ratio = Math.pow(2, (options.pitchSemitones ?? 0) / 12);
  const tempo = options.tempo ?? 1;
  if (Math.abs(ratio - 1) > 1e-6) {
    filters.push(
      `asetrate=${Math.round(DECODE_RATE * ratio)}`,
      `aresample=${DECODE_RATE}`,
      ...atempoChain(tempo / ratio),
    );
  } else {
    filters.push(...atempoChain(tempo));
  }
  return filters;
}

/** Single-pass loudnorm (good enough for a demo, and it keeps every export
 *  to one FFmpeg run). Kept apart from the shaping chain so video exports
 *  can normalize the soundtrack without feeding loudnorm to the visuals. */
export function buildLoudnormFilter(options: ExportOptions | undefined): string[] {
  if (!options?.loudnessNormalize) return [];
  return [`loudnorm=I=${options.loudnessTargetLufs}:TP=-1:LRA=11`];
}

/** The mix post-processing chain: fades → tempo/pitch → loudnorm. */
export function buildDemoMixFilters(options: ExportOptions | undefined, durationS: number): string[] {
  return [...buildShapingFilters(options, durationS), ...buildLoudnormFilter(options)];
}

// --- FFmpeg jobs ----------------------------------------------------------
export interface JobInput {
  name: string;
  bytes: Uint8Array;
}

/** Run one FFmpeg invocation over any number of MEMFS inputs. `args` must
 *  contain the full `-i` list; the output name is appended. Inputs and output
 *  are deleted afterwards; long-lived files (the drawtext font) are written
 *  outside this helper and survive across jobs. */
export async function runFFmpegJob(
  inputs: JobInput[],
  args: string[],
  outputName: string,
  onProgress?: ProgressSink,
): Promise<Uint8Array> {
  const ffmpeg = await getFFmpeg();
  if (onProgress) progressSink = onProgress;
  progressSink(0);
  try {
    for (const input of inputs) await ffmpeg.writeFile(input.name, input.bytes);
    const code = await ffmpeg.exec([...args, outputName]);
    if (code !== 0) throw new Error(`FFmpeg exited with code ${code}`);
    const data = (await ffmpeg.readFile(outputName)) as Uint8Array;
    return data;
  } finally {
    progressSink = defaultSink;
    // Keep MEMFS small between jobs; ignore files that were never written.
    for (const input of inputs) await ffmpeg.deleteFile(input.name).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
}

function runFFmpeg(
  inputName: string,
  inputBytes: Uint8Array,
  args: string[],
  outputName: string,
): Promise<Uint8Array> {
  return runFFmpegJob([{ name: inputName, bytes: inputBytes }], args, outputName);
}

function encodePcm(
  pcm: Float32Array,
  format: ExportFormat,
  quality: QualityPreset,
  filters: string[],
): Promise<Uint8Array> {
  const codec = format === 'wav' ? ['-c:a', 'pcm_s16le'] : encodeArgs(format, quality);
  const filterArgs = filters.length ? ['-af', filters.join(',')] : [];
  // loudnorm internally resamples to 192kHz; pin the rate whenever filtering.
  const rateArgs = filters.length ? ['-ar', String(DECODE_RATE)] : [];
  return runFFmpeg(
    'in.pcm',
    new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength),
    [
      '-f', 'f32le', '-ar', String(DECODE_RATE), '-ac', '2', '-i', 'in.pcm',
      ...filterArgs, ...codec, ...rateArgs,
    ],
    `out.${format}`,
  );
}

async function transcodeStem(
  project: Project,
  stem: string,
  format: ExportFormat,
  quality: QualityPreset,
): Promise<Uint8Array> {
  const bytes = await fetchStemBytes(project, stem);
  // MP3 → MP3 is a pure remux: instant, and no generation loss.
  const codec =
    format === 'mp3'
      ? ['-c:a', 'copy']
      : format === 'wav'
        ? ['-c:a', 'pcm_s16le']
        : encodeArgs(format, quality);
  return runFFmpeg('stem.mp3', bytes, ['-i', 'stem.mp3', ...codec], `out.${format}`);
}

// --- Public API (mirrors the backend's ExportResponse contract) -----------
/** Blob URLs are pooled per slot so the two kinds of export don't free each
 *  other's: an audio bounce must not revoke the URL the video player is
 *  currently playing from. */
type ExportSlot = 'audio' | 'video';
const liveUrls: Record<ExportSlot, Set<string>> = { audio: new Set(), video: new Set() };

/** Drop a blob URL early — the video preview calls this when it's dismissed. */
export function releaseExportUrl(url: string): void {
  for (const pool of Object.values(liveUrls)) {
    if (pool.delete(url)) URL.revokeObjectURL(url);
  }
}

export function toResponse(
  bytes: Uint8Array | Blob,
  filename: string,
  format: string,
  slot: ExportSlot = 'audio',
): ExportResponse {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: MIME[format] ?? 'application/octet-stream' });
  // Free earlier exports of this kind now that a new one supersedes them.
  const pool = liveUrls[slot];
  pool.forEach((url) => URL.revokeObjectURL(url));
  pool.clear();
  const downloadUrl = URL.createObjectURL(blob);
  pool.add(downloadUrl);
  // Audio exports get a generous fallback window — users linger on the save
  // dialog. Video URLs stay alive: the preview player holds them until it is
  // dismissed or the next render replaces it.
  if (slot === 'audio') {
    setTimeout(() => releaseExportUrl(downloadUrl), 600_000);
  }
  return {
    exportId: crypto.randomUUID(),
    filename,
    sizeBytes: blob.size,
    format,
    downloadUrl,
  };
}

export async function demoExportStem(
  project: Project,
  stem: string,
  format: ExportFormat,
  options?: ExportOptions,
): Promise<ExportResponse> {
  try {
    const bytes = await transcodeStem(project, stem, format, options?.quality ?? 'standard');
    return toResponse(bytes, `${project.title} - ${stem}.${format}`, format);
  } finally {
    setPhase(IDLE_PHASE);
  }
}

export async function demoExportAll(
  project: Project,
  format: ExportFormat,
  options?: ExportOptions,
): Promise<ExportResponse> {
  try {
    const members: Record<string, Uint8Array> = {};
    for (const s of project.stems) {
      members[`${s.type}.${format}`] = await transcodeStem(
        project,
        s.type,
        format,
        options?.quality ?? 'standard',
      );
    }
    // level 0: stems are already compressed (or huge WAVs) — speed over size.
    const zipped = zipSync(members, { level: 0 });
    return toResponse(
      new Blob([zipped as BlobPart], { type: MIME.zip }),
      `${project.title} - stems.zip`,
      'zip',
    );
  } finally {
    setPhase(IDLE_PHASE);
  }
}

export async function demoExportMix(
  project: Project,
  format: ExportFormat,
  tracks: Record<string, TrackMixSpec>,
  options?: ExportOptions,
): Promise<ExportResponse> {
  try {
    const rendered = await renderMix(project, tracks);
    const pcm = interleaveClipSafe(rendered);
    const filters = buildDemoMixFilters(options, rendered.length / DECODE_RATE);
    const bytes = await encodePcm(pcm, format, options?.quality ?? 'standard', filters);
    return toResponse(bytes, `${project.title} - mix.${format}`, format);
  } finally {
    setPhase(IDLE_PHASE);
  }
}
