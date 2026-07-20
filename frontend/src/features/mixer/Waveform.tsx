import { useEffect, useRef, useState } from 'react';

interface Props {
  projectId: string;
  track: string;
  progress: number; // 0..1 playback position
  onSeek: (fraction: number) => void;
  color?: string;
  dim?: boolean;
}

interface WaveformData {
  peaks: number[];
}

// Simple in-memory cache so switching views doesn't refetch.
const cache = new Map<string, number[]>();

/** Canvas amplitude overview with a playback-progress overlay and click-to-seek. */
export function Waveform({ projectId, track, progress, onSeek, dim }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[] | null>(cache.get(`${projectId}/${track}`) ?? null);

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
    const playedColor = styles.getPropertyValue('--accent').trim() || '#6d8cff';
    const unplayedColor = dim ? '#3a3f4c' : styles.getPropertyValue('--border-strong').trim() || '#4a5163';

    for (let i = 0; i < n; i++) {
      const x = (i / n) * w;
      const amp = Math.max(1, (peaks[i] ?? 0) * (h / 2 - 1));
      ctx.fillStyle = i <= played ? playedColor : unplayedColor;
      ctx.fillRect(x, mid - amp, Math.max(1, w / n - 0.5), amp * 2);
    }
  }, [peaks, progress, dim]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const fraction = (e.clientX - rect.left) / rect.width;
    onSeek(Math.max(0, Math.min(1, fraction)));
  };

  return (
    <canvas
      ref={canvasRef}
      className="waveform-canvas"
      onClick={handleClick}
      role="slider"
      aria-label={`${track} waveform, click to seek`}
      aria-valuenow={Math.round(progress * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
    />
  );
}
