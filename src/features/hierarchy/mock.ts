/**
 * In-browser mock of the Phase 5 contract (PHASE5_CONTRACT.md, `/admin/hierarchy/*`) for VITE_API_MODE=mock: trees,
 * levels with settings, nodes with a maintained closure table, effective-dated assignments (assign / end / transfer,
 * back-dating rule), unplaced people, quotas on every write (409 QUOTA_EXCEEDED / HIERARCHY_LIMIT_EXCEEDED), restructure
 * preview → apply with a preview token bound to the tree version (409 CONFLICT STALE_PREVIEW), history snapshots for
 * "as of" queries and the support integrity check.
 *
 * Server rules mirrored here: a node's level is the next active level below its parent's; codes are unique per tree
 * among live nodes; moves never create cycles; assignments are closed with `effectiveTo`, never deleted; one primary
 * assignment per user and tree on any date; every write needs a reason and bumps the tree version and the caller's
 * `authzVersion` (scope change). It also installs the Phase 5 hooks of the RBAC mock: subtree data scopes come from
 * the tree and `reportsToUserId` becomes derived (PATCH answers 400 REPORTS_TO_DERIVED).
 *
 * State per organization is kept in localStorage (`mockHierarchy`). A sample organization is seeded from its sample
 * workspace (levels, nodes, assignments); every write is mirrored back into the workspace so the sample-data screens
 * agree. Another organization starts with a one-level "Team" reporting tree and an empty territory tree, everyone
 * unplaced (the contract's migration default).
 */
import { ApiError, mockCursorPage, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace, mutateWs } from '@/store/workspaces';
import { uuid } from '@/lib/utils';
import type { Workspace } from '@/types';
import { setMockPlacementHook, mockLevelQuotas, mockMaxHierarchyLevels, mockShiftLevelQuotas, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockBumpAuthz, mockLiveRoles, mockRolesOf, mockSyncReportsTo, setMockHierarchyHooks } from '@/features/rbac/mock';
import { SEED_PERMISSIONS } from '@/features/rbac/seed';
import { SERVER_SEED } from '@/api/generated/rbac-seed';
import { setMockMeHierarchy } from '@/auth/mock/mockAuth';
import {
  addDays,
  BACKDATE_PERMISSION,
  buildClosure,
  checkClosure,
  closureForNewNode,
  dropFromClosure,
  isIsoDate,
  keyFromLabel,
  LEVEL_KEY_RE,
  moveSubtree,
  todayIso,
  validOn,
  validateRestructure,
  violationKey,
  type ClosureRow,
  type RestructureCtx,
} from './engine';
import type { DiffChange, Impact, Labels, LevelSettings, QuotaViolation, RestructureBody, RestructureOp } from './schemas';

const KEY = 'mockHierarchy';
export { BACKDATE_PERMISSION };
const PREVIEW_TTL_MS = 15 * 60 * 1000;
const SNAPSHOT_KEEP = 40;
/** GET /full: `limit` default and maximum (§11 keyset pages). */
const FULL_LIMIT = 2000;
/** Restructure preview: at most this many diff changes (then `truncated`). */
const DIFF_MAX = 500;
const FULL_LIMIT_MAX = 5000;

interface MTree {
  key: string;
  labels: Labels;
  isSystem: boolean;
  sort: number;
  version: number;
}
interface MLevel {
  id: string;
  treeKey: string;
  key: string;
  levelOrder: number;
  labels: Labels;
  active: boolean;
  settings: LevelSettings;
  /** Saved, unpublished settings (§1 draft → preview → publish). */
  draftSettings?: LevelSettings | null;
  version: number;
  /** Removed by a restructure (server `removed_at`): kept for the as-of view, gone from GET /levels and PATCH. */
  removed?: boolean;
}
interface MNode {
  id: string;
  treeKey: string;
  levelId: string;
  parentId: string | null;
  code: string;
  name: string;
  status: 'ACTIVE' | 'INACTIVE';
  metadata: Record<string, unknown>;
  hasBoundary: boolean;
  version: number;
  deleted: boolean;
  /** Day the node was created (its first history row); placements never start before it (BEFORE_NODE_EXISTED). */
  createdOn?: string;
}
interface MAssign {
  id: string;
  treeKey: string;
  nodeId: string;
  userId: string;
  roleId: string | null;
  isPrimary: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
}
interface MSnapshot {
  treeKey: string;
  version: number;
  /** Structure valid from this date (YYYY-MM-DD) until the next snapshot. */
  date: string;
  levels: MLevel[];
  nodes: MNode[];
}
interface MHistory {
  id: string;
  treeKey: string;
  treeVersion: number;
  action: string;
  entityId: string | null;
  params?: Record<string, unknown>;
  summary: string;
  reason: string | null;
  actorUserId?: string | null;
  actorName: string | null;
  restructureOperationId: string | null;
  createdAt: string;
}
interface MOperation {
  id: string;
  treeKey: string;
  operation: RestructureOp;
  status: 'APPLIED' | 'FAILED';
  reason: string;
  impact: Impact;
  actorUserId: string | null;
  actorName: string | null;
  treeVersion: number;
  durationMs?: number | null;
  createdAt: string;
  params: Record<string, unknown>;
}
interface TState {
  trees: MTree[];
  levels: MLevel[];
  nodes: MNode[];
  assignments: MAssign[];
  /** Live (not deleted) nodes only, incl. self rows. */
  closure: ClosureRow[];
  snapshots: MSnapshot[];
  history: MHistory[];
  operations: MOperation[];
}
interface MockState {
  tenants: Record<string, TState>;
}
interface Preview {
  tenantId: string;
  /** Previews are bound to the actor too: another admin's token → 409 STALE_PREVIEW. */
  actorUserId: string;
  treeKey: string;
  treeVersion: number;
  body: string;
  expiresAt: number;
}

export interface HierarchyMockAuth {
  tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean };
}

let state: MockState = { tenants: {} };
let persist = true;
const previews = new Map<string, Preview>();
/** Test hook: the clock of the mock (YYYY-MM-DD). */
let today = () => todayIso();
const save = () => {
  if (persist) saveJSON(KEY, state);
};
const nowIso = () => new Date().toISOString();
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (path: string, message: string, reason?: string) => err('VALIDATION_FAILED', 'Invalid request', 400, [{ path, message, ...(reason ? { reason } : {}) }]);
const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Test hooks. */
export function mockHierarchyState(): MockState {
  return state;
}
export function setMockHierarchyToday(fn: (() => string) | null) {
  today = fn ?? (() => todayIso());
}

/* ---------------- seed ---------------- */
function workspaceOf(tenantId: string): Workspace | null {
  const sample = usePlatform.getState().tenants.find((t) => t.id === tenantId);
  if (!sample?.workspaceProfile) return null;
  return ensureWorkspace(tenantId);
}

const SEED_DATE = '1970-01-01';
const TREE_LABELS: Record<string, Labels> = {
  ORG_REPORTING: { en: 'Reporting hierarchy', hi: 'रिपोर्टिंग पदानुक्रम', mr: 'अहवाल पदानुक्रम' },
  TERRITORY: { en: 'Territory hierarchy', hi: 'क्षेत्र पदानुक्रम', mr: 'क्षेत्र पदानुक्रम' },
};

function seedTenant(tenantId: string): TState {
  const t: TState = {
    trees: [
      { key: 'ORG_REPORTING', labels: TREE_LABELS.ORG_REPORTING, isSystem: true, sort: 10, version: 1 },
      { key: 'TERRITORY', labels: TREE_LABELS.TERRITORY, isSystem: true, sort: 20, version: 1 },
    ],
    levels: [],
    nodes: [],
    assignments: [],
    closure: [],
    snapshots: [],
    history: [],
    operations: [],
  };
  const ws = workspaceOf(tenantId);
  if (ws && ws.levels.length) {
    const keys = new Set<string>();
    for (const l of [...ws.levels].sort((a, b) => a.levelOrder - b.levelOrder)) {
      let key = keyFromLabel(l.levelName) || 'LEVEL';
      while (keys.has(`${l.treeKey}:${key}`)) key = `${key}_2`.slice(0, 40);
      keys.add(`${l.treeKey}:${key}`);
      t.levels.push({ id: l.id, treeKey: l.treeKey, key, levelOrder: l.levelOrder, labels: { en: l.levelName }, active: l.isActive, settings: {}, version: 1, ...(l.isActive ? {} : { removed: true }) });
    }
    for (const n of ws.nodes)
      t.nodes.push({
        id: n.id,
        treeKey: n.treeKey,
        levelId: n.levelId,
        parentId: n.parentId,
        code: n.code,
        name: n.name,
        status: n.isActive ? 'ACTIVE' : 'INACTIVE',
        metadata: { ...n.metadata },
        hasBoundary: Boolean(n.boundary),
        version: 1,
        deleted: false,
      });
    const treeOf = new Map(t.nodes.map((n) => [n.id, n.treeKey]));
    const primaryTaken = new Set<string>();
    for (const a of ws.assignments) {
      const treeKey = treeOf.get(a.nodeId);
      if (!treeKey) continue;
      const open = a.effectiveTo === null;
      // One primary per user and tree (exclusion constraint): later open primaries become secondary.
      const k = `${a.userId}|${treeKey}`;
      const isPrimary = a.isPrimary && (!open || !primaryTaken.has(k));
      if (isPrimary && open) primaryTaken.add(k);
      const from = a.effectiveFrom.slice(0, 10);
      t.assignments.push({ id: a.id, treeKey, nodeId: a.nodeId, userId: a.userId, roleId: a.roleId || null, isPrimary, effectiveFrom: from, effectiveTo: a.effectiveTo ? a.effectiveTo.slice(0, 10) : null, version: 1 });
    }
  } else {
    // Contract migration default: one "Team" level and a top node; territory tree with one empty level.
    t.levels.push({ id: uuid(), treeKey: 'ORG_REPORTING', key: 'TEAM', levelOrder: 10, labels: { en: 'Team', hi: 'टीम', mr: 'टीम' }, active: true, settings: {}, version: 1 });
    t.levels.push({ id: uuid(), treeKey: 'TERRITORY', key: 'REGION', levelOrder: 10, labels: { en: 'Region', hi: 'क्षेत्र', mr: 'विभाग' }, active: true, settings: {}, version: 1 });
    t.nodes.push({ id: uuid(), treeKey: 'ORG_REPORTING', levelId: t.levels[0].id, parentId: null, code: 'HO', name: 'Head office', status: 'ACTIVE', metadata: {}, hasBoundary: false, version: 1, deleted: false });
  }
  t.closure = buildClosure(t.nodes);
  for (const tr of t.trees) t.snapshots.push(snapshotOf(t, tr.key, SEED_DATE));
  return t;
}

function snapshotOf(t: TState, treeKey: string, date: string): MSnapshot {
  return {
    treeKey,
    version: t.trees.find((x) => x.key === treeKey)?.version ?? 1,
    date,
    levels: t.levels.filter((l) => l.treeKey === treeKey).map((l) => ({ ...l, settings: { ...l.settings } })),
    nodes: t.nodes.filter((n) => n.treeKey === treeKey && !n.deleted).map((n) => ({ ...n, metadata: { ...n.metadata } })),
  };
}

function tenant(tenantId: string): TState {
  if (!state.tenants[tenantId]) {
    state.tenants[tenantId] = seedTenant(tenantId);
    save();
  }
  return state.tenants[tenantId];
}

/* ---------------- queries ---------------- */
const treeOr404 = (t: TState, key: string) => {
  const tr = t.trees.find((x) => x.key === key);
  if (!tr) throw err('NOT_FOUND', 'Tree not found', 404);
  return tr;
};
const activeLevels = (levels: readonly MLevel[], treeKey: string) => levels.filter((l) => l.treeKey === treeKey && l.active).sort((a, b) => a.levelOrder - b.levelOrder);
const liveNodes = (t: TState, treeKey: string) => t.nodes.filter((n) => n.treeKey === treeKey && !n.deleted);
const positionOf = (levels: readonly MLevel[], level: MLevel) => activeLevels(levels, level.treeKey).findIndex((l) => l.id === level.id) + 1;
/** HierarchyLevel DTO: position among the active levels (0 = retired), draft, node and people counts (today). */
function levelDto(t: TState, l: MLevel, levels: readonly MLevel[] = t.levels, nodes: readonly MNode[] = liveNodes(t, l.treeKey), date = today()) {
  const ids = new Set(nodes.filter((n) => n.levelId === l.id).map((n) => n.id));
  return {
    id: l.id,
    treeKey: l.treeKey,
    key: l.key,
    levelOrder: l.levelOrder,
    position: l.active ? positionOf(levels, l) : 0,
    labels: l.labels,
    active: l.active,
    settings: l.settings,
    draftSettings: l.draftSettings ?? null,
    version: l.version,
    nodeCount: ids.size,
    userCount: new Set(t.assignments.filter((a) => ids.has(a.nodeId) && validOn(a, date)).map((a) => a.userId)).size,
  };
}

interface View {
  levels: MLevel[];
  nodes: MNode[];
  closure: ClosureRow[];
  date: string;
}
/** The tree as of `date` (today = live state; earlier = the latest snapshot on or before that date). */
function viewOf(t: TState, treeKey: string, asOf: string | null): View {
  const date = asOf ?? today();
  if (!asOf || asOf >= today()) return { levels: t.levels.filter((l) => l.treeKey === treeKey), nodes: liveNodes(t, treeKey), closure: t.closure, date };
  const snaps = t.snapshots.filter((s) => s.treeKey === treeKey && s.date <= asOf);
  const snap = snaps[snaps.length - 1] ?? t.snapshots.find((s) => s.treeKey === treeKey)!;
  return { levels: snap.levels, nodes: snap.nodes, closure: buildClosure(snap.nodes), date };
}

const usersOnNode = (t: TState, nodeId: string, date: string) => new Set(t.assignments.filter((a) => a.nodeId === nodeId && validOn(a, date)).map((a) => a.userId));

/** The server orders node lists by name, then id. */
const byName = (a: MNode, b: MNode) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
function childIndex(nodes: readonly MNode[]): Map<string | null, MNode[]> {
  const m = new Map<string | null, MNode[]>();
  for (const n of nodes) {
    if (!m.has(n.parentId)) m.set(n.parentId, []);
    m.get(n.parentId)!.push(n);
  }
  for (const list of m.values()) list.sort(byName);
  return m;
}

