/**
 * Phase 11 §4, §13.B6a (W5): the standard reports in the in-browser mock, answering like beatplan_back
 * phase-11-back-b6a (b62814c, src/insights/reports/*). The catalogue is RPT-01 to RPT-07 of its prisma/seed-reports.ts
 * (English words, the same columns, filters, tiles, periods and limits); SELECT values from a master list come from the
 * demo's master data. The checks of a run are the server's, in its order: report open (404 unknown or hidden, 403
 * FORBIDDEN / MODULE_NOT_ENABLED), ids offered (404), unknown column and unsortable sort (NOT_IN_LIST), own filters
 * (NOT_ALLOWED, INVALID, OUT_OF_RANGE, NOT_IN_LIST), people who left only with all-ORG scope (NOT_ALLOWED), the period
 * (OUT_OF_RANGE `maxDays`), sorting by a closed column (403 FIELD_NOT_ALLOWED); more than two runs of one person at once
 * is 429 RATE_LIMITED TOO_MANY_RUNNING.
 *
 * Like the figures mock it never makes up a number (DECISIONS_LOG P11-W85): the rows are the visible people (and days)
 * with their names, codes and places; every measured cell and total is empty with reason BUILDING; the tiles are the
 * report's KPIs with `value: null, reason: "BUILDING"`; there is no chart. The reports from RPT-08 on exist only while a
 * test asks for the server's recorded answers (../recorded).
 */
import { ApiError, type MockRequest, type MockServer } from '@/api';
import { addDays, daysBetween } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockVisibleUsers } from '@/features/rbac/mock';
import { mockMasterValues } from '@/features/studio/mock';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { mockKpiViews } from '../mock';
import { mockFiles } from '../exports/mockFiles';
import { presetDays } from '../period';
import { checkFigureFilters, mockReportFilterOptions } from '../filtersMock';
import { PERIOD_PRESETS, type FilterKind, type KpiValue, type Period, type PeriodPreset } from '../types';
import type { ReportRunRequest, ReportSettingsRequest } from './schemas';
import { nearestRun, recordedAnswers, type RecordedReport } from '../recorded';

type Caller = { tenantId: string; userId: string };
type ColType = 'TEXT' | 'COUNT' | 'NUMBER' | 'MONEY' | 'PERCENT' | 'DISTANCE' | 'DURATION' | 'DATE' | 'DATETIME' | 'BOOLEAN' | 'LABEL' | 'LABELS' | 'PERSON';
interface MCol {
  key: string;
  label: string;
  type: ColType;
  sortable: boolean;
  sum?: true;
  hidden?: true;
  requires?: string[];
  module?: string;
  list?: string;
  values?: [string, string][];
}
interface MFilter {
  key: string;
  label: string;
  kind: 'SELECT' | 'NUMBER' | 'BOOLEAN';
  list?: string;
  values?: [string, string][];
  min?: number;
  max?: number;
}
interface MReport {
  code: string;
  title: string;
  group: keyof typeof GROUPS;
  module: string;
  viewKeys: string[];
  defaultPeriod: PeriodPreset;
  maxDays: number;
  /** The longest period of a file (B6a 828bb09); absent = `maxDays`, as the server's seed. */
  fileMaxDays?: number;
  defaultSort: { key: string; dir: 'ASC' | 'DESC' };
  columns: MCol[];
  filters: MFilter[];
  tiles: string[];
  /** One row per person and day (else one per person). */
  byDay: boolean;
}

const GROUPS = { attendance: 'Attendance & leave', activity: 'Field activity', tracking: 'Location & tracking' };
const PICKERS: FilterKind[] = ['NODE', 'TERRITORY_NODE', 'TEAM', 'EMPLOYEE'];
const PAGE_SIZES = [25, 50, 100];
const COMMON = ['period', 'nodeId', 'territoryNodeId', 'teamId', 'userId', 'customerId', 'beatId', 'includeInactive'];
const RUN_KEYS = ['filters', 'columns', 'sort', 'q', 'page', 'pageSize', 'groupKey'];
const MAX_RUNNING = 2;

