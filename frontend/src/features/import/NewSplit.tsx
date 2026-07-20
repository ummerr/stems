import { useCallback, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { ProcessingView } from '../jobs/ProcessingView';
import type { Health, Project, SeparationMode } from '../../types';
import { ImportView } from './ImportView';

type Flow =
  | { step: 'import' }
  | { step: 'processing'; project: Project; jobId: string };

interface Props {
  health: Health | null;
  onOpenProject: (projectId: string) => void;
}

/**
 * Orchestrates the New Split flow: import a file, kick off separation, then hand
 * over to the Processing screen. Completion routes on to the mixer (Phase 3).
 */
export function NewSplit({ health, onOpenProject }: Props) {
  const [flow, setFlow] = useState<Flow>({ step: 'import' });
  const [startError, setStartError] = useState<string | null>(null);

  const start = useCallback(async (project: Project, mode: SeparationMode) => {
    setStartError(null);
    try {
      const job = await api.startSeparation(project.id, mode);
      setFlow({ step: 'processing', project, jobId: job.id });
    } catch (e) {
      const msg =
        e instanceof ApiError
          ? [e.detail.message, e.detail.nextAction].filter(Boolean).join(' ')
          : e instanceof Error
            ? e.message
            : 'Could not start separation';
      setStartError(msg);
    }
  }, []);

  const reset = useCallback(() => {
    setFlow({ step: 'import' });
    setStartError(null);
  }, []);

  if (flow.step === 'processing') {
    return (
      <ProcessingView
        project={flow.project}
        jobId={flow.jobId}
        onDone={() => {}}
        onOpenMixer={() => onOpenProject(flow.project.id)}
        onNewSplit={reset}
      />
    );
  }

  return (
    <div>
      {startError && (
        <div className="banner banner-error" role="alert">
          <span aria-hidden>✕</span>
          <div>
            <div className="banner-title">Could not start separation</div>
            <div className="muted">{startError}</div>
          </div>
        </div>
      )}
      <ImportView health={health} onStart={start} />
    </div>
  );
}
