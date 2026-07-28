import { useCallback, useState } from 'react';
import { ApiError, api, downloadExport } from '../../lib/api';
import { buildMixTracks, type TrackState } from '../../lib/transport';
import type { ExportFormat, ExportOptions } from '../../types';

type Busy = null | 'mix' | 'all' | `stem:${string}`;

export interface ExportApi {
  busy: Busy;
  error: string | null;
  clearError: () => void;
  exportStem: (stem: string, format: ExportFormat, options?: ExportOptions) => Promise<void>;
  exportAll: (format: ExportFormat, options?: ExportOptions) => Promise<void>;
  exportMix: (format: ExportFormat, stems: TrackState[], options?: ExportOptions) => Promise<void>;
}

export function useExport(projectId: string): ExportApi {
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (key: Busy, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? [e.detail.message, e.detail.nextAction].filter(Boolean).join(' ')
          : e instanceof Error
            ? e.message
            : 'Export failed',
      );
    } finally {
      setBusy(null);
    }
  }, []);

  const exportStem = useCallback(
    (stem: string, format: ExportFormat, options?: ExportOptions) =>
      run(`stem:${stem}`, async () => {
        downloadExport(await api.exportStem(projectId, stem, format, options));
      }),
    [projectId, run],
  );

  const exportAll = useCallback(
    (format: ExportFormat, options?: ExportOptions) =>
      run('all', async () => {
        downloadExport(await api.exportAll(projectId, format, options));
      }),
    [projectId, run],
  );

  const exportMix = useCallback(
    (format: ExportFormat, stems: TrackState[], options?: ExportOptions) =>
      run('mix', async () => {
        downloadExport(await api.exportMix(projectId, format, buildMixTracks(stems), options));
      }),
    [projectId, run],
  );

  return { busy, error, clearError: () => setError(null), exportStem, exportAll, exportMix };
}
