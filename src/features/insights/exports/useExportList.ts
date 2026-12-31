/**
 * Phase 11 §13.B7b 5 (W4, review P1/P2/P6/P7/P8): my export jobs, asked again while the page is open — as
 * useImportJob does for an import:
 * - the next ask is planned after every answer: every 3 s while a job waits or runs, else every 30 s;
 * - after an error that may pass (network, 429, 5xx) the wait grows (6 s, 12 s … at most a minute); any other error
 *   stops asking until Retry (`refresh`);
 * - nothing is asked while the tab is hidden; it asks at once when the tab is shown again or the window gets focus;
 * - only the newest answer counts (an older one that arrives later is dropped), and none after leaving the page.
 * `onAnswer` gets each counted list with the states of the one before (empty for the first), to say what changed.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isApiError } from '@/features/platform/errors';
import { exportsApi } from './api';
import { POLL_ACTIVE_MS, pollDelay } from './model';
import type { ExportJob } from './schemas';

export const POLL_MAX_MS = 60_000;
const mayPass = (e: unknown) => !isApiError(e) || e.retryable || e.status === 0 || e.status === 429 || e.status >= 500;
/** Wait after the n-th error in a row (n ≥ 1). */
export const retryDelay = (n: number) => Math.min(POLL_MAX_MS, POLL_ACTIVE_MS * 2 ** n);

export function useExportList(onAnswer: (list: ExportJob[], before: ReadonlyMap<string, ExportJob['status']>) => void) {
  const [jobs, setJobs] = useState<ExportJob[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  // The time of the last counted answer: a ready file past its end shows as expired until the next answer says so.
  const [now, setNow] = useState(() => Date.now());
  const said = useRef(onAnswer);
  useLayoutEffect(() => {
    said.current = onAnswer;
  });
  const ask = useRef<() => void>(() => undefined);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let seq = 0;
    let counted = 0;
    let failures = 0;
    let before: ReadonlyMap<string, ExportJob['status']> = new Map();
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
    };
    const plan = (ms: number) => {
      clear();
      if (stop || document.hidden) return;
      timer = setTimeout(() => void run(), ms);
    };
    const run = async () => {
      clear();
      const mine = ++seq;
      try {
        const list = await exportsApi.list();
        if (stop || mine <= counted) return;
        counted = mine;
        failures = 0;
        said.current(list, before);
        before = new Map(list.map((j) => [j.id, j.status]));
        setJobs(list);
        setNow(Date.now());
        setError(null);
        plan(pollDelay(list));
      } catch (e) {
        if (stop || mine <= counted) return;
        counted = mine;
        setError(e);
        if (mayPass(e)) plan(retryDelay(++failures));
      }
    };
    const onVisibility = () => {
      if (stop) return;
      if (document.hidden) clear();
      else void run();
    };
    const onFocus = () => {
      if (!stop && !document.hidden) void run();
    };
    ask.current = () => {
      if (!stop) void run();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    void run();
    return () => {
      stop = true;
      clear();
      ask.current = () => undefined;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  return { jobs, error, now, refresh: () => ask.current() };
}
