import { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { Panel } from '../../components/Panel';
import { formatDuration } from '../../lib/format';
import type { JobStage, Project } from '../../types';
import { useJobStream } from './useJobStream';
import './processing.css';

const STAGE_ORDER: JobStage[] = ['preparing', 'loading_model', 'separating', 'writing', 'complete'];
const STAGE_LABEL: Record<JobStage, string> = {
  preparing: 'Preparing audio',
  loading_model: 'Loading separation model',
  separating: 'Separating stems',
  writing: 'Writing audio files',
  complete: 'Complete',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

interface Props {
  project: Project;
  jobId: string;
  onDone: (status: 'complete' | 'failed' | 'cancelled') => void;
  onOpenMixer: () => void;
  onNewSplit: () => void;
}

export function ProcessingView({ project, jobId, onDone, onOpenMixer, onNewSplit }: Props) {
  const stream = useJobStream(jobId);
  const [elapsed, setElapsed] = useState(0);
  const [cancelling, setCancelling] = useState(false);

  const terminal = ['complete', 'failed', 'cancelled'].includes(stream.status);

  useEffect(() => {
    if (terminal) return;
    const started = Date.now();
    const t = setInterval(() => setElapsed((Date.now() - started) / 1000), 250);
    return () => clearInterval(t);
  }, [terminal]);

  useEffect(() => {
    if (terminal) onDone(stream.status as 'complete' | 'failed' | 'cancelled');
  }, [terminal, stream.status, onDone]);

  const currentIndex = useMemo(() => STAGE_ORDER.indexOf(stream.stage), [stream.stage]);

  const cancel = async () => {
    setCancelling(true);
    try {
      await api.cancelJob(jobId);
    } catch {
      // the stream will still report terminal state
    }
  };

  return (
    <Panel title="Stems — Separating">
      <h1>{project.title}</h1>
      <p className="page-sub">
        {stream.status === 'complete'
          ? 'Separation complete.'
          : stream.status === 'failed'
            ? 'Separation failed.'
            : stream.status === 'cancelled'
              ? 'Separation cancelled.'
              : 'Splitting your song…'}
      </p>

      {!terminal && (
        <div className="proc-note faint">
          The first run may take longer — Demucs loads its model (and downloads weights the very
          first time). This can take a few minutes on CPU.
        </div>
      )}

      <div className="card">
        <div className="stage-list">
          {STAGE_ORDER.slice(0, 4).map((s, i) => {
            const done = terminal ? stream.status === 'complete' : i < currentIndex;
            const active = !terminal && i === currentIndex;
            return (
              <div key={s} className={`stage ${done ? 'stage-done' : ''} ${active ? 'stage-active' : ''}`}>
                <span className="stage-dot" aria-hidden>
                  {done ? '✓' : active ? '●' : '○'}
                </span>
                <span>{STAGE_LABEL[s]}</span>
                {active && <span className="stage-spinner" aria-hidden />}
              </div>
            );
          })}
        </div>

        <div className="proc-meta">
          <span className="muted">Elapsed</span>
          <span className="mono">{formatDuration(elapsed)}</span>
        </div>

        {stream.error && (
          <div className="banner banner-error" style={{ marginTop: 16 }} role="alert">
            <span aria-hidden>✕</span>
            <div>
              <div className="banner-title">Something went wrong</div>
              <div className="muted">{stream.error}</div>
              <div className="faint" style={{ marginTop: 4 }}>
                Full details are in this project’s separation.log.
              </div>
            </div>
          </div>
        )}

        <div className="activity-log" aria-label="Activity log">
          {stream.events.length === 0 ? (
            <div className="faint">Waiting for the first update…</div>
          ) : (
            stream.events.map((e, i) => (
              <div key={i} className="log-line">
                <span className="log-stage">{STAGE_LABEL[e.stage] ?? e.stage}</span>
                <span className="muted">{e.message}</span>
              </div>
            ))
          )}
        </div>

        <div className="proc-actions">
          {!terminal && (
            <button className="btn btn-danger" onClick={() => void cancel()} disabled={cancelling}>
              {cancelling ? 'Cancelling…' : 'Cancel'}
            </button>
          )}
          {stream.status === 'complete' && (
            <button className="btn btn-primary" onClick={onOpenMixer}>
              Open mixer
            </button>
          )}
          {terminal && (
            <button className="btn" onClick={onNewSplit}>
              New split
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}
