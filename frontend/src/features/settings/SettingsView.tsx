import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { Panel } from '../../components/Panel';
import { formatBytes } from '../../lib/format';
import type { ExportFormat, Health, SeparationMode, SettingsInfo } from '../../types';
import './settings.css';

export function SettingsView({ health }: { health: Health | null }) {
  const [settings, setSettings] = useState<SettingsInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [cacheMsg, setCacheMsg] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSettings()
      .then(setSettings)
      .catch((e) => setError(e instanceof ApiError ? e.detail.message : 'Failed to load settings'));
  }, []);

  const update = useCallback(
    async (patch: Partial<SettingsInfo>) => {
      if (!settings) return;
      const next = { ...settings, ...patch };
      setSettings(next);
      try {
        const saved = await api.updateSettings({
          defaultSeparationMode: next.defaultSeparationMode,
          defaultExportFormat: next.defaultExportFormat,
          copySourceIntoProject: next.copySourceIntoProject,
          maxConcurrentJobs: next.maxConcurrentJobs,
        });
        setSettings(saved);
        setSaved(true);
        setTimeout(() => setSaved(false), 1200);
      } catch (e) {
        setError(e instanceof ApiError ? e.detail.message : 'Failed to save settings');
      }
    },
    [settings],
  );

  const clearCache = useCallback(async () => {
    try {
      const { freedBytes } = await api.clearCache();
      setCacheMsg(`Freed ${formatBytes(freedBytes)}.`);
      setTimeout(() => setCacheMsg(null), 3000);
    } catch (e) {
      setError(e instanceof ApiError ? e.detail.message : 'Failed to clear cache');
    }
  }, []);

  return (
    <Panel title="Stems — Preferences">
      <h1>Settings</h1>
      <p className="page-sub">Preferences and dependency status. {saved && <span className="ok-inline">Saved ✓</span>}</p>

      {error && (
        <div className="banner banner-error" role="alert">
          <span aria-hidden>✕</span>
          <div className="muted">{error}</div>
        </div>
      )}

      {settings && (
        <div className="card settings-card">
          <h2>Defaults</h2>

          <Row label="Default separation mode">
            <div className="seg" role="group">
              {(
                [
                  ['four_stem', '4 stems'],
                  ['two_stem', '2 stems'],
                ] as [SeparationMode, string][]
              ).map(([v, l]) => (
                <button
                  key={v}
                  className={settings.defaultSeparationMode === v ? 'active' : ''}
                  onClick={() => void update({ defaultSeparationMode: v })}
                >
                  {l}
                </button>
              ))}
            </div>
          </Row>

          <Row label="Default export format">
            <div className="seg" role="group">
              {(['wav', 'mp3', 'flac', 'ogg', 'm4a'] as ExportFormat[]).map((v) => (
                <button
                  key={v}
                  className={settings.defaultExportFormat === v ? 'active' : ''}
                  onClick={() => void update({ defaultExportFormat: v })}
                >
                  {v.toUpperCase()}
                </button>
              ))}
            </div>
          </Row>

          <Row
            label="Max concurrent splits"
            hint="Applied on backend restart. More than one at a time uses more CPU/RAM."
          >
            <input
              type="number"
              min={1}
              max={4}
              value={settings.maxConcurrentJobs}
              onChange={(e) =>
                void update({
                  maxConcurrentJobs: Math.max(1, Math.min(4, parseInt(e.target.value) || 1)),
                })
              }
              className="num-input"
            />
          </Row>

          <Row
            label="Keep a copy of source files"
            hint="Imported files are always stored in the project. This preference is reserved for a future import-by-path flow."
          >
            <input
              type="checkbox"
              checked={settings.copySourceIntoProject}
              onChange={(e) => void update({ copySourceIntoProject: e.target.checked })}
            />
          </Row>
        </div>
      )}

      {settings && (
        <div className="card settings-card">
          <h2>Storage</h2>
          <Row label="Project storage">
            <code className="path">{settings.projectStorageDirectory}</code>
          </Row>
          <Row label="Application data">
            <div className="storage-actions">
              <code className="path">{settings.dataDirectory}</code>
              <button className="btn" onClick={() => void api.revealDataFolder()}>
                Reveal in Finder
              </button>
            </div>
          </Row>
          <Row label="Cache" hint="Removes regenerable waveform caches. Stems and exports are kept.">
            <div className="storage-actions">
              <button className="btn" onClick={() => void clearCache()}>
                Clear cache
              </button>
              {cacheMsg && <span className="faint">{cacheMsg}</span>}
            </div>
          </Row>
        </div>
      )}

      <div className="card settings-card">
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
          detail="The separation engine, installed into the backend virtualenv."
          fix="make install"
        />
      </div>
    </Panel>
  );
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-label">
        <div>{label}</div>
        {hint && <div className="faint settings-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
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
    <div className="dep-row">
      <span className={ok ? 'dep-ok' : 'dep-bad'}>{ok ? '✓' : '✕'}</span>
      <div style={{ flex: 1 }}>
        <div style={{ fontWeight: 600 }}>{name}</div>
        <div className="faint">{detail}</div>
      </div>
      {!ok && <code className="path">{fix}</code>}
    </div>
  );
}
