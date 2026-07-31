import { useEffect, useState } from 'react';
import {
  DEMO_BASE,
  DemoCatalogEntry,
  loadDemoIndex,
  loadDemoProject,
} from '../../lib/demo';
import { Panel } from '../../components/Panel';
import { formatDuration } from '../../lib/format';
import { STEM_COLOR, STEM_LABEL } from '../../lib/stemMeta';
import type { Project } from '../../types';
import './demo-showcase.css';

/**
 * The hosted demo's landing section: every pre-split track as a card that
 * jumps straight into the mixer. This is what makes the demo feel stocked
 * rather than empty — visitors get playable material before they ever hit
 * the (disabled) import flow.
 */

interface ShowcaseItem {
  entry: DemoCatalogEntry;
  project: Project;
  peaks: number[] | null;
}

const SPARK_BARS = 72;

/** Downsample the cached 1200-bucket envelope to a card-sized bar strip. */
function sparkline(peaks: number[], bars = SPARK_BARS): number[] {
  const bucket = Math.max(1, Math.floor(peaks.length / bars));
  const out: number[] = [];
  for (let i = 0; i < bars; i++) {
    const slice = peaks.slice(i * bucket, (i + 1) * bucket);
    out.push(slice.length ? Math.max(...slice) : 0);
  }
  return out;
}

async function loadShowcase(): Promise<ShowcaseItem[]> {
  const index = await loadDemoIndex();
  return Promise.all(
    index.map(async (entry) => {
      const project = await loadDemoProject(entry);
      let peaks: number[] | null = null;
      try {
        const res = await fetch(`${DEMO_BASE}/${entry.dir}/waveform/original.json`);
        if (res.ok) peaks = sparkline(((await res.json()) as { peaks: number[] }).peaks);
      } catch {
        // decoration only — the card just renders without a waveform
      }
      return { entry, project, peaks };
    }),
  );
}

export function DemoShowcase({ onOpenProject }: { onOpenProject: (id: string) => void }) {
  const [items, setItems] = useState<ShowcaseItem[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    loadShowcase().then(
      (loaded) => alive && setItems(loaded),
      () => alive && setError(true),
    );
    return () => {
      alive = false;
    };
  }, []);

  if (error) return null; // the rest of the page still works without the shelf

  return (
    <Panel title="Stems — Demo Tracks" className="showcase">
      <div className="showcase-head">
        <div>
          <h1>Pick a track, pull it apart</h1>
          <p className="page-sub">
            Already split into vocals, drums, bass and other — open one and start muting,
            soloing and remixing. Everything plays and exports right in your browser.
          </p>
        </div>
      </div>

      <div className="showcase-grid">
        {(items ?? []).map(({ entry, project, peaks }) => (
          <button
            key={entry.id}
            className="demo-card"
            style={{ '--card-accent': entry.accent ?? 'var(--accent)' } as React.CSSProperties}
            onClick={() => onOpenProject(entry.id)}
          >
            <div className="dc-wave" aria-hidden>
              {peaks ? (
                <svg viewBox={`0 0 ${SPARK_BARS * 3} 44`} preserveAspectRatio="none">
                  {peaks.map((p, i) => {
                    const h = Math.max(2, p * 40);
                    return (
                      <rect
                        key={i}
                        x={i * 3}
                        y={(44 - h) / 2}
                        width={2}
                        height={h}
                        fill="var(--card-accent)"
                      />
                    );
                  })}
                </svg>
              ) : (
                <div className="dc-wave-empty" />
              )}
            </div>

            <div className="dc-title-row">
              <span className="dc-title">{project.title}</span>
              <span className="dc-open">Open mixer →</span>
            </div>

            <div className="dc-meta">
              {entry.genre && <span className="dc-chip">{entry.genre}</span>}
              {entry.bpm != null && <span className="muted">{entry.bpm} BPM</span>}
              <span className="muted">{formatDuration(project.durationSeconds)}</span>
              <span className={`dc-source dc-source-${entry.source ?? 'multitrack'}`}>
                {entry.source === 'demucs' ? 'Split by Demucs' : 'Studio multitrack'}
              </span>
            </div>

            {entry.blurb && <div className="dc-blurb faint">{entry.blurb}</div>}
            {entry.credit && <div className="dc-credit">{entry.credit}</div>}

            <div className="dc-stems">
              {project.stems.map((s) => (
                <span key={s.type} className="dc-stem">
                  <span className="dc-dot" style={{ background: STEM_COLOR[s.type] }} />
                  {STEM_LABEL[s.type] ?? s.type}
                </span>
              ))}
            </div>
          </button>
        ))}
        {items === null &&
          Array.from({ length: 4 }, (_, i) => <div key={i} className="demo-card dc-loading" />)}
      </div>
    </Panel>
  );
}
