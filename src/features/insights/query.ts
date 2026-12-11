/** Client-side query engine for reports: filter → group/aggregate → sort, plus value formatting. */
import type { ReportFilter } from '@/types';
import { fmtDate, fmtDateTime, fmtDuration } from '@/lib/time';
import { fmtMoney, fmtNumber, humanize } from '@/lib/format';
import { statusLabel } from '@/lib/status';
import type { ColumnDef, ColumnType, Row } from './datasets';

export const OPERATORS: { key: ReportFilter['operator']; label: string; hint?: string }[] = [
  { key: 'eq', label: 'equals' },
  { key: 'neq', label: 'not equal' },
  { key: 'contains', label: 'contains' },
  { key: 'gt', label: 'greater than' },
  { key: 'lt', label: 'less than' },
  { key: 'between', label: 'between', hint: 'a, b' },
  { key: 'in', label: 'is one of', hint: 'a, b, c' },
];

const norm = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)).toLowerCase().trim();
const num = (v: unknown) => (typeof v === 'number' ? v : v === '' || v === null || v === undefined ? NaN : Number(v));

function cmp(a: unknown, b: string, type?: ColumnType): number {
  const na = num(a);
  const nb = Number(b);
  if (type && ['number', 'money', 'percent', 'duration', 'km'].includes(type) && !Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  if (!Number.isNaN(na) && !Number.isNaN(nb) && typeof a === 'number') return na - nb;
  return norm(a).localeCompare(b.toLowerCase().trim(), undefined, { numeric: true });
}

export function matchFilter(row: Row, f: ReportFilter, type?: ColumnType): boolean {
  const v = row[f.column];
  const val = f.value ?? '';
  switch (f.operator) {
    case 'eq':
      return norm(v) === val.toLowerCase().trim() || (typeof v === 'string' && statusLabel(v).toLowerCase() === val.toLowerCase().trim());
    case 'neq':
      return !(norm(v) === val.toLowerCase().trim() || (typeof v === 'string' && statusLabel(v).toLowerCase() === val.toLowerCase().trim()));
    case 'contains':
      return norm(v).includes(val.toLowerCase().trim());
    case 'gt':
      return v !== null && v !== '' && v !== undefined && cmp(v, val, type) > 0;
    case 'lt':
      return v !== null && v !== '' && v !== undefined && cmp(v, val, type) < 0;
    case 'between': {
      const [a, b] = val.split(',').map((s) => s.trim());
      if (a === undefined || b === undefined) return true;
      return v !== null && v !== '' && cmp(v, a, type) >= 0 && cmp(v, b, type) <= 0;
    }
    case 'in': {
      const set = val.split(',').map((s) => s.toLowerCase().trim()).filter(Boolean);
      return set.includes(norm(v)) || (typeof v === 'string' && set.includes(statusLabel(v).toLowerCase()));
    }
  }
}

export function applyFilters(rows: Row[], filters: ReportFilter[], columns: ColumnDef[]): Row[] {
  const active = filters.filter((f) => f.column && (f.value !== '' || f.operator === 'eq'));
  if (!active.length) return rows;
  const types = new Map(columns.map((c) => [c.key, c.type]));
  return rows.filter((r) => active.every((f) => matchFilter(r, f, types.get(f.column))));
}

export type AggFn = 'count' | 'sum' | 'avg' | 'min' | 'max';
export interface Aggregate {
  column: string;
  fn: AggFn;
}

export const NUMERIC_TYPES: ColumnType[] = ['number', 'money', 'percent', 'duration', 'km'];

/** Group rows by a column; result rows have the group value, a count and the requested aggregates. */
export function groupRows(rows: Row[], groupBy: string, aggregates: Aggregate[]): { rows: Row[]; columns: (base: ColumnDef[]) => ColumnDef[] } {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r[groupBy] === null || r[groupBy] === undefined || r[groupBy] === '' ? '(blank)' : String(r[groupBy]);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  const out: Row[] = [];
  for (const [k, items] of groups) {
    const row: Row = { _id: `g_${k}`, [groupBy]: k, __count: items.length };
    for (const a of aggregates) {
      if (a.fn === 'count') continue;
      const vals = items.map((i) => num(i[a.column])).filter((n) => !Number.isNaN(n));
      const key = `${a.fn}_${a.column}`;
      row[key] = !vals.length ? null : a.fn === 'sum' ? round(vals.reduce((s, n) => s + n, 0)) : a.fn === 'avg' ? round(vals.reduce((s, n) => s + n, 0) / vals.length) : a.fn === 'min' ? Math.min(...vals) : Math.max(...vals);
    }
    out.push(row);
  }
  return {
    rows: out,
    columns: (base) => {
      const g = base.find((c) => c.key === groupBy) ?? { key: groupBy, label: groupBy, type: 'text' as ColumnType };
      const cols: ColumnDef[] = [{ ...g }, { key: '__count', label: 'Count', type: 'number' }];
      for (const a of aggregates) {
        if (a.fn === 'count') continue;
        const c = base.find((x) => x.key === a.column);
        if (!c) continue;
        cols.push({ key: `${a.fn}_${a.column}`, label: `${AGG_LABEL[a.fn]} of ${c.label}`, type: a.fn === 'avg' && c.type === 'number' ? 'number' : c.type });
      }
      return cols;
    },
  };
}

export const AGG_LABEL: Record<AggFn, string> = { count: 'Count', sum: 'Sum', avg: 'Average', min: 'Min', max: 'Max' };

const round = (n: number) => Math.round(n * 10) / 10;

export function sortRows(rows: Row[], sort: { column: string; dir: 'asc' | 'desc' } | undefined | null): Row[] {
  if (!sort?.column) return rows;
  const out = [...rows];
  out.sort((a, b) => {
    const va = a[sort.column];
    const vb = b[sort.column];
    if (va === vb) return 0;
    if (va === null || va === undefined || va === '') return 1;
    if (vb === null || vb === undefined || vb === '') return -1;
    const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : typeof va === 'boolean' ? Number(va) - Number(vb) : String(va).localeCompare(String(vb), undefined, { numeric: true });
    return sort.dir === 'asc' ? c : -c;
  });
  return out;
}

/** Plain-text value for CSV / tooltips. */
export function formatValue(v: unknown, type: ColumnType, currency = 'INR'): string {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'money':
      return fmtMoney(Number(v), currency);
    case 'number':
      return typeof v === 'number' ? fmtNumber(v) : String(v);
    case 'percent':
      return `${Number(v).toFixed(1).replace(/\.0$/, '')}%`;
    case 'duration':
      return fmtDuration(Number(v));
    case 'km':
      return `${Number(v).toFixed(1)} km`;
    case 'date':
      return fmtDate(String(v));
    case 'datetime':
      return fmtDateTime(String(v));
    case 'boolean':
      return v ? 'Yes' : 'No';
    case 'status':
      return statusLabel(String(v));
    default:
      return typeof v === 'string' && /^[A-Z_]+$/.test(v) && v.length > 2 ? humanize(v) : String(v);
  }
}

/** Raw-ish value for CSV export (numbers stay numbers so spreadsheets can sum them). */
export function csvValue(v: unknown, type: ColumnType): unknown {
  if (v === null || v === undefined) return '';
  if (type === 'boolean') return v ? 'Yes' : 'No';
  if (type === 'status') return statusLabel(String(v));
  if (type === 'datetime' && typeof v === 'string' && v) return fmtDateTime(v);
  return v;
}
