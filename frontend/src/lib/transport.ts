import { EQ_FREQUENCIES, EQ_Q, FLAT_BANDS, clampDb, dbToGain } from './equalizer';

/**
 * TransportController — the single source of truth for synchronized playback.
 *
 * Design (spec §10): one AudioContext, one clock. Every track (each stem plus the
 * original) is decoded into an AudioBuffer up front. On play we create one
 * AudioBufferSourceNode per track and start them all at the *same* context time,
 * so they are sample-accurately in sync. Audibility (volume / mute / solo /
 * original-audition) is controlled purely by per-track GainNodes, which can be
 * changed live without restarting — so toggling mute or solo never desyncs.
 *
 * Seeking is the one operation that must recreate sources (an AudioBufferSource
 * can't be repositioned), and because they're all recreated and restarted on the
 * same clock, sync is preserved across seeks too.
 *
 * The original track is an alternate audition source: in "stems" mode it is
 * silent; in "original" mode the stems are silent and only the original plays.
 */

export type Audition = 'stems' | 'original';

export interface TrackState {
  id: string;
  volume: number; // 0..1 (can exceed 1 if desired; UI caps at ~1.5)
  muted: boolean;
  solo: boolean;
  loaded: boolean;
}

export const ORIGINAL_ID = '__original__';

/** An A–B region to loop over, in seconds. `end` is always > `start`. */
export interface LoopRegion {
  start: number;
  end: number;
}

export const MIN_LOOP = 0.25; // seconds — below this a drag is treated as a seek

/** 2048 gives 1024 bins (~23 Hz each at 48 kHz). 1024 would be cheaper, but
 *  its 47 Hz bins collapse the bottom third of a log-spaced display into one
 *  bar apiece and the bass end stops moving. */
export const ANALYSER_FFT_SIZE = 2048;

export interface GainInput {
  id: string;
  volume: number;
  muted: boolean;
  solo: boolean;
  isOriginal: boolean;
}

/**
 * Pure mixer gain resolution — the audible-level rule set, extracted so it can be
 * unit-tested without a real AudioContext.
 *
 * - In "original" audition, only the original is audible (at its volume); every
 *   stem is silent, and the original is silent in "stems" mode.
 * - Solo wins over nothing-soloed: if any stem is soloed, non-soloed stems drop
 *   to 0. Muted always drops to 0.
 */
export function computeGains(tracks: GainInput[], audition: Audition): Record<string, number> {
  const anySolo = tracks.some((t) => !t.isOriginal && t.solo);
  const out: Record<string, number> = {};
  for (const t of tracks) {
    if (t.isOriginal) {
      out[t.id] = audition === 'original' ? t.volume : 0;
    } else if (audition === 'original') {
      out[t.id] = 0;
    } else if (t.muted) {
      out[t.id] = 0;
    } else if (anySolo && !t.solo) {
      out[t.id] = 0;
    } else {
      out[t.id] = t.volume;
    }
  }
  return out;
}

interface InternalTrack {
  id: string;
  buffer: AudioBuffer | null;
  gain: GainNode;
  source: AudioBufferSourceNode | null;
  volume: number;
  muted: boolean;
  solo: boolean;
  isOriginal: boolean;
}

const RAMP = 0.015; // seconds — short gain ramp to avoid clicks

/**
 * Fold the mixer's stem state (volume/mute/solo) into the per-track gain/muted
 * map the export API expects. Solo is resolved here — the backend only sees
 * gain + muted (spec §9). Original is never included in a stem mix.
 */
export function buildMixTracks(
  stems: { id: string; volume: number; muted: boolean; solo: boolean }[],
): Record<string, { gain: number; muted: boolean }> {
  const inputs: GainInput[] = stems.map((s) => ({ ...s, isOriginal: false }));
  const gains = computeGains(inputs, 'stems');
  const out: Record<string, { gain: number; muted: boolean }> = {};
  for (const s of stems) {
    const g = gains[s.id] ?? 0;
    out[s.id] = { gain: g, muted: g <= 0 };
  }
  return out;
}

export class TransportController {
  private ctx: AudioContext;
  private master: GainNode;
  private preamp: GainNode;
  private eqFilters: BiquadFilterNode[] = [];
  private eqBands: number[] = [...FLAT_BANDS];
  private eqPreamp = 0;
  private eqOn = false;
  private analyser: AnalyserNode;
  private tracks = new Map<string, InternalTrack>();
  private stemOrder: string[] = [];

  private playing = false;
  private startCtxTime = 0; // ctx.currentTime when playback began
  private startOffset = 0; // position (s) playback began from
  private pausedPosition = 0;
  private _duration = 0;
  private audition: Audition = 'stems';
  private _rate = 1;
  private _loop: LoopRegion | null = null;

  onTick: ((position: number, duration: number, playing: boolean) => void) | null = null;
  onEnded: (() => void) | null = null;
  private raf: number | null = null;

