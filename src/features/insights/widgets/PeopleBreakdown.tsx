/**
 * Phase 11 W2: the people of a node (or its child nodes, or its days) from `POST /kpis/breakdown`, with the total of
 * the rows (§2.8a). Every value is the server's: a cell without a value shows "—" and its reason, never 0; the total is
 * the server's total, never added here.
 * - `key.inactive`: an account that is no longer active, or a node that was removed, is marked and can't be opened.
 * - PARTIAL (P11-C55): actual and target are shown as sent, never a percentage made from them.
 * - The fixed sentence under a list of rows: work outside the rows is in the node's figure, not in this total.
 * - `hiddenPeople` (§2.8 / §2.8b, contract v2.5): the GPS values that leave people out say so beside the value; the
 *   sentence about people the caller can't see here (moved to another team) is said under the list only when the answer has the flag AND at least one
 *   total does not (its figure includes them, its list does not).
 * - Without a subject the server chooses it (P11-C40); when it chose the caller (a person not placed in a team) rows of
 *   people or nodes are refused (`by` NOT_ALLOWED) and the list says there is no team instead of an error.
 */
import { useEffect, useState } from 'react';
import { ApiError } from '@/api';
import { Outdated, useAnswer } from '../useAnswer';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';
import { Badge, Callout } from '@/components/ui';
import { insightsApi } from '../api';
import { InsightAnswer, InsightNotes } from '../InsightAnswer';
import { formatBase, formatFull, formatTile, reasonText } from '../kpiFormat';
import type { BreakdownBy, KpiBreakdown, KpiBreakdownRequest, KpiFilters, KpiSubject, KpiValue, Period } from '../types';
import { useInsightFormat } from '../useInsightFormat';
import { LIMITS } from '../requestRules';
import { Pager } from '@/features/platform/ui';

/** Rows per page of the server (§8.2a: at most 100). */
const PAGE_SIZE = 100;

export interface PeopleBreakdownProps {
  codes: readonly string[];
  /** Left out: the server chooses it from the scope (P11-C40). */
  subject?: KpiSubject;
  period: Period;
  /** Dashboard filters (AND, §3.3); never with a person as subject. */
  filters?: KpiFilters;
  by?: BreakdownBy;
  /** CHILD_NODES of the organization: which tree's top nodes. */
  tree?: KpiBreakdownRequest['tree'];
  /** Narrows the rows and the total by name or code on the server (§2.8a). */
  q?: string;
  title: string;
  fetchBreakdown?: (req: KpiBreakdownRequest) => Promise<KpiBreakdown>;
  testId: string;
  /** The subject's own figure is shown above this table (dashboards); else the total's sentence names no figure above (Performance). */
  figureAbove?: boolean;
}

function Cell({ v, currency, testId }: { v: KpiValue; currency: string; testId?: string }) {
  const missing = v.value === null;
  const base = v.reason === 'PARTIAL' ? formatBase(v.numerator, v.denominator) : null;
  return (
    <td className="px-3 py-2 text-right align-top tabular-nums" data-testid={testId} data-state={missing ? (v.reason ?? 'NO_BASE') : 'VALUE'}>
      <span title={missing ? reasonText(v) : formatFull(v.value, v.unit, currency)}>{formatTile(v.value, v.unit, currency)}</span>
      {missing && <span className="block text-[11px] text-ink-3">{reasonText(v)}</span>}
      {base && <span className="block text-[11px] text-ink-2">{base}</span>}
      {v.hiddenPeople && v.reason !== 'SCOPE' && <span className="block text-[11px] text-ink-3">{t('insights.hiddenPeopleGps')}</span>}
    </td>
  );
}

