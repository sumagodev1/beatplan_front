/**
 * Phase 11 §5, §13.B8 (W5): the report builder and saved views in the in-browser mock — two kinds of data (customers and
 * employees) over the demo organization's own records, with the fields, operators and functions of beatplan_back
 * be0da37 (src/insights/builder/datasets/core.ts, English words). Every figure is counted from those records; nothing is
 * made up. Rows are those the person may see (the scope of the customer list and of the people list).
 *
 * Of the server's checks: unknown fields, operators and values at their place, days 1–366, names of views (409 DUPLICATE),
 * versions (409 CONFLICT), system views (403 SYSTEM_VIEW), another person's private view (404). A chosen person outside
 * the caller's scope is 404 in a query and withheld in a view, as on the server. The demo has no field that is closed to
 * some people, so a view can name fields only its owner may open (`closed`, set by tests): they are left out of what others
 * read, copy and run, the places in order and chart are counted anew, and saving over it is 403 WITHHELD_PARTS
 * (beatplan_back P11-B197).
 */
import { ApiError, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { uuid } from '@/lib/utils';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockLiveRoles, mockRolesOf, mockVisibleUsers } from '@/features/rbac/mock';
import { mockMasterValues } from '@/features/studio/mock';
import { mockCustomerExport, mockOrgCoreTenant } from '@/features/orgcore/mock';
import { mockKpiViews } from '../mock';
import { presetDays } from '../period';
import { mockFiles } from '../exports/mockFiles';
import { reportOpenInMock } from '../reports/reportsMock';
import type { PeriodPreset } from '../types';
import type { BuilderFilter, ReportQuery, SavedViewCreate, SavedViewUpdate } from './schemas';

type Caller = { tenantId: string; userId: string };
type FType = 'text' | 'number' | 'datetime' | 'master' | 'user' | 'node';
interface MField {
  key: string;
  label: string;
  type: FType;
  list?: string;
  sensitivity?: 'CONTACT';
}
type Rec = Record<string, unknown>;
interface MData {
  key: string;
  label: string;
  view: string;
  module: string | null;
  fields: MField[];
  rows: (c: Caller) => Rec[];
}
const f = (key: string, label: string, type: FType = 'text', more: Partial<MField> = {}): MField => ({ key, label, type, ...more });

const person = (tenantId: string, id: string | null | undefined) => {
  const u = id ? mockTenantUsers(tenantId).find((x) => x.id === id) : undefined;
  return u ? { id: u.id, code: u.employeeCode ?? null, name: u.name } : null;
};
const DATA: readonly MData[] = [
  {
    key: 'customer',
    label: 'Customers',
    view: 'customer.record.view',
    module: 'customers',
    fields: [
      f('code', 'Code'),
      f('name', 'Name'),
      f('phone', 'Phone', 'text', { sensitivity: 'CONTACT' }),
      f('assigned', 'Assigned to', 'user'),
      f('territory', 'Territory', 'node'),
      f('type', 'Customer type', 'master', { list: 'customer_type' }),
      f('class', 'Class', 'master', { list: 'customer_class' }),
      f('priority', 'Priority', 'master', { list: 'priority' }),
      f('status', 'Status', 'master', { list: 'customer_status' }),
      f('city', 'City'),
      f('lat', 'Latitude', 'number'),
      f('created_at', 'Created at', 'datetime'),
    ],
    rows: (c) =>
      mockCustomerExport(c.tenantId, c.userId, new URLSearchParams())
        .rows()
        .map((x) => ({
          code: x.code,
          name: x.name,
          phone: x.phone,
          assigned: person(c.tenantId, x.assignedUserId),
          territory: x.territoryNodeId ? { id: x.territoryNodeId, code: null, name: x.territoryName ?? '' } : null,
          type: x.type,
          class: x.customerClass,
          priority: x.priority,
          status: x.status,
          city: x.city,
          lat: x.lat,
          created_at: x.createdAt,
        })),
  },
  {
    key: 'employee',
    label: 'Employees',
    view: 'employee.record.view',
    module: null,
    fields: [f('employee', 'Employee', 'user'), f('employee_code', 'Employee code'), f('name', 'Name')],
    rows: (c) => {
      const visible = mockVisibleUsers(c.tenantId, c.userId, 'employee.record.view');
      return mockTenantUsers(c.tenantId)
        .filter((u) => visible === 'ALL' || visible.has(u.id))
        .map((u) => ({ employee: person(c.tenantId, u.id), employee_code: u.employeeCode ?? null, name: u.name }));
    },
  },
];

