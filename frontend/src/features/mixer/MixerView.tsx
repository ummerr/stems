import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { DemoExportProgress } from '../../components/DemoExportProgress';
import { ErrorPanel } from '../../components/ErrorPanel';
import { ExportOptionsPanel } from '../export/ExportOptionsPanel';
import { VideoExportPanel } from '../export/VideoExportPanel';
import { IS_DEMO } from '../../lib/demo';
import { useExport } from '../export/useExport';
import { useVideoExport } from '../export/useVideoExport';
import { formatDuration } from '../../lib/format';
import {
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_VIDEO_OPTIONS,
  type ExportFormat,
  type ExportOptions,
  type Project,
  type TrackAnalysis,
  type VideoExportOptions,
} from '../../types';
import { Waveform } from './Waveform';
import { Marquee } from './Marquee';
import { Panel } from '../../components/Panel';
import { EqualizerPanel } from './EqualizerPanel';
import { SpectrumAnalyzer } from './SpectrumAnalyzer';
import { useAnalysis } from './useAnalysis';
import { useTransport } from './useTransport';
import { applicablePresets, matchPreset, resolvePreset } from './presets';
import { MIN_LOOP } from '../../lib/transport';
import { STEM_COLOR, STEM_LABEL } from '../../lib/stemMeta';
import './mixer.css';

const SPEEDS = [0.5, 0.75, 1, 1.25];

const FORMATS: ExportFormat[] = ['wav', 'mp3', 'flac', 'ogg', 'm4a'];

const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['← / →', 'Back / forward 5 seconds'],
  ['0', 'Jump to start'],
  ['1 – 5', 'Solo that stem'],
  ['O', 'A/B against the original'],
  ['L', 'Clear the loop'],
  ['R', 'Reset the mix'],
  ['Tab', 'Focus a waveform, then arrow to seek'],
  ['?', 'Toggle this panel'],
];

interface Props {
  projectId: string;
  defaultFormat?: ExportFormat;
  onBack: () => void;
}