function nodeDto(t: TState, n: MNode, v: View, kids: Map<string | null, MNode[]>, depth?: number) {
  return {
    id: n.id,
    treeKey: n.treeKey,
    levelId: n.levelId,
    parentId: n.parentId,
    code: n.code,
    name: n.name,
    labels: { en: n.name },
    status: n.status,
    childCount: kids.get(n.id)?.length ?? 0,
    assignmentCount: usersOnNode(t, n.id, v.date).size,
    version: n.version,
    metadata: n.metadata ?? {},
    hasBoundary: Boolean(n.hasBoundary),
    ...(depth !== undefined ? { depth } : {}),
  };
}

const levelLabelsOf = (v: View, levelId: string): Labels => v.levels.find((l) => l.id === levelId)?.labels ?? { en: '' };
function breadcrumb(v: View, nodeId: string) {
  return v.closure
    .filter((r) => r.descendantId === nodeId && r.depth > 0)
    .sort((a, b) => b.depth - a.depth)
    .map((r) => v.nodes.find((n) => n.id === r.ancestorId))
    .filter((n): n is MNode => Boolean(n))
    .map((n) => ({ id: n.id, code: n.code, name: n.name, levelId: n.levelId, levelLabels: levelLabelsOf(v, n.levelId) }));
}

function userName(tenantId: string, userId: string) {
  const u = mockTenantUsers(tenantId).find((x) => x.id === userId);
  return { name: u?.name ?? userId, employeeCode: u?.employeeCode ?? null };
}

function assignmentDto(tenantId: string, t: TState, a: MAssign) {
  const n = t.nodes.find((x) => x.id === a.nodeId);
  const u = userName(tenantId, a.userId);
  const role = a.roleId ? mockLiveRoles(tenantId).find((r) => r.id === a.roleId) : undefined;
  return {
    id: a.id,
    treeKey: a.treeKey,
    nodeId: a.nodeId,
    nodeName: n?.name ?? '—',
    nodeCode: n?.code ?? '',
    levelId: n?.levelId ?? '',
    userId: a.userId,
    userName: u.name,
    employeeCode: u.employeeCode,
    roleId: a.roleId,
    roleName: role?.name ?? null,
    isPrimary: a.isPrimary,
    effectiveFrom: a.effectiveFrom,
    effectiveTo: a.effectiveTo,
    version: a.version,
  };
}

/** The primary node of a user in a tree on a date. */
const primaryOf = (t: TState, userId: string, treeKey: string, date: string) => t.assignments.find((a) => a.userId === userId && a.treeKey === treeKey && a.isPrimary && validOn(a, date));

/* ---------------- scope (PHASE5_CONTRACT §4) ---------------- */
/** Nodes of `treeKey` under any node where the user holds an assignment valid today, within `maxDepth`. */
function subtreeNodes(t: TState, userId: string, treeKey: string, maxDepth: number | null): Set<string> {
  const d = today();
  const mine = t.assignments.filter((a) => a.userId === userId && a.treeKey === treeKey && validOn(a, d)).map((a) => a.nodeId);
  const out = new Set<string>();
  for (const id of mine) for (const r of t.closure) if (r.ancestorId === id && (maxDepth === null || r.depth <= maxDepth)) out.add(r.descendantId);
  return out;
}
function subtreeUsers(tenantId: string, actorId: string, scope: 'REPORTING_SUBTREE' | 'TERRITORY_SUBTREE', maxDepth: number | null): Set<string> {
  const t = tenant(tenantId);
  const treeKey = scope === 'REPORTING_SUBTREE' ? 'ORG_REPORTING' : 'TERRITORY';
  const nodes = subtreeNodes(t, actorId, treeKey, maxDepth);
  const d = today();
  const out = new Set<string>([actorId]);
  for (const a of t.assignments) if (nodes.has(a.nodeId) && validOn(a, d) && (scope === 'TERRITORY_SUBTREE' || a.isPrimary)) out.add(a.userId);
  return out;
}

/** Derived reporting line (§3): the first primary holder on the nearest ancestor node with people. */
function reportingLines(tenantId: string): Map<string, string | null> {
  const t = tenant(tenantId);
  const d = today();
  const out = new Map<string, string | null>();
  const primaries = t.assignments.filter((a) => a.treeKey === 'ORG_REPORTING' && a.isPrimary && validOn(a, d));
  const onNode = new Map<string, string[]>();
  for (const a of primaries) onNode.set(a.nodeId, [...(onNode.get(a.nodeId) ?? []), a.userId]);
  for (const u of mockTenantUsers(tenantId)) {
    const p = primaries.find((a) => a.userId === u.id);
    let boss: string | null = null;
    if (p) {
      const ups = t.closure.filter((r) => r.descendantId === p.nodeId && r.depth > 0).sort((a, b) => a.depth - b.depth);
      for (const r of ups) {
        const people = (onNode.get(r.ancestorId) ?? []).filter((id) => id !== u.id).sort();
        if (people.length) {
          boss = people[0];
          break;
        }
      }
    }
    out.set(u.id, boss);
  }
  return out;
}

/* ---------------- quotas (§5) ---------------- */
function quotaOf(tenantId: string, treeKey: string, position: number) {
  return mockLevelQuotas(tenantId).find((q) => q.treeKey === treeKey && q.levelOrder === position);
}

/** People who count for quotas: ACTIVE only (INACTIVE people do not count; reactivating them is checked). */
const countingUsers = (tenantId: string, extra?: string) => new Set([...mockTenantUsers(tenantId).filter((u) => u.status === 'ACTIVE').map((u) => u.id), ...(extra ? [extra] : [])]);
/** Days a quota can change on: today and every later start day of the tree's assignments (people only add on their start day). */
function quotaDays(t: Pick<TState, 'assignments'>, treeKey: string, extra: string[] = []): string[] {
  const d = today();
  return [...new Set([d, ...extra.filter((x) => x >= d), ...t.assignments.filter((a) => a.treeKey === treeKey && a.effectiveFrom > d).map((a) => a.effectiveFrom)])].sort();
}
/** Quota rows follow their level when a restructure inserts / removes one (rows are keyed by level position). */
export interface QuotaShift {
  position: number;
  op: 'insert' | 'remove';
}
/** The quota row position (before the shift) that applies to `position` after it (0 = none: the inserted level). */
function shiftedFrom(position: number, shift?: QuotaShift): number {
  if (!shift) return position;
  if (shift.op === 'insert') return position < shift.position ? position : position === shift.position ? 0 : position - 1;
  return position < shift.position ? position : position + 1;
}
/** Every quota the tree breaks on `day` (assignments valid that day against today's structure). */
function violations(tenantId: string, t: Pick<TState, 'levels' | 'nodes' | 'assignments'>, treeKey: string, day = today(), counting = countingUsers(tenantId), shift?: QuotaShift): QuotaViolation[] {
  const d = day;
  const levels = activeLevels(t.levels, treeKey);
  const nodes = t.nodes.filter((n) => n.treeKey === treeKey && !n.deleted && n.status === 'ACTIVE');
  const kids = childIndex(nodes);
  const valid = t.assignments.filter((a) => a.treeKey === treeKey && validOn(a, d) && counting.has(a.userId));
  const usersAt = new Map<string, Set<string>>();
  for (const a of valid) usersAt.set(a.nodeId, (usersAt.get(a.nodeId) ?? new Set()).add(a.userId));
  const out: QuotaViolation[] = [];
  levels.forEach((l, i) => {
    const q = quotaOf(tenantId, treeKey, shiftedFrom(i + 1, shift));
    const atLevel = nodes.filter((n) => n.levelId === l.id);
    const inLevel = new Set(atLevel.flatMap((n) => [...(usersAt.get(n.id) ?? [])]));
    const v = (quota: string, limit: number, current: number, nodeId: string | null): QuotaViolation => ({ quota, limit, current, treeKey, levelId: l.id, levelKey: l.key, nodeId, day: d });
    if (q?.maxUsersInLevel != null && inLevel.size > q.maxUsersInLevel) out.push(v('maxUsersInLevel', q.maxUsersInLevel, inLevel.size, null));
    const drl = l.settings.directReportLimit ?? null;
    for (const n of atLevel) {
      const users = usersAt.get(n.id)?.size ?? 0;
      if (q?.maxUsersPerNode != null && users > q.maxUsersPerNode) out.push(v('maxUsersPerNode', q.maxUsersPerNode, users, n.id));
      const children = kids.get(n.id) ?? [];
      if (q?.maxChildNodes != null && children.length > q.maxChildNodes) out.push(v('maxChildNodes', q.maxChildNodes, children.length, n.id));
      if (drl !== null) {
        const direct = new Set(children.flatMap((c) => [...(usersAt.get(c.id) ?? [])]));
        if (direct.size > drl) out.push(v('directReportLimit', drl, direct.size, n.id));
      }
    }
  });
  return out;
}
/** Stable identity of a violation: quota + level id + node + day (never the level position). */
const dayKey = (v: QuotaViolation) => violationKey(v);
/** Violations in `after` that are new or worse than in `before`. */
function newViolations(before: QuotaViolation[], after: QuotaViolation[]): QuotaViolation[] {
  const was = new Map(before.map((v) => [dayKey(v), v.current]));
  return after.filter((v) => !was.has(dayKey(v)) || v.current > was.get(dayKey(v))!);
}
/** Violations on every quota day of either state. */
function violationsOn(tenantId: string, t: Pick<TState, 'levels' | 'nodes' | 'assignments'>, treeKey: string, days: string[], counting?: Set<string>, shift?: QuotaShift): QuotaViolation[] {
  const c = counting ?? countingUsers(tenantId);
  return days.flatMap((d) => violations(tenantId, t, treeKey, d, c, shift));
}
/** Overlapping primary row pairs of one person in one tree (`a|b` ids). */
function overlaps(t: Pick<TState, 'assignments'>, treeKey: string): Set<string> {
  const out = new Set<string>();
  const rows = t.assignments.filter((a) => a.treeKey === treeKey && a.isPrimary && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom));
  const byUser = new Map<string, MAssign[]>();
  for (const a of rows) byUser.set(a.userId, [...(byUser.get(a.userId) ?? []), a]);
  for (const list of byUser.values()) {
    list.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      if (prev.effectiveTo === null || prev.effectiveTo >= list[i].effectiveFrom) out.add(`${prev.id}|${list[i].id}`);
    }
  }
  return out;
}
/** A write that leaves two overlapping primary rows (the exclusion constraint) → 409 OVERLAPPING_ASSIGNMENT. */
function assertNoNewOverlap(before: Pick<TState, 'assignments'>, after: Pick<TState, 'assignments'>, treeKey: string) {
  const was = overlaps(before, treeKey);
  if ([...overlaps(after, treeKey)].some((k) => !was.has(k))) throw err('CONFLICT', 'These dates overlap another assignment of this person', 409, { reason: 'OVERLAPPING_ASSIGNMENT' });
}
const quotaError = (v: QuotaViolation, all: QuotaViolation[] = [v]) =>
  err('QUOTA_EXCEEDED', 'This change would exceed a hierarchy quota', 409, { ...v, upgradeHint: true, violations: all });

/* §11.2 tree gates (platform data, copied from the server seed by gen:api): which keys open a tree per action. */
type TreeAction = 'view' | 'manage';
const TREE_BASE: Record<TreeAction, string> = { view: 'hierarchy.node.view', manage: 'hierarchy.node.manage' };
const GATES = (SERVER_SEED as unknown as { gates?: Record<string, string[]> }).gates ?? {};
const treeGateKeys = (treeKey: string, action: TreeAction): readonly string[] => GATES[`hierarchy.tree.${treeKey}.${action}`] ?? [TREE_BASE[action]];
/** The coarse route check: every key any tree's gate names for the action (server TREE_ACTION_ANY). */
const anyFor = (a: TreeAction): readonly string[] => [...new Set([TREE_BASE[a], ...Object.entries(GATES).filter(([k]) => k.startsWith('hierarchy.tree.') && k.endsWith(`.${a}`)).flatMap(([, v]) => v)])];
const TREE_ACTION_ANY: Record<TreeAction, readonly string[]> = { view: anyFor('view'), manage: anyFor('manage') };

/** Keys of HierarchyLevelSettings (the server refuses any other). */
const LEVEL_SETTING_KEYS = new Set(['planningResponsibility', 'approvalResponsibility', 'targetResponsibility', 'visibility', 'territoryScope', 'customerScope', 'directReportLimit', 'defaultRoleTemplateKeys', 'effectiveFrom', 'allowSkipLevels']);

function assertMaxLevels(tenantId: string, levelCount: number, treeKey: string) {
  const limit = mockMaxHierarchyLevels(tenantId);
  if (limit !== null && levelCount > limit) throw err('HIERARCHY_LIMIT_EXCEEDED', 'The plan allows fewer hierarchy levels', 409, { limit, current: levelCount, treeKey, upgradeHint: true });
}

type Cloned = Pick<TState, 'levels' | 'nodes' | 'assignments' | 'closure'>;
const cloneOf = (t: TState): Cloned => structuredClone({ levels: t.levels, nodes: t.nodes, assignments: t.assignments, closure: t.closure });
/**
 * Runs `change` and undoes it when it breaks a quota that was not broken (or less broken) before — on today, on the
 * write's start days and on every later start day already planned in the tree — or leaves two overlapping rows.
 */
function guarded<T>(tenantId: string, t: TState, treeKey: string, change: () => T, startDays: string[] = []): T {
  const backup = cloneOf(t);
  try {
    const out = change();
    assertNoNewOverlap(backup, t, treeKey);
    const days = [...new Set([...quotaDays(backup, treeKey, startDays), ...quotaDays(t, treeKey, startDays)])].sort();
    const worse = newViolations(violationsOn(tenantId, backup, treeKey, days), violationsOn(tenantId, t, treeKey, days));
    if (worse.length) throw quotaError(worse[0], worse);
    return out;
  } catch (e) {
    Object.assign(t, backup);
    throw e;
  }
}

/** Reactivating a person counts their current and future placements again: refused when that breaks a quota. */
function assertReactivation(tenantId: string, userId: string) {
  const t = state.tenants[tenantId];
  if (!t) return;
  const without = countingUsers(tenantId);
  without.delete(userId);
  const withUser = new Set([...without, userId]);
  for (const tr of t.trees) {
    const days = quotaDays(t, tr.key);
    const worse = newViolations(violationsOn(tenantId, t, tr.key, days, without), violationsOn(tenantId, t, tr.key, days, withUser));
    if (worse.length) throw quotaError(worse[0], worse);
  }
}

/* ---------------- restructure (§6) ---------------- */
interface OpResult {
  created: string[];
  removed: string[];
  moved: string[];
  closed: MAssign[];
  opened: MAssign[];
  changes: (Omit<DiffChange, 'userId'> & { userId?: string | null })[];
  warnings: { code: string; message: string; params?: Record<string, unknown> }[];
  /** How the quota rows move (insert / remove of a level). */
  shift?: QuotaShift;
  /** TERRITORY REMOVE_LEVEL / COLLAPSE: removed node → the node its customers and beats move to (§11.7.6). */
  territoryMove?: Record<string, string | null>;
}

