/**
 * Phase 11 §8.2b: the filters of the figures in the in-browser mock — `GET /insights/filter-options` (for=KPI) and the
 * check of `filters` on `/kpis/values` and `/kpis/breakdown`. An option is offered exactly when the same id is accepted
 * as a filter; anything else answers 404 like the server. Never phone, e-mail or position.
 *
 * Scope per held surface key (dashboard.org.view, dashboard.team.view, report.standard.view): ORG opens everything,
 * REPORTING_SUBTREE / TERRITORY_SUBTREE the subtree of the caller's primary node in that tree, people by the rbac
 * mock's visible set. CUSTOMER is no filter of a KPI (the server offers none for=KPI).
 */
import { ApiError } from '@/api';
import { mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockVisibleUsers } from '@/features/rbac/mock';
import { mockPrimaryNodeOf, mockSubtreeNodeIds, mockTreeNodes } from '@/features/hierarchy/mock';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import type { FilterKind, FilterOption, FilterOptions, KpiFilters } from './types';

export const FIGURE_SURFACE_KEYS = ['dashboard.org.view', 'dashboard.team.view', 'report.standard.view'];
const FIGURE_KINDS: readonly FilterKind[] = ['NODE', 'TERRITORY_NODE', 'TEAM', 'EMPLOYEE'];
const TREE_OF: Partial<Record<FilterKind, string>> = { NODE: REPORTING_TREE, TERRITORY_NODE: TERRITORY_TREE };
const SUBTREE_OF: Record<string, string> = { [REPORTING_TREE]: 'REPORTING_SUBTREE', [TERRITORY_TREE]: 'TERRITORY_SUBTREE' };
const SEPARATOR = ' / ';
const MAX_CODES = 30;

const invalid = (issues: { path: string; code: string; params?: Record<string, unknown> }[]) =>
  new ApiError({ code: 'VALIDATION_FAILED', message: 'Request validation failed', status: 400, details: issues });
const notFound = () => new ApiError({ code: 'NOT_FOUND', message: 'Not found', status: 404 });

type Ctx = { tenantId: string; userId: string; today: string; surfaces: string[] };
type Scope = { surface: string; dataScope: string };

const scopesOf = (c: Ctx): Scope[] => {
  const by = authzOf(c.tenantId, c.userId).scopesByPermission;
  return c.surfaces.map((surface) => ({ surface, dataScope: by[surface]?.dataScope ?? 'OWN' }));
};

/** The nodes of a tree the caller's figures open (tree order, path from the first node in scope down to the parent). */
function nodesOf(c: Ctx, tree: string): FilterOption[] | null {
  const able = scopesOf(c).filter((s) => s.dataScope === 'ORG' || s.dataScope === SUBTREE_OF[tree]);
  if (!able.length) return null;
  const all = mockTreeNodes(c.tenantId, tree).filter((n) => n.status === 'ACTIVE');
  const open = new Set<string>();
  for (const s of able) {
    if (s.dataScope === 'ORG') all.forEach((n) => open.add(n.id));
    else {
      const home = mockPrimaryNodeOf(c.tenantId, c.userId, tree, c.today);
      if (home) mockSubtreeNodeIds(c.tenantId, home).forEach((id) => open.add(id));
    }
  }
  const byId = new Map(all.map((n) => [n.id, n]));
  const chain = (id: string) => {
    const out: typeof all = [];
    for (let n = byId.get(id); n; n = n.parentId ? byId.get(n.parentId) : undefined) out.unshift(n);
    return out;
  };
  return all
    .filter((n) => open.has(n.id))
    .map((n) => {
      const line = chain(n.id);
      const above = line.slice(0, -1).filter((a) => open.has(a.id));
      return { sortKey: line.map((a) => `${a.name}\u0001${a.id}`), option: { id: n.id, code: n.code, name: n.name, ...(above.length ? { path: above.map((a) => a.name).join(SEPARATOR) } : {}) } };
    })
    .sort((x, y) => {
      for (let i = 0; i < Math.min(x.sortKey.length, y.sortKey.length); i++) if (x.sortKey[i] !== y.sortKey[i]) return x.sortKey[i] < y.sortKey[i] ? -1 : 1;
      return x.sortKey.length - y.sortKey.length;
    })
    .map((x) => x.option);
}

/** People the figures open: all with ORG scope, else those the rbac mock shows for the surface key. */
function peopleOf(c: Ctx, includeInactive: boolean): FilterOption[] {
  const scopes = scopesOf(c);
  const org = scopes.some((s) => s.dataScope === 'ORG');
  const visible = new Set<string>();
  for (const s of scopes) {
    const v = mockVisibleUsers(c.tenantId, c.userId, s.surface);
    if (v === 'ALL') mockTenantUsers(c.tenantId).forEach((u) => visible.add(u.id));
    else v.forEach((id) => visible.add(id));
  }
  const seenNodes = new Set((nodesOf(c, REPORTING_TREE) ?? []).map((n) => n.id));
  const nodes = new Map(mockTreeNodes(c.tenantId, REPORTING_TREE).map((n) => [n.id, n.name]));
  return mockTenantUsers(c.tenantId)
    .filter((u) => (org || visible.has(u.id)) && (includeInactive || u.status === 'ACTIVE'))
    .map((u) => {
      const node = mockPrimaryNodeOf(c.tenantId, u.id, REPORTING_TREE, c.today);
      return {
        id: u.id,
        code: u.employeeCode ?? null,
        name: u.name,
        ...(node && seenNodes.has(node) ? { path: nodes.get(node) } : {}),
        ...(u.status !== 'ACTIVE' ? { inactive: true as const } : {}),
      };
    })
    .sort((x, y) => x.name.localeCompare(y.name) || (x.id < y.id ? -1 : 1));
}

