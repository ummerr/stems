import type { ReactNode } from 'react';
import './panel.css';

interface Props {
  title: string;
  /** When given, the ✕ button becomes real and calls this. Otherwise all three
   *  titlebar buttons are inert decoration. */
  onClose?: () => void;
  closeLabel?: string;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

/** A Winamp-style window: striped titlebar with the centered title and the
 *  _ □ ✕ cluster, over a beveled body.
 *
 *  Only ✕ is ever interactive, and only when `onClose` is passed — a fake
 *  minimize that swallows a click and does nothing is worse than no button. */
export function Panel({
  title,
  onClose,
  closeLabel,
  className = '',
  bodyClassName = '',
  children,
}: Props) {
  return (
    <section className={`wa-window ${className}`}>
      <div className="wa-titlebar">
        <span className="wa-title">{title}</span>
        <span className="wa-window-btns">
          <span className="wa-wb" aria-hidden>
            _
          </span>
          <span className="wa-wb" aria-hidden>
            □
          </span>
          {onClose ? (
            <button
              type="button"
              className="wa-wb wa-wb-close"
              onClick={onClose}
              aria-label={closeLabel ?? `Close ${title}`}
              title={closeLabel ?? 'Close'}
            >
              ✕
            </button>
          ) : (
            <span className="wa-wb" aria-hidden>
              ✕
            </span>
          )}
        </span>
      </div>
      <div className={`wa-body ${bodyClassName}`}>{children}</div>
    </section>
  );
}
