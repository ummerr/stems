import { useCallback, useEffect, useRef, useState } from 'react';

interface Props {
  projectId: string;
  track: string;
  progress: number; // 0..1 playback position
  onSeek: (fraction: number) => void;
  /** Drag across the waveform to define an A–B loop, as 0..1 fractions. */
  onSelectRegion?: (start: number, end: number) => void;
  /** Active loop region as 0..1 fractions, shaded behind the peaks. */
  loop?: { start: number; end: number } | null;
  color?: string;
  dim?: boolean;
}

interface WaveformData {
  peaks: number[];
}

// Simple in-memory cache so switching views doesn't refetch.
const cache = new Map<string, number[]>();

// A press that moves less than this is a click (seek), not a region drag.
const DRAG_THRESHOLD = 0.01;

/** Canvas amplitude overview with a playback-progress overlay, click-to-seek and
 *  drag-to-loop. */
export function Waveform({
  projectId,
  track,
  progress,
  onSeek,
  onSelectRegion,
  loop,
  color,
  dim,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(cache.get(`${projectId}/${track}`) ?? null);
  // Region being dragged right now — drawn as a preview until mouseup commits it.
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);

  useEffect(() => {
    const key = `${projectId}/${track}`;
    if (cache.has(key)) {
      setPeaks(cache.get(key)!);
      return;
    }
    let cancelled = false;
    fetch(`/api/projects/${projectId}/waveforms/${track}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: WaveformData) => {
        if (cancelled) return;
        cache.set(key, d.peaks);
        setPeaks(d.peaks);
      })
      .catch(() => {
        if (!cancelled) setPeaks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, track]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !peaks) return;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const mid = h / 2;
    const n = peaks.length || 1;
    const played = Math.floor(progress * n);

    const styles = getComputedStyle(document.documentElement);
    const cssVar = (name: string, fallback: string) =>
      styles.getPropertyValue(name).trim() || fallback;
    const playedColor = color || cssVar('--lcd', '#18e018');
    const unplayedColor = dim ? '#1e2a1e' : cssVar('--lcd-dim', '#0a7a0a');

    // Region shading sits behind the peaks so the selection reads as a highlight.
    const region = drag ? { start: Math.min(drag.from, drag.to), end: Math.max(drag.from, drag.to) } : loop;
    if (region && region.end > region.start) {
      ctx.fillStyle = 'rgba(224, 192, 24, 0.16)';
      ctx.fillRect(region.start * w, 0, (region.end - region.start) * w, h);
      ctx.fillStyle = cssVar('--lcd-amber', '#e0c018');
      ctx.fillRect(region.start * w, 0, 1, h);
      ctx.fillRect(region.end * w - 1, 0, 1, h);
    }

    // Bars land on a fixed 3px pitch and quantize to a 2px vertical grid, so
    // the overview reads as a bitmap display rather than a smooth envelope.
    const PITCH = 3;
    const BAR_W = 2;
    const STEP = 2;
    const maxAmp = h / 2 - 1;
    const cols = Math.max(1, Math.floor(w / PITCH));
    for (let c = 0; c < cols; c++) {
      // One column can span several peak buckets; take the loudest.
      const from = Math.floor((c / cols) * n);
      const to = Math.max(from + 1, Math.floor(((c + 1) / cols) * n));
      let peak = 0;
      for (let i = from; i < to && i < n; i++) {
        if ((peaks[i] ?? 0) > peak) peak = peaks[i] ?? 0;
      }
      const amp = Math.max(STEP, Math.round((peak * maxAmp) / STEP) * STEP);
      ctx.fillStyle = from <= played ? playedColor : unplayedColor;
      ctx.fillRect(c * PITCH, Math.round(mid - amp), BAR_W, amp * 2);
    }
  }, [peaks, progress, dim, color, loop, drag]);

  const fractionAt = (clientX: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const f = fractionAt(e.clientX, e.currentTarget);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ from: f, to: f });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drag) return;
    setDrag({ from: drag.from, to: fractionAt(e.clientX, e.currentTarget) });
  };

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!drag) return;
      const to = fractionAt(e.clientX, e.currentTarget);
      const start = Math.min(drag.from, to);
      const end = Math.max(drag.from, to);
      setDrag(null);
      // Too short to be a deliberate region — treat the gesture as a plain seek.
      if (end - start < DRAG_THRESHOLD || !onSelectRegion) onSeek(to);
      else onSelectRegion(start, end);
    },
    [drag, onSeek, onSelectRegion],
  );

  // role="slider" is a promise of keyboard operability; without this the
  // canvas could not even be focused, and the role was a lie to AT.
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLCanvasElement>) => {
      const step = e.shiftKey ? 0.1 : 0.02;
      let next: number | null = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = progress + step;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = progress - step;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = 1;
      if (next === null) return;
      e.preventDefault();
      e.stopPropagation(); // the mixer's global arrow handler would double-seek
      onSeek(Math.max(0, Math.min(1, next)));
    },
    [progress, onSeek],
  );

  return (
    <canvas
      ref={canvasRef}
      className="waveform-canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDrag(null)}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="slider"
      aria-label={`${track} waveform — arrow keys to seek, drag to loop a section`}
      aria-valuenow={Math.round(progress * 100)}
      aria-valuetext={`${Math.round(progress * 100)} percent`}
      aria-valuemin={0}
      aria-valuemax={100}
    />
  );
}