const c = (key: string, type: ColType, label: string, more: Partial<MCol> = {}): MCol => ({ key, type, label, sortable: true, ...more });
const SUM = { sum: true as const };
const LATE = { sortable: false };
const HIDDEN = { hidden: true as const };
const GPS = { requires: ['gps.timeline.view'], module: 'gps_tracking' };
const DAY = c('day', 'DATE', 'Date');
const PERSON = c('person', 'PERSON', 'Employee');
const STATUS = { list: 'attendance_status' };
const FLAGS: [string, string][] = [
  ['OFFLINE', 'Recorded offline'],
  ['CLOCK_SKEW', 'Phone clock wrong'],
  ['OUTSIDE_GEOFENCE', 'Outside the allowed area'],
  ['MOCK_LOCATION', 'Mock location'],
  ['CORRECTED', 'Corrected'],
];
const DECISIONS: [string, string][] = [
  ['PENDING', 'Waiting for a decision'],
  ['APPROVED', 'Approved'],
  ['REJECTED', 'Rejected'],
  ['CANCELLED', 'Cancelled'],
];
const EXCEPTIONS: [string, string][] = [
  ['NO_CHECK_IN', 'No check-in'],
  ['LATE', 'Late'],
  ['EARLY_EXIT', 'Left early'],
  ['NO_CHECK_OUT', 'No check-out'],
  ['SHORT_HOURS', 'Short hours'],
];
const GAP_REASONS: [string, string][] = [
  ['GPS_OFF', 'Location switched off'],
  ['OFFLINE', 'Phone not reachable'],
  ['NO_DATA', 'No positions received'],
];
const ATT = { module: 'attendance', viewKeys: ['att.record.view'] };

