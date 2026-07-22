/**
 * Shown only in the hosted demo build (`VITE_DEMO=1`).
 *
 * Stems is a local-first app: the backend runs on your machine, does the actual
 * separation, and owns your audio. The hosted build has no backend — instead it
 * ships one already-separated track and serves it from static files (see
 * lib/demo.ts), so the mixer is fully playable while anything that needs real
 * compute (importing, splitting, exporting) is refused. Say that up front so
 * visitors read the disabled parts as a boundary rather than a broken app.
 */
import { IS_DEMO } from '../lib/demo';

export function DemoBanner() {
  if (!IS_DEMO) return null;

  return (
    <div className="banner banner-warn" role="status">
      <span aria-hidden>◐</span>
      <div>
        <div className="banner-title">Live demo — one track, no backend</div>
        <div className="muted">
          Play, solo, loop and remix the bundled track: it all runs in your browser. Splitting your
          own music needs Demucs on a real machine, so importing and exporting are switched off
          here. To use it for real, clone{' '}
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
