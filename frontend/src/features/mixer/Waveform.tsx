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
    const playedColor = color || styles.getPropertyValue('--accent').trim() || '#6d8cff';
    const unplayedColor = dim
      ? '#3a3f4c'
      : styles.getPropertyValue('--border-strong').trim() || '#4a5163';

    // Region shading sits behind the peaks so the selection reads as a highlight.
    const region = drag ? { start: Math.min(drag.from, drag.to), end: Math.max(drag.from, drag.to) } : loop;
    if (region && region.end > region.start) {
      ctx.fillStyle = 'rgba(255, 196, 84, 0.14)';
      ctx.fillRect(region.start * w, 0, (region.end - region.start) * w, h);
      ctx.fillStyle = 'rgba(255, 196, 84, 0.55)';
      ctx.fillRect(region.start * w, 0, 1, h);
      ctx.fillRect(region.end * w - 1, 0, 1, h);
    }

    for (let i = 0; i < n; i++) {
      const x = (i / n) * w;
      const amp = Math.max(1, (peaks[i] ?? 0) * (h / 2 - 1));
      ctx.fillStyle = i <= played ? playedColor : unplayedColor;
      ctx.fillRect(x, mid - amp, Math.max(1, w / n - 0.5), amp * 2);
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

  return (
    <canvas
      ref={canvasRef}
      className="waveform-canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setDrag(null)}
      role="slider"
      aria-label={`${track} waveform — click to seek, drag to loop a section`}
      aria-valuenow={Math.round(progress * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    />
  );
}
