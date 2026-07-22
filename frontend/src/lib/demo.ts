/**
 * Demo mode — the hosted build has no backend.
 *
 * Stems is local-first: separation needs Demucs, a real filesystem and minutes of
 * CPU, none of which exist on static hosting. So the deployed build ships one
 * already-separated track under public/demo/ and this module answers the `/api`
 * calls the UI makes, reading those static files instead.
 *
 * It patches `fetch` rather than swapping the `api` object because the transport
 * and waveform code fetch audio/peaks directly by URL; intercepting at the
 * network boundary covers every caller with one shim.
 *
 * Everything that would mutate state (import, separate, export, settings) is
 * refused with the same ApiError shape the real backend uses, so the existing
 * error UI explains the limitation instead of showing a crash.
 */

import type { Health, Project, ProjectSummary } from '../types';

export const IS_DEMO = import.meta.env.VITE_DEMO === '1';

const DEMO_BASE = `${import.meta.env.BASE_URL ?? '/'}demo`.replace(/\/{2,}/g, '/');

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** The real backend's error envelope, so ErrorPanel renders these normally. */
function refuse(message: string, nextAction: string): Response {
  return json(
    {
      detail: {
        message,
        reason: 'This is the hosted demo, which runs without a backend.',
        nextAction,
        details: null,
      },
    },
    501,
  );
}

const RUN_LOCALLY = 'Run Stems locally (see the README) to use your own tracks.';

let manifestPromise: Promise<Project> | null = null;
function loadManifest(): Promise<Project> {
  manifestPromise ??= fetch(`${DEMO_BASE}/manifest.json`).then((r) => {
    if (!r.ok) throw new Error(`demo manifest missing (${r.status})`);
    return r.json() as Promise<Project>;
  });
  return manifestPromise;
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

/** Route one `/api/...` request to static demo assets. Returns null if the path
 *  isn't one we serve, so the caller can fall through to the network. */
async function route(path: string, method: string): Promise<Response | null> {
  if (method !== 'GET') {
    if (path.includes('/exports/')) {
      return refuse('Export is disabled in the demo.', RUN_LOCALLY);
    }
    if (path.endsWith('/import') || path.includes('/separate') || path.includes('/retry')) {
      return refuse('Splitting audio needs the local Stems backend.', RUN_LOCALLY);
    }
    return refuse('That action needs the local Stems backend.', RUN_LOCALLY);
  }

  if (path === '/api/health') return json(HEALTH);
  if (path === '/api/projects') return json([toSummary(await loadManifest())]);
  if (path === '/api/settings') {
    return refuse('Settings are disabled in the demo.', RUN_LOCALLY);
  }

  const project = path.match(/^\/api\/projects\/([^/]+)(\/.*)?$/);
  if (project) {
    const rest = project[2] ?? '';
    const manifest = await loadManifest();

    if (rest === '') return json(manifest);

    if (rest === '/audio/original') return fetch(`${DEMO_BASE}/original.mp3`);

    const stem = rest.match(/^\/audio\/stems\/([\w-]+)$/);
    if (stem) return fetch(`${DEMO_BASE}/stems/${stem[1]}.mp3`);

    const wave = rest.match(/^\/waveforms\/([\w-]+)$/);
    if (wave) return fetch(`${DEMO_BASE}/waveform/${wave[1]}.json`);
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

    try {
      const res = await route(path, method);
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
