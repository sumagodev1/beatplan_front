/**
 * Phase 11 §4.1 (W5): everything a report run depends on lives in the address — period, the common pickers, the
 * report's own filters, people who left, columns, order, search, page, page size and (§4.2a) the group whose rows are
 * shown — so Back, reload and a copied link show the same run. Values the definition does not know are ignored, never
 * sent. Changing a filter starts again at page 1.
 */
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { daysBetween } from '@/lib/time';
import { periodFromSearch, periodToSearch, presetDays } from '../period';
import type { FilterKind, Period } from '../types';
import type { ReportDefinition, ReportFilterField, ReportFilterValue, ReportRunRequest } from './schemas';

/** The common pickers this web offers: URL parameter = request field, kind of `/insights/filter-options`. */
export const REPORT_PICKERS = [
  { kind: 'NODE', param: 'nodeId', label: 'insights.filters.node' },
  { kind: 'TERRITORY_NODE', param: 'territoryNodeId', label: 'insights.filters.territory' },
  { kind: 'TEAM', param: 'teamId', label: 'insights.filters.team' },
  { kind: 'EMPLOYEE', param: 'userId', label: 'insights.filters.employee' },
  { kind: 'CUSTOMER', param: 'customerId', label: 'insights.filters.customer' },
  { kind: 'BEAT', param: 'beatId', label: 'insights.filters.beat' },
] as const satisfies readonly { kind: FilterKind; param: string; label: string }[];
export type ReportPicker = (typeof REPORT_PICKERS)[number];
export type PickerParam = ReportPicker['param'];

/** The own filter kinds this web offers; another kind is left out (the run works without it). */
export const OWN_FILTER_KINDS = ['SELECT', 'NUMBER', 'BOOLEAN'] as const;
const ownParam = (key: string) => `f.${key}`;
const PAGE_SIZES = [25, 50, 100] as const;

/** The pickers of a definition, in this web's order, kinds it does not know left out. */
export const pickersOf = (def: Pick<ReportDefinition, 'pickers'>) => REPORT_PICKERS.filter((p) => def.pickers.includes(p.kind));
export const ownFiltersOf = (def: Pick<ReportDefinition, 'filters'>) => def.filters.filter((f) => (OWN_FILTER_KINDS as readonly string[]).includes(f.kind));

/** The table a run shows: the report's own columns, or those of the rows behind one row. */
export const tableOf = (def: Pick<ReportDefinition, 'columns' | 'defaultColumns' | 'defaultSort' | 'detail'>, groupKey: string | null | undefined): Pick<ReportDefinition, 'columns' | 'defaultColumns' | 'defaultSort'> =>
  groupKey && def.detail ? def.detail : def;

function ownValue(f: ReportFilterField, raw: string | null): ReportFilterValue | undefined {
  if (raw === null || raw === '') return undefined;
  if (f.kind === 'BOOLEAN') return raw === 'true' ? true : undefined;
  if (f.kind === 'NUMBER') {
    if (!/^-?\d+$/.test(raw)) return undefined;
    const n = Number(raw);
    return (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max) ? undefined : n;
  }
  const known = new Set((f.options ?? []).map((o) => o.value));
  const list = raw.split(',').filter((v) => known.has(v));
  if (!list.length) return undefined;
  return f.single ? list.slice(0, 1) : list;
}

/** Days of a period that can be counted here (a period id is the server's: not checked here). */
export function periodLength(p: Period, today: string, weekStart: number): number | null {
  const d = 'preset' in p ? presetDays(p.preset, today, weekStart) : 'from' in p ? p : null;
  return d ? daysBetween(d.from, d.to) + 1 : null;
}

/** What decides which rows a report has, without the settings of the table that is shown. */
const rowsOf = (p: URLSearchParams) =>
  [...p]
    .filter(([k]) => !['cols', 'sort', 'q', 'page', 'group', 'view'].includes(k) && !k.startsWith('up.'))
    .map((x) => x.join('='))
    .sort()
    .join('&');

