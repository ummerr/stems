import { useCallback, useState } from 'react';
import { buildMixTracks, type TrackState } from '../../lib/transport';
import type { ExportOptions, ExportResponse, Project, VideoExportOptions } from '../../types';
import type { CoverImage } from '../../lib/videoExport';

export interface VideoExportApi {
  busy: boolean;
  error: string | null;
  clearError: () => void;
  /** The finished render, held as a blob URL so it can play in the page. */
  result: ExportResponse | null;
  /** Drop the preview and free its blob URL. */
  clearResult: () => void;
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
  const [result, setResult] = useState<ExportResponse | null>(null);

  const clearResult = useCallback(() => {
    setResult((prev) => {
      if (prev) {
        void import('../../lib/ffmpegExport').then((m) => m.releaseExportUrl(prev.downloadUrl));
      }
      return null;
    });
  }, []);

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
      // The previous render's URL is revoked by the next toResponse('video'),
      // so just drop the reference — an unplayable <video> must not linger.
      setResult(null);
      try {
        const video = await import('../../lib/videoExport');
        setResult(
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

  return {
    busy,
    error,
    clearError: () => setError(null),
    result,
    clearResult,
    exportVideo,
    cancel,
  };
}