/** §11.7.6: customers and beats on removed TERRITORY nodes (registered by the org-core mock). */
type TerritoryWorkHook = (tenantId: string, moves: Record<string, string | null>, apply: boolean, reason: string) => { customers: number; beats: number };
let territoryWorkHook: TerritoryWorkHook = () => ({ customers: 0, beats: 0 });
export function setMockTerritoryWorkHook(fn: TerritoryWorkHook) {
  territoryWorkHook = fn;
}
/** Records the move of a TERRITORY restructure and warns CUSTOMERS_MOVED when customers / beats sit on removed nodes. */
function territoryWork(tenantId: string, t: TState, treeKey: string, r: OpResult, removedIds: string[], rule: string) {
  if (treeKey !== 'TERRITORY' || !removedIds.length) return;
  const fixed = rule.startsWith('NODE:') ? rule.slice(5) : null;
  const moves = Object.fromEntries(removedIds.map((id) => [id, fixed ?? t.nodes.find((n) => n.id === id)?.parentId ?? null]));
  r.territoryMove = moves;
  const work = territoryWorkHook(tenantId, moves, false, '');
  if (work.customers || work.beats) r.warnings.push({ code: 'CUSTOMERS_MOVED', message: 'Customers and beats on the removed nodes move to the chosen node', params: { customers: rule, count: work.customers, beats: work.beats } });
}

function ctxOf(t: TState, treeKey: string): RestructureCtx {
  return {
    levels: activeLevels(t.levels, treeKey).map((l) => ({ id: l.id, key: l.key, levelOrder: l.levelOrder, active: l.active })),
    nodes: liveNodes(t, treeKey).map((n) => ({ id: n.id, levelId: n.levelId, parentId: n.parentId, code: n.code, status: n.status })),
  };
}

/** Closes `a` the day before `from` (a row that has not started yet becomes void: to < from) and reopens it on `toNodeId`. */
function moveAssignment(t: TState, a: MAssign, toNodeId: string | null, from: string, r: OpResult) {
  const start = a.effectiveFrom > from ? a.effectiveFrom : from;
  a.effectiveTo = addDays(start, -1);
  a.version++;
  r.closed.push(a);
  if (!toNodeId) return;
  const dup = t.assignments.some((x) => x !== a && x.userId === a.userId && x.nodeId === toNodeId && (x.effectiveTo === null || x.effectiveTo >= start));
  if (dup) return;
  const opened: MAssign = { ...a, id: uuid(), nodeId: toNodeId, effectiveFrom: start, effectiveTo: null, version: 1 };
  t.assignments.push(opened);
  r.opened.push(opened);
}

function runOperation(tenantId: string, t: TState, treeKey: string, b: RestructureBody): OpResult {
  const r: OpResult = { created: [], removed: [], moved: [], closed: [], opened: [], changes: [], warnings: [] };
  const d = today();
  const levels = activeLevels(t.levels, treeKey);
  const reassignTo = (list: { userId: string; toNodeId: string }[] | undefined) => new Map((list ?? []).map((x) => [x.userId, x.toNodeId]));
  /** The server's coded refusal: `message` and `reason` carry the code, extras next to them. */
  const refuse = (message: string, path: string, reason: string, extra: Record<string, unknown> = {}) => err('VALIDATION_FAILED', message, 400, [{ path, message: reason, reason, ...extra }]);
  /** The parent of a removed node takes its people only when it is ACTIVE (else an explicit target is required). */
  const activeParent = (n: MNode) => (n.parentId && t.nodes.find((x) => x.id === n.parentId && !x.deleted)?.status === 'ACTIVE' ? n.parentId : null);
  /** People on removed nodes: an explicit target, else the active parent node (refused when explicit targets are required). */
  const requireTargets = (ids: string[], list: { userId: string; toNodeId: string }[] | undefined, prefix: string, all: boolean) => {
    const removed = new Set(ids);
    const users = reassignTo(list);
    const bad = (list ?? []).findIndex((r) => {
      const n = t.nodes.find((x) => x.id === r.toNodeId && !x.deleted);
      return !n || n.treeKey !== treeKey || n.status !== 'ACTIVE' || removed.has(r.toNodeId);
    });
    if (bad >= 0) throw refuse('Reassignment target must be an active node that stays', `${prefix}.${bad}.toNodeId`, 'INVALID_TARGET');
    const rows = t.assignments.filter((a) => removed.has(a.nodeId) && (a.effectiveTo === null || a.effectiveTo >= d) && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom));
    const onLevel = new Set(rows.map((a) => a.userId));
    const stray = (list ?? []).findIndex((r) => !onLevel.has(r.userId));
    if (stray >= 0) throw refuse('This person is not on the level being removed', `${prefix}.${stray}.userId`, 'NOT_ON_LEVEL');
    const missing = rows.filter((a) => !users.has(a.userId) && (all || !activeParent(t.nodes.find((n) => n.id === a.nodeId)!)));
    if (missing.length) {
      const userIds = [...new Set(missing.map((m) => m.userId))];
      throw refuse('Choose a new node for every person on the removed level', prefix, 'REASSIGNMENT_REQUIRED', {
        count: userIds.length,
        userIds: userIds.slice(0, 100),
        // Names of the same first 100 people (server: client review M8).
        names: userIds.slice(0, 100).map((id) => ({ userId: id, name: userName(tenantId, id).name ?? '' })),
      });
    }
  };
  const reparentChildren = (at: MNode[]) => {
    for (const n of at)
      for (const c of liveNodes(t, treeKey).filter((x) => x.parentId === n.id)) {
        t.closure = moveSubtree(t.closure, c.id, n.parentId);
        c.parentId = n.parentId;
        c.version++;
        r.moved.push(c.id);
        r.changes.push({ type: 'NODE_MOVED', id: c.id, name: c.name, from: n.name, to: t.nodes.find((x) => x.id === n.parentId)?.name ?? null });
      }
  };
  const removeNodes = (ids: string[], fallback: (n: MNode) => string | null, users: Map<string, string>) => {
    for (const id of ids) {
      const n = t.nodes.find((x) => x.id === id)!;
      for (const a of t.assignments.filter((x) => x.nodeId === id && (x.effectiveTo === null || x.effectiveTo >= d))) moveAssignment(t, a, users.get(a.userId) ?? fallback(n), d, r);
      n.deleted = true;
      n.status = 'INACTIVE';
      n.version++;
      r.removed.push(id);
      r.changes.push({ type: 'NODE_REMOVED', id, name: n.name, from: null, to: null });
    }
    t.closure = dropFromClosure(t.closure, new Set(ids));
  };
  switch (b.operation) {
    case 'ADD_BOTTOM_LEVEL': {
      assertMaxLevels(tenantId, levels.length + 1, treeKey);
      const last = levels[levels.length - 1];
      const l: MLevel = { id: uuid(), treeKey, key: b.level.key, levelOrder: (last?.levelOrder ?? 0) + 10, labels: b.level.labels, active: true, settings: b.level.settings ?? {}, version: 1 };
      t.levels.push(l);
      r.changes.push({ type: 'LEVEL_ADDED', id: l.id, name: l.labels.en, from: last?.labels.en ?? null, to: null });
      break;
    }
    case 'INSERT_MIDDLE_LEVEL': {
      assertMaxLevels(tenantId, levels.length + 1, treeKey);
      const i = levels.findIndex((l) => l.id === b.aboveLevelId);
      const above = levels[i];
      const below = levels[i + 1];
      if (below.levelOrder - above.levelOrder < 2) levels.forEach((l, j) => (l.levelOrder = (j + 1) * 10 + (j > i ? 10 : 0)));
      const l: MLevel = { id: uuid(), treeKey, key: b.level.key, levelOrder: Math.floor((above.levelOrder + below.levelOrder) / 2), labels: b.level.labels, active: true, settings: b.level.settings ?? {}, version: 1 };
      r.shift = { position: i + 2, op: 'insert' };
      t.levels.push(l);
      r.changes.push({ type: 'LEVEL_ADDED', id: l.id, name: l.labels.en, from: above.labels.en, to: below.labels.en });
      // Skip-level children of the upper level (not on the level below) keep their parent: say so.
      const aboveIds = new Set(liveNodes(t, treeKey).filter((n) => n.levelId === above.id).map((n) => n.id));
      const skip = liveNodes(t, treeKey).filter((n) => n.parentId && aboveIds.has(n.parentId) && n.levelId !== below.id).length;
      if (skip) r.warnings.push({ code: 'SKIP_LEVEL_CHILDREN_UNCHANGED', message: 'Skip-level children of the upper level keep their parent', params: { count: skip } });
      for (const g of b.grouping) {
        const parentId = t.nodes.find((n) => n.id === g.childNodeIds[0])!.parentId;
        const n: MNode = { id: uuid(), treeKey, levelId: l.id, parentId, code: g.newNode.code.trim(), name: g.newNode.name.trim(), status: 'ACTIVE', metadata: {}, hasBoundary: false, version: 1, deleted: false };
        t.nodes.push(n);
        t.closure = [...t.closure, ...closureForNewNode(t.closure, n.id, parentId)];
        r.created.push(n.id);
        r.changes.push({ type: 'NODE_CREATED', id: n.id, name: n.name, from: null, to: t.nodes.find((x) => x.id === parentId)?.name ?? null });
        for (const cid of g.childNodeIds) {
          const c = t.nodes.find((x) => x.id === cid)!;
          t.closure = moveSubtree(t.closure, cid, n.id);
          c.parentId = n.id;
          c.version++;
          r.moved.push(cid);
          r.changes.push({ type: 'NODE_MOVED', id: cid, name: c.name, from: t.nodes.find((x) => x.id === parentId)?.name ?? null, to: n.name });
        }
      }
      break;
    }
    case 'COLLAPSE_MIDDLE_LEVEL': {
      const l = levels.find((x) => x.id === b.levelId)!;
      const at = liveNodes(t, treeKey).filter((n) => n.levelId === l.id);
      r.shift = { position: levels.indexOf(l) + 1, op: 'remove' };
      requireTargets(
        at.map((n) => n.id),
        b.reassign,
        'reassign',
        false,
      );
      territoryWork(tenantId, t, treeKey, r, at.map((n) => n.id), 'PARENT');
      reparentChildren(at);
      removeNodes(
        at.map((n) => n.id),
        activeParent,
        reassignTo(b.reassign),
      );
      l.active = false;
      l.removed = true;
      l.version++;
      r.changes.push({ type: 'LEVEL_REMOVED', id: l.id, name: l.labels.en, from: null, to: null });
      break;
    }
    case 'REMOVE_LEVEL': {
      const l = levels.find((x) => x.id === b.levelId)!;
      const at = liveNodes(t, treeKey).filter((n) => n.levelId === l.id);
      r.shift = { position: levels.indexOf(l) + 1, op: 'remove' };
      const isBottom = levels[levels.length - 1].id === l.id;
      const users = reassignTo(b.reassign.users);
      // §11: a non-bottom level with people needs an explicit target per person; children move up (top → roots).
      requireTargets(
        at.map((n) => n.id),
        b.reassign.users,
        'reassign.users',
        !isBottom,
      );
      territoryWork(tenantId, t, treeKey, r, at.map((n) => n.id), b.reassign.customers);
      reparentChildren(at);
      removeNodes(
        at.map((n) => n.id),
        activeParent,
        users,
      );
      l.active = false;
      l.removed = true;
      l.version++;
      r.changes.push({ type: 'LEVEL_REMOVED', id: l.id, name: l.labels.en, from: null, to: null });
      break;
    }
  }
  // As the server: node ids in from / to; an opened row has no id yet.
  for (const a of r.closed) r.changes.push({ type: 'ASSIGNMENT_CLOSED', id: a.id, name: userName(tenantId, a.userId).name, from: a.nodeId, to: null, userId: a.userId });
  for (const a of r.opened) r.changes.push({ type: 'ASSIGNMENT_OPENED', id: null, name: userName(tenantId, a.userId).name, from: null, to: a.nodeId, userId: a.userId });
  return r;
}

/** People whose subtree scope (users below their nodes today) loses someone. */
function usersLosingScope(tenantId: string, before: TState, after: TState): number {
  const ids = new Set(before.assignments.filter((a) => validOn(a, today())).map((a) => a.userId));
  let n = 0;
  for (const id of ids) {
    const was = subtreeUsersIn(tenantId, before, id);
    const now = subtreeUsersIn(tenantId, after, id);
    if ([...was].some((u) => !now.has(u))) n++;
  }
  return n;
}
function subtreeUsersIn(tenantId: string, t: TState, userId: string): Set<string> {
  const saved = state.tenants[tenantId];
  state.tenants[tenantId] = t;
  try {
    const out = new Set([...subtreeUsers(tenantId, userId, 'REPORTING_SUBTREE', null), ...subtreeUsers(tenantId, userId, 'TERRITORY_SUBTREE', null)]);
    out.delete(userId);
    return out;
  } finally {
    state.tenants[tenantId] = saved;
  }
}

function impactOf(tenantId: string, before: TState, after: TState, treeKey: string, r: OpResult): Impact {
  const users = new Set([...r.closed, ...r.opened].map((a) => a.userId));
  return {
    nodesCreated: r.created.length,
    nodesRemoved: r.removed.length,
    nodesMoved: r.moved.length,
    assignmentsClosed: r.closed.length,
    assignmentsOpened: r.opened.length,
    usersAffected: users.size,
    usersLosingScope: usersLosingScope(tenantId, before, after),
    pendingApprovalsEscalated: 0,
    quotaViolations: (() => {
      const days = [...new Set([...quotaDays(before, treeKey), ...quotaDays(after, treeKey)])].sort();
      return newViolations(violationsOn(tenantId, before, treeKey, days), violationsOn(tenantId, after, treeKey, days, undefined, r.shift));
    })(),
    warnings: r.warnings,
  };
}

const levelRef = (l: MLevel) => ({ id: l.id, key: l.key, labels: l.labels });

/**
 * The canonical body of a restructure (token binding: apply must send what was previewed) — without the token and the
 * `reason` (the audit text of the apply, not part of the reviewed change; server paramsHash, client review H3).
 */
function canonical(b: Record<string, unknown>): string {
  const { previewToken: _t, reason: _r, ...rest } = b;
  void _t;
  void _r;
  const sorted = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(sorted(rest));
}

