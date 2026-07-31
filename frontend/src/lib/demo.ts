/**
 * Demo mode — the hosted build has no backend.
 *
 * Stems is local-first: separation needs Demucs, a real filesystem and minutes of
 * CPU, none of which exist on static hosting. So the deployed build ships a small
 * catalog of already-separated tracks under public/demo/ — one directory per
 * project plus an index.json describing them — and this module answers the `/api`
 * calls the UI makes, reading those static files instead.
 *
 * It patches `fetch` rather than swapping the `api` object because the transport
 * and waveform code fetch audio/peaks directly by URL; intercepting at the
 * network boundary covers every caller with one shim.
 *
 * Exports are the exception: they run for real, in the browser, via FFmpeg
 * compiled to WebAssembly (see ffmpegExport.ts, lazy-loaded on first use).
 * Everything else that would mutate state (import, separate, settings) is
 * refused with the same ApiError shape the real backend uses, so the existing
 * error UI explains the limitation instead of showing a crash.
 */

import type {
  ExportFormat,
  ExportOptions,
  Health,
  Project,
  ProjectSummary,
  TrackMixSpec,
} from '../types';

export const IS_DEMO = import.meta.env.VITE_DEMO === '1';

export const DEMO_BASE = `${import.meta.env.BASE_URL ?? '/'}demo`.replace(/\/{2,}/g, '/');

/** One row of public/demo/index.json — where a project lives plus the display
 *  metadata the home-page showcase renders (genre, blurb, accent, …). */
