/**
 * Progress toast for the demo's in-browser FFmpeg exports: first the one-time
 * engine download (~31 MB), then per-export encode progress. Renders nothing
 * while idle. Only mounted in demo builds — the local app exports via the
 * backend and never loads ffmpeg.wasm.
 */
import { useSyncExternalStore } from 'react';
import { getExportPhase, subscribeExportPhase } from '../lib/exportProgress';

const mb = (n: number) => Math.max(0, n / (1024 * 1024)).toFixed(0);

const eta = (s: number) =>
  s >= 90 ? `~${Math.round(s / 60)} min left` : `~${Math.max(5, Math.round(s / 5) * 5)}s left`;

export function DemoExportProgress() {
  const phase = useSyncExternalStore(subscribeExportPhase, getExportPhase);
  if (phase.kind === 'idle') return null;

  return (
    <div className="demo-export-toast card" role="status" aria-live="polite">
      <span className="demo-export-spinner" aria-hidden>⟳</span>
      {phase.kind === 'engine' ? (
        <>
          Loading FFmpeg engine ({mb(phase.loadedBytes)} / {mb(phase.totalBytes)} MB) — one-time
          download
        </>
      ) : phase.kind === 'render' ? (
        <>Rendering mix…</>
      ) : phase.kind === 'sketch' ? (
        <>
          Drawing the sketch… {Math.round(phase.ratio * 100)}%
          {phase.etaSeconds !== null && ` · ${eta(phase.etaSeconds)}`}
        </>
      ) : phase.kind === 'video' ? (
        <>
          Rendering video in your browser… {Math.round(phase.ratio * 100)}%
          {phase.etaSeconds !== null && ` · ${eta(phase.etaSeconds)}`}
        </>
      ) : (
        <>Encoding in your browser… {Math.round(phase.ratio * 100)}%</>
      )}
    </div>
  );
}
