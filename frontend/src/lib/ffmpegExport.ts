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
import { DEMO_BASE } from './demo';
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
};

// --- Engine singleton -----------------------------------------------------
let enginePromise: Promise<FFmpeg> | null = null;

function getFFmpeg(): Promise<FFmpeg> {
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
        setPhase({ kind: 'encode', ratio: Math.min(1, Math.max(0, progress)) });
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
async function fetchStemBytes(stem: string): Promise<Uint8Array> {
  const res = await fetch(`${DEMO_BASE}/stems/${stem}.mp3`);
  if (!res.ok) throw new Error(`demo stem '${stem}' missing (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function decodeStem(stem: string): Promise<AudioBuffer> {
  const bytes = await fetchStemBytes(stem);
  // Decode on an offline context pinned to 44.1k so the device's output rate
  // (often 48k) never skews the render.
  const scratch = new OfflineAudioContext(2, 1, DECODE_RATE);
  return scratch.decodeAudioData(bytes.buffer as ArrayBuffer);
}

async function renderMix(tracks: Record<string, TrackMixSpec>): Promise<AudioBuffer> {
  const audible = Object.entries(tracks).filter(([, t]) => !t.muted && t.gain > 0);
  if (audible.length === 0) {
    throw new Error('No audible stems to export (all muted or zero gain).');
  }
  const buffers = await Promise.all(audible.map(([stem]) => decodeStem(stem)));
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

/** The mix post-processing chain, mirroring the backend's order:
 *  fades → tempo/pitch → loudnorm (single-pass here — good enough for a
 *  demo, and it keeps every export to one FFmpeg run). */
export function buildDemoMixFilters(options: ExportOptions | undefined, durationS: number): string[] {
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
  if (options.loudnessNormalize) {
    filters.push(`loudnorm=I=${options.loudnessTargetLufs}:TP=-1:LRA=11`);
  }
  return filters;
}

// --- FFmpeg jobs ----------------------------------------------------------
async function runFFmpeg(
  inputName: string,
  inputBytes: Uint8Array,
  args: string[],
  outputName: string,
): Promise<Uint8Array> {
  const ffmpeg = await getFFmpeg();
  setPhase({ kind: 'encode', ratio: 0 });
  try {
    await ffmpeg.writeFile(inputName, inputBytes);
    const code = await ffmpeg.exec([...args, outputName]);
    if (code !== 0) throw new Error(`FFmpeg exited with code ${code}`);
    const data = (await ffmpeg.readFile(outputName)) as Uint8Array;
    return data;
  } finally {
    // Keep MEMFS small between jobs; ignore files that were never written.
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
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
  stem: string,
  format: ExportFormat,
  quality: QualityPreset,
): Promise<Uint8Array> {
  const bytes = await fetchStemBytes(stem);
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
function toResponse(bytes: Uint8Array | Blob, filename: string, format: string): ExportResponse {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart], { type: MIME[format] ?? 'application/octet-stream' });
  const downloadUrl = URL.createObjectURL(blob);
  // Give the browser ample time to start the download, then free the memory.
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 60_000);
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
    const bytes = await transcodeStem(stem, format, options?.quality ?? 'standard');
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
    const rendered = await renderMix(tracks);
    const pcm = interleaveClipSafe(rendered);
    const filters = buildDemoMixFilters(options, rendered.length / DECODE_RATE);
    const bytes = await encodePcm(pcm, format, options?.quality ?? 'standard', filters);
    return toResponse(bytes, `${project.title} - mix.${format}`, format);
  } finally {
    setPhase(IDLE_PHASE);
  }
}
