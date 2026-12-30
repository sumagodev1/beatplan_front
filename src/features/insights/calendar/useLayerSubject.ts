/**
 * Phase 11 W7: whose calendar or map — a reporting unit, a territory or a person, kept in the URL (`nodeId` /
 * `territoryNodeId` / `userId`, one at a time; B9 takes a node of either tree as `nodeId`, so `node` is what is sent). A
 * choice from the URL is checked by its picker before the screen asks (`ready`); a choice no longer offered leaves the
 * URL. Nothing chosen: the screen's default (a node the caller sees first, or the caller).
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import type { ChoiceCheck } from '../states';

export type SubjectParam = 'nodeId' | 'territoryNodeId' | 'userId';
const PARAMS: readonly SubjectParam[] = ['nodeId', 'territoryNodeId', 'userId'];

export function useLayerSubject() {
  const [search, setSearch] = useSearchParams();
  // the first one in the URL counts; a second is ignored (and cleared by the next choice)
  const first = PARAMS.find((p) => search.get(p));
  const at = (p: SubjectParam) => (first === p ? search.get(p) : null);
  const nodeId = at('nodeId');
  const territoryNodeId = at('territoryNodeId');
  const userId = at('userId');
  const chosen = useMemo(() => ({ nodeId, territoryNodeId, userId }), [nodeId, territoryNodeId, userId]);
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
          for (const p of PARAMS) next.delete(p);
          next.delete('day');
          for (const k of [...next.keys()]) if (k.startsWith('p_')) next.delete(k);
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
  const ready = PARAMS.every((p) => !chosen[p] || offered[p] === chosen[p]);
  return { ...chosen, node: nodeId ?? territoryNodeId, choose, onChecked, ready };
}