const EMPTY = ['isEmpty', 'isNotEmpty'];
const OPS: Record<FType, string[]> = {
  text: ['eq', 'neq', 'in', 'notIn', 'contains', 'startsWith', ...EMPTY],
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', ...EMPTY],
  datetime: ['eq', 'gt', 'gte', 'lt', 'lte', 'between', 'lastDays', 'thisWeek', 'thisMonth', ...EMPTY],
  master: ['eq', 'neq', 'in', 'notIn', ...EMPTY],
  user: ['eq', 'neq', 'in', 'notIn', ...EMPTY],
  node: ['eq', 'neq', 'in', 'notIn', ...EMPTY],
};
const FNS: Record<FType, string[]> = {
  text: ['COUNT_DISTINCT'],
  number: ['COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'],
  datetime: ['COUNT_DISTINCT', 'MIN', 'MAX'],
  master: ['COUNT_DISTINCT'],
  user: ['COUNT_DISTINCT'],
  node: ['COUNT_DISTINCT'],
};

const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (issues: { path: string; code: string; params?: Record<string, unknown> }[]) => err('VALIDATION_FAILED', 'This question cannot be asked like this', 400, issues);
const permsOf = (c: Caller) => new Set(authzOf(c.tenantId, c.userId).permissions);

function gate(c: Caller, key: string) {
  if (!permsOf(c).has(key)) throw err('FORBIDDEN', 'You do not have access to this function', 403, { missing: [key] });
  const mods = mockEnabledModules(c.tenantId);
  if (mods && !mods.has('reports')) throw err('MODULE_NOT_ENABLED', 'This module is not enabled for your organization', 403, { module: 'reports' });
}
const open = (c: Caller) => {
  const p = permsOf(c);
  const mods = mockEnabledModules(c.tenantId);
  return DATA.filter((d) => p.has(d.view) && (!d.module || !mods || mods.has(d.module)));
};
function dataOf(c: Caller, key: string): MData {
  const d = open(c).find((x) => x.key === key);
  if (!d) throw err('NOT_FOUND', 'There is no such data', 404);
  return d;
}
const codes = (c: Caller, x: MField) => (x.list ? mockMasterValues(c.tenantId, x.list).map((m) => ({ code: m.code, label: m.labels.en ?? m.code })) : undefined);
const fieldView = (c: Caller, x: MField) => ({
  key: x.key,
  label: x.label,
  type: x.type,
  operators: OPS[x.type],
  groupable: x.type !== 'number',
  aggregates: FNS[x.type],
  aggregatable: FNS[x.type].length > 0,
  sortable: true,
  sensitivity: x.sensitivity ?? 'NONE',
  permission: x.sensitivity ? 'customer.record.view' : null,
  dateField: x.type === 'datetime',
  ...(x.list ? { values: codes(c, x) } : {}),
  custom: false,
});

/** The plain value a cell is compared, grouped and ordered by. */
const plain = (v: unknown): string | number | null => (v === null || v === undefined ? null : typeof v === 'object' ? (v as { id: string }).id : typeof v === 'number' ? v : String(v));
const orderText = (v: unknown) => (v && typeof v === 'object' ? ((v as { name?: string; label?: string }).name ?? (v as { label?: string }).label ?? '') : v);
const compare = (a: unknown, b: unknown) => {
  const [x, y] = [orderText(a), orderText(b)];
  if (x === y) return 0;
  if (x === null || x === undefined) return 1;
  if (y === null || y === undefined) return -1;
  return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
};

function clock(c: Caller) {
  const { today } = mockKpiViews(c.tenantId);
  return { today, week: mockOrgCoreTenant(c.tenantId).settings.weekStart ?? 1 };
}
const back = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

