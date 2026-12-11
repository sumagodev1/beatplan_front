/** Builder configuration <-> SavedReport encoding and the query runner shared by the builder and export regeneration. */
import type { ReportFilter, SavedReport, Terminology, Workspace } from '@/types';
import type { DateRangeISO } from '@/lib/kpi';
import { buildRows, datasetMeta, type ColumnDef, type DatasetMeta, type Row } from './datasets';
import { applyFilters, groupRows, sortRows, type AggFn, type Aggregate } from './query';

export interface BuilderConfig {
  dataset: string;
  columns: string[];
  aggregates: Aggregate[];
  filters: ReportFilter[];
  groupBy: string;
  sort: { column: string; dir: 'asc' | 'desc' } | null;
}

const AGG_FNS: AggFn[] = ['count', 'sum', 'avg', 'min', 'max'];

/** SavedReport has no aggregates field: aggregates are stored in `columns` as "fn:column" (e.g. "sum:orderValue"). */
export function encodeColumns(columns: string[], aggregates: Aggregate[]): string[] {
  return [...columns, ...aggregates.filter((a) => a.fn !== 'count').map((a) => `${a.fn}:${a.column}`)];
}

export function decodeView(v: SavedReport): BuilderConfig {
  const columns: string[] = [];
  const aggregates: Aggregate[] = [];
  for (const c of v.columns) {
    const m = /^(\w+):(.+)$/.exec(c);
    if (m && AGG_FNS.includes(m[1] as AggFn)) aggregates.push({ fn: m[1] as AggFn, column: m[2] });
    else columns.push(c);
  }
  return { dataset: v.dataset, columns, aggregates, filters: v.filters.map((f) => ({ ...f })), groupBy: v.groupBy ?? '', sort: v.sort ?? null };
}

export interface QueryResult {
  meta: DatasetMeta;
  baseCount: number;
  filteredCount: number;
  rows: Row[];
  columns: ColumnDef[];
  grouped: boolean;
}

export function runQuery(ws: Workspace, term: Terminology, cfg: BuilderConfig, range: DateRangeISO, scopeIds: Set<string> | null): QueryResult | null {
  const meta = datasetMeta(ws, cfg.dataset, term);
  if (!meta) return null;
  const base = buildRows(ws, cfg.dataset, { range, employeeIds: scopeIds, term });
  const filtered = applyFilters(base, cfg.filters, meta.columns);
  if (cfg.groupBy && meta.columns.some((c) => c.key === cfg.groupBy)) {
    const g = groupRows(filtered, cfg.groupBy, cfg.aggregates);
    const columns = g.columns(meta.columns);
    const sort = cfg.sort && columns.some((c) => c.key === cfg.sort!.column) ? cfg.sort : { column: '__count', dir: 'desc' as const };
    return { meta, baseCount: base.length, filteredCount: filtered.length, rows: sortRows(g.rows, sort), columns, grouped: true };
  }
  const columns = cfg.columns.map((k) => meta.columns.find((c) => c.key === k)).filter((c): c is ColumnDef => !!c);
  const sort = cfg.sort && meta.columns.some((c) => c.key === cfg.sort!.column) ? cfg.sort : null;
  return {
    meta,
    baseCount: base.length,
    filteredCount: filtered.length,
    rows: sortRows(filtered, sort),
    columns: columns.length ? columns : meta.columns.filter((c) => meta.defaultColumns.includes(c.key)),
    grouped: false,
  };
}