/** RPT-01 to RPT-07 of beatplan_back prisma/seed-reports.ts (b62814c), in its order. */
export const MOCK_REPORTS: readonly MReport[] = [
  {
    code: 'RPT-01',
    title: 'Daily Attendance',
    group: 'attendance',
    ...ATT,
    defaultPeriod: 'THIS_WEEK',
    maxDays: 366,
    defaultSort: { key: 'day', dir: 'ASC' },
    byDay: true,
    columns: [
      DAY,
      PERSON,
      c('shift', 'TEXT', 'Shift'),
      c('status', 'LABEL', 'Status', STATUS),
      c('statuses', 'LABELS', 'More statuses', { ...STATUS, ...HIDDEN, ...LATE }),
      c('check_in', 'DATETIME', 'Check-in'),
      c('check_out', 'DATETIME', 'Check-out'),
      c('worked', 'DURATION', 'Worked', SUM),
      c('late', 'DURATION', 'Late by', SUM),
      c('early', 'DURATION', 'Left early by', SUM),
      c('work_type', 'LABEL', 'Work type', { list: 'work_type' }),
      c('selfie', 'BOOLEAN', 'Selfie'),
      c('flags', 'LABELS', 'Remarks', { values: FLAGS, ...LATE }),
      c('correction', 'BOOLEAN', 'Correction pending', HIDDEN),
    ],
    filters: [
      { key: 'status', label: 'Status', kind: 'SELECT', ...STATUS },
      { key: 'flag', label: 'Remark', kind: 'SELECT', values: FLAGS },
      { key: 'work_type', label: 'Work type', kind: 'SELECT', list: 'work_type' },
    ],
    tiles: ['attendance_pct'],
  },
  {
    code: 'RPT-02',
    title: 'Attendance Summary',
    group: 'attendance',
    ...ATT,
    defaultPeriod: 'THIS_MONTH',
    maxDays: 366,
    defaultSort: { key: 'person', dir: 'ASC' },
    byDay: false,
    columns: [
      PERSON,
      c('month', 'DATE', 'Month from'),
      c('working_days', 'NUMBER', 'Working days', SUM),
      c('attended', 'NUMBER', 'Attended', SUM),
      c('absent', 'NUMBER', 'Absent', SUM),
      c('leave', 'NUMBER', 'Leave', SUM),
      c('late_days', 'NUMBER', 'Late days', SUM),
      c('worked', 'DURATION', 'Worked', SUM),
      c('attendance_pct', 'PERCENT', 'Attendance %', { ...SUM, ...LATE }),
    ],
    filters: [],
    tiles: ['attendance_pct'],
  },
  {
    code: 'RPT-03',
    title: 'Late / Early Exceptions',
    group: 'attendance',
    ...ATT,
    defaultPeriod: 'THIS_WEEK',
    maxDays: 366,
    defaultSort: { key: 'day', dir: 'ASC' },
    byDay: true,
    columns: [
      DAY,
      PERSON,
      c('exception', 'LABEL', 'Exception', { values: EXCEPTIONS }),
      c('planned', 'DATETIME', 'Planned time'),
      c('actual', 'DATETIME', 'Actual time'),
      c('minutes', 'DURATION', 'Difference', SUM),
      c('grace', 'DURATION', 'Allowed'),
      c('correction', 'LABEL', 'Correction', { values: DECISIONS }),
    ],
    filters: [
      { key: 'exception', label: 'Exception', kind: 'SELECT', values: EXCEPTIONS },
      { key: 'min_minutes', label: 'At least minutes', kind: 'NUMBER', min: 1, max: 1440 },
    ],
    tiles: ['attendance_pct'],
  },
  {
    code: 'RPT-04',
    title: 'Leave',
    group: 'attendance',
    ...ATT,
    defaultPeriod: 'THIS_MONTH',
    maxDays: 366,
    defaultSort: { key: 'from', dir: 'ASC' },
    byDay: false,
    columns: [
      PERSON,
      c('type', 'LABEL', 'Type', { list: 'leave_type' }),
      c('from', 'DATE', 'From'),
      c('to', 'DATE', 'To'),
      c('days', 'NUMBER', 'Days', SUM),
      c('state', 'LABEL', 'State', { values: DECISIONS }),
      c('decided_by', 'TEXT', 'Decided by', LATE),
      c('balance', 'NUMBER', 'Balance now', LATE),
    ],
    filters: [
      { key: 'type', label: 'Type', kind: 'SELECT', list: 'leave_type' },
      { key: 'state', label: 'State', kind: 'SELECT', values: DECISIONS },
    ],
    tiles: [],
  },
  {
    code: 'RPT-05',
    title: 'Employee Activity',
    group: 'activity',
    module: 'visits',
    viewKeys: ['visit.record.view', 'att.record.view'],
    defaultPeriod: 'THIS_WEEK',
    // the page has less time than a file (server seed-reports, 828bb09)
    maxDays: 92,
    fileMaxDays: 366,
    defaultSort: { key: 'day', dir: 'ASC' },
    byDay: true,
    columns: [
      DAY,
      PERSON,
      c('first_at', 'DATETIME', 'First activity'),
      c('last_at', 'DATETIME', 'Last activity'),
      c('planned', 'COUNT', 'Visits planned', SUM),
      c('done', 'COUNT', 'Visits done', SUM),
      c('unplanned', 'COUNT', 'Unplanned visits', SUM),
      c('tasks', 'COUNT', 'Tasks closed', { ...SUM, requires: ['task.record.view'], module: 'tasks' }),
      c('distance', 'DISTANCE', 'Distance', { ...SUM, ...GPS, ...HIDDEN }),
      c('expenses', 'MONEY', 'Expenses claimed', { ...SUM, requires: ['exp.claim.view'], module: 'expenses' }),
      c('no_visits', 'BOOLEAN', 'Present without visits'),
    ],
    filters: [{ key: 'no_visits', label: 'Only present without visits', kind: 'BOOLEAN' }],
    tiles: ['planned_visits', 'completed_visits', 'unplanned_visits', 'attendance_pct'],
  },
  {
    code: 'RPT-06',
    title: 'GPS Movement & Distance',
    group: 'tracking',
    module: 'gps_tracking',
    viewKeys: ['gps.timeline.view'],
    defaultPeriod: 'YESTERDAY',
    maxDays: 92,
    defaultSort: { key: 'day', dir: 'ASC' },
    byDay: true,
    columns: [
      DAY,
      PERSON,
      c('first_at', 'DATETIME', 'First position'),
      c('last_at', 'DATETIME', 'Last position'),
      c('distance', 'DISTANCE', 'Distance', SUM),
      c('moving', 'DURATION', 'Moving', SUM),
      c('idle', 'DURATION', 'Standing', SUM),
      c('stops', 'COUNT', 'Stops', SUM),
      c('mock', 'COUNT', 'Mock positions', SUM),
    ],
    filters: [{ key: 'mock', label: 'Only with mock positions', kind: 'BOOLEAN' }],
    tiles: ['distance_travelled'],
  },
  {
    code: 'RPT-07',
    title: 'Location Gaps / Tracking Compliance',
    group: 'tracking',
    module: 'gps_tracking',
    viewKeys: ['gps.timeline.view'],
    defaultPeriod: 'YESTERDAY',
    maxDays: 92,
    defaultSort: { key: 'day', dir: 'ASC' },
    byDay: true,
    columns: [
      DAY,
      PERSON,
      c('consent', 'BOOLEAN', 'Consent'),
      c('expected', 'DURATION', 'Expected', SUM),
      c('tracked', 'DURATION', 'Tracked', SUM),
      c('compliance', 'PERCENT', 'Compliance %', SUM),
      c('gaps', 'COUNT', 'Gaps', LATE),
      c('gap_reasons', 'LABELS', 'Reasons', { values: GAP_REASONS, ...LATE }),
    ],
    filters: [
      { key: 'below', label: 'Compliance below %', kind: 'NUMBER', min: 1, max: 100 },
      { key: 'reason', label: 'Reason of a gap', kind: 'SELECT', values: GAP_REASONS },
    ],
    tiles: ['tracking_compliance_pct'],
  },
];

