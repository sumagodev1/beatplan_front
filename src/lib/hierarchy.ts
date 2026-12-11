/**
 * Dynamic Hierarchy Engine (PRD §4.2–4.3).
 * The tree is stored as parent_id adjacency; the closure table (ancestor, descendant, depth)
 * is derived so forward- and back-traversal are simple lookups. Every restructure keeps the
 * tree connected and closes node assignments with effective_to instead of deleting them.
 */
import type {
  ClosureRow,
  Employee,
  HierarchyLevel,
  HierarchyNode,
  HierarchyQuota,
  NodeAssignment,
  RestructureEvent,
  RestructureOp,
  Tenant,
  TreeKey,
  Workspace,
} from '@/types';
import { nowISO } from './time';
import { slugify, uid } from './utils';
import { guessTerritoryCenter } from './placeGuess';

export const TREE_LABEL: Record<TreeKey, string> = {
  ORG_REPORTING: 'Organization reporting tree',
  TERRITORY: 'Territory / geography tree',
};

/* ------------------------------------------------------------------ queries */

export function activeLevels(ws: Workspace, tree: TreeKey): HierarchyLevel[] {
  return ws.levels.filter((l) => l.treeKey === tree && l.isActive).sort((a, b) => a.levelOrder - b.levelOrder);
}

export function levelById(ws: Workspace, levelId: string): HierarchyLevel | undefined {
  return ws.levels.find((l) => l.id === levelId);
}

/** 1-based position of a level within its tree (0 when inactive). */
export function levelNoOf(ws: Workspace, levelId: string): number {
  const lvl = levelById(ws, levelId);
  if (!lvl) return 0;
  return activeLevels(ws, lvl.treeKey).findIndex((l) => l.id === levelId) + 1;
}

export function nodeById(ws: Workspace, nodeId: string | null | undefined): HierarchyNode | undefined {
  if (!nodeId) return undefined;
  return ws.nodes.find((n) => n.id === nodeId);
}

export function treeNodes(ws: Workspace, tree: TreeKey, includeInactive = false): HierarchyNode[] {
  return ws.nodes.filter((n) => n.treeKey === tree && (includeInactive || n.isActive));
}

export function childrenOf(ws: Workspace, nodeId: string | null, tree?: TreeKey): HierarchyNode[] {
  return ws.nodes.filter((n) => n.parentId === nodeId && n.isActive && (!tree || n.treeKey === tree)).sort((a, b) => a.name.localeCompare(b.name));
}

export function rootsOf(ws: Workspace, tree: TreeKey): HierarchyNode[] {
  return childrenOf(ws, null, tree);
}

/** Closure table rows for a tree (depth 0 = self). */
export function buildClosure(nodes: HierarchyNode[]): ClosureRow[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const rows: ClosureRow[] = [];
  for (const n of nodes) {
    let cur: HierarchyNode | undefined = n;
    let depth = 0;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      rows.push({ ancestorId: cur.id, descendantId: n.id, depth });
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      depth++;
    }
  }
  return rows;
}

/** Back-traversal: parent → grandparent → root (nearest first, excluding self). */
export function ancestorsOf(ws: Workspace, nodeId: string): HierarchyNode[] {
  const out: HierarchyNode[] = [];
  let cur = nodeById(ws, nodeId);
  const seen = new Set<string>();
  while (cur?.parentId && !seen.has(cur.id)) {
    seen.add(cur.id);
    const parent = nodeById(ws, cur.parentId);
    if (!parent) break;
    out.push(parent);
    cur = parent;
  }
  return out;
}

/** Root → … → node, for breadcrumbs. */
export function pathOf(ws: Workspace, nodeId: string): HierarchyNode[] {
  const node = nodeById(ws, nodeId);
  if (!node) return [];
  return [...ancestorsOf(ws, nodeId).reverse(), node];
}

