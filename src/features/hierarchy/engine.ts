/**
 * Pure helpers of the Phase 5 hierarchy (no I/O): the closure table (build / move a subtree / integrity check),
 * effective dates, restructure parameter validation (shared by the wizard and the in-browser mock, which answers 400
 * with the same paths) and quota display. Unit-tested in ./hierarchy.test.ts.
 */
import { orgDayOf } from '@/lib/time';
import type { InsertGrouping, Labels, LevelUsage, QuotaViolation, RestructureBody, RestructureOp } from './schemas';

/** Permission that allows effective dates before today (shared by the screens and the mock, review L7). */
export const BACKDATE_PERMISSION = 'org.hierarchy.backdate';

/* ---------------- dates (YYYY-MM-DD) ---------------- */
/** Today in the organization's time zone (review M3: the server's "today", not the browser's). */
export function todayIso(now = new Date()): string {
  return orgDayOf(now);
}
/** Calendar arithmetic on a YYYY-MM-DD day (time-zone free). */
export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + days));
  return x.toISOString().slice(0, 10);
}
/** A real calendar day `YYYY-MM-DD` (`2026-02-31` is refused, as the server does). */
export const isIsoDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

/** An effective-dated row is valid on `date` when from ≤ date ≤ to (to null = open). A row with to < from never applied. */
export function validOn(row: { effectiveFrom: string; effectiveTo: string | null }, date: string): boolean {
  return row.effectiveFrom <= date && (row.effectiveTo === null || date <= row.effectiveTo);
}
export type AssignmentState = 'CURRENT' | 'FUTURE' | 'ENDED' | 'VOID';
export function assignmentState(row: { effectiveFrom: string; effectiveTo: string | null }, today = todayIso()): AssignmentState {
  if (row.effectiveTo !== null && row.effectiveTo < row.effectiveFrom) return 'VOID';
  if (row.effectiveFrom > today) return 'FUTURE';
  if (row.effectiveTo !== null && row.effectiveTo < today) return 'ENDED';
  return 'CURRENT';
}

/* ---------------- closure table ---------------- */
export interface ParentLink {
  id: string;
  parentId: string | null;
}
export interface ClosureRow {
  ancestorId: string;
  descendantId: string;
  depth: number;
}
const ck = (a: string, d: string) => `${a}>${d}`;

/** Closure rows (incl. self rows at depth 0) from parent links. Throws on a cycle. */
export function buildClosure(nodes: readonly ParentLink[]): ClosureRow[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rows: ClosureRow[] = [];
  for (const n of nodes) {
    let cur: ParentLink | undefined = n;
    let depth = 0;
    const seen = new Set<string>();
    while (cur) {
      if (seen.has(cur.id)) throw new Error(`cycle at ${cur.id}`);
      seen.add(cur.id);
      rows.push({ ancestorId: cur.id, descendantId: n.id, depth });
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      depth++;
    }
  }
  return rows;
}

/** Closure rows of a new leaf under `parentId` (the server's INSERT … SELECT from the parent's ancestors). */
export function closureForNewNode(closure: readonly ClosureRow[], id: string, parentId: string | null): ClosureRow[] {
  const up = parentId ? closure.filter((r) => r.descendantId === parentId).map((r) => ({ ancestorId: r.ancestorId, descendantId: id, depth: r.depth + 1 })) : [];
  return [{ ancestorId: id, descendantId: id, depth: 0 }, ...up];
}

/**
 * Re-parents the subtree of `nodeId` under `newParentId` (the server's two statements: delete the links from the old
 * ancestors into the subtree, insert the cross product of the new ancestors and the subtree). Only rows touching the
 * subtree change. Throws when the new parent is inside the subtree (cycle).
 */
export function moveSubtree(closure: readonly ClosureRow[], nodeId: string, newParentId: string | null): ClosureRow[] {
  const subtree = closure.filter((r) => r.ancestorId === nodeId);
  const inSubtree = new Set(subtree.map((r) => r.descendantId));
  if (newParentId && inSubtree.has(newParentId)) throw new Error('CYCLE');
  const oldAncestors = new Set(closure.filter((r) => r.descendantId === nodeId && r.depth > 0).map((r) => r.ancestorId));
  const kept = closure.filter((r) => !(inSubtree.has(r.descendantId) && oldAncestors.has(r.ancestorId)));
  const newAncestors = newParentId ? closure.filter((r) => r.descendantId === newParentId) : [];
  const added: ClosureRow[] = [];
  for (const a of newAncestors) for (const s of subtree) added.push({ ancestorId: a.ancestorId, descendantId: s.descendantId, depth: a.depth + 1 + s.depth });
  return [...kept, ...added];
}

