import { useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { ErrorPanel } from '../../components/ErrorPanel';
import { useExport } from '../export/useExport';
import { formatDuration } from '../../lib/format';
import type { ExportFormat, Project } from '../../types';
import { Waveform } from './Waveform';
import { useTransport } from './useTransport';
import './mixer.css';

const STEM_LABEL: Record<string, string> = {
  vocals: 'Vocals',
  drums: 'Drums',
  bass: 'Bass',
  other: 'Other',
  instrumental: 'Instrumental',
};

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
  const [format, setFormat] = useState<ExportFormat>(defaultFormat);
  const progress = t.duration > 0 ? t.position / t.duration : 0;

  return (
    <div className="mixer">
      <div className="mixer-head">
        <div className="mixer-head-left">
          <button className="btn" onClick={onBack}>
            ← Back
          </button>
          <h1 style={{ margin: 0 }}>{project.title}</h1>
        </div>
        <div className="export-controls">
          <div className="format-toggle" role="group" aria-label="Export format">
            {(['wav', 'mp3'] as ExportFormat[]).map((f) => (
              <button
                key={f}
                className={format === f ? 'active' : ''}
                onClick={() => setFormat(f)}
              >
                {f.toUpperCase()}
              </button>
            ))}
          </div>
          <button
            className="btn"
            disabled={ex.busy !== null || t.loading}
            onClick={() => void ex.exportAll(format)}
          >
            {ex.busy === 'all' ? 'Exporting…' : 'Export all (ZIP)'}
          </button>
          <button
            className="btn btn-primary"
            disabled={ex.busy !== null || t.loading}
            onClick={() => void ex.exportMix(format, t.stems)}
          >
            {ex.busy === 'mix' ? 'Exporting…' : 'Export mix'}
          </button>
        </div>
      </div>

      {(t.error || ex.error) && (
        <ErrorPanel
          title={t.error ? 'Could not load audio' : 'Export failed'}
          detail={(t.error ?? ex.error) as string}
          onDismiss={t.error ? undefined : ex.clearError}
        />
      )}

      <div className="transport card">
        <button
          className="btn btn-primary play-btn"
          onClick={t.toggle}
          disabled={t.loading}
          aria-label={t.playing ? 'Pause' : 'Play'}
        >
          {t.playing ? '❚❚' : '▶'}
        </button>
        <span className="mono time">
          {formatDuration(t.position)} / {formatDuration(t.duration)}
        </span>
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
                dim={t.audition !== 'original'}
              />
            </div>
            <div className="track-controls">
              <button
                className={`btn listen-btn ${t.audition === 'original' ? 'active' : ''}`}
                onClick={() => t.setAudition(t.audition === 'original' ? 'stems' : 'original')}
              >
                {t.audition === 'original' ? 'Listening' : 'Listen'}
              </button>
            </div>
          </div>

          {/* Stems */}
          {t.stems.map((s) => (
            <div key={s.id} className={`track ${t.audition === 'original' ? 'stem-dimmed' : ''}`}>
              <div className="track-label">{STEM_LABEL[s.id] ?? s.id}</div>
              <div className="track-wave">
                <Waveform
                  projectId={project.id}
                  track={s.id}
                  progress={progress}
                  onSeek={(f) => t.seek(f * t.duration)}
                  dim={t.audition === 'original'}
                />
              </div>
              <div className="track-controls">
                <input
                  className="volume"
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={s.volume}
                  onChange={(e) => t.setVolume(s.id, parseFloat(e.target.value))}
                  aria-label={`${s.id} volume`}
                />
                <button
                  className={`btn toggle-btn ${s.muted ? 'active-mute' : ''}`}
                  onClick={() => t.setMuted(s.id, !s.muted)}
                  aria-pressed={s.muted}
                  aria-label={`Mute ${s.id}`}
                  title="Mute"
                >
                  M
                </button>
                <button
                  className={`btn toggle-btn ${s.solo ? 'active-solo' : ''}`}
                  onClick={() => t.setSolo(s.id, !s.solo)}
                  aria-pressed={s.solo}
                  aria-label={`Solo ${s.id}`}
                  title="Solo"
                >
                  S
                </button>
                <button
                  className="btn export-stem-btn"
                  disabled={ex.busy !== null}
                  onClick={() => void ex.exportStem(s.id, format)}
                  title={`Export ${s.id} as ${format.toUpperCase()}`}
                  aria-label={`Export ${s.id}`}
                >
                  {ex.busy === `stem:${s.id}` ? '…' : '↓'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mixer-footer">
        <button className="btn" onClick={t.reset} disabled={t.loading}>
          Reset mix
        </button>
        <span className="faint" style={{ marginLeft: 12 }}>
          {t.audition === 'original'
            ? 'Auditioning the original — stems are muted.'
            : 'Mixing stems. The original is an alternate audition source.'}
        </span>
      </div>
    </div>
  );
}