function test(c: Caller, d: MData, x: BuilderFilter, path: string): (r: Rec) => boolean {
  const fl = d.fields.find((z) => z.key === x.field);
  if (!fl) throw invalid([{ path: `${path}.field`, code: 'UNKNOWN_FIELD' }]);
  if (!OPS[fl.type].includes(x.op)) throw invalid([{ path: `${path}.op`, code: 'OPERATOR_NOT_ALLOWED' }]);
  const day = fl.type === 'datetime';
  const get = (r: Rec) => {
    const v = plain(r[x.field]);
    return day && typeof v === 'string' ? v.slice(0, 10) : v;
  };
  const { today, week } = clock(c);
  const bad = () => invalid([{ path: `${path}.value`, code: 'WRONG_VALUE' }]);
  const within = (from: string, to: string) => (r: Rec) => {
    const v = get(r);
    return typeof v === 'string' && v >= from && v <= to;
  };
  switch (x.op) {
    case 'isEmpty':
      return (r) => get(r) === null || get(r) === '';
    case 'isNotEmpty':
      return (r) => get(r) !== null && get(r) !== '';
    case 'thisWeek':
    case 'thisMonth': {
      const p = presetDays(x.op === 'thisWeek' ? 'THIS_WEEK' : 'THIS_MONTH', today, week);
      return within(p.from, p.to);
    }
    case 'lastDays': {
      const n = x.value;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 366) throw invalid([{ path: `${path}.value`, code: 'OUT_OF_RANGE', params: { min: 1, max: 366 } }]);
      return within(back(today, n - 1), today);
    }
    default:
  }
  const list = (Array.isArray(x.value) ? x.value : [x.value]) as unknown[];
  if (!list.length || list.some((v) => v === undefined || v === null || v === '' || (fl.type === 'number' ? typeof v !== 'number' : typeof v !== 'string'))) throw bad();
  if (Array.isArray(x.value) !== ['in', 'notIn', 'between'].includes(x.op) || (x.op === 'between' && list.length !== 2)) throw bad();
  // a person outside the scope is as unknown as one that does not exist
  if (fl.type === 'user' && list.some((v) => outside(c, d, String(v)))) throw err('NOT_FOUND', 'Not found', 404);
  const low = (v: unknown) => (typeof v === 'string' && fl.type === 'text' ? v.toLowerCase() : v);
  const [a, b] = list.map(low) as (string | number)[];
  const has = (r: Rec, t2: (v: string | number) => boolean) => {
    const v = low(get(r)) as string | number | null;
    return v !== null && t2(v);
  };
  switch (x.op) {
    case 'eq':
      return (r) => has(r, (v) => v === a);
    case 'neq':
      return (r) => !has(r, (v) => v === a);
    case 'in':
      return (r) => has(r, (v) => list.map(low).includes(v));
    case 'notIn':
      return (r) => !has(r, (v) => list.map(low).includes(v));
    case 'contains':
      return (r) => has(r, (v) => String(v).includes(String(a)));
    case 'startsWith':
      return (r) => has(r, (v) => String(v).startsWith(String(a)));
    case 'gt':
      return (r) => has(r, (v) => v > a!);
    case 'gte':
      return (r) => has(r, (v) => v >= a!);
    case 'lt':
      return (r) => has(r, (v) => v < a!);
    case 'lte':
      return (r) => has(r, (v) => v <= a!);
    default:
      return (r) => has(r, (v) => v >= a! && v <= b!);
  }
}
const outside = (c: Caller, d: MData, userId: string) => {
  const visible = mockVisibleUsers(c.tenantId, c.userId, d.view);
  return visible === 'ALL' ? !mockTenantUsers(c.tenantId).some((u) => u.id === userId) : !visible.has(userId);
};

const QUERY_KEYS = ['dataset', 'period', 'dateField', 'columns', 'filters', 'groupBy', 'aggregates', 'rollups', 'sort', 'chart'];
const FN_LABEL: Record<string, string> = { COUNT: 'Number', COUNT_DISTINCT: 'Different', SUM: 'Sum', AVG: 'Average', MIN: 'Smallest', MAX: 'Largest' };

