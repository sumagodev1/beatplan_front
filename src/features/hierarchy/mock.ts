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
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace, mutateWs } from '@/store/workspaces';
import { uuid } from '@/lib/utils';
import type { Workspace } from '@/types';
import { setMockPlacementHook, mockLevelQuotas, mockMaxHierarchyLevels, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockBumpAuthz, mockLiveRoles, mockRolesOf, mockSyncReportsTo, setMockHierarchyHooks } from '@/features/rbac/mock';
import { SEED_PERMISSIONS } from '@/features/rbac/seed';
import {
  addDays,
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
export const BACKDATE_PERMISSION = 'org.hierarchy.backdate';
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
      t.levels.push({ id: l.id, treeKey: l.treeKey, key, levelOrder: l.levelOrder, labels: { en: l.levelName }, active: l.isActive, settings: {}, version: 1 });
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

/** Every quota the tree breaks today (used before / after a write: only new or worse ones block it). */
function violations(tenantId: string, t: TState, treeKey: string): QuotaViolation[] {
  const d = today();
  const levels = activeLevels(t.levels, treeKey);
  const nodes = liveNodes(t, treeKey).filter((n) => n.status === 'ACTIVE');
  const kids = childIndex(nodes);
  const valid = t.assignments.filter((a) => a.treeKey === treeKey && validOn(a, d));
  const usersAt = new Map<string, Set<string>>();
  for (const a of valid) usersAt.set(a.nodeId, (usersAt.get(a.nodeId) ?? new Set()).add(a.userId));
  const out: QuotaViolation[] = [];
  levels.forEach((l, i) => {
    const q = quotaOf(tenantId, treeKey, i + 1);
    const atLevel = nodes.filter((n) => n.levelId === l.id);
    const inLevel = new Set(atLevel.flatMap((n) => [...(usersAt.get(n.id) ?? [])]));
    if (q?.maxUsersInLevel != null && inLevel.size > q.maxUsersInLevel) out.push({ quota: 'maxUsersInLevel', limit: q.maxUsersInLevel, current: inLevel.size, treeKey, levelKey: l.key, nodeId: null });
    const drl = l.settings.directReportLimit ?? null;
    for (const n of atLevel) {
      const users = usersAt.get(n.id)?.size ?? 0;
      if (q?.maxUsersPerNode != null && users > q.maxUsersPerNode) out.push({ quota: 'maxUsersPerNode', limit: q.maxUsersPerNode, current: users, treeKey, levelKey: l.key, nodeId: n.id });
      const children = kids.get(n.id) ?? [];
      if (q?.maxChildNodes != null && children.length > q.maxChildNodes) out.push({ quota: 'maxChildNodes', limit: q.maxChildNodes, current: children.length, treeKey, levelKey: l.key, nodeId: n.id });
      if (drl !== null) {
        const direct = new Set(children.flatMap((c) => [...(usersAt.get(c.id) ?? [])]));
        if (direct.size > drl) out.push({ quota: 'directReportLimit', limit: drl, current: direct.size, treeKey, levelKey: l.key, nodeId: n.id });
      }
    }
  });
  return out;
}
/** Violations in `after` that are new or worse than in `before`. */
function newViolations(before: QuotaViolation[], after: QuotaViolation[]): QuotaViolation[] {
  const was = new Map(before.map((v) => [violationKey(v), v.current]));
  return after.filter((v) => !was.has(violationKey(v)) || v.current > was.get(violationKey(v))!);
}
const quotaError = (v: QuotaViolation, all: QuotaViolation[] = [v]) =>
  err('QUOTA_EXCEEDED', 'This change would exceed a hierarchy quota', 409, { ...v, upgradeHint: true, violations: all });

function assertMaxLevels(tenantId: string, levelCount: number, treeKey: string) {
  const limit = mockMaxHierarchyLevels(tenantId);
  if (limit !== null && levelCount > limit) throw err('HIERARCHY_LIMIT_EXCEEDED', 'The plan allows fewer hierarchy levels', 409, { limit, current: levelCount, treeKey, upgradeHint: true });
}

type Cloned = Pick<TState, 'levels' | 'nodes' | 'assignments' | 'closure'>;
const cloneOf = (t: TState): Cloned => structuredClone({ levels: t.levels, nodes: t.nodes, assignments: t.assignments, closure: t.closure });
/** Runs `change` and undoes it when it breaks a quota that was not broken (or less broken) before. */
function guarded<T>(tenantId: string, t: TState, treeKey: string, change: () => T): T {
  const before = violations(tenantId, t, treeKey);
  const backup = cloneOf(t);
  try {
    const out = change();
    const worse = newViolations(before, violations(tenantId, t, treeKey));
    if (worse.length) throw quotaError(worse[0], worse);
    return out;
  } catch (e) {
    Object.assign(t, backup);
    throw e;
  }
}

/* ---------------- restructure (§6) ---------------- */
interface OpResult {
  created: string[];
  removed: string[];
  moved: string[];
  closed: MAssign[];
  opened: MAssign[];
  changes: DiffChange[];
  warnings: { code: string; message: string; params?: Record<string, unknown> }[];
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
  /** People on removed nodes: an explicit target, else the parent node (refused when explicit targets are required). */
  const requireTargets = (ids: string[], users: Map<string, string>, all: boolean) => {
    const removed = new Set(ids);
    for (const to of users.values()) {
      const n = t.nodes.find((x) => x.id === to && !x.deleted);
      if (!n || n.treeKey !== treeKey || n.status !== 'ACTIVE' || removed.has(to)) throw err('VALIDATION_FAILED', 'Reassignment target must be an active node that stays', 400, [{ path: 'reassign', message: 'invalid target' }]);
    }
    const missing = t.assignments.filter(
      (a) => removed.has(a.nodeId) && (a.effectiveTo === null || a.effectiveTo >= d) && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom) && !users.has(a.userId) && (all || !t.nodes.find((n) => n.id === a.nodeId)?.parentId),
    );
    if (missing.length) {
      const userIds = [...new Set(missing.map((m) => m.userId))];
      throw err('VALIDATION_FAILED', 'Choose a new node for every person on the removed level', 400, [{ path: 'reassign.users', reason: 'REASSIGNMENT_REQUIRED', message: `REASSIGNMENT_REQUIRED: ${userIds.length} people`, userIds: userIds.slice(0, 100) }]);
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
      t.levels.push(l);
      r.changes.push({ type: 'LEVEL_ADDED', id: l.id, name: l.labels.en, from: above.labels.en, to: below.labels.en });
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
      requireTargets(
        at.map((n) => n.id),
        reassignTo(b.reassign),
        false,
      );
      reparentChildren(at);
      removeNodes(
        at.map((n) => n.id),
        (n) => n.parentId,
        reassignTo(b.reassign),
      );
      l.active = false;
      l.version++;
      r.changes.push({ type: 'LEVEL_REMOVED', id: l.id, name: l.labels.en, from: null, to: null });
      break;
    }
    case 'REMOVE_LEVEL': {
      const l = levels.find((x) => x.id === b.levelId)!;
      const at = liveNodes(t, treeKey).filter((n) => n.levelId === l.id);
      const isBottom = levels[levels.length - 1].id === l.id;
      const users = reassignTo(b.reassign.users);
      // §11: a non-bottom level with people needs an explicit target per person; children move up (top → roots).
      requireTargets(
        at.map((n) => n.id),
        users,
        !isBottom,
      );
      r.warnings.push({ code: 'CUSTOMERS_BY_NODE_PHASE7', message: 'Customers are linked to territory nodes from Phase 7; the rule is recorded for them', params: { customers: b.reassign.customers } });
      reparentChildren(at);
      removeNodes(
        at.map((n) => n.id),
        (n) => n.parentId,
        users,
      );
      l.active = false;
      l.version++;
      r.changes.push({ type: 'LEVEL_REMOVED', id: l.id, name: l.labels.en, from: null, to: null });
      break;
    }
  }
  for (const a of r.closed) r.changes.push({ type: 'ASSIGNMENT_CLOSED', id: a.id, name: userName(tenantId, a.userId).name, from: t.nodes.find((n) => n.id === a.nodeId)?.name ?? null, to: null });
  for (const a of r.opened) r.changes.push({ type: 'ASSIGNMENT_OPENED', id: a.id, name: userName(tenantId, a.userId).name, from: null, to: t.nodes.find((n) => n.id === a.nodeId)?.name ?? null });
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
    quotaViolations: newViolations(violations(tenantId, before, treeKey), violations(tenantId, after, treeKey)),
    warnings: r.warnings,
  };
}

