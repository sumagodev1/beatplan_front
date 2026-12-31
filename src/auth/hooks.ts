import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { onSaveEvent } from '@/api/saveEvents';

/** Seconds remaining until a deadline set with `start(seconds)`; ticks every second. */
export function useCountdown(initialSeconds = 0) {
  const [deadline, setDeadline] = useState(() => (initialSeconds > 0 ? Date.now() + initialSeconds * 1000 : 0));
  const [remaining, setRemaining] = useState(initialSeconds > 0 ? initialSeconds : 0);
  useEffect(() => {
    if (!deadline) return;
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) setDeadline(0);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadline]);
  const start = useCallback((seconds: number) => {
    setRemaining(Math.max(0, Math.ceil(seconds)));
    setDeadline(seconds > 0 ? Date.now() + seconds * 1000 : 0);
  }, []);
  return { remaining, start, active: remaining > 0 };
}

export interface AsyncState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

/** Minimal data loader: runs `fn` when `deps` change (and on `reload`); ignores stale responses. */
export function useAsync<T>(fn: (() => Promise<T>) | null, deps: unknown[]): AsyncState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(Boolean(fn));
  const [nonce, setNonce] = useState(0);
  const seq = useRef(0);
  const fnRef = useRef(fn);
  useLayoutEffect(() => {
    fnRef.current = fn;
  });
  useEffect(() => {
    const run = fnRef.current;
    if (!run) {
      // Nothing to ask for this choice: neither an error of before nor an answer still on its way belongs to it.
      seq.current++;
      setError(null);
      setLoading(false);
      return;
    }
    const id = ++seq.current;
    setLoading(true);
    setError(null);
    run().then(
      (d) => {
        if (id !== seq.current) return;
        setData(d);
        setLoading(false);
      },
      (e) => {
        if (id !== seq.current) return;
        setError(e);
        setLoading(false);
      },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce, Boolean(fn)]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  // An earlier attempt of a write turned out saved (409 ALREADY_SAVED), or the person asked to check after an unknown
  // result: every loaded list and record on the page loads again.
  useEffect(() => onSaveEvent((e) => (e.kind === 'ALREADY_SAVED' || e.kind === 'RELOAD' ? reload() : undefined)), [reload]);
  return { data, error, loading, reload };
}

/**
 * `useAsync` for an answer that a button acts on: it counts only for the question it was asked with (`ask`: the chosen
 * week, person, organization …). `useAsync` keeps the answer of before while the next one loads and when it fails; next
 * to a new choice that would close, publish or save something else than what is chosen. Here `data` is then undefined:
 * the screen shows its loading or error state and no button.
 */
export function useAsyncFor<T>(ask: string, fn: (() => Promise<T>) | null, deps: unknown[] = [ask]): AsyncState<T> {
  const res = useAsync(fn ? () => fn().then((data) => ({ ask, data })) : null, deps);
  return { ...res, data: res.data?.ask === ask ? res.data.data : undefined };
}

/**
 * After a failed client-side validation, move focus to the first invalid field of the page's form so keyboard and
 * screen-reader users land on the problem (its error is announced through aria-describedby).
 */
export function useFocusFirstInvalid(errors: Record<string, unknown>) {
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    document.querySelector<HTMLElement>('main form [aria-invalid="true"]')?.focus();
  }, [errors]);
}
