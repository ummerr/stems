import { useEffect, useState } from 'react';

/** Characters per second. Winamp's title crawl is unhurried; tie the duration
 *  to the text length so a long title scrolls at the same speed as a short
 *  one instead of racing to finish in a fixed time. */
const CHARS_PER_SEC = 7;

const SEPARATOR = '  ***  ';

interface Props {
  text: string;
  playing: boolean;
}

/** The scrolling LCD title from Winamp's main window.
 *
 *  The text is rendered twice inside an overflowing strip and the pair is
 *  translated by exactly half its own width, so the wrap is seamless — no jump
 *  at the loop point. */
export function Marquee({ text, playing }: Props) {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  if (reduced) {
    return (
      <div className="wa-marquee wa-marquee-static" title={text}>
        <span>{text}</span>
      </div>
    );
  }

  const run = text + SEPARATOR;
  const duration = Math.max(6, run.length / CHARS_PER_SEC);

  return (
    <div className="wa-marquee" title={text}>
      <div
        className="wa-marquee-inner"
        style={{
          animationDuration: `${duration}s`,
          animationPlayState: playing ? 'running' : 'paused',
        }}
      >
        <span>{run}</span>
        <span aria-hidden>{run}</span>
      </div>
    </div>
  );
}
