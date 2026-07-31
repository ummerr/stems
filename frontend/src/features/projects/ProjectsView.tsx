import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { Panel } from '../../components/Panel';
import { formatBytes, formatDate, formatDuration } from '../../lib/format';
import type { ProjectSummary } from '../../types';
import './projects.css';

const RETRYABLE = new Set(['failed', 'cancelled', 'interrupted']);

const STATUS_LABEL: Record<string, string> = {
  imported: 'Imported',
  queued: 'Queued',
  running: 'Processing',
  complete: 'Complete',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
};

export function ProjectsView({ onOpenProject }: { onOpenProject: (id: string) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setProjects(await api.listProjects());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onDelete = useCallback(
    async (id: string) => {
      if (!confirm('Delete this project and all of its generated files?')) return;
      await api.deleteProject(id);
      void refresh();
    },
    [refresh],
  );

  const onRetry = useCallback(
    async (id: string) => {
      try {
        await api.retrySeparation(id);
        void refresh();
      } catch (e) {
        setError(e instanceof ApiError ? e.detail.message : 'Retry failed');
      }
    },
    [refresh],
  );

  const onReveal = useCallback(async (id: string) => {
    try {
      await api.revealProject(id);
    } catch (e) {
      setError(e instanceof ApiError ? e.detail.message : 'Could not reveal folder');
    }
  }, []);

  return (
    <Panel title="Stems — Projects">
      <div className="projects-head">
        <div>
          <h1>Projects</h1>
          <p className="page-sub">Previously imported songs and their splits.</p>
        </div>
        <button className="btn" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>

      {error && (
        <div className="banner banner-error" role="alert">
          <span aria-hidden>✕</span>
          <div className="muted">{error}</div>
        </div>
      )}

      {loading ? (
        <div className="muted">Loading…</div>
      ) : projects.length === 0 ? (
        <div className="card muted">No projects yet. Start with a New Split.</div>
      ) : (
        <div className="project-list">
          {projects.map((p) => (
            <div key={p.id} className="project-row">
              <div className="pr-main">
                <div className="pr-title">{p.title}</div>
                <div className="faint">{p.sourceFilename}</div>
              </div>
              <div className="pr-meta">
                <span className={`status status-${p.status}`}>
                  {STATUS_LABEL[p.status] ?? p.status}
                </span>
                <span className="muted">
                  {p.separationMode === 'two_stem'
                    ? '2 stems'
                    : p.separationMode === 'four_stem'
                      ? '4 stems'
                      : '—'}
                </span>
                <span className="muted">{formatDuration(p.durationSeconds)}</span>
                <span className="muted">{formatBytes(p.directorySizeBytes)}</span>
                <span className="faint">{formatDate(p.createdAt)}</span>
              </div>
              <div className="pr-actions">
                {p.status === 'complete' && (
                  <button className="btn btn-primary" onClick={() => onOpenProject(p.id)}>
                    Open
                  </button>
                )}
                {RETRYABLE.has(p.status) && (
                  <button className="btn" onClick={() => void onRetry(p.id)}>
                    Retry
                  </button>
                )}
                <button className="btn" onClick={() => void onReveal(p.id)} title="Reveal in Finder">
                  Reveal
                </button>
                <button className="btn btn-danger" onClick={() => void onDelete(p.id)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
