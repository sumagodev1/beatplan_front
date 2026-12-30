/**
 * Phase 11 W1: the states of one insights answer (a card, a report run, a breakdown), the same on every screen (§9):
 * loading (the caller's skeleton of the layout), empty (reason + next step), error by code with Retry, no permission,
 * module off, too slow (REPORT_TIMEOUT: narrow the filter or export), and a filter choice this card has no figures for
 * (404 on a card, §3.3). Notes said once per answer: "Figures as of …" (only when asOf ≠ generatedAt), "Older figures
 * are still being prepared" (building), "Calculated again with the new rules on …" (restated); (v2.3, §2.7) a closed
 * week shows the values of its closure, and a closed month says it can differ from the sum of its closed weeks.
 */
import type { ReactNode } from 'react';
import { CalendarClock, Hourglass, Lock, RefreshCcw, SearchX, Timer } from 'lucide-react';
import { t } from '@/i18n';
import { Button, Callout, EmptyState } from '@/components/ui';
import { ErrorState, ForbiddenState } from '@/features/platform/ui';
import { answerKind } from './states';
import type { KpiAnswerHead } from './types';
import { useInsightFormat } from './useInsightFormat';

export interface InsightAnswerProps {
  loading?: boolean;
  error?: unknown;
  /** The answer has nothing to show (no rows, no items). */
  empty?: boolean;
  onRetry?: () => void;
  /** Skeleton of the layout while loading. */
  skeleton: ReactNode;
  /** Words for an empty answer: why, and what to do next. */
  emptyTitle?: string;
  emptyHint?: ReactNode;
  /** A dashboard card: a 404 means "no figures for this choice", and states are compact. */
  card?: boolean;
  /** REPORT_TIMEOUT: the export to offer instead of the screen query. */
  exportAction?: ReactNode;
  children?: ReactNode;
}

export function InsightAnswer({ loading, error, empty, onRetry, skeleton, emptyTitle, emptyHint, card, exportAction, children }: InsightAnswerProps) {
  const kind = answerKind({ loading, error, empty }, { card });
  const compact = Boolean(card);
  switch (kind) {
    case 'loading':
      return (
        <div aria-busy="true" data-testid="insight-loading">
          <span className="sr-only" role="status">
            {t('insights.calculating')}
          </span>
          {skeleton}
        </div>
      );
    case 'denied':
      return (
        <div data-testid="insight-denied">
          <ForbiddenState compact={compact} error={error} />
        </div>
      );
    case 'moduleOff':
      return (
        <div data-testid="insight-module-off">
          <EmptyState compact={compact} icon={Lock} title={t('shell.noModule.title')} description={t('insights.moduleOff')} />
        </div>
      );
    case 'timeout':
      return (
        <div data-testid="insight-timeout">
          <EmptyState
            compact={compact}
            icon={Timer}
            title={t('insights.timeout.title')}
            description={t(exportAction ? 'insights.timeout.body' : 'insights.timeout.bodyNoExport')}
            action={
              exportAction ??
              (onRetry && (
                <Button size="sm" icon={RefreshCcw} onClick={onRetry} data-testid="insight-timeout-retry">
                  {t('common.retry')}
                </Button>
              ))
            }
          />
        </div>
      );
    case 'notForChoice':
      return (
        <div data-testid="insight-not-for-choice">
          <EmptyState compact icon={SearchX} title={t('insights.notForChoice')} />
        </div>
      );
    case 'error':
      return (
        <div data-testid="insight-error">
          <ErrorState error={error} onRetry={onRetry} compact={compact} />
        </div>
      );
    case 'empty':
      return (
        <div data-testid="insight-empty">
          <EmptyState
            compact={compact}
            icon={Hourglass}
            title={emptyTitle ?? t('insights.emptyPeriod')}
            description={emptyHint}
            action={
              onRetry ? (
                <Button size="sm" variant="ghost" icon={RefreshCcw} onClick={onRetry}>
                  {t('common.retry')}
                </Button>
              ) : undefined
            }
          />
        </div>
      );
    case 'ready':
      return <>{children}</>;
  }
}

/** The notes of one answer, said once above its figures (never on every tile). */
export function InsightNotes({ answer, className }: { answer: Pick<KpiAnswerHead, 'asOf' | 'generatedAt' | 'building' | 'restated'> & { period?: KpiAnswerHead['period'] }; className?: string }) {
  const fmt = useInsightFormat();
  const notes: { key: string; node: ReactNode }[] = [];
  // asOf older than generatedAt: open marks are waiting, so these figures can still change (e.g. an organization that
  // just started, whose facts are not built yet — its zeros are not final)
  if (answer.asOf !== answer.generatedAt) {
    notes.push({ key: 'asOf', node: t('insights.asOf', { time: fmt.dateTime(answer.asOf) }) });
    notes.push({ key: 'calculating', node: t('insights.stillCalculating') });
  }
  if (answer.building) notes.push({ key: 'building', node: t('insights.building') });
  if (answer.restated) notes.push({ key: 'restated', node: t('insights.restated', { date: fmt.date(answer.restated.on) }) });
  if (answer.period?.closed && answer.period.kind === 'WEEK') notes.push({ key: 'closedWeek', node: t('insights.closedWeek') });
  if (answer.period?.closed && answer.period.kind === 'MONTH') notes.push({ key: 'monthLive', node: t('insights.monthLive') });
  if (!notes.length) return null;
  return (
    <Callout tone="info" icon={CalendarClock} className={className}>
      <ul data-testid="insight-notes" className="space-y-0.5">
        {notes.map((n) => (
          <li key={n.key} data-note={n.key}>
            {n.node}
          </li>
        ))}
      </ul>
    </Callout>
  );
}