/** The organization's settings (PATCH /admin/reports/:code), per tenant, in memory. */
const settings = new Map<string, Map<string, { hidden: boolean; defaultColumns: string[] | null; defaultPeriod: PeriodPreset | null; version: number }>>();
const settingsOf = (tenantId: string, code: string) => settings.get(tenantId)?.get(code) ?? { hidden: false, defaultColumns: null, defaultPeriod: null, version: 0 };
/** Runs being answered, per person (the server's limit of two at once). */
const running = new Map<string, number>();

const invalid = (issues: { path: string; code: string; params?: Record<string, unknown> }[]) =>
  new ApiError({ code: 'VALIDATION_FAILED', message: 'This report cannot be run like this', status: 400, details: issues });
const notFound = () => new ApiError({ code: 'NOT_FOUND', message: 'Not found', status: 404 });

function viewerOf(c: Caller) {
  const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
  const mods = mockEnabledModules(c.tenantId);
  const modOn = (m: string | undefined) => !m || !mods || mods.has(m);
  return { perms, modOn };
}
type Viewer = ReturnType<typeof viewerOf>;
const columnOpen = (col: MCol, v: Viewer) => v.modOn(col.module) && (col.requires ?? []).every((p) => v.perms.has(p));
const refusal = (r: MReport, v: Viewer): 'MODULE' | 'FORBIDDEN' | null => (!v.modOn(r.module) ? 'MODULE' : r.viewKeys.some((k) => v.perms.has(k)) ? null : 'FORBIDDEN');

function opened(c: Caller, code: string): { r: MReport; v: Viewer } {
  const r = MOCK_REPORTS.find((x) => x.code === code);
  if (!r || settingsOf(c.tenantId, code).hidden) throw notFound();
  const v = viewerOf(c);
  const why = refusal(r, v);
  if (why === 'MODULE') throw new ApiError({ code: 'MODULE_NOT_ENABLED', message: 'This module is not enabled', status: 403, details: { module: r.module } });
  if (why === 'FORBIDDEN') throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403, details: { missing: r.viewKeys } });
  return { r, v };
}

/** The values of a SELECT column or filter: the organization's master list, else the definition's own. */
function valuesOf(tenantId: string, x: { list?: string; values?: [string, string][] }): [string, string][] {
  if (x.list) return mockMasterValues(tenantId, x.list).map((m) => [m.code, m.labels.en ?? m.code]);
  return x.values ?? [];
}

const allScope = (c: Caller, r: MReport) => {
  const by = authzOf(c.tenantId, c.userId).scopesByPermission;
  const held = r.viewKeys.filter((k) => by[k]);
  return held.length > 0 && held.every((k) => by[k]?.dataScope === 'ORG');
};

const head = (r: MReport) => ({ code: r.code, title: r.title, description: null, group: { code: r.group, label: GROUPS[r.group] } });
// helpText: null for RPT-01..07 on the server too (71a8913)
const column = (x: MCol) => ({ key: x.key, label: x.label, type: x.type, sortable: x.sortable, total: !!x.sum, helpText: null });
const defaultColumnsOf = (c: Caller, r: MReport) => settingsOf(c.tenantId, r.code).defaultColumns ?? r.columns.filter((x) => !x.hidden).map((x) => x.key);