  constructor() {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.preamp = this.ctx.createGain();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = ANALYSER_FFT_SIZE;
    this.analyser.smoothingTimeConstant = 0.75;

    // master → preamp → [10 peaking filters] → analyser → destination.
    //
    // The analyser sits at the *end* so the spectrum shows the equalized
    // signal — pull a band down and you watch those bars drop.
    let node: AudioNode = this.preamp;
    for (const hz of EQ_FREQUENCIES) {
      const f = this.ctx.createBiquadFilter();
      f.type = 'peaking';
      f.frequency.value = hz;
      f.Q.value = EQ_Q;
      f.gain.value = 0;
      node.connect(f);
      node = f;
      this.eqFilters.push(f);
    }
    this.master.connect(this.preamp);
    node.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);
  }

  /** The master-bus analyser, for visualizers. Live for the controller's
   *  whole life — no need to guard for load state. */
  getAnalyser(): AnalyserNode {
    return this.analyser;
  }

  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  // --- Equalizer --------------------------------------------------------
  /** Bypass is done by flattening the filters rather than rewiring them —
   *  a peaking filter at 0 dB is transparent, and it avoids the click that
   *  disconnecting mid-playback would cause. */
  setEqEnabled(on: boolean): void {
    this.eqOn = on;
    this.applyEq();
  }

  setEqBand(index: number, db: number): void {
    if (index < 0 || index >= this.eqFilters.length) return;
    this.eqBands[index] = clampDb(db);
    this.applyEq();
  }

  setEqPreamp(db: number): void {
    this.eqPreamp = clampDb(db);
    this.applyEq();
  }

  /** Set every band at once, as a preset does. Turns the EQ on, since
   *  choosing a preset and hearing nothing would be baffling. */
  setEqCurve(preamp: number, bands: number[]): void {
    this.eqPreamp = clampDb(preamp);
    this.eqBands = Array.from({ length: this.eqFilters.length }, (_, i) => clampDb(bands[i] ?? 0));
    this.eqOn = true;
    this.applyEq();
  }

  resetEq(): void {
    this.eqPreamp = 0;
    this.eqBands = [...FLAT_BANDS];
    this.applyEq();
  }

  getEqState(): { enabled: boolean; preamp: number; bands: number[] } {
    return { enabled: this.eqOn, preamp: this.eqPreamp, bands: [...this.eqBands] };
  }

  private applyEq(): void {
    const now = this.ctx.currentTime;
    const on = this.eqOn;
    this.preamp.gain.cancelScheduledValues(now);
    this.preamp.gain.setTargetAtTime(on ? dbToGain(this.eqPreamp) : 1, now, RAMP);
    this.eqFilters.forEach((f, i) => {
      f.gain.cancelScheduledValues(now);
      f.gain.setTargetAtTime(on ? this.eqBands[i] : 0, now, RAMP);
    });
  }

  // --- Loading ----------------------------------------------------------
  async loadTrack(id: string, url: string, isOriginal = false): Promise<void> {
    const gain = this.ctx.createGain();
    gain.connect(this.master);
    const track: InternalTrack = {
      id,
      buffer: null,
      gain,
      source: null,
      volume: 1,
      muted: false,
      solo: false,
      isOriginal,
    };
    this.tracks.set(id, track);
    if (!isOriginal) this.stemOrder.push(id);

    const res = await fetch(url);
    if (!res.ok) throw new Error(`Failed to load audio (${res.status})`);
    const arr = await res.arrayBuffer();
    track.buffer = await this.ctx.decodeAudioData(arr);
    this._duration = Math.max(this._duration, track.buffer.duration);
    this.applyGains();
  }

  // --- Transport --------------------------------------------------------
  async play(): Promise<void> {
    if (this.playing) return;
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    let offset = this.pausedPosition;
    if (offset >= this._duration) offset = 0; // restart from top if at end
    // Pressing play with the playhead outside an active loop drops it into the region.
    if (this._loop && (offset < this._loop.start || offset >= this._loop.end)) {
      offset = this._loop.start;
    }
    this.startSources(offset);
    this.playing = true;
    this.startCtxTime = this.ctx.currentTime;
    this.startOffset = offset;
    this.tick();
  }

  pause(): void {
    if (!this.playing) return;
    this.pausedPosition = this.getPosition();
    this.stopSources();
    this.playing = false;
    this.emitTick();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else void this.play();
  }

  seek(position: number): void {
    const clamped = Math.max(0, Math.min(position, this._duration));
    this.pausedPosition = clamped;
    if (this.playing) {
      this.stopSources();
      this.startSources(clamped);
      this.startCtxTime = this.ctx.currentTime;
      this.startOffset = clamped;
    }
    this.emitTick();
  }

  stop(): void {
    this.stopSources();
    this.playing = false;
    this.pausedPosition = 0;
    this.emitTick();
  }

  getPosition(): number {
    if (!this.playing) return this.pausedPosition;
    // Sources run at `_rate`, so wall-clock elapsed maps to rate-scaled media time.
    const pos = this.startOffset + (this.ctx.currentTime - this.startCtxTime) * this._rate;
    return Math.min(pos, this._duration);
  }

  get duration(): number {
    return this._duration;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  // --- Mixer controls ---------------------------------------------------
  setVolume(id: string, volume: number): void {
    const t = this.tracks.get(id);
    if (!t) return;
    t.volume = volume;
    this.applyGains();
  }

  setMuted(id: string, muted: boolean): void {
    const t = this.tracks.get(id);
    if (!t) return;
    t.muted = muted;
    this.applyGains();
  }

  setSolo(id: string, solo: boolean): void {
    const t = this.tracks.get(id);
    if (!t) return;
    t.solo = solo;
    this.applyGains();
  }

  setAudition(mode: Audition): void {
    this.audition = mode;
    this.applyGains();
  }

  getAudition(): Audition {
    return this.audition;
  }

  /** Playback speed. Sources can't be re-rated in place without drift, so a live
   *  change re-anchors the clock at the current position. */
  setRate(rate: number): void {
    const next = Math.max(0.25, Math.min(rate, 2));
    if (next === this._rate) return;
    const pos = this.getPosition();
    this._rate = next;
    if (this.playing) {
      this.stopSources();
      this.startSources(pos);
      this.startCtxTime = this.ctx.currentTime;
      this.startOffset = pos;
    } else {
      this.pausedPosition = pos;
    }
    this.emitTick();
  }

  get rate(): number {
    return this._rate;
  }

  /** Set (or clear, with null) the A–B loop region. Regions shorter than
   *  MIN_LOOP are rejected so a stray click can't trap playback. */
  setLoop(region: LoopRegion | null): void {
    if (!region) {
      this._loop = null;
      this.emitTick();
      return;
    }
    const start = Math.max(0, Math.min(region.start, this._duration));
    const end = Math.max(0, Math.min(region.end, this._duration));
    if (end - start < MIN_LOOP) return;
    this._loop = { start, end };
    this.emitTick();
  }

  get loop(): LoopRegion | null {
    return this._loop;
  }

  reset(): void {
    for (const t of this.tracks.values()) {
      t.volume = 1;
      t.muted = false;
      t.solo = false;
    }
    this.audition = 'stems';
    this.applyGains();
  }

  getStates(): TrackState[] {
    return this.stemOrder
      .map((id) => this.tracks.get(id))
      .filter((t): t is InternalTrack => !!t)
      .map((t) => ({
        id: t.id,
        volume: t.volume,
        muted: t.muted,
        solo: t.solo,
        loaded: t.buffer !== null,
      }));
  }

  getOriginalState(): TrackState | null {
    const t = this.tracks.get(ORIGINAL_ID);
    if (!t) return null;
    return { id: t.id, volume: t.volume, muted: t.muted, solo: t.solo, loaded: t.buffer !== null };
  }

  dispose(): void {
    this.stopSources();
    if (this.raf) cancelAnimationFrame(this.raf);
    void this.ctx.close();
  }

  // --- Internals --------------------------------------------------------
  private applyGains(): void {
    const inputs: GainInput[] = [...this.tracks.values()].map((t) => ({
      id: t.id,
      volume: t.volume,
      muted: t.muted,
      solo: t.solo,
      isOriginal: t.isOriginal,
    }));
    const gains = computeGains(inputs, this.audition);
    const now = this.ctx.currentTime;
    for (const t of this.tracks.values()) {
      t.gain.gain.cancelScheduledValues(now);
      t.gain.gain.setTargetAtTime(gains[t.id] ?? 0, now, RAMP);
    }
  }

  private startSources(offset: number): void {
    const startAt = this.ctx.currentTime + 0.03; // tiny shared lookahead
    for (const t of this.tracks.values()) {
      if (!t.buffer) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = t.buffer;
      src.connect(t.gain);
      t.source = src;
      src.playbackRate.value = this._rate;
      const startOffset = Math.min(offset, Math.max(0, t.buffer.duration - 0.001));
      src.start(startAt, startOffset);
    }
    this.applyGains();
  }

  private stopSources(): void {
    for (const t of this.tracks.values()) {
      if (t.source) {
        try {
          t.source.stop();
        } catch {
          // already stopped
        }
        t.source.disconnect();
        t.source = null;
      }
    }
  }

  private tick = (): void => {
    if (!this.playing) return;
    const pos = this.getPosition();
    // Loop wrap takes priority over end-of-track so a region at the very end
    // keeps cycling instead of stopping.
    if (this._loop && pos >= this._loop.end) {
      this.seek(this._loop.start);
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    if (pos >= this._duration) {
      this.stopSources();
      this.playing = false;
      this.pausedPosition = this._duration;
      this.emitTick();
      this.onEnded?.();
      return;
    }
    this.emitTick();
    this.raf = requestAnimationFrame(this.tick);
  };

  private emitTick(): void {
    this.onTick?.(this.getPosition(), this._duration, this.playing);
  }
}