/** Forward-traversal: every active descendant at any depth. */
export function descendantsOf(ws: Workspace, nodeId: string, includeSelf = false): HierarchyNode[] {
  const out: HierarchyNode[] = [];
  const self = nodeById(ws, nodeId);
  if (includeSelf && self) out.push(self);
  const stack = [nodeId];
  const seen = new Set<string>([nodeId]);
  while (stack.length) {
    const id = stack.pop()!;
    for (const c of ws.nodes) {
      if (c.parentId === id && c.isActive && !seen.has(c.id)) {
        seen.add(c.id);
        out.push(c);
        stack.push(c.id);
      }
    }
  }
  return out;
}

export function isDescendant(ws: Workspace, candidateId: string, ancestorId: string): boolean {
  return ancestorsOf(ws, candidateId).some((a) => a.id === ancestorId);
}

export function activeAssignments(ws: Workspace): NodeAssignment[] {
  return ws.assignments.filter((a) => a.effectiveTo === null);
}

export function assignmentsAt(ws: Workspace, nodeId: string, includeHistory = false): NodeAssignment[] {
  return ws.assignments.filter((a) => a.nodeId === nodeId && (includeHistory || a.effectiveTo === null));
}

export function usersAt(ws: Workspace, nodeId: string): Employee[] {
  const ids = new Set(assignmentsAt(ws, nodeId).map((a) => a.userId));
  return ws.employees.filter((e) => ids.has(e.id) && e.status !== 'INACTIVE');
}

export function primaryNodeOf(ws: Workspace, userId: string, tree: TreeKey = 'ORG_REPORTING'): HierarchyNode | undefined {
  const asg = activeAssignments(ws).filter((a) => a.userId === userId);
  const inTree = asg.map((a) => ({ a, n: nodeById(ws, a.nodeId) })).filter((x) => x.n?.treeKey === tree && x.n.isActive);
  const primary = inTree.find((x) => x.a.isPrimary) ?? inTree[0];
  if (primary?.n) return primary.n;
  if (tree === 'ORG_REPORTING') {
    const emp = ws.employees.find((e) => e.id === userId);
    return nodeById(ws, emp?.orgNodeId);
  }
  return undefined;
}

export interface ChainLink {
  node: HierarchyNode;
  users: Employee[];
  distance: number; // 1 = first reporting level above the requester
}

/**
 * Back-traversal over the reporting tree: each ancestor that has people assigned becomes one
 * reporting level. Powers approval routing, SLA escalation and breadcrumbs.
 */
export function managerChain(ws: Workspace, userId: string): ChainLink[] {
  const node = primaryNodeOf(ws, userId);
  if (!node) return [];
  const chain: ChainLink[] = [];
  // People assigned on the same node as the requester with a different primary role are peers, not managers.
  for (const anc of ancestorsOf(ws, node.id)) {
    const users = usersAt(ws, anc.id).filter((u) => u.id !== userId);
    if (users.length) chain.push({ node: anc, users, distance: chain.length + 1 });
  }
  return chain;
}

export function directManager(ws: Workspace, userId: string): Employee | undefined {
  const first = managerChain(ws, userId)[0];
  if (!first) return undefined;
  const primaryIds = new Set(assignmentsAt(ws, first.node.id).filter((a) => a.isPrimary).map((a) => a.userId));
  return first.users.find((u) => primaryIds.has(u.id)) ?? first.users[0];
}

/** Forward traversal of people: everyone assigned anywhere beneath the user's nodes. */
export function subordinateIds(ws: Workspace, userId: string): Set<string> {
  const myNodes = activeAssignments(ws)
    .filter((a) => a.userId === userId)
    .map((a) => nodeById(ws, a.nodeId))
    .filter((n): n is HierarchyNode => !!n && n.treeKey === 'ORG_REPORTING');
  const out = new Set<string>();
  for (const n of myNodes) {
    for (const d of descendantsOf(ws, n.id)) for (const a of assignmentsAt(ws, d.id)) out.add(a.userId);
  }
  out.delete(userId);
  return out;
}

