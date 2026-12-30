/**
 * Phase 11 §8.2a (v2.3): what a screen may ask the figures API for, so it never offers a choice the server refuses.
 * The same limits as the server (it stays the judge): 1–30 codes, at most 10 with a trend, 1–10 in a breakdown; by day
 * at most 92 days and never for a KPI with period measures (Coverage %, or a score that contains it); by week or month
 * at most 366 days; filters not with a USER or ME subject. Whether a KPI has period measures comes from the server
 * (`period` of the definition), never from a list of codes here.
 */
import type { BreakdownBy, KpiBreakdownRequest, KpiBucket, KpiSubject, KpiValuesRequest } from './types';

export const LIMITS = { codes: 30, codesWithTrend: 10, breakdownCodes: 10, dayBucketDays: 92, periodDays: 366, q: 80 } as const;

/** A KPI as far as these rules need it: `period` true when its formula (or a component of a score) uses period measures. */
export type KpiGrain = { code: string; period?: boolean };

export type RequestIssue = { path: string; code: 'OUT_OF_RANGE' | 'NOT_ALLOWED' | 'REQUIRED' | 'WRONG_ORDER' };

const hasPeriodMeasures = (kpis: readonly KpiGrain[]) => kpis.some((k) => k.period === true);

/** The trend steps a screen may offer for these KPIs over `days` days. */
export function allowedBuckets(kpis: readonly KpiGrain[], days: number): KpiBucket[] {
  const out: KpiBucket[] = [];
  if (days <= LIMITS.dayBucketDays && !hasPeriodMeasures(kpis)) out.push('DAY');
  if (days <= LIMITS.periodDays) out.push('WEEK', 'MONTH');
  return out;
}

/** The ways a screen may split these KPIs for this subject. */
export function allowedBreakdowns(kpis: readonly KpiGrain[], subject: KpiSubject['kind']): BreakdownBy[] {
  const out: BreakdownBy[] = [];
  // a person (USER or ME) has only days: the server refuses rows of nodes or people for them (`by` NOT_ALLOWED)
  if (subject === 'USER' || subject === 'ME') return hasPeriodMeasures(kpis) ? [] : ['DAY'];
  if (subject === 'ORG' || subject === 'NODE') out.push('CHILD_NODES');
  out.push('PEOPLE');
  if (!hasPeriodMeasures(kpis)) out.push('DAY');
  return out;
}

function common(req: Pick<KpiValuesRequest, 'codes' | 'period' | 'subject' | 'filters'>, maxCodes: number): RequestIssue[] {
  const out: RequestIssue[] = [];
  if (req.codes.length < 1 || req.codes.length > maxCodes) out.push({ path: 'codes', code: 'OUT_OF_RANGE' });
  else if (new Set(req.codes).size !== req.codes.length) out.push({ path: 'codes', code: 'NOT_ALLOWED' });
  if (req.filters && Object.keys(req.filters).length && (req.subject?.kind === 'USER' || req.subject?.kind === 'ME'))
    out.push(...Object.keys(req.filters).map((k): RequestIssue => ({ path: `filters.${k}`, code: 'NOT_ALLOWED' })));
  if ('from' in req.period && req.period.from > req.period.to) out.push({ path: 'period.to', code: 'WRONG_ORDER' });
  return out;
}

export function valuesRequestIssues(req: KpiValuesRequest): RequestIssue[] {
  return common(req, req.bucket ? LIMITS.codesWithTrend : LIMITS.codes);
}

export function breakdownRequestIssues(req: KpiBreakdownRequest): RequestIssue[] {
  const out = common(req, LIMITS.breakdownCodes);
  if (req.sort?.by === 'VALUE') {
    if (!req.sort.code) out.push({ path: 'sort.code', code: 'REQUIRED' });
    else if (!req.codes.includes(req.sort.code)) out.push({ path: 'sort.code', code: 'NOT_ALLOWED' });
  }
  // the server: page ≥ 1, pageSize 1–100 (z.number().int().min(1), .max(100))
  if (req.page !== undefined && !(Number.isInteger(req.page) && req.page >= 1)) out.push({ path: 'page', code: 'OUT_OF_RANGE' });
  if (req.pageSize !== undefined && !(Number.isInteger(req.pageSize) && req.pageSize >= 1 && req.pageSize <= 100)) out.push({ path: 'pageSize', code: 'OUT_OF_RANGE' });
  if (req.q !== undefined) {
    if (req.by === 'DAY') out.push({ path: 'q', code: 'NOT_ALLOWED' });
    else if (req.q.length < 1 || req.q.length > LIMITS.q) out.push({ path: 'q', code: 'OUT_OF_RANGE' });
  }
  return out;
}
