import { describe, expect, it } from 'vitest';
import {
  VIDEO_PRESETS,
  buildCoverGraph,
  buildSketchArgs,
  buildStemGridGraph,
  buildVideoOutputArgs,
  buildVisualizerGraph,
  computeVideoRatio,
  escapeDrawtext,
  type StemCellSpec,
  type VideoGraphSpec,
} from './videoFilters';

const spec360: VideoGraphSpec = {
  preset: VIDEO_PRESETS['640x360'],
  title: 'Demo Track',
  shaping: [],
  loudnorm: [],
};

const FOUR_STEMS: StemCellSpec[] = [
  { label: 'Vocals', color: '#f0883e', muted: false },
  { label: 'Drums', color: '#e5534b', muted: false },
  { label: 'Bass', color: '#3fb950', muted: true },
  { label: 'Other', color: '#a371f7', muted: false },
];

describe('escapeDrawtext', () => {
  it('passes plain titles through', () => {
    expect(escapeDrawtext('Demo Track 12')).toBe('Demo Track 12');
  });

  it('escapes single quotes shell-style', () => {
    expect(escapeDrawtext("it's")).toBe("it'\\''s");
  });

  it('collapses newlines', () => {
    expect(escapeDrawtext('one\r\ntwo\nthree')).toBe('one two three');
  });
});

describe('buildVisualizerGraph', () => {
  const styles = ['waves', 'spectrum', 'cqt', 'scope'] as const;

  it.each(styles)('%s ends the video branch in yuv420p at [v]', (style) => {
    const graph = buildVisualizerGraph(style, spec360);
    expect(graph).toContain('format=yuv420p[v]');
    expect(graph).toContain('[aout]');
  });

  it.each(styles)('%s splits audio before the visualizer', (style) => {
    const graph = buildVisualizerGraph(style, spec360);
    expect(graph).toContain('asplit=2[a0][av]');
  });

  it('places shaping filters before the split and loudnorm after', () => {
    const graph = buildVisualizerGraph('waves', {
      ...spec360,
      shaping: ['afade=t=in:st=0:d=1', 'atempo=1.5'],
      loudnorm: ['loudnorm=I=-14:TP=-1:LRA=11'],
    });
    expect(graph).toContain('[0:a]afade=t=in:st=0:d=1,atempo=1.5,asplit=2[a0][av]');
    expect(graph).toContain('[a0]loudnorm=I=-14:TP=-1:LRA=11[aout]');
  });

  it('passes audio through untouched when no filters are set', () => {
    expect(buildVisualizerGraph('waves', spec360)).toContain('[a0]anull[aout]');
  });

  it('derives even visualizer heights', () => {
    // 360 * 0.72 = 259.2 → must land on an even row count for yuv420p.
    expect(buildVisualizerGraph('waves', spec360)).toContain('showwaves=s=640x260');
    const hd = buildVisualizerGraph('waves', { ...spec360, preset: VIDEO_PRESETS['1280x720'] });
    expect(hd).toContain('showwaves=s=1280x518');
  });

  it('renders the title with expansion disabled and quotes escaped', () => {
    const graph = buildVisualizerGraph('waves', { ...spec360, title: "it's 100%" });
    expect(graph).toContain("text='it'\\''s 100%'");
    expect(graph).toContain('expansion=none');
  });
});

describe('buildStemGridGraph', () => {
  it('lays four stems out as a 2x2 xstack of half-size cells', () => {
    const graph = buildStemGridGraph(spec360, FOUR_STEMS);
    expect(graph).toContain('xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0');
    expect(graph).toContain('showwaves=s=320x180');
    expect(graph).toContain('format=yuv420p[v]');
  });

  it('stacks two stems as full-width rows', () => {
    const graph = buildStemGridGraph(spec360, FOUR_STEMS.slice(0, 2));
    expect(graph).toContain('vstack=inputs=2');
    expect(graph).toContain('showwaves=s=640x180');
  });

  it('rejects out-of-range stem counts', () => {
    expect(() => buildStemGridGraph(spec360, [])).toThrow();
    expect(() => buildStemGridGraph(spec360, FOUR_STEMS.slice(0, 1))).toThrow();
  });

  it('applies shaping to every stem branch so all end together', () => {
    const graph = buildStemGridGraph({ ...spec360, shaping: ['atempo=1.5'] }, FOUR_STEMS);
    for (let i = 1; i <= 4; i++) expect(graph).toContain(`[${i}:a]atempo=1.5,showwaves`);
    expect(graph).toContain('[0:a]atempo=1.5[aout]');
  });

  it('dims muted stems instead of dropping their cell', () => {
    const graph = buildStemGridGraph(spec360, FOUR_STEMS);
    expect(graph).toContain('colors=#3fb950@0.3');
    expect(graph).toContain("text='BASS (MUTED)'");
    expect(graph).toContain('color=#3fb950@0.25');
  });

  it('keeps loudnorm off the visual branches', () => {
    const graph = buildStemGridGraph(
      { ...spec360, loudnorm: ['loudnorm=I=-14:TP=-1:LRA=11'] },
      FOUR_STEMS,
    );
    expect(graph.match(/loudnorm/g)).toHaveLength(1);
    expect(graph).toContain('[0:a]loudnorm=I=-14:TP=-1:LRA=11[aout]');
  });
});

