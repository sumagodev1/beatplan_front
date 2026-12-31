/**
 * Phase 11 §5.3 (W5): the pure rules of the builder — what a field can be asked, which value an operator needs, what is
 * still missing before the question can be sent, and the clean request. The server checks everything again (the web
 * decides nothing about access); these rules only keep a person from sending a question that is not finished.
 */
import type { MessageKey } from '@/i18n';
import { AGGREGATE_FNS, BUILDER_LIMITS, BUILDER_OPERATORS, type AggregateFn, type BuilderDataset, type BuilderField, type BuilderFilter, type BuilderOperator, type FilterScalar, type ReportQuery } from './schemas';

export const emptyQuery = (dataset: string): ReportQuery => ({ dataset, columns: [], filters: [], groupBy: [], aggregates: [], rollups: [], sort: [] });

export const fieldOf = (d: Pick<BuilderDataset, 'fields'>, key: string | undefined): BuilderField | undefined => d.fields.find((f) => f.key === key);
/** The operators the server names for a field that this web can fill in, in the server's order. */
export const operatorsOf = (f: Pick<BuilderField, 'operators'>): BuilderOperator[] => f.operators.filter((o): o is BuilderOperator => (BUILDER_OPERATORS as readonly string[]).includes(o));
export const functionsOf = (f: Pick<BuilderField, 'aggregates'>): AggregateFn[] => f.aggregates.filter((a): a is AggregateFn => (AGGREGATE_FNS as readonly string[]).includes(a));

/** What a person has to give for an operator. */
export type ValueKind = 'NONE' | 'DAYS' | 'LIST' | 'RANGE' | 'ONE';
export function valueKindOf(op: BuilderOperator): ValueKind {
  if (op === 'isEmpty' || op === 'isNotEmpty' || op === 'thisWeek' || op === 'thisMonth') return 'NONE';
  if (op === 'lastDays') return 'DAYS';
  if (op === 'in' || op === 'notIn') return 'LIST';
  if (op === 'between') return 'RANGE';
  return 'ONE';
}
/** How a single value of a field type is entered; a type this web does not know is written as text. */
export type InputKind = 'TEXT' | 'NUMBER' | 'DATE' | 'TIME' | 'BOOLEAN' | 'CODED' | 'LOOKUP';
export function inputKindOf(f: Pick<BuilderField, 'type' | 'values'>): InputKind {
  switch (f.type) {
    case 'number':
    case 'money':
    case 'percent':
    case 'duration':
    case 'km':
    case 'meters':
      return 'NUMBER';
    case 'date':
    case 'datetime':
      return 'DATE';
    case 'time':
      return 'TIME';
    case 'boolean':
      return 'BOOLEAN';
    case 'status':
    case 'master':
      return f.values?.length ? 'CODED' : 'LOOKUP';
    case 'user':
    case 'node':
    case 'customer':
      return 'LOOKUP';
    default:
      return 'TEXT';
  }
}
export const isDateType = (type: string) => type === 'date' || type === 'datetime';

/** The first question about a field: its first operator that asks for the usual value. */
export function newFilter(f: BuilderField): BuilderFilter {
  const ops = operatorsOf(f);
  const op = (['in', 'contains', 'eq'] as const).find((o) => ops.includes(o) && (o !== 'in' || ['CODED', 'LOOKUP'].includes(inputKindOf(f)))) ?? ops[0] ?? 'isNotEmpty';
  return { field: f.key, op };
}
/** Another operator: the value stays only when it still fits. */
export function withOperator(x: BuilderFilter, op: BuilderOperator): BuilderFilter {
  const { value, ...rest } = x;
  return valueKindOf(op) === valueKindOf(x.op) && value !== undefined ? { ...rest, op, value } : { ...rest, op };
}

/** A value of a stored view that I may not read (§5.4). */
export const isWithheld = (v: unknown): boolean => {
  const one = (x: unknown) => typeof x === 'object' && x !== null && ('restricted' in x || 'hidden' in x);
  return Array.isArray(v) ? v.some(one) : one(v);
};