function definition(c: Caller, code: string) {
  const { r, v } = opened(c, code);
  const open = r.columns.filter((x) => columnOpen(x, v));
  const has = new Set(open.map((x) => x.key));
  return {
    ...head(r),
    columns: open.map(column),
    defaultColumns: defaultColumnsOf(c, r).filter((k) => has.has(k)),
    hiddenFields: r.columns.filter((x) => !has.has(x.key)).map((x) => x.label),
    defaultSort: r.defaultSort,
    defaultPeriod: settingsOf(c.tenantId, code).defaultPeriod ?? r.defaultPeriod,
    maxDays: r.maxDays,
    fileMaxDays: r.fileMaxDays ?? r.maxDays,
    subject: 'PERSON' as const,
    detail: null,
    // P11-C84: only with the right to make files
    ...(v.perms.has('report.export.run') ? { exportNarrower: false } : {}),
    pickers: PICKERS,
    includeInactive: allScope(c, r),
    filters: r.filters.map((f) => ({
      key: f.key,
      label: f.label,
      kind: f.kind,
      ...(f.kind === 'SELECT' ? { options: valuesOf(c.tenantId, f).map(([value, label]) => ({ value, label })) } : {}),
      ...(f.min === undefined ? {} : { min: f.min }),
      ...(f.max === undefined ? {} : { max: f.max }),
    })),
    pageSizes: PAGE_SIZES,
  };
}

function periodDays(p: unknown, fallback: PeriodPreset, today: string, weekStart: number): { from: string; to: string } {
  const period = (p ?? { preset: fallback }) as Period;
  if ('preset' in period) {
    if (!(PERIOD_PRESETS as readonly string[]).includes(period.preset)) throw invalid([{ path: 'filters.period.preset', code: 'NOT_ALLOWED' }]);
    return presetDays(period.preset, today, weekStart);
  }
  if ('periodId' in period) throw notFound();
  if (!('from' in period) || period.from > period.to) throw invalid([{ path: 'filters.period', code: 'WRONG_ORDER' }]);
  return { from: period.from, to: period.to };
}

