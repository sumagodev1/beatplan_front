/**
 * Phase 11 §13.B0: the field messages of a form's last save (VALIDATION_FAILED `details: [{ path, message }]`, already
 * in words) shown AT their fields. A `Field` with a `path` reads its message from here and claims the path, so the
 * form's error callout lists only what no field shows. What the person typed stays in the field: nothing here touches
 * the form's values.
 */
import { createContext, useContext, useEffect } from 'react';

export interface ServerFieldErrorsValue {
  messages: Readonly<Record<string, string>>;
  claimed: ReadonlySet<string>;
  claim: (path: string) => () => void;
}

const NONE: ServerFieldErrorsValue = { messages: {}, claimed: new Set(), claim: () => () => undefined };
export const ServerFieldErrorsContext = createContext<ServerFieldErrorsValue>(NONE);

/**
 * The server's message for this field (null without one); its paths are claimed while the field is shown. Several
 * paths when one field feeds more than one request value (a dialog's date that a preview also sends as query `from` /
 * `to`).
 */
export function useServerFieldError(path: string | readonly string[] | undefined): string | null {
  const { messages, claim } = useContext(ServerFieldErrorsContext);
  const key = path === undefined ? '' : typeof path === 'string' ? path : path.join('\n');
  useEffect(() => {
    if (!key) return undefined;
    const releases = key.split('\n').map((p) => claim(p));
    return () => releases.forEach((r) => r());
  }, [key, claim]);
  if (!key) return null;
  for (const p of key.split('\n')) if (messages[p]) return messages[p];
  return null;
}

/** The paths that a field of the current form shows itself. */
export function useClaimedFieldPaths(): ReadonlySet<string> {
  return useContext(ServerFieldErrorsContext).claimed;
}