type OutRow = { cells: Rec; level?: number };
type MChart = { series: { key: string; label: string }[]; points: { x: unknown; y: (string | null)[] }[] };
/** A question answered from the demo's records: all lines (the page is cut by the caller). */
function answer(c: Caller, raw: unknown) {
  const q = (raw && typeof raw === 'object' ? raw : {}) as ReportQuery;
  const extra = Object.keys(q).filter((k) => !QUERY_KEYS.includes(k));
  if (extra.length) throw invalid(extra.map((k) => ({ path: k, code: 'UNKNOWN_FIELD' })));
  const d = dataOf(c, q.dataset);
  const [columns, groupBy, aggregates] = [q.columns ?? [], q.groupBy ?? [], q.aggregates ?? []];
  const field = (key: string, path: string) => {
    const x = d.fields.find((z) => z.key === key);
    if (!x) throw invalid([{ path, code: 'UNKNOWN_FIELD' }]);
    return x;
  };
  const grouped = groupBy.length + aggregates.length > 0;
  if (!grouped && !columns.length) throw invalid([{ path: 'columns', code: 'NOTHING_TO_SHOW' }]);
  if (grouped && columns.length) throw invalid([{ path: 'columns', code: 'COLUMNS_WITH_GROUPS' }]);
  if (q.rollups?.length) throw invalid([{ path: 'rollups.0.relation', code: 'NOT_IN_LIST' }]);
  const tests = (q.filters ?? []).map((x, i) => test(c, d, x, `filters.${i}`));
  const { today, week } = clock(c);
  const dates = d.fields.filter((x) => x.type === 'datetime').map((x) => x.key);
  let period: { from: string; to: string } | null = null;
  if (q.period) {
    const by = q.dateField ?? dates[0];
    if (!by) throw invalid([{ path: 'period', code: 'NO_DATE_FIELD' }]);
    period = 'preset' in q.period ? presetDays(q.period.preset as PeriodPreset, today, week) : { from: q.period.from, to: q.period.to };
    tests.push(test(c, d, { field: by, op: 'between', value: [period.from, period.to] }, 'period'));
  }
  const rows = d.rows(c).filter((r) => tests.every((t2) => t2(r)));
  const shown = (x: MField, v: unknown) => (v === null || v === undefined || v === '' ? null : x.list ? (codes(c, x)!.find((z) => z.code === v) ?? { code: v, label: v }) : x.type === 'number' ? String(v) : v);
  const sort = q.sort ?? [];

  if (!grouped) {
    const cols = columns.map((x, i) => ({ f: field(x.field, `columns.${i}.field`), label: x.label }));
    sort.forEach((s, i) => field(s.by, `sort.${i}.by`));
    const sorted = [...rows].sort((a, b) => {
      for (const s of sort) {
        const n = compare(a[s.by], b[s.by]) * (s.dir === 'DESC' ? -1 : 1);
        if (n) return n;
      }
      return 0;
    });
    return {
      d,
      period,
      columns: cols.map((x) => ({ key: x.f.key, label: x.label ?? x.f.label, type: x.f.type as string, kind: 'FIELD' as const })),
      rows: sorted.map((r): OutRow => ({ cells: Object.fromEntries(cols.map((x) => [x.f.key, shown(x.f, r[x.f.key])])) })),
      totals: null as Rec | null,
      chart: null as MChart | null,
    };
  }

  const groups = groupBy.map((g, i) => {
    const x = field(g.field, `groupBy.${i}.field`);
    if (x.type === 'number') throw invalid([{ path: `groupBy.${i}.field`, code: 'NOT_GROUPABLE' }]);
    const at = (r: Rec): unknown => {
      const v = shown(x, r[x.key]);
      if (x.type !== 'datetime' || typeof v !== 'string') return v;
      const day = v.slice(0, 10);
      return g.bucket === 'MONTH' ? `${day.slice(0, 7)}-01` : g.bucket === 'WEEK' ? presetDays('THIS_WEEK', day, week).from : day;
    };
    return { key: x.key, label: x.label, type: x.type === 'datetime' ? 'date' : x.type, at };
  });
  const totals = aggregates.map((a, i) => {
    const x = a.fn === 'COUNT' ? null : a.field ? field(a.field, `aggregates.${i}.field`) : null;
    if (a.fn !== 'COUNT' && !x) throw invalid([{ path: `aggregates.${i}.field`, code: 'REQUIRED' }]);
    if (x && !FNS[x.type].includes(a.fn)) throw invalid([{ path: `aggregates.${i}.fn`, code: 'AGGREGATE_NOT_ALLOWED' }]);
    const of = (list: Rec[]): string | null => {
      if (!x) return String(list.length);
      const v = list.map((r) => plain(r[x.key])).filter((z): z is string | number => z !== null && z !== '');
      if (a.fn === 'COUNT_DISTINCT') return String(new Set(v).size);
      if (!v.length) return null;
      if (a.fn === 'MIN' || a.fn === 'MAX') return String([...v].sort((m, n) => (m < n ? -1 : 1)).at(a.fn === 'MIN' ? 0 : -1));
      const sum = (v as number[]).reduce((m, n) => m + n, 0);
      return String(+(a.fn === 'SUM' ? sum : sum / v.length).toFixed(4));
    };
    const counts = a.fn === 'COUNT' || a.fn === 'COUNT_DISTINCT';
    return { key: `aggregate:${i}`, label: a.label ?? (x ? `${FN_LABEL[a.fn]}: ${x.label}` : FN_LABEL.COUNT!), type: counts ? 'number' : x!.type, of };
  });
  const values = (list: Rec[]) => Object.fromEntries(totals.map((z) => [z.key, z.of(list)]));
  const numeric = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  /** The groups of one level in their order, each with a line of its own and the lines inside it. */
  const level = (list: Rec[], at: number, above: Rec): OutRow[] => {
    const g = groups[at]!;
    const parts = new Map<string, { value: unknown; list: Rec[] }>();
    for (const r of list) {
      const value = g.at(r);
      const k = JSON.stringify(value);
      const part = parts.get(k) ?? { value, list: [] };
      part.list.push(r);
      parts.set(k, part);
    }
    const made = [...parts.values()].map((p) => ({ ...p, totals: values(p.list) }));
    made.sort((a, b) => {
      for (const s of sort) {
        const n = s.by === g.key ? compare(a.value, b.value) : s.by.startsWith('aggregate:') ? compare(numeric(a.totals[s.by]), numeric(b.totals[s.by])) : 0;
        if (n) return n * (s.dir === 'DESC' ? -1 : 1);
      }
      return compare(a.value, b.value);
    });
    const last = at === groups.length - 1;
    return made.flatMap((p) => {
      const own = { ...above, [g.key]: p.value };
      const line: OutRow = { cells: { ...Object.fromEntries(groups.slice(at + 1).map((z) => [z.key, null])), ...own, ...p.totals }, level: at + 1 };
      return last ? [line] : [line, ...level(p.list, at + 1, own)];
    });
  };
  const keys = new Set([...groups.map((g) => g.key), ...totals.map((z) => z.key)]);
  sort.forEach((s, i) => {
    if (!keys.has(s.by)) throw invalid([{ path: `sort.${i}.by`, code: 'NOT_IN_GROUPS' }]);
  });
  const lines = groups.length ? level(rows, 0, {}) : [{ cells: values(rows), level: 0 }];
  let chart: MChart | null = null;
  if (q.chart) {
    const by = groups.find((g) => g.key === q.chart!.x);
    const series = q.chart.y.map((k) => totals.find((z) => z.key === k));
    if (!by || series.some((s) => !s)) throw invalid([{ path: by ? 'chart.y' : 'chart.x', code: 'NOT_IN_GROUPS' }]);
    const parts = new Map<string, { x: unknown; list: Rec[] }>();
    for (const r of rows) {
      const x = by.at(r);
      const p = parts.get(JSON.stringify(x)) ?? { x, list: [] };
      p.list.push(r);
      parts.set(JSON.stringify(x), p);
    }
    chart = { series: series.map((s) => ({ key: s!.key, label: s!.label })), points: [...parts.values()].sort((a, b) => compare(a.x, b.x)).map((p) => ({ x: p.x, y: series.map((s) => s!.of(p.list)) })) };
  }
  return {
    d,
    period,
    columns: [...groups.map((g) => ({ key: g.key, label: g.label, type: g.type, kind: 'GROUP' as const })), ...totals.map((z) => ({ key: z.key, label: z.label, type: z.type, kind: 'AGGREGATE' as const }))],
    rows: lines as OutRow[],
    totals: groups.length ? values(rows) : null,
    chart,
  };
}