export function directReports(ws: Workspace, userId: string): Employee[] {
  const subs = subordinateIds(ws, userId);
  return ws.employees.filter((e) => subs.has(e.id) && directManager(ws, e.id)?.id === userId);
}

/* ------------------------------------------------------------------ quotas */

export function quotaFor(tenant: Tenant | undefined, tree: TreeKey, levelNo: number): HierarchyQuota | undefined {
  return tenant?.quotas.find((q) => q.treeKey === tree && q.levelNo === levelNo);
}

export interface LevelUsage {
  level: HierarchyLevel;
  levelNo: number;
  nodeCount: number;
  userCount: number;
  maxUsersOnNode: number;
  maxChildrenOnNode: number;
  quota?: HierarchyQuota;
}

export function levelUsage(ws: Workspace, tenant: Tenant | undefined, tree: TreeKey): LevelUsage[] {
  const levels = activeLevels(ws, tree);
  const active = activeAssignments(ws);
  return levels.map((level, i) => {
    const nodes = ws.nodes.filter((n) => n.levelId === level.id && n.isActive);
    const nodeIds = new Set(nodes.map((n) => n.id));
    const users = new Set(active.filter((a) => nodeIds.has(a.nodeId)).map((a) => a.userId));
    let maxUsersOnNode = 0;
    let maxChildrenOnNode = 0;
    for (const n of nodes) {
      maxUsersOnNode = Math.max(maxUsersOnNode, new Set(active.filter((a) => a.nodeId === n.id).map((a) => a.userId)).size);
      maxChildrenOnNode = Math.max(maxChildrenOnNode, ws.nodes.filter((c) => c.parentId === n.id && c.isActive).length);
    }
    return { level, levelNo: i + 1, nodeCount: nodes.length, userCount: users.size, maxUsersOnNode, maxChildrenOnNode, quota: quotaFor(tenant, tree, i + 1) };
  });
}

export function checkAddLevel(ws: Workspace, tenant: Tenant | undefined, tree: TreeKey): string | null {
  const max = tenant?.maxHierarchyLevels ?? 99;
  const count = activeLevels(ws, tree).length;
  if (count >= max) return `Super Admin quota allows ${max} hierarchy levels and ${count} are in use. Request a plan / quota upgrade.`;
  return null;
}

export function nextLevelBelow(ws: Workspace, levelId: string): HierarchyLevel | undefined {
  const lvl = levelById(ws, levelId);
  if (!lvl) return undefined;
  const levels = activeLevels(ws, lvl.treeKey);
  const idx = levels.findIndex((l) => l.id === levelId);
  return idx >= 0 ? levels[idx + 1] : undefined;
}

export function checkAddChild(ws: Workspace, tenant: Tenant | undefined, parentId: string): string | null {
  const parent = nodeById(ws, parentId);
  if (!parent) return 'Parent node not found';
  if (!nextLevelBelow(ws, parent.levelId)) return `“${parent.name}” is on the last level. Add a new level below it first.`;
  const q = quotaFor(tenant, parent.treeKey, levelNoOf(ws, parent.levelId));
  const children = childrenOf(ws, parent.id).length;
  if (q?.maxChildNodes != null && children >= q.maxChildNodes) {
    return `Quota: max ${q.maxChildNodes} child nodes under one ${levelById(ws, parent.levelId)?.levelName} node (currently ${children}).`;
  }
  return null;
}

