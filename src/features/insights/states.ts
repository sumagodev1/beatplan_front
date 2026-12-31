/** Phase 11 W1: the pure state rules of the insights building blocks (kept apart from the components). */
import { ApiError } from '@/api';
import type { FilterOptions } from './types';

export type AnswerKind = 'loading' | 'empty' | 'denied' | 'moduleOff' | 'timeout' | 'notForChoice' | 'error' | 'ready';

/** Which state an answer is in (exported for tests and for screens that lay states out themselves). */
export function answerKind(a: { loading?: boolean; error?: unknown; empty?: boolean }, opts: { card?: boolean } = {}): AnswerKind {
  const e = a.error;
  if (e instanceof ApiError) {
    if (e.code === 'MODULE_NOT_ENABLED') return 'moduleOff';
    if (e.code === 'FORBIDDEN' || e.code === 'CHANNEL_NOT_ALLOWED') return 'denied';
    if (e.code === 'REPORT_TIMEOUT' || e.code === 'TIMEOUT') return 'timeout';
    if (opts.card && e.code === 'NOT_FOUND') return 'notForChoice';
  }
  if (e) return 'error';
  if (a.loading) return 'loading';
  if (a.empty) return 'empty';
  return 'ready';
}

export type ChoiceCheck = 'none' | 'kept' | 'removed';

/** Whether a choice from the address is still offered: the `ids` answer names it, or it is gone. */
export function checkChoice(value: string | null, answer: FilterOptions | undefined): ChoiceCheck | null {
  if (!value) return 'none';
  if (!answer) return null;
  return answer.available && answer.items.some((o) => o.id === value) ? 'kept' : 'removed';
}