const levelRef = (l: MLevel) => ({ id: l.id, key: l.key, labels: l.labels });

/** The canonical body of a restructure (token binding: apply must send what was previewed). */
function canonical(b: Record<string, unknown>): string {
  const { previewToken: _t, ...rest } = b;
  void _t;
  const sorted = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v;
  return JSON.stringify(sorted(rest));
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
      dws.nodes = t.nodes.map((n) => {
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
export function installHierarchyMock(server: MockServer, auth: HierarchyMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };
  previews.clear();
  setMockHierarchyHooks({ subtree: subtreeUsers });
  // §11: POST /admin/users { placement } places the new person in the same "transaction" (rolled back on refusal).
  setMockPlacementHook((req, _tenantId, userId, placement) => {
    const c = need(req, 'hierarchy.assignment.manage');
    const n = nodeOr404(c, str(placement.nodeId), { live: true, path: 'placement.nodeId' });
    if (n.treeKey !== 'ORG_REPORTING') throw invalid('placement.nodeId', 'other tree');
    const from = str(placement.effectiveFrom) || today();
    checkDate(c, from, 'placement.effectiveFrom');
    const roleId = roleIn(c, placement.roleId);
    const a: MAssign = { id: uuid(), treeKey: n.treeKey, nodeId: n.id, userId, roleId, isPrimary: true, effectiveFrom: from > today() ? today() : from, effectiveTo: null, version: 1 };
    guarded(c.tenantId, c.t, n.treeKey, () => void c.t.assignments.push(a));
    a.effectiveFrom = from;
    commit(c, n.treeKey, { action: 'assignment.created', entityId: a.id, summary: `${userName(c.tenantId, userId).name} placed on ${n.name} from ${from}`, reason: null, structural: false, users: [userId] });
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
  const visibleNodes = (c: Caller, treeKey: string): Set<string> | 'ALL' => {
    const g = c.az.scopesByPermission['hierarchy.node.view'];
    if (!g || g.dataScope === 'ORG') return 'ALL';
    return subtreeNodes(c.t, c.userId, treeKey, g.dataScope === 'OWN' ? 0 : g.maxDepth);
  };
  const nodeOr404 = (c: Caller, id: string, opts: { live?: boolean; path?: string } = {}) => {
    const n = c.t.nodes.find((x) => x.id === id && !x.deleted);
    if (!n) throw err('NOT_FOUND', 'Node not found', 404);
    const vis = visibleNodes(c, n.treeKey);
    if (vis !== 'ALL' && !vis.has(n.id)) throw err('NOT_FOUND', 'Node not found', 404);
    if (opts.live && n.status !== 'ACTIVE') throw err('VALIDATION_FAILED', 'The node is inactive', 400, [{ path: opts.path ?? 'nodeId', message: 'inactive node' }]);
    return n;
  };
  const detail = (c: Caller, n: MNode) => {
    const v = viewOf(c.t, n.treeKey, null);
    return { ...nodeDto(c.t, n, v, childIndex(v.nodes)), breadcrumb: breadcrumb(v, n.id), levelLabels: levelLabelsOf(v, n.levelId) };
  };
  const tree = (c: Caller, key: string) => treeOr404(c.t, key);
  /** Bookkeeping of every write: tree version, snapshot (structure), history, authz/scope versions, derived lines, mirror. */
  const commit = (c: Caller, treeKey: string, h: { action: string; entityId: string | null; summary: string; reason: string | null; structural: boolean; opId?: string; users?: string[] }) => {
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
      params: {},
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
  const nameIn = (v: unknown, path: string, max = 120) => {
    const s = str(v);
    if (!s || s.length > max) throw invalid(path, `Required (1–${max} characters)`);
    return s;
  };
  const codeIn = (c: Caller, treeKey: string, v: unknown, exceptId?: string) => {
    const code = str(v).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) throw invalid('code', 'Use 1–40 letters, digits, - or _');
    if (liveNodes(c.t, treeKey).some((n) => n.code.toUpperCase() === code && n.id !== exceptId)) throw err('DUPLICATE', 'A node with this code already exists in this tree', 409, { field: 'code' });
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
  const roleIn = (c: Caller, v: unknown): string | null => {
    if (v === undefined || v === null || v === '') return null;
    const id = str(v);
    if (!mockLiveRoles(c.tenantId).some((r) => r.id === id)) throw invalid('roleId', 'Unknown role');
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
      const c = need(req, 'hierarchy.node.view');
      return [...c.t.trees]
        .sort((a, b) => a.sort - b.sort)
        .map((tr) => ({ ...tr, maxLevels: mockMaxHierarchyLevels(c.tenantId), levelCount: activeLevels(c.t.levels, tr.key).length, nodeCount: liveNodes(c.t, tr.key).length }));
    })
    .on('GET', '/admin/hierarchy/trees/:tree/levels', (req) => {
      const c = need(req, 'hierarchy.node.view');
      tree(c, req.params.tree);
      return c.t.levels
        .filter((l) => l.treeKey === req.params.tree)
        .sort((a, b) => Number(b.active) - Number(a.active) || a.levelOrder - b.levelOrder)
        .map((l) => levelDto(c.t, l));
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
      commit(c, l.treeKey, { action: 'level.created', entityId: l.id, summary: `Level ${labels.en} created`, reason, structural: true });
      return levelDto(c.t, l);
    })
    .on('PATCH', '/admin/hierarchy/trees/:tree/levels/:id', (req) => {
      const c = need(req, 'hierarchy.level.manage');
      tree(c, req.params.tree);
      orgScope(c, 'hierarchy.level.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const l = c.t.levels.find((x) => x.id === req.params.id && x.treeKey === req.params.tree);
      if (!l) throw err('NOT_FOUND', 'Level not found', 404);
      if (versionOf(b) !== l.version) throw conflict(l.version);
      if (b.labels !== undefined) {
        const lb = b.labels as Labels;
        nameIn(lb?.en, 'labels.en', 80);
      }
      if (b.settings !== undefined) {
        const s = b.settings as LevelSettings;
        if (!s || typeof s !== 'object') throw invalid('settings', 'Must be an object');
        const drl = s.directReportLimit;
        if (drl !== undefined && drl !== null && (!Number.isInteger(drl) || drl < 1 || drl > 100000)) throw invalid('settings.directReportLimit', 'Must be a whole number from 1 to 100000');
        // directReportLimit ≤ the next level's maxUsersInLevel quota (when set, §11).
        const pos = positionOf(c.t.levels, l);
        const below = quotaOf(c.tenantId, l.treeKey, pos + 1);
        if (drl != null && below?.maxUsersInLevel != null && drl > below.maxUsersInLevel)
          throw err('QUOTA_EXCEEDED', 'The direct report limit is above the quota of the level below', 409, { quota: 'directReportLimit', limit: below.maxUsersInLevel, current: drl, treeKey: l.treeKey, levelKey: null, nodeId: null, upgradeHint: true });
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
      guarded(c.tenantId, c.t, l.treeKey, () => {
        if (b.labels !== undefined) l.labels = b.labels as Labels;
        if (b.discardDraft === true) l.draftSettings = null;
        if (published) {
          l.settings = draft!;
          l.draftSettings = null;
        } else if (draft) l.draftSettings = draft;
        l.version++;
      });
      const action = published ? 'level.settings_published' : draft ? 'level.settings_drafted' : 'level.updated';
      commit(c, l.treeKey, { action, entityId: l.id, summary: `Level ${l.labels.en} ${published ? 'settings published' : draft ? 'settings drafted' : 'updated'}`, reason, structural: published || b.labels !== undefined });
      return { ...levelDto(c.t, l), preview };
    })

    /* ---------- nodes ---------- */
    .on('GET', '/admin/hierarchy/trees/:tree/nodes', (req) => {
      const c = need(req, 'hierarchy.node.view');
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
      const c = need(req, 'hierarchy.node.view');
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
      const c = need(req, 'hierarchy.node.view');
      const asOf = asOfOf(req);
      const live = c.t.nodes.find((x) => x.id === req.params.id);
      const treeKey = live?.treeKey ?? c.t.snapshots.find((s) => s.nodes.some((n) => n.id === req.params.id))?.treeKey;
      if (!treeKey) throw err('NOT_FOUND', 'Node not found', 404);
      if (!asOf) nodeOr404(c, req.params.id);
      const v = viewOf(c.t, treeKey, asOf);
      if (!v.nodes.some((n) => n.id === req.params.id)) throw err('NOT_FOUND', 'Node not found', 404);
      const depthQ = req.query.get('depth');
      const maxDepth = depthQ ? Number(depthQ) : null;
      if (maxDepth !== null && (!Number.isInteger(maxDepth) || maxDepth < 1)) throw invalid('depth', 'Must be a whole number from 1');
      const kids = childIndex(v.nodes);
      const byId = new Map(v.nodes.map((n) => [n.id, n]));
      return v.closure
        .filter((r) => r.ancestorId === req.params.id && r.depth > 0 && (maxDepth === null || r.depth <= maxDepth))
        .map((r) => ({ n: byId.get(r.descendantId)!, depth: r.depth }))
        .filter((x) => x.n)
        .sort((a, b) => a.depth - b.depth || Number(b.n.status === 'ACTIVE') - Number(a.n.status === 'ACTIVE') || a.n.name.localeCompare(b.n.name))
        .map((x) => nodeDto(c.t, x.n, v, kids, x.depth));
    })
    .on('GET', '/admin/hierarchy/nodes/:id/ancestors', (req) => {
      const c = need(req, 'hierarchy.node.view');
      const asOf = asOfOf(req);
      const live = c.t.nodes.find((x) => x.id === req.params.id);
      if (!live) throw err('NOT_FOUND', 'Node not found', 404);
      const v = viewOf(c.t, live.treeKey, asOf);
      const kids = childIndex(v.nodes);
      const byId = new Map(v.nodes.map((n) => [n.id, n]));
      return v.closure
        .filter((r) => r.descendantId === req.params.id && r.depth > 0)
        .sort((a, b) => b.depth - a.depth)
        .map((r) => (byId.get(r.ancestorId) ? nodeDto(c.t, byId.get(r.ancestorId)!, v, kids, r.depth) : null))
        .filter(Boolean);
    })
    .on('GET', '/admin/hierarchy/nodes/:id/assignments', (req) => {
      const c = need(req, 'hierarchy.node.view');
      const asOf = asOfOf(req);
      if (!asOf) nodeOr404(c, req.params.id);
      const d = asOf ?? today();
      return c.t.assignments
        .filter((a) => a.nodeId === req.params.id && (asOf ? validOn(a, d) : (a.effectiveTo === null || a.effectiveTo >= d) && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom)))
        .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || a.effectiveFrom.localeCompare(b.effectiveFrom))
        .map((a) => assignmentDto(c.tenantId, c.t, a));
    })
    .on('GET', '/admin/hierarchy/nodes/:id', (req) => {
      const c = need(req, 'hierarchy.node.view');
      return detail(c, nodeOr404(c, req.params.id));
    })
    .on('POST', '/admin/hierarchy/nodes', (req) => {
      const c = need(req, 'hierarchy.node.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const treeKey = str(b.treeKey);
      tree(c, treeKey);
      const levels = activeLevels(c.t.levels, treeKey);
      const parentId = b.parentId === null || b.parentId === undefined || b.parentId === '' ? null : str(b.parentId);
      let level = levels[0];
      if (parentId) {
        const parent = nodeOr404(c, parentId, { live: true, path: 'parentId' });
        if (parent.treeKey !== treeKey) throw invalid('parentId', 'The parent is in another tree');
        const i = levels.findIndex((l) => l.id === parent.levelId);
        level = levels[i + 1];
        if (!level) throw err('CONFLICT', 'There is no level below the parent; add a level first', 409, { reason: 'NO_LEVEL_BELOW' });
      } else {
        if (!level) throw err('CONFLICT', 'There is no level below the parent; add a level first', 409, { reason: 'NO_LEVEL_BELOW' });
        // Without a parent only a top-level node (and only with an ORG node.manage scope).
        if (visibleNodes(c, treeKey) !== 'ALL') throw err('FORBIDDEN', 'Creating a top-level node needs organization-wide scope', 403, { reason: 'SCOPE_TOO_NARROW', permission: 'hierarchy.node.manage' });
      }
      if (b.levelId !== undefined && b.levelId !== null && b.levelId !== level.id) {
        const want = levels.find((l) => l.id === b.levelId);
        if (!want) throw err('VALIDATION_FAILED', 'Unknown level', 400, [{ path: 'levelId', message: 'unknown' }]);
        // Another level only when that level allows skipping (§11).
        if (!want.settings.allowSkipLevels || (parentId === null) !== (levels[0].id === want.id)) throw err('INVALID_TRANSITION', 'A node must sit on the level directly below its parent', 409, { reason: 'LEVEL_MISMATCH' });
        level = want;
      }
      const name = nameIn(b.name, 'name');
      const code = codeIn(c, treeKey, b.code);
      const n: MNode = { id: uuid(), treeKey, levelId: level.id, parentId, code, name, status: 'ACTIVE', metadata: {}, hasBoundary: false, version: 1, deleted: false };
      guarded(c.tenantId, c.t, treeKey, () => {
        c.t.nodes.push(n);
        c.t.closure = [...c.t.closure, ...closureForNewNode(c.t.closure, n.id, parentId)];
      });
      commit(c, treeKey, { action: 'node.created', entityId: n.id, summary: `${name} (${code}) added`, reason, structural: true });
      return detail(c, n);
    })
    .on('PATCH', '/admin/hierarchy/nodes/:id', (req) => {
      const c = need(req, 'hierarchy.node.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, req.params.id);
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
      commit(c, n.treeKey, { action: what, entityId: n.id, summary: `${n.name} ${what === 'node.updated' ? 'updated' : what === 'node.deactivated' ? 'deactivated' : 'reactivated'}`, reason, structural: true });
      return detail(c, n);
    })
    .on('POST', '/admin/hierarchy/nodes/:id/move', (req) => {
      const c = need(req, 'hierarchy.node.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, req.params.id);
      if (versionOf(b) !== n.version) throw conflict(n.version);
      const to = nodeOr404(c, str(b.newParentId), { live: true, path: 'newParentId' });
      if (to.treeKey !== n.treeKey) throw invalid('newParentId', 'unknown node');
      if (to.id === n.parentId) throw invalid('newParentId', 'same parent');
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
      commit(c, n.treeKey, { action: 'node.moved', entityId: n.id, summary: `${n.name} moved from ${from?.name ?? '—'} to ${to.name}`, reason, structural: true, users });
      return detail(c, n);
    })
    .on('DELETE', '/admin/hierarchy/nodes/:id', (req) => {
      const c = need(req, 'hierarchy.node.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, req.params.id);
      if (versionOf(b) !== n.version) throw conflict(n.version);
      const kids = liveNodes(c.t, n.treeKey).some((x) => x.parentId === n.id);
      const ever = c.t.assignments.some((a) => a.nodeId === n.id);
      if (kids || ever) throw err('CONFLICT', 'Only an empty leaf node can be deleted; deactivate it instead', 409, { reason: 'NODE_NOT_EMPTY' });
      n.deleted = true;
      n.version++;
      c.t.closure = dropFromClosure(c.t.closure, new Set([n.id]));
      commit(c, n.treeKey, { action: 'node.deleted', entityId: n.id, summary: `${n.name} deleted`, reason, structural: true });
      return { id: n.id, deleted: true };
    })

    /* ---------- assignments ---------- */
    .on('POST', '/admin/hierarchy/assignments', (req) => {
      const c = need(req, 'hierarchy.assignment.manage');
      const b = body(req);
      const reason = reasonOf(b);
      const n = nodeOr404(c, str(b.nodeId), { live: true });
      const u = userIn(c, str(b.userId));
      // Placing yourself (or above your own reach) would widen your own scope: only organization-wide callers may.
      if (u.id === c.userId && orgScopeOf(c, 'hierarchy.assignment.manage') !== 'ORG')
        throw err('FORBIDDEN', 'You cannot place yourself', 403, { reason: 'SCOPE_ESCALATION', dataScope: orgScopeOf(c, 'hierarchy.assignment.manage') });
      const isPrimary = b.isPrimary !== false;
      const from = str(b.effectiveFrom) || today();
      checkDate(c, from, 'effectiveFrom', u.id, n.treeKey);
      const roleId = roleIn(c, b.roleId);
      const open = (a: MAssign) => a.effectiveTo === null || a.effectiveTo >= from;
      if (isPrimary && c.t.assignments.some((a) => a.userId === u.id && a.treeKey === n.treeKey && a.isPrimary && open(a)))
        throw err('CONFLICT', 'The person is already placed in this tree; use transfer', 409, { reason: 'ALREADY_PLACED' });
      if (c.t.assignments.some((a) => a.userId === u.id && a.nodeId === n.id && open(a))) throw err('CONFLICT', 'The person already sits on this node', 409, { reason: 'ALREADY_ON_NODE' });
      // Quotas are checked as if the row counted today (a future row is checked now, like the server's check on write).
      const a: MAssign = { id: uuid(), treeKey: n.treeKey, nodeId: n.id, userId: u.id, roleId, isPrimary, effectiveFrom: from > today() ? today() : from, effectiveTo: null, version: 1 };
      guarded(c.tenantId, c.t, n.treeKey, () => void c.t.assignments.push(a));
      a.effectiveFrom = from;
      commit(c, n.treeKey, { action: 'assignment.created', entityId: a.id, summary: `${u.name} placed on ${n.name} from ${from}`, reason, structural: false, users: [u.id] });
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
      commit(c, a.treeKey, { action: 'assignment.ended', entityId: a.id, summary: `${userName(c.tenantId, a.userId).name} leaves ${c.t.nodes.find((n) => n.id === a.nodeId)?.name ?? '—'} after ${to}`, reason, structural: false, users: [a.userId] });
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
      const roleIdIn = b.roleId === undefined ? undefined : roleIn(c, b.roleId);
      // A dated change already planned (a future primary row, or the open one ending later) → refused.
      const mine = c.t.assignments.filter((a) => a.userId === u.id && a.treeKey === treeKey && a.isPrimary && (a.effectiveTo === null || a.effectiveTo >= a.effectiveFrom));
      if (mine.some((a) => a.effectiveFrom > today() || (a.effectiveTo !== null && a.effectiveTo >= today())))
        throw err('CONFLICT', 'A dated change for this person is already planned', 409, { reason: 'PENDING_DATED_CHANGE' });
      const current = mine.find((a) => a.effectiveTo === null);
      if (current && current.nodeId === to.id) throw invalid('toNodeId', 'same node');
      if (current && from < current.effectiveFrom) throw invalid('effectiveFrom', `must be on or after ${current.effectiveFrom}`);
      const opened: MAssign = { id: uuid(), treeKey, nodeId: to.id, userId: u.id, roleId: roleIdIn === undefined ? (current?.roleId ?? null) : roleIdIn, isPrimary: true, effectiveFrom: from, effectiveTo: null, version: 1 };
      let closedId: string | null = null;
      guarded(c.tenantId, c.t, treeKey, () => {
        if (current) {
          current.effectiveTo = addDays(from, -1);
          current.version++;
          closedId = current.id;
        }
        // Quota check as of the switch: count the new row from today when it starts later.
        c.t.assignments.push({ ...opened, effectiveFrom: from > today() ? today() : from });
        if (current && from > today()) current.effectiveTo = addDays(today(), -1);
      });
      // Restore the real dates after the quota check.
      Object.assign(c.t.assignments.find((a) => a.id === opened.id)!, { effectiveFrom: from });
      if (current) current.effectiveTo = addDays(from, -1);
      commit(c, treeKey, {
        action: 'assignment.transferred',
        entityId: opened.id,
        summary: `${u.name} moves${current ? ` from ${c.t.nodes.find((n) => n.id === current.nodeId)?.name ?? '—'}` : ''} to ${to.name} from ${from}`,
        reason,
        structural: false,
        users: [u.id],
      });
      const closed = closedId ? c.t.assignments.find((a) => a.id === closedId)! : null;
      return { closed: closed ? assignmentDto(c.tenantId, c.t, closed) : null, opened: assignmentDto(c.tenantId, c.t, c.t.assignments.find((a) => a.id === opened.id)!) };
    })
    .on('GET', '/admin/hierarchy/users/:id/assignments', (req) => {
      const c = need(req, 'hierarchy.node.view');
      if (!mockTenantUsers(c.tenantId).some((u) => u.id === req.params.id)) throw err('NOT_FOUND', 'User not found', 404);
      const treeKey = req.query.get('treeKey');
      return c.t.assignments
        .filter((a) => a.userId === req.params.id && (!treeKey || a.treeKey === treeKey))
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
      const c = need(req, 'hierarchy.node.view');
      const d = today();
      return {
        trees: [...c.t.trees]
          .sort((a, b) => a.sort - b.sort)
          .map((tr) => {
            const levels = activeLevels(c.t.levels, tr.key);
            const nodes = liveNodes(c.t, tr.key).filter((n) => n.status === 'ACTIVE');
            const kids = childIndex(nodes);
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
      previews.set(token, { tenantId: c.tenantId, treeKey: tr.key, treeVersion: tr.version, body: canonical(b), expiresAt: Date.now() + PREVIEW_TTL_MS });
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
      if (!token) throw invalid('previewToken', 'required');
      const p = previews.get(token);
      if (!p || p.tenantId !== c.tenantId || p.treeKey !== tr.key || p.expiresAt < Date.now() || p.treeVersion !== tr.version || p.body !== canonical(b))
        throw err('CONFLICT', 'The tree changed or the preview expired; preview again', 409, { reason: 'STALE_PREVIEW', treeVersion: tr.version });
      const rb = restructureBody(c, tr.key, b, true);
      const { impact } = simulate(c, tr.key, rb);
      if (impact.quotaViolations.length) throw quotaError(impact.quotaViolations[0], impact.quotaViolations);
      const started = Date.now();
      const r = runOperation(c.tenantId, c.t, tr.key, rb);
      previews.delete(token);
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
      commit(c, tr.key, { action: `restructure.${rb.operation.toLowerCase()}`, entityId: op.id, summary: `Restructure: ${rb.operation.replace(/_/g, ' ').toLowerCase()}`, reason, structural: true, opId: op.id, users });
      return { ...op, durationMs: op.durationMs ?? null };
    })
    .on('GET', '/admin/hierarchy/restructure-operations/:id', (req) => {
      const c = need(req, 'hierarchy.node.view');
      const op = c.t.operations.find((o) => o.id === req.params.id);
      if (!op) throw err('NOT_FOUND', 'Operation not found', 404);
      return { ...op, params: op.params ?? {}, durationMs: op.durationMs ?? null };
    })
    .on('GET', '/admin/hierarchy/trees/:tree/history', (req) => {
      const c = need(req, 'hierarchy.node.view');
      tree(c, req.params.tree);
      const { page, pageSize } = pageOf(req);
      return mockPage(
        c.t.history.filter((h) => h.treeKey === req.params.tree).map((h) => ({ ...h, actorUserId: h.actorUserId ?? null })),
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
      return { treeKey: req.params.tree, ok: rep.ok, nodes: nodes.length, closureRows: rows.length, missingRows: rep.missingRows, extraRows: rep.extraRows, wrongDepth: rep.wrongDepth, orphans: rep.orphans, repaired: ib.repair === true && !rep.ok };
    });
}
