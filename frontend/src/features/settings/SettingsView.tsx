import type { Health } from '../../types';

/**
 * Settings — Phase 1 shows dependency status (read-only). Editable defaults and
 * cache/data actions land in Phase 5.
 */
export function SettingsView({ health }: { health: Health | null }) {
  return (
    <div>
      <h1>Settings</h1>
      <p className="page-sub">Preferences and dependency status.</p>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2>Dependencies</h2>
        <DepRow
          name="FFmpeg"
          ok={health?.ffmpegAvailable ?? false}
          detail={health?.ffmpegVersion ?? 'Needed to read and convert audio.'}
          fix="brew install ffmpeg"
        />
        <DepRow
          name="Demucs"
          ok={health?.demucsAvailable ?? false}
          detail="The separation engine. Installed into the backend virtualenv."
          fix="make install"
        />
      </div>

      <div className="card">
        <h2>Preferences</h2>
        <p className="muted">
          Editable defaults (separation mode, export format, storage directory, concurrent jobs,
          cache) arrive in a later phase. For now Stems uses sensible defaults.
        </p>
      </div>
    </div>
  );
}

function DepRow({
  name,
  ok,
  detail,
  fix,
}: {
  name: string;
  ok: boolean;
  detail: string;
  fix: string;
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 12,
        padding: '10px 0',
        borderBottom: '1px solid var(--border)',
      }}
    >
      <span style={{ color: ok ? 'var(--ok)' : 'var(--danger)', fontWeight: 700 }}>
        {ok ? '✓' : '✕'}
      </span>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 600 }}>{name}</div>
        <div className="faint">{detail}</div>
      </div>
      {!ok && (
        <code
          style={{
            fontFamily: 'var(--mono)',
            background: 'var(--bg)',
            padding: '2px 8px',
            borderRadius: 4,
            fontSize: 12,
          }}
        >
          {fix}
        </code>
      )}
    </div>
  );
}
