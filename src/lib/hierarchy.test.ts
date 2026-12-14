import { describe, expect, it } from 'vitest';
import {
  activeLevels,
  ancestorsOf,
  assignmentsAt,
  buildClosure,
  checkAddChild,
  checkAddLevel,
  checkAssign,
  childrenOf,
  descendantsOf,
  directManager,
  directReports,
  isDescendant,
  levelNoOf,
  levelUsage,
  managerChain,
  nextLevelBelow,
  nodeById,
  opAddLevel,
  opAddNode,
  opAssign,
  opCollapseLevel,
  opDeactivateNode,
  opEndAssignment,
  opInsertLevel,
  opMoveNode,
  opRemoveLeafLevel,
  opRenameLevel,
  opUpdateNode,
  pathOf,
  primaryNodeOf,
  quotaFor,
  rootsOf,
  subordinateIds,
  territorySubtreeIds,
  treeNodes,
  usersAt,
} from './hierarchy';
import { smallOrg } from '@/test/fixtures';
import type { HierarchyNode } from '@/types';

describe('hierarchy queries', () => {
  it('orders active levels and numbers them from 1', () => {
    const { ws, nodes } = smallOrg();
    const levels = activeLevels(ws, 'ORG_REPORTING');
    expect(levels.map((l) => l.levelName)).toEqual(['National', 'Zone', 'Area', 'Route']);
    expect(levelNoOf(ws, nodes.area.levelId)).toBe(3);
    expect(levelNoOf(ws, 'missing')).toBe(0);
    expect(nextLevelBelow(ws, nodes.area.levelId)?.levelName).toBe('Route');
    expect(nextLevelBelow(ws, nodes.route1.levelId)).toBeUndefined();
    expect(nextLevelBelow(ws, 'missing')).toBeUndefined();
  });

  it('lists roots, children (sorted by name) and tree nodes', () => {
    const { ws, nodes } = smallOrg();
    expect(rootsOf(ws, 'ORG_REPORTING').map((n) => n.id)).toEqual([nodes.root.id]);
    expect(childrenOf(ws, nodes.root.id).map((n) => n.name)).toEqual(['Zone North', 'Zone West']);
    expect(treeNodes(ws, 'ORG_REPORTING')).toHaveLength(6);
    expect(nodeById(ws, null)).toBeUndefined();
  });

  it('builds a closure table with self rows at depth 0 and ancestor rows by depth', () => {
    const { ws, nodes } = smallOrg();
    const rows = buildClosure(treeNodes(ws, 'ORG_REPORTING'));
    // 1 root + 2 zones*2 + area*3 + 2 routes*4 = 1 + 4 + 3 + 8
    expect(rows).toHaveLength(16);
    expect(rows.filter((r) => r.depth === 0)).toHaveLength(6);
    expect(rows).toContainEqual({ ancestorId: nodes.root.id, descendantId: nodes.route1.id, depth: 3 });
    expect(rows).toContainEqual({ ancestorId: nodes.area.id, descendantId: nodes.route2.id, depth: 1 });
  });

  it('closure building survives a corrupted cycle without looping forever', () => {
    const a = { id: 'a', parentId: 'b' } as HierarchyNode;
    const b = { id: 'b', parentId: 'a' } as HierarchyNode;
    expect(buildClosure([a, b])).toHaveLength(4);
  });

  it('back-traverses ancestors nearest first and builds breadcrumbs root-first', () => {
    const { ws, nodes } = smallOrg();
    expect(ancestorsOf(ws, nodes.route1.id).map((n) => n.id)).toEqual([nodes.area.id, nodes.zone.id, nodes.root.id]);
    expect(pathOf(ws, nodes.route1.id).map((n) => n.name)).toEqual([nodes.root.name, 'Zone West', 'Area Pune', 'Route 1']);
    expect(pathOf(ws, 'missing')).toEqual([]);
    expect(isDescendant(ws, nodes.route2.id, nodes.zone.id)).toBe(true);
    expect(isDescendant(ws, nodes.route2.id, nodes.zone2.id)).toBe(false);
  });

  it('forward-traverses descendants, optionally including self', () => {
    const { ws, nodes } = smallOrg();
    expect(
      descendantsOf(ws, nodes.zone.id)
        .map((n) => n.name)
        .sort(),
    ).toEqual(['Area Pune', 'Route 1', 'Route 2']);
    expect(descendantsOf(ws, nodes.zone.id, true)).toHaveLength(4);
    expect(territorySubtreeIds(ws, [nodes.area.id])).toEqual(new Set([nodes.area.id, nodes.route1.id, nodes.route2.id]));
  });

  it('resolves people, manager chain and direct reports through the tree', () => {
    const { ws, nodes, people } = smallOrg();
    expect(usersAt(ws, nodes.area.id).map((e) => e.id)).toEqual([people.am.id]);
    expect(primaryNodeOf(ws, people.exec1.id)?.id).toBe(nodes.route1.id);
    const chain = managerChain(ws, people.exec1.id);
    expect(chain.map((c) => [c.node.id, c.distance, c.users.map((u) => u.id)])).toEqual([
      [nodes.area.id, 1, [people.am.id]],
      [nodes.zone.id, 2, [people.zm.id]],
    ]);
    expect(directManager(ws, people.exec1.id)?.id).toBe(people.am.id);
    expect(directManager(ws, people.zm.id)).toBeUndefined();
    expect(subordinateIds(ws, people.zm.id)).toEqual(new Set([people.am.id, people.exec1.id, people.exec2.id]));
    expect(
      directReports(ws, people.am.id)
        .map((e) => e.id)
        .sort(),
    ).toEqual([people.exec1.id, people.exec2.id].sort());
    expect(directReports(ws, people.zm.id).map((e) => e.id)).toEqual([people.am.id]);
    // Someone without any node has no chain.
    expect(managerChain(ws, people.finance.id)).toEqual([]);
  });

  it('falls back to employee.orgNodeId when no assignment exists', () => {
    const { ws, nodes, people } = smallOrg();
    people.finance.orgNodeId = nodes.zone2.id;
    expect(primaryNodeOf(ws, people.finance.id)?.id).toBe(nodes.zone2.id);
    expect(primaryNodeOf(ws, people.finance.id, 'TERRITORY')).toBeUndefined();
  });
});