export function MixerView({ projectId, defaultFormat = 'wav', onBack }: Props) {
  const [project, setProject] = useState<Project | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getProject(projectId)
      .then((p) => {
        if (!cancelled) setProject(p);
      })
      .catch((e) => {
        if (!cancelled)
          setLoadError(e instanceof ApiError ? e.detail.message : 'Failed to load project');
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  if (loadError) {
    return (
      <div>
        <button className="btn" onClick={onBack}>
          ← Back
        </button>
        <div className="banner banner-error" style={{ marginTop: 16 }}>
          <span aria-hidden>✕</span>
          <div className="muted">{loadError}</div>
        </div>
      </div>
    );
  }

  if (!project) return <div className="muted">Loading…</div>;
  if (project.status !== 'complete' || project.stems.length === 0) {
    return (
      <div>
        <button className="btn" onClick={onBack}>
          ← Back
        </button>
        <div className="card muted" style={{ marginTop: 16 }}>
          This project has no stems yet. Run a split first.
        </div>
      </div>
    );
  }

  return <Mixer project={project} defaultFormat={defaultFormat} onBack={onBack} />;
}

/** ffmpeg-measured facts about the source track, shown under the title.
 *  Renders nothing until (unless) analysis arrives — it's decoration. */
function TrackStats({ analysis }: { analysis?: TrackAnalysis }) {
  if (!analysis) return null;
  const parts: string[] = [];
  if (analysis.bpm !== null) parts.push(`${analysis.bpm} BPM`);
  if (analysis.loudness) {
    parts.push(`${analysis.loudness.integratedLufs.toFixed(1)} LUFS`);
    parts.push(`TP ${analysis.loudness.truePeakDb.toFixed(1)} dB`);
  }
  if (parts.length === 0) return null;
  return <div className="track-stats">{parts.join(' · ')}</div>;
}

/** Winamp's kbps / kHz / stereo cells. Real numbers off the source file —
 *  the bitrate is its average, which is why it can read oddly high for WAV. */
function SourceCells({ project }: { project: Project }) {
  const kbps =
    project.sizeBytes && project.durationSeconds
      ? Math.round((project.sizeBytes * 8) / project.durationSeconds / 1000)
      : null;
  const khz = project.sampleRate ? Math.round(project.sampleRate / 1000) : null;
  const stereo = (project.channels ?? 0) >= 2;
  return (
    <div className="wa-info">
      <div className="wa-mode">
        <span className="wa-cell">{kbps ?? '---'} kbps</span>
        <span className="wa-cell">{khz ?? '--'} kHz</span>
      </div>
      {/* Both labels always show; the inactive one is unlit, as on the real thing. */}
      <div className="wa-mode">
        <span className={`wa-cell ${stereo ? '' : 'wa-cell-off'}`}>Stereo</span>
        <span className={`wa-cell ${stereo ? 'wa-cell-off' : ''}`}>Mono</span>
      </div>
    </div>
  );
}

function Mixer({
  project,
  defaultFormat,
  onBack,
}: {
  project: Project;
  defaultFormat: ExportFormat;
  onBack: () => void;
}) {
  const t = useTransport(project);
  const ex = useExport(project.id);
  const vex = useVideoExport();
  const [format, setFormat] = useState<ExportFormat>(defaultFormat);
  const [options, setOptions] = useState<ExportOptions>(DEFAULT_EXPORT_OPTIONS);
  const [videoOptions, setVideoOptions] = useState<VideoExportOptions>(DEFAULT_VIDEO_OPTIONS);
  const [showOptions, setShowOptions] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showEq, setShowEq] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');

  /** Push a message to the mixer's live region. Clears first so that an
   *  identical repeat ("Playing" twice) is still spoken. */
  const announce = useCallback((message: string) => {
    setLiveMessage('');
    window.setTimeout(() => setLiveMessage(message), 60);
  }, []);
  // One wasm engine: an audio export and a video render can't run together.
  const exportBusy = ex.busy !== null || vex.busy;
  const progress = t.duration > 0 ? t.position / t.duration : 0;

  const stemIds = useMemo(() => t.stems.map((s) => s.id), [t.stems]);
  const analysisTracks = useMemo(() => ['original', ...stemIds], [stemIds]);
  const analysis = useAnalysis(project.id, analysisTracks);
  const presets = useMemo(() => applicablePresets(stemIds), [stemIds]);
  const activePreset = useMemo(() => {
    const muted: Record<string, boolean> = {};
    for (const s of t.stems) muted[s.id] = s.muted;
    return matchPreset(muted, stemIds);
  }, [t.stems, stemIds]);

  const applyPreset = useCallback(
    (presetId: string) => {
      const preset = presets.find((p) => p.id === presetId);
      if (!preset) return;
      const target = resolvePreset(preset, stemIds);
      // Presets speak in mutes; clear any solo so the two don't fight.
      for (const s of t.stems) {
        if (s.solo) t.setSolo(s.id, false);
        t.setMuted(s.id, target[s.id] ?? false);
      }
      if (t.audition === 'original') t.setAudition('stems');
      announce(`${preset.label} mix`);
    },
    [presets, stemIds, t, announce],
  );

  const loopFractions = useMemo(
    () =>
      t.loop && t.duration > 0
        ? { start: t.loop.start / t.duration, end: t.loop.end / t.duration }
        : null,
    [t.loop, t.duration],
  );

  /** Winamp's ■. TransportApi has no bare pause, and toggling is enough. */
  const stop = useCallback(() => {
    if (t.playing) t.toggle();
    t.seek(0);
    announce('Stopped');
  }, [t, announce]);

  const togglePlay = useCallback(() => {
    t.toggle();
    announce(t.playing ? 'Paused' : 'Playing');
  }, [t, announce]);

  const selectRegion = useCallback(
    (startFrac: number, endFrac: number) => {
      if (t.duration <= 0) return;
      const start = startFrac * t.duration;
      const end = endFrac * t.duration;
      t.setLoop({ start, end });
      t.seek(start);
      announce(`Looping ${formatDuration(start)} to ${formatDuration(end)}`);
    },
    [t, announce],
  );

  // --- Keyboard ---------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      // Never hijack typing, and don't let Space double-fire on a focused control.
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (t.loading) return;

      switch (e.key) {
        case ' ':
          e.preventDefault();
          if (el?.tagName === 'BUTTON') el.blur();
          togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          t.nudge(-5);
          break;
        case 'ArrowRight':
          e.preventDefault();
          t.nudge(5);
          break;
        case '0':
          e.preventDefault();
          t.seek(0);
          break;
        case 'o':
        case 'O':
          t.setAudition(t.audition === 'original' ? 'stems' : 'original');
          break;
        case 'l':
        case 'L':
          t.setLoop(null);
          announce('Loop cleared');
          break;
        case 'r':
        case 'R':
          t.reset();
          announce('Mix reset');
          break;
        case '?':
          setShowHelp((v) => !v);
          break;
        default: {
          const n = Number(e.key);
          if (Number.isInteger(n) && n >= 1 && n <= t.stems.length) {
            const stem = t.stems[n - 1];
            t.setSolo(stem.id, !stem.solo);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [t, announce, togglePlay]);

  return (
    <Panel title="Stems — Mixer" onClose={onBack} closeLabel="Close the mixer" className="mixer">
      {/* Transport, loop and mix changes are otherwise silent to a screen
          reader — the display is all canvas and colour. */}
      <div className="sr-only" role="status" aria-live="polite">
        {liveMessage}
      </div>

      <div className="mixer-head">
        <div className="mixer-head-left">
          <button className="btn" onClick={onBack}>
            ◀ Back
          </button>
          <div>
            <h1 style={{ margin: 0 }}>{project.title}</h1>
            <TrackStats analysis={analysis['original']} />
          </div>
        </div>
        <div className="export-controls">
          <select
            className="format-select"
            value={format}
            onChange={(e) => setFormat(e.target.value as ExportFormat)}
            aria-label="Export format"
            title="Export format"
          >
            {FORMATS.map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
          <button
            className={`btn gear-btn ${showOptions ? 'active' : ''}`}
            onClick={() => setShowOptions((v) => !v)}
            aria-expanded={showOptions}
            aria-label="Export options"
            title="Quality, loudness normalization, fades"
          >
            {/* ⚙ collapses to a dot at bitmap sizes — a word reads better, and
                a three-letter button is period-correct anyway. */}
            OPT
          </button>
          {IS_DEMO && (
            <button
              className={`btn video-btn ${showVideo ? 'active' : ''}`}
              onClick={() => setShowVideo((v) => !v)}
              aria-expanded={showVideo}
              aria-label="Video export"
              title="Render the mix as an MP4 music video, in your browser"
            >
              🎬 Video
            </button>
          )}
          <button
            className="btn"
            disabled={exportBusy || t.loading}
            onClick={() => void ex.exportAll(format, options)}
          >
            {ex.busy === 'all' ? 'Exporting…' : 'Export all (ZIP)'}
          </button>
          {t.rate !== 1 && (
            <button
              className={`btn rate-export-toggle ${options.tempo === t.rate ? 'active' : ''}`}
              onClick={() =>
                setOptions((o) => ({ ...o, tempo: o.tempo === t.rate ? 1 : t.rate }))
              }
              aria-pressed={options.tempo === t.rate}
              title={`Export the mix at the current ${t.rate}× playback speed (pitch preserved)`}
            >
              at {t.rate}×
            </button>
          )}
          <button
            className="btn btn-primary"
            disabled={exportBusy || t.loading}
            onClick={() => void ex.exportMix(format, t.stems, options)}
            title="Bounce what you're hearing now into a single file"
          >
            {ex.busy === 'mix' ? 'Exporting…' : 'Export mix'}
          </button>
        </div>
      </div>

      {showOptions && (
        <ExportOptionsPanel format={format} options={options} onChange={setOptions} />
      )}

      {IS_DEMO && showVideo && (
        <VideoExportPanel
          project={project}
          stems={t.stems}
          audioOptions={options}
          options={videoOptions}
          onChange={setVideoOptions}
          video={vex}
          audioBusy={ex.busy !== null || t.loading}
        />
      )}

      {IS_DEMO && <DemoExportProgress />}

      {(t.error || ex.error || vex.error) && (
        <ErrorPanel
          title={t.error ? 'Could not load audio' : 'Export failed'}
          detail={(t.error ?? ex.error ?? vex.error) as string}
          onDismiss={t.error ? undefined : ex.error ? ex.clearError : vex.clearError}
        />
      )}

      <div className="wa-main">
        <div className="wa-display">
          <div className="wa-display-row">
            <SpectrumAnalyzer
              getAnalyser={t.getAnalyser}
              getSampleRate={t.getSampleRate}
              playing={t.playing}
              ready={!t.loading}
            />
            <span className={`wa-time ${t.playing ? '' : 'paused'}`}>
              {formatDuration(t.position)}
            </span>
            <SourceCells project={project} />
          </div>

          <Marquee
            text={`1. ${project.title} (${formatDuration(t.duration)})`}
            playing={t.playing}
          />

          <div className="wa-posbar">
            <span className="wa-total">{formatDuration(t.duration)}</span>
            <input
              className="timeline"
              type="range"
              min={0}
              max={t.duration || 0}
              step={0.01}
              value={t.position}
              disabled={t.loading}
              onChange={(e) => t.seek(parseFloat(e.target.value))}
              aria-label="Seek"
            />
          </div>
        </div>

        <div className="wa-controls">
          <div className="wa-buttons" role="group" aria-label="Transport">
            <button
              className="wa-btn"
              onClick={() => t.nudge(-5)}
              disabled={t.loading}
              aria-label="Back 5 seconds"
              title="Back 5 seconds (←)"
            >
              ◀◀
            </button>
            <button
              className={`wa-btn ${t.playing ? 'wa-btn-on' : ''}`}
              onClick={() => {
                if (!t.playing) togglePlay();
              }}
              disabled={t.loading}
              aria-label="Play"
              title="Play (Space)"
            >
              ▶
            </button>
            {/* Pause, and resume from pause — as on the real thing. The label
                stays "Pause" so it never collides with the ▶ button's name. */}
            <button
              className={`wa-btn ${!t.playing && t.position > 0 ? 'wa-btn-on' : ''}`}
              onClick={togglePlay}
              disabled={t.loading}
              aria-label="Pause"
              aria-pressed={!t.playing && t.position > 0}
              title={t.playing ? 'Pause (Space)' : 'Resume (Space)'}
            >
              ❚❚
            </button>
            <button
              className="wa-btn"
              onClick={stop}
              disabled={t.loading}
              aria-label="Stop"
              title="Stop and rewind to the start"
            >
              ■
            </button>
            <button
              className="wa-btn"
              onClick={() => t.nudge(5)}
              disabled={t.loading}
              aria-label="Forward 5 seconds"
              title="Forward 5 seconds (→)"
            >
              ▶▶
            </button>
          </div>
          <div className="speed-group" role="group" aria-label="Playback speed">
            {SPEEDS.map((s) => (
              <button
                key={s}
                className={t.rate === s ? 'active' : ''}
                onClick={() => t.setRate(s)}
                disabled={t.loading}
                title={`Play at ${s}× speed`}
              >
                {s}×
              </button>
            ))}
          </div>
          <button
            className={`btn eq-btn ${showEq ? 'active' : ''}`}
            onClick={() => setShowEq((v) => !v)}
            aria-expanded={showEq}
            title="Graphic equalizer"
          >
            EQ{t.eq.enabled ? ' ●' : ''}
          </button>
          <button
            className="btn help-btn"
            onClick={() => setShowHelp((v) => !v)}
            aria-expanded={showHelp}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts"
          >
            ?
          </button>
        </div>
      </div>

      {showEq && (
        <EqualizerPanel
          eq={t.eq}
          onToggle={t.setEqEnabled}
          onBand={t.setEqBand}
          onPreamp={t.setEqPreamp}
          onCurve={t.setEqCurve}
          onReset={t.resetEq}
          announce={announce}
        />
      )}

      {showHelp && (
        <div className="card shortcuts" role="region" aria-label="Keyboard shortcuts">
          {SHORTCUTS.map(([key, what]) => (
            <div key={key} className="shortcut-row">
              <kbd>{key}</kbd>
              <span className="muted">{what}</span>
            </div>
          ))}
        </div>
      )}

      {presets.length > 1 && (
        <div className="presets card">
          <span className="presets-label">Quick mix</span>
          {presets.map((p) => (
            <button
              key={p.id}
              className={`btn preset-btn ${activePreset?.id === p.id ? 'active' : ''}`}
              onClick={() => applyPreset(p.id)}
              disabled={t.loading}
              title={p.hint}
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {t.loop && (
        <div className="loop-bar card">
          <span className="loop-badge">Loop</span>
          <span className="mono">
            {formatDuration(t.loop.start)} → {formatDuration(t.loop.end)}
          </span>
          <span className="faint">repeating this section</span>
          <button className="btn" onClick={() => t.setLoop(null)} title="Clear the loop (L)">
            Clear loop
          </button>
        </div>
      )}

      {t.loading ? (
        <div className="card muted">Decoding audio…</div>
      ) : (
        <div className="tracks">
          {/* Original — alternate audition source, never part of a stem mix. */}
          <div className={`track track-original ${t.audition === 'original' ? 'auditioning' : ''}`}>
            <div className="track-label">Original</div>
            <div className="track-wave">
              <Waveform
                projectId={project.id}
                track="original"
                progress={progress}
                onSeek={(f) => t.seek(f * t.duration)}
                onSelectRegion={selectRegion}
                loop={loopFractions}
                dim={t.audition !== 'original'}
              />
            </div>
            <div className="track-controls">
              <button
                className={`btn listen-btn ${t.audition === 'original' ? 'active' : ''}`}
                onClick={() => t.setAudition(t.audition === 'original' ? 'stems' : 'original')}
                title="A/B the untouched track against your mix (O)"
              >
                {t.audition === 'original' ? 'Listening' : 'Listen'}
              </button>
            </div>
          </div>

          {/* Stems */}
          {t.stems.map((s, i) => (
            <div key={s.id} className={`track ${t.audition === 'original' ? 'stem-dimmed' : ''}`}>
              <div className="track-label">
                <span className="stem-dot" style={{ background: STEM_COLOR[s.id] ?? '#6d8cff' }} />
                {STEM_LABEL[s.id] ?? s.id}
                {analysis[s.id]?.loudness && (
                  <span className="mono track-lufs">
                    {analysis[s.id].loudness!.integratedLufs.toFixed(1)} LUFS
                  </span>
                )}
              </div>
              <div className="track-wave">
                <Waveform
                  projectId={project.id}
                  track={s.id}
                  progress={progress}
                  onSeek={(f) => t.seek(f * t.duration)}
                  onSelectRegion={selectRegion}
                  loop={loopFractions}
                  color={STEM_COLOR[s.id]}
                  dim={t.audition === 'original' || s.muted}
                />
              </div>
              <div className="track-controls">
                <div className="volume-group">
                  <input
                    className="volume"
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.01}
                    value={s.volume}
                    onChange={(e) => t.setVolume(s.id, parseFloat(e.target.value))}
                    aria-label={`${s.id} volume`}
                    title="Volume"
                  />
                  <span className="mono volume-readout">{Math.round(s.volume * 100)}%</span>
                </div>
                <button
                  className={`btn toggle-btn ${s.muted ? 'active-mute' : ''}`}
                  onClick={() => {
                    t.setMuted(s.id, !s.muted);
                    announce(`${STEM_LABEL[s.id] ?? s.id} ${s.muted ? 'unmuted' : 'muted'}`);
                  }}
                  aria-pressed={s.muted}
                  aria-label={`Mute ${s.id}`}
                  title={s.muted ? `Unmute ${STEM_LABEL[s.id] ?? s.id}` : `Silence this stem`}
                >
                  Mute
                </button>
                <button
                  className={`btn toggle-btn ${s.solo ? 'active-solo' : ''}`}
                  onClick={() => {
                    t.setSolo(s.id, !s.solo);
                    announce(`${STEM_LABEL[s.id] ?? s.id} solo ${s.solo ? 'off' : 'on'}`);
                  }}
                  aria-pressed={s.solo}
                  aria-label={`Solo ${s.id}`}
                  title={`Hear this stem on its own (${i + 1})`}
                >
                  Solo
                </button>
                <button
                  className="btn export-stem-btn"
                  disabled={exportBusy}
                  onClick={() => void ex.exportStem(s.id, format, options)}
                  title={`Download just this stem as ${format.toUpperCase()}`}
                  aria-label={`Export ${s.id}`}
                >
                  {ex.busy === `stem:${s.id}` ? '…' : 'Save'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mixer-footer">
        <button className="btn" onClick={t.reset} disabled={t.loading} title="Back to the full mix (R)">
          Reset mix
        </button>
        <span className="faint" style={{ marginLeft: 12 }}>
          {t.audition === 'original'
            ? 'Auditioning the original — your stem mix is muted.'
            : `Drag across any waveform to loop a section (min ${MIN_LOOP}s). Press ? for shortcuts.`}
        </span>
      </div>
    </Panel>
  );
}
