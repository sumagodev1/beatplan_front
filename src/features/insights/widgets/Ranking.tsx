/**
 * Phase 11 W2 (§3.3 `ranking`): the people in scope by one KPI, best first, from `POST /kpis/breakdown` by PEOPLE sorted
 * by the KPI's value on the server — the order, the value and its base ("12 of 19") are the server's. People without a
 * value come last with "—" and the reason, never 0 (on a narrow screen the reason takes its own line). Seeded with
 * `visit_adherence_pct` for every role (§3.2). People the list leaves out (`hiddenPeople`, §8.2a) are said below it; a
 * GPS value that leaves people out says so beside the value.
 */
import { Outdated, useAnswer } from '../useAnswer';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Callout, Panel } from '@/components/ui';
import { insightsApi } from '../api';
import { InsightAnswer, InsightNotes } from '../InsightAnswer';
import { formatBase, formatTile, reasonText } from '../kpiFormat';
import { isByRefused } from './PeopleBreakdown';
import type { KpiBreakdown, KpiBreakdownRequest, KpiFilters, KpiSubject, Period } from '../types';

export interface RankingProps {
  code: string;
  /** Left out: the server chooses it from the scope (P11-C40). */
  subject?: KpiSubject;
  period: Period;
  /** Dashboard filters (AND, §3.3); never with a person as subject. */
  filters?: KpiFilters;
  /** How many people (5–20, §3.3). */
  length: number;
  title: string;
  /** A line below the list, from the answer (people left out because their base is too small). */
  note?: (a: KpiBreakdown) => string | null;
  fetchBreakdown?: (req: KpiBreakdownRequest) => Promise<KpiBreakdown>;
  testId: string;
}

export function Ranking({ code, subject, period, filters, length, title, note, fetchBreakdown = insightsApi.breakdown, testId }: RankingProps) {
  const key = JSON.stringify([code, subject, period, filters ?? null, length]);
  // another question: the old ranking is dimmed and inert at once (useAnswer, Outdated)
  const res = useAnswer(
    () =>
      fetchBreakdown({
        codes: [code],
        ...(subject ? { subject } : {}),
        ...(filters && Object.keys(filters).length ? { filters } : {}),
        period,
        by: 'PEOPLE',
        sort: { by: 'VALUE', code, dir: 'DESC' },
        pageSize: length,
      }),
    key,
  );
  const a = res.data;
  const kpi = a?.columns[0]?.label;
  // the server chose the caller (not placed in a team): a person has no ranking, so say there is no team
  const noTeam = !subject && isByRefused(res.error);
  // as in PeopleBreakdown: the answer leaves people out of the list, not only out of GPS values (those say so per value)
  const listSentence = !!a?.hiddenPeople && a.totals.some((v) => !v.hiddenPeople);
  return (
    <section data-testid={testId}>
      <Panel title={title} description={kpi ? t('insights.ranking.by', { kpi }) : undefined} bodyClassName="p-3">
        <InsightAnswer
          card
          loading={res.loading && !a}
          error={noTeam ? null : res.error}
          empty={noTeam || (!res.stale && !!a && a.rows.length === 0)}
          onRetry={res.reload}
          emptyTitle={t(noTeam ? 'insights.breakdown.noTeam' : 'insights.emptyPeriod')}
          skeleton={<div className="h-40 animate-pulse rounded-lg bg-surface-2" />}
        >
          {a && (
            <Outdated stale={res.stale}>
              <InsightNotes answer={a} className="mb-2" />
              <ol className="divide-y divide-line">
                {a.rows.map((r, i) => {
                  const v = r.values[0];
                  const base = v && v.value !== null ? formatBase(v.numerator, v.denominator) : null;
                  return (
                    <li key={r.key.kind === 'DAY' ? r.key.date : r.key.id} className="flex flex-wrap items-baseline gap-x-3 py-2 text-sm" data-testid={`${testId}-row`}>
                      <span className="w-5 shrink-0 text-right text-xs text-ink-3 tabular-nums">{i + 1}</span>
                      <span className={cn('min-w-0 flex-1 truncate', r.key.kind !== 'DAY' && r.key.inactive && 'text-ink-2')}>{r.key.kind === 'DAY' ? r.key.date : r.key.name}</span>
                      {v && (
                        <span className="shrink-0 text-right tabular-nums" data-testid={`${testId}-value-${i}`} data-state={v.value === null ? (v.reason ?? 'NO_BASE') : 'VALUE'}>
                          <span className="font-medium text-ink">{formatTile(v.value, v.unit, a.currency)}</span>
                          {base && <span className="ml-2 text-xs text-ink-3">{base}</span>}
                        </span>
                      )}
                      {v && v.value === null && <span className="basis-full pl-8 text-xs text-ink-3 sm:basis-auto sm:pl-0">{reasonText(v)}</span>}
                      {v?.hiddenPeople && v.reason !== 'SCOPE' && (
                        <span className="basis-full pl-8 text-[11px] text-ink-3" data-testid={`${testId}-gps-${i}`}>
                          {t('insights.hiddenPeopleGps')}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
              {note?.(a) && <p className="mt-2 text-xs text-ink-2">{note(a)}</p>}
              {listSentence && (
                <div className="mt-2" data-testid={`${testId}-hidden`}>
                  <Callout tone="info">{t('insights.hiddenPeople')}</Callout>
                </div>
              )}
            </Outdated>
          )}
        </InsightAnswer>
      </Panel>
    </section>
  );
}
