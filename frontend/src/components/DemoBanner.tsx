/**
 * Shown only in the hosted demo build (`VITE_DEMO=1`).
 *
 * Stems is a local-first app: the backend runs on your machine, does the actual
 * separation, and owns your audio. The hosted build has no backend — instead it
 * ships a catalog of already-separated tracks served from static files (see
 * lib/demo.ts), so the mixer is fully playable while anything that needs real
 * compute (importing, splitting) is refused. Say that up front so visitors
 * read the disabled parts as a boundary rather than a broken app.
 */
import { IS_DEMO } from '../lib/demo';

export function DemoBanner() {
  if (!IS_DEMO) return null;

  return (
    <div className="banner banner-warn" role="status">
      <span aria-hidden>◐</span>
      <div>
        <div className="banner-title">Live demo — pre-split tracks, everything in your browser</div>
        <div className="muted">
          Play, solo, loop, remix any track below — and export: mixes and stems are rendered right
          here by{' '}
          <strong>FFmpeg compiled to WebAssembly</strong> (the engine downloads once, ~31&nbsp;MB,
          on your first export). Splitting your own music needs Demucs on a real machine, so
          importing is switched off here. To use it for real, clone{' '}
          <a href="https://github.com/ummerr/stems" target="_blank" rel="noreferrer">
            github.com/ummerr/stems
          </a>{' '}
          and run <code>make install &amp;&amp; make dev</code> — your audio never leaves your
          computer.
        </div>
      </div>
    </div>
  );
}