function run(c: Caller, code: string, body: unknown) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const extra = Object.keys(b).filter((k) => !RUN_KEYS.includes(k));
  if (extra.length) throw invalid(extra.map((k) => ({ path: k, code: 'UNKNOWN_FIELD' })));
  const page = typeof b.page === 'number' ? b.page : 1;
  const pageSize = typeof b.pageSize === 'number' ? b.pageSize : 25;
  if (!PAGE_SIZES.includes(pageSize)) throw invalid([{ path: 'pageSize', code: 'NOT_IN_LIST' }]);
  const { r, v } = opened(c, code);
  const filters = (b.filters ?? {}) as Record<string, unknown>;
  const { today } = mockKpiViews(c.tenantId);
  const weekStart = mockOrgCoreTenant(c.tenantId).settings.weekStart ?? 1;
  // ids offered (404 otherwise), as the figures do
  const ids = Object.fromEntries(['nodeId', 'territoryNodeId', 'teamId', 'userId'].filter((k) => typeof filters[k] === 'string').map((k) => [k, filters[k] as string]));
  const narrowed = checkFigureFilters({ tenantId: c.tenantId, userId: c.userId, today, surfaces: r.viewKeys.filter((k) => v.perms.has(k)) }, ids, false);

  // the period first, then columns and filters, as the server checks them
  const days = periodDays(filters.period, settingsOf(c.tenantId, code).defaultPeriod ?? r.defaultPeriod, today, weekStart);
  if (daysBetween(days.from, days.to) + 1 > r.maxDays) throw invalid([{ path: 'filters.period', code: 'OUT_OF_RANGE', params: { maxDays: r.maxDays, fileMaxDays: r.fileMaxDays ?? r.maxDays } }]);
  const issues: { path: string; code: string; params?: Record<string, unknown> }[] = [];
  const byKey = new Map(r.columns.map((x) => [x.key, x]));
  const wanted = Array.isArray(b.columns) ? (b.columns as string[]) : defaultColumnsOf(c, r);
  wanted.forEach((k, i) => !byKey.has(k) && issues.push({ path: `columns.${i}`, code: 'NOT_IN_LIST', params: { list: 'columns' } }));
  const sort = (b.sort as { key: string; dir: 'ASC' | 'DESC' } | undefined) ?? r.defaultSort;
  const sorted = byKey.get(sort.key);
  if (!sorted?.sortable) issues.push({ path: 'sort.key', code: 'NOT_IN_LIST', params: { list: 'columns' } });
  const own: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(filters)) {
    if (COMMON.includes(key) || val === undefined) continue;
    const path = `filters.${key}`;
    const f = r.filters.find((x) => x.key === key);
    if (!f) issues.push({ path, code: 'NOT_ALLOWED' });
    else if (f.kind === 'BOOLEAN') typeof val === 'boolean' ? (own[key] = val) : issues.push({ path, code: 'INVALID' });
    else if (f.kind === 'NUMBER') {
      const [min, max] = [f.min ?? 0, f.max ?? 1_000_000];
      if (typeof val === 'number' && val >= min && val <= max) own[key] = val;
      else issues.push({ path, code: 'OUT_OF_RANGE', params: { min, max } });
    } else {
      const codes = new Set(valuesOf(c.tenantId, f).map(([k]) => k));
      const list = Array.isArray(val) ? val : [val];
      if (list.every((x) => typeof x === 'string' && codes.has(x))) own[key] = list;
      else issues.push({ path, code: 'NOT_IN_LIST', params: { list: f.list ?? key } });
    }
  }
  const includeInactive = filters.includeInactive === true;
  if (includeInactive && !allScope(c, r)) issues.push({ path: 'filters.includeInactive', code: 'NOT_ALLOWED' });
  if (issues.length) throw invalid(issues);
  const columns = wanted.map((k) => byKey.get(k)!);
  const shown = columns.filter((x) => columnOpen(x, v));
  if (!columnOpen(sorted!, v)) throw new ApiError({ code: 'FORBIDDEN', message: 'You may not sort by this column', status: 403, details: { reason: 'FIELD_NOT_ALLOWED', field: sort.key } });

  // the people: those the caller may see, narrowed by the pickers; people who left only when asked
  const visible = mockVisibleUsers(c.tenantId, c.userId, r.viewKeys);
  const users = mockTenantUsers(c.tenantId).filter((u) => (visible === 'ALL' || visible.has(u.id)) && (!narrowed.userIds || narrowed.userIds.has(u.id)));
  const left = users.filter((u) => u.status !== 'ACTIVE');
  const people = users.filter((u) => includeInactive || u.status === 'ACTIVE');
  const q = typeof b.q === 'string' ? b.q.trim().toLowerCase() : '';
  const found = q ? people.filter((u) => u.name.toLowerCase().includes(q) || (u.employeeCode ?? '').toLowerCase().includes(q)) : people;
  const daysList = r.byDay ? Array.from({ length: daysBetween(days.from, days.to) + 1 }, (_, i) => addDays(days.from, i)).filter((d) => d <= today) : [null];
  type Row = { key: string; name: string; day: string | null; cells: Record<string, unknown>; reasons: Record<string, string> };
  const rows: Row[] = found.flatMap((u) =>
    daysList.map((day) => {
      const cells: Record<string, unknown> = {};
      const reasons: Record<string, string> = {};
      for (const x of shown) {
        if (x.key === 'person') cells.person = { id: u.id, code: u.employeeCode ?? null, name: u.name, node: null, ...(u.status !== 'ACTIVE' ? { inactive: true } : {}) };
        else if (x.key === 'day') cells.day = day;
        else if (x.key === 'month') cells.month = days.from;
        else {
          cells[x.key] = null;
          reasons[x.key] = 'BUILDING';
        }
      }
      return { key: day ? `${u.id}:${day}` : u.id, name: u.name, day, cells, reasons };
    }),
  );
  const sign = sort.dir === 'DESC' ? -1 : 1;
  const sortText = (x: Row) => (sort.key === 'day' ? `${x.day ?? ''}\u0000${x.name}` : sort.key === 'person' ? `${x.name}\u0000${x.day ?? ''}` : `${x.day ?? ''}\u0000${x.name}`);
  rows.sort((x, y) => sign * sortText(x).localeCompare(sortText(y)) || x.key.localeCompare(y.key));
  const totals = { cells: Object.fromEntries(shown.filter((x) => x.sum).map((x) => [x.key, null])), reasons: Object.fromEntries(shown.filter((x) => x.sum).map((x) => [x.key, 'BUILDING'])) };
  const { kpis } = mockKpiViews(c.tenantId);
  const tiles: KpiValue[] = r.tiles
    .map((k) => kpis.find((x) => x.code === k && x.active && x.formula && x.modules.every((m) => v.modOn(m)) && x.requires.every((p) => v.perms.has(p))))
    .filter((k): k is NonNullable<typeof k> => !!k)
    .slice(0, 4)
    .map((k) => ({
      code: k.code,
      label: k.labels.en ?? k.code,
      unit: k.unit as KpiValue['unit'],
      direction: k.direction,
      definitionVersion: k.versionInForce ?? k.definitionVersion ?? 1,
      value: null,
      reason: 'BUILDING' as const,
    }));
  const now = new Date().toISOString();
  const why = left.length && !includeInactive ? (['LEFT'] as const) : [];
  return {
    code: r.code,
    title: r.title,
    subject: 'PERSON' as const,
    period: days,
    currency: mockOrgCoreTenant(c.tenantId).settings.currency ?? 'INR',
    columns: shown.map(column),
    rows: rows.slice((page - 1) * pageSize, page * pageSize).map(({ key, cells, reasons }) => ({ key, cells, reasons })),
    totals,
    tiles,
    chart: null,
    pagination: { page, pageSize, total: rows.length },
    generatedAt: now,
    asOf: now,
    // today is still being calculated (the mock's figures are all BUILDING)
    ...(days.to >= today ? { incomplete: 'BUILDING' as const } : {}),
    ...(why.length ? { hiddenPeople: true as const, hiddenPeopleWhy: [...why] } : {}),
    ...(shown.length < columns.length ? { hiddenFields: columns.filter((x) => !shown.includes(x)).map((x) => x.label) } : {}),
  };
}

