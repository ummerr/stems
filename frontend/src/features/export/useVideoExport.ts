import { useCallback, useState } from 'react';
import { downloadExport } from '../../lib/api';
import { buildMixTracks, type TrackState } from '../../lib/transport';
import type { ExportOptions, Project, VideoExportOptions } from '../../types';
import type { CoverImage } from '../../lib/videoExport';

export interface VideoExportApi {
  busy: boolean;
  error: string | null;
  clearError: () => void;
  exportVideo: (
    project: Project,
    stems: TrackState[],
    audioOptions: ExportOptions,
    videoOptions: VideoExportOptions,
    coverImage?: CoverImage | null,
  ) => Promise<void>;
  cancel: () => void;
}

/** Drives lib/videoExport (demo-only). Mirrors useExport, but the module is
 *  imported dynamically so FFmpeg and the bundled font stay out of the main
 *  bundle, and a cancel is surfaced — video renders take a while. */
export function useVideoExport(): VideoExportApi {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const exportVideo = useCallback(
    async (
      project: Project,
      stems: TrackState[],
      audioOptions: ExportOptions,
      videoOptions: VideoExportOptions,
      coverImage?: CoverImage | null,
    ) => {
      setBusy(true);
      setError(null);
      try {
        const video = await import('../../lib/videoExport');
        downloadExport(
          await video.demoExportVideo(
            project,
            buildMixTracks(stems),
            audioOptions,
            videoOptions,
            coverImage,
          ),
        );
      } catch (e) {
        const video = await import('../../lib/videoExport');
        if (!(e instanceof video.VideoExportCancelled)) {
          setError(e instanceof Error ? e.message : 'Video export failed');
        }
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const cancel = useCallback(() => {
    // The module is certainly loaded if a render is in flight to cancel.
    void import('../../lib/videoExport').then((video) => video.cancelVideoExport());
  }, []);

  return { busy, error, clearError: () => setError(null), exportVideo, cancel };
}