/** Removes every row touching `ids` (soft-deleted / collapsed nodes leave the live closure). */
export function dropFromClosure(closure: readonly ClosureRow[], ids: ReadonlySet<string>): ClosureRow[] {
  return closure.filter((r) => !ids.has(r.ancestorId) && !ids.has(r.descendantId));
}

export interface IntegrityReport {
  ok: boolean;
  missingRows: number;
  extraRows: number;
  wrongDepth: number;
  orphans: number;
}
/** Compares a closure table with the transitive closure of the parent links (support integrity check). */
export function checkClosure(closure: readonly ClosureRow[], nodes: readonly ParentLink[]): IntegrityReport {
  const ids = new Set(nodes.map((n) => n.id));
  const orphans = nodes.filter((n) => n.parentId !== null && !ids.has(n.parentId)).length;
  let expected: ClosureRow[] = [];
  try {
    expected = buildClosure(nodes);
  } catch {
    return { ok: false, missingRows: 0, extraRows: 0, wrongDepth: 0, orphans: orphans || 1 };
  }
  const want = new Map(expected.map((r) => [ck(r.ancestorId, r.descendantId), r.depth]));
  const have = new Map(closure.map((r) => [ck(r.ancestorId, r.descendantId), r.depth]));
  let missingRows = 0;
  let wrongDepth = 0;
  for (const [k, d] of want) {
    if (!have.has(k)) missingRows++;
    else if (have.get(k) !== d) wrongDepth++;
  }
  let extraRows = 0;
  for (const k of have.keys()) if (!want.has(k)) extraRows++;
  // A closure that lists the same pair twice is also broken.
  extraRows += closure.length - have.size;
  return { ok: !missingRows && !extraRows && !wrongDepth && !orphans, missingRows, extraRows, wrongDepth, orphans };
}

/* ---------------- restructure parameters ---------------- */
export interface Issue {
  path: string;
  message: string;
}
export interface LevelRefLite {
  id: string;
  key: string;
  levelOrder: number;
  active: boolean;
}
export interface NodeLite {
  id: string;
  levelId: string;
  parentId: string | null;
  code: string;
  status: 'ACTIVE' | 'INACTIVE';
}
export interface RestructureCtx {
  /** Active levels of the tree, top first. */
  levels: readonly LevelRefLite[];
  /** Live nodes of the tree. */
  nodes: readonly NodeLite[];
}

/** Same as the server LevelKey (1–64, review L2). */
export const LEVEL_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Level key from a label: "Area manager" → "AREA_MANAGER". */
export function keyFromLabel(label: string): string {
  const k = label
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
    .slice(0, 64);
  return /^[A-Z]/.test(k) ? k : k ? `L_${k}`.slice(0, 64) : '';
}

function levelIssues(level: { key?: string; labels?: Partial<Labels> } | undefined, ctx: RestructureCtx): Issue[] {
  const out: Issue[] = [];
  if (!level) return [{ path: 'level', message: 'Required' }];
  if (!level.labels?.en?.trim()) out.push({ path: 'level.labels.en', message: 'Required' });
  else if (level.labels.en.trim().length > 80) out.push({ path: 'level.labels.en', message: 'At most 80 characters' });
  if (!level.key || !LEVEL_KEY_RE.test(level.key)) out.push({ path: 'level.key', message: 'Use capital letters, digits or _ starting with a letter' });
  else if (ctx.levels.some((l) => l.key === level.key)) out.push({ path: 'level.key', message: 'DUPLICATE_LEVEL_KEY' });
  return out;
}

/** The nodes that must be regrouped when a level is inserted below `aboveLevelId` (the live nodes of the next level). */
export function insertCandidates(ctx: RestructureCtx, aboveLevelId: string): NodeLite[] {
  const idx = ctx.levels.findIndex((l) => l.id === aboveLevelId);
  const below = ctx.levels[idx + 1];
  return below ? ctx.nodes.filter((n) => n.levelId === below.id) : [];
}

