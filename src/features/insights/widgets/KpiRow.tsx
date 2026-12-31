/**
 * Phase 11 W2 (§3.3 `kpi_row`): a row of KPI tiles from one `POST /kpis/values`, so a slow or failed row never holds
 * the rest of the dashboard. Every state of §9: loading (tile skeletons), error by code with Retry, no permission,
 * module off, "no figures for this choice" (404 on a card), empty (every KPI omitted). The notes of the answer are said
 * once above the tiles; a KPI in `omitted` is left out; a figure without a value shows "—" and its reason (KpiTile).
 * The period printed is the answer's (`period.from` / `period.to`).
 */
import { useMemo } from 'react';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Outdated, useAnswer } from '../useAnswer';
import { insightsApi } from '../api';
import { InsightAnswer, InsightNotes } from '../InsightAnswer';
import { KpiTile } from '../KpiTile';
import type { KpiFilters, KpiSubject, KpiValues, Period } from '../types';
import { useInsightFormat } from '../useInsightFormat';

export interface KpiRowProps {
  /** The KPI codes of the widget's config, in order. */
  codes: readonly string[];
  /** Left out: the server chooses it from the scope (P11-C40) and the row names the node it chose. */
  subject?: KpiSubject;
  period: Period;
  filters?: KpiFilters;
  /** The widget's title (already in words). */
  title: string;
  /** Ask the figure before as well (`compare: PREVIOUS`). */
  compare?: boolean;
  /** Read the answer for screens that use it beyond the tiles (tests, other widgets). */
  fetchValues?: (req: Parameters<typeof insightsApi.values>[0]) => Promise<KpiValues>;
  /** Classes of the row of tiles; default: 2 / 3 / 6 beside each other by the width of the page. */
  tilesClass?: string;
  testId: string;
  className?: string;
}

export function KpiRow({ codes, subject, period, filters, title, compare = true, fetchValues = insightsApi.values, testId, className, tilesClass = 'grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6' }: KpiRowProps) {
  const fmt = useInsightFormat();
  const key = JSON.stringify([codes, subject, period, filters ?? null, compare]);
  // another question: the old tiles are dimmed and inert at once until the new ones come (useAnswer, Outdated)
  const res = useAnswer(
    () =>
      fetchValues({
        codes: [...codes],
        ...(subject ? { subject } : {}),
        period,
        ...(filters && Object.keys(filters).length ? { filters } : {}),
        ...(compare ? { compare: 'PREVIOUS' as const } : {}),
      }),
    key,
  );
  const a = res.data;
  const shown = useMemo(() => (a ? a.items.filter((i) => !a.omitted.some((o) => o.code === i.code)) : []), [a]);
  const days = a ? (a.period.from === a.period.to ? fmt.date(a.period.from) : t('insights.period.range', { from: fmt.date(a.period.from), to: fmt.date(a.period.to) })) : null;
  return (
    <section data-testid={testId} className={cn('mb-4', className)} aria-busy={res.loading}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {days && !res.stale && (
          <span className="flex flex-wrap gap-x-3 text-xs text-ink-3">
            {!subject && a?.subject.name && (
              <span className="font-medium text-ink-2" data-testid={`${testId}-subject`}>
                {a.subject.name}
              </span>
            )}
            <span data-testid={`${testId}-period`}>{days}</span>
          </span>
        )}
      </div>
      <InsightAnswer
        card
        loading={res.loading && !a}
        error={res.error}
        empty={!res.stale && !!a && shown.length === 0}
        onRetry={res.reload}
        emptyTitle={t('insights.kpiRow.empty')}
        emptyHint={t('insights.kpiRow.emptyHint')}
        skeleton={
          <div className={tilesClass}>
            {codes.map((c) => (
              <KpiTile key={c} loading />
            ))}
          </div>
        }
      >
        {a && (
          <Outdated stale={res.stale}>
            <InsightNotes answer={a} className="mb-2" />
            <div className={tilesClass}>
              {shown.map((v) => (
                <KpiTile key={v.code} value={v} currency={a.currency} />
              ))}
            </div>
          </Outdated>
        )}
      </InsightAnswer>
    </section>
  );
}
