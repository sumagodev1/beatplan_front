/**
 * Phase 11 W7: the word for a state on the calendar and the map. The server's `stateLabel` first (states are data);
 * without one, the web's existing texts for the built-in states of plans, visits and attendance; a code without a text
 * (e.g. a customer status `ACTIVE`) is not shown at all: a raw code is not a word for the person.
 */
import { t, type MessageKey } from '@/i18n';

const KNOWN: Record<string, MessageKey> = {
  PLANNED: 'p8.itemState.PLANNED',
  PENDING: 'p8.itemState.PENDING',
  MISSED: 'p8.itemState.MISSED',
  EXECUTED: 'p8.itemState.EXECUTED',
  CARRIED_FORWARD: 'p8.itemState.CARRIED_FORWARD',
  REASSIGNED: 'p8.itemState.REASSIGNED',
  RESCHEDULED: 'p8.itemState.RESCHEDULED',
  CANCELLED: 'p8.itemState.CANCELLED',
  IN_PROGRESS: 'p8.status.IN_PROGRESS',
  COMPLETED: 'p8.status.COMPLETED',
  APPROVED: 'p8.status.APPROVED',
  SUBMITTED: 'p8.status.SUBMITTED',
  REJECTED: 'p8.status.REJECTED',
  NOT_CHECKED_IN: 'p9.attState.NOT_CHECKED_IN',
  CHECKED_IN: 'p9.attState.CHECKED_IN',
  ON_BREAK: 'p9.attState.ON_BREAK',
  CHECKED_OUT: 'p9.attState.CHECKED_OUT',
};

export function stateText(state: string | undefined, label?: string): string | null {
  if (label) return label;
  if (!state) return null;
  const key = KNOWN[state];
  return key ? t(key) : null;
}
