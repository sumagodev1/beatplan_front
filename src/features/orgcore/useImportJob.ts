/**
 * Polls an import job while the server works on it (code review M6): exponential backoff from 0.5 s up to 10 s, no
 * polling while the tab is hidden (it resumes, from the shortest delay, when the tab is shown again), and transient
 * errors (network, 5xx, 429) are retried a few times before the error is shown.
 */
import { useEffect, useState } from 'react';
import { isApiError } from '@/features/platform/errors';
import { importsApi } from './api';
import type { ImportJob, ImportStatus } from './schemas';

export const IMPORT_BUSY: readonly ImportStatus[] = ['QUEUED', 'VALIDATING', 'IMPORTING'];
export const POLL_MIN_MS = 500;
export const POLL_MAX_MS = 10_000;
export const POLL_RETRIES = 3;
/** Delay before poll number `n` (0-based): 0.5 s, 1 s, 2 s, 4 s, 8 s, then 10 s. */
export const pollDelay = (n: number) => Math.min(POLL_MAX_MS, POLL_MIN_MS * 2 ** Math.max(0, n));
const transient = (e: unknown) => !isApiError(e) || e.retryable || e.status === 0 || e.status === 429 || e.status >= 500;

export function useImportJob(id: string | null) {
  const [job, setJob] = useState<ImportJob | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!id) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let parked = false;
    let attempt = 0;
    let failures = 0;
    const schedule = () => {
      if (stop) return;
      if (typeof document !== 'undefined' && document.hidden) {
        parked = true;
        return;
      }
      timer = setTimeout(run, pollDelay(attempt++));
    };
    const run = async () => {
      timer = undefined;
      try {
        const j = await importsApi.get(id);
        if (stop) return;
        failures = 0;
        setJob(j);
        setError(null);
        if (IMPORT_BUSY.includes(j.status)) schedule();
      } catch (e) {
        if (stop) return;
        if (transient(e) && ++failures <= POLL_RETRIES) schedule();
        else setError(e);
      }
    };
    const onVisible = () => {
      if (stop || document.hidden || !parked) return;
      parked = false;
      attempt = 0;
      void run();
    };
    document.addEventListener('visibilitychange', onVisible);
    void run();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [id, tick]);
  return { job: id ? job : null, error, reload: () => setTick((x) => x + 1), set: setJob };
}
