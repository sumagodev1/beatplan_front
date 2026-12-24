/**
 * Phase 11 W1: the figures routes of the in-browser mock (§8.2a, §8.2b) — small on purpose and to be replaced.
 * Until B4a delivers `kpi-fix.json` it invents no numbers: every KPI the caller may see answers `value: null,
 * reason: "BUILDING"` with `building: { from: to + 1 }` (as the server does before its backfill), so a screen shows
 * "—" and the reason, never 0. Request checks are the server's: strict objects, 1–30 codes, unknown code, no trend or
 * breakdown by day for a KPI with period measures. Filter options answer `available: false` (no picker without a
 * reason) until the fixture has people and places. When `kpi-fix.json` arrives, this file answers from it instead.
 */
import { ApiError, type MockRequest, type MockServer } from '@/api';
import { addDays } from '@/lib/time';
import { mockEnabledModules } from '@/features/platform/mock';
import { authzOf } from '@/features/rbac/mock';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { presetDays } from './period';
import { allowedBreakdowns, allowedBuckets, breakdownRequestIssues, valuesRequestIssues, type RequestIssue } from './requestRules';
import type { AnswerPeriod, KpiAnswerHead, KpiBreakdownRequest, KpiUnit, KpiValue, KpiValuesRequest, OmitReason, Period } from './types';
import { PERIOD_PRESETS } from './types';
import { mockKpiViews } from './mock';

type Caller = { tenantId: string; userId: string };
const SURFACE_KEYS = ['dashboard.org.view', 'dashboard.team.view', 'report.standard.view'];
const VALUES_KEYS = ['codes', 'subject', 'filters', 'period', 'compare', 'bucket', 'targetType'];
const BREAKDOWN_KEYS = ['codes', 'subject', 'filters', 'period', 'compare', 'targetType', 'by', 'tree', 'q', 'sort', 'page', 'pageSize'];

const invalid = (issues: { path: string; code: string }[]) => new ApiError({ code: 'VALIDATION_FAILED', message: 'Request validation failed', status: 400, details: issues });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

function strict(body: unknown, keys: string[]): Record<string, unknown> {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const extra = Object.keys(b).filter((k) => !keys.includes(k));
  if (extra.length) throw invalid(extra.map((k) => ({ path: k, code: 'UNKNOWN_FIELD' })));
  if (!Array.isArray(b.codes) || !b.period || typeof b.period !== 'object') throw invalid([{ path: Array.isArray(b.codes) ? 'period' : 'codes', code: 'REQUIRED' }]);
  return b;
}

function answerPeriod(period: Period, today: string, weekStart: number): AnswerPeriod {
  if ('periodId' in period) throw new ApiError({ code: 'NOT_FOUND', message: 'Not found', status: 404 });
  if ('preset' in period) {
    if (!(PERIOD_PRESETS as readonly string[]).includes(period.preset)) throw invalid([{ path: 'period.preset', code: 'NOT_ALLOWED' }]);
    const { from, to } = presetDays(period.preset, today, weekStart);
    const kind = period.preset === 'TODAY' || period.preset === 'YESTERDAY' ? 'DAY' : period.preset.endsWith('WEEK') ? 'WEEK' : period.preset.endsWith('MONTH') ? 'MONTH' : 'RANGE';
    return { from, to, kind, preset: period.preset, running: to >= today, closed: false };
  }
  const days = daysBetween(period.from, period.to);
  if (days > 366) throw invalid([{ path: 'period', code: 'OUT_OF_RANGE' }]);
  return { from: period.from, to: period.to, kind: days === 1 ? 'DAY' : 'RANGE', running: period.to >= today, closed: false };
}