describe('hierarchy quotas', () => {
  it('reports per-level usage including quota', () => {
    const { ws, tenant } = smallOrg();
    const usage = levelUsage(ws, tenant, 'ORG_REPORTING');
    expect(usage.map((u) => [u.levelNo, u.nodeCount, u.userCount])).toEqual([
      [1, 1, 0],
      [2, 2, 1],
      [3, 1, 1],
      [4, 2, 2],
    ]);
    expect(usage[2].maxChildrenOnNode).toBe(2);
    expect(usage[3].quota).toEqual(quotaFor(tenant, 'ORG_REPORTING', 4));
  });

  it('blocks adding a level beyond the Super Admin max', () => {
    const { ws, tenant } = smallOrg();
    expect(checkAddLevel(ws, tenant, 'ORG_REPORTING')).toBeNull();
    tenant.maxHierarchyLevels = 4;
    expect(checkAddLevel(ws, tenant, 'ORG_REPORTING')).toMatch(/allows 4 hierarchy levels/);
    expect(checkAddLevel(ws, undefined, 'ORG_REPORTING')).toBeNull();
  });

  it('enforces max child nodes and the last-level rule', () => {
    const { ws, tenant, nodes } = smallOrg([{ treeKey: 'ORG_REPORTING', levelNo: 3, maxChildNodes: 2, maxUsersPerNode: null, maxUsersInLevel: null }]);
    expect(checkAddChild(ws, tenant, nodes.area.id)).toMatch(/max 2 child nodes/);
    expect(checkAddChild(ws, tenant, nodes.route1.id)).toMatch(/last level/);
    expect(checkAddChild(ws, tenant, 'nope')).toBe('Parent node not found');
    expect(checkAddChild(ws, tenant, nodes.zone2.id)).toBeNull();
  });

  it('enforces max users per node and per level', () => {
    const { ws, tenant, nodes, people } = smallOrg();
    // Seeded quota: level 4 allows 1 user per node.
    expect(checkAssign(ws, tenant, nodes.route1.id, people.exec2.id)).toMatch(/max 1 person\(s\) per Route node/);
    // Already assigned → no error.
    expect(checkAssign(ws, tenant, nodes.route1.id, people.exec1.id)).toBeNull();
    expect(checkAssign(ws, tenant, 'nope', people.exec1.id)).toBe('Node not found');
    tenant.quotas = [{ treeKey: 'ORG_REPORTING', levelNo: 2, maxUsersInLevel: 1, maxUsersPerNode: null, maxChildNodes: null }];
    expect(checkAssign(ws, tenant, nodes.zone2.id, people.finance.id)).toMatch(/max 1 users at level 2/);
    expect(() => opAssign(ws, { actor: 't', tenant }, { nodeId: nodes.zone2.id, userId: people.finance.id, roleId: 'role_t2', isPrimary: true })).toThrow(/max 1 users/);
  });
});