/** `closed`: fields of a stored view this person may not open; their columns and series are left out, by their own key. */
function paged(c: Caller, raw: unknown, page: number, pageSize: number, closed: readonly string[] = []) {
  const a = answer(c, raw);
  const q = raw as ReportQuery;
  const gone = new Set([...closed, ...(q.aggregates ?? []).flatMap((x, i) => (x.field && closed.includes(x.field) ? [`aggregate:${i}`] : []))]);
  const hidden = a.columns.filter((x) => gone.has(x.key)).map((x) => x.label);
  if (hidden.length) {
    const without = (r: Rec) => Object.fromEntries(Object.entries(r).filter(([k]) => !gone.has(k)));
    a.columns = a.columns.filter((x) => !gone.has(x.key)) as typeof a.columns;
    a.rows = a.rows.map((r) => ({ ...r, cells: without(r.cells) }));
    a.totals = a.totals && without(a.totals);
    if (a.chart) {
      const keep = a.chart.series.map((s) => !gone.has(s.key));
      const of = <V,>(list: V[]) => list.filter((_, i) => keep[i]);
      a.chart = keep.some(Boolean) ? { series: of(a.chart.series), points: a.chart.points.map((p) => ({ x: p.x, y: of(p.y) })) } : null;
    }
  }
  return {
    columns: a.columns,
    rows: a.rows.slice((page - 1) * pageSize, page * pageSize),
    total: a.rows.length,
    page,
    pageSize,
    totals: a.totals,
    hiddenFields: hidden,
    limited: authzOf(c.tenantId, c.userId).scopesByPermission[a.d.view]?.dataScope !== 'ORG',
    restricted: false,
    period: a.period,
    chart: a.chart,
  };
}

/** §6 (exports mock): a question as a file, all lines. */
function mockQueryFile(c: Caller, raw: unknown): { title: string; count: number; header: string[]; rows: unknown[][] } {
  const a = answer(c, raw);
  const text = (v: unknown) => (v && typeof v === 'object' ? orderText(v) : v) ?? '';
  return { title: a.d.label, count: a.rows.length, header: a.columns.map((x) => x.label), rows: a.rows.map((r) => a.columns.map((x) => text(r.cells[x.key]))) };
}

/* ───────────── saved views ───────────── */

interface MView {
  id: string;
  tenantId: string;
  ownerId: string | null;
  name: string;
  source: 'BUILDER' | 'STANDARD';
  report: string | null;
  query: Record<string, unknown>;
  visibility: 'PRIVATE' | 'SHARED';
  roleIds: string[];
  version: number;
  updatedAt: string;
  deleted?: boolean;
  /** Fields only the owner may open (tests). */
  closed?: string[];
}
const KEY = 'mockReportViews';
let views: MView[] = [];
let persist = true;
const save = () => persist && saveJSON(KEY, views);

