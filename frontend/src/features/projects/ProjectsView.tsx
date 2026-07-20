import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { formatBytes, formatDate, formatDuration } from '../../lib/format';
import type { ProjectSummary } from '../../types';
import './projects.css';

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

  return (
    <div>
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
            <div key={p.id} className="project-row card">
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
                <button className="btn btn-danger" onClick={() => void onDelete(p.id)}>
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