const NUMBER = /^-?\d{1,15}(\.\d{1,6})?$/;
const filled = (v: FilterScalar | undefined) => v !== undefined && v !== '' && v !== null;
/** Whether a filter can be sent. */
export function filterReady(f: Pick<BuilderField, 'type' | 'values'> | undefined, x: BuilderFilter): boolean {
  // a value withheld from me is not mine to send: it has to be chosen anew
  if (!f || isWithheld(x.value)) return false;
  const numeric = inputKindOf(f) === 'NUMBER';
  const good = (v: FilterScalar | undefined) => filled(v) && (!numeric || typeof v === 'number' || NUMBER.test(String(v)));
  switch (valueKindOf(x.op)) {
    case 'NONE':
      return true;
    case 'DAYS':
      return typeof x.value === 'number' && Number.isInteger(x.value) && x.value >= 1 && x.value <= BUILDER_LIMITS.days;
    case 'LIST':
      return Array.isArray(x.value) && x.value.length > 0 && x.value.every(good);
    case 'RANGE':
      return Array.isArray(x.value) && x.value.length === 2 && x.value.every(good);
    case 'ONE':
      return !Array.isArray(x.value) && good(x.value);
  }
}

export type Problems = Record<string, MessageKey>;
/** What is missing, at the paths the server uses too; empty = the question can be sent. */
export function problemsOf(q: ReportQuery, d: BuilderDataset): Problems {
  const out: Problems = {};
  const grouped = isGrouped(q);
  if (!grouped && !q.columns.length) out.columns = 'insights.builder.need.columns';
  if (grouped && !q.aggregates.length && !q.groupBy.length) out.groupBy = 'insights.builder.need.groups';
  q.filters.forEach((x, i) => {
    if (!filterReady(fieldOf(d, x.field), x)) out[`filters.${i}.value`] = 'insights.builder.need.value';
  });
  q.aggregates.forEach((a, i) => {
    if (a.fn !== 'COUNT' && !a.field) out[`aggregates.${i}.field`] = 'insights.builder.need.field';
  });
  q.rollups.forEach((r, i) => {
    const rel = d.relations.find((x) => x.key === r.relation);
    if (r.fn !== 'COUNT' && !r.field) out[`rollups.${i}.field`] = 'insights.builder.need.field';
    (r.filters ?? []).forEach((x, j) => {
      if (!rel || !filterReady(rel.fields.find((f) => f.key === x.field), x)) out[`rollups.${i}.filters.${j}.value`] = 'insights.builder.need.value';
    });
  });
  if (q.chart && !q.chart.y.length) out['chart.y'] = 'insights.builder.need.series';
  return out;
}

export const isGrouped = (q: Pick<ReportQuery, 'groupBy' | 'aggregates'>) => q.groupBy.length > 0 || q.aggregates.length > 0;

/** The names an answer can be ordered by: shown fields or groups, totals and related totals; for rows any sortable field. */
export function sortKeysOf(q: ReportQuery, d: BuilderDataset): string[] {
  const totals = [...q.aggregates.map((_, i) => `aggregate:${i}`), ...q.rollups.map((_, i) => `rollup:${i}`)];
  if (isGrouped(q)) return [...q.groupBy.map((g) => g.field).filter((k) => fieldOf(d, k)?.sortable), ...totals];
  const shown = q.columns.map((c) => c.field).filter((k) => fieldOf(d, k)?.sortable);
  return [...shown, ...d.fields.filter((f) => f.sortable && !shown.includes(f.key)).map((f) => f.key), ...q.rollups.map((_, i) => `rollup:${i}`)];
}
/** Totals a chart can draw: numbers of my totals (never a limited distance, §4.2d). */
export const chartSeriesOf = (q: ReportQuery, d: BuilderDataset): string[] =>
  q.aggregates.flatMap((a, i) => (a.fn !== 'COUNT' && a.fn !== 'COUNT_DISTINCT' && fieldOf(d, a.field)?.type === 'meters' ? [] : [`aggregate:${i}`]));

/** After a change: order and chart name only what is still there; what no longer fits goes. */
export function tidy(q: ReportQuery, d: BuilderDataset): ReportQuery {
  const next: ReportQuery = isGrouped(q) ? { ...q, columns: [] } : { ...q };
  const keys = new Set(sortKeysOf(next, d));
  next.sort = next.sort.filter((s) => keys.has(s.by));
  if (next.chart) {
    const x = next.groupBy.some((g) => g.field === next.chart!.x) ? next.chart.x : next.groupBy[0]?.field;
    const series = chartSeriesOf(next, d);
    const y = next.chart.y.filter((k) => series.includes(k));
    if (!x || !series.length) delete next.chart;
    else next.chart = { ...next.chart, x, y: y.length ? y : [series[0]!] };
  }
  return next;
}