/** Grouping rule of INSERT_MIDDLE_LEVEL: every child placed exactly once, one parent per group, unique new codes. */
function groupingIssues(grouping: InsertGrouping[] | undefined, ctx: RestructureCtx, aboveLevelId: string): Issue[] {
  const out: Issue[] = [];
  if (!Array.isArray(grouping) || !grouping.length) return [{ path: 'grouping', message: 'Required' }];
  const candidates = new Map(insertCandidates(ctx, aboveLevelId).map((n) => [n.id, n]));
  const placed = new Map<string, number>();
  const codes = new Set(ctx.nodes.map((n) => n.code.toUpperCase()));
  const newCodes = new Set<string>();
  grouping.forEach((g, i) => {
    const code = g.newNode?.code?.trim() ?? '';
    if (!g.newNode?.name?.trim()) out.push({ path: `grouping.${i}.newNode.name`, message: 'Required' });
    if (!code) out.push({ path: `grouping.${i}.newNode.code`, message: 'Required' });
    else if (codes.has(code.toUpperCase()) || newCodes.has(code.toUpperCase())) out.push({ path: `grouping.${i}.newNode.code`, message: 'DUPLICATE_CODE' });
    newCodes.add(code.toUpperCase());
    if (!g.childNodeIds?.length) out.push({ path: `grouping.${i}.childNodeIds`, message: 'EMPTY_GROUP' });
    const parents = new Set<string | null>();
    (g.childNodeIds ?? []).forEach((id, j) => {
      const n = candidates.get(id);
      if (!n) out.push({ path: `grouping.${i}.childNodeIds.${j}`, message: 'NOT_A_CHILD' });
      else parents.add(n.parentId);
      if (placed.has(id)) out.push({ path: `grouping.${i}.childNodeIds.${j}`, message: 'DUPLICATE_CHILD' });
      placed.set(id, i);
    });
    if (parents.size > 1) out.push({ path: `grouping.${i}.childNodeIds`, message: 'MIXED_PARENTS' });
  });
  const missing = [...candidates.keys()].filter((id) => !placed.has(id));
  if (missing.length) out.push({ path: 'grouping', message: `MISSING_CHILDREN: ${missing.length} not placed` });
  return out;
}

/**
 * Validates a restructure body against the tree (400 VALIDATION_FAILED issues). `maxLevels` (entitlement) is not a
 * validation error: the caller answers 409 HIERARCHY_LIMIT_EXCEEDED.
 */
export function validateRestructure(body: Partial<RestructureBody> & { operation?: string }, ctx: RestructureCtx, opts: { requireReason?: boolean } = {}): Issue[] {
  const out: Issue[] = [];
  const op = body.operation as RestructureOp | undefined;
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (opts.requireReason !== false) {
    if (!reason) out.push({ path: 'reason', message: 'Required' });
    else if (reason.length > 500) out.push({ path: 'reason', message: 'At most 500 characters' });
  }
  const levelIdx = (id: unknown) => ctx.levels.findIndex((l) => l.id === id);
  const last = ctx.levels.length - 1;
  switch (op) {
    case 'ADD_BOTTOM_LEVEL':
      out.push(...levelIssues((body as { level?: LevelRefLite & { labels?: Labels } }).level, ctx));
      break;
    case 'INSERT_MIDDLE_LEVEL': {
      const b = body as Partial<Extract<RestructureBody, { operation: 'INSERT_MIDDLE_LEVEL' }>>;
      const i = levelIdx(b.aboveLevelId);
      if (i < 0) out.push({ path: 'aboveLevelId', message: 'Unknown or inactive level' });
      else if (i === last) out.push({ path: 'aboveLevelId', message: 'BOTTOM_LEVEL' });
      out.push(...levelIssues(b.level, ctx));
      if (i >= 0 && i < last) out.push(...groupingIssues(b.grouping, ctx, b.aboveLevelId!));
      break;
    }
    case 'COLLAPSE_MIDDLE_LEVEL': {
      const b = body as Partial<Extract<RestructureBody, { operation: 'COLLAPSE_MIDDLE_LEVEL' }>>;
      const i = levelIdx(b.levelId);
      if (i < 0) out.push({ path: 'levelId', message: 'Unknown or inactive level' });
      else if (i === 0) out.push({ path: 'levelId', message: 'TOP_LEVEL' });
      else if (i === last) out.push({ path: 'levelId', message: 'BOTTOM_LEVEL' });
      out.push(...reassignIssues(b.reassign, ctx, 'reassign'));
      break;
    }
    case 'REMOVE_LEVEL': {
      const b = body as Partial<Extract<RestructureBody, { operation: 'REMOVE_LEVEL' }>>;
      const i = levelIdx(b.levelId);
      if (i < 0) out.push({ path: 'levelId', message: 'Unknown or inactive level' });
      // Any level but the last one of the tree: children of removed nodes move up (the top level's become roots);
      // people on a non-bottom level need an explicit new node each (the server answers REASSIGNMENT_REQUIRED).
      else if (ctx.levels.length === 1) out.push({ path: 'levelId', message: 'LAST_LEVEL' });
      if (!b.reassign) out.push({ path: 'reassign', message: 'Required' });
      else {
        out.push(...reassignIssues(b.reassign.users, ctx, 'reassign.users'));
        const c = b.reassign.customers;
        if (c !== 'PARENT' && !(typeof c === 'string' && c.startsWith('NODE:') && ctx.nodes.some((n) => `NODE:${n.id}` === c)))
          out.push({ path: 'reassign.customers', message: "Use 'PARENT' or 'NODE:<id>'" });
        if (b.reassign.openItems !== 'PARENT') out.push({ path: 'reassign.openItems', message: "Use 'PARENT'" });
      }
      break;
    }
    default:
      out.push({ path: 'operation', message: 'Unknown operation' });
  }
  return out;
}

