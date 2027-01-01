/**
 * Phase 11 §3.1–§3.3 (W3): the pure rules of a dashboard drawn from the server's layout — which dashboard a portal
 * opens with, what a card asks for, which chosen filters it does not use, and my own order and hidden cards.
 */
import type { FilterKind, Period, PeriodPreset } from '../types';
import type { DashboardChoiceRequest, DashboardFilter, DashboardLayout, DashboardList, DashboardWidget, WidgetDataRequest } from './types';

export type Portal = 'org' | 'mgr' | 'me';
/** The filters of a dashboard in the order shown; the layout says which of them its cards take. */
export const BOARD_FILTERS = [
  { param: 'nodeId', kind: 'NODE', label: 'insights.filters.node' },
  { param: 'territoryNodeId', kind: 'TERRITORY_NODE', label: 'insights.filters.territory' },
  { param: 'teamId', kind: 'TEAM', label: 'insights.filters.team' },
  { param: 'userId', kind: 'EMPLOYEE', label: 'insights.filters.employee' },
  { param: 'customerId', kind: 'CUSTOMER', label: 'insights.filters.customer' },
] as const satisfies readonly { param: DashboardFilter; kind: FilterKind; label: string }[];
export type BoardFilters = Partial<Record<DashboardFilter, string>>;

/**
 * The dashboard a portal opens with; the others stay one click away. The server's list is in the order of priority and
 * ends with the one everybody has (own figures): "My work" opens that one, the Organization portal the first. The team
 * portal opens the first too, except for a person who has the organization's dashboard as well: for them the one next to
 * the own figures, so that /mgr is about the team and not the organization once more.
 */
export function openingBoard(list: DashboardList, portal: Portal, seesOrganization: boolean): string | null {
  if (!list.length) return null;
  if (portal === 'me') return list[list.length - 1]!.key;
  if (portal === 'mgr' && seesOrganization && list.length > 2) return list[list.length - 2]!.key;
  return list[0]!.key;
}

/** Only what the card uses is asked for, so a filter it ignores never reloads it. */
export function cardRequest(w: Pick<DashboardWidget, 'usesPeriod' | 'usesFilters'>, period: Period, filters: BoardFilters, page = 1): WidgetDataRequest {
  const used = Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && w.usesFilters.includes(k as DashboardFilter)));
  return { ...(w.usesPeriod ? { period: period as WidgetDataRequest['period'] } : {}), ...used, ...(page > 1 ? { page } : {}) };
}
export const ignoredFilters = (w: Pick<DashboardWidget, 'usesFilters'>, filters: BoardFilters) => BOARD_FILTERS.filter((f) => filters[f.param] && !w.usesFilters.includes(f.param));

/** The period of a card: its own (a setting of the organization), else the dashboard's. */
export const cardPeriod = (w: Pick<DashboardWidget, 'config'>, period: Period): Period => (typeof w.config.period === 'string' ? { preset: w.config.period as PeriodPreset } : period);

// ---- my own choice (PUT /dashboards/:key/me) ----
export interface MyCard {
  id: string;
  title: string;
  shown: boolean;
}
export const myCards = (l: DashboardLayout): MyCard[] => l.widgets.map((w) => ({ id: w.id, title: w.title, shown: !w.hidden }));
export const choiceBody = (cards: readonly MyCard[], period: PeriodPreset | null): DashboardChoiceRequest => ({ hidden: cards.filter((c) => !c.shown).map((c) => c.id), order: cards.map((c) => c.id), period });