export interface DemoCatalogEntry {
  dir: string;
  id: string;
  title: string;
  genre?: string;
  bpm?: number;
  accent?: string;
  /** 'demucs' = a real separation; 'multitrack' = stems recorded separately. */
  source?: 'demucs' | 'multitrack';
  blurb?: string;
  /** Provenance for material that isn't ours: label, date, and why it's free
   *  to publish. Shown on the card — the public-domain claim should be
   *  checkable by whoever is looking at the track. */
  credit?: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** The real backend's error envelope, so ErrorPanel renders these normally. */
function refuse(message: string, nextAction: string, status = 501): Response {
  return json(
    {
      detail: {
        message,
        reason: 'This is the hosted demo, which runs without a backend.',
        nextAction,
        details: null,
      },
    },
    status,
  );
}

const RUN_LOCALLY = 'Run Stems locally (see the README) to use your own tracks.';

let indexPromise: Promise<DemoCatalogEntry[]> | null = null;
export function loadDemoIndex(): Promise<DemoCatalogEntry[]> {
  indexPromise ??= fetch(`${DEMO_BASE}/index.json`).then((r) => {
    if (!r.ok) throw new Error(`demo index missing (${r.status})`);
    return r.json() as Promise<DemoCatalogEntry[]>;
  });
  return indexPromise;
}

async function entryFor(projectId: string): Promise<DemoCatalogEntry | null> {
  const index = await loadDemoIndex();
  return index.find((e) => e.id === projectId) ?? null;
}

/** Base URL of one demo project's static assets (audio, waveforms, …). */
export async function demoAssetBase(projectId: string): Promise<string> {
  const entry = await entryFor(projectId);
  if (!entry) throw new Error(`unknown demo project '${projectId}'`);
  return `${DEMO_BASE}/${entry.dir}`;
}

const manifestCache = new Map<string, Promise<Project>>();
export function loadDemoProject(entry: DemoCatalogEntry): Promise<Project> {
  let cached = manifestCache.get(entry.id);
  if (!cached) {
    cached = fetch(`${DEMO_BASE}/${entry.dir}/manifest.json`).then((r) => {
      if (!r.ok) throw new Error(`demo manifest for '${entry.dir}' missing (${r.status})`);
      return r.json() as Promise<Project>;
    });
    manifestCache.set(entry.id, cached);
  }
  return cached;
}

function toSummary(p: Project): ProjectSummary {
  return {
    id: p.id,
    title: p.title,
    sourceFilename: p.sourceFilename,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    status: p.status,
    separationMode: p.separationMode,
    durationSeconds: p.durationSeconds,
    directorySizeBytes: p.sizeBytes,
  };
}

const HEALTH: Health = {
  status: 'ok',
  demucsAvailable: false,
  ffmpegAvailable: false,
  ffmpegVersion: null,
  // `ready` gates the import UI. The demo can't separate anything, and saying so
  // here is what makes the app surface its own "demo" affordances rather than
  // pretending a split is one click away.
  ready: false,
};

/** In-browser export via ffmpeg.wasm. The module (and the ~31 MB engine it
 *  downloads) loads only when someone actually exports. */
async function runBrowserExport(
  kind: string,
  projectId: string,
  body: string | null,
): Promise<Response> {
  const entry = await entryFor(projectId);
  if (!entry) return refuse('That project is not part of the demo.', RUN_LOCALLY, 404);
  const manifest = await loadDemoProject(entry);
  const ff = await import('./ffmpegExport');
  const payload = (body ? JSON.parse(body) : {}) as {
    stem?: string;
    format?: ExportFormat;
    tracks?: Record<string, TrackMixSpec>;
    options?: ExportOptions;
  };
  const format = payload.format ?? 'wav';
  try {
    if (kind === 'stem') {
      return json(await ff.demoExportStem(manifest, payload.stem ?? '', format, payload.options));
    }
    if (kind === 'all') {
      return json(await ff.demoExportAll(manifest, format, payload.options));
    }
    return json(await ff.demoExportMix(manifest, format, payload.tracks ?? {}, payload.options));
  } catch (e) {
    return json(
      {
        detail: {
          message: 'In-browser export failed.',
          reason: 'The demo encodes exports with FFmpeg WebAssembly in your browser.',
          nextAction: 'Try again, or run Stems locally for backend exports.',
          details: e instanceof Error ? e.message : String(e),
        },
      },
      500,
    );
  }
}

/** Route one `/api/...` request to static demo assets. Returns null if the path
 *  isn't one we serve, so the caller can fall through to the network. */
async function route(path: string, method: string, body: string | null): Promise<Response | null> {
  if (method !== 'GET') {
    const exp = path.match(/^\/api\/projects\/([^/]+)\/exports\/(stem|all|mix)$/);
    if (method === 'POST' && exp) {
      return runBrowserExport(exp[2], exp[1], body);
    }
    if (path.endsWith('/import') || path.includes('/separate') || path.includes('/retry')) {
      return refuse('Splitting audio needs the local Stems backend.', RUN_LOCALLY);
    }
    return refuse('That action needs the local Stems backend.', RUN_LOCALLY);
  }

  if (path === '/api/health') return json(HEALTH);
  if (path === '/api/projects') {
    const index = await loadDemoIndex();
    const projects = await Promise.all(index.map(loadDemoProject));
    return json(projects.map(toSummary));
  }
  if (path === '/api/settings') {
    return refuse('Settings are disabled in the demo.', RUN_LOCALLY);
  }

  const project = path.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
  if (project) {
    const entry = await entryFor(project[1]);
    if (!entry) return refuse('That project is not part of the demo.', RUN_LOCALLY, 404);
    const rest = project[2] ?? '';
    const base = `${DEMO_BASE}/${entry.dir}`;

    if (rest === '') return json(await loadDemoProject(entry));

    if (rest === '/audio/original') return fetch(`${base}/original.mp3`);

    const stem = rest.match(/^\/audio\/stems\/([\w-]+)$/);
    if (stem) return fetch(`${base}/stems/${stem[1]}.mp3`);

    const wave = rest.match(/^\/waveforms\/([\w-]+)$/);
    if (wave) return fetch(`${base}/waveform/${wave[1]}.json`);

    const stats = rest.match(/^\/analysis\/([\w-]+)$/);
    if (stats) return fetch(`${base}/analysis/${stats[1]}.json`);
  }

  return null;
}

export function installDemoApi(): void {
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    // Only same-origin /api paths are ours; static asset fetches pass through.
    const path = url.startsWith('http') ? new URL(url).pathname : url.split('?')[0];
    if (!path.startsWith('/api/')) return real(input, init);
    const body = typeof init?.body === 'string' ? init.body : null;

    try {
      const res = await route(path, method, body);
      if (res) return res;
    } catch (e) {
      return json(
        {
          detail: {
            message: 'The demo assets could not be loaded.',
            reason: 'A file under /demo is missing from this build.',
            nextAction: 'Rebuild with scripts/build_demo.sh, or run Stems locally.',
            details: e instanceof Error ? e.message : String(e),
          },
        },
        500,
      );
    }
    return refuse('That endpoint is not available in the demo.', RUN_LOCALLY);
  };
}
