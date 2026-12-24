/**
 * One operation id per thing the person sends (form submission, approval decision, record transition): the server
 * answers a second delivery of the same id with the first result (§11.4 / §11.5). Review of 9e7203e: when the answer
 * to a send was lost and the person then changed what they send, the same id would be answered with the FIRST
 * version ("Form submitted", but the server keeps 10, not 100). So:
 *
 * - unchanged after an unclear answer → the same id (a replay, never saved twice);
 * - changed after an unclear answer → a new id, and the person is told that the first version may be saved too and
 *   to check the list;
 * - a success answered from the first attempt (`replayed: true`) says "This was already saved" instead of the
 *   screen's own success text.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { isAlreadySaved, isOperationIdReused, mayHaveBeenSaved } from '@/api/errors';
import { Callout } from '@/components/ui';
import { t } from '@/i18n';
import { uuid } from '@/lib/utils';
import { toast } from '@/store/toast';

const sigOf = (payload: unknown) => JSON.stringify(payload ?? null);

export interface Operation {
  /** The id to send with this payload. */
  idFor(payload: unknown): string;
  /** The send failed: an unclear answer remembers what was sent with which id. */
  failed(error: unknown, payload: unknown): void;
  /** The send succeeded: the success text, or "already saved" when the server replayed; the next send is new. */
  succeeded(successTitle: string, opts?: { replayed?: boolean; description?: string }): void;
  /** Another version may be saved too (a changed one sent after an unclear answer, or refused as other content). */
  overlap: boolean;
}

export function useOperationId(): Operation {
  // The id of the send being prepared (null: the next send gets a new one).
  const id = useRef<string | null>(null);
  // Each content sent with an unclear answer, with its id: the same content comes back → the same id (A, B, A saves
  // A once — review of 2e8a431).
  const unclear = useRef(new Map<string, string>());
  // Read inside the same send (state would still hold the value of the render that started it).
  const overlapRef = useRef(false);
  const [overlap, setOverlapState] = useState(false);
  const setOverlap = useCallback((v: boolean) => {
    overlapRef.current = v;
    setOverlapState(v);
  }, []);
  const idFor = useCallback(
    (payload: unknown) => {
      const sig = sigOf(payload);
      const known = unclear.current.get(sig);
      if (known) {
        id.current = known;
        return known;
      }
      // The current id went out with other content whose outcome is not known: a new send.
      if (id.current && [...unclear.current.values()].includes(id.current)) id.current = null;
      if (unclear.current.size > 0) setOverlap(true);
      id.current ??= uuid();
      return id.current;
    },
    [setOverlap],
  );
  const failed = useCallback(
    (error: unknown, payload: unknown) => {
      const sig = sigOf(payload);
      if (isAlreadySaved(error)) {
        // Saved by an earlier attempt: this content is done, the next send is new.
        unclear.current.delete(sig);
        id.current = null;
        return;
      }
      if (isOperationIdReused(error)) {
        // The id went out with other content first (that may be saved); this content is not: the next press is a new
        // send, with the warning.
        for (const [k, v] of unclear.current) if (v === id.current) unclear.current.delete(k);
        id.current = null;
        setOverlap(true);
        return;
      }
      if (mayHaveBeenSaved(error) && id.current) unclear.current.set(sig, id.current);
    },
    [setOverlap],
  );
  const succeeded = useCallback(
    (successTitle: string, opts: { replayed?: boolean; description?: string } = {}) => {
      if (opts.replayed) toast.info(t('save.replayed.title'), t('save.replayed'));
      else toast.success(successTitle, opts.description);
      if (overlapRef.current) toast.warning(t('op.overlap.title'), t('op.overlap.body'));
      id.current = null;
      unclear.current.clear();
      setOverlap(false);
    },
    [setOverlap],
  );
  return useMemo(() => ({ idFor, failed, succeeded, overlap }), [idFor, failed, succeeded, overlap]);
}

/** Shown while a changed version was sent after an unclear answer and no success came back yet. */
export function OverlapNote({ op }: { op: Pick<Operation, 'overlap'> }) {
  if (!op.overlap) return null;
  return (
    <Callout tone="warning" title={t('op.overlap.title')} className="mt-3">
      <span data-testid="op-overlap">{t('op.overlap.body')}</span>
    </Callout>
  );
}
