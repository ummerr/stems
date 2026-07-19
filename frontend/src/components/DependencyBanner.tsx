import type { Health } from '../types';

/**
 * Warns the user when a processing prerequisite is unavailable, before they try
 * to split a song. Renders nothing when everything is ready.
 */
export function DependencyBanner({ health }: { health: Health | null }) {
  if (!health || health.ready) return null;

  const missing: { name: string; fix: string }[] = [];
  if (!health.ffmpegAvailable) {
    missing.push({ name: 'FFmpeg', fix: 'brew install ffmpeg' });
  }
  if (!health.demucsAvailable) {
    missing.push({ name: 'Demucs', fix: 'make install' });
  }

  return (
    <div className="banner banner-warn" role="status">
      <span aria-hidden>⚠</span>
      <div>
        <div className="banner-title">Some processing tools are missing</div>
        <div className="muted">
          Stems can list projects, but it can’t split songs until these are installed:
        </div>
        <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          {missing.map((m) => (
            <li key={m.name}>
              <strong>{m.name}</strong> — run <code>{m.fix}</code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
