/**
 * Phase 11 §13.B0: the field messages of a form's last save (VALIDATION_FAILED `details: [{ path, message }]`, already
 * in words) shown AT their fields. A `Field` with a `path` reads its message from here and claims the path, so the
 * form's error callout lists only what no field shows. What the person typed stays in the field: nothing here touches
 * the form's values.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ServerFieldErrorsContext, type ServerFieldErrorsValue } from './serverFieldErrorsContext';

export function ServerFieldErrors({ messages, children }: { messages: Readonly<Record<string, string>> | undefined; children: ReactNode }) {
  const [claims, setClaims] = useState<Readonly<Record<string, number>>>({});
  const claim = useCallback((path: string) => {
    setClaims((c) => ({ ...c, [path]: (c[path] ?? 0) + 1 }));
    return () =>
      setClaims((c) => {
        const n = (c[path] ?? 1) - 1;
        const next = { ...c };
        if (n > 0) next[path] = n;
        else delete next[path];
        return next;
      });
  }, []);
  const value = useMemo<ServerFieldErrorsValue>(() => ({ messages: messages ?? {}, claimed: new Set(Object.keys(claims)), claim }), [messages, claims, claim]);
  return <ServerFieldErrorsContext.Provider value={value}>{children}</ServerFieldErrorsContext.Provider>;
}