export function installFiguresMock(server: MockServer, auth: { tenantCaller(req: MockRequest): Caller }) {
  /** The KPIs of the request as this caller may see them, in the order asked; the rest omitted with the first reason. */
  const resolve = (req: MockRequest, b: KpiValuesRequest | KpiBreakdownRequest, issues: RequestIssue[]) => {
    const c = auth.tenantCaller(req);
    const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
    if (!SURFACE_KEYS.some((k) => perms.has(k))) throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403, details: { permission: SURFACE_KEYS[0] } });
    if (issues.length) throw invalid(issues);
    const { today, kpis } = mockKpiViews(c.tenantId);
    const unknown = b.codes.filter((code) => !kpis.some((k) => k.code === code));
    if (unknown.length) throw new ApiError({ code: 'UNKNOWN_KPI', message: 'Unknown KPI', status: 400, details: unknown.map((code) => ({ path: 'codes', code: 'UNKNOWN_KPI', params: { code } })) });
    const mods = mockEnabledModules(c.tenantId);
    const asked = b.codes.map((code) => kpis.find((k) => k.code === code)!);
    const omitted: { code: string; reason: OmitReason }[] = [];
    const items = asked.filter((k) => {
      const reason: OmitReason | null = !k.active
        ? 'INACTIVE'
        : !k.formula
          ? 'NOT_DEFINED'
          : mods && k.modules.some((m) => !mods.has(m))
            ? 'MODULE'
            : k.requires.some((p) => !perms.has(p))
              ? 'PERMISSION'
              : null;
      if (reason) omitted.push({ code: k.code, reason });
      return !reason;
    });
    const weekStart = mockOrgCoreTenant(c.tenantId).settings.weekStart ?? 1;
    const period = answerPeriod(b.period, today, weekStart);
    const now = new Date().toISOString();
    const head: KpiAnswerHead = {
      subject: b.subject ?? { kind: 'ME' },
      period,
      currency: mockOrgCoreTenant(c.tenantId).settings.currency ?? 'INR',
      generatedAt: now,
      asOf: now,
      building: { from: addDays(period.to, 1) },
      omitted,
    };
    const building = (k: (typeof items)[number]): KpiValue => ({
      code: k.code,
      label: k.labels.en ?? k.code,
      unit: k.unit as KpiUnit,
      direction: k.direction,
      value: null,
      reason: 'BUILDING',
      definitionVersion: k.versionInForce ?? k.definitionVersion ?? 1,
      ...(b.compare ? { previous: null } : {}),
    });
    return { head, items, building, period };
  };

  server
    .on('POST', '/kpis/values', (req) => {
      const b = strict(req.body, VALUES_KEYS) as unknown as KpiValuesRequest;
      const r = resolve(req, b, valuesRequestIssues(b));
      if (b.bucket && !allowedBuckets(r.items, daysBetween(r.period.from, r.period.to)).includes(b.bucket)) throw invalid([{ path: 'bucket', code: 'NOT_ALLOWED' }]);
      return { ...r.head, items: r.items.map((k) => ({ ...r.building(k), ...(b.bucket ? { trend: [] } : {}) })) };
    })
    .on('POST', '/kpis/breakdown', (req) => {
      const b = strict(req.body, BREAKDOWN_KEYS) as unknown as KpiBreakdownRequest;
      const r = resolve(req, b, breakdownRequestIssues(b));
      if (!allowedBreakdowns(r.items, b.subject?.kind ?? 'ME').includes(b.by)) throw invalid([{ path: 'by', code: 'NOT_ALLOWED' }]);
      return {
        ...r.head,
        columns: r.items.map((k) => ({ code: k.code, label: k.labels.en ?? k.code, unit: k.unit, direction: k.direction })),
        rows: [],
        totals: r.items.map(r.building),
        pagination: { page: b.page ?? 1, pageSize: b.pageSize ?? 25, total: 0 },
      };
    })
    .on('GET', '/insights/filter-options', (req) => {
      auth.tenantCaller(req);
      return { available: false, items: [], page: Number(req.query.get('page') ?? 1) || 1, hasMore: false };
    });
}
