import type {
  ApiErrorDetail,
  ExportFormat,
  ExportOptions,
  ExportResponse,
  Health,
  JobResponse,
  Project,
  ProjectSummary,
  SeparationMode,
  SettingsInfo,
  TrackAnalysis,
  TrackMixSpec,
  UserSettings,
} from '../types';

/**
 * Thin API client. All calls go through the Vite proxy to the local backend.
 * Errors are normalized to ApiError so the UI can show message/reason/nextAction.
 */

export class ApiError extends Error {
  detail: ApiErrorDetail;
  status: number;

  constructor(status: number, detail: ApiErrorDetail) {
    super(detail.message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (e) {
    throw new ApiError(0, {
      message: 'Could not reach the Stems backend.',
      reason: 'The backend may not be running.',
      nextAction: 'Start it with `make dev`, then retry.',
      details: e instanceof Error ? e.message : String(e),
    });
  }

  if (!res.ok) {
    let detail: ApiErrorDetail = {
      message: `Request failed (${res.status})`,
      reason: null,
      nextAction: null,
      details: null,
    };
    try {
      const body = await res.json();
      if (body?.detail?.message) detail = body.detail;
      else if (typeof body?.detail === 'string') detail.message = body.detail;
    } catch {
      // non-JSON error body; keep default
    }
    throw new ApiError(res.status, detail);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  health: () => request<Health>('/api/health'),

  listProjects: () => request<ProjectSummary[]>('/api/projects'),

  getProject: (id: string) => request<Project>(`/api/projects/${id}`),

  importProject: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<Project>('/api/projects/import', { method: 'POST', body: form });
  },

  deleteProject: (id: string) =>
    request<void>(`/api/projects/${id}`, { method: 'DELETE' }),

  retrySeparation: (projectId: string, mode?: SeparationMode) =>
    request<JobResponse>(`/api/projects/${projectId}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mode ? { mode } : {}),
    }),

  revealProject: (projectId: string) =>
    request<{ revealed: boolean }>(`/api/projects/${projectId}/reveal`, { method: 'POST' }),

  getSettings: () => request<SettingsInfo>('/api/settings'),

  updateSettings: (settings: UserSettings) =>
    request<SettingsInfo>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    }),

  clearCache: () => request<{ freedBytes: number }>('/api/settings/clear-cache', { method: 'POST' }),

  revealDataFolder: () =>
    request<{ revealed: boolean }>('/api/settings/reveal', { method: 'POST' }),

  startSeparation: (projectId: string, mode: SeparationMode) =>
    request<JobResponse>(`/api/projects/${projectId}/separate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    }),

  getJob: (jobId: string) => request<JobResponse>(`/api/jobs/${jobId}`),

  cancelJob: (jobId: string) =>
    request<JobResponse>(`/api/jobs/${jobId}/cancel`, { method: 'POST' }),

  getAnalysis: (projectId: string, track: string) =>
    request<TrackAnalysis>(`/api/projects/${projectId}/analysis/${track}`),

  exportStem: (projectId: string, stem: string, format: ExportFormat, options?: ExportOptions) =>
    request<ExportResponse>(`/api/projects/${projectId}/exports/stem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stem, format, ...(options ? { options } : {}) }),
    }),

  exportAll: (projectId: string, format: ExportFormat, options?: ExportOptions) =>
    request<ExportResponse>(`/api/projects/${projectId}/exports/all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, ...(options ? { options } : {}) }),
    }),

  exportMix: (
    projectId: string,
    format: ExportFormat,
    tracks: Record<string, TrackMixSpec>,
    options?: ExportOptions,
  ) =>
    request<ExportResponse>(`/api/projects/${projectId}/exports/mix`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ format, tracks, ...(options ? { options } : {}) }),
    }),
};

/** Trigger a browser download for a completed export. */
export function downloadExport(exp: ExportResponse): void {
  const a = document.createElement('a');
  a.href = exp.downloadUrl;
  a.download = exp.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
