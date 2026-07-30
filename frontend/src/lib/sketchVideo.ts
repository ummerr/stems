/**
 * Turns a generative sketch into video frames.
 *
 * The sketch draws to an offscreen 2D canvas; each finished frame is handed
 * to a "sink" that turns it into something FFmpeg can mux:
 *
 *   - WebCodecs (the fast path) encodes straight to an H.264 Annex-B
 *     elementary stream, which FFmpeg then muxes with `-c:v copy` — no
 *     re-encode at all, so the render costs about what the drawing costs.
 *   - Otherwise we fall back to a JPEG sequence in MEMFS and let libx264 do
 *     the work, exactly like a `-i frame%05d.jpg` job on the command line.
 *
 * WebCodecs types aren't in lib.dom, and pulling @types/dom-webcodecs in for
 * two calls isn't worth it — the minimal shapes we use are declared below.
 */

import fontUrl from '../assets/Barlow-SemiBold.ttf?url';
import type { AudioFeatures } from './audioFeatures';
import { SKETCH_FONT, createSketch, drawChrome, type SketchScene, type SketchStyle } from './sketches';
import type { VideoPreset } from './videoFilters';

/** Baseline profiles first: they never emit B-frames, so the raw Annex-B
 *  stream's decode order matches its presentation order and FFmpeg can copy
 *  it into MP4 with timestamps derived purely from the frame rate. */
const CODEC_CANDIDATES = ['avc1.42001f', 'avc1.42e01f', 'avc1.4d001f', 'avc1.640028'];

/** Bits per pixel-second. Generative art is mostly flat fills over sharp
 *  strokes, so it stays clean well below photographic rates. */
const BPP = 0.14;

const KEYFRAME_SECONDS = 2;

// --- Minimal WebCodecs surface -------------------------------------------
interface EncodedChunkLike {
  byteLength: number;
  copyTo(dst: Uint8Array): void;
}

interface VideoEncoderLike {
  readonly encodeQueueSize: number;
  readonly state: string;
  configure(config: object): void;
  encode(frame: { close(): void }, options?: { keyFrame?: boolean }): void;
  flush(): Promise<void>;
  close(): void;
}

interface VideoEncoderCtor {
  new (init: { output: (chunk: EncodedChunkLike) => void; error: (e: Error) => void }): VideoEncoderLike;
  isConfigSupported(config: object): Promise<{ supported?: boolean }>;
}

type VideoFrameCtor = new (
  source: HTMLCanvasElement,
  init: { timestamp: number; duration?: number },
) => { close(): void };

const webcodecs = globalThis as unknown as {
  VideoEncoder?: VideoEncoderCtor;
  VideoFrame?: VideoFrameCtor;
};

// --- Public shape ---------------------------------------------------------
export type SketchFrames =
  | { kind: 'h264'; bytes: Uint8Array }
  | { kind: 'jpeg'; frames: Uint8Array[] };

export interface SketchRenderRequest {
  style: SketchStyle;
  preset: VideoPreset;
  title: string;
  features: AudioFeatures;
  /** Number of frames to draw — already scaled by tempo. */
  frameCount: number;
  /** Playback-rate factor; feature frames are sampled at index * tempo. */
  tempo: number;
  onProgress: (ratio: number) => void;
  /** Polled every frame; truthy aborts the render. */
  shouldCancel: () => boolean;
}

export class SketchRenderCancelled extends Error {
  constructor() {
    super('sketch render cancelled');
    this.name = 'SketchRenderCancelled';
  }
}

// --- Font -----------------------------------------------------------------
// drawChrome asks for SKETCH_FONT by name; register the same bundled Barlow
// the drawtext styles use, so both sets of videos share their typography.
let fontLoaded: Promise<void> | null = null;

function ensureSketchFont(): Promise<void> {
  if (!fontLoaded) {
    fontLoaded = (async () => {
      if (typeof FontFace === 'undefined' || !document.fonts) return;
      const face = new FontFace(SKETCH_FONT, `url(${fontUrl})`);
      document.fonts.add(await face.load());
    })().catch(() => {
      // Not fatal — drawChrome falls back to system-ui.
      fontLoaded = null;
    });
  }
  return fontLoaded;
}

