/**
 * PHASE11 §2.4, P11-C65: the typed reason of an exit or transfer stays with the office. Wherever the work keeps a history
 * (plan item moves, carry-forward records, customer history and assignments, the 360 timeline, beat history and
 * assignees) the server sends an empty `reason` / `remark` and `systemReason: 'HANDED_OVER'` beside it; this web writes
 * its own words for the code. A code this web does not know shows no reason (as the contract asks of an older client).
 */
import { z } from 'zod';
import { hasMessage, t, type MessageKey } from '@/i18n';

export const HANDED_OVER = 'HANDED_OVER' as const;

/** A stored reason as the server sends it (the mocks use it): the code never as text, the typed text never with a code. */
export const reasonOf = (stored: string | null | undefined): { reason: string | null; systemReason?: string } =>
  stored === HANDED_OVER ? { reason: null, systemReason: HANDED_OVER } : { reason: stored ?? null };

/** The codes the server sends (contract enum); `systemReasonText` reads the words of each. */
export const SYSTEM_REASONS = [HANDED_OVER] as const;
/** Optional, and never a reason to refuse the answer: a code this web does not know (or a wrong value) is dropped. */
export const systemReasonSchema = z.enum(SYSTEM_REASONS).optional().catch(undefined);

/** The words for a system reason, or null when this web has none for it. */
export function systemReasonText(code: string | null | undefined): string | null {
  if (!code) return null;
  const key = `handover.systemReason.${code}`;
  return hasMessage(key) ? t(key as MessageKey) : null;
}

/** The reason as shown: the typed text when there is one, else the words for the system's code, else null. */
export function reasonText(reason: string | null | undefined, systemReason?: string | null): string | null {
  return reason || systemReasonText(systemReason);
}