describe('buildCoverGraph', () => {
  const cover = { ...spec360, durationS: 90, tempo: 1, hasImage: false };

  it('uses an animated gradient sized to the output duration when no image', () => {
    const graph = buildCoverGraph(cover);
    expect(graph).toContain('gradients=s=640x360');
    expect(graph).toContain('duration=90.00');
    expect(graph).not.toContain('zoompan');
  });

  it('drifts over a doubled-then-cropped image when one is supplied', () => {
    const graph = buildCoverGraph({ ...cover, hasImage: true });
    expect(graph).toContain('[1:v]scale=1280:720:force_original_aspect_ratio=increase');
    expect(graph).toContain(`zoompan=z=1+0.12*on/${90 * 24}`);
    expect(graph).toContain('s=640x360:fps=24');
    expect(graph).not.toContain('gradients');
  });

  it('accounts for tempo in background duration and frame count', () => {
    const sped = buildCoverGraph({ ...cover, tempo: 1.5 });
    expect(sped).toContain('duration=60.00');
    const spedImage = buildCoverGraph({ ...cover, tempo: 1.5, hasImage: true });
    expect(spedImage).toContain(`zoompan=z=1+0.12*on/${60 * 24}`);
  });

  it('overlays the waveform strip above the bottom edge', () => {
    const graph = buildCoverGraph(cover);
    expect(graph).toContain('showwaves=s=640x72');
    expect(graph).toContain('overlay=x=0:y=H-h-28');
  });
});

describe('buildVideoOutputArgs', () => {
  it('maps both branches and encodes H.264 + AAC with faststart', () => {
    const args = buildVideoOutputArgs();
    expect(args).toEqual([
      '-map', '[v]',
      '-map', '[aout]',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '28',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '44100',
      '-movflags', '+faststart',
      '-shortest',
    ]);
  });

  it('inserts a duration cap when asked', () => {
    const args = buildVideoOutputArgs(6);
    const t = args.indexOf('-t');
    expect(t).toBeGreaterThan(-1);
    expect(args[t + 1]).toBe('6');
    expect(args.indexOf('-movflags')).toBeGreaterThan(t);
  });
});

describe('buildSketchArgs', () => {
  const mux = {
    videoInput: 'sketch.h264',
    audioInput: 'in.pcm',
    sampleRate: 44100,
    copyVideo: true,
  };

  it('remuxes pre-encoded frames without re-running libx264', () => {
    const args = buildSketchArgs(spec360, mux);
    expect(args.join(' ')).toContain('-framerate 24 -i sketch.h264');
    expect(args.join(' ')).toContain('-c:v copy');
    expect(args).not.toContain('libx264');
    expect(args.join(' ')).toContain('-map 0:v -map [aout]');
  });

  it('encodes a JPEG sequence when WebCodecs was unavailable', () => {
    const args = buildSketchArgs(spec360, {
      ...mux,
      videoInput: 'sketch%05d.jpg',
      copyVideo: false,
    });
    expect(args.join(' ')).toContain('-framerate 24 -start_number 0 -i sketch%05d.jpg');
    expect(args.join(' ')).toContain('-c:v libx264');
    expect(args.join(' ')).toContain('-pix_fmt yuv420p');
    expect(args).not.toContain('copy');
  });

  it('shapes and normalizes the soundtrack, and only the soundtrack', () => {
    const args = buildSketchArgs(
      { ...spec360, shaping: ['atempo=1.5'], loudnorm: ['loudnorm=I=-14:TP=-1:LRA=11'] },
      mux,
    );
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toBe('[1:a]atempo=1.5,loudnorm=I=-14:TP=-1:LRA=11[aout]');
  });

  it('passes the mix through untouched when nothing is set', () => {
    const args = buildSketchArgs(spec360, mux);
    expect(args[args.indexOf('-filter_complex') + 1]).toBe('[1:a]anull[aout]');
  });

  it('caps the duration before the muxer flags when asked', () => {
    const args = buildSketchArgs(spec360, { ...mux, maxDurationS: 6 });
    const t = args.indexOf('-t');
    expect(args[t + 1]).toBe('6');
    expect(args.indexOf('-movflags')).toBeGreaterThan(t);
  });
});

describe('computeVideoRatio', () => {
  it('rescales the library ratio by tempo and clamps to [0, 1]', () => {
    expect(computeVideoRatio(0.5, 1)).toBe(0.5);
    expect(computeVideoRatio(0.5, 1.5)).toBeCloseTo(0.75);
    expect(computeVideoRatio(0.9, 1.5)).toBe(1);
    expect(computeVideoRatio(-0.1, 1)).toBe(0);
  });
});