/** History params of a restructure (ids, keys and counts of the request, never the reason). */
function restructureParams(b: RestructureBody): Record<string, unknown> {
  switch (b.operation) {
    case 'ADD_BOTTOM_LEVEL':
      return { levelKey: b.level.key, labels: b.level.labels };
    case 'INSERT_MIDDLE_LEVEL':
      return { levelKey: b.level.key, labels: b.level.labels, aboveLevelId: b.aboveLevelId, groups: b.grouping.length };
    case 'COLLAPSE_MIDDLE_LEVEL':
      return { levelId: b.levelId, reassigned: b.reassign?.length ?? 0 };
    case 'REMOVE_LEVEL':
      return { levelId: b.levelId, reassigned: b.reassign.users?.length ?? 0, customers: b.reassign.customers };
  }
}

/* ---------------- keyset cursor of the traversal answers (opaque: base64url JSON [depth, name, id]) ---------------- */
interface TraversalCursor {
  depth: number;
  name: string;
  id: string;
}
const b64url = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0)));
function encodeCursor(c: TraversalCursor): string {
  return b64url(JSON.stringify([c.depth, c.name, c.id]));
}
function decodeCursor(raw: string | null): TraversalCursor | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(unb64url(raw));
    if (Array.isArray(v) && v.length === 3 && Number.isInteger(v[0]) && typeof v[1] === 'string' && typeof v[2] === 'string') return { depth: v[0] as number, name: v[1], id: v[2] };
  } catch {
    // fall through
  }
  throw err('VALIDATION_FAILED', 'Invalid cursor', 400, [{ path: 'cursor', message: 'invalid' }]);
}

/* ---------------- mirror into the sample workspace ---------------- */
function mirror(tenantId: string) {
  const ws = workspaceOf(tenantId);
  if (!ws) return;
  const t = tenant(tenantId);
  mutateWs(
    (dws) => {
      const prevNodes = new Map(dws.nodes.map((n) => [n.id, n]));
      const prevLevels = new Map(dws.levels.map((l) => [l.id, l]));
      dws.levels = t.levels.map((l) => ({ id: l.id, treeKey: l.treeKey as 'ORG_REPORTING' | 'TERRITORY', levelOrder: l.levelOrder, levelName: l.labels.en, isActive: l.active, createdAt: prevLevels.get(l.id)?.createdAt ?? nowIso() }));
      // A deleted node leaves the workspace (it would come back as an inactive node when the tree is seeded again).
      dws.nodes = t.nodes.filter((n) => !n.deleted).map((n) => {
        const p = prevNodes.get(n.id);
        return {
          id: n.id,
          treeKey: n.treeKey as 'ORG_REPORTING' | 'TERRITORY',
          levelId: n.levelId,
          parentId: n.parentId,
          code: n.code,
          name: n.name,
          isActive: n.status === 'ACTIVE' && !n.deleted,
          createdAt: p?.createdAt ?? nowIso(),
          ...(p?.deactivatedAt ? { deactivatedAt: p.deactivatedAt } : {}),
          ...(p?.boundary ? { boundary: p.boundary } : {}),
          ...(p?.center ? { center: p.center } : {}),
          metadata: (p?.metadata ?? n.metadata) as Record<string, string | number | boolean>,
        };
      });
      const prevA = new Map(dws.assignments.map((a) => [a.id, a]));
      const d = today();
      dws.assignments = t.assignments
        .filter((a) => a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom)
        .map((a) => {
          const p = prevA.get(a.id);
          const emp = dws.employees.find((e) => e.id === a.userId);
          return {
            id: a.id,
            nodeId: a.nodeId,
            userId: a.userId,
            roleId: a.roleId ?? p?.roleId ?? emp?.roleIds?.[0] ?? '',
            isPrimary: a.isPrimary,
            effectiveFrom: p && p.effectiveFrom.slice(0, 10) === a.effectiveFrom ? p.effectiveFrom : `${a.effectiveFrom}T00:00:00.000Z`,
            // The sample screens read "open" as current: a row ending today or later stays open there.
            effectiveTo: a.effectiveTo === null || a.effectiveTo >= d ? null : `${a.effectiveTo}T23:59:59.000Z`,
            assignedBy: p?.assignedBy ?? 'Hierarchy API',
          };
        });
    },
    { tenantId, force: true, quiet: true },
  );
}

/* ---------------- install ---------------- */
/**
 * `/auth/me` → hierarchy as the server builds it (HierarchyService.summary): the latest primary position valid today
 * per tree, breadcrumb from the top down to the node itself (inclusive).
 */
function meHierarchy(tenantId: string, userId: string) {
  const t = tenant(tenantId);
  const d = today();
  const pos = (treeKey: string) => {
    const a = t.assignments.filter((x) => x.treeKey === treeKey && x.userId === userId && x.isPrimary && validOn(x, d)).sort((x, y) => y.effectiveFrom.localeCompare(x.effectiveFrom))[0];
    const n = a && t.nodes.find((x) => x.id === a.nodeId && !x.deleted);
    if (!n) return null;
    const labelsOfLevel = (id: string) => t.levels.find((l) => l.id === id)?.labels ?? { en: '' };
    const crumbs = t.closure
      .filter((r) => r.descendantId === n.id)
      .sort((x, y) => y.depth - x.depth)
      .map((r) => t.nodes.find((x) => x.id === r.ancestorId))
      .filter((x): x is MNode => Boolean(x))
      .map((x) => ({ id: x.id, name: x.name, levelLabel: labelsOfLevel(x.levelId) }));
    return { nodeId: n.id, nodeName: n.name, nodeCode: n.code, levelLabel: labelsOfLevel(n.levelId), breadcrumb: crumbs };
  };
  return { reporting: pos('ORG_REPORTING'), territory: pos('TERRITORY') };
}

/**
 * Phase 6 approval routing (PHASE6_CONTRACT §5): the requester's primary ORG_REPORTING node and its ancestors, nearest
 * first (depth 0 = own node), each with the people whose assignment there is valid today. Empty when unplaced.
 */
export function mockReportingChain(tenantId: string, userId: string): { nodeId: string; nodeName: string; depth: number; people: { userId: string; roleId: string | null; isPrimary: boolean }[] }[] {
  if (!state.tenants[tenantId] && !installed) return [];
  const t = tenant(tenantId);
  const d = today();
  const own = t.assignments.filter((x) => x.treeKey === 'ORG_REPORTING' && x.userId === userId && x.isPrimary && validOn(x, d)).sort((x, y) => y.effectiveFrom.localeCompare(x.effectiveFrom))[0];
  if (!own) return [];
  return t.closure
    .filter((r) => r.descendantId === own.nodeId)
    .sort((x, y) => x.depth - y.depth)
    .map((r) => t.nodes.find((n) => n.id === r.ancestorId && !n.deleted))
    .filter((n): n is MNode => Boolean(n))
    .map((n, i) => ({
      nodeId: n.id,
      nodeName: n.name,
      depth: i,
      people: t.assignments.filter((a) => a.nodeId === n.id && validOn(a, d)).map((a) => ({ userId: a.userId, roleId: a.roleId, isPrimary: a.isPrimary })),
    }));
}
/* ---------------- Phase 7 hooks (people, territory, customers, beats mock) ---------------- */
/** Live nodes of a tree with their level name (the Phase 7 mock lists territories and places people with them). */
export function mockTreeNodes(tenantId: string, treeKey: string): { id: string; name: string; code: string; parentId: string | null; levelName: string; status: string; version: number }[] {
  if (!state.tenants[tenantId] && !installed) return [];
  const t = tenant(tenantId);
  return liveNodes(t, treeKey).map((n) => ({ id: n.id, name: n.name, code: n.code, parentId: n.parentId, levelName: t.levels.find((l) => l.id === n.levelId)?.labels.en ?? '', status: n.status, version: n.version }));
}
/** Node ids of the subtree under `nodeId` (itself included). */
export function mockSubtreeNodeIds(tenantId: string, nodeId: string): Set<string> {
  if (!state.tenants[tenantId] && !installed) return new Set([nodeId]);
  return new Set(tenant(tenantId).closure.filter((r) => r.ancestorId === nodeId).map((r) => r.descendantId));
}
/** Marks a node as having a boundary (the Phase 7 mock keeps the GeoJSON). */
export function mockSetNodeBoundary(tenantId: string, nodeId: string, has: boolean): number | null {
  const n = tenant(tenantId).nodes.find((x) => x.id === nodeId && !x.deleted);
  if (!n) return null;
  n.hasBoundary = has;
  n.version++;
  save();
  return n.version;
}
/** The person's primary node of a tree on a day (null = unplaced). */
export function mockPrimaryNodeOf(tenantId: string, userId: string, treeKey: string, date = today()): string | null {
  if (!state.tenants[tenantId] && !installed) return null;
  return primaryOf(tenant(tenantId), userId, treeKey, date)?.nodeId ?? null;
}
/** Transfer: the current primary placement ends the day before `from`; a new one starts on `toNodeId` (history kept). */
export function mockTransferPlacement(tenantId: string, userId: string, treeKey: string, toNodeId: string, from: string): void {
  const t = tenant(tenantId);
  const cur = t.assignments.filter((a) => a.userId === userId && a.treeKey === treeKey && a.isPrimary && (a.effectiveTo === null || a.effectiveTo >= from));
  const roleId = cur[0]?.roleId ?? null;
  for (const a of cur) {
    a.effectiveTo = addDays(a.effectiveFrom > from ? a.effectiveFrom : from, -1);
    a.version++;
  }
  t.assignments.push({ id: uuid(), treeKey, nodeId: toNodeId, userId, roleId, isPrimary: true, effectiveFrom: from, effectiveTo: null, version: 1 });
  save();
}
/** Exit: every current / future placement of the person ends on `lastDay`. Returns how many were ended. */
export function mockEndPlacements(tenantId: string, userId: string, lastDay: string): number {
  if (!state.tenants[tenantId] && !installed) return 0;
  const t = tenant(tenantId);
  let n = 0;
  for (const a of t.assignments.filter((x) => x.userId === userId && (x.effectiveTo === null || x.effectiveTo > lastDay))) {
    a.effectiveTo = a.effectiveFrom > lastDay ? a.effectiveFrom : lastDay;
    a.version++;
    n++;
  }
  save();
  return n;
}
let installed = false;