/** Teams with a member today whom the EMPLOYEE rule offers. */
function teamsOf(c: Ctx): FilterOption[] {
  const people = new Set(peopleOf(c, false).map((p) => p.id));
  const t = mockOrgCoreTenant(c.tenantId);
  const members = (t.members ?? []).filter((m) => m.effectiveFrom <= c.today && (m.effectiveTo === null || m.effectiveTo >= c.today) && people.has(m.userId));
  return (t.teams ?? [])
    .filter((x) => x.active && members.some((m) => m.teamId === x.id))
    .map((x) => ({ id: x.id, code: x.code, name: x.name }))
    .sort((x, y) => x.name.localeCompare(y.name) || (x.id < y.id ? -1 : 1));
}

/** The members of a team today. */
export function mockTeamMembers(tenantId: string, teamId: string, today: string): string[] {
  const t = mockOrgCoreTenant(tenantId);
  return (t.members ?? []).filter((m) => m.teamId === teamId && m.effectiveFrom <= today && (m.effectiveTo === null || m.effectiveTo >= today)).map((m) => m.userId);
}

function optionsOf(c: Ctx, kind: FilterKind, includeInactive: boolean): FilterOption[] | null {
  const tree = TREE_OF[kind];
  if (tree) return nodesOf(c, tree);
  if (kind === 'EMPLOYEE') return peopleOf(c, includeInactive);
  if (kind === 'TEAM') return teamsOf(c);
  return null;
}

/** The ids a screen with these keys accepts as a filter of this kind (the keys the caller holds; none → nothing). */
export function offeredIds(tenantId: string, userId: string, keys: readonly string[], kind: FilterKind, today: string): Set<string> {
  const perms = new Set(authzOf(tenantId, userId).permissions);
  const surfaces = keys.filter((k) => perms.has(k));
  if (!surfaces.length) return new Set();
  return new Set((optionsOf({ tenantId, userId, today, surfaces }, kind, true) ?? []).map((o) => o.id));
}

/** The kinds a calendar or a map is filtered by (B9 PLACE_KINDS: a node of either tree, or a person). */
const LAYER_KINDS: readonly FilterKind[] = ['NODE', 'TERRITORY_NODE', 'EMPLOYEE'];

/**
 * GET /insights/filter-options for=CALENDAR | MAP (B9): one set per layer, its key; no `key`. The
 * caller's held layer keys are passed in `c.surfaces`; none → 403.
 */
export function mockLayerFilterOptions(c: Ctx, q: URLSearchParams): FilterOptions {
  const kind = q.get('kind') as FilterKind | null;
  const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(q.get('pageSize') ?? 20) || 20));
  if (!kind || !['NODE', 'TERRITORY_NODE', 'TEAM', 'EMPLOYEE', 'CUSTOMER'].includes(kind)) throw invalid([{ path: 'kind', code: 'NOT_IN_LIST' }]);
  if (!c.surfaces.length) throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403 });
  return pageOf(c, q, kind, LAYER_KINDS, page, pageSize);
}

/** §4 (B6a): the pickers of one report (`for=REPORT&key=<code>`); the report itself is checked by the caller. */
export function mockReportFilterOptions(c: Ctx, q: URLSearchParams, kinds: readonly FilterKind[]): FilterOptions {
  const kind = q.get('kind') as FilterKind | null;
  const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(q.get('pageSize') ?? 20) || 20));
  if (!kind || !['NODE', 'TERRITORY_NODE', 'TEAM', 'EMPLOYEE', 'CUSTOMER', 'BEAT'].includes(kind)) throw invalid([{ path: 'kind', code: 'NOT_IN_LIST' }]);
  return pageOf(c, q, kind, kinds, page, pageSize);
}

/**
 * The server takes uuids only (`z.uuid()`): anything else is 400 before any lookup, so a hand-typed id never reads as
 * "no longer offered". The demo's own ids (`emp_k3f9a2c1`, from `uid()`) stand in for uuids here.
 */
const ID_SHAPE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z]+_[a-z0-9_]+)$/i;
export function idShapeIssues(entries: readonly [path: string, id: string][]): { path: string; code: 'INVALID' }[] {
  return entries.filter(([, id]) => !ID_SHAPE.test(id)).map(([path]) => ({ path, code: 'INVALID' }));
}