export function PeopleBreakdown({ codes, subject, period, filters, by = 'PEOPLE', tree, q, title, fetchBreakdown = insightsApi.breakdown, testId, figureAbove = true }: PeopleBreakdownProps) {
  const fmt = useInsightFormat();
  // the server takes at most LIMITS.q characters (longer: OUT_OF_RANGE)
  const search = q?.trim().slice(0, LIMITS.q) || undefined;
  const key = JSON.stringify([codes, subject, period, filters ?? null, by, tree, search]);
  // a new question starts on page 1
  const [paged, setPaged] = useState({ key, page: 1 });
  const page = paged.key === key ? paged.page : 1;
  // another question or page: the old rows are dimmed and inert at once (useAnswer, Outdated); the pager stays usable
  const res = useAnswer(
    () =>
      fetchBreakdown({
        codes: [...codes],
        ...(subject ? { subject } : {}),
        ...(filters && Object.keys(filters).length ? { filters } : {}),
        period,
        by,
        ...(tree ? { tree } : {}),
        ...(search ? { q: search } : {}),
        page,
        pageSize: PAGE_SIZE,
      }),
    JSON.stringify([key, page]),
  );
  const a = res.data;
  // a page that became empty meanwhile (fewer rows now): go back to the last page that has rows
  const cur = res.current;
  const emptyPage = !!cur && cur.rows.length === 0 && cur.pagination.page > 1;
  const goTo = cur ? Math.max(1, Math.min(Math.ceil(cur.pagination.total / cur.pagination.pageSize), cur.pagination.page - 1)) : 1;
  useEffect(() => {
    if (emptyPage) setPaged({ key, page: goTo });
  }, [emptyPage, goTo, key]);
  const rowName = (k: KpiBreakdown['rows'][number]['key']) => (k.kind === 'DAY' ? fmt.date(k.date) : k.name);
  const listed = by !== 'DAY';
  const listSentence = !!a?.hiddenPeople && a.totals.some((v) => !v.hiddenPeople);
  const noTeam = !subject && by !== 'DAY' && isByRefused(res.error);
  return (
    <section data-testid={testId} className="mb-4" aria-busy={res.loading}>
      <h2 className="mb-2 text-sm font-semibold text-ink">{title}</h2>
      <InsightAnswer
        card
        loading={(res.loading && !a) || emptyPage}
        error={noTeam ? null : res.error}
        empty={noTeam || (!res.stale && !!a && a.rows.length === 0)}
        onRetry={res.reload}
        emptyTitle={t(noTeam ? 'insights.breakdown.noTeam' : search ? 'insights.breakdown.noMatch' : 'insights.emptyPeriod')}
        skeleton={<div className="h-40 animate-pulse rounded-xl bg-surface-2" />}
      >
        {a && (
          <>
            <Outdated stale={res.stale}>
              <InsightNotes answer={a} className="mb-2" />
              {/* a wide table scrolls; the region takes the keyboard focus so it can be scrolled without a mouse */}
              <div className="overflow-x-auto rounded-xl border border-line focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:outline-none" role="region" aria-label={title} tabIndex={0}>
                <table className="w-full text-sm">
                  <thead className="bg-surface-2 text-xs text-ink-2">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-medium">
                        {t(by === 'DAY' ? 'insights.breakdown.day' : by === 'CHILD_NODES' ? 'insights.breakdown.node' : 'insights.breakdown.person')}
                      </th>
                      {a.columns.map((c) => (
                        <th key={c.code} scope="col" className="px-3 py-2 text-right font-medium">
                          {c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {a.rows.map((r, i) => (
                      <tr
                        key={r.key.kind === 'DAY' ? r.key.date : r.key.id}
                        className={cn('border-t border-line', r.key.kind !== 'DAY' && r.key.inactive && 'text-ink-2')}
                        data-testid={`${testId}-row`}
                      >
                        <th scope="row" className="px-3 py-2 text-left font-normal">
                          {rowName(r.key)}
                          {r.key.kind !== 'DAY' && r.key.inactive && (
                            <span className="ml-2" data-testid={`${testId}-inactive`}>
                              <Badge tone="neutral">{t(r.key.kind === 'NODE' ? 'insights.breakdown.removedNode' : 'insights.breakdown.inactivePerson')}</Badge>
                            </span>
                          )}
                        </th>
                        {r.values.map((v) => (
                          <Cell key={v.code} v={v} currency={a.currency} testId={`${testId}-cell-${i}-${v.code}`} />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-line font-medium">
                    <tr data-testid={`${testId}-total`}>
                      <th scope="row" className="px-3 py-2 text-left">
                        {t('insights.breakdown.total')}
                      </th>
                      {a.totals.map((v) => (
                        <Cell key={v.code} v={v} currency={a.currency} testId={`${testId}-total-${v.code}`} />
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </Outdated>
            {/* the pager stays usable while the next page loads (the focus stays on it); its count is dimmed */}
            <Pager
              className={cn('px-0', res.stale && 'opacity-60')}
              page={a.pagination.page}
              pageSize={a.pagination.pageSize}
              total={a.pagination.total}
              hasMore={a.pagination.page * a.pagination.pageSize < a.pagination.total}
              onPage={(p) => setPaged({ key, page: p })}
            />
            {listed && (
              <p className="mt-2 text-xs text-ink-3" data-testid={`${testId}-outside`}>
                {t(figureAbove ? 'insights.totalOutside' : 'insights.totalOutsideOnly')}
              </p>
            )}
            {listSentence && (
              <div className="mt-2" data-testid={`${testId}-hidden`}>
                <Callout tone="info">{t('insights.hiddenPeople')}</Callout>
              </div>
            )}
          </>
        )}
      </InsightAnswer>
    </section>
  );
}

/** The server's refusal of rows for this subject: 400 VALIDATION_FAILED with the issue on `by` (a person as subject). */
export function isByRefused(e: unknown): boolean {
  if (!(e instanceof ApiError) || e.code !== 'VALIDATION_FAILED') return false;
  const d = e.details as { path?: string }[] | { fields?: { path?: string }[] } | null | undefined;
  const list = Array.isArray(d) ? d : (d?.fields ?? []);
  return list.some((x) => x.path === 'by');
}
