import { useCallback, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { ErrorPanel } from '../../components/ErrorPanel';
import { ProcessingView } from '../jobs/ProcessingView';
import type { ApiErrorDetail, Health, Project, SeparationMode } from '../../types';
import { ImportView } from './ImportView';

type Flow = { step: 'import' } | { step: 'processing'; project: Project; jobId: string };

interface Props {
  health: Health | null;
  defaultMode?: SeparationMode;
  onOpenProject: (projectId: string) => void;
}

/**
 * Orchestrates the New Split flow: import a file, kick off separation, then hand
 * over to the Processing screen. Completion routes on to the mixer.
 */
export function NewSplit({ health, defaultMode, onOpenProject }: Props) {
  const [flow, setFlow] = useState<Flow>({ step: 'import' });
  const [startError, setStartError] = useState<ApiErrorDetail | string | null>(null);

  const start = useCallback(async (project: Project, mode: SeparationMode) => {
    setStartError(null);
    try {
      const job = await api.startSeparation(project.id, mode);
      setFlow({ step: 'processing', project, jobId: job.id });
    } catch (e) {
      setStartError(
        e instanceof ApiError ? e.detail : e instanceof Error ? e.message : 'Could not start',
      );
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
        <ErrorPanel
          title="Could not start separation"
          detail={startError}
          onDismiss={() => setStartError(null)}
        />
      )}
      <ImportView health={health} defaultMode={defaultMode} onStart={start} />
    </div>
  );
}