// --- Sinks ----------------------------------------------------------------
interface FrameSink {
  push(canvas: HTMLCanvasElement, index: number): Promise<void>;
  finish(): Promise<SketchFrames>;
  abort(): void;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function createH264Sink(preset: VideoPreset): Promise<FrameSink | null> {
  const { VideoEncoder, VideoFrame } = webcodecs;
  if (!VideoEncoder || !VideoFrame) return null;

  const base = {
    width: preset.width,
    height: preset.height,
    framerate: preset.fps,
    bitrate: Math.round(preset.width * preset.height * preset.fps * BPP),
    avc: { format: 'annexb' },
  };
  let config: object | null = null;
  for (const codec of CODEC_CANDIDATES) {
    try {
      const probe = { ...base, codec };
      if ((await VideoEncoder.isConfigSupported(probe)).supported) {
        config = probe;
        break;
      }
    } catch {
      // Malformed-for-this-browser codec string; try the next one.
    }
  }
  if (!config) return null;

  const chunks: Uint8Array[] = [];
  let failure: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      chunks.push(bytes);
    },
    error: (e) => {
      failure = e;
    },
  });
  encoder.configure(config);
  const keyEvery = Math.max(1, Math.round(preset.fps * KEYFRAME_SECONDS));

  return {
    async push(canvas, index) {
      if (failure) throw failure;
      // Bound the queue so a slow encoder doesn't let frames pile up in memory.
      while (encoder.encodeQueueSize > 8) await delay(4);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((index * 1e6) / preset.fps),
        duration: Math.round(1e6 / preset.fps),
      });
      try {
        encoder.encode(frame, { keyFrame: index % keyEvery === 0 });
      } finally {
        frame.close();
      }
    },
    async finish() {
      await encoder.flush();
      encoder.close();
      if (failure) throw failure;
      const total = chunks.reduce((n, c) => n + c.byteLength, 0);
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.byteLength;
      }
      return { kind: 'h264', bytes };
    },
    abort() {
      if (encoder.state !== 'closed') encoder.close();
    },
  };
}

function createJpegSink(): FrameSink {
  const frames: Uint8Array[] = [];
  return {
    async push(canvas) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86));
      if (!blob) throw new Error('could not capture a sketch frame');
      frames.push(new Uint8Array(await blob.arrayBuffer()));
    },
    async finish() {
      return { kind: 'jpeg', frames };
    },
    abort() {
      frames.length = 0;
    },
  };
}

// --- Render ---------------------------------------------------------------
/** Draw every frame of the sketch and encode it. Yields to the event loop
 *  periodically so the tab stays responsive (and the cancel button works)
 *  through what is, for a long track, a few thousand draw calls. */
export async function renderSketchFrames(req: SketchRenderRequest): Promise<SketchFrames> {
  await ensureSketchFont();
  const { preset } = req;

  // The sketch owns its own canvas so its per-frame veil never touches the
  // title; the output canvas is a fresh composite of art + chrome.
  const art = document.createElement('canvas');
  art.width = preset.width;
  art.height = preset.height;
  const out = document.createElement('canvas');
  out.width = preset.width;
  out.height = preset.height;
  const artCtx = art.getContext('2d', { alpha: false });
  const outCtx = out.getContext('2d', { alpha: false });
  if (!artCtx || !outCtx) throw new Error('this browser could not open a 2D canvas');

  const scene: SketchScene = {
    width: preset.width,
    height: preset.height,
    fps: preset.fps,
    scale: preset.width / 640,
    title: req.title,
  };
  const sketch = createSketch(req.style);
  sketch.reset(artCtx, scene);

  const sink = (await createH264Sink(preset)) ?? createJpegSink();
  const { frames } = req.features;
  try {
    for (let i = 0; i < req.frameCount; i++) {
      if (req.shouldCancel()) throw new SketchRenderCancelled();
      const f = frames[Math.min(frames.length - 1, Math.round(i * req.tempo))];
      sketch.frame(artCtx, scene, f, i);
      outCtx.drawImage(art, 0, 0);
      drawChrome(outCtx, scene);
      await sink.push(out, i);
      if (i % 6 === 0) {
        req.onProgress(i / req.frameCount);
        await delay(0);
      }
    }
    req.onProgress(1);
    return await sink.finish();
  } catch (e) {
    sink.abort();
    throw e;
  }
}
