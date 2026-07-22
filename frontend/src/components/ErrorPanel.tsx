import { useState } from 'react';
import type { ApiErrorDetail } from '../types';
import './error-panel.css';

interface Props {
  title?: string;
  detail: ApiErrorDetail | string;
  onDismiss?: () => void;
}

/**
 * Consistent, actionable error surface (spec §12): what failed, a likely reason,
 * a next action, and a "copy details" button for the technical text — never a
 * raw traceback as the primary message.
 */
export function ErrorPanel({ title = 'Something went wrong', detail, onDismiss }: Props) {
  const [copied, setCopied] = useState(false);
  const d: ApiErrorDetail =
    typeof detail === 'string'
      ? { message: detail, reason: null, nextAction: null, details: null }
      : detail;

  const technical = [d.message, d.reason, d.details].filter(Boolean).join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(technical);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="banner banner-error error-panel" role="alert">
      <span aria-hidden>✕</span>
      <div className="error-body">
        <div className="banner-title">{title}</div>
        <div className="muted">{d.message}</div>
        {d.reason && <div className="faint error-reason">Likely cause: {d.reason}</div>}
        {d.nextAction && <div className="error-next">→ {d.nextAction}</div>}
        <div className="error-actions">
          <button className="btn error-copy" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy details'}
          </button>
          {onDismiss && (
            <button className="btn" onClick={onDismiss}>
              Dismiss
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
