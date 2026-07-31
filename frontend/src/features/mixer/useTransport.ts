import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ORIGINAL_ID,
  TransportController,
  type Audition,
  type LoopRegion,
  type TrackState,
} from '../../lib/transport';
import { FLAT_BANDS } from '../../lib/equalizer';
import type { Project } from '../../types';

export interface EqState {
  enabled: boolean;
  preamp: number;
  bands: number[];
}

const EQ_OFF: EqState = { enabled: false, preamp: 0, bands: FLAT_BANDS };

export interface TransportApi {
  loading: boolean;
  error: string | null;
  position: number;
  duration: number;
  playing: boolean;
  audition: Audition;
  stems: TrackState[];
  original: TrackState | null;
  rate: number;
  loop: LoopRegion | null;
  toggle: () => void;
  seek: (pos: number) => void;
  nudge: (delta: number) => void;
  setVolume: (id: string, v: number) => void;
  setMuted: (id: string, m: boolean) => void;
  setSolo: (id: string, s: boolean) => void;
  setAudition: (mode: Audition) => void;
  setRate: (rate: number) => void;
  setLoop: (region: LoopRegion | null) => void;
  reset: () => void;
  eq: EqState;
  setEqEnabled: (on: boolean) => void;
  setEqBand: (index: number, db: number) => void;
  setEqPreamp: (db: number) => void;
  setEqCurve: (preamp: number, bands: number[]) => void;
  resetEq: () => void;
  /** Master-bus analyser for the spectrum display. A getter, not a value —
   *  the controller is built inside the load effect, so a value captured at
   *  render time would be null on the first paint. */
  getAnalyser: () => AnalyserNode | null;
  /** AudioContext rate, needed to map FFT bins onto frequency bands. */
  getSampleRate: () => number;
}

/** Loads a project's stems + original into a TransportController and exposes
 *  reactive mixer state to React. */
export function useTransport(project: Project): TransportApi {
  const ctrlRef = useRef<TransportController | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [stems, setStems] = useState<TrackState[]>([]);
  const [original, setOriginal] = useState<TrackState | null>(null);
  const [audition, setAuditionState] = useState<Audition>('stems');
  const [rate, setRateState] = useState(1);
  const [loop, setLoopState] = useState<LoopRegion | null>(null);
  const [eq, setEqState] = useState<EqState>(EQ_OFF);

  const sync = useCallback(() => {
    const c = ctrlRef.current;
    if (!c) return;
    setStems(c.getStates());
    setOriginal(c.getOriginalState());
    setAuditionState(c.getAudition());
    setRateState(c.rate);
    setLoopState(c.loop);
    setEqState(c.getEqState());
  }, []);

  useEffect(() => {
    let cancelled = false;
    const ctrl = new TransportController();
    ctrlRef.current = ctrl;
    ctrl.onTick = (pos, dur, isPlaying) => {
      setPosition(pos);
      setDuration(dur);
      setPlaying(isPlaying);
    };
    ctrl.onEnded = () => setPlaying(false);

    (async () => {
      try {
        const base = `/api/projects/${project.id}`;
        await ctrl.loadTrack(ORIGINAL_ID, `${base}/audio/original`, true);
        for (const stem of project.stems) {
          if (cancelled) return;
          await ctrl.loadTrack(stem.type, `${base}/audio/stems/${stem.type}`);
        }
        if (cancelled) return;
        setDuration(ctrl.duration);
        sync();
        setLoading(false);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : 'Failed to load audio');
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      ctrl.dispose();
      ctrlRef.current = null;
    };
  }, [project.id, project.stems, sync]);

  const toggle = useCallback(() => ctrlRef.current?.toggle(), []);
  const seek = useCallback((pos: number) => ctrlRef.current?.seek(pos), []);
  const setVolume = useCallback(
    (id: string, v: number) => {
      ctrlRef.current?.setVolume(id, v);
      sync();
    },
    [sync],
  );
  const setMuted = useCallback(
    (id: string, m: boolean) => {
      ctrlRef.current?.setMuted(id, m);
      sync();
    },
    [sync],
  );
  const setSolo = useCallback(
    (id: string, s: boolean) => {
      ctrlRef.current?.setSolo(id, s);
      sync();
    },
    [sync],
  );
  const setAudition = useCallback(
    (mode: Audition) => {
      ctrlRef.current?.setAudition(mode);
      sync();
    },
    [sync],
  );
  const setRate = useCallback(
    (r: number) => {
      ctrlRef.current?.setRate(r);
      sync();
    },
    [sync],
  );
  const setLoop = useCallback(
    (region: LoopRegion | null) => {
      ctrlRef.current?.setLoop(region);
      sync();
    },
    [sync],
  );
  const nudge = useCallback((delta: number) => {
    const c = ctrlRef.current;
    if (c) c.seek(c.getPosition() + delta);
  }, []);
  const reset = useCallback(() => {
    ctrlRef.current?.reset();
    sync();
  }, [sync]);
  const setEqEnabled = useCallback(
    (on: boolean) => {
      ctrlRef.current?.setEqEnabled(on);
      sync();
    },
    [sync],
  );
  const setEqBand = useCallback(
    (index: number, db: number) => {
      ctrlRef.current?.setEqBand(index, db);
      sync();
    },
    [sync],
  );
  const setEqPreamp = useCallback(
    (db: number) => {
      ctrlRef.current?.setEqPreamp(db);
      sync();
    },
    [sync],
  );
  const setEqCurve = useCallback(
    (preamp: number, bands: number[]) => {
      ctrlRef.current?.setEqCurve(preamp, bands);
      sync();
    },
    [sync],
  );
  const resetEq = useCallback(() => {
    ctrlRef.current?.resetEq();
    sync();
  }, [sync]);
  const getAnalyser = useCallback(() => ctrlRef.current?.getAnalyser() ?? null, []);
  const getSampleRate = useCallback(() => ctrlRef.current?.sampleRate ?? 48000, []);

  return {
    loading,
    error,
    position,
    duration,
    playing,
    audition,
    stems,
    original,
    rate,
    loop,
    toggle,
    seek,
    nudge,
    setVolume,
    setMuted,
    setSolo,
    setAudition,
    setRate,
    setLoop,
    reset,
    eq,
    setEqEnabled,
    setEqBand,
    setEqPreamp,
    setEqCurve,
    resetEq,
    getAnalyser,
    getSampleRate,
  };
}