export function useReportState(def: ReportDefinition) {
  const [search, setSearch] = useSearchParams();
  const searchRef = useRef(search);
  useLayoutEffect(() => {
    searchRef.current = search;
  });
  const pickers = useMemo(() => pickersOf(def), [def]);
  const own = useMemo(() => ownFiltersOf(def), [def]);

  const state = useMemo(() => {
    const period = periodFromSearch(search, { preset: def.defaultPeriod });
    const ids: Partial<Record<PickerParam, string>> = {};
    for (const p of pickers) {
      const v = search.get(p.param);
      if (v) ids[p.param] = v;
    }
    const values: Record<string, ReportFilterValue> = {};
    for (const f of own) {
      const v = ownValue(f, search.get(ownParam(f.key)));
      if (v !== undefined) values[f.key] = v;
    }
    const includeInactive = def.includeInactive && search.get('inactive') === '1';
    // the rows behind a row have columns of their own (§4.2a no. 9)
    const groupKey = def.detail ? search.get('group') || null : null;
    const table = tableOf(def, groupKey);
    const keys = new Set(table.columns.map((c) => c.key));
    const asked = search
      .get('cols')
      ?.split(',')
      .filter((k) => keys.has(k));
    const columns = asked?.length ? [...new Set(asked)] : null;
    const [sortKey, sortDir] = (search.get('sort') ?? '').split(':');
    const sortable = table.columns.find((c) => c.key === sortKey && c.sortable);
    const sort = sortable && (sortDir === 'ASC' || sortDir === 'DESC') ? { key: sortKey, dir: sortDir as 'ASC' | 'DESC' } : null;
    const q = (search.get('q') ?? '').trim().slice(0, 80);
    const sizeRaw = Number(search.get('size'));
    const pageSize =
      (PAGE_SIZES as readonly number[]).includes(sizeRaw) && def.pageSizes.includes(sizeRaw)
        ? (sizeRaw as 25 | 50 | 100)
        : ((def.pageSizes.find((s) => (PAGE_SIZES as readonly number[]).includes(s)) ?? 25) as 25 | 50 | 100);
    const page = Math.max(1, Math.min(100_000, Number.parseInt(search.get('page') ?? '1', 10) || 1));
    return { period, ids, values, includeInactive, columns, sort, q, page, pageSize, groupKey };
  }, [search, def, pickers, own]);

  /** Change the address; anything but the page starts again at page 1. */
  const update = useCallback(
    (change: (next: URLSearchParams) => URLSearchParams | void, opts: { keepPage?: boolean; push?: boolean } = {}) => {
      const start = new URLSearchParams(searchRef.current);
      const next = change(start) ?? start;
      if (!opts.keepPage) next.delete('page');
      // other rows than before (period, filter, page size): the page of the groups kept for "Back to groups" is another one now
      if (rowsOf(next) !== rowsOf(searchRef.current)) next.delete('up.page');
      // the same address again (a double click on Next before the page was drawn) adds nothing to the history
      if (next.toString() === new URLSearchParams(searchRef.current).toString()) return;
      searchRef.current = next;
      setSearch(next, { replace: !opts.push });
    },
    [setSearch],
  );

  const actions = useMemo(
    () => ({
      setPeriod: (p: Period) => update((n) => periodToSearch(p, n)),
      setPicker: (param: PickerParam, id: string | null) => update((n) => void (id ? n.set(param, id) : n.delete(param))),
      setOwn: (f: ReportFilterField, v: ReportFilterValue | undefined) =>
        update((n) => {
          const k = ownParam(f.key);
          if (v === undefined || v === false || (Array.isArray(v) && !v.length)) n.delete(k);
          else n.set(k, Array.isArray(v) ? v.join(',') : String(v));
        }),
      setIncludeInactive: (on: boolean) => update((n) => void (on ? n.set('inactive', '1') : n.delete('inactive'))),
      setColumns: (cols: string[] | null) => update((n) => void (cols && cols.length ? n.set('cols', cols.join(',')) : n.delete('cols'))),
      setSort: (s: { key: string; dir: 'ASC' | 'DESC' } | null) => update((n) => void (s ? n.set('sort', `${s.key}:${s.dir}`) : n.delete('sort'))),
      setQ: (q: string) => update((n) => void (q.trim() ? n.set('q', q.trim().slice(0, 80)) : n.delete('q'))),
      setPage: (p: number) => update((n) => void (p > 1 ? n.set('page', String(p)) : n.delete('page')), { keepPage: true, push: true }),
      setPageSize: (s: number) => update((n) => void n.set('size', String(s))),
      /** A column closed to me (403 FIELD_NOT_ALLOWED, e.g. an old saved address): no sort, filter or choice of it. */
      forget: (field: string) =>
        update((n) => {
          const before = n.toString();
          if (n.get('sort')?.split(':')[0] === field) n.delete('sort');
          n.delete(ownParam(field));
          const cols = n
            .get('cols')
            ?.split(',')
            .filter((c) => c && c !== field);
          if (cols?.length) n.set('cols', cols.join(','));
          else n.delete('cols');
          if (n.toString() !== before) return;
          // the server names the column, and a filter of it may have another key (e.g. column `compliance`, filter
          // `below`): without a link in the definition, the report's own filters and the chosen order go
          for (const k of [...n.keys()]) if (k.startsWith('f.')) n.delete(k);
          n.delete('sort');
          if (n.toString() !== before) return;
          // nothing chosen at all: the report's usual order is the closed column; another column that may be sorted
          const other = tableOf(def, n.get('group')).columns.find((c) => c.sortable && c.key !== field);
          if (other) n.set('sort', `${other.key}:ASC`);
        }),
      /**
       * Columns, order, search and page belong to the table that is shown: they start afresh in the rows behind a row,
       * and those of the groups wait in the address (`up.…`) until "Back to groups".
       */
      setGroup: (g: string | null) =>
        update(
          (n) => {
            const inside = n.has('group');
            for (const k of ['cols', 'sort', 'q', 'page']) {
              const own = n.get(k);
              n.delete(k);
              if (g && !inside && own) n.set(`up.${k}`, own);
              if (g) continue;
              const before = n.get(`up.${k}`);
              n.delete(`up.${k}`);
              if (before) n.set(k, before);
            }
            if (g) n.set('group', g);
            else n.delete('group');
          },
          { push: true, keepPage: true },
        ),
    }),
    [update, def],
  );
  return { ...state, pickers, own, ...actions };
}
export type ReportState = ReturnType<typeof useReportState>;

/** The request of a run: only what is set; the server's defaults for the rest. */
export function runRequestOf(s: Pick<ReportState, 'period' | 'ids' | 'values' | 'includeInactive' | 'columns' | 'sort' | 'q' | 'page' | 'pageSize' | 'groupKey'>): ReportRunRequest {
  return {
    filters: { period: s.period, ...s.ids, ...s.values, ...(s.includeInactive ? { includeInactive: true } : {}) },
    ...(s.columns ? { columns: s.columns } : {}),
    ...(s.sort ? { sort: s.sort } : {}),
    ...(s.q ? { q: s.q } : {}),
    page: s.page,
    pageSize: s.pageSize,
    ...(s.groupKey ? { groupKey: s.groupKey } : {}),
  };
}
