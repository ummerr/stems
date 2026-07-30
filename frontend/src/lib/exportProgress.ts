/**
 * Progress store for in-browser demo exports. Lives apart from ffmpegExport
 * so UI can subscribe without pulling the (lazily-loaded) FFmpeg module into
 * the main bundle. Plain observable: the writer is the fetch shim, not React.
 */

export type ExportPhase =
  | { kind: 'idle' }
  | { kind: 'engine'; loadedBytes: number; totalBytes: number }
  | { kind: 'encode'; ratio: number }
  | { kind: 'render' }
  | { kind: 'sketch'; ratio: number; etaSeconds: number | null }
  | { kind: 'video'; ratio: number; etaSeconds: number | null };

export const IDLE_PHASE: ExportPhase = { kind: 'idle' };

let phase: ExportPhase = IDLE_PHASE;
const listeners = new Set<() => void>();

export function setExportPhase(next: ExportPhase): void {
  phase = next;
  listeners.forEach((l) => l());
}

export function getExportPhase(): ExportPhase {
  return phase;
}

export function subscribeExportPhase(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