function reassignIssues(list: { userId: string; toNodeId: string }[] | undefined, ctx: RestructureCtx, path: string): Issue[] {
  if (list === undefined) return [];
  if (!Array.isArray(list)) return [{ path, message: 'Must be a list' }];
  // The web knows only the nodes it loaded: a node it does not know is left to the server; a known inactive one is refused.
  const inactive = new Set(ctx.nodes.filter((n) => n.status !== 'ACTIVE').map((n) => n.id));
  const out: Issue[] = [];
  const seen = new Set<string>();
  list.forEach((r, i) => {
    if (!r?.userId) out.push({ path: `${path}.${i}.userId`, message: 'Required' });
    else if (seen.has(r.userId)) out.push({ path: `${path}.${i}.userId`, message: 'DUPLICATE_USER' });
    seen.add(r?.userId);
    if (!r?.toNodeId) out.push({ path: `${path}.${i}.toNodeId`, message: 'Required' });
    else if (inactive.has(r.toNodeId)) out.push({ path: `${path}.${i}.toNodeId`, message: 'Unknown or inactive node' });
  });
  return out;
}

/* ---------------- quota display ---------------- */
export type QuotaTone = 'ok' | 'warn' | 'full' | 'over' | 'none';
/** Tone of a used / limit pair: none (no limit), ok, warn (≥ 80 %), full (= limit), over (> limit). */
export function quotaTone(used: number, limit: number | null | undefined): QuotaTone {
  if (limit === null || limit === undefined) return 'none';
  if (used > limit) return 'over';
  if (used === limit) return 'full';
  return limit > 0 && used / limit >= 0.8 ? 'warn' : 'ok';
}
/** Percentage (0–100, capped) for a meter; null when there is no limit. */
export function quotaPct(used: number, limit: number | null | undefined): number | null {
  if (limit === null || limit === undefined) return null;
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.round((used / limit) * 100));
}
/** The binding limits of one level as `[kind, used, limit]` (only those with a limit). */
export function levelLimits(l: LevelUsage): [kind: 'maxUsersInLevel' | 'maxUsersPerNode' | 'maxChildNodes' | 'directReportLimit', used: number, limit: number][] {
  const out: ReturnType<typeof levelLimits> = [];
  if (l.maxUsersInLevel !== null) out.push(['maxUsersInLevel', l.users, l.maxUsersInLevel]);
  if (l.maxUsersPerNode !== null) out.push(['maxUsersPerNode', l.busiestNode?.users ?? 0, l.maxUsersPerNode]);
  if (l.maxChildNodes !== null) out.push(['maxChildNodes', l.widestNode?.children ?? 0, l.maxChildNodes]);
  // Review M7: the direct-report meter needs the server's mostDirectReports (busiestNode counts people ON a node).
  if (l.directReportLimit !== null && l.mostDirectReports) out.push(['directReportLimit', l.mostDirectReports.count, l.directReportLimit]);
  return out;
}
/** A stable key per violation (to compare a preview's violations with the tree's current ones). */
/** Same identity as the server's (quota, level id, node, day) — review L1. */
export const violationKey = (v: Pick<QuotaViolation, 'quota' | 'levelId' | 'nodeId' | 'day'>) => `${v.quota}|${v.levelId ?? ''}|${v.nodeId ?? ''}|${v.day}`;

