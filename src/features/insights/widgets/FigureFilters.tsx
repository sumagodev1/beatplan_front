/**
 * Phase 11 W2 (§3.3 "Filters", §8.2b): the filters of a dashboard or a figures screen — reporting node, territory node,
 * team and employee. They work together (AND), offer only what the screen's figures accept (`for=KPI` with the
 * screen's codes) and are kept in the URL. A choice from the URL is checked first; the screen asks for figures only
 * once every such choice is checked (`ready`), so it never shows figures for a choice the server no longer offers.
 * A kind the caller's scope can never open has no picker (FilterPicker leaves it out). Never on a person's figures.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { t, type MessageKey } from '@/i18n';
import { insightsApi } from '../api';
import { FilterPicker, type FetchFilterOptions } from '../FilterPicker';
import type { ChoiceCheck } from '../states';
import type { FilterFor, FilterKind, KpiFilters } from '../types';

/** The URL parameter, the request field and the option kind of each filter, in the order shown. */
export const FIGURE_FILTERS = [
  { param: 'nodeId', kind: 'NODE', label: 'insights.filters.node' },
  { param: 'territoryNodeId', kind: 'TERRITORY_NODE', label: 'insights.filters.territory' },
  { param: 'teamId', kind: 'TEAM', label: 'insights.filters.team' },
  { param: 'userId', kind: 'EMPLOYEE', label: 'insights.filters.employee' },
] as const satisfies readonly { param: keyof KpiFilters; kind: FilterKind; label: string }[];

/** One filter of a screen; the dashboards add the customer (dashboards/boardModel.ts). */
export type FilterDef = { param: string; kind: FilterKind; label: MessageKey };
const paramsOf = <F,>(f: F) => f as Partial<Record<string, string>>;

/** The filters in the URL, a setter, and whether every choice from the URL has been checked. */
export function useFigureFilters<F extends Partial<Record<string, string>> | KpiFilters = KpiFilters>(defs: readonly FilterDef[] = FIGURE_FILTERS) {
  const [search, setSearch] = useSearchParams();
  const filters = useMemo(() => {
    const f: Partial<Record<string, string>> = {};
    for (const { param } of defs) {
      const v = search.get(param);
      if (v) f[param] = v;
    }
    return f as F;
  }, [search, defs]);
  // which value of each filter is known to be offered: checked from the URL, or picked from the options
  const [offered, setOffered] = useState<Partial<Record<string, string>>>({});
  const filtersRef = useRef(filters);
  // react-router's updater gets the search of the last render: two changes in one tick build on this one instead
  const searchRef = useRef(search);
  useLayoutEffect(() => {
    filtersRef.current = filters;
    searchRef.current = search;
  });
  const setFilter = useCallback(
    (param: string, id: string | null) => {
      if (id) setOffered((x) => ({ ...x, [param]: id }));
      const next = new URLSearchParams(searchRef.current);
      if (id) next.set(param, id);
      else next.delete(param);
      searchRef.current = next;
      setSearch(next, { replace: true });
    },
    [setSearch],
  );
  // a choice from the URL counts once the picker found it offered; a removed one leaves the URL through setFilter
  const onChecked = useCallback((param: string, c: ChoiceCheck) => {
    const value = paramsOf(filtersRef.current)[param];
    if (c === 'kept' && value) setOffered((x) => (x[param] === value ? x : { ...x, [param]: value }));
  }, []);
  const ready = defs.every(({ param }) => !paramsOf(filters)[param] || offered[param] === paramsOf(filters)[param]);
  return { filters, setFilter, ready, onChecked };
}

export interface FigureFiltersProps {
  /** The KPI codes of every card of the screen: an option is offered when one of them accepts it. */
  codes?: readonly string[];
  /** Another screen than one of figures: its kind and key (`for=DASHBOARD&key=<template key>`, §3.3). */
  for?: FilterFor;
  filterKey?: string;
  defs?: readonly FilterDef[];
  state: { filters: object; setFilter: (param: string, id: string | null) => void; onChecked: (param: string, c: ChoiceCheck) => void };
  fetchOptions?: FetchFilterOptions;
  testId: string;
}

export function FigureFilters({ codes, for: forScreen = 'KPI', filterKey, defs = FIGURE_FILTERS, state, fetchOptions = insightsApi.filterOptions, testId }: FigureFiltersProps) {
  const key = useMemo(() => filterKey ?? [...new Set(codes)].join(','), [codes, filterKey]);
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid={testId} role="group" aria-label={t('insights.filters.title')}>
      {defs.map(({ param, kind, label }) => (
        <FilterPicker
          key={param}
          id={`${testId}-${param}`}
          label={t(label)}
          for={forScreen}
          filterKey={key}
          kind={kind}
          value={paramsOf(state.filters)[param] ?? null}
          onChange={(id) => state.setFilter(param, id)}
          onChecked={(c) => state.onChecked(param, c)}
          fetchOptions={fetchOptions}
        />
      ))}
    </div>
  );
}
