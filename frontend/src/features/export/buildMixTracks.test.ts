import { describe, expect, it } from 'vitest';
import { buildMixTracks } from '../../lib/transport';
import type { TrackState } from '../../lib/transport';

const stem = (id: string, over: Partial<TrackState> = {}): TrackState => ({
  id,
  volume: 1,
  muted: false,
  solo: false,
  loaded: true,
  ...over,
});

describe('buildMixTracks (export request construction)', () => {
  it('passes volume through as gain, unmuted', () => {
    const tracks = buildMixTracks([stem('vocals', { volume: 0.8 }), stem('drums')]);
    expect(tracks['vocals']).toEqual({ gain: 0.8, muted: false });
    expect(tracks['drums']).toEqual({ gain: 1, muted: false });
  });

  it('marks muted stems muted with zero gain', () => {
    const tracks = buildMixTracks([stem('vocals', { muted: true }), stem('drums')]);
    expect(tracks['vocals']).toEqual({ gain: 0, muted: true });
  });

  it('folds solo into the muted set — non-soloed stems become muted', () => {
    const tracks = buildMixTracks([
      stem('vocals'),
      stem('drums', { solo: true }),
      stem('bass', { solo: true }),
    ]);
    expect(tracks['vocals']).toEqual({ gain: 0, muted: true });
    expect(tracks['drums']).toEqual({ gain: 1, muted: false });
    expect(tracks['bass']).toEqual({ gain: 1, muted: false });
  });
});
