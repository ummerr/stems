/**
 * Lazy per-track analysis (BPM, loudness) for the mixer. Fire-and-forget:
 * analysis is decoration, so failures render nothing rather than an error
 * state, and results arrive incrementally as each track finishes.
 */
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import type { TrackAnalysis } from '../../types';

export function useAnalysis(projectId: string, tracks: string[]): Record<string, TrackAnalysis> {
  const [byTrack, setByTrack] = useState<Record<string, TrackAnalysis>>({});
  const key = tracks.join(',');

  useEffect(() => {
    let cancelled = false;
    setByTrack({});
    for (const track of key.split(',').filter(Boolean)) {
      api
        .getAnalysis(projectId, track)
        .then((a) => {
          if (!cancelled) setByTrack((prev) => ({ ...prev, [track]: a }));
        })
        .catch(() => {
          /* decoration only — missing analysis renders nothing */
        });
    }
    return () => {
      cancelled = true;
    };
  }, [projectId, key]);

  return byTrack;
}
