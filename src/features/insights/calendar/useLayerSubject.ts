/**
 * Phase 11 W7: whose calendar or map — a node or a person, kept in the URL (`nodeId` / `userId`, one at a time). A
 * choice from the URL is checked by its picker before the screen asks (`ready`); a choice no longer offered leaves the
 * URL. Nothing chosen: the screen's default (a node the caller sees first, or the caller).
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { ChoiceCheck } from '../states';

export type SubjectParam = 'nodeId' | 'userId';

export function useLayerSubject() {
  const [search, setSearch] = useSearchParams();
  const nodeId = search.get('nodeId');
  const userId = nodeId ? null : search.get('userId');
  const chosen = useMemo(() => ({ nodeId, userId }), [nodeId, userId]);
  const [offered, setOffered] = useState<Partial<Record<SubjectParam, string>>>({});
  const chosenRef = useRef(chosen);
  useLayoutEffect(() => {
    chosenRef.current = chosen;
  });
  /** Choose one; the other is cleared. */
  const choose = useCallback(
    (param: SubjectParam, id: string | null) => {
      if (id) setOffered((x) => ({ ...x, [param]: id }));
      setSearch(
        (s) => {
          const next = new URLSearchParams(s);
          next.delete('nodeId');
          next.delete('userId');
          next.delete('day');
          if (id) next.set(param, id);
          return next;
        },
        { replace: true },
      );
    },
    [setSearch],
  );
  const onChecked = useCallback((param: SubjectParam, c: ChoiceCheck) => {
    const value = chosenRef.current[param];
    if (c === 'kept' && value) setOffered((x) => (x[param] === value ? x : { ...x, [param]: value }));
  }, []);
  const ready = (!nodeId || offered.nodeId === nodeId) && (!userId || offered.userId === userId);
  return { ...chosen, choose, onChecked, ready };
}
