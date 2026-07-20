import { useEffect, useRef, useState } from 'react';
import type { JobStage } from '../../types';

export interface JobEvent {
  stage: JobStage;
  message: string;
  at?: string;
}

export interface JobStreamState {
  events: JobEvent[];
  stage: JobStage;
  message: string;
  status: 'connecting' | 'running' | 'complete' | 'failed' | 'cancelled';
  error: string | null;
}

/**
 * Subscribes to a job's SSE event stream and accumulates its progress log.
 * Falls back cleanly if EventSource is unavailable (e.g. in tests).
 */
export function useJobStream(jobId: string | null): JobStreamState {
  const [state, setState] = useState<JobStreamState>({
    events: [],
    stage: 'preparing',
    message: 'Starting…',
    status: 'connecting',
    error: null,
  });
  const esRef = useRef<EventSource | null>(null);

  useEffect(() => {
    if (!jobId || typeof EventSource === 'undefined') return;

    const es = new EventSource(`/api/jobs/${jobId}/events`);
    esRef.current = es;

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data) as JobEvent;
        setState((s) => ({
          ...s,
          status: 'running',
          stage: data.stage,
          message: data.message,
          events: [...s.events, data],
        }));
      } catch {
        // ignore malformed frame
      }
    };

    es.addEventListener('done', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as {
          status: 'complete' | 'failed' | 'cancelled';
          stage: JobStage;
          message: string;
          error: string | null;
        };
        setState((s) => ({
          ...s,
          status: data.status,
          stage: data.stage,
          message: data.message,
          error: data.error,
        }));
      } catch {
        // ignore
      }
      es.close();
    });

    es.onerror = () => {
      // The stream closes on terminal; only surface an error if we never finished.
      setState((s) =>
        s.status === 'running' || s.status === 'connecting'
          ? { ...s, error: s.error ?? 'Lost connection to the job stream.' }
          : s,
      );
    };

    return () => {
      es.close();
      esRef.current = null;
    };
  }, [jobId]);

  return state;
}