function settingsRow(c: Caller, r: MReport) {
  const s = settingsOf(c.tenantId, r.code);
  return {
    code: r.code,
    title: r.title,
    hidden: s.hidden,
    columns: r.columns.map((x) => ({ key: x.key, label: x.label })),
    defaultColumns: s.defaultColumns ?? r.columns.filter((x) => !x.hidden).map((x) => x.key),
    defaultPeriod: s.defaultPeriod ?? r.defaultPeriod,
    changed: s.hidden || !!s.defaultColumns || !!s.defaultPeriod,
    version: s.version,
  };
}

/** Whether a person may open a report (saved views of it follow). */
export function reportOpenInMock(c: Caller, code: string): boolean {
  const r = MOCK_REPORTS.find((x) => x.code === code);
  return Boolean(r) && !settingsOf(c.tenantId, code).hidden && !refusal(r!, viewerOf(c));
}

/** §6 (exports mock): a report as a file — its rows, all pages, checked like a run. */
function mockReportFile(c: Caller, code: string, body: Record<string, unknown>): { title: string; count: number; header: string[]; rows: unknown[][] } {
  const first = run(c, code, { ...body, page: 1, pageSize: 100 });
  const rows = [...first.rows];
  for (let p = 2; rows.length < first.pagination.total; p++) rows.push(...run(c, code, { ...body, page: p, pageSize: 100 }).rows);
  const text = (v: unknown) => (v && typeof v === 'object' && 'name' in v ? (v as { name: string }).name : v);
  return { title: first.title, count: rows.length, header: first.columns.map((x) => x.label), rows: rows.map((r) => first.columns.map((x) => text((r.cells as Record<string, unknown>)[x.key]) ?? '')) };
}

/** A report this mock does not have itself, while a test asked for the server's recorded answers. */
async function recorded(code: string): Promise<RecordedReport | undefined> {
  if (MOCK_REPORTS.some((r) => r.code === code)) return undefined;
  return (await recordedAnswers())?.reports.find((r) => r.definition.code === code);
}