export function installHierarchyMock(server: MockServer, auth: HierarchyMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };
  installed = true;
  previews.clear();
  setMockHierarchyHooks({ subtree: subtreeUsers, reactivate: assertReactivation });
  setMockMeHierarchy(meHierarchy);
  // §11: POST /admin/users { placement } places the new person in the same "transaction" (rolled back on refusal).
  setMockPlacementHook((req, _tenantId, userId, placement) => {
    const c = need(req, 'hierarchy.assignment.manage');
    const n = nodeOr404(c, str(placement.nodeId), { live: true, path: 'placement.nodeId' });
    if (n.treeKey !== 'ORG_REPORTING') throw invalid('placement.nodeId', 'other tree');
    const from = str(placement.effectiveFrom) || today();
    checkDate(c, from, 'placement.effectiveFrom');
    checkNodeExisted(n, from, 'placement.effectiveFrom');
    assertNoEscalation(c, n, userId);
    const roleId = roleIn(c, placement.roleId, userId, 'placement.roleId');
    const a: MAssign = { id: uuid(), treeKey: n.treeKey, nodeId: n.id, userId, roleId, isPrimary: true, effectiveFrom: from, effectiveTo: null, version: 1 };
    guarded(c.tenantId, c.t, n.treeKey, () => void c.t.assignments.push(a), [from]);
    commit(c, n.treeKey, { action: 'assignment.created', entityId: a.id, params: assignParams(c, a, n), summary: `${userName(c.tenantId, userId).name} placed on ${n.code} from ${from}`, reason: null, structural: false, users: [userId] });
  });

  const PERM = new Map(SEED_PERMISSIONS.map((p) => [p.key, p]));
  const requestChannel = (req: MockRequest) => (['android', 'ios'].includes((req.headers.get('X-App-Platform') ?? 'web').toLowerCase()) ? 'MOBILE' : 'WEB');
  /** Every listed permission, from the RBAC mock's current grants (server: checked on every request). */
  const need = (req: MockRequest, ...keys: string[]) => {
    const c = auth.tenantCaller(req);
    const az = authzOf(c.tenantId, c.userId);
    for (const k of keys) {
      if (!az.permissions.includes(k)) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: k });
      const p = PERM.get(k);
      if (p && p.channel !== 'BOTH' && p.channel !== 'PLATFORM' && p.channel !== requestChannel(req)) throw err('CHANNEL_NOT_ALLOWED', 'This function is not available on this channel', 403, { permission: k });
    }
    const name = mockTenantUsers(c.tenantId).find((u) => u.id === c.userId)?.name ?? null;
    return { ...c, t: tenant(c.tenantId), az, actor: { id: c.userId, name } };
  };
  type Caller = ReturnType<typeof need>;
  /** Held keys allowed on the request's channel. */
  const usable = (req: MockRequest, az: { permissions: string[] }, k: string) => {
    const p = PERM.get(k);
    return az.permissions.includes(k) && (!p || p.channel === 'BOTH' || p.channel === 'PLATFORM' || p.channel === requestChannel(req));
  };
  /**
   * §11.2 coarse check (server TREE_ACTION_ANY): any key that opens some tree for `action`; the tree itself is checked
   * by treeAccess / the per-tree scope (visibleNodes).
   */
  const needTreeAny = (req: MockRequest, action: TreeAction) => {
    const c = auth.tenantCaller(req);
    const az = authzOf(c.tenantId, c.userId);
    const anyOf = TREE_ACTION_ANY[action];
    if (!anyOf.some((k) => usable(req, az, k))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: anyOf[0], anyOf: [...anyOf] });
    const name = mockTenantUsers(c.tenantId).find((u) => u.id === c.userId)?.name ?? null;
    return { ...c, t: tenant(c.tenantId), az, actor: { id: c.userId, name }, req };
  };
  /** Keys of the caller that open `treeKey` for `action` (the tree's gate row; no gate → the hierarchy key). */
  const heldTreeKeys = (c: { az: { permissions: string[] }; req?: MockRequest }, treeKey: string, action: TreeAction) =>
    treeGateKeys(treeKey, action).filter((k) => (c.req ? usable(c.req, c.az, k) : c.az.permissions.includes(k)));
  /** 403 when no held key opens this tree for `action` (server treeVisible 'forbidden'). */
  const treeAccess = (c: Caller, treeKey: string, action: TreeAction = 'view') => {
    if (heldTreeKeys(c, treeKey, action).length) return;
    const anyOf = treeGateKeys(treeKey, action);
    throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: anyOf[0], anyOf: [...anyOf], treeKey });
  };
  const reasonOf = (b: Record<string, unknown>) => {
    const reason = str(b.reason);
    if (!reason) throw invalid('reason', 'Required');
    if (reason.length > 500) throw invalid('reason', 'At most 500 characters');
    return reason;
  };
  /** §11: level writes, restructure and the integrity check need the ORG scope for their permission. */
  const orgScopeOf = (c: Caller, key: string) => (c.az as { scopesByPermission?: Record<string, { dataScope: string }> }).scopesByPermission?.[key]?.dataScope ?? c.az.dataScope;
  const orgScope = (c: Caller, key: string) => {
    const scope = orgScopeOf(c, key);
    if (scope !== 'ORG') throw err('FORBIDDEN', 'This action changes the whole tree and needs organization-wide scope', 403, { reason: 'SCOPE_TOO_NARROW', permission: key });
  };
  const versionOf = (b: Record<string, unknown>) => {
    if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
    return b.version;
  };
  /** Placements never start before the node existed (its first history row). */
  const checkNodeExisted = (n: MNode, from: string, path = 'effectiveFrom') => {
    if (n.createdOn && from < n.createdOn) throw err('VALIDATION_FAILED', 'The node did not exist on this date', 400, [{ path, message: `must be on or after ${n.createdOn}`, reason: 'BEFORE_NODE_EXISTED' }]);
  };
  /**
   * No placement may widen anyone's reach beyond the actor's: without ORG scope for hierarchy.assignment.manage the
   * actor never places themself, and the assignee's reach from the actor's node (distance + their depth) must stay
   * within the actor's depth limit for each subtree-scoped permission → 403 SCOPE_ESCALATION.
   */
  const assertNoEscalation = (c: Caller, n: MNode, userId: string) => {
    const key = 'hierarchy.assignment.manage';
    if (orgScopeOf(c, key) === 'ORG') return;
    if (userId === c.userId) throw err('FORBIDDEN', 'You cannot place yourself; ask someone with organization-wide scope', 403, { reason: 'SCOPE_ESCALATION', permission: key, scopedPermission: key });
    const subtree = n.treeKey === 'ORG_REPORTING' ? 'REPORTING_SUBTREE' : n.treeKey === 'TERRITORY' ? 'TERRITORY_SUBTREE' : null;
    if (!subtree) return;
    const d = today();
    const mine = new Set(c.t.assignments.filter((a) => a.userId === c.userId && a.treeKey === n.treeKey && validOn(a, d)).map((a) => a.nodeId));
    const dists = c.t.closure.filter((r) => mine.has(r.ancestorId) && r.descendantId === n.id).map((r) => r.depth);
    const dist = dists.length ? Math.min(...dists) : Number.POSITIVE_INFINITY;
    type Grant = { dataScope: string; maxDepth?: number | null };
    const target = (authzOf(c.tenantId, userId) as { scopesByPermission?: Record<string, Grant> }).scopesByPermission ?? {};
    const mineG = (c.az as { scopesByPermission?: Record<string, Grant> }).scopesByPermission ?? {};
    for (const [k, eg] of Object.entries(target).sort(([x], [y]) => x.localeCompare(y))) {
      if (eg.dataScope !== subtree) continue;
      const ag = mineG[k];
      if (!ag || ag.dataScope !== subtree || ag.maxDepth == null) continue;
      if (dist + (eg.maxDepth ?? Number.POSITIVE_INFINITY) > ag.maxDepth)
        throw err('FORBIDDEN', 'This placement would let the person see further than you can', 403, { reason: 'SCOPE_ESCALATION', permission: key, scopedPermission: k, dataScope: eg.dataScope, scopeMaxDepth: eg.maxDepth ?? null });
    }
  };
  /** The person already has a row on this node valid on / after `from` → 409 ALREADY_ON_NODE. */
  const assertNotOnNode = (c: Caller, userId: string, nodeId: string, from: string) => {
    const clash = c.t.assignments.find((a) => a.userId === userId && a.nodeId === nodeId && (a.effectiveTo === null || a.effectiveTo >= from) && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom));
    if (clash) throw err('CONFLICT', 'The person already sits on this node', 409, { reason: 'ALREADY_ON_NODE', assignmentId: clash.id });
  };
  const assignParams = (c: Caller, a: MAssign, n: MNode) => ({ assignmentId: a.id, userId: a.userId, userName: userName(c.tenantId, a.userId).name, nodeId: n.id, nodeCode: n.code, nodeName: n.name, isPrimary: a.isPrimary, effectiveFrom: a.effectiveFrom });
  const conflict = (current: number) => err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
  const asOfOf = (req: MockRequest): string | null => {
    const v = req.query.get('asOf');
    if (!v) return null;
    if (!isIsoDate(v)) throw invalid('asOf', 'Use YYYY-MM-DD');
    return v;
  };
  const pageOf = (req: MockRequest, max = 100) => {
    const page = Math.max(1, Number(req.query.get('page')) || 1);
    const pageSize = Number(req.query.get('pageSize')) || 20;
    if (pageSize > max) throw invalid('pageSize', `Too big: expected number to be <=${max}`);
    return { page, pageSize: Math.max(1, pageSize) };
  };
  /** Nodes the caller may see in a tree (hierarchy.node.view scope): ORG = all; else the subtree of their nodes. */
  /**
   * Nodes of `treeKey` the caller may see for `action`: the broadest scope among the held keys that open THAT tree
   * (§11.2, per permission); no such key → nothing (routes addressed by a node id then answer 404).
   */
  const visibleNodes = (c: Caller, treeKey: string, action: TreeAction = 'view'): Set<string> | 'ALL' => {
    const held = heldTreeKeys(c, treeKey, action);
    if (!held.length) return new Set();
    const grants = held.map((k) => c.az.scopesByPermission[k] ?? { dataScope: c.az.dataScope, maxDepth: null });
    if (grants.some((g) => g.dataScope === 'ORG')) return 'ALL';
    const out = new Set<string>();
    for (const g of grants) for (const id of subtreeNodes(c.t, c.userId, treeKey, g.dataScope === 'OWN' ? 0 : (g.maxDepth ?? null))) out.add(id);
    return out;
  };
  const nodeOr404 = (c: Caller, id: string, opts: { live?: boolean; path?: string; action?: TreeAction } = {}) => {
    const n = c.t.nodes.find((x) => x.id === id && !x.deleted);
    if (!n) throw err('NOT_FOUND', 'Node not found', 404);
    const vis = visibleNodes(c, n.treeKey, opts.action ?? 'view');
    if (vis !== 'ALL' && !vis.has(n.id)) throw err('NOT_FOUND', 'Node not found', 404);
    if (opts.live && n.status !== 'ACTIVE') throw err('VALIDATION_FAILED', 'The node is inactive', 400, [{ path: opts.path ?? 'nodeId', message: 'inactive node' }]);
    return n;
  };
  /**
   * Review M1: the scope is checked in the as-of view too. A node removed since is readable only with an as-of date
   * and the ORG scope (its old place cannot be checked against today's subtree).
   */
  const scopedNode = (c: Caller, id: string, asOf: string | null) => {
    if (!asOf) return nodeOr404(c, id);
    const n = c.t.nodes.find((x) => x.id === id);
    if (!n) throw err('NOT_FOUND', 'Node not found', 404);
    const vis = visibleNodes(c, n.treeKey);
    if (vis !== 'ALL' && (n.deleted || !vis.has(n.id))) throw err('NOT_FOUND', 'Node not found', 404);
    return n;
  };
  const detail = (c: Caller, n: MNode) => {
    const v = viewOf(c.t, n.treeKey, null);
    return { ...nodeDto(c.t, n, v, childIndex(v.nodes)), breadcrumb: breadcrumb(v, n.id), levelLabels: levelLabelsOf(v, n.levelId) };
  };
  const tree = (c: Caller, key: string) => treeOr404(c.t, key);
  /** Level counts (nodes, people) of what the caller may see. */
  const scopedLevelDto = (c: Caller, l: MLevel) => {
    const vis = visibleNodes(c, l.treeKey);
    return levelDto(c.t, l, c.t.levels, liveNodes(c.t, l.treeKey).filter((n) => vis === 'ALL' || vis.has(n.id)));
  };
  /** Bookkeeping of every write: tree version, snapshot (structure), history, authz/scope versions, derived lines, mirror. */
  const commit = (c: Caller, treeKey: string, h: { action: string; entityId: string | null; params?: Record<string, unknown>; summary: string; reason: string | null; structural: boolean; opId?: string; users?: string[] }) => {
    const tr = tree(c, treeKey);
    tr.version++;
    if (h.structural) {
      const snap = snapshotOf(c.t, treeKey, today());
      const same = c.t.snapshots.findIndex((s) => s.treeKey === treeKey && s.date === snap.date);
      if (same >= 0) c.t.snapshots[same] = snap;
      else c.t.snapshots.push(snap);
      const mine = c.t.snapshots.filter((s) => s.treeKey === treeKey);
      // Keep the seed (oldest) snapshot and the latest ones.
      if (mine.length > SNAPSHOT_KEEP) c.t.snapshots.splice(c.t.snapshots.indexOf(mine[1]), 1);
    }
    c.t.history.unshift({
      id: uuid(),
      treeKey,
      treeVersion: tr.version,
      action: h.action,
      entityId: h.entityId,
      params: h.params ?? {},
      summary: h.summary,
      reason: h.reason,
      actorUserId: c.userId,
      actorName: c.actor.name,
      restructureOperationId: h.opId ?? null,
      createdAt: nowIso(),
    });
    if (c.t.history.length > 1000) c.t.history.length = 1000;
    mockSyncReportsTo(c.tenantId, reportingLines(c.tenantId));
    mockBumpAuthz(c.tenantId, h.users ?? []);
    save();
    mirror(c.tenantId);
  };
  // Review L2: the server's limits (node name 1–200, code 1–64 after trimming).
  const nameIn = (v: unknown, path: string, max = 200) => {
    const s = str(v);
    if (!s || s.length > max) throw invalid(path, `Required (1–${max} characters)`);
    return s;
  };
  const codeIn = (c: Caller, treeKey: string, v: unknown, exceptId?: string) => {
    const code = str(v);
    if (!code || code.length > 64) throw invalid('code', 'Required (1–64 characters)');
    if (liveNodes(c.t, treeKey).some((n) => n.code.toLowerCase() === code.toLowerCase() && n.id !== exceptId)) throw err('DUPLICATE', 'A node with this code already exists in this tree', 409, { field: 'code' });
    return code;
  };
  /** §3 back-dating: before today only with the sensitive permission, and never before an existing closed row's end. */
  const checkDate = (c: Caller, date: string, path: string, userId?: string, treeKey?: string) => {
    if (!isIsoDate(date)) throw invalid(path, 'Use YYYY-MM-DD');
    if (date < today() && !c.az.permissions.includes(BACKDATE_PERMISSION)) throw err('FORBIDDEN', 'Back-dating needs the back-date permission', 403, { permission: BACKDATE_PERMISSION, path });
    if (userId && treeKey) {
      const lastEnd = c.t.assignments
        .filter((a) => a.userId === userId && a.treeKey === treeKey && a.effectiveTo !== null && a.effectiveTo >= a.effectiveFrom)
        .reduce<string | null>((m, a) => (m === null || a.effectiveTo! > m ? a.effectiveTo : m), null);
      if (lastEnd && date <= lastEnd) throw invalid(path, `must be after ${lastEnd}`, 'BEFORE_CLOSED_ASSIGNMENT');
    }
  };
  /** The role of a position must be one the person holds (server assertRoleOfUser: 400 ROLE_NOT_HELD). */
  const roleIn = (c: Caller, v: unknown, userId: string, path = 'roleId'): string | null => {
    if (v === undefined || v === null || v === '') return null;
    const id = str(v);
    if (!mockLiveRoles(c.tenantId).some((r) => r.id === id) || !mockRolesOf(c.tenantId, userId).some((r) => r.id === id))
      throw err('VALIDATION_FAILED', 'The person does not hold this role', 400, [{ path, message: 'role not held', reason: 'ROLE_NOT_HELD' }]);
    return id;
  };
  const userIn = (c: Caller, id: string) => {
    const u = mockTenantUsers(c.tenantId).find((x) => x.id === id);
    if (!u) throw invalid('userId', 'unknown user');
    if (u.status !== 'ACTIVE') throw err('INVALID_TRANSITION', 'Only active people can be placed', 409, { from: u.status });
    return u;
  };
  const assignmentOr404 = (c: Caller, id: string) => {
    const a = c.t.assignments.find((x) => x.id === id);
    if (!a) throw err('NOT_FOUND', 'Assignment not found', 404);
    return a;
  };
  const restructureBody = (c: Caller, treeKey: string, b: Record<string, unknown>, requireReason: boolean): RestructureBody => {
    const issues = validateRestructure(b, ctxOf(c.t, treeKey), { requireReason });
    if (issues.some((i) => i.message === 'DUPLICATE_LEVEL_KEY')) throw err('DUPLICATE', 'A level with this key already exists', 409, { field: 'level.key' });
    if (issues.some((i) => i.message === 'DUPLICATE_CODE')) throw err('DUPLICATE', 'Two new nodes have the same code', 409, { field: 'grouping.newNode.code' });
    // Coded issues carry `reason` (MISSING_CHILDREN, MIXED_PARENTS, REASSIGNMENT_REQUIRED …) next to their path.
    const coded = issues.map((i) => {
      const code = /^([A-Z][A-Z_]+)(?::|$)/.exec(i.message)?.[1];
      return code ? { ...i, reason: code } : i;
    });
    if (coded.length) throw err('VALIDATION_FAILED', 'Invalid restructure', 400, coded);
    // Restructures take effect today (or back-dated); a future date is not supported yet.
    if (typeof b.effectiveFrom === 'string' && b.effectiveFrom > today())
      throw err('VALIDATION_FAILED', 'Invalid restructure', 400, [{ path: 'effectiveFrom', reason: 'FUTURE_RESTRUCTURE_NOT_SUPPORTED', message: 'FUTURE_RESTRUCTURE_NOT_SUPPORTED' }]);
    if (typeof b.effectiveFrom === 'string') checkDate(c, b.effectiveFrom, 'effectiveFrom');
    return b as unknown as RestructureBody;
  };
  const simulate = (c: Caller, treeKey: string, rb: RestructureBody) => {
    const before = structuredClone(c.t);
    const after = structuredClone(c.t);
    const r = runOperation(c.tenantId, after, treeKey, rb);
    return { before, after, r, impact: impactOf(c.tenantId, before, after, treeKey, r) };
  };

  server
    /* ---------- trees and levels ---------- */
    .on('GET', '/admin/hierarchy/trees', (req) => {
      const c = needTreeAny(req, 'view');
      return [...c.t.trees]
        .filter((tr) => heldTreeKeys(c, tr.key, 'view').length > 0)
        .sort((a, b) => a.sort - b.sort)
        .map((tr) => {
          // Counts are scoped: only what the caller may see.
          const vis = visibleNodes(c, tr.key);
          return { ...tr, maxLevels: mockMaxHierarchyLevels(c.tenantId), levelCount: activeLevels(c.t.levels, tr.key).length, nodeCount: liveNodes(c.t, tr.key).filter((n) => vis === 'ALL' || vis.has(n.id)).length };
        });
    })
    .on('GET', '/admin/hierarchy/trees/:tree/levels', (req) => {
      const c = needTreeAny(req, 'view');
      treeAccess(c, req.params.tree);
      tree(c, req.params.tree);
      return c.t.levels
        .filter((l) => l.treeKey === req.params.tree && !l.removed)
        .sort((a, b) => a.levelOrder - b.levelOrder)
        .map((l) => scopedLevelDto(c, l));
    })
    .on('POST', '/admin/hierarchy/trees/:tree/levels', (req) => {
      const c = need(req, 'hierarchy.level.manage');
      tree(c, req.params.tree);
      const b = body(req);
      const reason = reasonOf(b);
      orgScope(c, 'hierarchy.level.manage');
      // §11: appends a bottom level (same checks as ADD_BOTTOM_LEVEL; nothing moves, so no preview).
      const key = str(b.key);
      if (!LEVEL_KEY_RE.test(key)) throw invalid('key', 'Use capital letters, digits or _ starting with a letter');
      const labels = b.labels as Labels;
      nameIn(labels?.en, 'labels.en', 80);
      const live = activeLevels(c.t.levels, req.params.tree);
      if (c.t.levels.some((x) => x.treeKey === req.params.tree && x.key === key)) throw err('DUPLICATE', 'A level with this key already exists', 409, { field: 'key' });
      assertMaxLevels(c.tenantId, live.length + 1, req.params.tree);
      const l: MLevel = { id: uuid(), treeKey: req.params.tree, key, levelOrder: (live[live.length - 1]?.levelOrder ?? 0) + 10, labels, active: true, settings: (b.settings as LevelSettings) ?? {}, version: 1 };
      c.t.levels.push(l);
      commit(c, l.treeKey, { action: 'level.created', entityId: l.id, params: { levelId: l.id, levelKey: key, labels }, summary: `Level ${labels.en} created`, reason, structural: true });
      return levelDto(c.t, l);
    })
    .on('PATCH', '/admin/hierarchy/trees/:tree/levels/:id', (req) => {
      const c = need(req, 'hierarchy.level.manage');
      tree(c, req.params.tree);
      orgScope(c, 'hierarchy.level.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const l = c.t.levels.find((x) => x.id === req.params.id && x.treeKey === req.params.tree && !x.removed);
      if (!l) throw err('NOT_FOUND', 'Level not found', 404);
      if (versionOf(b) !== l.version) throw conflict(l.version);
      if (b.labels !== undefined) {
        const lb = b.labels as Labels;
        nameIn(lb?.en, 'labels.en', 80);
      }
      if (b.active !== undefined && typeof b.active !== 'boolean') throw invalid('active', 'Must be true or false');
      if (b.settings !== undefined) {
        const s = b.settings as LevelSettings;
        if (!s || typeof s !== 'object' || Array.isArray(s)) throw invalid('settings', 'Must be an object');
        // HierarchyLevelSettings is strict on the server: an unknown key is refused, never silently ignored.
        for (const k of Object.keys(s)) if (!LEVEL_SETTING_KEYS.has(k)) throw invalid(`settings.${k}`, 'Unrecognized key');
        for (const k of ['planningResponsibility', 'approvalResponsibility', 'targetResponsibility', 'territoryScope', 'customerScope', 'allowSkipLevels'] as const)
          if (s[k] !== undefined && typeof s[k] !== 'boolean') throw invalid(`settings.${k}`, 'Must be true or false');
        if (s.visibility !== undefined && (typeof s.visibility !== 'string' || s.visibility.length > 64)) throw invalid('settings.visibility', 'At most 64 characters');
        if (s.effectiveFrom !== undefined && s.effectiveFrom !== null && !isIsoDate(s.effectiveFrom)) throw invalid('settings.effectiveFrom', 'not a calendar date');
        const tk = s.defaultRoleTemplateKeys;
        if (tk !== undefined && (!Array.isArray(tk) || tk.length > 50 || tk.some((x) => typeof x !== 'string' || !x.length || x.length > 64)))
          throw invalid('settings.defaultRoleTemplateKeys', 'Up to 50 keys of 1–64 characters');
        const drl = s.directReportLimit;
        if (drl !== undefined && drl !== null && (!Number.isInteger(drl) || drl < 1 || drl > 100000)) throw invalid('settings.directReportLimit', 'Must be a whole number from 1 to 100000');
        // directReportLimit ≤ the next level's maxUsersInLevel quota (when set, §11).
        const pos = positionOf(c.t.levels, l);
        const below = quotaOf(c.tenantId, l.treeKey, pos + 1);
        if (drl != null && below?.maxUsersInLevel != null && drl > below.maxUsersInLevel)
          throw err('QUOTA_EXCEEDED', 'The direct report limit is above the quota of the level below', 409, { quota: 'directReportLimit', limit: below.maxUsersInLevel, current: drl, treeKey: l.treeKey, levelId: l.id, levelKey: l.key, nodeId: null, day: today(), upgradeHint: true });
      }
      // §1: labels apply at once; settings are saved as a draft with a quota preview; publish makes the draft live.
      let draft: LevelSettings | null = b.settings !== undefined ? (b.settings as LevelSettings) : null;
      if (b.publish === true) {
        draft ??= l.draftSettings ?? null;
        if (!draft) throw err('VALIDATION_FAILED', 'Nothing to publish', 400, [{ path: 'publish', message: 'no draft settings' }]);
      }
      let preview: { violations: QuotaViolation[]; nodesAffected: number; usersAffected: number } | null = null;
      if (draft && b.publish !== true) {
        const probe = structuredClone(c.t.levels);
        const pl = probe.find((x) => x.id === l.id)!;
        pl.settings = draft;
        const before = violations(c.tenantId, c.t, l.treeKey);
        const saved = c.t.levels;
        c.t.levels = probe;
        const after = violations(c.tenantId, c.t, l.treeKey);
        c.t.levels = saved;
        const dto = levelDto(c.t, l);
        preview = { violations: newViolations(before, after), nodesAffected: dto.nodeCount, usersAffected: dto.userCount };
      }
      const published = b.publish === true;
      // `active`: a level with live nodes cannot be deactivated (409 LEVEL_IN_USE); reactivation counts against the
      // plan's level limit.
      const toggled = typeof b.active === 'boolean' && b.active !== l.active;
      if (toggled && b.active === false) {
        const nodes = liveNodes(c.t, l.treeKey).filter((n) => n.levelId === l.id).length;
        if (nodes > 0)
          throw err('CONFLICT', 'Only a level without nodes can be deactivated; use COLLAPSE_MIDDLE_LEVEL or REMOVE_LEVEL to take it out', 409, { reason: 'LEVEL_IN_USE', nodes, operations: ['COLLAPSE_MIDDLE_LEVEL', 'REMOVE_LEVEL'] });
      }
      if (toggled && b.active === true) assertMaxLevels(c.tenantId, c.t.levels.filter((x) => x.treeKey === l.treeKey && x.active).length + 1, l.treeKey);
      guarded(c.tenantId, c.t, l.treeKey, () => {
        if (b.labels !== undefined) l.labels = { ...l.labels, ...(b.labels as Labels) };
        if (toggled) l.active = b.active as boolean;
        if (b.discardDraft === true) l.draftSettings = null;
        if (published) {
          l.settings = draft!;
          l.draftSettings = null;
        } else if (draft) l.draftSettings = draft;
        l.version++;
      });
      const action = published ? 'level.settings_published' : draft ? 'level.settings_drafted' : toggled ? (l.active ? 'level.reactivated' : 'level.deactivated') : 'level.updated';
      commit(c, l.treeKey, { action, entityId: l.id, params: { levelId: l.id, levelKey: l.key, labels: l.labels }, summary: `Level ${l.labels.en} ${published ? 'settings published' : draft ? 'settings drafted' : 'updated'}`, reason, structural: published || b.labels !== undefined || toggled });
      return { ...levelDto(c.t, l), preview };
    })

    /* ---------- nodes ---------- */
    .on('GET', '/admin/hierarchy/trees/:tree/nodes', (req) => {
      const c = needTreeAny(req, 'view');
      treeAccess(c, req.params.tree);
      const treeKey = req.params.tree;
      tree(c, treeKey);
      const { page, pageSize } = pageOf(req, 500);
      const parentId = req.query.get('parentId');
      const levelId = req.query.get('levelId');
      const search = (req.query.get('search') ?? '').trim().toLowerCase();
      const status = req.query.get('status');
      const v = viewOf(c.t, treeKey, null);
      const kids = childIndex(v.nodes);
      const vis = visibleNodes(c, treeKey);
      let rows = v.nodes.filter((n) => vis === 'ALL' || vis.has(n.id));
      if (parentId) rows = rows.filter((n) => n.parentId === parentId);
      if (levelId) rows = rows.filter((n) => n.levelId === levelId);
      if (req.query.get('root') === 'true') rows = rows.filter((n) => !n.parentId);
      if (search) rows = rows.filter((n) => n.name.toLowerCase().includes(search) || n.code.toLowerCase().includes(search));
      if (status === 'ACTIVE' || status === 'INACTIVE') rows = rows.filter((n) => n.status === status);
      rows.sort(byName);
      return mockPage(
        rows.map((n) => nodeDto(c.t, n, v, kids)),
        page,
        pageSize,
      );
    })
    .on('GET', '/admin/hierarchy/trees/:tree/full', (req) => {
      const c = needTreeAny(req, 'view');
      treeAccess(c, req.params.tree);
      const tr = tree(c, req.params.tree);
      const asOf = asOfOf(req);
      const v = viewOf(c.t, tr.key, asOf);
      const kids = childIndex(v.nodes);
      // Scoped viewers read history within their current scope (removed nodes: organization-wide viewers only).
      const vis = visibleNodes(c, tr.key);
      const orderOf = new Map(v.levels.map((l) => [l.id, l.levelOrder]));
      const keyOf = (n: MNode) => [orderOf.get(n.levelId) ?? 0, n.id] as const;
      let nodes = v.nodes.filter((n) => vis === 'ALL' || vis.has(n.id)).sort((a, b) => keyOf(a)[0] - keyOf(b)[0] || a.id.localeCompare(b.id));
      const levelId = req.query.get('levelId');
      if (levelId) nodes = nodes.filter((n) => n.levelId === levelId);
      const limit = req.query.get('limit') ? Number(req.query.get('limit')) : FULL_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > FULL_LIMIT_MAX) throw invalid('limit', `Must be 1–${FULL_LIMIT_MAX}`);
      // Keyset cursor "<levelOrder>:<id>" (the last row of the previous page).
      const cursor = req.query.get('cursor');
      if (cursor) {
        const m = /^(-?\d+):(.+)$/.exec(cursor);
        if (!m) throw err('VALIDATION_FAILED', 'Invalid cursor', 400, [{ path: 'cursor', message: 'invalid' }]);
        const [lo, id] = [Number(m[1]), m[2]];
        nodes = nodes.filter((n) => keyOf(n)[0] > lo || (keyOf(n)[0] === lo && n.id > id));
      }
      const slice = nodes.slice(0, limit);
      const lastRow = slice[slice.length - 1];
      const snapVersion = asOf ? (c.t.snapshots.filter((s) => s.treeKey === tr.key && s.date <= asOf).pop()?.version ?? 1) : tr.version;
      return {
        treeKey: tr.key,
        version: snapVersion,
        asOf,
        levels: v.levels.map((l) => levelDto(c.t, l, v.levels, v.nodes, v.date)),
        nodes: slice.map((n) => nodeDto(c.t, n, v, kids)),
        nextCursor: nodes.length > limit && lastRow ? `${keyOf(lastRow)[0]}:${lastRow.id}` : null,
      };
    })
    .on('GET', '/admin/hierarchy/nodes/:id/descendants', (req) => {
      const c = needTreeAny(req, 'view');
      const asOf = asOfOf(req);
      const live = c.t.nodes.find((x) => x.id === req.params.id);
      const treeKey = live?.treeKey ?? c.t.snapshots.find((s) => s.nodes.some((n) => n.id === req.params.id))?.treeKey;
      if (!treeKey) throw err('NOT_FOUND', 'Node not found', 404);
      scopedNode(c, req.params.id, asOf);
      const v = viewOf(c.t, treeKey, asOf);
      if (!v.nodes.some((n) => n.id === req.params.id)) throw err('NOT_FOUND', 'Node not found', 404);
      const depthQ = req.query.get('depth');
      const maxDepth = depthQ ? Number(depthQ) : null;
      if (maxDepth !== null && (!Number.isInteger(maxDepth) || maxDepth < 1)) throw invalid('depth', 'Must be a whole number from 1');
      const limit = req.query.get('limit') ? Number(req.query.get('limit')) : FULL_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > FULL_LIMIT_MAX) throw invalid('limit', `Must be 1–${FULL_LIMIT_MAX}`);
      const cursor = decodeCursor(req.query.get('cursor'));
      const kids = childIndex(v.nodes);
      const byId = new Map(v.nodes.map((n) => [n.id, n]));
      // Only nodes inside the caller's scope (live and as of a date), keyset-ordered by (depth, name, id).
      const vis = visibleNodes(c, treeKey);
      const cmp = (a: { depth: number; name: string; id: string }, b: { depth: number; name: string; id: string }) => a.depth - b.depth || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
      const rows = v.closure
        .filter((r) => r.ancestorId === req.params.id && r.depth > 0 && (maxDepth === null || r.depth <= maxDepth) && (vis === 'ALL' || vis.has(r.descendantId)))
        .map((r) => ({ n: byId.get(r.descendantId)!, depth: r.depth }))
        .filter((x) => x.n)
        .map((x) => ({ ...x, key: { depth: x.depth, name: x.n.name, id: x.n.id } }))
        .sort((a, b) => cmp(a.key, b.key))
        .filter((x) => !cursor || cmp(x.key, cursor) > 0);
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return mockCursorPage(
        page.map((x) => nodeDto(c.t, x.n, v, kids, x.depth)),
        rows.length > limit && last ? encodeCursor(last.key) : null,
      );
    })
    .on('GET', '/admin/hierarchy/nodes/:id/ancestors', (req) => {
      const c = needTreeAny(req, 'view');
      const asOf = asOfOf(req);
      const live = c.t.nodes.find((x) => x.id === req.params.id);
      if (!live) throw err('NOT_FOUND', 'Node not found', 404);
      scopedNode(c, req.params.id, asOf);
      const v = viewOf(c.t, live.treeKey, asOf);
      const kids = childIndex(v.nodes);
      const byId = new Map(v.nodes.map((n) => [n.id, n]));
      // Only ancestors inside the caller's scope (higher names: the breadcrumb of GET /nodes/:id).
      const vis = visibleNodes(c, live.treeKey);
      return v.closure
        .filter((r) => r.descendantId === req.params.id && r.depth > 0 && (vis === 'ALL' || vis.has(r.ancestorId)))
        .sort((a, b) => b.depth - a.depth)
        .map((r) => (byId.get(r.ancestorId) ? nodeDto(c.t, byId.get(r.ancestorId)!, v, kids, r.depth) : null))
        .filter(Boolean);
    })
    .on('GET', '/admin/hierarchy/nodes/:id/assignments', (req) => {
      const c = needTreeAny(req, 'view');
      const asOf = asOfOf(req);
      scopedNode(c, req.params.id, asOf);
      const d = asOf ?? today();
      return c.t.assignments
        .filter((a) => a.nodeId === req.params.id && (asOf ? validOn(a, d) : (a.effectiveTo === null || a.effectiveTo >= d) && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom)))
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.effectiveFrom.localeCompare(b.effectiveFrom))
        .map((a) => assignmentDto(c.tenantId, c.t, a));
    })
    .on('GET', '/admin/hierarchy/nodes/:id', (req) => {
      const c = needTreeAny(req, 'view');
      return detail(c, nodeOr404(c, req.params.id));
    })
    .on('POST', '/admin/hierarchy/nodes', (req) => {
      const c = needTreeAny(req, 'manage');
      const b = body(req);
      const reason = reasonOf(b);
      const treeKey = str(b.treeKey);
      tree(c, treeKey);
      treeAccess(c, treeKey, 'manage');
      // The server walks the live (not removed) levels: the level below an inactive one is that inactive level (409 LEVEL_INACTIVE).
      const levels = c.t.levels.filter((l) => l.treeKey === treeKey && !l.removed).sort((x, y) => x.levelOrder - y.levelOrder);
      const parentId = b.parentId === null || b.parentId === undefined || b.parentId === '' ? null : str(b.parentId);
      let level = levels[0];
      if (parentId) {
        // Unknown, in another tree or out of scope → 404 (as the server).
        const parent = nodeOr404(c, parentId, { live: true, path: 'parentId', action: 'manage' });
        if (parent.treeKey !== treeKey) throw err('NOT_FOUND', 'Parent node not found', 404);
        const i = levels.findIndex((l) => l.id === parent.levelId);
        level = levels[i + 1];
        if (!level) throw err('CONFLICT', 'There is no level below the parent; add a level first', 409, { reason: 'NO_LEVEL_BELOW' });
      } else {
        if (!level) throw err('CONFLICT', 'There is no level below the parent; add a level first', 409, { reason: 'NO_LEVEL_BELOW' });
        // Without a parent only a top-level node (and only with an ORG node.manage scope).
        if (visibleNodes(c, treeKey, 'manage') !== 'ALL') throw err('FORBIDDEN', 'Creating a top-level node needs organization-wide scope', 403, { reason: 'SCOPE_TOO_NARROW', permission: 'hierarchy.node.manage' });
      }
      if (b.levelId !== undefined && b.levelId !== null && b.levelId !== level.id) {
        const want = levels.find((l) => l.id === b.levelId);
        if (!want) throw err('VALIDATION_FAILED', 'Unknown level', 400, [{ path: 'levelId', message: 'unknown' }]);
        // Another level only when that level allows skipping (§11).
        if (!want.settings.allowSkipLevels || (parentId === null) !== (levels[0].id === want.id)) throw err('INVALID_TRANSITION', 'A node must sit on the level directly below its parent', 409, { reason: 'LEVEL_MISMATCH' });
        level = want;
      }
      if (!level.active) throw err('CONFLICT', 'The level is inactive', 409, { reason: 'LEVEL_INACTIVE', levelId: level.id });
      const name = nameIn(b.name, 'name');
      const code = codeIn(c, treeKey, b.code);
      const n: MNode = { id: uuid(), treeKey, levelId: level.id, parentId, code, name, status: 'ACTIVE', metadata: {}, hasBoundary: false, version: 1, deleted: false, createdOn: today() };
      guarded(c.tenantId, c.t, treeKey, () => {
        c.t.nodes.push(n);
        c.t.closure = [...c.t.closure, ...closureForNewNode(c.t.closure, n.id, parentId)];
      });
      const parentNode = parentId ? c.t.nodes.find((x) => x.id === parentId) : undefined;
      commit(c, treeKey, {
        action: 'node.created',
        entityId: n.id,
        params: { nodeId: n.id, code, name, levelId: level.id, parentId, parentCode: parentNode?.code ?? null },
        summary: `Node ${code} ${name} created${parentNode ? ` under ${parentNode.code}` : ' at the top'}`,
        reason,
        structural: true,
      });
      return detail(c, n);
    })
    .on('PATCH', '/admin/hierarchy/nodes/:id', (req) => {
      const c = needTreeAny(req, 'manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, req.params.id, { action: 'manage' });
      if (versionOf(b) !== n.version) throw conflict(n.version);
      const name = b.name !== undefined ? nameIn(b.name, 'name') : undefined;
      const code = b.code !== undefined ? codeIn(c, n.treeKey, b.code, n.id) : undefined;
      const status = b.status;
      if (status !== undefined && status !== 'ACTIVE' && status !== 'INACTIVE') throw invalid('status', 'must be ACTIVE or INACTIVE');
      const d = today();
      if (status === 'INACTIVE' && n.status === 'ACTIVE') {
        // Deactivating keeps history: only a node without active children and without current or future people.
        const activeKids = liveNodes(c.t, n.treeKey).filter((x) => x.parentId === n.id && x.status === 'ACTIVE').length;
        const people = c.t.assignments.filter((a) => a.nodeId === n.id && (a.effectiveTo === null || a.effectiveTo >= d) && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom)).length;
        if (activeKids || people) throw err('CONFLICT', 'Move the people and active child nodes away before deactivating the node', 409, { reason: 'NODE_IN_USE' });
      }
      if (status === 'ACTIVE' && n.status === 'INACTIVE' && n.parentId && c.t.nodes.find((x) => x.id === n.parentId)?.status !== 'ACTIVE')
        throw err('CONFLICT', 'Activate the parent node first', 409, { reason: 'PARENT_INACTIVE' });
      guarded(c.tenantId, c.t, n.treeKey, () => {
        if (name !== undefined) n.name = name;
        if (code !== undefined) n.code = code;
        if (b.metadata !== undefined && b.metadata && typeof b.metadata === 'object') n.metadata = b.metadata as Record<string, unknown>;
        if (status !== undefined) n.status = status;
        n.version++;
      });
      const what = status === 'INACTIVE' ? 'node.deactivated' : status === 'ACTIVE' ? 'node.reactivated' : 'node.updated';
      commit(c, n.treeKey, { action: what, entityId: n.id, params: { nodeId: n.id, code: n.code, name: n.name, status: n.status }, summary: `${n.name} ${what === 'node.updated' ? 'updated' : what === 'node.deactivated' ? 'deactivated' : 'reactivated'}`, reason, structural: true });
      return detail(c, n);
    })
    .on('POST', '/admin/hierarchy/nodes/:id/move', (req) => {
      const c = needTreeAny(req, 'manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, req.params.id, { action: 'manage' });
      if (versionOf(b) !== n.version) throw conflict(n.version);
      if ((b.newParentId ?? null) === n.parentId) throw err('VALIDATION_FAILED', 'The node already sits there', 400, [{ path: 'newParentId', message: 'same parent', reason: 'SAME_PARENT' }]);
      if (b.newParentId === null) {
        // To the top (server): organization-wide scope, and only a node of the top level can be a root.
        if (orgScopeOf(c, 'hierarchy.node.manage') !== 'ORG') throw err('FORBIDDEN', 'Making a top-level node needs organization-wide scope', 403, { reason: 'SCOPE_TOO_NARROW', permission: 'hierarchy.node.manage' });
        if (activeLevels(c.t.levels, n.treeKey)[0]?.id !== n.levelId) throw err('INVALID_TRANSITION', 'Only nodes of the top level can be roots', 409, { reason: 'LEVEL_MISMATCH' });
        const was = c.t.nodes.find((x) => x.id === n.parentId);
        guarded(c.tenantId, c.t, n.treeKey, () => {
          c.t.closure = moveSubtree(c.t.closure, n.id, null);
          n.parentId = null;
          n.version++;
        });
        commit(c, n.treeKey, { action: 'node.moved', entityId: n.id, params: { nodeId: n.id, code: n.code, name: n.name, fromParentId: was?.id ?? null, toParentId: null, toParentCode: null }, summary: `${n.name} moved to the top`, reason, structural: true });
        return detail(c, n);
      }
      const to = nodeOr404(c, str(b.newParentId), { live: true, path: 'newParentId', action: 'manage' });
      if (to.treeKey !== n.treeKey) throw err('NOT_FOUND', 'Parent node not found', 404);
      if (c.t.closure.some((r) => r.ancestorId === n.id && r.descendantId === to.id))
        throw err('VALIDATION_FAILED', 'A node cannot move below itself', 400, [{ path: 'newParentId', message: 'CYCLE', reason: 'CYCLE' }]);
      const levels = activeLevels(c.t.levels, n.treeKey);
      if (levels[levels.findIndex((l) => l.id === to.levelId) + 1]?.id !== n.levelId)
        throw err('INVALID_TRANSITION', 'A node must sit on the level directly below its parent', 409, { reason: 'LEVEL_MISMATCH' });
      const from = c.t.nodes.find((x) => x.id === n.parentId);
      guarded(c.tenantId, c.t, n.treeKey, () => {
        c.t.closure = moveSubtree(c.t.closure, n.id, to.id);
        n.parentId = to.id;
        n.version++;
      });
      const users = c.t.assignments.filter((a) => validOn(a, today()) && c.t.closure.some((r) => r.ancestorId === n.id && r.descendantId === a.nodeId)).map((a) => a.userId);
      commit(c, n.treeKey, { action: 'node.moved', entityId: n.id, params: { nodeId: n.id, code: n.code, name: n.name, fromParentId: from?.id ?? null, toParentId: to.id, toParentCode: to.code }, summary: `${n.name} moved from ${from?.name ?? '—'} to ${to.name}`, reason, structural: true, users });
      return detail(c, n);
    })
    .on('DELETE', '/admin/hierarchy/nodes/:id', (req) => {
      const c = needTreeAny(req, 'manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, req.params.id, { action: 'manage' });
      if (versionOf(b) !== n.version) throw conflict(n.version);
      // As the server: no live child (any status) and nobody current or planned on it; past people stay in history.
      const d = today();
      const kids = liveNodes(c.t, n.treeKey).filter((x) => x.parentId === n.id).length;
      const people = c.t.assignments.filter((a) => a.nodeId === n.id && (a.effectiveTo === null || a.effectiveTo >= d) && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom)).length;
      if (kids || people) throw err('CONFLICT', 'Only an empty leaf node can be deleted', 409, { reason: 'NODE_NOT_EMPTY', children: kids, assignments: people });
      n.deleted = true;
      n.version++;
      c.t.closure = dropFromClosure(c.t.closure, new Set([n.id]));
      commit(c, n.treeKey, { action: 'node.deleted', entityId: n.id, params: { nodeId: n.id, code: n.code, name: n.name, parentId: n.parentId }, summary: `${n.name} deleted`, reason, structural: true });
      return { id: n.id, deleted: true };
    })

    /* ---------- assignments ---------- */
    .on('POST', '/admin/hierarchy/assignments', (req) => {
      const c = need(req, 'hierarchy.assignment.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, str(b.nodeId), { live: true });
      const u = userIn(c, str(b.userId));
      // Placing yourself (or someone beyond your own reach) would widen a scope: SCOPE_ESCALATION.
      assertNoEscalation(c, n, u.id);
      const isPrimary = b.isPrimary !== false;
      const from = str(b.effectiveFrom) || today();
      checkDate(c, from, 'effectiveFrom', u.id, n.treeKey);
      checkNodeExisted(n, from);
      const roleId = roleIn(c, b.roleId, u.id);
      const open = (a: MAssign) => a.effectiveTo === null || a.effectiveTo >= from;
      if (isPrimary && c.t.assignments.some((a) => a.userId === u.id && a.treeKey === n.treeKey && a.isPrimary && open(a)))
        throw err('CONFLICT', 'The person is already placed in this tree; use transfer', 409, { reason: 'ALREADY_PLACED' });
      assertNotOnNode(c, u.id, n.id, from);
      // Quotas are checked on today, on the start day and on every later start day already planned in the tree.
      const a: MAssign = { id: uuid(), treeKey: n.treeKey, nodeId: n.id, userId: u.id, roleId, isPrimary, effectiveFrom: from, effectiveTo: null, version: 1 };
      guarded(c.tenantId, c.t, n.treeKey, () => void c.t.assignments.push(a), [from]);
      commit(c, n.treeKey, { action: 'assignment.created', entityId: a.id, params: assignParams(c, a, n), summary: `${u.name} placed on ${n.code} from ${from}${isPrimary ? '' : ' (secondary)'}`, reason, structural: false, users: [u.id] });
      return assignmentDto(c.tenantId, c.t, a);
    })
    .on('POST', '/admin/hierarchy/assignments/:id/end', (req) => {
      const c = need(req, 'hierarchy.assignment.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const a = assignmentOr404(c, req.params.id);
      if (versionOf(b) !== a.version) throw conflict(a.version);
      if (a.effectiveTo !== null) throw err('INVALID_TRANSITION', 'The assignment is already closed (closed rows never change)', 409, { reason: 'ALREADY_CLOSED' });
      // effectiveTo = the last valid day (default yesterday); ending before today is back-dating.
      const to = str(b.effectiveTo) || addDays(today(), -1);
      if (!isIsoDate(to)) throw invalid('effectiveTo', 'Use YYYY-MM-DD');
      if (to < addDays(today(), -1) && !c.az.permissions.includes(BACKDATE_PERMISSION)) throw err('FORBIDDEN', 'Back-dating needs the back-date permission', 403, { permission: BACKDATE_PERMISSION, path: 'effectiveTo' });
      if (to < addDays(a.effectiveFrom, -1)) throw invalid('effectiveTo', `must be on or after ${addDays(a.effectiveFrom, -1)}`);
      a.effectiveTo = to;
      a.version++;
      const endNode = c.t.nodes.find((n) => n.id === a.nodeId);
      commit(c, a.treeKey, { action: 'assignment.ended', entityId: a.id, params: { assignmentId: a.id, userId: a.userId, userName: userName(c.tenantId, a.userId).name, nodeId: a.nodeId, nodeCode: endNode?.code ?? null, nodeName: endNode?.name ?? null, effectiveTo: to }, summary: `${userName(c.tenantId, a.userId).name} leaves ${c.t.nodes.find((n) => n.id === a.nodeId)?.name ?? '—'} after ${to}`, reason, structural: false, users: [a.userId] });
      return assignmentDto(c.tenantId, c.t, a);
    })
    .on('POST', '/admin/hierarchy/users/:id/transfer', (req) => {
      const c = need(req, 'hierarchy.assignment.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const u = userIn(c, req.params.id);
      const treeKey = str(b.treeKey);
      tree(c, treeKey);
      const to = nodeOr404(c, str(b.toNodeId), { live: true, path: 'toNodeId' });
      if (to.treeKey !== treeKey) throw invalid('toNodeId', 'other tree');
      const from = str(b.effectiveFrom) || today();
      checkDate(c, from, 'effectiveFrom', u.id, treeKey);
      checkNodeExisted(to, from);
      assertNoEscalation(c, to, u.id);
      const roleIdIn = b.roleId === undefined ? undefined : roleIn(c, b.roleId, u.id);
      // A dated change already planned (a future primary row, or the open one ending later) → refused.
      const mine = c.t.assignments.filter((a) => a.userId === u.id && a.treeKey === treeKey && a.isPrimary && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom));
      if (mine.some((a) => a.effectiveFrom > today() || (a.effectiveTo !== null && a.effectiveTo >= today())))
        throw err('CONFLICT', 'A dated change for this person is already planned', 409, { reason: 'PENDING_DATED_CHANGE' });
      const current = mine.find((a) => a.effectiveTo === null);
      assertNotOnNode(c, u.id, to.id, from);
      if (current && from < current.effectiveFrom) throw invalid('effectiveFrom', `must be on or after ${current.effectiveFrom}`);
      const opened: MAssign = { id: uuid(), treeKey, nodeId: to.id, userId: u.id, roleId: roleIdIn === undefined ? (current?.roleId ?? null) : roleIdIn, isPrimary: true, effectiveFrom: from, effectiveTo: null, version: 1 };
      let closedId: string | null = null;
      guarded(
        c.tenantId,
        c.t,
        treeKey,
        () => {
          if (current) {
            current.effectiveTo = addDays(from, -1);
            current.version++;
            closedId = current.id;
          }
          c.t.assignments.push(opened);
        },
        [from],
      );
      const fromNode = current ? c.t.nodes.find((n) => n.id === current.nodeId) : undefined;
      commit(c, treeKey, {
        action: 'assignment.transferred',
        entityId: opened.id,
        params: {
          assignmentId: opened.id,
          closedAssignmentId: current?.id ?? null,
          userId: u.id,
          userName: u.name,
          fromNodeId: current?.nodeId ?? null,
          fromNodeCode: fromNode?.code ?? null,
          toNodeId: to.id,
          toNodeCode: to.code,
          toNodeName: to.name,
          effectiveFrom: from,
        },
        summary: `${u.name} moves${current ? ` from ${c.t.nodes.find((n) => n.id === current.nodeId)?.name ?? '—'}` : ''} to ${to.name} from ${from}`,
        reason,
        structural: false,
        users: [u.id],
      });
      const closed = closedId ? c.t.assignments.find((a) => a.id === closedId)! : null;
      return { closed: closed ? assignmentDto(c.tenantId, c.t, closed) : null, opened: assignmentDto(c.tenantId, c.t, c.t.assignments.find((a) => a.id === opened.id)!) };
    })
    .on('GET', '/admin/hierarchy/users/:id/assignments', (req) => {
      const c = needTreeAny(req, 'view');
      if (!mockTenantUsers(c.tenantId).some((u) => u.id === req.params.id)) throw err('NOT_FOUND', 'User not found', 404);
      const treeKey = req.query.get('treeKey');
      return c.t.assignments
        .filter((a) => a.userId === req.params.id && (!treeKey || a.treeKey === treeKey) && heldTreeKeys(c, a.treeKey, 'view').length > 0)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || Number(a.effectiveTo !== null) - Number(b.effectiveTo !== null))
        .map((a) => assignmentDto(c.tenantId, c.t, a));
    })
    .on('GET', '/admin/hierarchy/unplaced', (req) => {
      const c = need(req, 'hierarchy.node.view');
      const { page, pageSize } = pageOf(req);
      const q = (req.query.get('search') ?? '').trim().toLowerCase();
      const d = today();
      const rows = mockTenantUsers(c.tenantId)
        .filter((u) => u.status !== 'EXITED' && !primaryOf(c.t, u.id, 'ORG_REPORTING', d))
        .filter((u) => !q || u.name.toLowerCase().includes(q) || u.employeeCode.toLowerCase().includes(q))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((u) => ({ userId: u.id, name: u.name, employeeCode: u.employeeCode, status: u.status, roleNames: mockRolesOf(c.tenantId, u.id).map((r) => r.name) }));
      return mockPage(rows, page, pageSize);
    })

    /* ---------- quotas ---------- */
    .on('GET', '/admin/hierarchy/quotas/usage', (req) => {
      const c = needTreeAny(req, 'view');
      const d = today();
      return {
        trees: [...c.t.trees]
          .filter((tr) => heldTreeKeys(c, tr.key, 'view').length > 0)
          .sort((a, b) => a.sort - b.sort)
          .map((tr) => {
            const levels = activeLevels(c.t.levels, tr.key);
            const all = liveNodes(c.t, tr.key).filter((n) => n.status === 'ACTIVE');
            const kids = childIndex(all);
            // Counts are scoped (busiest / widest included): only what the caller may see.
            const vis = visibleNodes(c, tr.key);
            const nodes = all.filter((n) => vis === 'ALL' || vis.has(n.id));
            return {
              treeKey: tr.key,
              maxLevels: mockMaxHierarchyLevels(c.tenantId),
              levelsUsed: levels.length,
              levels: levels.map((l, i) => {
                const q = quotaOf(c.tenantId, tr.key, i + 1);
                const at = nodes.filter((n) => n.levelId === l.id);
                const per = at.map((n) => ({ n, users: usersOnNode(c.t, n.id, d).size, children: kids.get(n.id)?.length ?? 0 }));
                const busiest = [...per].sort((a, b) => b.users - a.users)[0];
                const widest = [...per].sort((a, b) => b.children - a.children)[0];
                // directReportLimit is measured on the people directly below a node (on its child nodes).
                const direct = at.map((n) => ({ n, count: new Set((kids.get(n.id) ?? []).flatMap((k) => [...usersOnNode(c.t, k.id, d)])).size }));
                const most = [...direct].sort((a, b) => b.count - a.count || a.n.id.localeCompare(b.n.id))[0];
                return {
                  levelId: l.id,
                  levelKey: l.key,
                  labels: l.labels,
                  position: i + 1,
                  nodes: at.length,
                  users: new Set(at.flatMap((n) => [...usersOnNode(c.t, n.id, d)])).size,
                  maxUsersInLevel: q?.maxUsersInLevel ?? null,
                  maxUsersPerNode: q?.maxUsersPerNode ?? null,
                  maxChildNodes: q?.maxChildNodes ?? null,
                  directReportLimit: l.settings.directReportLimit ?? null,
                  busiestNode: busiest ? { id: busiest.n.id, name: busiest.n.name, users: busiest.users } : null,
                  widestNode: widest ? { id: widest.n.id, name: widest.n.name, children: widest.children } : null,
                  mostDirectReports: most ? { id: most.n.id, name: most.n.name, count: most.count } : null,
                };
              }),
            };
          }),
      };
    })

    /* ---------- restructure ---------- */
    .on('POST', '/admin/hierarchy/trees/:tree/restructure/preview', (req) => {
      const c = need(req, 'hierarchy.restructure.execute');
      const tr = tree(c, req.params.tree);
      const b = body(req);
      reasonOf(b);
      orgScope(c, 'hierarchy.restructure.execute');
      const rb = restructureBody(c, tr.key, b, false);
      const { before, after, r, impact } = simulate(c, tr.key, rb);
      const token = uuid();
      previews.set(token, { tenantId: c.tenantId, actorUserId: c.userId, treeKey: tr.key, treeVersion: tr.version, body: canonical(b), expiresAt: Date.now() + PREVIEW_TTL_MS });
      return {
        previewToken: token,
        expiresAt: new Date(Date.now() + PREVIEW_TTL_MS).toISOString(),
        treeVersion: tr.version,
        impact,
        diff: { levelsBefore: activeLevels(before.levels, tr.key).map(levelRef), levelsAfter: activeLevels(after.levels, tr.key).map(levelRef), changes: r.changes.slice(0, DIFF_MAX), truncated: r.changes.length > DIFF_MAX },
      };
    })
    .on('POST', '/admin/hierarchy/trees/:tree/restructure/apply', (req) => {
      const c = need(req, 'hierarchy.restructure.execute');
      const tr = tree(c, req.params.tree);
      const b = body(req);
      const reason = reasonOf(b);
      orgScope(c, 'hierarchy.restructure.execute');
      const token = str(b.previewToken);
      if (!token) throw err('VALIDATION_FAILED', 'Preview first: apply needs the preview token', 400, [{ path: 'previewToken', message: 'required', reason: 'PREVIEW_REQUIRED' }]);
      const p = previews.get(token);
      if (!p || p.tenantId !== c.tenantId || p.actorUserId !== c.userId || p.treeKey !== tr.key || p.expiresAt < Date.now() || p.treeVersion !== tr.version || p.body !== canonical(b))
        throw err('CONFLICT', 'The tree changed or the preview expired; preview again', 409, { reason: 'STALE_PREVIEW', treeVersion: tr.version });
      const rb = restructureBody(c, tr.key, b, true);
      const { impact } = simulate(c, tr.key, rb);
      if (impact.quotaViolations.length) throw quotaError(impact.quotaViolations[0], impact.quotaViolations);
      const started = Date.now();
      const r = runOperation(c.tenantId, c.t, tr.key, rb);
      if (r.territoryMove) territoryWorkHook(c.tenantId, r.territoryMove, true, reason);
      previews.delete(token);
      // Quota rows follow their level (insert / remove), so Super Admin positions change.
      if (r.shift) mockShiftLevelQuotas(c.tenantId, tr.key, r.shift.position, r.shift.op);
      const op: MOperation = {
        id: uuid(),
        treeKey: tr.key,
        operation: rb.operation,
        status: 'APPLIED',
        reason,
        impact,
        actorUserId: c.userId,
        actorName: c.actor.name,
        treeVersion: tr.version + 1,
        durationMs: Date.now() - started,
        createdAt: nowIso(),
        params: Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'previewToken' && k !== 'reason')),
      };
      c.t.operations.unshift(op);
      const users = [...new Set([...r.closed, ...r.opened].map((a) => a.userId))];
      commit(c, tr.key, {
        action: 'restructured',
        entityId: op.id,
        params: { ...restructureParams(rb), operation: rb.operation, restructureOperationId: op.id },
        summary: `Restructure: ${rb.operation.replace(/_/g, ' ').toLowerCase()}`,
        reason,
        structural: true,
        opId: op.id,
        users,
      });
      return { ...op, durationMs: op.durationMs ?? null };
    })
    .on('GET', '/admin/hierarchy/restructure-operations/:id', (req) => {
      const c = need(req, 'hierarchy.node.view');
      // Organization-wide viewers only: anyone else gets 404, as for any record outside their scope.
      if (visibleNodes(c, 'ORG_REPORTING') !== 'ALL') throw err('NOT_FOUND', 'Restructure operation not found', 404);
      const op = c.t.operations.find((o) => o.id === req.params.id);
      if (!op) throw err('NOT_FOUND', 'Operation not found', 404);
      return { ...op, params: op.params ?? {}, durationMs: op.durationMs ?? null };
    })
    .on('GET', '/admin/hierarchy/trees/:tree/history', (req) => {
      const c = needTreeAny(req, 'view');
      treeAccess(c, req.params.tree);
      tree(c, req.params.tree);
      const { page, pageSize } = pageOf(req);
      // Callers without ORG scope see only rows about nodes / assignments in their scope (tree-wide actions: ORG only).
      const vis = visibleNodes(c, req.params.tree);
      const inScope = (h: MHistory) => {
        if (vis === 'ALL') return true;
        if (h.action.startsWith('node.')) return Boolean(h.entityId && vis.has(h.entityId));
        if (h.action.startsWith('assignment.')) {
          const a = c.t.assignments.find((x) => x.id === h.entityId);
          return Boolean(a && vis.has(a.nodeId));
        }
        return false;
      };
      return mockPage(
        c.t.history.filter((h) => h.treeKey === req.params.tree && inScope(h)).map((h) => ({ ...h, params: h.params ?? {}, actorUserId: h.actorUserId ?? null })),
        page,
        pageSize,
      );
    })
    .on('POST', '/admin/hierarchy/trees/:tree/integrity-check', (req) => {
      const c = need(req, 'hierarchy.restructure.execute');
      tree(c, req.params.tree);
      orgScope(c, 'hierarchy.restructure.execute');
      const ib = body(req);
      if (ib.repair === true) reasonOf(ib);
      const nodes = liveNodes(c.t, req.params.tree);
      const ids = new Set(nodes.map((n) => n.id));
      const rows = c.t.closure.filter((r) => ids.has(r.descendantId));
      const rep = checkClosure(rows, nodes);
      const repaired = ib.repair === true && !rep.ok;
      if (repaired) {
        // As the server: the tree's closure is rebuilt from the parent links (nodes and people unchanged).
        c.t.closure = [...c.t.closure.filter((r) => !ids.has(r.descendantId)), ...buildClosure(nodes)];
        commit(c, req.params.tree, { action: 'closure.rebuilt', entityId: req.params.tree, params: {}, summary: 'Closure rebuilt', reason: str(ib.reason), structural: false });
      }
      return { treeKey: req.params.tree, ok: rep.ok, nodes: nodes.length, closureRows: rows.length, missingRows: rep.missingRows, extraRows: rep.extraRows, wrongDepth: rep.wrongDepth, orphans: rep.orphans, repaired };
    });
}
