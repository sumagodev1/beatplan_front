/**
 * Sentences for the approval engine's codes (§11.6): why a person is an approver (`ApproverReason`), the rule
 * tester's candidate reasons, request / step / approver statuses and history actions. Clients render the sentence
 * from the code + params; unknown codes fall back to the code itself (a newer server never breaks the screen).
 */
import { hasMessage, t, type MessageKey } from '@/i18n';
import type { ApproverReason } from '@/features/studio/schemas';
import type { Tone } from '@/types';

const msg = (key: string, params: Record<string, string | number> = {}, fallback = '') => (hasMessage(key) ? t(key as MessageKey, params) : fallback);
const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** "2 levels up — Pune Area (nearest level with an approver)" … */
export function reasonText(r: ApproverReason, nameOf: (id: string) => string = (id) => id): string {
  const p = r.params ?? {};
  switch (r.code) {
    case 'LEVELS_UP':
      return t('ap.why.LEVELS_UP', { levels: s(p.levels), depth: s(p.depth), node: s(p.nodeName) });
    case 'ROLE_AT_ANCESTOR':
      return t('ap.why.ROLE_AT_ANCESTOR', { role: s(p.roleKey), node: s(p.nodeName) });
    case 'DELEGATED':
      return t('ap.why.DELEGATED', { name: p.fromUserId ? nameOf(s(p.fromUserId)) : '—' });
    case 'ESCALATED':
      // §11.8.4: escalation to the organization's fallback approver roles is `to: FALLBACK` (was ORG_ADMIN).
      return p.to === 'FALLBACK' || p.to === 'ORG_ADMIN' ? t('ap.why.ESCALATED_ORG_ADMIN') : t('ap.why.ESCALATED', { node: s(p.nodeName) || '—' });
    case 'REROUTED':
      return t('ap.why.REROUTED', { cause: msg(`ap.cause.${s(p.cause)}`, {}, s(p.cause)) });
    default:
      return msg(`ap.why.${r.code}`, {}, r.code);
  }
}

export const candidateText = (code: string) => msg(`ap.cand.${code}`, {}, code);
export const statusText = (code: string) => msg(`ap.status.${code}`, {}, code);
export const historyText = (code: string) => msg(`ap.hist.${code}`, {}, code);
export const viaText = (code: string) => msg(`ap.via.${code}`, {}, code);
export const STATUS_TONE: Record<string, Tone> = {
  PENDING: 'amber',
  WAITING: 'neutral',
  APPROVED: 'green',
  REJECTED: 'red',
  RETURNED: 'blue',
  CANCELLED: 'neutral',
  REMOVED: 'neutral',
  SKIPPED: 'neutral',
};
