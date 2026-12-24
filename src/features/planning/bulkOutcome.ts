/**
 * Bulk actions on exceptions (Exceptions selection, Replanning groups) and the idempotency answers (second review of
 * eeab479): 409 ALREADY_SAVED on a bulk call means the first attempt was processed — possibly only some of its lines —
 * so it is no failure and never offered again; "still being saved" and an unknown result wait, they are not failed lines.
 */
import { isAlreadySaved, isResultUnknown, isStillSaving } from '@/api/errors';
import { errorMessage } from '@/features/platform/errors';
import { t } from '@/i18n';

export type LineState = 'done' | 'failed' | 'waiting';
export type LineResult = { id: string; ok: boolean; state: LineState; message: string | null };

/** The lines of one bulk call that did not answer with its per-line results. */
export function linesOfFailedGroup(ids: readonly string[], err: unknown): LineResult[] {
  if (isAlreadySaved(err)) return ids.map((id) => ({ id, ok: true, state: 'done', message: null }));
  if (isStillSaving(err)) return ids.map((id) => ({ id, ok: false, state: 'waiting', message: t('err.CONFLICT.STILL_SAVING') }));
  if (isResultUnknown(err)) return ids.map((id) => ({ id, ok: false, state: 'waiting', message: t('err.RESULT_UNKNOWN') }));
  const message = errorMessage(err);
  return ids.map((id) => ({ id, ok: false, state: 'failed', message }));
}

/** The note of a bulk call answered ALREADY_SAVED, else null. */
export function bulkAlreadyProcessed(err: unknown): string | null {
  return isAlreadySaved(err) ? t('p8.exc.alreadyProcessed') : null;
}
