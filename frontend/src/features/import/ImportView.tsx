import { useCallback, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { ErrorPanel } from '../../components/ErrorPanel';
import { Panel } from '../../components/Panel';
import { formatBytes, formatDuration } from '../../lib/format';
import type { ApiErrorDetail, Health, Project, SeparationMode } from '../../types';
import './import.css';

const SUPPORTED = '.mp3,.wav,.m4a,.flac,.aif,.aiff';

interface Props {
  health: Health | null;
  defaultMode?: SeparationMode;
  onStart: (project: Project, mode: SeparationMode) => void;
}

export function ImportView({ health, defaultMode = 'four_stem', onStart }: Props) {
  const [dragOver, setDragOver] = useState(false);
  const [importing, setImporting] = useState(false);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<ApiErrorDetail | string | null>(null);
  const [mode, setMode] = useState<SeparationMode>(defaultMode);
  const inputRef = useRef<HTMLInputElement>(null);

  const depsReady = health?.ready ?? false;

  const handleFile = useCallback(async (file: File) => {
    setError(null);
    setImporting(true);
    try {
      const p = await api.importProject(file);
      setProject(p);
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void handleFile(file);
    },
    [handleFile],
  );

  const removeFile = useCallback(async () => {
    if (project) {
      try {
        await api.deleteProject(project.id);
      } catch {
        // best effort — the project row just won't appear
      }
    }
    setProject(null);
    setError(null);
  }, [project]);

  return (
    <Panel title="Stems — New Split">
      <h1>New Split</h1>
      <p className="page-sub">Drop a song, choose how to split it, and start.</p>

      {!project && (
        <div
          className={`dropzone ${dragOver ? 'dropzone-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
        >
          <input
            ref={inputRef}
            type="file"
            accept={SUPPORTED}
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
          />
          {importing ? (
            <div className="dropzone-inner">
              <div className="dz-title">Reading audio…</div>
            </div>
          ) : (
            <div className="dropzone-inner">
              <div className="dz-icon" aria-hidden>
                ♫
              </div>
              <div className="dz-title">Drag and drop an audio file</div>
              <div className="muted">or click to choose — MP3, WAV, M4A, FLAC, AIFF</div>
            </div>
          )}
        </div>
      )}

      {error && (
        <ErrorPanel
          title="Could not import that file"
          detail={error}
          onDismiss={() => setError(null)}
        />
      )}

      {project && (
        <div className="card file-summary">
          <div className="fs-head">
            <div>
              <div className="fs-title">{project.title}</div>
              <div className="faint">{project.sourceFilename}</div>
            </div>
            <button className="btn btn-danger" onClick={() => void removeFile()}>
              Remove
            </button>
          </div>
          <div className="fs-meta">
            <Meta label="Duration" value={formatDuration(project.durationSeconds)} />
            <Meta label="Size" value={formatBytes(project.sizeBytes)} />
            <Meta
              label="Sample rate"
              value={project.sampleRate ? `${project.sampleRate} Hz` : '—'}
            />
            <Meta label="Channels" value={project.channels?.toString() ?? '—'} />
            <Meta label="Format" value={project.format ?? '—'} />
          </div>

          <h2 style={{ marginTop: 24 }}>How should we split it?</h2>
          <div className="mode-grid">
            <ModeCard
              selected={mode === 'two_stem'}
              onSelect={() => setMode('two_stem')}
              title="Vocals + Instrumental"
              desc="Best for acapellas, karaoke versions, and quick remixing."
            />
            <ModeCard
              selected={mode === 'four_stem'}
              onSelect={() => setMode('four_stem')}
              title="Vocals + Drums + Bass + Other"
              desc="Best for deeper remix control."
            />
          </div>

          <div className="fs-actions">
            <button
              className="btn btn-primary"
              disabled={!depsReady}
              title={depsReady ? '' : 'Install FFmpeg and Demucs first'}
              onClick={() => onStart(project, mode)}
            >
              Start splitting
            </button>
            {!depsReady && (
              <span className="faint" style={{ marginLeft: 12 }}>
                Separation is available once FFmpeg and Demucs are installed.
              </span>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="meta-item">
      <div className="faint">{label}</div>
      <div>{value}</div>
    </div>
  );
}

function ModeCard({
  selected,
  onSelect,
  title,
  desc,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  desc: string;
}) {
  return (
    <button className={`mode-card ${selected ? 'mode-card-selected' : ''}`} onClick={onSelect}>
      <div className="mode-title">{title}</div>
      <div className="muted">{desc}</div>
    </button>
  );
}