/** The one system view whose data the mock has (system-views.ts `customer_onboarding`). */
function ensureSystem(tenantId: string) {
  if (views.some((v) => v.tenantId === tenantId && v.ownerId === null)) return;
  views.push({
    id: uuid(),
    tenantId,
    ownerId: null,
    name: 'Customer onboarding and verification',
    source: 'BUILDER',
    report: null,
    query: { dataset: 'customer', columns: ['code', 'name', 'type', 'territory', 'assigned', 'status', 'created_at'].map((field) => ({ field })), sort: [{ by: 'created_at', dir: 'DESC' }] },
    visibility: 'SHARED',
    roleIds: [],
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
  });
}
const writes = (c: Caller) => permsOf(c).has('report.builder.use');
const mayOpen = (c: Caller, v: MView) => {
  const shared = v.visibility === 'SHARED' && (!v.roleIds.length || mockRolesOf(c.tenantId, c.userId).some((r) => v.roleIds.includes(r.id)));
  if (v.ownerId !== c.userId && !shared) return false;
  return v.source === 'STANDARD' ? reportOpenInMock(c, v.report ?? '') : open(c).some((d) => d.key === v.query.dataset);
};
function mineOrShared(c: Caller, id: string): MView {
  ensureSystem(c.tenantId);
  const v = views.find((x) => x.id === id && x.tenantId === c.tenantId && !x.deleted);
  if (!v || !mayOpen(c, v)) throw err('NOT_FOUND', 'There is no such view', 404);
  return v;
}
/** Is a field of this view closed to the caller? */
const closedTo = (c: Caller, v: MView): readonly string[] => (v.ownerId === c.userId ? [] : (v.closed ?? []));
/** The question without the parts closed to the reader; the places of the totals in order and chart are counted anew. */
function withoutClosed(q: ReportQuery, closed: readonly string[], label: (k: string) => string): { query: ReportQuery; dropped: string[] } {
  const open = (x: { field?: string }) => !x.field || !closed.includes(x.field);
  const dropped = [...q.columns, ...q.groupBy, ...q.aggregates].filter((x) => !open(x)).map((x) => label(x.field!));
  const at = new Map<string, string>();
  q.aggregates.forEach((x, i) => open(x) && at.set(`aggregate:${i}`, `aggregate:${at.size}`));
  const moved = (by: string) => (by.startsWith('aggregate:') ? at.get(by) : closed.includes(by) ? undefined : by);
  const y = q.chart?.y.flatMap((k) => moved(k) ?? []) ?? [];
  const { chart, ...rest } = q;
  return {
    query: {
      ...rest,
      columns: q.columns.filter(open),
      groupBy: q.groupBy.filter(open),
      aggregates: q.aggregates.filter(open),
      sort: q.sort.flatMap((s) => (moved(s.by) ? [{ ...s, by: moved(s.by)! }] : [])),
      ...(chart && y.length && !closed.includes(chart.x) ? { chart: { ...chart, y } } : {}),
    },
    dropped: [...new Set(dropped)],
  };
}
/**
 * What of a view the caller may read, and the names of what is left out: a person outside their scope in a filter
 * (`restricted`: a run shows no rows), and fields closed to them.
 */
function readable(c: Caller, v: MView): { query: Record<string, unknown>; withheld: string[]; restricted: boolean } {
  if (v.source === 'STANDARD') {
    const filters = (v.query.filters ?? {}) as Record<string, unknown>;
    const d = DATA[1]!;
    if (typeof filters.userId === 'string' && outside(c, d, filters.userId)) return { query: { ...v.query, filters: { ...filters, userId: { restricted: true } } }, withheld: ['Employee'], restricted: true };
    return { query: v.query, withheld: [], restricted: false };
  }
  const d = DATA.find((x) => x.key === v.query.dataset)!;
  const withheld: string[] = [];
  const filters = ((v.query.filters ?? []) as BuilderFilter[]).map((x) => {
    const fl = d.fields.find((z) => z.key === x.field);
    if (fl?.type !== 'user' || !(Array.isArray(x.value) ? x.value : [x.value]).some((z) => typeof z === 'string' && outside(c, d, z))) return x;
    withheld.push(fl.label);
    return { ...x, value: { restricted: true } };
  });
  const closed = closedTo(c, v);
  const all = { columns: [], groupBy: [], aggregates: [], sort: [], ...v.query, filters } as unknown as ReportQuery;
  if (!closed.length) return { query: { ...v.query, filters }, withheld, restricted: withheld.length > 0 };
  const shown = withoutClosed(all, closed, (k) => d.fields.find((x) => x.key === k)?.label ?? k);
  return { query: shown.query as unknown as Record<string, unknown>, withheld: [...withheld, ...shown.dropped], restricted: withheld.length > 0 };
}
const sharesAll = (c: Caller) => authzOf(c.tenantId, c.userId).scopesByPermission['report.view.share']?.dataScope === 'ORG';
/** The owner; of a shared view also who may share for the whole organization (views.service.ts `canEdit`). */
const maySave = (c: Caller, v: MView) => {
  if (v.ownerId === null || !writes(c)) return false;
  return v.ownerId === c.userId || (v.visibility === 'SHARED' && sharesAll(c));
};
/** `asked`: the answer to reading a view; an answer to a change says nothing of what is withheld (always false). */
/** `read`: the view itself was read (GET :id). In a list, and in the answer to a change, a new view or a copy, the server sends no question and says nothing of withheld parts. */
function viewOf(c: Caller, v: MView, read: boolean) {
  const mine = v.ownerId === c.userId;
  const p = permsOf(c);
  const r = readable(c, v);
  return {
    id: v.id,
    name: v.name,
    source: v.source,
    report: v.report,
    query: read ? r.query : null,
    withheld: read && r.withheld.length > 0,
    owner: { id: v.ownerId, name: v.ownerId ? (person(c.tenantId, v.ownerId)?.name ?? '—') : 'System' },
    mine,
    visibility: v.visibility,
    // which roles see a view is for the owner and for those who manage sharing
    roleIds: mine || sharesAll(c) ? v.roleIds : [],
    system: v.ownerId === null,
    canEdit: maySave(c, v),
    canShare: maySave(c, v) && p.has('report.view.share'),
    version: v.version,
    updatedAt: v.updatedAt,
  };
}
function named(c: Caller, name: unknown, path: string, but?: string): string {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) throw invalid([{ path, code: 'REQUIRED' }]);
  if (views.some((v) => v.tenantId === c.tenantId && v.ownerId === c.userId && !v.deleted && v.id !== but && v.name.toLowerCase() === n.toLowerCase()))
    throw err('DUPLICATE', 'You already have a view with this name', 409, [{ path: 'name', code: 'DUPLICATE' }]);
  return n;
}
function checkQuestion(c: Caller, v: { source: string; report?: string | null; query: unknown }) {
  if (v.source === 'BUILDER') answer(c, v.query);
  else if (!reportOpenInMock(c, v.report ?? '')) throw err('NOT_FOUND', 'Not found', 404);
}