export function installReportsMock(server: MockServer, auth: { tenantCaller(req: MockRequest): Caller }) {
  mockFiles.report = mockReportFile;
  server
    .on('GET', '/reports', async (req) => {
      const c = auth.tenantCaller(req);
      const v = viewerOf(c);
      const more = ((await recordedAnswers())?.reports ?? []).filter((r) => !MOCK_REPORTS.some((x) => x.code === r.definition.code));
      return {
        reports: [
          ...MOCK_REPORTS.filter((r) => !settingsOf(c.tenantId, r.code).hidden && !refusal(r, v)).map(head),
          ...more.map(({ definition: d }) => ({ code: d.code, title: d.title, description: d.description, group: d.group })),
        ],
        views: [],
      };
    })
    .on('GET', '/reports/:code', async (req) => (await recorded(req.params.code!))?.definition ?? definition(auth.tenantCaller(req), req.params.code!))
    .on('POST', '/reports/:code/run', async (req) => {
      const c = auth.tenantCaller(req);
      const busy = running.get(c.userId) ?? 0;
      if (busy >= MAX_RUNNING)
        throw new ApiError({
          code: 'RATE_LIMITED',
          message: 'Too many reports are running',
          status: 429,
          details: { reason: 'TOO_MANY_RUNNING', scope: 'PERSON', max: MAX_RUNNING, retryAfterSeconds: 5 },
        });
      running.set(c.userId, busy + 1);
      try {
        const real = await recorded(req.params.code!);
        if (real) return nearestRun(real, (req.body ?? {}) as Partial<ReportRunRequest>).answer;
        return run(c, req.params.code!, req.body);
      } finally {
        running.set(c.userId, (running.get(c.userId) ?? 1) - 1);
      }
    })
    .on('GET', '/admin/reports', (req) => {
      const c = auth.tenantCaller(req);
      if (!viewerOf(c).perms.has('dashboard.template.manage'))
        throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403, details: { missing: ['dashboard.template.manage'] } });
      return MOCK_REPORTS.map((r) => settingsRow(c, r));
    })
    .on('PATCH', '/admin/reports/:code', (req) => {
      const c = auth.tenantCaller(req);
      if (!viewerOf(c).perms.has('dashboard.template.manage'))
        throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403, details: { missing: ['dashboard.template.manage'] } });
      const r = MOCK_REPORTS.find((x) => x.code === req.params.code);
      if (!r) throw notFound();
      const b = (req.body ?? {}) as ReportSettingsRequest;
      const s = settingsOf(c.tenantId, r.code);
      if (b.version !== s.version) throw new ApiError({ code: 'CONFLICT', message: 'Changed by someone else', status: 409, details: { currentVersion: s.version } });
      const keys = new Set(r.columns.map((x) => x.key));
      const bad = (b.defaultColumns ?? []).map((k, i) => [k, i] as const).filter(([k]) => !keys.has(k));
      if (bad.length) throw invalid(bad.map(([, i]) => ({ path: `defaultColumns.${i}`, code: 'NOT_IN_LIST', params: { list: 'columns' } })));
      const next = {
        hidden: b.hidden ?? s.hidden,
        defaultColumns: b.defaultColumns === undefined ? s.defaultColumns : b.defaultColumns,
        defaultPeriod: b.defaultPeriod === undefined ? s.defaultPeriod : b.defaultPeriod,
        version: s.version + 1,
      };
      const forTenant = settings.get(c.tenantId) ?? new Map();
      forTenant.set(r.code, next);
      settings.set(c.tenantId, forTenant);
      return settingsRow(c, r);
    });
}

/** `/insights/filter-options?for=REPORT&key=<code>`: the pickers of an open report (the figures mock routes it here). */
export async function reportFilterOptions(c: Caller, q: URLSearchParams) {
  const code = q.get('key') ?? '';
  const real = await recorded(code);
  if (real) return mockReportFilterOptions({ tenantId: c.tenantId, userId: c.userId, today: mockKpiViews(c.tenantId).today, surfaces: ['visit.record.view'] }, q, real.definition.pickers as FilterKind[]);
  const { r, v } = opened(c, code);
  const { today } = mockKpiViews(c.tenantId);
  return mockReportFilterOptions({ tenantId: c.tenantId, userId: c.userId, today, surfaces: r.viewKeys.filter((k) => v.perms.has(k)) }, q, PICKERS);
}

/** Forget the settings and runs (tests). */
export function resetReportsMock() {
  settings.clear();
  running.clear();
}
