/**
 * Presentation presets for the 33 standard reports: which dataset columns to show, report-specific
 * row filters, optional aggregated views, headline tiles (taken from the KPI engine where a KPI
 * exists, so reports and dashboards agree) and one chart.
 */
import type { Terminology, Workspace } from '@/types';
import { t as tr } from '@/i18n';
import type { ReportDef } from '@/data/reports';
import { REPORT_CATALOG } from '@/data/reports';
import type { DonutDatum, SeriesDef } from '@/components/charts';
import { SERIES, STATE_COLORS } from '@/components/charts';
import { dailyVisitSeries, type DateRangeISO, type KpiSnapshot } from '@/lib/kpi';
import { fmtMoneyCompact, fmtNumber, fmtPct } from '@/lib/format';
import { fmtShortDate, todayISO, daysBetween } from '@/lib/time';
import { statusLabel } from '@/lib/status';
import { liveView } from '@/lib/gps';
import type { ColumnDef, Row } from './datasets';
import { EXPENSE_TYPE_LABEL, entityStatusOrder } from './datasets';
import type { RangePreset } from './range';

export interface Tile {
  label: string;
  value: string;
  hint?: string;
}

export interface ChartSpec {
  kind: 'bar' | 'hbar' | 'stacked' | 'line' | 'donut';
  title: string;
  description?: string;
  data?: Record<string, unknown>[];
  xKey?: string;
  series?: SeriesDef[];
  money?: boolean;
  donut?: DonutDatum[];
  centerLabel?: string;
}

export interface PresetCtx {
  ws: Workspace;
  range: DateRangeISO;
  kpi: KpiSnapshot;
  term: Terminology;
  currency: string;
  employeeIds: Set<string> | null;
}

export interface ReportPreset {
  columns: string[];
  rowFilter?: (r: Row) => boolean;
  /** Aggregated output replacing the detail rows in the table. */
  view?: { columns: ColumnDef[]; build: (rows: Row[], ctx: PresetCtx) => Row[] };
  tiles: (rows: Row[], ctx: PresetCtx) => Tile[];
  chart?: (rows: Row[], ctx: PresetCtx) => ChartSpec | null;
  /** Ignores the date range (point-in-time snapshot). */
  snapshot?: boolean;
  defaultRange: RangePreset;
  statusKey?: string;
  sort?: { key: string; dir: 'asc' | 'desc' };
}

/* ------------------------------------------------------------------ helpers */
const n = (v: unknown) => (typeof v === 'number' && !Number.isNaN(v) ? v : Number(v) || 0);
const count = (rows: Row[], pred: (r: Row) => boolean) => rows.filter(pred).length;
const sumOf = (rows: Row[], key: string) => rows.reduce((s, r) => s + n(r[key]), 0);
const pctOf = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const C = (key: string, label: string, type: ColumnDef['type'] = 'text'): ColumnDef => ({ key, label, type });

function countByKey(rows: Row[], key: string): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = r[key] === '' || r[key] === null || r[key] === undefined ? '(blank)' : String(r[key]);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function sumByKey(rows: Row[], key: string, valueKey: string): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const k = r[key] === '' || r[key] === null || r[key] === undefined ? '(blank)' : String(r[key]);
    m.set(k, (m.get(k) ?? 0) + n(r[valueKey]));
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function hbarTop(title: string, pairs: [string, number][], label: string, top = 10, money = false): ChartSpec | null {
  if (!pairs.length) return null;
  return { kind: 'hbar', title, data: pairs.slice(0, top).map(([k, v]) => ({ name: k, value: Math.round(v * 10) / 10 })), xKey: 'name', series: [{ key: 'value', label }], money };
}

function barOf(title: string, pairs: [string, number][], label: string, money = false): ChartSpec | null {
  if (!pairs.length) return null;
  return { kind: 'bar', title, data: pairs.map(([k, v]) => ({ name: k, value: Math.round(v * 10) / 10 })), xKey: 'name', series: [{ key: 'value', label }], money };
}

/** State colours (reserved) for status donuts — always paired with labels in the legend. */
const STATE_OF: Record<string, string> = {
  PRESENT: STATE_COLORS.good,
  APPROVED: STATE_COLORS.good,
  VISITED: STATE_COLORS.good,
  COMPLETED: STATE_COLORS.good,
  CLOSED: STATE_COLORS.good,
  PAID: '#0d9488',
  LIVE: STATE_COLORS.good,
  LATE: STATE_COLORS.warning,
  PENDING: STATE_COLORS.warning,
  SUBMITTED: STATE_COLORS.info,
  RETURNED: STATE_COLORS.warning,
  STALE: STATE_COLORS.warning,
  HALF_DAY: STATE_COLORS.serious,
  IN_PROGRESS: STATE_COLORS.info,
  MISSED_PUNCH: STATE_COLORS.serious,
  ABSENT: STATE_COLORS.critical,
  REJECTED: STATE_COLORS.critical,
  MISSED: STATE_COLORS.critical,
  OFFLINE: '#64748b',
  ON_LEAVE: '#7c3aed',
};

function statusDonut(title: string, rows: Row[], key: string, centerLabel: string, valueKey?: string): ChartSpec | null {
  const pairs = valueKey ? sumByKey(rows, key, valueKey) : countByKey(rows, key);
  if (!pairs.length) return null;
  let i = 0;
  return {
    kind: 'donut',
    title,
    centerLabel,
    money: Boolean(valueKey),
    donut: pairs.map(([k, v]) => ({ key: k, label: statusLabel(k), value: Math.round(v), color: STATE_OF[k] ?? ['#94a3b8', '#cbd5e1', '#64748b', '#475569'][i++ % 4] })),
  };
}

function byDateStacked(title: string, rows: Row[], dateKey: string, statusKey: string, states: { key: string; label: string; color: string }[]): ChartSpec | null {
  const dates = [...new Set(rows.map((r) => String(r[dateKey]).slice(0, 10)))].sort();
  if (dates.length < 2) return null;
  const data = dates.map((d) => {
    const row: Record<string, unknown> = { date: fmtShortDate(d) };
    for (const s of states) row[s.key] = rows.filter((r) => String(r[dateKey]).slice(0, 10) === d && r[statusKey] === s.key).length;
    return row;
  });
  return { kind: 'stacked', title, data, xKey: 'date', series: states.map((s) => ({ key: s.key, label: s.label, color: s.color })) };
}

function perEmployee(rows: Row[]): Map<string, Row[]> {
  const m = new Map<string, Row[]>();
  for (const r of rows) {
    const k = String(r._emp ?? '');
    const g = m.get(k);
    if (g) g.push(r);
    else m.set(k, [r]);
  }
  return m;
}

function recordStatusLabel(ws: Workspace, entityKey: string, status: string) {
  return entityStatusOrder(ws, entityKey).find((s) => s.key === status)?.label ?? statusLabel(status);
}