/** The question of a view for a file; a view with withheld values gives none (403 VIEW_RESTRICTED). */
function mockViewQuestion(c: Caller, id: string): { name: string; report: string | null; query: Record<string, unknown> } {
  const v = mineOrShared(c, id);
  if (readable(c, v).restricted) throw err('FORBIDDEN', 'This view names something outside your access', 403, { reason: 'VIEW_RESTRICTED' });
  return { name: v.name, report: v.report, query: v.query };
}

export function installBuilderMock(server: MockServer, auth: { tenantCaller(req: MockRequest): Caller }, options: { persist?: boolean } = {}) {
  mockFiles.query = mockQueryFile;
  mockFiles.view = mockViewQuestion;
  persist = options.persist ?? true;
  views = (persist && loadJSON<MView[]>(KEY)) || [];
  const caller = (req: MockRequest, key = 'report.standard.view') => {
    const c = auth.tenantCaller(req);
    gate(c, key);
    return c;
  };
  const BUILD = 'report.builder.use';
  const pageOf = (b: unknown) => {
    const x = (b ?? {}) as { page?: number; pageSize?: number };
    return [x.page ?? 1, x.pageSize ?? 50] as const;
  };
  server
    .on('GET', '/reports/datasets', (req) => ({ datasets: open(caller(req, BUILD)).map((d) => ({ key: d.key, label: d.label, kind: 'CORE' })) }))
    .on('GET', '/reports/datasets/:key', (req) => {
      const c = caller(req, BUILD);
      const d = dataOf(c, req.params.key!);
      const dates = d.fields.filter((x) => x.type === 'datetime').map((x) => x.key);
      return { key: d.key, label: d.label, kind: 'CORE', fields: d.fields.map((x) => fieldView(c, x)), dateFields: dates, defaultDateField: dates[0] ?? null, defaultPeriod: null, relations: [], ageing: false };
    })
    .on('GET', '/reports/datasets/:key/values', (req) => {
      const c = caller(req, BUILD);
      const d = dataOf(c, req.params.key!);
      const key = req.query.get('field') ?? '';
      if (!d.fields.some((x) => x.key === key)) throw invalid([{ path: 'field', code: 'UNKNOWN_FIELD' }]);
      const q = (req.query.get('q') ?? '').trim().toLowerCase();
      const seen = new Map<string, string>();
      for (const r of d.rows(c)) {
        const v = plain(r[key]);
        if (v !== null && v !== '') seen.set(String(v), String(orderText(r[key])));
      }
      return {
        values: [...seen]
          .map(([value, label]) => ({ value, label }))
          .filter((x) => !q || x.label.toLowerCase().includes(q))
          .sort((a, b) => a.label.localeCompare(b.label))
          .slice(0, 50),
      };
    })
    .on('POST', '/reports/query', (req) => {
      const c = caller(req, BUILD);
      return paged(c, (req.body as { query?: unknown })?.query, ...pageOf(req.body));
    })
    .on('GET', '/reports/views', (req) => {
      const c = caller(req);
      ensureSystem(c.tenantId);
      const list = views.filter((v) => v.tenantId === c.tenantId && !v.deleted && mayOpen(c, v));
      return { views: list.sort((a, b) => Number(b.ownerId === null) - Number(a.ownerId === null) || a.name.localeCompare(b.name)).map((v) => viewOf(c, v, false)) };
    })
    // before `:id`, which would take this address
    .on('GET', '/reports/views/share-roles', (req) => {
      const c = caller(req, 'report.view.share');
      return { roles: mockLiveRoles(c.tenantId).map((r) => ({ id: r.id, name: r.name })).sort((a, b) => a.name.localeCompare(b.name)) };
    })
    .on('GET', '/reports/views/:id', (req) => {
      const c = caller(req);
      return viewOf(c, mineOrShared(c, req.params.id!), true);
    })
    .on('POST', '/reports/views', (req) => {
      const c = caller(req, BUILD);
      const b = req.body as SavedViewCreate;
      const name = named(c, b.view?.name, 'view.name');
      checkQuestion(c, { ...b.view, report: 'report' in b.view ? b.view.report : null });
      if (b.share?.visibility === 'SHARED') gate(c, 'report.view.share');
      const v: MView = {
        id: uuid(),
        tenantId: c.tenantId,
        ownerId: c.userId,
        name,
        source: b.view.source,
        report: 'report' in b.view ? b.view.report : null,
        query: b.view.query as unknown as Record<string, unknown>,
        visibility: b.share?.visibility ?? 'PRIVATE',
        roleIds: b.share?.roleIds ?? [],
        version: 1,
        updatedAt: new Date().toISOString(),
      };
      views.push(v);
      save();
      return viewOf(c, v, false);
    })
    .on('PATCH', '/reports/views/:id', (req) => {
      const c = caller(req, BUILD);
      const v = mineOrShared(c, req.params.id!);
      if (!maySave(c, v)) throw err('FORBIDDEN', 'You may not change this view', 403, { reason: v.ownerId === null ? 'SYSTEM_VIEW' : 'NOT_OWNER' });
      const b = req.body as SavedViewUpdate;
      if (b.version !== v.version) throw err('CONFLICT', 'The view was changed in the meantime', 409, { reason: 'VERSION_MISMATCH', version: v.version });
      if (b.share) gate(c, 'report.view.share');
      const left = b.query && v.ownerId !== c.userId ? readable(c, v).withheld : [];
      if (left.length) throw err('FORBIDDEN', 'This view has parts you may not see; save a copy to change it', 403, { reason: 'WITHHELD_PARTS', withheld: left });
      const name = b.name === undefined ? v.name : named(c, b.name, 'name', v.id);
      if (b.query) checkQuestion(c, { source: v.source, report: v.report, query: b.query });
      Object.assign(v, { name, ...(b.query ? { query: b.query } : {}), ...(b.share ? { visibility: b.share.visibility, roleIds: b.share.roleIds } : {}), version: v.version + 1, updatedAt: new Date().toISOString() });
      save();
      return viewOf(c, v, false);
    })
    .on('DELETE', '/reports/views/:id', (req) => {
      const c = caller(req, BUILD);
      const v = mineOrShared(c, req.params.id!);
      const hides = v.ownerId === null && permsOf(c).has('report.view.share') && authzOf(c.tenantId, c.userId).scopesByPermission['report.view.share']?.dataScope === 'ORG';
      if (!maySave(c, v) && !hides) throw err('FORBIDDEN', 'You may not change this view', 403, { reason: v.ownerId === null ? 'SYSTEM_VIEW' : 'NOT_OWNER' });
      v.deleted = true;
      save();
      return { id: v.id, deleted: true };
    })
    .on('POST', '/reports/views/:id/copy', (req) => {
      const c = caller(req, BUILD);
      const v = mineOrShared(c, req.params.id!);
      const r = readable(c, v);
      const base = String((req.body as { name?: string } | undefined)?.name ?? v.name);
      let name = base;
      for (let n = 2; views.some((x) => x.tenantId === c.tenantId && x.ownerId === c.userId && !x.deleted && x.name === name); n++) name = `${base} (${n})`;
      const drop = (x: BuilderFilter) => typeof x.value !== 'object' || Array.isArray(x.value);
      const query =
        v.source === 'BUILDER'
          ? { ...r.query, filters: ((r.query.filters ?? []) as BuilderFilter[]).filter(drop) }
          : { ...r.query, filters: Object.fromEntries(Object.entries((r.query.filters ?? {}) as Record<string, unknown>).filter(([k]) => k !== 'userId' || !r.withheld.length)) };
      const made: MView = { ...v, closed: undefined, id: uuid(), ownerId: c.userId, name, query, visibility: 'PRIVATE', roleIds: [], version: 1, updatedAt: new Date().toISOString() };
      views.push(made);
      save();
      return { view: viewOf(c, made, false), dropped: r.withheld };
    })
    .on('POST', '/reports/views/:id/run', (req) => {
      const c = caller(req);
      const v = mineOrShared(c, req.params.id!);
      const [page, pageSize] = pageOf(req.body);
      const { restricted } = readable(c, v);
      const none = { columns: [], rows: [], total: 0, page, pageSize, totals: null, hiddenFields: [], limited: true, restricted: true, period: null, chart: null };
      // a view of a standard report is opened as that report's page: the web never runs it here
      return { view: { id: v.id, name: v.name, source: v.source, report: v.report }, builder: v.source !== 'BUILDER' ? null : restricted ? none : paged(c, v.query, page, pageSize, closedTo(c, v)), report: null, restricted };
    });
}

/** Tests: no views left, not even the hidden system one. */
export function resetBuilderMock() {
  views = [];
  save();
}
/** Tests: a view of another person, as the server could answer it. */
export function addMockView(v: Pick<MView, 'tenantId' | 'ownerId' | 'name' | 'query'> & Partial<MView>): string {
  const id = v.id ?? uuid();
  views.push({ source: 'BUILDER', report: null, visibility: 'SHARED', roleIds: [], version: 1, updatedAt: new Date().toISOString(), ...v, id });
  save();
  return id;
}
