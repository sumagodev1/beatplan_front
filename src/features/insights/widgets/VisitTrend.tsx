/**
 * Phase 11 W2 (§3.3 `visit_trend`): planned, completed and missed per day from `POST /kpis/values` with `bucket: DAY`.
 * Every point is the server's: a day without a value (not known yet, a day after today) is a gap in the line and "—"
 * with its reason in the table, never 0. A one-day period shows the last 7 days, and says so. Series colours follow
 * the KPI's place in the widget's list (fixed order), never its rank.
 */
import { useMemo } from 'react';
import { Outdated, useAnswer } from '../useAnswer';
import { t } from '@/i18n';
import { ChartCard, LineChartX, SERIES } from '@/components/charts';
import { insightsApi } from '../api';
import { InsightAnswer, InsightNotes } from '../InsightAnswer';
import { formatTile, reasonText } from '../kpiFormat';
import { daysBetween, orgDayOf } from '@/lib/time';
import { EmptyState } from '@/components/ui';
import { presetDays } from '../period';
import { allowedBuckets } from '../requestRules';
import type { KpiBucket, KpiFilters, KpiSubject, KpiValues, KpiValuesRequest, Period } from '../types';
import { useInsightFormat } from '../useInsightFormat';

export interface VisitTrendProps {
  codes: readonly string[];
  /** Left out: the server chooses it from the scope (P11-C40). */
  subject?: KpiSubject;
  period: Period;
  /** Dashboard filters (AND, §3.3); never with a person as subject. */
  filters?: KpiFilters;
  /** The dashboard's period covers one day: the trend shows the last 7 days instead. */
  oneDay: boolean;
  /** A dashboard card: the server chooses the step (day, week, month), so no length is too long to ask for. */
  serverChooses?: boolean;
  /** The card's title for the step the period allows (per day up to 92 days, else per week or month). */
  title: string | ((bucket: KpiBucket) => string);
  fetchValues?: (req: KpiValuesRequest) => Promise<KpiValues>;
  testId: string;
}

/** Past this many days a trend goes by month: a week per point would be too many points to read. */
const HALF_YEAR_DAYS = 183;

/** A whole count or a decimal string as a position on the chart's axis (the text always comes from the string). */
const plotted = (value: string | null) => (value === null ? null : +value);

export function VisitTrend({ codes, subject, period, filters, oneDay, serverChooses, title, fetchValues = insightsApi.values, testId }: VisitTrendProps) {
  const fmt = useInsightFormat();
  const asked: Period = oneDay ? { preset: 'LAST_7_DAYS' } : period;
  // §8.2a: by day up to 92 days, else by week up to half a year, else by month; never past 366 days. A target period
  // (periodId) is never longer than a year; its length is the server's, so it goes by week (a period of kind DAY is refused).
  const range = 'preset' in asked ? presetDays(asked.preset, orgDayOf(), fmt.weekStart) : 'from' in asked ? asked : null;
  const length = range ? daysBetween(range.from, range.to) + 1 : null;
  const allowed = length === null ? (['WEEK'] as KpiBucket[]) : allowedBuckets([], length);
  const bucket: KpiBucket | null = serverChooses ? 'DAY' : allowed.includes('DAY') ? 'DAY' : !allowed.length ? null : length !== null && length > HALF_YEAR_DAYS ? 'MONTH' : 'WEEK';
  const heading = typeof title === 'function' ? title(bucket ?? 'MONTH') : title;
  const key = JSON.stringify([codes, subject, asked, filters ?? null, bucket]);
  // another question: the old line is dimmed and inert at once (useAnswer, Outdated)
  const res = useAnswer(
    bucket ? () => fetchValues({ codes: [...codes], ...(subject ? { subject } : {}), ...(filters && Object.keys(filters).length ? { filters } : {}), period: asked, bucket }) : null,
    key,
  );
  const a = res.data;
  const shown = useMemo(() => (a ? a.items.filter((i) => !a.omitted.some((o) => o.code === i.code)) : []), [a]);
  const days = shown[0]?.trend ?? [];
  const data = days.map((d, i) => ({ date: fmt.date(d.from), ...Object.fromEntries(shown.map((k) => [k.code, plotted(k.trend?.[i]?.value ?? null)])) }));
  const series = shown.map((k) => ({ key: k.code, label: k.label, color: SERIES[codes.indexOf(k.code) % SERIES.length] }));
  const cell = (k: (typeof shown)[number], i: number) => {
    const p = k.trend?.[i];
    return p && p.value !== null ? formatTile(p.value, k.unit, a?.currency) : `— ${reasonText({ reason: p?.reason ?? 'NO_BASE' })}`;
  };
  const description = a ? (oneDay ? t('insights.trend.last7') : t('insights.period.range', { from: fmt.date(a.period.from), to: fmt.date(a.period.to) })) : undefined;
  if (!bucket)
    return (
      <section data-testid={testId}>
        <EmptyState compact title={heading} description={t('insights.trend.tooLong')} />
      </section>
    );
  return (
    <section data-testid={testId} aria-busy={res.loading}>
      <InsightAnswer
        card
        loading={res.loading && !a}
        error={res.error}
        empty={!res.stale && !!a && (shown.length === 0 || days.length === 0)}
        onRetry={res.reload}
        emptyTitle={t('insights.kpiRow.empty')}
        skeleton={<div className="h-64 animate-pulse rounded-xl bg-surface-2" />}
      >
        {a && (
          <Outdated stale={res.stale}>
            <ChartCard
              title={heading}
              description={description}
              table={{
                columns: [t((serverChooses ? days.every((d) => d.from === d.to) : bucket === 'DAY') ? 'insights.breakdown.day' : 'insights.trend.step'), ...shown.map((k) => k.label)],
                rows: days.map((d, i) => [d.from === d.to ? fmt.date(d.from) : t('insights.period.range', { from: fmt.date(d.from), to: fmt.date(d.to) }), ...shown.map((k) => cell(k, i))]),
              }}
            >
              <InsightNotes answer={a} className="mb-2" />
              <LineChartX data={data} xKey="date" series={series} />
            </ChartCard>
          </Outdated>
        )}
      </InsightAnswer>
    </section>
  );
}