function isFinalState(ws: Workspace, entityKey: string, status: string) {
  return Boolean(entityStatusOrder(ws, entityKey).find((s) => s.key === status)?.isFinal);
}

/* ------------------------------------------------------------------ presets */
const ATT_STATES = [
  { key: 'PRESENT', label: 'Present', color: STATE_COLORS.good },
  { key: 'LATE', label: 'Late', color: STATE_COLORS.warning },
  { key: 'HALF_DAY', label: 'Half day', color: STATE_COLORS.serious },
  { key: 'ABSENT', label: 'Absent', color: STATE_COLORS.critical },
  { key: 'ON_LEAVE', label: 'On leave', color: '#7c3aed' },
];

export const PRESETS: Record<string, ReportPreset> = {
  'RPT-01': {
    columns: ['date', 'employee', 'territory', 'shift', 'status', 'checkIn', 'checkOut', 'workMinutes', 'selfie', 'geofenceOk', 'punchDistanceM'],
    defaultRange: 'today',
    statusKey: 'status',
    sort: { key: 'date', dir: 'desc' },
    tiles: (rows, { kpi, range }) =>
      range.from === range.to && range.to === todayISO()
        ? [
            { label: 'Present', value: fmtNumber(kpi.today.present), hint: `${kpi.today.checkedIn} still checked in` },
            { label: 'Late', value: fmtNumber(kpi.today.late) },
            { label: 'Half day', value: fmtNumber(kpi.today.halfDay) },
            { label: 'Absent', value: fmtNumber(kpi.today.absent) },
            { label: 'On leave', value: fmtNumber(kpi.today.onLeave) },
            { label: 'Not marked', value: fmtNumber(kpi.today.notMarked) },
          ]
        : [
            { label: 'Attendance %', value: fmtPct(kpi.attendancePct, 1), hint: 'Working days only (KPI engine)' },
            { label: 'Records', value: fmtNumber(rows.length) },
            { label: 'Selfie verified', value: fmtPct(pctOf(count(rows, (r) => r.selfie === true), count(rows, (r) => r.selfie !== null))) },
            { label: 'Outside geofence', value: fmtNumber(count(rows, (r) => r.geofenceOk === false)) },
          ],
    chart: (rows) => byDateStacked('Daily attendance mix', rows, 'date', 'status', ATT_STATES) ?? statusDonut('Attendance status', rows, 'status', 'records'),
  },
  'RPT-02': {
    columns: ['date', 'employee', 'shift', 'status', 'checkIn', 'lateMinutes', 'checkOut', 'earlyMinutes', 'workMinutes'],
    rowFilter: (r) => r.status === 'LATE' || r.status === 'HALF_DAY' || n(r.lateMinutes) > 0 || n(r.earlyMinutes) > 0,
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'lateMinutes', dir: 'desc' },
    tiles: (rows) => {
      const late = rows.filter((r) => n(r.lateMinutes) > 0);
      return [
        { label: 'Late arrivals', value: fmtNumber(late.length) },
        { label: 'Early exits', value: fmtNumber(count(rows, (r) => n(r.earlyMinutes) > 0)) },
        { label: 'Half days', value: fmtNumber(count(rows, (r) => r.status === 'HALF_DAY')) },
        { label: 'Avg. minutes late', value: late.length ? fmtNumber(Math.round(sumOf(late, 'lateMinutes') / late.length)) : '—' },
      ];
    },
    chart: (rows) => hbarTop(tr('p10.term.lateBy'), countByKey(rows.filter((r) => n(r.lateMinutes) > 0), 'employee'), 'Late arrivals'),
  },
  'RPT-03': {
    columns: [],
    defaultRange: 'mtd',
    view: {
      columns: [C('employee', 'Employee'), C('present', 'Present', 'number'), C('late', 'Late', 'number'), C('halfDay', 'Half day', 'number'), C('absent', 'Absent', 'number'), C('onLeave', 'Leave', 'number'), C('weeklyOff', 'Weekly off', 'number'), C('holiday', 'Holiday', 'number'), C('missedPunch', 'Missed punch', 'number'), C('attendancePct', 'Attendance', 'percent')],
      build: (rows) =>
        [...perEmployee(rows).entries()].map(([emp, rs]) => {
          const c = (s: string) => rs.filter((r) => r.status === s).length;
          const working = rs.filter((r) => !['WEEKLY_OFF', 'HOLIDAY', 'ON_LEAVE'].includes(String(r.status))).length;
          const attended = c('PRESENT') + c('LATE') + c('HALF_DAY') * 0.5;
          return { _id: emp, _emp: emp, employee: rs[0].employee, present: c('PRESENT'), late: c('LATE'), halfDay: c('HALF_DAY'), absent: c('ABSENT'), onLeave: c('ON_LEAVE'), weeklyOff: c('WEEKLY_OFF'), holiday: c('HOLIDAY'), missedPunch: c('MISSED_PUNCH'), attendancePct: pctOf(attended, working) };
        }),
    },
    tiles: (rows, { kpi }) => [
      { label: 'Attendance %', value: fmtPct(kpi.attendancePct, 1), hint: 'KPI engine · working days' },
      { label: tr('p10.term.People'), value: fmtNumber(new Set(rows.map((r) => r._emp)).size) },
      { label: 'Absent days', value: fmtNumber(count(rows, (r) => r.status === 'ABSENT')) },
      { label: 'Leave days', value: fmtNumber(count(rows, (r) => r.status === 'ON_LEAVE')) },
    ],
    chart: (rows) => byDateStacked('Attendance by day', rows, 'date', 'status', ATT_STATES),
  },
  'RPT-04': {
    columns: ['appliedAt', 'employee', 'leaveType', 'from', 'to', 'days', 'halfDay', 'reason', 'status', 'balance'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'appliedAt', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Requests', value: fmtNumber(rows.length) },
      { label: 'Approved days', value: fmtNumber(sumOf(rows.filter((r) => r.status === 'APPROVED'), 'days')) },
      { label: 'Pending', value: fmtNumber(count(rows, (r) => r.status === 'PENDING')) },
      { label: 'Rejected', value: fmtNumber(count(rows, (r) => r.status === 'REJECTED')) },
    ],
    chart: (rows) => barOf('Leave days by type', sumByKey(rows.filter((r) => r.status !== 'REJECTED' && r.status !== 'CANCELLED'), 'leaveType', 'days'), 'Days'),
  },
  'RPT-05': {
    columns: ['appliedAt', 'employee', 'date', 'punchType', 'requestedIn', 'requestedOut', 'reason', 'daysAfter', 'status'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'appliedAt', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Requests', value: fmtNumber(rows.length) },
      { label: 'Pending', value: fmtNumber(count(rows, (r) => r.status === 'PENDING')) },
      { label: 'Approved', value: fmtNumber(count(rows, (r) => r.status === 'APPROVED')) },
      { label: 'Avg. days to request', value: rows.length ? (sumOf(rows, 'daysAfter') / rows.length).toFixed(1) : '—' },
    ],
    chart: (rows) => statusDonut('Corrections by status', rows, 'status', 'requests'),
  },
  'RPT-06': {
    columns: ['date', 'employee', 'plan', 'customer', 'class', 'sequence', 'window', 'priority', 'status', 'outcome'],
    defaultRange: '7d',
    statusKey: 'status',
    sort: { key: 'date', dir: 'desc' },
    tiles: (_rows, { kpi }) => [
      { label: 'Planned stops', value: fmtNumber(kpi.plannedStops) },
      { label: 'Visited', value: fmtNumber(kpi.visitedStops) },
      { label: 'Missed / skipped', value: fmtNumber(kpi.missedStops) },
      { label: 'Still pending', value: fmtNumber(kpi.pendingStops) },
      { label: 'Adherence', value: fmtPct(kpi.beatAdherencePct, 1), hint: 'Visited ÷ due stops (KPI engine)' },
    ],
    chart: (_rows, { ws, range, employeeIds, term }) => {
      const s = dailyVisitSeries(ws, { employeeIds }, range);
      if (s.length < 2) return null;
      return {
        kind: 'line',
        title: `Planned stops vs completed ${term.visits.toLowerCase()}`,
        data: s.map((p) => ({ date: fmtShortDate(p.date), planned: p.planned, completed: p.completed })),
        xKey: 'date',
        series: [
          { key: 'planned', label: 'Planned stops' },
          { key: 'completed', label: `Completed ${term.visits.toLowerCase()}` },
        ],
      };
    },
  },
  'RPT-07': {
    columns: ['code', 'name', 'employee', 'period', 'startDate', 'endDate', 'status', 'stops', 'visited', 'adherencePct', 'submittedAt', 'approvedAt'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'startDate', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Plans', value: fmtNumber(rows.length) },
      { label: 'Awaiting approval', value: fmtNumber(count(rows, (r) => r.status === 'SUBMITTED')) },
      { label: 'Approved / running', value: fmtNumber(count(rows, (r) => ['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(String(r.status)))) },
      { label: 'Rejected', value: fmtNumber(count(rows, (r) => r.status === 'REJECTED')) },
      { label: 'Drafts', value: fmtNumber(count(rows, (r) => r.status === 'DRAFT')) },
    ],
    chart: (rows) => statusDonut('Plans by status', rows, 'status', 'plans'),
  },
  'RPT-08': {
    columns: [],
    defaultRange: '7d',
    view: {
      columns: [C('employee', 'Employee'), C('completed', 'Completed', 'number'), C('missed', 'Missed', 'number'), C('unplanned', 'Unplanned', 'number'), C('avgDuration', 'Avg. duration', 'duration'), C('productivePct', 'Productive', 'percent'), C('flagged', 'Flagged', 'number'), C('orderValue', 'Order value', 'money')],
      build: (rows) =>
        [...perEmployee(rows).entries()].map(([emp, rs]) => {
          const done = rs.filter((r) => r.status === 'COMPLETED');
          return {
            _id: emp,
            _emp: emp,
            employee: rs[0].employee,
            completed: done.length,
            missed: count(rs, (r) => r.status === 'MISSED'),
            unplanned: count(rs, (r) => r.planned === false),
            avgDuration: done.length ? Math.round(sumOf(done, 'durationMin') / done.length) : null,
            productivePct: pctOf(count(done, (r) => r.productive === true), done.length),
            flagged: count(rs, (r) => r.flagged === true),
            orderValue: sumOf(rs, 'orderValue'),
          };
        }),
    },
    tiles: (_rows, { kpi, term }) => [
      { label: `Completed ${term.visits.toLowerCase()}`, value: fmtNumber(kpi.completedVisits) },
      { label: 'Productive', value: fmtPct(kpi.productivePct, 1) },
      { label: 'Avg. duration', value: `${kpi.avgVisitMin} min` },
      { label: 'Unplanned', value: fmtNumber(kpi.unplannedVisits) },
      { label: 'Flagged', value: fmtNumber(kpi.flaggedVisits) },
    ],
    chart: (rows) => hbarTop(tr('p10.term.completedBy'), countByKey(rows.filter((r) => r.status === 'COMPLETED'), 'employee'), 'Completed'),
  },
  'RPT-09': {
    columns: ['date', 'employee', 'customer', 'class', 'planned', 'missedReason'],
    rowFilter: (r) => r.status === 'MISSED',
    defaultRange: '30d',
    sort: { key: 'date', dir: 'desc' },
    tiles: (rows, { kpi }) => {
      const top = countByKey(rows, 'missedReason')[0];
      return [
        { label: tr('p10.term.missedVisits'), value: fmtNumber(rows.length) },
        { label: 'Missed / skipped stops', value: fmtNumber(kpi.missedStops), hint: tr('p10.term.fromBeatPlans') },
        { label: 'Top reason', value: top ? top[0] : '—', hint: top ? `${top[1]} times` : undefined },
        { label: 'Class A missed', value: fmtNumber(count(rows, (r) => r.class === 'A')) },
      ];
    },
    chart: (rows) => hbarTop(tr('p10.term.missedByReason'), countByKey(rows, 'missedReason'), 'Missed'),
  },
  'RPT-10': {
    columns: ['date', 'employee', 'customer', 'planned', 'status', 'distanceM', 'withinRadius', 'flagged', 'flagReason', 'mockLocation'],
    rowFilter: (r) => r.planned === false || r.flagged === true || r.withinRadius === false || r.mockLocation === true,
    defaultRange: '30d',
    sort: { key: 'date', dir: 'desc' },
    tiles: (rows, { kpi }) => [
      { label: 'Unplanned', value: fmtNumber(kpi.unplannedVisits), hint: 'KPI engine' },
      { label: 'Flagged', value: fmtNumber(kpi.flaggedVisits) },
      { label: 'Outside radius', value: fmtNumber(count(rows, (r) => r.withinRadius === false)) },
      { label: 'Mock location', value: fmtNumber(count(rows, (r) => r.mockLocation === true)) },
    ],
    chart: (rows) => {
      const emps = countByKey(rows, 'employee').slice(0, 10).map(([e]) => e);
      if (!emps.length) return null;
      return {
        kind: 'stacked',
        title: tr('p10.term.exceptionsBy'),
        data: emps.map((e) => ({ name: e, unplanned: count(rows, (r) => r.employee === e && r.planned === false), radius: count(rows, (r) => r.employee === e && r.planned !== false) })),
        xKey: 'name',
        series: [
          { key: 'unplanned', label: 'Unplanned' },
          { key: 'radius', label: 'Planned but flagged' },
        ],
      };
    },
  },
  'RPT-11': {
    columns: ['code', 'name', 'class', 'territory', 'owner', 'visitsInRange', 'norm', 'compliant', 'daysSinceVisit'],
    rowFilter: (r) => r.status === 'ACTIVE',
    defaultRange: '30d',
    sort: { key: 'daysSinceVisit', dir: 'desc' },
    tiles: (_rows, { kpi, term }) => [
      { label: `${term.customers} in scope`, value: fmtNumber(kpi.customersInScope) },
      { label: 'Visited in period', value: fmtNumber(kpi.customersVisited) },
      { label: 'Coverage', value: fmtPct(kpi.coveragePct, 1) },
      { label: 'Frequency compliance', value: fmtPct(kpi.frequencyCompliancePct, 1), hint: tr('p10.term.classNorms') },
    ],
    chart: (rows) => ({
      kind: 'stacked',
      title: 'Frequency compliance by class',
      data: ['A', 'B', 'C'].map((cl) => ({ name: `Class ${cl}`, ok: count(rows, (r) => r.class === cl && r.compliant === true), below: count(rows, (r) => r.class === cl && r.compliant === false) })),
      xKey: 'name',
      series: [
        { key: 'ok', label: 'Meets norm' },
        { key: 'below', label: 'Below norm' },
      ],
    }),
  },
  'RPT-12': {
    columns: ['code', 'name', 'type', 'source', 'status', 'owner', 'createdAt', 'duplicate', 'verificationNote'],
    rowFilter: (r) => r.source === 'Mobile' || r.status === 'PENDING_VERIFICATION' || r.status === 'REJECTED',
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'createdAt', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Onboarded from field', value: fmtNumber(count(rows, (r) => r.source === 'Mobile')) },
      { label: 'Pending verification', value: fmtNumber(count(rows, (r) => r.status === 'PENDING_VERIFICATION')) },
      { label: 'Rejected', value: fmtNumber(count(rows, (r) => r.status === 'REJECTED')) },
      { label: 'Possible duplicates', value: fmtNumber(count(rows, (r) => r.duplicate === true)) },
    ],
    chart: (rows) => statusDonut('Onboarding status', rows, 'status', 'records'),
  },
  'RPT-13': {
    columns: ['date', 'employee', 'checkIn', 'checkOut', 'points', 'droppedPoints', 'rawKm', 'filteredKm'],
    defaultRange: '7d',
    sort: { key: 'date', dir: 'desc' },
    tiles: (rows) => {
      const km = sumOf(rows, 'filteredKm');
      const raw = sumOf(rows, 'rawKm');
      return [
        { label: 'Filtered distance', value: `${fmtNumber(Math.round(km))} km` },
        { label: 'Avg. per working day', value: rows.length ? `${(km / rows.length).toFixed(1)} km` : '—' },
        { label: 'Removed by filter', value: `${fmtNumber(Math.round(raw - km))} km`, hint: `${fmtNumber(sumOf(rows, 'droppedPoints'))} jump / low-accuracy points dropped` },
        { label: tr('p10.term.personDays'), value: fmtNumber(rows.length) },
      ];
    },
    chart: (rows) => {
      const dates = [...new Set(rows.map((r) => String(r.date)))].sort();
      if (dates.length < 2) return hbarTop(tr('p10.term.kmBy'), sumByKey(rows, 'employee', 'filteredKm'), 'km');
      return { kind: 'bar', title: 'Filtered distance per day (km)', data: dates.map((d) => ({ date: fmtShortDate(d), km: Math.round(sumOf(rows.filter((r) => r.date === d), 'filteredKm')) })), xKey: 'date', series: [{ key: 'km', label: 'Filtered km' }] };
    },
  },
  'RPT-14': {
    columns: [],
    defaultRange: '7d',
    view: {
      columns: [C('employee', 'Employee'), C('freshness', 'Current freshness', 'status'), C('lastPing', 'Last ping', 'datetime'), C('battery', 'Battery %', 'number'), C('gpsEnabled', 'GPS on', 'boolean'), C('mock', 'Mock location', 'boolean'), C('daysTracked', 'Days tracked', 'number'), C('avgPoints', 'Avg. points / day', 'number'), C('dropRate', 'Dropped points', 'percent')],
      build: (rows, { ws, employeeIds }) => {
        const by = perEmployee(rows);
        return ws.live
          .filter((l) => !employeeIds || employeeIds.has(l.employeeId))
          .map((l) => {
            const lv = liveView(l);
            const rs = by.get(l.employeeId) ?? [];
            const pts = sumOf(rs, 'points');
            return {
              _id: l.employeeId,
              _emp: l.employeeId,
              employee: ws.employees.find((e) => e.id === l.employeeId)?.fullName ?? '—',
              freshness: lv.displayStatus,
              lastPing: lv.displayStatus === 'NOT_TRACKING' ? '' : lv.lastPingAt,
              battery: lv.battery,
              gpsEnabled: lv.gpsEnabled,
              mock: lv.mockDetected || rs.some((r) => r.mockDetected === true),
              daysTracked: rs.length,
              avgPoints: rs.length ? Math.round(pts / rs.length) : 0,
              dropRate: pctOf(sumOf(rs, 'droppedPoints'), pts),
            };
          });
      },
    },
    tiles: (_rows, { kpi }) => [
      { label: 'Live', value: fmtNumber(kpi.live), hint: 'Ping ≤ 5 min' },
      { label: 'Stale', value: fmtNumber(kpi.stale), hint: '5–60 min' },
      { label: 'Offline', value: fmtNumber(kpi.offline), hint: '> 60 min' },
      { label: 'Not tracking', value: fmtNumber(kpi.notTracking) },
    ],
    chart: (_rows, { kpi }) => ({
      kind: 'donut',
      title: 'Location freshness now',
      centerLabel: 'devices',
      donut: [
        { key: 'LIVE', label: 'Live', value: kpi.live, color: STATE_COLORS.good },
        { key: 'STALE', label: 'Stale', value: kpi.stale, color: STATE_COLORS.warning },
        { key: 'OFFLINE', label: 'Offline', value: kpi.offline, color: '#64748b' },
        { key: 'NOT_TRACKING', label: 'Not tracking', value: kpi.notTracking, color: '#cbd5e1' },
      ],
    }),
  },
  'RPT-15': {
    columns: ['at', 'employee', 'type', 'targetType', 'target'],
    defaultRange: '7d',
    statusKey: 'type',
    sort: { key: 'at', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Events', value: fmtNumber(rows.length) },
      { label: 'Enter', value: fmtNumber(count(rows, (r) => r.type === 'ENTER')) },
      { label: 'Exit', value: fmtNumber(count(rows, (r) => r.type === 'EXIT')) },
      { label: tr('p10.term.People'), value: fmtNumber(new Set(rows.map((r) => r._emp)).size) },
    ],
    chart: (rows) => byDateStacked('Geofence events per day', rows, 'date', 'type', [
      { key: 'ENTER', label: 'Enter', color: SERIES[0] },
      { key: 'EXIT', label: 'Exit', color: SERIES[1] },
    ]) ?? barOf('Events by target type', countByKey(rows, 'targetType'), 'Events'),
  },
  'RPT-16': {
    columns: ['code', 'title', 'category', 'assignee', 'priority', 'status', 'dueDate', 'ageDays', 'overdue'],
    defaultRange: '30d',
    snapshot: true,
    statusKey: 'status',
    sort: { key: 'ageDays', dir: 'desc' },
    tiles: (rows, { kpi }) => {
      const open = rows.filter((r) => r.status !== 'CLOSED');
      return [
        { label: 'Open', value: fmtNumber(kpi.tasksOpen), hint: 'KPI engine' },
        { label: 'Overdue', value: fmtNumber(kpi.tasksOverdue) },
        { label: 'Awaiting review', value: fmtNumber(count(rows, (r) => r.status === 'SUBMITTED')) },
        { label: 'Avg. age of open', value: open.length ? `${(sumOf(open, 'ageDays') / open.length).toFixed(1)} d` : '—' },
      ];
    },
    chart: (rows) => {
      const open = rows.filter((r) => r.status !== 'CLOSED');
      const buckets: [string, (d: number) => boolean][] = [
        ['0–2 days', (d) => d <= 2],
        ['3–7 days', (d) => d >= 3 && d <= 7],
        ['8–14 days', (d) => d >= 8 && d <= 14],
        ['15+ days', (d) => d >= 15],
      ];
      return barOf(tr('p10.term.openTasksByAge'), buckets.map(([l, f]) => [l, count(open, (r) => f(n(r.ageDays)))] as [string, number]), tr('p10.term.openTasks'));
    },
  },
  'RPT-17': {
    columns: ['code', 'title', 'assignee', 'priority', 'status', 'dueDate', 'overdueDays', 'linked'],
    rowFilter: (r) => r.overdue === true,
    defaultRange: '30d',
    snapshot: true,
    sort: { key: 'overdueDays', dir: 'desc' },
    tiles: (rows, { kpi }) => [
      { label: 'Overdue', value: fmtNumber(kpi.tasksOverdue), hint: 'KPI engine' },
      { label: 'Urgent / high', value: fmtNumber(count(rows, (r) => r.priority === 'URGENT' || r.priority === 'HIGH')) },
      { label: 'Avg. days overdue', value: rows.length ? (sumOf(rows, 'overdueDays') / rows.length).toFixed(1) : '—' },
      { label: 'People affected', value: fmtNumber(new Set(rows.map((r) => r._emp)).size) },
    ],
    chart: (rows) => hbarTop(tr('p10.term.overdueByAssignee'), countByKey(rows, 'assignee'), 'Overdue'),
  },
  'RPT-18': {
    columns: ['claimNo', 'employee', 'title', 'periodFrom', 'periodTo', 'items', 'total', 'violations', 'status', 'submittedAt', 'paidAt'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'submittedAt', dir: 'desc' },
    tiles: (rows, { kpi, currency }) => [
      { label: 'Claimed in period', value: fmtMoneyCompact(kpi.claimsSubmittedValue, currency), hint: 'KPI engine' },
      { label: 'Approved / paid (all time)', value: fmtMoneyCompact(kpi.claimsApprovedValue, currency) },
      { label: 'Pending approval', value: fmtNumber(kpi.claimsPending) },
      { label: 'Claims listed', value: fmtNumber(rows.length) },
    ],
    chart: (rows) => statusDonut('Claim value by status', rows, 'status', 'claimed', 'total'),
  },
  'RPT-19': {
    columns: ['claimNo', 'employee', 'date', 'type', 'amount', 'limit', 'claimedKm', 'gpsKm', 'kmGap', 'receipt', 'violationNote'],
    rowFilter: (r) => r.violation === true || (r.receipt === false && n(r.amount) > 0 && r.type !== EXPENSE_TYPE_LABEL.DA) || n(r.kmGap) > 2,
    defaultRange: '30d',
    sort: { key: 'amount', dir: 'desc' },
    tiles: (rows, { currency, kpi }) => [
      { label: 'Flagged items', value: fmtNumber(count(rows, (r) => r.violation === true)), hint: `${kpi.policyViolations} across all claims (KPI engine)` },
      { label: 'Amount flagged', value: fmtMoneyCompact(sumOf(rows.filter((r) => r.violation === true), 'amount'), currency) },
      { label: 'Missing receipts', value: fmtNumber(count(rows, (r) => r.receipt === false)) },
      { label: 'GPS km mismatch', value: fmtNumber(count(rows, (r) => n(r.kmGap) > 2)), hint: 'Claimed − GPS > 2 km' },
    ],
    chart: (rows) => hbarTop('Exceptions by expense type', countByKey(rows, 'type'), 'Items'),
  },
  'RPT-20': {
    columns: ['code', 'type', 'requester', 'amount', 'status', 'createdAt', 'resolvedAt', 'turnaroundHours', 'levels', 'currentLevel', 'slaBreached', 'escalated'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'createdAt', dir: 'desc' },
    tiles: (rows) => {
      const done = rows.filter((r) => r.turnaroundHours !== null && r.turnaroundHours !== undefined);
      return [
        { label: 'Requests', value: fmtNumber(rows.length) },
        { label: 'Pending', value: fmtNumber(count(rows, (r) => r.status === 'PENDING')) },
        { label: 'Avg. turnaround', value: done.length ? `${(sumOf(done, 'turnaroundHours') / done.length).toFixed(1)} h` : '—' },
        { label: 'SLA breached', value: fmtPct(pctOf(count(rows, (r) => r.slaBreached === true), rows.length), 1) },
        { label: 'Escalated', value: fmtNumber(count(rows, (r) => r.escalated === true)) },
      ];
    },
    chart: (rows) => {
      const types = countByKey(rows, 'type').map(([t]) => t);
      const pairs = types
        .map((t) => {
          const rs = rows.filter((r) => r.type === t && r.turnaroundHours !== null && r.turnaroundHours !== undefined);
          return [t, rs.length ? sumOf(rs, 'turnaroundHours') / rs.length : 0] as [string, number];
        })
        .filter(([, v]) => v > 0);
      return hbarTop('Average turnaround by request type (hours)', pairs, 'Hours');
    },
  },
  'RPT-21': {
    columns: ['employee', 'designation', 'plannedStops', 'visitedStops', 'adherencePct', 'completedVisits', 'productivePct', 'attendancePct', 'tasksOverdue', 'orderValue', 'targetPct', 'score'],
    defaultRange: '30d',
    sort: { key: 'score', dir: 'desc' },
    tiles: (rows) => {
      const top = [...rows].sort((a, b) => n(b.score) - n(a.score))[0];
      return [
        { label: 'Average score', value: rows.length ? fmtNumber(Math.round(sumOf(rows, 'score') / rows.length)) : '—', hint: tr('p10.term.scoreWeights') },
        { label: 'Top performer', value: top ? String(top.employee) : '—', hint: top ? `Score ${top.score}` : undefined },
        { label: 'Below 60', value: fmtNumber(count(rows, (r) => n(r.score) < 60)) },
        { label: tr('p10.term.peopleScored'), value: fmtNumber(rows.length) },
      ];
    },
    chart: (rows) => hbarTop('Productivity score', rows.map((r) => [String(r.employee), n(r.score)] as [string, number]).sort((a, b) => b[1] - a[1]), 'Score', 12),
  },

  /* ---------------- industry reports ---------------- */
  'RPT-30': {
    columns: [],
    defaultRange: '30d',
    view: {
      columns: [C('employee', 'Employee'), C('outlets', 'Outlets owned', 'number'), C('visited', 'Outlets visited', 'number'), C('coveragePct', 'Coverage', 'percent'), C('calls', 'Calls', 'number'), C('productive', 'Productive calls', 'number'), C('productivePct', 'Productive %', 'percent'), C('orderValue', 'Order value', 'money')],
      build: (rows, { ws, employeeIds }) => {
        const by = perEmployee(rows);
        return ws.employees
          .filter((e) => e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && (!employeeIds || employeeIds.has(e.id)))
          .map((e) => {
            const rs = by.get(e.id) ?? [];
            const done = rs.filter((r) => r.status === 'COMPLETED');
            const owned = ws.customers.filter((c) => c.ownerUserId === e.id && c.status === 'ACTIVE');
            const visited = new Set(done.map((r) => r.customer)).size;
            return { _id: e.id, _emp: e.id, employee: e.fullName, outlets: owned.length, visited, coveragePct: pctOf(visited, owned.length), calls: done.length, productive: count(done, (r) => r.productive === true), productivePct: pctOf(count(done, (r) => r.productive === true), done.length), orderValue: sumOf(done, 'orderValue') };
          })
          .filter((r) => r.outlets > 0 || r.calls > 0);
      },
    },
    tiles: (_rows, { kpi, currency }) => [
      { label: tr('p10.term.customerCoverage'), value: fmtPct(kpi.coveragePct, 1), hint: `${kpi.customersVisited} of ${kpi.customersInScope}` },
      { label: 'Productive calls', value: fmtPct(kpi.productivePct, 1) },
      { label: 'Calls made', value: fmtNumber(kpi.completedVisits) },
      { label: 'Order value', value: fmtMoneyCompact(kpi.orderValue, currency) },
    ],
    chart: (rows) => {
      const done = rows.filter((r) => r.status === 'COMPLETED');
      const emps = countByKey(done, 'employee').slice(0, 10).map(([e]) => e);
      if (!emps.length) return null;
      return {
        kind: 'stacked',
        title: 'Productive vs non-productive calls',
        data: emps.map((e) => ({ name: e, productive: count(done, (r) => r.employee === e && r.productive === true), other: count(done, (r) => r.employee === e && r.productive !== true) })),
        xKey: 'name',
        series: [
          { key: 'productive', label: 'Productive' },
          { key: 'other', label: 'Non-productive' },
        ],
      };
    },
  },
  'RPT-31': {
    columns: ['order_no', 'outlet', 'order_date', 'lines', 'order_value', 'payment_mode', 'status', 'owner'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'order_date', dir: 'desc' },
    tiles: (rows, { currency }) => [
      { label: 'Orders', value: fmtNumber(rows.length) },
      { label: 'Order value', value: fmtMoneyCompact(sumOf(rows, 'order_value'), currency) },
      { label: 'Avg. order', value: rows.length ? fmtMoneyCompact(sumOf(rows, 'order_value') / rows.length, currency) : '—' },
      { label: tr('p10.term.customersOrdering'), value: fmtNumber(new Set(rows.map((r) => r.outlet)).size) },
    ],
    chart: (rows, { ws }) => barOf('Order value by status', sumByKey(rows, 'status', 'order_value').map(([k, v]) => [recordStatusLabel(ws, 'order', k), v] as [string, number]), 'Value', true),
  },
  'RPT-32': {
    columns: ['outlet', 'audit_date', 'facings', 'stock_status', 'competitor_brand', 'competitor_activity', 'owner'],
    defaultRange: '30d',
    sort: { key: 'audit_date', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Audits', value: fmtNumber(rows.length) },
      { label: 'Out of stock', value: fmtPct(pctOf(count(rows, (r) => r.stock_status === 'Out of stock'), rows.length), 1) },
      { label: 'Avg. facings', value: rows.length ? (sumOf(rows, 'facings') / rows.length).toFixed(1) : '—' },
      { label: 'Competitor activity seen', value: fmtNumber(count(rows, (r) => Boolean(r.competitor_brand) || Boolean(r.competitor_activity))) },
    ],
    chart: (rows) => {
      const pairs = countByKey(rows, 'stock_status');
      if (!pairs.length) return null;
      const col: Record<string, string> = { 'In stock': STATE_COLORS.good, 'Low stock': STATE_COLORS.warning, 'Out of stock': STATE_COLORS.critical };
      return { kind: 'donut', title: tr('p10.term.stockAt'), centerLabel: 'audits', donut: pairs.map(([k, v]) => ({ key: k, label: k, value: v, color: col[k] ?? '#94a3b8' })) };
    },
  },
  'RPT-33': {
    columns: [],
    defaultRange: 'mtd',
    view: {
      columns: [C('employee', 'Employee'), C('workingDays', 'Field days', 'number'), C('calls', 'Calls', 'number'), C('callAvg', 'Call average', 'number'), C('aCalls', 'A-class calls', 'number'), C('bCalls', 'B-class calls', 'number'), C('cCalls', 'C-class calls', 'number'), C('missed', 'Missed', 'number')],
      build: (rows, { ws, range, employeeIds }) => {
        const by = perEmployee(rows);
        return ws.employees
          .filter((e) => e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && (!employeeIds || employeeIds.has(e.id)))
          .map((e) => {
            const rs = (by.get(e.id) ?? []).filter((r) => r.status === 'COMPLETED');
            const days = ws.attendance.filter((a) => a.employeeId === e.id && a.date >= range.from && a.date <= range.to && ['PRESENT', 'LATE', 'HALF_DAY'].includes(a.status)).length;
            return {
              _id: e.id,
              _emp: e.id,
              employee: e.fullName,
              workingDays: days,
              calls: rs.length,
              callAvg: days ? Math.round((rs.length / days) * 10) / 10 : 0,
              aCalls: count(rs, (r) => r.class === 'A'),
              bCalls: count(rs, (r) => r.class === 'B'),
              cCalls: count(rs, (r) => r.class === 'C'),
              missed: count(by.get(e.id) ?? [], (r) => r.status === 'MISSED'),
            };
          })
          .filter((r) => r.calls > 0 || r.workingDays > 0);
      },
    },
    tiles: (rows, { kpi, ws, range, employeeIds }) => {
      const days = ws.attendance.filter((a) => (!employeeIds || employeeIds.has(a.employeeId)) && a.date >= range.from && a.date <= range.to && ['PRESENT', 'LATE', 'HALF_DAY'].includes(a.status)).length;
      return [
        { label: 'Call average', value: days ? (kpi.completedVisits / days).toFixed(1) : '—', hint: 'Calls ÷ field days' },
        { label: 'Calls', value: fmtNumber(kpi.completedVisits) },
        { label: 'Coverage', value: fmtPct(kpi.coveragePct, 1) },
        { label: 'Class-wise frequency', value: fmtPct(kpi.frequencyCompliancePct, 1), hint: 'A/B/C call norms (KPI engine)' },
        { label: 'Missed calls', value: fmtNumber(count(rows, (r) => r.status === 'MISSED')) },
      ];
    },
    chart: (rows, { ws, range, employeeIds }) => {
      const days = Math.max(1, daysBetween(range.from, range.to) + 1);
      const done = rows.filter((r) => r.status === 'COMPLETED');
      const custs = ws.customers.filter((c) => c.status === 'ACTIVE' && (!employeeIds || (c.ownerUserId && employeeIds.has(c.ownerUserId))));
      const visitsBy = new Map<string, number>();
      for (const r of done) visitsBy.set(String(r.customer), (visitsBy.get(String(r.customer)) ?? 0) + 1);
      return {
        kind: 'stacked',
        title: 'Class-wise call norm compliance',
        data: (['A', 'B', 'C'] as const).map((cl) => {
          const list = custs.filter((c) => c.category === cl);
          const norm = Math.max(1, Math.round((ws.visitNorms[cl] * days) / 30));
          const ok = list.filter((c) => (visitsBy.get(c.name) ?? 0) >= norm).length;
          return { name: `Class ${cl} (norm ${norm})`, ok, below: list.length - ok };
        }),
        xKey: 'name',
        series: [
          { key: 'ok', label: 'Meets norm' },
          { key: 'below', label: 'Below norm' },
        ],
      };
    },
  },
  'RPT-34': {
    columns: ['doctor', 'product', 'batch_no', 'quantity', 'issue_date', 'status', 'owner'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'issue_date', dir: 'desc' },
    tiles: (rows, { ws }) => [
      { label: 'Issues', value: fmtNumber(rows.length) },
      { label: 'Units distributed', value: fmtNumber(sumOf(rows, 'quantity')) },
      { label: 'Doctors covered', value: fmtNumber(new Set(rows.map((r) => r.doctor)).size) },
      { label: 'Acknowledged', value: fmtPct(pctOf(count(rows, (r) => isFinalState(ws, 'sample_issue', String(r.status))), rows.length), 1), hint: 'Reached final workflow state' },
    ],
    chart: (rows) => hbarTop('Units distributed by product', sumByKey(rows, 'product', 'quantity'), 'Units'),
  },
  'RPT-35': {
    columns: ['date', 'employee', 'jointWith', 'customer', 'class', 'status', 'outcome', 'durationMin'],
    rowFilter: (r) => Boolean(r.jointWith),
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'date', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Joint calls', value: fmtNumber(rows.length) },
      { label: 'Managers in field', value: fmtNumber(new Set(rows.map((r) => r.jointWith)).size) },
      { label: 'Representatives covered', value: fmtNumber(new Set(rows.map((r) => r._emp)).size) },
      { label: 'Completed', value: fmtNumber(count(rows, (r) => r.status === 'COMPLETED')) },
    ],
    chart: (rows) => hbarTop('Joint calls by manager', countByKey(rows, 'jointWith'), 'Joint calls'),
  },
  'RPT-36': {
    columns: ['wo_no', 'asset', 'wo_type', 'scheduled_date', 'sla_due', 'status', 'owner'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'sla_due', dir: 'asc' },
    tiles: (rows, { ws }) => {
      const today = todayISO();
      const open = rows.filter((r) => !isFinalState(ws, 'work_order', String(r.status)));
      return [
        { label: 'Work orders', value: fmtNumber(rows.length) },
        { label: 'Open', value: fmtNumber(open.length) },
        { label: 'SLA breached (open)', value: fmtNumber(count(open, (r) => Boolean(r.sla_due) && String(r.sla_due) < today)) },
        { label: 'Completed', value: fmtNumber(rows.length - open.length) },
      ];
    },
    chart: (rows, { ws }) => {
      const today = todayISO();
      const types = countByKey(rows, 'wo_type').map(([t]) => t);
      if (!types.length) return null;
      return {
        kind: 'stacked',
        title: 'SLA status by work order type',
        data: types.map((t) => {
          const rs = rows.filter((r) => r.wo_type === t);
          const breached = count(rs, (r) => !isFinalState(ws, 'work_order', String(r.status)) && Boolean(r.sla_due) && String(r.sla_due) < today);
          return { name: t, ok: rs.length - breached, breached };
        }),
        xKey: 'name',
        series: [
          { key: 'ok', label: 'Within SLA / done' },
          { key: 'breached', label: 'SLA breached' },
        ],
      };
    },
  },
  'RPT-37': {
    columns: ['asset_tag', 'category', 'model', 'site', 'last_pm_date', 'pmAgeDays', 'pmStatus'],
    defaultRange: '30d',
    snapshot: true,
    sort: { key: 'last_pm_date', dir: 'asc' },
    tiles: (rows) => {
      const today = todayISO();
      const overdue = count(rows, (r) => !r.last_pm_date || daysBetween(String(r.last_pm_date), today) > 90);
      return [
        { label: 'Assets', value: fmtNumber(rows.length) },
        { label: 'PM overdue (> 90 days)', value: fmtNumber(overdue) },
        { label: 'PM compliant', value: fmtPct(pctOf(rows.length - overdue, rows.length), 1) },
        { label: 'Categories', value: fmtNumber(new Set(rows.map((r) => r.category)).size) },
      ];
    },
    chart: (rows) => {
      const today = todayISO();
      const cats = countByKey(rows, 'category').map(([c]) => c);
      if (!cats.length) return null;
      return {
        kind: 'stacked',
        title: 'PM compliance by asset category',
        data: cats.map((c) => {
          const rs = rows.filter((r) => r.category === c);
          const od = count(rs, (r) => !r.last_pm_date || daysBetween(String(r.last_pm_date), today) > 90);
          return { name: c, ok: rs.length - od, overdue: od };
        }),
        xKey: 'name',
        series: [
          { key: 'ok', label: 'PM within 90 days' },
          { key: 'overdue', label: 'PM overdue' },
        ],
      };
    },
  },
  'RPT-38': {
    columns: ['customer_name', 'source', 'product_interest', 'expected_value', 'follow_up_date', 'status', 'owner'],
    defaultRange: '30d',
    statusKey: 'status',
    sort: { key: 'createdAt', dir: 'desc' },
    tiles: (rows, { ws, currency }) => {
      const states = entityStatusOrder(ws, 'enquiry');
      const last = states.filter((s) => s.isFinal);
      const won = last.find((s) => /won|convert|closed won|booked/i.test(s.label)) ?? last[0];
      const conv = won ? count(rows, (r) => r.status === won.key) : 0;
      return [
        { label: 'Enquiries', value: fmtNumber(rows.length) },
        { label: won ? won.label : 'Converted', value: fmtNumber(conv) },
        { label: 'Conversion', value: fmtPct(pctOf(conv, rows.length), 1) },
        { label: 'Pipeline value', value: fmtMoneyCompact(sumOf(rows.filter((r) => !states.find((s) => s.key === r.status)?.isFinal), 'expected_value'), currency) },
      ];
    },
    chart: (rows, { ws }) => {
      const states = entityStatusOrder(ws, 'enquiry');
      if (!states.length) return barOf('Enquiries by status', countByKey(rows, 'status'), 'Enquiries');
      return { kind: 'hbar', title: 'Enquiry funnel (workflow order)', data: states.map((s) => ({ name: s.label, value: count(rows, (r) => r.status === s.key) })), xKey: 'name', series: [{ key: 'value', label: 'Enquiries' }] };
    },
  },
  'RPT-39': {
    columns: ['dealer', 'borrower', 'invoice_no', 'loan_account_no', 'invoice_amount', 'collected_amount', 'outstanding', 'due_date', 'ageing_bucket', 'payment_mode', 'owner'],
    defaultRange: '30d',
    snapshot: true,
    sort: { key: 'outstanding', dir: 'desc' },
    tiles: (rows, { currency }) => [
      { label: 'Invoiced', value: fmtMoneyCompact(sumOf(rows, 'invoice_amount'), currency) },
      { label: 'Collected', value: fmtMoneyCompact(sumOf(rows, 'collected_amount'), currency) },
      { label: 'Outstanding', value: fmtMoneyCompact(sumOf(rows, 'outstanding'), currency) },
      { label: '90+ days', value: fmtMoneyCompact(sumOf(rows.filter((r) => r.ageing_bucket === '90+'), 'outstanding'), currency) },
    ],
    chart: (rows) => barOf('Outstanding by ageing bucket', ['0–30', '31–60', '61–90', '90+'].map((b) => [b, sumOf(rows.filter((r) => r.ageing_bucket === b), 'outstanding')] as [string, number]), 'Outstanding', true),
  },
  'RPT-40': {
    columns: ['plant', 'category', 'severity', 'result', 'description', 'status', 'createdAt'],
    defaultRange: '30d',
    statusKey: 'severity',
    sort: { key: 'createdAt', dir: 'desc' },
    tiles: (rows) => [
      { label: 'Findings', value: fmtNumber(rows.length) },
      { label: 'Failed checks', value: fmtNumber(count(rows, (r) => r.result === 'Fail')) },
      { label: 'Critical / major', value: fmtNumber(count(rows, (r) => r.severity === 'Critical' || r.severity === 'Major')) },
      { label: 'Pass rate', value: fmtPct(pctOf(count(rows, (r) => r.result === 'Pass'), count(rows, (r) => Boolean(r.result))), 1) },
    ],
    chart: (rows) => barOf('Findings by severity', ['Critical', 'Major', 'Minor', 'Observation'].map((s) => [s, count(rows, (r) => r.severity === s)] as [string, number]), 'Findings'),
  },
  'RPT-41': {
    columns: ['finding_ref', 'owner', 'due_date', 'action_plan', 'status', 'onTime'],
    defaultRange: '30d',
    snapshot: true,
    statusKey: 'status',
    sort: { key: 'due_date', dir: 'asc' },
    tiles: (rows, { ws }) => {
      const today = todayISO();
      const open = rows.filter((r) => !isFinalState(ws, 'capa', String(r.status)));
      return [
        { label: 'CAPAs', value: fmtNumber(rows.length) },
        { label: 'Open', value: fmtNumber(open.length) },
        { label: 'Overdue', value: fmtNumber(count(open, (r) => Boolean(r.due_date) && String(r.due_date) < today)) },
        { label: 'Closed', value: fmtNumber(rows.length - open.length) },
      ];
    },
    chart: (rows, { ws }) => {
      const states = entityStatusOrder(ws, 'capa');
      const pairs = (states.length ? states.map((s) => [s.label, count(rows, (r) => r.status === s.key)] as [string, number]) : countByKey(rows, 'status')).filter(([, v]) => v > 0);
      return barOf('CAPA by workflow state', pairs, 'CAPAs');
    },
  },
};

/** Extra computed columns for some record-based reports. */
export function decorateRows(report: ReportDef, rows: Row[], ws: Workspace): Row[] {
  const today = todayISO();
  if (report.id === 'RPT-37')
    return rows.map((r) => {
      const age = r.last_pm_date ? daysBetween(String(r.last_pm_date), today) : null;
      return { ...r, pmAgeDays: age, pmStatus: age === null || age > 90 ? 'OVERDUE' : 'COMPLETED' };
    });
  if (report.id === 'RPT-39') return rows.map((r) => ({ ...r, outstanding: Math.max(0, n(r.invoice_amount) - n(r.collected_amount)) }));
  if (report.id === 'RPT-41')
    return rows.map((r) => ({ ...r, onTime: isFinalState(ws, 'capa', String(r.status)) ? true : r.due_date ? String(r.due_date) >= today : null }));
  return rows;
}

/** Extra column definitions for decorated rows. */
export const DECORATED_COLUMNS: Record<string, ColumnDef[]> = {
  'RPT-37': [C('pmAgeDays', 'Days since PM', 'number'), C('pmStatus', 'PM status', 'status')],
  'RPT-39': [C('outstanding', 'Outstanding', 'money')],
  'RPT-41': [C('onTime', 'On time', 'boolean')],
};

export function reportDatasetKey(r: ReportDef): string {
  return r.dataset === 'records' ? `records:${r.entityKey}` : r.dataset;
}

export const reportById = (id: string | undefined) => REPORT_CATALOG.find((r) => r.id === id);

/** Reports a manager can run for their team (team scope). */
export const TEAM_REPORT_IDS = ['RPT-01', 'RPT-02', 'RPT-03', 'RPT-04', 'RPT-05', 'RPT-06', 'RPT-07', 'RPT-08', 'RPT-09', 'RPT-10', 'RPT-11', 'RPT-13', 'RPT-14', 'RPT-15', 'RPT-16', 'RPT-17', 'RPT-18', 'RPT-19', 'RPT-20', 'RPT-21'];