/** `aggregate:2` → what is left after the second total is taken away: later places move up by one. */
export function removeTotal(q: ReportQuery, list: 'aggregates' | 'rollups', at: number): ReportQuery {
  const prefix = list === 'aggregates' ? 'aggregate:' : 'rollup:';
  const moved = (k: string): string | null => {
    if (!k.startsWith(prefix)) return k;
    const n = Number(k.slice(prefix.length));
    return n === at ? null : n > at ? `${prefix}${n - 1}` : k;
  };
  const next = { ...q, [list]: q[list].filter((_, i) => i !== at) } as ReportQuery;
  next.sort = q.sort.flatMap((s) => {
    const by = moved(s.by);
    return by ? [{ ...s, by }] : [];
  });
  if (q.chart) next.chart = { ...q.chart, y: q.chart.y.map(moved).filter((k): k is string => k !== null) };
  return next;
}

const scalar = (f: Pick<BuilderField, 'type' | 'values'> | undefined, v: FilterScalar): FilterScalar => (f && inputKindOf(f) === 'NUMBER' && typeof v === 'string' ? Number(v) : typeof v === 'string' ? v.trim() : v);
function cleanFilter(f: BuilderField | undefined, x: BuilderFilter): BuilderFilter {
  if (valueKindOf(x.op) === 'NONE') return { field: x.field, op: x.op };
  const value = Array.isArray(x.value) ? (x.value.map((v) => scalar(f, v)) as (string | number)[]) : x.value === undefined ? undefined : scalar(f, x.value);
  return { field: x.field, op: x.op, ...(value === undefined ? {} : { value }) };
}
const named = <T extends { label?: string }>(x: T): T => {
  const label = x.label?.trim();
  const { label: _l, ...rest } = x;
  return (label ? { ...rest, label } : rest) as T;
};
/** The request: numbers as numbers, texts trimmed, no empty names (the server is strict). */
export function requestOf(q: ReportQuery, d: BuilderDataset): ReportQuery {
  return {
    dataset: q.dataset,
    ...(q.period ? { period: q.period } : {}),
    ...(q.dateField ? { dateField: q.dateField } : {}),
    columns: q.columns.map(named),
    filters: q.filters.map((x) => cleanFilter(fieldOf(d, x.field), x)),
    groupBy: q.groupBy.map((g) => ({ field: g.field, ...(g.bucket ? { bucket: g.bucket } : {}) })),
    aggregates: q.aggregates.map((a) => named({ fn: a.fn, ...(a.field ? { field: a.field } : {}), ...(a.label ? { label: a.label } : {}) })),
    rollups: q.rollups.map((r) => {
      const rel = d.relations.find((x) => x.key === r.relation);
      return named({
        relation: r.relation,
        fn: r.fn,
        ...(r.field ? { field: r.field } : {}),
        ...(r.filters?.length ? { filters: r.filters.map((x) => cleanFilter(rel?.fields.find((f) => f.key === x.field), x)) } : {}),
        ...(r.label ? { label: r.label } : {}),
      });
    }),
    sort: q.sort,
    ...(q.chart ? { chart: q.chart } : {}),
  };
}

const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
/** A stored query as the builder edits it (the server fills its defaults; an older one may lack a list). */
export function queryOfView(raw: unknown): ReportQuery | null {
  if (typeof raw !== 'object' || raw === null || typeof (raw as { dataset?: unknown }).dataset !== 'string') return null;
  const q = raw as Partial<ReportQuery> & { dataset: string };
  return {
    dataset: q.dataset,
    ...(q.period ? { period: q.period } : {}),
    ...(q.dateField ? { dateField: q.dateField } : {}),
    columns: list(q.columns),
    filters: list(q.filters),
    groupBy: list(q.groupBy),
    aggregates: list(q.aggregates),
    rollups: list(q.rollups),
    sort: list(q.sort),
    ...(q.chart ? { chart: q.chart } : {}),
  };
}

/** Move an entry of a list one place up or down. */
export function move<T>(items: readonly T[], from: number, by: -1 | 1): T[] {
  const to = from + by;
  if (to < 0 || to >= items.length) return [...items];
  const next = [...items];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