function pageOf(c: Ctx, q: URLSearchParams, kind: FilterKind, kinds: readonly FilterKind[], page: number, pageSize: number): FilterOptions {
  const includeInactive = q.get('includeInactive') === 'true';
  if (includeInactive && !scopesOf(c).every((s) => s.dataScope === 'ORG')) throw invalid([{ path: 'includeInactive', code: 'NOT_ALLOWED' }]);
  const none: FilterOptions = { available: false, items: [], page, hasMore: false };
  if (!kinds.includes(kind)) return none;
  const ids = q.get('ids')?.split(',').filter(Boolean) ?? null;
  const badIds = idShapeIssues((ids ?? []).map((id, i) => [`ids.${i}`, id]));
  if (badIds.length) throw invalid(badIds);
  const all = optionsOf(c, kind, includeInactive || !!ids);
  if (!all) return none;
  if (ids) return { available: true, items: all.filter((o) => ids.includes(o.id)), page, hasMore: false };
  const text = q.get('q')?.toLowerCase();
  const found = text ? all.filter((o) => o.name.toLowerCase().includes(text) || (o.code ?? '').toLowerCase().includes(text)) : all;
  const slice = found.slice((page - 1) * pageSize, page * pageSize + 1);
  return { available: true, items: slice.slice(0, pageSize), page, hasMore: slice.length > pageSize };
}

/** GET /insights/filter-options for=KPI (§8.2b). `usable` = the caller holds a surface key and one figure is open. */
export function mockFilterOptions(c: Ctx, q: URLSearchParams, codes: { known: (code: string) => boolean; usable: (codes: string[]) => 'OK' | 'MODULE' | 'FORBIDDEN' }): FilterOptions {
  const forScreen = q.get('for');
  const kind = q.get('kind') as FilterKind | null;
  const page = Math.max(1, Number(q.get('page') ?? 1) || 1);
  const pageSize = Math.min(50, Math.max(1, Number(q.get('pageSize') ?? 20) || 20));
  if (forScreen !== 'KPI') throw invalid([{ path: 'for', code: 'NOT_ALLOWED' }]);
  if (!kind || !['NODE', 'TERRITORY_NODE', 'TEAM', 'EMPLOYEE', 'CUSTOMER'].includes(kind)) throw invalid([{ path: 'kind', code: 'NOT_IN_LIST' }]);
  const list = [...new Set((q.get('key') ?? '').split(',').filter(Boolean))];
  if (!list.length) throw invalid([{ path: 'key', code: 'REQUIRED' }]);
  if (list.length > MAX_CODES) throw invalid([{ path: 'key', code: 'OUT_OF_RANGE', params: { max: MAX_CODES } }]);
  const unknown = list.find((code) => !codes.known(code));
  if (unknown) throw invalid([{ path: 'key', code: 'UNKNOWN_KPI', params: { code: unknown } }]);
  const usable = codes.usable(list);
  if (usable === 'MODULE') throw new ApiError({ code: 'MODULE_NOT_ENABLED', message: 'This module is not enabled', status: 403, details: { key: list } });
  if (usable === 'FORBIDDEN') throw new ApiError({ code: 'FORBIDDEN', message: 'You do not have access to this function', status: 403 });
  return pageOf(c, q, kind, FIGURE_KINDS, page, pageSize);
}

/**
 * The filters of a figures request: not with a person's figures (400 NOT_ALLOWED per key), every id one the options
 * offer (else 404). Answers the people the filters leave (null = no person filter) and the nodes they name.
 */
export function checkFigureFilters(c: Ctx, filters: KpiFilters | undefined, personSubject: boolean): { userIds: Set<string> | null; nodes: { tree: string; id: string; top: boolean }[] } {
  const given = Object.entries(filters ?? {}).filter(([, v]) => v !== undefined) as [keyof KpiFilters, string][];
  if (!given.length) return { userIds: null, nodes: [] };
  const badIds = idShapeIssues(given.map(([k, id]) => [`filters.${k}`, id]));
  if (badIds.length) throw invalid(badIds);
  if (personSubject) throw invalid(given.map(([k]) => ({ path: `filters.${k}`, code: 'NOT_ALLOWED' })));
  let userIds: Set<string> | null = null;
  const narrow = (ids: Iterable<string>) => {
    const next = new Set(ids);
    userIds = userIds ? new Set([...userIds].filter((x) => next.has(x))) : next;
  };
  const nodes: { tree: string; id: string; top: boolean }[] = [];
  for (const [k, id] of given) {
    if (k === 'userId') {
      if (!peopleOf(c, true).some((p) => p.id === id)) throw notFound();
      narrow([id]);
    } else if (k === 'teamId') {
      if (!teamsOf(c).some((x) => x.id === id)) throw notFound();
      narrow(mockTeamMembers(c.tenantId, id, c.today));
    } else {
      const tree = k === 'nodeId' ? REPORTING_TREE : TERRITORY_TREE;
      if (!(nodesOf(c, tree) ?? []).some((n) => n.id === id)) throw notFound();
      const node = mockTreeNodes(c.tenantId, tree).find((n) => n.id === id);
      nodes.push({ tree, id, top: !node?.parentId });
    }
  }
  return { userIds, nodes };
}