describe('hierarchy restructure operations', () => {
  it('adds nodes with generated unique codes and rejects duplicate codes', () => {
    const { ws, ctx, nodes } = smallOrg();
    const a = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: nodes.zone2.id, name: 'Area Delhi' });
    const b = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: nodes.zone2.id, name: 'Area Delhi' });
    expect(a.code).toBe('AREA-DELHI');
    expect(b.code).toBe('AREA-DELHI-2');
    expect(a.levelId).toBe(nodes.area.levelId);
    expect(() => opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: nodes.zone2.id, name: 'X', code: 'area-delhi' })).toThrow(/already exists/);
    const root2 = opAddNode(ws, ctx, { tree: 'ORG_REPORTING', parentId: null, name: 'Second root' });
    expect(levelNoOf(ws, root2.levelId)).toBe(1);
    expect(ws.restructureLog[0].op).toBe('ADD_NODE');
  });

  it('renames a level but not to a name already in use', () => {
    const { ws, ctx, nodes } = smallOrg();
    opRenameLevel(ws, ctx, nodes.area.levelId, 'Territory');
    expect(activeLevels(ws, 'ORG_REPORTING')[2].levelName).toBe('Territory');
    expect(() => opRenameLevel(ws, ctx, nodes.area.levelId, 'zone')).toThrow(/already uses/);
    expect(() => opRenameLevel(ws, ctx, 'nope', 'x')).toThrow(/not found/);
  });

  it('updates a node and protects code uniqueness', () => {
    const { ws, ctx, nodes } = smallOrg();
    opUpdateNode(ws, ctx, nodes.area.id, { name: 'Area Pune City' });
    expect(nodeById(ws, nodes.area.id)?.name).toBe('Area Pune City');
    expect(() => opUpdateNode(ws, ctx, nodes.area.id, { code: nodes.zone.code })).toThrow(/already in use/);
    expect(() => opUpdateNode(ws, ctx, 'nope', {})).toThrow(/not found/);
  });

  it('expands the bottom with a new leaf level and one child per leaf', () => {
    const { ws, ctx, nodes } = smallOrg();
    const ev = opAddLevel(ws, ctx, 'ORG_REPORTING', 'Outlet cluster', true);
    expect(activeLevels(ws, 'ORG_REPORTING')).toHaveLength(5);
    expect(childrenOf(ws, nodes.route1.id)).toHaveLength(1);
    expect(ev.affectedNodes).toBe(2);
    expect(ev.configVersion).toBe(ws.configVersion + 1);
  });

  it('inserts a middle level and re-parents children under new middle nodes', () => {
    const { ws, ctx, nodes, people, tenant } = smallOrg();
    tenant.maxHierarchyLevels = 10;
    opInsertLevel(ws, ctx, nodes.zone.levelId, 'Region');
    const names = activeLevels(ws, 'ORG_REPORTING').map((l) => l.levelName);
    expect(names).toEqual(['National', 'Zone', 'Region', 'Area', 'Route']);
    const mid = childrenOf(ws, nodes.zone.id);
    expect(mid).toHaveLength(1);
    expect(nodeById(ws, nodes.area.id)?.parentId).toBe(mid[0].id);
    // The manager chain skips the empty middle node.
    expect(managerChain(ws, people.exec1.id).map((c) => c.node.id)).toEqual([nodes.area.id, nodes.zone.id]);
    expect(() => opInsertLevel(ws, ctx, activeLevels(ws, 'ORG_REPORTING')[4].id, 'X')).toThrow(/Expand bottom/);
    expect(() => opInsertLevel(ws, ctx, 'nope', 'X')).toThrow(/not found/);
  });

  it('re-spaces level orders when there is no gap left', () => {
    const { ws, ctx, nodes } = smallOrg();
    const levels = activeLevels(ws, 'ORG_REPORTING');
    levels[1].levelOrder = 20;
    levels[2].levelOrder = 21;
    opInsertLevel(ws, ctx, nodes.zone.levelId, 'Region');
    expect(activeLevels(ws, 'ORG_REPORTING').map((l) => l.levelName)).toEqual(['National', 'Zone', 'Region', 'Area', 'Route']);
  });

  it('collapses a middle level, promoting children and moving assignees up', () => {
    const { ws, ctx, nodes, people } = smallOrg();
    opCollapseLevel(ws, ctx, nodes.area.levelId, true);
    expect(nodeById(ws, nodes.area.id)?.isActive).toBe(false);
    expect(nodeById(ws, nodes.route1.id)?.parentId).toBe(nodes.zone.id);
    const closed = ws.assignments.find((a) => a.userId === people.am.id && a.nodeId === nodes.area.id);
    expect(closed?.effectiveTo).not.toBeNull();
    expect(
      assignmentsAt(ws, nodes.zone.id)
        .map((a) => a.userId)
        .sort(),
    ).toEqual([people.zm.id, people.am.id].sort());
    expect(activeLevels(ws, 'ORG_REPORTING').map((l) => l.levelName)).toEqual(['National', 'Zone', 'Route']);
  });

  it('refuses to collapse the root or leaf level', () => {
    const { ws, ctx, nodes } = smallOrg();
    expect(() => opCollapseLevel(ws, ctx, nodes.root.levelId, false)).toThrow(/root level/);
    expect(() => opCollapseLevel(ws, ctx, nodes.route1.levelId, false)).toThrow(/leaf level/);
    expect(() => opCollapseLevel(ws, ctx, 'nope', false)).toThrow(/not found/);
  });

  it('removes the leaf level and reassigns people to the parent or a mapping', () => {
    const { ws, ctx, nodes, people } = smallOrg();
    const ev = opRemoveLeafLevel(ws, ctx, nodes.route1.levelId, { [nodes.route2.id]: nodes.zone2.id });
    expect(ev.summary).toMatch(/2 nodes retired, 2 assignments/);
    expect(people.exec1.orgNodeId).toBe(nodes.area.id);
    expect(people.exec2.orgNodeId).toBe(nodes.zone2.id);
    expect(() => opRemoveLeafLevel(ws, ctx, nodes.zone.levelId, null)).toThrow(/Only the current leaf/);
  });

  it('moves a node with cycle, level and same-parent checks', () => {
    const { ws, ctx, nodes } = smallOrg();
    expect(() => opMoveNode(ws, ctx, nodes.zone.id, nodes.route1.id)).toThrow(/Cycle prevented/);
    expect(() => opMoveNode(ws, ctx, nodes.area.id, nodes.root.id)).toThrow(/must sit under/);
    expect(() => opMoveNode(ws, ctx, nodes.area.id, nodes.zone.id)).toThrow(/already under/);
    expect(() => opMoveNode(ws, ctx, 'nope', nodes.zone.id)).toThrow(/not found/);
    const ev = opMoveNode(ws, ctx, nodes.area.id, nodes.zone2.id);
    expect(nodeById(ws, nodes.area.id)?.parentId).toBe(nodes.zone2.id);
    expect(ev.affectedNodes).toBe(3);
    // Closure rows of the moved subtree itself: 3 self rows + 2 area→route rows.
    expect(ev.closureRowsRebuilt).toBe(5);
  });

  it('only deactivates leaf nodes and closes their assignments', () => {
    const { ws, ctx, nodes, people } = smallOrg();
    expect(() => opDeactivateNode(ws, ctx, nodes.area.id)).toThrow(/child nodes first/);
    opDeactivateNode(ws, ctx, nodes.route1.id);
    expect(nodeById(ws, nodes.route1.id)?.isActive).toBe(false);
    expect(assignmentsAt(ws, nodes.route1.id)).toHaveLength(0);
    expect(assignmentsAt(ws, nodes.route1.id, true)[0].userId).toBe(people.exec1.id);
  });

  it('assigns with primary switching, duplicate guard and territory tracking, then ends assignments', () => {
    const { ws, ctx, nodes, terr, people } = smallOrg();
    expect(() => opAssign(ws, ctx, { nodeId: nodes.zone.id, userId: people.zm.id, roleId: 'role_t2', isPrimary: true })).toThrow(/already holds/);
    opAssign(ws, ctx, { nodeId: nodes.zone2.id, userId: people.zm.id, roleId: 'role_t2', isPrimary: true });
    expect(people.zm.orgNodeId).toBe(nodes.zone2.id);
    expect(ws.assignments.filter((a) => a.userId === people.zm.id && a.isPrimary && a.effectiveTo === null)).toHaveLength(1);
    expect(people.zm.history[0]).toMatchObject({ field: 'NODE', from: 'Zone West', to: 'Zone North' });

    const t = opAssign(ws, ctx, { nodeId: terr.state.id, userId: people.exec2.id, roleId: 'role_t5', isPrimary: false });
    expect(people.exec2.territoryNodeIds).toContain(terr.state.id);
    opEndAssignment(ws, ctx, t.id);
    expect(people.exec2.territoryNodeIds).not.toContain(terr.state.id);
    expect(() => opEndAssignment(ws, ctx, t.id)).toThrow(/not active/);

    // Ending the primary reporting assignment promotes the remaining one.
    const primary = ws.assignments.find((a) => a.userId === people.zm.id && a.nodeId === nodes.zone2.id && a.effectiveTo === null)!;
    opEndAssignment(ws, ctx, primary.id);
    expect(people.zm.orgNodeId).toBe(nodes.zone.id);
  });
});
