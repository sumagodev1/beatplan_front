/**
 * P11-C48 review 2 (beatplan_back 3032474): system reasons that close or move a piece of work — HANDED_OVER,
 * WORK_MOVED, WORK_CANCELLED, WORK_NOT_CURRENT and the visit outcomes — in words, with the new person, the day and a
 * link to the visit when the action carries them. An absence lists one such line per piece of work it moved. A code
 * without words (a master reason, a newer server) falls back to the caller's wording.
 */
import { Link } from 'react-router';
import { hasMessage, t, type MessageKey } from '@/i18n';
import { ApiError } from '@/api/errors';
import { detailReason } from '@/features/platform/errors';
import { useP9Paths } from '@/features/fieldwork/ui';

export const WORK_REASONS = ['HANDED_OVER', 'WORK_MOVED', 'WORK_CANCELLED', 'WORK_NOT_CURRENT', 'VISIT_COMPLETED', 'VISIT_CANCELLED', 'VISIT_MISSED'] as const;

/** The sentence for a system reason (null: not a system reason this web words). */
export function workReasonText(reason: string | null | undefined, to: { name?: string | null; date?: string | null }): string | null {
  if (!reason || !hasMessage(`p11.work.${reason}`)) return null;
  const suffix = to.name && to.date ? '.toOn' : to.name ? '.to' : to.date ? '.on' : '';
  const k = hasMessage(`p11.work.${reason}${suffix}`) ? `p11.work.${reason}${suffix}` : `p11.work.${reason}`;
  return t(k as MessageKey, { name: to.name ?? '', date: to.date ?? '' });
}

/** One history line: the sentence and, when the action names it, a link to the new visit. */
export function WorkReason({
  reason,
  name,
  date,
  visitId,
  fallback,
}: {
  reason: string | null | undefined;
  name?: string | null;
  date?: string | null;
  visitId?: string | null;
  fallback?: string | null;
}) {
  const paths = useP9Paths();
  const text = workReasonText(reason, { name, date });
  if (!text) return fallback ? <>{fallback}</> : null;
  return (
    <span data-testid="work-reason">
      {text}
      {visitId && (
        <>
          {' '}
          <Link to={paths.visit(visitId)} className="text-brand-700 underline" data-testid="work-reason-visit">
            {t('p11.work.openVisit')}
          </Link>
        </>
      )}
    </span>
  );
}

/** 409 WORK_NOT_CURRENT: the work moved on meanwhile — the screen reads its row again. */
export const isWorkNotCurrent = (e: unknown) => e instanceof ApiError && e.code === 'CONFLICT' && detailReason(e.details) === 'WORK_NOT_CURRENT';