/* ---------------- tree layout (chart view) ---------------- */
export interface LayoutInput {
  id: string;
  parentId: string | null;
}
/**
 * Tidy top-down layout of the visible (expanded) part of a tree: leaves take consecutive slots, a parent sits over
 * the middle of its children. Returns x (slot units) and depth per id; O(n).
 */
export function layoutTree(visible: readonly LayoutInput[]): Map<string, { x: number; depth: number }> {
  const kids = new Map<string | null, string[]>();
  const ids = new Set(visible.map((v) => v.id));
  for (const v of visible) {
    const p = v.parentId && ids.has(v.parentId) ? v.parentId : null;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p)!.push(v.id);
  }
  const out = new Map<string, { x: number; depth: number }>();
  let slot = 0;
  // Iterative post-order (deep trees must not overflow the stack).
  const stack: { id: string; depth: number; done: boolean }[] = (kids.get(null) ?? []).map((id) => ({ id, depth: 0, done: false })).reverse();
  while (stack.length) {
    const top = stack.pop()!;
    const children = kids.get(top.id) ?? [];
    if (!top.done && children.length) {
      stack.push({ ...top, done: true });
      for (let i = children.length - 1; i >= 0; i--) stack.push({ id: children[i], depth: top.depth + 1, done: false });
      continue;
    }
    if (!children.length) out.set(top.id, { x: slot++, depth: top.depth });
    else {
      const xs = children.map((c) => out.get(c)!.x);
      out.set(top.id, { x: (Math.min(...xs) + Math.max(...xs)) / 2, depth: top.depth });
    }
  }
  return out;
}

/* ---------------- drag-and-drop move (builder) ---------------- */
/**
 * Why a drop of `dragged` on `target` cannot become a move (null = it can: the Move dialog opens prefilled). The same
 * rules the server applies to POST /nodes/:id/move (level rule with `allowSkipLevels`, no cycle, not the same parent,
 * an active parent, the manage permission); the server stays the judge.
 */
export type DropRefusal = 'noPermission' | 'self' | 'topLevel' | 'descendant' | 'sameParent' | 'wrongLevel' | 'inactiveTarget';
export function dropRefusal(p: {
  dragged: { id: string; parentId: string | null; levelId: string };
  target: { id: string; levelId: string; status: string };
  /** The loaded nodes (child → parent links), to find whether the target sits below the dragged node. */
  parentOf: (id: string) => string | null | undefined;
  /** Active levels with their 1-based position and settings. */
  levels: ReadonlyMap<string, { position: number; settings: { allowSkipLevels?: boolean } }>;
  canManage: boolean;
}): DropRefusal | null {
  const { dragged, target, levels } = p;
  if (!p.canManage) return 'noPermission';
  if (dragged.id === target.id) return 'self';
  if (!dragged.parentId) return 'topLevel';
  const seen = new Set<string>();
  for (let cur: string | null | undefined = target.id; cur && !seen.has(cur); cur = p.parentOf(cur)) {
    if (cur === dragged.id) return 'descendant';
    seen.add(cur);
  }
  if (dragged.parentId === target.id) return 'sameParent';
  const own = levels.get(dragged.levelId);
  const above = levels.get(target.levelId);
  if (!own || !above) return 'wrongLevel';
  const ok = above.position === own.position - 1 || (Boolean(own.settings.allowSkipLevels) && above.position < own.position);
  if (!ok) return 'wrongLevel';
  if (target.status !== 'ACTIVE') return 'inactiveTarget';
  return null;
}

/* ---------------- position path (/auth/me → hierarchy) ---------------- */
/**
 * Names from the top to the node of a primary position. The server's breadcrumb already ends with the node itself
 * (inclusive); the node is appended only when it does not (review H1 — same rule as the mobile app).
 */
export function positionPath(p: { nodeId: string; nodeName: string; breadcrumb: readonly { id: string; name: string }[] }): string[] {
  const names = p.breadcrumb.map((c) => c.name);
  return p.breadcrumb[p.breadcrumb.length - 1]?.id === p.nodeId ? names : [...names, p.nodeName];
}