export function checkAssign(ws: Workspace, tenant: Tenant | undefined, nodeId: string, userId: string): string | null {
  const node = nodeById(ws, nodeId);
  if (!node) return 'Node not found';
  const levelNo = levelNoOf(ws, node.levelId);
  const q = quotaFor(tenant, node.treeKey, levelNo);
  const active = activeAssignments(ws);
  const onNode = new Set(active.filter((a) => a.nodeId === nodeId).map((a) => a.userId));
  if (onNode.has(userId)) return null;
  if (q?.maxUsersPerNode != null && onNode.size >= q.maxUsersPerNode) {
    return `Quota: max ${q.maxUsersPerNode} person(s) per ${levelById(ws, node.levelId)?.levelName} node.`;
  }
  if (q?.maxUsersInLevel != null) {
    const levelNodeIds = new Set(ws.nodes.filter((n) => n.levelId === node.levelId && n.isActive).map((n) => n.id));
    const inLevel = new Set(active.filter((a) => levelNodeIds.has(a.nodeId)).map((a) => a.userId));
    if (!inLevel.has(userId) && inLevel.size >= q.maxUsersInLevel) {
      return `Quota: max ${q.maxUsersInLevel} users at level ${levelNo} (${levelById(ws, node.levelId)?.levelName}).`;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ mutations (immer drafts) */

export interface OpCtx {
  actor: string;
  tenant: Tenant | undefined;
}

function logEvent(ws: Workspace, ctx: OpCtx, tree: TreeKey, op: RestructureOp, summary: string, affectedNodes: number, closureRowsRebuilt: number): RestructureEvent {
  const ev: RestructureEvent = {
    id: uid('rst'),
    at: nowISO(),
    actor: ctx.actor,
    treeKey: tree,
    op,
    summary,
    affectedNodes,
    closureRowsRebuilt,
    configVersion: ws.configVersion + 1,
  };
  ws.restructureLog.unshift(ev);
  return ev;
}

function closeAssignment(a: NodeAssignment, note: string) {
  if (a.effectiveTo === null) {
    a.effectiveTo = nowISO();
    a.note = note;
  }
}

function subtreeClosureCount(ws: Workspace, nodeIds: string[]): number {
  const set = new Set<string>();
  for (const id of nodeIds) for (const d of descendantsOf(ws, id, true)) set.add(d.id);
  return set.size === 0 ? 0 : buildClosure(ws.nodes.filter((n) => set.has(n.id))).length;
}

function uniqueCode(ws: Workspace, tree: TreeKey, base: string): string {
  const root = slugify(base).toUpperCase().replace(/_/g, '-').slice(0, 18) || 'NODE';
  let code = root;
  let i = 2;
  while (ws.nodes.some((n) => n.treeKey === tree && n.code === code)) code = `${root}-${i++}`;
  return code;
}

export function opRenameLevel(ws: Workspace, ctx: OpCtx, levelId: string, name: string) {
  const lvl = levelById(ws, levelId);
  if (!lvl) throw new Error('Level not found');
  if (ws.levels.some((l) => l.treeKey === lvl.treeKey && l.isActive && l.id !== levelId && l.levelName.toLowerCase() === name.toLowerCase())) {
    throw new Error('Another level already uses that name');
  }
  const old = lvl.levelName;
  lvl.levelName = name;
  logEvent(ws, ctx, lvl.treeKey, 'RENAME_LEVEL', `Renamed level “${old}” to “${name}”`, 0, 0);
}

/** Expand bottom: add a new leaf level (optionally one child per current leaf node). */
export function opAddLevel(ws: Workspace, ctx: OpCtx, tree: TreeKey, name: string, childPerLeaf: boolean): RestructureEvent {
  const err = checkAddLevel(ws, ctx.tenant, tree);
  if (err) throw new Error(err);
  const levels = activeLevels(ws, tree);
  const order = (levels[levels.length - 1]?.levelOrder ?? 0) + 10;
  const level: HierarchyLevel = { id: uid('lvl'), treeKey: tree, levelOrder: order, levelName: name, isActive: true, createdAt: nowISO() };
  const leafLevel = levels[levels.length - 1];
  ws.levels.push(level);
  let created = 0;
  if (childPerLeaf && leafLevel) {
    for (const leaf of ws.nodes.filter((n) => n.levelId === leafLevel.id && n.isActive)) {
      ws.nodes.push({
        id: uid('node'),
        treeKey: tree,
        levelId: level.id,
        parentId: leaf.id,
        code: uniqueCode(ws, tree, `${leaf.code}-${name}-1`),
        name: `${leaf.name} ${name} 1`,
        isActive: true,
        createdAt: nowISO(),
        center: leaf.center,
        metadata: {},
      });
      created++;
    }
  }
  return logEvent(ws, ctx, tree, 'ADD_LEVEL', `Added leaf level “${name}” (order ${order})${created ? ` with ${created} child nodes` : ''}`, created, created);
}

/** Insert a middle level directly below `aboveLevelId`; one middle node per parent, children re-parented. */
export function opInsertLevel(ws: Workspace, ctx: OpCtx, aboveLevelId: string, name: string): RestructureEvent {
  const above = levelById(ws, aboveLevelId);
  if (!above) throw new Error('Level not found');
  const tree = above.treeKey;
  const err = checkAddLevel(ws, ctx.tenant, tree);
  if (err) throw new Error(err);
  const below = nextLevelBelow(ws, aboveLevelId);
  if (!below) throw new Error('Use “Expand bottom” to add a level under the leaf level');
  let order = Math.floor((above.levelOrder + below.levelOrder) / 2);
  if (order === above.levelOrder) {
    // No gap left — re-space all levels of this tree (10, 20, 30…) and retry.
    activeLevels(ws, tree).forEach((l, i) => (l.levelOrder = (i + 1) * 10));
    order = above.levelOrder + 5;
  }
  const level: HierarchyLevel = { id: uid('lvl'), treeKey: tree, levelOrder: order, levelName: name, isActive: true, createdAt: nowISO() };
  ws.levels.push(level);
  const parents = ws.nodes.filter((n) => n.levelId === above.id && n.isActive);
  const touched: string[] = [];
  for (const p of parents) {
    const kids = ws.nodes.filter((n) => n.parentId === p.id && n.isActive);
    const mid: HierarchyNode = {
      id: uid('node'),
      treeKey: tree,
      levelId: level.id,
      parentId: p.id,
      code: uniqueCode(ws, tree, `${p.code}-${name}`),
      name: `${p.name} – ${name}`,
      isActive: true,
      createdAt: nowISO(),
      center: p.center,
      metadata: { insertedBy: 'restructure' },
    };
    ws.nodes.push(mid);
    for (const k of kids) k.parentId = mid.id;
    touched.push(p.id);
  }
  return logEvent(ws, ctx, tree, 'INSERT_LEVEL', `Inserted “${name}” (order ${order}) between ${above.levelName} and ${below.levelName}; ${parents.length} middle nodes created and children re-parented`, parents.length, subtreeClosureCount(ws, touched));
}

/** Collapse a middle level: children promoted to grandparent, middle nodes deactivated, assignments closed. */
export function opCollapseLevel(ws: Workspace, ctx: OpCtx, levelId: string, moveAssigneesToParent: boolean): RestructureEvent {
  const lvl = levelById(ws, levelId);
  if (!lvl) throw new Error('Level not found');
  const levels = activeLevels(ws, lvl.treeKey);
  const idx = levels.findIndex((l) => l.id === levelId);
  if (idx <= 0) throw new Error('The root level cannot be collapsed');
  if (idx === levels.length - 1) throw new Error('This is the leaf level — use “Remove leaf level” with the reassignment wizard');
  const nodes = ws.nodes.filter((n) => n.levelId === levelId && n.isActive);
  const touched = new Set<string>();
  for (const n of nodes) {
    for (const c of ws.nodes.filter((x) => x.parentId === n.id && x.isActive)) c.parentId = n.parentId;
    for (const a of ws.assignments.filter((x) => x.nodeId === n.id && x.effectiveTo === null)) {
      closeAssignment(a, `Level “${lvl.levelName}” collapsed`);
      if (moveAssigneesToParent && n.parentId) {
        ws.assignments.push({ ...a, id: uid('asg'), nodeId: n.parentId, effectiveFrom: nowISO(), effectiveTo: null, note: `Moved up from ${n.name}`, assignedBy: ctx.actor });
      }
    }
    for (const cu of ws.customers.filter((c) => c.territoryNodeId === n.id)) if (n.parentId) cu.territoryNodeId = n.parentId;
    for (const e of ws.employees) e.territoryNodeIds = e.territoryNodeIds.map((t) => (t === n.id && n.parentId ? n.parentId : t));
    n.isActive = false;
    n.deactivatedAt = nowISO();
    if (n.parentId) touched.add(n.parentId);
  }
  lvl.isActive = false;
  return logEvent(ws, ctx, lvl.treeKey, 'COLLAPSE_LEVEL', `Collapsed level “${lvl.levelName}”: ${nodes.length} nodes removed, children promoted to ${levels[idx - 1].levelName}; closure depths decremented`, nodes.length, subtreeClosureCount(ws, [...touched]));
}

/** Remove the leaf level after a reassignment mapping (default: promote to parent). */
export function opRemoveLeafLevel(ws: Workspace, ctx: OpCtx, levelId: string, mapping: Record<string, string> | null): RestructureEvent {
  const lvl = levelById(ws, levelId);
  if (!lvl) throw new Error('Level not found');
  const levels = activeLevels(ws, lvl.treeKey);
  if (levels[levels.length - 1]?.id !== levelId) throw new Error('Only the current leaf level can be removed');
  if (levels.length <= 1) throw new Error('A tree needs at least one level');
  const nodes = ws.nodes.filter((n) => n.levelId === levelId && n.isActive);
  let movedPeople = 0;
  let movedCustomers = 0;
  for (const n of nodes) {
    const target = mapping?.[n.id] ?? n.parentId;
    for (const a of ws.assignments.filter((x) => x.nodeId === n.id && x.effectiveTo === null)) {
      closeAssignment(a, `Leaf level “${lvl.levelName}” removed`);
      if (target) {
        ws.assignments.push({ ...a, id: uid('asg'), nodeId: target, isPrimary: a.isPrimary, effectiveFrom: nowISO(), effectiveTo: null, note: `Reassigned from ${n.name}`, assignedBy: ctx.actor });
        const emp = ws.employees.find((e) => e.id === a.userId);
        if (emp && emp.orgNodeId === n.id) emp.orgNodeId = target;
        movedPeople++;
      }
    }
    for (const cu of ws.customers.filter((c) => c.territoryNodeId === n.id)) {
      if (target) {
        cu.territoryNodeId = target;
        movedCustomers++;
      }
    }
    for (const e of ws.employees) e.territoryNodeIds = e.territoryNodeIds.map((t) => (t === n.id && target ? target : t));
    n.isActive = false;
    n.deactivatedAt = nowISO();
  }
  lvl.isActive = false;
  return logEvent(ws, ctx, lvl.treeKey, 'REMOVE_LEAF_LEVEL', `Removed leaf level “${lvl.levelName}”: ${nodes.length} nodes retired, ${movedPeople} assignments and ${movedCustomers} customers reassigned`, nodes.length, nodes.length);
}

export function opAddNode(ws: Workspace, ctx: OpCtx, input: { tree: TreeKey; parentId: string | null; name: string; code?: string }): HierarchyNode {
  let levelId: string;
  if (input.parentId) {
    const err = checkAddChild(ws, ctx.tenant, input.parentId);
    if (err) throw new Error(err);
    const parent = nodeById(ws, input.parentId)!;
    levelId = nextLevelBelow(ws, parent.levelId)!.id;
  } else {
    const top = activeLevels(ws, input.tree)[0];
    if (!top) throw new Error('Define at least one level first');
    levelId = top.id;
  }
  const code = input.code?.trim() ? input.code.trim().toUpperCase() : uniqueCode(ws, input.tree, input.name);
  if (ws.nodes.some((n) => n.treeKey === input.tree && n.code === code)) throw new Error(`Code ${code} already exists in this tree`);
  const parent = nodeById(ws, input.parentId);
  const node: HierarchyNode = {
    id: uid('node'),
    treeKey: input.tree,
    levelId,
    parentId: input.parentId,
    code,
    name: input.name.trim(),
    isActive: true,
    createdAt: nowISO(),
    center: input.tree === 'TERRITORY' ? guessTerritoryCenter(ws, input.name, parent) ?? parent?.center : parent?.center,
    metadata: {},
  };
  ws.nodes.push(node);
  logEvent(ws, ctx, input.tree, 'ADD_NODE', `Added ${levelById(ws, levelId)?.levelName} node “${node.name}”${parent ? ` under ${parent.name}` : ''}`, 1, ancestorsOf(ws, node.id).length + 1);
  return node;
}

export function opUpdateNode(ws: Workspace, ctx: OpCtx, nodeId: string, patch: Partial<Pick<HierarchyNode, 'name' | 'code' | 'boundary' | 'center' | 'metadata'>>) {
  const node = nodeById(ws, nodeId);
  if (!node) throw new Error('Node not found');
  if (patch.code && ws.nodes.some((n) => n.treeKey === node.treeKey && n.code === patch.code && n.id !== nodeId)) throw new Error('Code already in use');
  Object.assign(node, patch);
  logEvent(ws, ctx, node.treeKey, 'EDIT_NODE', `Updated node “${node.name}”`, 1, 0);
}

/** Re-parent a node (DAG cycle prevention + level rule + branching quota). */
export function opMoveNode(ws: Workspace, ctx: OpCtx, nodeId: string, newParentId: string): RestructureEvent {
  const node = nodeById(ws, nodeId);
  const parent = nodeById(ws, newParentId);
  if (!node || !parent) throw new Error('Node not found');
  if (node.id === parent.id || isDescendant(ws, parent.id, node.id)) throw new Error('Cycle prevented: a node cannot move under itself or its own descendant');
  if (parent.treeKey !== node.treeKey) throw new Error('Nodes can only move within the same tree');
  const expected = nextLevelBelow(ws, parent.levelId);
  if (expected?.id !== node.levelId) throw new Error(`A ${levelById(ws, node.levelId)?.levelName} node must sit under a ${activeLevels(ws, node.treeKey)[levelNoOf(ws, node.levelId) - 2]?.levelName ?? 'higher'} node`);
  if (node.parentId === newParentId) throw new Error('Node is already under that parent');
  const q = quotaFor(ctx.tenant, parent.treeKey, levelNoOf(ws, parent.levelId));
  if (q?.maxChildNodes != null && childrenOf(ws, parent.id).length >= q.maxChildNodes) throw new Error(`Quota: max ${q.maxChildNodes} child nodes under one node`);
  const oldParent = nodeById(ws, node.parentId);
  node.parentId = newParentId;
  return logEvent(ws, ctx, node.treeKey, 'MOVE_NODE', `Moved “${node.name}” from ${oldParent?.name ?? 'root'} to ${parent.name}; subtree closure paths rebuilt`, descendantsOf(ws, node.id, true).length, subtreeClosureCount(ws, [node.id]));
}

export function opDeactivateNode(ws: Workspace, ctx: OpCtx, nodeId: string): RestructureEvent {
  const node = nodeById(ws, nodeId);
  if (!node) throw new Error('Node not found');
  if (childrenOf(ws, node.id).length > 0) throw new Error('Move or collapse its child nodes first — the tree must stay connected');
  for (const a of ws.assignments.filter((x) => x.nodeId === node.id && x.effectiveTo === null)) closeAssignment(a, 'Node deactivated');
  for (const cu of ws.customers.filter((c) => c.territoryNodeId === node.id)) if (node.parentId) cu.territoryNodeId = node.parentId;
  node.isActive = false;
  node.deactivatedAt = nowISO();
  return logEvent(ws, ctx, node.treeKey, 'DEACTIVATE_NODE', `Deactivated node “${node.name}”`, 1, 1);
}

export function opAssign(ws: Workspace, ctx: OpCtx, input: { nodeId: string; userId: string; roleId: string; isPrimary: boolean; note?: string }): NodeAssignment {
  const err = checkAssign(ws, ctx.tenant, input.nodeId, input.userId);
  if (err) throw new Error(err);
  const node = nodeById(ws, input.nodeId)!;
  if (ws.assignments.some((a) => a.effectiveTo === null && a.nodeId === input.nodeId && a.userId === input.userId && a.roleId === input.roleId)) {
    throw new Error('This person already holds that role on this node');
  }
  if (input.isPrimary) {
    for (const a of ws.assignments) {
      if (a.userId === input.userId && a.effectiveTo === null && a.isPrimary && nodeById(ws, a.nodeId)?.treeKey === node.treeKey) a.isPrimary = false;
    }
  }
  const asg: NodeAssignment = {
    id: uid('asg'),
    nodeId: input.nodeId,
    userId: input.userId,
    roleId: input.roleId,
    isPrimary: input.isPrimary,
    effectiveFrom: nowISO(),
    effectiveTo: null,
    assignedBy: ctx.actor,
    note: input.note,
  };
  ws.assignments.push(asg);
  const emp = ws.employees.find((e) => e.id === input.userId);
  if (emp) {
    if (node.treeKey === 'ORG_REPORTING' && input.isPrimary) {
      const from = nodeById(ws, emp.orgNodeId)?.name ?? '—';
      emp.orgNodeId = node.id;
      emp.history.unshift({ id: uid('hist'), at: nowISO(), field: 'NODE', from, to: node.name, by: ctx.actor });
    }
    if (node.treeKey === 'TERRITORY' && !emp.territoryNodeIds.includes(node.id)) emp.territoryNodeIds.push(node.id);
  }
  const role = ws.roles.find((r) => r.id === input.roleId);
  logEvent(ws, ctx, node.treeKey, 'ASSIGN', `Assigned ${emp?.fullName ?? 'user'} as ${role?.name ?? 'role'} at “${node.name}”`, 1, 0);
  return asg;
}

export function opEndAssignment(ws: Workspace, ctx: OpCtx, assignmentId: string) {
  const a = ws.assignments.find((x) => x.id === assignmentId);
  if (!a || a.effectiveTo !== null) throw new Error('Assignment is not active');
  closeAssignment(a, 'Ended by administrator');
  const node = nodeById(ws, a.nodeId);
  const emp = ws.employees.find((e) => e.id === a.userId);
  if (emp && node?.treeKey === 'TERRITORY') emp.territoryNodeIds = emp.territoryNodeIds.filter((t) => t !== node.id);
  if (emp && node?.treeKey === 'ORG_REPORTING' && emp.orgNodeId === node.id) {
    const next = ws.assignments.find((x) => x.userId === emp.id && x.effectiveTo === null && nodeById(ws, x.nodeId)?.treeKey === 'ORG_REPORTING');
    emp.orgNodeId = next?.nodeId ?? null;
    if (next) next.isPrimary = true;
  }
  logEvent(ws, ctx, node?.treeKey ?? 'ORG_REPORTING', 'UNASSIGN', `Ended ${emp?.fullName ?? 'user'}'s assignment at “${node?.name ?? 'node'}” (effective_to = now)`, 1, 0);
}

/** Customers & people inside a territory subtree. */
export function territorySubtreeIds(ws: Workspace, nodeIds: string[]): Set<string> {
  const out = new Set<string>();
  for (const id of nodeIds) for (const d of descendantsOf(ws, id, true)) out.add(d.id);
  return out;
}
