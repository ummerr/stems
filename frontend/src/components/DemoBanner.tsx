/**
 * Shown only in the hosted demo build (`VITE_DEMO=1`).
 *
 * Stems is a local-first app: the backend runs on your machine, does the actual
 * separation, and owns your audio. The hosted build is the UI alone with nothing
 * behind it, so every request fails by design. Rather than let visitors read
 * those failures as a broken app, say up front what this is and how to run the
 * real thing.
 */
export const IS_DEMO = import.meta.env.VITE_DEMO === '1';

export function DemoBanner() {
  if (!IS_DEMO) return null;

  return (
    <div className="banner banner-warn" role="status">
      <span aria-hidden>◐</span>
      <div>
        <div className="banner-title">This is a UI preview — nothing is running behind it</div>
        <div className="muted">
          Stems runs entirely on your own machine: your audio is never uploaded, so there is no
          server here to split songs. Importing and playback won’t work in this preview. To use it
          for real, clone{' '}
          <a href="https://github.com/ummerr/stems" target="_blank" rel="noreferrer">
            github.com/ummerr/stems
          </a>{' '}
          and run <code>make install &amp;&amp; make dev</code>.
        </div>
      </div>
    </div>
  );
}
