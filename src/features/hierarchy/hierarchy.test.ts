/**
 * Phase 5 web: pure helpers (closure table under random create / move / drop sequences, restructure parameter
 * validation, quota display, chart layout) and the in-browser mock of PHASE5_CONTRACT through the HTTP client, every
 * answer validated with the screens' own zod schemas.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpClient, createMockServer } from '@/api';
import { setLevelNameResolver, platformErrorView } from '@/features/platform/errors';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installRbacMock, mockRbacState, mockRolesOf } from '@/features/rbac/mock';
import { installPlatformMock, mockPlatformState } from '@/features/platform/mock';
import { BACKDATE_PERMISSION, installHierarchyMock, mockHierarchyState } from './mock';
import { historyText } from './panels';
import { orgDayOf } from '@/lib/time';
import {
  addDays,
  assignmentState,
  buildClosure,
  checkClosure,
  closureForNewNode,
  dropFromClosure,
  dropRefusal,
  keyFromLabel,
  layoutTree,
  moveSubtree,
  quotaPct,
  quotaTone,
  todayIso,
  validateRestructure,
  validOn,
  type ClosureRow,
  type ParentLink,
  type RestructureCtx,
} from './engine';
import {
  assignmentSchema,
  fullTreeSchema,
  historyRowSchema,
  levelSchema,
  levelUpdateResponseSchema,
  nodeDetailSchema,
  nodeSchema,
  previewSchema,
  quotaUsageSchema,
  restructureOperationSchema,
  transferResultSchema,
  treeSchema,
  unplacedSchema,
  type HNode,
  type Level,
} from './schemas';

/* ---------------- pure helpers ---------------- */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

describe('closure table', () => {
  it('build: self rows at depth 0 and one row per ancestor', () => {
    const nodes = [
      { id: 'a', parentId: null },
      { id: 'b', parentId: 'a' },
      { id: 'c', parentId: 'b' },
    ];
    const rows = buildClosure(nodes);
    expect(rows).toHaveLength(6);
    expect(rows).toContainEqual({ ancestorId: 'a', descendantId: 'c', depth: 2 });
    expect(() => buildClosure([{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }])).toThrow(/cycle/);
  });

  it('random create / move / drop sequences keep closure == transitive closure of the parent links', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const r = rng(seed);
      const nodes: ParentLink[] = [{ id: 'n0', parentId: null }];
      let closure: ClosureRow[] = buildClosure(nodes);
      for (let step = 0; step < 60; step++) {
        const roll = r();
        if (roll < 0.55 || nodes.length < 3) {
          const parent = nodes[Math.floor(r() * nodes.length)];
          const id = `n${nodes.length + step * 1000}`;
          nodes.push({ id, parentId: parent.id });
          closure = [...closure, ...closureForNewNode(closure, id, parent.id)];
        } else if (roll < 0.9) {
          const node = nodes[1 + Math.floor(r() * (nodes.length - 1))];
          const target = nodes[Math.floor(r() * nodes.length)];
          const inside = closure.some((x) => x.ancestorId === node.id && x.descendantId === target.id);
          if (inside) {
            expect(() => moveSubtree(closure, node.id, target.id)).toThrow('CYCLE');
            continue;
          }
          closure = moveSubtree(closure, node.id, target.id);
          node.parentId = target.id;
        } else {
          // drop a leaf
          const leaves = nodes.filter((n) => n.parentId && !nodes.some((c) => c.parentId === n.id));
          const leaf = leaves[Math.floor(r() * leaves.length)];
          if (!leaf) continue;
          nodes.splice(nodes.indexOf(leaf), 1);
          closure = dropFromClosure(closure, new Set([leaf.id]));
        }
        const report = checkClosure(closure, nodes);
        expect(report, `seed ${seed} step ${step}`).toEqual({ ok: true, missingRows: 0, extraRows: 0, wrongDepth: 0, orphans: 0 });
      }
    }
  });

  it('integrity check finds missing, extra and wrong-depth rows and orphans', () => {
    const nodes = [
      { id: 'a', parentId: null },
      { id: 'b', parentId: 'a' },
    ];
    const good = buildClosure(nodes);
    expect(checkClosure(good.slice(1), nodes).missingRows).toBe(1);
    expect(checkClosure([...good, { ancestorId: 'b', descendantId: 'a', depth: 1 }], nodes).extraRows).toBe(1);
    expect(checkClosure(good.map((x) => (x.depth === 1 ? { ...x, depth: 3 } : x)), nodes).wrongDepth).toBe(1);
    expect(checkClosure(good, [...nodes, { id: 'z', parentId: 'gone' }]).orphans).toBe(1);
  });
});

describe('dates', () => {
  it('review M3: today is the organization\'s calendar day, not the browser\'s', () => {
    const late = new Date('2026-12-15T20:00:00Z');
    expect(orgDayOf(late, 'Asia/Kolkata')).toBe('2026-12-16');
    expect(orgDayOf(late, 'America/New_York')).toBe('2026-12-15');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('validOn / assignmentState follow effective dates; a row ending before it starts never applied', () => {
    const t = '2026-12-15';
    expect(validOn({ effectiveFrom: '2026-12-01', effectiveTo: null }, t)).toBe(true);
    expect(validOn({ effectiveFrom: '2026-12-16', effectiveTo: null }, t)).toBe(false);
    expect(assignmentState({ effectiveFrom: '2026-12-16', effectiveTo: null }, t)).toBe('FUTURE');
    expect(assignmentState({ effectiveFrom: '2026-12-01', effectiveTo: '2026-12-14' }, t)).toBe('ENDED');
    expect(assignmentState({ effectiveFrom: '2026-12-01', effectiveTo: '2026-12-15' }, t)).toBe('CURRENT');
    expect(assignmentState({ effectiveFrom: '2026-12-15', effectiveTo: '2026-12-14' }, t)).toBe('VOID');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('restructure parameter validation', () => {
  const ctx: RestructureCtx = {
    levels: [
      { id: 'L1', key: 'ZONE', levelOrder: 10, active: true },
      { id: 'L2', key: 'AREA', levelOrder: 20, active: true },
      { id: 'L3', key: 'BEAT', levelOrder: 30, active: true },
    ],
    nodes: [
      { id: 'z1', levelId: 'L1', parentId: null, code: 'Z1', status: 'ACTIVE' },
      { id: 'a1', levelId: 'L2', parentId: 'z1', code: 'A1', status: 'ACTIVE' },
      { id: 'a2', levelId: 'L2', parentId: 'z1', code: 'A2', status: 'ACTIVE' },
      { id: 'b1', levelId: 'L3', parentId: 'a1', code: 'B1', status: 'ACTIVE' },
    ],
  };
  const paths = (issues: { path: string; message: string }[]) => issues.map((i) => `${i.path}:${i.message.split(':')[0]}`);

  it('ADD_BOTTOM_LEVEL needs a new key and an English label', () => {
    expect(validateRestructure({ operation: 'ADD_BOTTOM_LEVEL', level: { key: 'OUTLET', labels: { en: 'Outlet' } }, reason: 'growth' }, ctx)).toEqual([]);
    expect(paths(validateRestructure({ operation: 'ADD_BOTTOM_LEVEL', level: { key: 'AREA', labels: { en: '' } }, reason: '' }, ctx))).toEqual(['reason:Required', 'level.labels.en:Required', 'level.key:DUPLICATE_LEVEL_KEY']);
  });

  it('INSERT_MIDDLE_LEVEL places every child exactly once, one parent per group, no reused codes', () => {
    const ok = { operation: 'INSERT_MIDDLE_LEVEL' as const, aboveLevelId: 'L1', level: { key: 'REGION', labels: { en: 'Region' } }, grouping: [{ newNode: { code: 'R1', name: 'North' }, childNodeIds: ['a1', 'a2'] }], reason: 'x' };
    expect(validateRestructure(ok, ctx)).toEqual([]);
    expect(paths(validateRestructure({ ...ok, grouping: [{ newNode: { code: 'R1', name: 'North' }, childNodeIds: ['a1'] }] }, ctx))).toEqual(['grouping:MISSING_CHILDREN']);
    expect(paths(validateRestructure({ ...ok, grouping: [{ newNode: { code: 'A1', name: 'N' }, childNodeIds: ['a1', 'a2', 'a2'] }] }, ctx))).toEqual([
      'grouping.0.newNode.code:DUPLICATE_CODE',
      'grouping.0.childNodeIds.2:DUPLICATE_CHILD',
    ]);
    expect(paths(validateRestructure({ ...ok, aboveLevelId: 'L3' }, ctx))).toEqual(['aboveLevelId:BOTTOM_LEVEL']);
  });

  it('COLLAPSE_MIDDLE_LEVEL only for a middle level; REMOVE_LEVEL any level but the last one', () => {
    expect(validateRestructure({ operation: 'COLLAPSE_MIDDLE_LEVEL', levelId: 'L2', reason: 'x' }, ctx)).toEqual([]);
    expect(paths(validateRestructure({ operation: 'COLLAPSE_MIDDLE_LEVEL', levelId: 'L1', reason: 'x' }, ctx))).toEqual(['levelId:TOP_LEVEL']);
    expect(paths(validateRestructure({ operation: 'COLLAPSE_MIDDLE_LEVEL', levelId: 'L3', reason: 'x' }, ctx))).toEqual(['levelId:BOTTOM_LEVEL']);
    const reassign = { users: [], customers: 'PARENT', openItems: 'PARENT' as const };
    expect(validateRestructure({ operation: 'REMOVE_LEVEL', levelId: 'L3', reassign, reason: 'x' }, ctx)).toEqual([]);
    expect(validateRestructure({ operation: 'REMOVE_LEVEL', levelId: 'L2', reassign, reason: 'x' }, ctx)).toEqual([]);
    expect(validateRestructure({ operation: 'REMOVE_LEVEL', levelId: 'L1', reassign, reason: 'x' }, ctx)).toEqual([]);
    const single = { ...ctx, levels: ctx.levels.slice(0, 1) };
    expect(paths(validateRestructure({ operation: 'REMOVE_LEVEL', levelId: 'L1', reassign, reason: 'x' }, single))).toEqual(['levelId:LAST_LEVEL']);
    expect(paths(validateRestructure({ operation: 'REMOVE_LEVEL', levelId: 'L3', reassign: { ...reassign, customers: 'NODE:nope' }, reason: 'x' }, ctx))).toEqual(['reassign.customers:Use \'PARENT\' or \'NODE']);
  });

  it('level keys from labels', () => {
    expect(keyFromLabel('Area manager')).toBe('AREA_MANAGER');
    expect(keyFromLabel('1st line')).toBe('L_1ST_LINE');
  });
});

describe('quota display', () => {
  it('tones and percentages', () => {
    expect(quotaTone(3, null)).toBe('none');
    expect(quotaTone(3, 10)).toBe('ok');
    expect(quotaTone(8, 10)).toBe('warn');
    expect(quotaTone(10, 10)).toBe('full');
    expect(quotaTone(11, 10)).toBe('over');
    expect(quotaPct(11, 10)).toBe(100);
    expect(quotaPct(1, 4)).toBe(25);
    expect(quotaPct(0, null)).toBeNull();
  });
});

describe('chart layout', () => {
  it('leaves take slots; a parent sits over its children', () => {
    const l = layoutTree([
      { id: 'r', parentId: null },
      { id: 'a', parentId: 'r' },
      { id: 'b', parentId: 'r' },
      { id: 'a1', parentId: 'a' },
    ]);
    expect(l.get('a1')).toEqual({ x: 0, depth: 2 });
    expect(l.get('b')).toEqual({ x: 1, depth: 1 });
    expect(l.get('r')!.x).toBe(0.5);
  });
});

/* ---------------- the mock through the HTTP client ---------------- */
const server = createMockServer();
const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
let caller = { tenantId: 'ten_nova', userId: '' };
const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
installRbacMock(server, auth, { persist: false });
installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId }, { persist: false });
installHierarchyMock(server, auth, { persist: false });

async function fail(p: Promise<unknown>): Promise<{ code: string; status: number; details?: unknown }> {
  try {
    await p;
  } catch (e) {
    return e as { code: string; status: number; details?: unknown };
  }
  throw new Error('expected the request to fail');
}
const getAs = async <T>(path: string, schema: z.ZodType<T>, query?: Record<string, string>) => schema.parse((await api.get(path, query ? { query } : undefined)).data);
const postAs = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.post(path, body)).data);
const patchAs = async <T>(path: string, body: unknown, schema: z.ZodType<T>) => schema.parse((await api.patch(path, body)).data);
const R = 'unit test reason';
const H = '/admin/hierarchy';

let levels: Level[] = [];
const top = async () => getAs(`${H}/trees/ORG_REPORTING/nodes`, z.array(nodeSchema), { root: 'true' });
const kids = async (id: string) => getAs(`${H}/trees/ORG_REPORTING/nodes`, z.array(nodeSchema), { parentId: id });

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
  const ws = getWs('ten_nova');
  caller = { tenantId: 'ten_nova', userId: ws.employees.find((e) => e.roleIds.includes('role_org_admin'))!.id };
});
beforeEach(async () => {
  // A fresh tree per test (the platform / RBAC state is shared and only read).
  mockHierarchyState().tenants = {};
  void mockRbacState;
  void mockPlatformState;
  levels = (await getAs(`${H}/trees/ORG_REPORTING/levels`, z.array(levelSchema))).filter((l) => l.active);
});

describe('hierarchy mock: trees, nodes, closure', () => {
  it('trees, levels, top nodes, node detail with breadcrumb, descendants and full tree match the schemas', async () => {
    const trees = await getAs(`${H}/trees`, z.array(treeSchema));
    expect(trees.map((t) => t.key)).toEqual(['ORG_REPORTING', 'TERRITORY']);
    expect(levels.length).toBeGreaterThanOrEqual(3);
    const roots = await top();
    expect(roots.length).toBeGreaterThan(0);
    const child = (await kids(roots[0].id))[0];
    const grand = (await kids(child.id))[0];
    const d = await getAs(`${H}/nodes/${grand.id}`, nodeDetailSchema);
    expect(d.breadcrumb.map((b) => b.id)).toEqual([roots[0].id, child.id]);
    const desc = await getAs(`${H}/nodes/${roots[0].id}/descendants`, z.array(nodeSchema), { depth: '1' });
    expect(desc.every((x) => x.depth === 1)).toBe(true);
    const full = await getAs(`${H}/trees/ORG_REPORTING/full`, fullTreeSchema);
    expect(full.nodes.length).toBeGreaterThan(desc.length);
    const integrity = (await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, {})).data;
    expect(integrity).toMatchObject({ ok: true });
  });

  it('add a node on the next level, duplicate code refused, a bottom-level parent refused', async () => {
    const root = (await top())[0];
    const n = await postAs(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-1', name: 'Unit test area', reason: R }, nodeDetailSchema);
    expect(n.levelId).toBe(levels[1].id);
    expect(n.breadcrumb.map((b) => b.id)).toEqual([root.id]);
    expect(await fail(api.post(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'ut-1', name: 'x', reason: R }))).toMatchObject({ code: 'DUPLICATE', status: 409 });
    const leaf = (await getAs(`${H}/trees/ORG_REPORTING/nodes`, z.array(nodeSchema), { levelId: levels[levels.length - 1].id }))[0];
    const e = await fail(api.post(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: leaf.id, code: 'UT-2', name: 'x', reason: R }));
    expect(e).toMatchObject({ code: 'CONFLICT', status: 409, details: { reason: 'NO_LEVEL_BELOW' } });
    expect(await fail(api.post(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-3', name: 'x' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('review L3: delete an empty leaf only; same parent and a non-top node to the top refused; integrity repair rebuilds', async () => {
    const root = (await top())[0];
    const leaf = await postAs(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-DEL', name: 'Delete me', reason: R }, nodeDetailSchema);
    const area = (await kids(root.id)).find((n) => n.assignmentCount + n.childCount > 0)!;
    const busy = await getAs(`${H}/nodes/${area.id}`, nodeDetailSchema);
    expect(await fail(api.delete(`${H}/nodes/${busy.id}`, { body: { reason: R, version: busy.version } }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'NODE_NOT_EMPTY' } });
    expect((await api.delete(`${H}/nodes/${leaf.id}`, { body: { reason: R, version: leaf.version } })).data).toEqual({ id: leaf.id, deleted: true });
    expect(await fail(api.get(`${H}/nodes/${leaf.id}`))).toMatchObject({ code: 'NOT_FOUND' });
    // move: the same parent (SAME_PARENT), the top for a node below the top level (LEVEL_MISMATCH)
    expect(await fail(api.post(`${H}/nodes/${busy.id}/move`, { newParentId: root.id, reason: R, version: busy.version }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ reason: 'SAME_PARENT' }] });
    expect(await fail(api.post(`${H}/nodes/${busy.id}/move`, { newParentId: null, reason: R, version: busy.version }))).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'LEVEL_MISMATCH' } });
    // a broken closure is found and rebuilt
    const st = mockHierarchyState().tenants[caller.tenantId];
    const saved = st.closure;
    const before = st.closure.length;
    st.closure = st.closure.filter((r) => !(r.descendantId === busy.id && r.depth === 1));
    expect((await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, {})).data).toMatchObject({ ok: false, missingRows: 1, repaired: false });
    expect(await fail(api.post(`${H}/trees/ORG_REPORTING/integrity-check`, { repair: true }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, { repair: true, reason: R })).data).toMatchObject({ ok: false, repaired: true });
    expect(st.closure.length).toBe(before);
    expect((await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, {})).data).toMatchObject({ ok: true });
    st.closure = saved; // same rows, original order (the mock lists children in closure order)
  });

  it('move: same-level parent only, never below itself, version checked, closure stays intact', async () => {
    const roots = await top();
    const areas = await kids(roots[0].id);
    const [a, b] = areas;
    const sub = (await kids(a.id))[0];
    expect(await fail(api.post(`${H}/nodes/${a.id}/move`, { newParentId: sub.id, reason: R, version: a.version }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await fail(api.post(`${H}/nodes/${sub.id}/move`, { newParentId: b.id, reason: R, version: 999 }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT' } });
    expect(await fail(api.post(`${H}/nodes/${sub.id}/move`, { newParentId: roots[0].id, reason: R, version: sub.version }))).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'LEVEL_MISMATCH' } });
    const moved = await postAs(`${H}/nodes/${sub.id}/move`, { newParentId: b.id, reason: R, version: sub.version }, nodeDetailSchema);
    expect(moved.parentId).toBe(b.id);
    expect((await kids(b.id)).some((x) => x.id === sub.id)).toBe(true);
    expect((await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, {})).data).toMatchObject({ ok: true });
  });

  it('node quota: maxChildNodes → 409 QUOTA_EXCEEDED with the quota details (explained by the error view)', async () => {
    const root = (await top())[0];
    const children = (await kids(root.id)).length;
    mockPlatformState().quotas['ten_nova'] = [{ treeKey: 'ORG_REPORTING', levelOrder: 1, levelName: null, maxUsersInLevel: null, maxUsersPerNode: null, maxChildNodes: children }];
    try {
      const e = await fail(api.post(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-Q', name: 'Too many', reason: R }));
      expect(e).toMatchObject({ code: 'QUOTA_EXCEEDED', status: 409, details: { quota: 'maxChildNodes', limit: children, current: children + 1, treeKey: 'ORG_REPORTING', nodeId: root.id } });
      expect(platformErrorView(e).message).toMatch(new RegExp(`${children}`));
      // review M13: the organization's level label (by levelId), once the level is known on the page
      const lv = levels.find((l) => l.id === root.levelId)!;
      setLevelNameResolver((id) => (id === lv.id ? 'Zone (tenant label)' : undefined));
      try {
        expect(platformErrorView(e).message).toContain('Zone (tenant label)');
      } finally {
        setLevelNameResolver(() => undefined);
      }
      const usage = await getAs(`${H}/quotas/usage`, quotaUsageSchema);
      expect(usage.trees[0].levels[0]).toMatchObject({ maxChildNodes: children, widestNode: { children } });
    } finally {
      mockPlatformState().quotas['ten_nova'] = [];
    }
  });
});

describe('hierarchy mock: assignments', () => {
  it('assign with a future start, end it, transfer; back-dating needs the permission; unplaced list', async () => {
    const unplaced = await getAs(`${H}/unplaced`, z.array(unplacedSchema));
    const root = (await top())[0];
    const area = (await kids(root.id))[0];
    const someone = unplaced[0] ?? null;
    const users = (await api.get('/admin/users', { query: { pageSize: 100 } })).data as { id: string; status: string }[];
    const userId = someone?.userId ?? users.find((u) => u.status === 'ACTIVE' && u.id !== caller.userId)!.id;
    const tomorrow = addDays(todayIso(), 1);
    // back-dating is refused without org.hierarchy.backdate (the Org Admin template has it: take it away for the check)
    const adminRole = mockRbacState().tenants[caller.tenantId].roles.find((r) => r.key === 'ORG_ADMIN')!;
    const keys = adminRole.permissionKeys;
    expect(keys).toContain(BACKDATE_PERMISSION);
    adminRole.permissionKeys = keys.filter((k) => k !== BACKDATE_PERMISSION);
    try {
      expect(await fail(api.post(`${H}/assignments`, { nodeId: area.id, userId, isPrimary: false, effectiveFrom: addDays(todayIso(), -3), reason: R }))).toMatchObject({
        code: 'FORBIDDEN',
        details: { permission: 'org.hierarchy.backdate' },
      });
    } finally {
      adminRole.permissionKeys = keys;
    }
    // review M11: the role of a position must be one the person holds
    const notHeld = mockRbacState().tenants[caller.tenantId].roles.find((r) => !r.deleted && !mockRolesOf(caller.tenantId, userId).some((x) => x.id === r.id))!;
    expect(await fail(api.post(`${H}/assignments`, { nodeId: area.id, userId, roleId: notHeld.id, isPrimary: false, effectiveFrom: tomorrow, reason: R }))).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: 'roleId', reason: 'ROLE_NOT_HELD' }],
    });
    const a = await postAs(`${H}/assignments`, { nodeId: area.id, userId, isPrimary: false, effectiveFrom: tomorrow, reason: R }, assignmentSchema);
    expect(a.effectiveFrom).toBe(tomorrow);
    expect(await fail(api.post(`${H}/assignments`, { nodeId: area.id, userId, isPrimary: false, effectiveFrom: tomorrow, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'ALREADY_ON_NODE' } });
    const ended = await postAs(`${H}/assignments/${a.id}/end`, { effectiveTo: addDays(tomorrow, 10), reason: R, version: a.version }, assignmentSchema);
    expect(ended.effectiveTo).toBe(addDays(tomorrow, 10));
    // a transfer starts after the last closed row
    const t = await postAs(`${H}/users/${userId}/transfer`, { treeKey: 'ORG_REPORTING', toNodeId: area.id, effectiveFrom: addDays(tomorrow, 11), reason: R }, transferResultSchema);
    expect(t.opened).toMatchObject({ isPrimary: true, effectiveFrom: addDays(tomorrow, 11) });
    const history = await getAs(`${H}/users/${userId}/assignments`, z.array(assignmentSchema));
    expect(history.length).toBeGreaterThanOrEqual(2);
    const h = await getAs(`${H}/trees/ORG_REPORTING/history`, z.array(historyRowSchema));
    expect(h[0].action).toBe('assignment.transferred');
  });

  it('PATCH reportsToUserId is refused once the tree exists (derived line)', async () => {
    const users = (await api.get('/admin/users', { query: { pageSize: 5 } })).data as { id: string }[];
    const u = (await api.get(`/admin/users/${users[1].id}`)).data as { version: number };
    const e = await fail(api.patch(`/admin/users/${users[1].id}`, { reportsToUserId: null, reason: R, version: u.version }));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'reportsToUserId', reason: 'READ_ONLY_FIELD' }] });
    expect(platformErrorView(e).message).toMatch(/hierarchy/i);
  });
});

describe('hierarchy mock: restructure preview → apply', () => {
  const preview = (body: object) => postAs(`${H}/trees/ORG_REPORTING/restructure/preview`, body, previewSchema);
  const apply = (body: object) => postAs(`${H}/trees/ORG_REPORTING/restructure/apply`, body, restructureOperationSchema);

  it('ADD_BOTTOM_LEVEL: preview counts, apply, history; a second apply with the same token is stale', async () => {
    const body = { operation: 'ADD_BOTTOM_LEVEL', level: { key: 'OUTLET_CLUSTER', labels: { en: 'Outlet cluster' } }, reason: R };
    const p = await preview(body);
    expect(p.impact).toMatchObject({ nodesCreated: 0, nodesRemoved: 0, quotaViolations: [] });
    expect(p.diff.levelsAfter.length).toBe(p.diff.levelsBefore.length + 1);
    const op = await apply({ ...body, previewToken: p.previewToken });
    expect(op).toMatchObject({ operation: 'ADD_BOTTOM_LEVEL', status: 'APPLIED' });
    expect(await getAs(`${H}/restructure-operations/${op.id}`, restructureOperationSchema)).toMatchObject({ id: op.id });
    expect(await fail(apply({ ...body, previewToken: p.previewToken }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'STALE_PREVIEW' } });
  });

  it('a change after the preview makes it stale (409 STALE_PREVIEW)', async () => {
    const body = { operation: 'ADD_BOTTOM_LEVEL', level: { key: 'POCKET', labels: { en: 'Pocket' } }, reason: R };
    const p = await preview(body);
    const root = (await top())[0];
    await postAs(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-S', name: 'Stale maker', reason: R }, nodeDetailSchema);
    const e = await fail(apply({ ...body, previewToken: p.previewToken }));
    expect(e).toMatchObject({ code: 'CONFLICT', details: { reason: 'STALE_PREVIEW' } });
    expect(platformErrorView(e).message).toMatch(/preview/i);
    // the body must be what was previewed
    const p2 = await preview(body);
    expect(await fail(apply({ ...body, level: { key: 'OTHER', labels: { en: 'Other' } }, previewToken: p2.previewToken }))).toMatchObject({ details: { reason: 'STALE_PREVIEW' } });
  });

  it('review H3: the token is not bound to the reason — the reviewed preview applies with the person\'s own reason', async () => {
    const body = { operation: 'ADD_BOTTOM_LEVEL', level: { key: 'REASONLESS', labels: { en: 'Reasonless' } }, reason: 'neutral preview reason' };
    const p = await preview(body);
    const op = await apply({ ...body, reason: 'the reason the person typed', previewToken: p.previewToken });
    expect(op).toMatchObject({ status: 'APPLIED', reason: 'the reason the person typed' });
  });

  it('INSERT_MIDDLE_LEVEL groups the children of one upper node; the as-of view before keeps the old structure', async () => {
    const root = (await top())[0];
    const areas = (await getAs(`${H}/trees/ORG_REPORTING/nodes`, z.array(nodeSchema), { levelId: levels[1].id })).filter((n) => n.status === 'ACTIVE');
    const grouping = Object.values(
      areas.reduce<Record<string, HNode[]>>((m, a) => ({ ...m, [a.parentId!]: [...(m[a.parentId!] ?? []), a] }), {}),
    ).map((list, i) => ({ newNode: { code: `UT-R${i}`, name: `Region ${i}` }, childNodeIds: list.map((x) => x.id) }));
    const body = { operation: 'INSERT_MIDDLE_LEVEL', aboveLevelId: levels[0].id, level: { key: 'UT_REGION', labels: { en: 'Region' } }, grouping, reason: R };
    const p = await preview(body);
    expect(p.impact.nodesCreated).toBe(grouping.length);
    expect(p.impact.nodesMoved).toBe(areas.length);
    await apply({ ...body, previewToken: p.previewToken });
    const now = await kids(root.id);
    expect(now.every((n) => n.code.startsWith('UT-R'))).toBe(true);
    const yesterday = addDays(todayIso(), -1);
    const before = await getAs(`${H}/trees/ORG_REPORTING/full`, fullTreeSchema, { asOf: yesterday });
    expect(before.nodes.some((n) => n.code.startsWith('UT-R'))).toBe(false);
    expect(before.levels.filter((l) => l.active).length).toBe(levels.length);
    expect((await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, {})).data).toMatchObject({ ok: true });
  });

  it('COLLAPSE_MIDDLE_LEVEL promotes children and moves people up; REMOVE_LEVEL on the bottom level', async () => {
    const middle = levels[1];
    const p = await preview({ operation: 'COLLAPSE_MIDDLE_LEVEL', levelId: middle.id, reason: R });
    expect(p.impact.nodesRemoved).toBeGreaterThan(0);
    expect(p.impact.warnings).toEqual([]);
    await apply({ operation: 'COLLAPSE_MIDDLE_LEVEL', levelId: middle.id, reason: R, previewToken: p.previewToken });
    const after = (await getAs(`${H}/trees/ORG_REPORTING/levels`, z.array(levelSchema))).filter((l) => l.active);
    expect(after.map((l) => l.id)).not.toContain(middle.id);
    const bottom = after[after.length - 1];
    const body = { operation: 'REMOVE_LEVEL', levelId: bottom.id, reassign: { users: [], customers: 'PARENT', openItems: 'PARENT' }, reason: R };
    const p2 = await preview(body);
    // §11.7.6: CUSTOMERS_MOVED only on the TERRITORY tree when customers / beats sit on the removed nodes.
    expect(p2.impact.warnings.map((w) => w.code)).toEqual([]);
    expect(p2.diff.truncated).toBe(false);
    await apply({ ...body, previewToken: p2.previewToken });
    expect((await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, {})).data).toMatchObject({ ok: true, repaired: false });
  });

  it('REMOVE_LEVEL of a middle level: people need explicit targets (REASSIGNMENT_REQUIRED), children move up', async () => {
    const middle = levels[1];
    const base = { operation: 'REMOVE_LEVEL', levelId: middle.id, reassign: { users: [] as { userId: string; toNodeId: string }[], customers: 'PARENT', openItems: 'PARENT' }, reason: R };
    const e = await fail(preview(base));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'reassign.users' }] });
    const userIds = (e.details as { userIds: string[] }[])[0].userIds;
    expect(userIds.length).toBeGreaterThan(0);
    // names of the same people (review M8), in the same order
    const names = (e.details as { names: { userId: string; name: string }[] }[])[0].names;
    expect(names.map((n) => n.userId)).toEqual(userIds);
    expect(names.every((n) => n.name.length > 0)).toBe(true);
    const root = (await top())[0];
    const body = { ...base, reassign: { ...base.reassign, users: userIds.map((userId) => ({ userId, toNodeId: root.id })) } };
    const p = await preview(body);
    expect(p.impact.nodesMoved).toBeGreaterThan(0);
    await apply({ ...body, previewToken: p.previewToken });
    expect((await api.post(`${H}/trees/ORG_REPORTING/integrity-check`, {})).data).toMatchObject({ ok: true });
  });

  it('apply without a preview token → 400; a scoped manager may not restructure (SCOPE_TOO_NARROW)', async () => {
    const body = { operation: 'ADD_BOTTOM_LEVEL', level: { key: 'NO_TOKEN', labels: { en: 'No token' } }, reason: R };
    expect(await fail(apply(body))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'previewToken' }] });
    expect(await fail(preview({ ...body, effectiveFrom: '2199-01-01' }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'effectiveFrom', reason: 'FUTURE_RESTRUCTURE_NOT_SUPPORTED' }] });
  });

  it('a restructure over the plan level limit → 409 HIERARCHY_LIMIT_EXCEEDED; invalid params → 400 with paths', async () => {
    const e400 = await fail(preview({ operation: 'COLLAPSE_MIDDLE_LEVEL', levelId: levels[0].id, reason: R }));
    expect(e400).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'levelId', message: 'TOP_LEVEL' }] });
    const plat = mockPlatformState();
    const before = plat.overrides['ten_nova'];
    plat.overrides['ten_nova'] = [...(before ?? []), { featureKey: 'max_hierarchy_levels', enabled: null, limitValue: levels.length, unlimited: false, reason: 'test', updatedAt: new Date().toISOString() }];
    try {
      const e = await fail(preview({ operation: 'ADD_BOTTOM_LEVEL', level: { key: 'TOO_DEEP', labels: { en: 'Too deep' } }, reason: R }));
      expect(e).toMatchObject({ code: 'HIERARCHY_LIMIT_EXCEEDED', details: { limit: levels.length, current: levels.length + 1 } });
    } finally {
      plat.overrides['ten_nova'] = before;
    }
  });
});

describe('level settings', () => {
  it('rename + publish directReportLimit; a draft under current usage shows the violation, publishing it → QUOTA_EXCEEDED', async () => {
    const l = levels[0];
    const saved = await patchAs(`${H}/trees/ORG_REPORTING/levels/${l.id}`, { labels: { en: 'Zone (renamed)' }, settings: { directReportLimit: 500 }, publish: true, reason: R, version: l.version }, levelUpdateResponseSchema);
    expect(saved).toMatchObject({ labels: { en: 'Zone (renamed)' }, settings: { directReportLimit: 500 }, draftSettings: null, position: 1, version: l.version + 1 });
    const draft = await patchAs(`${H}/trees/ORG_REPORTING/levels/${l.id}`, { settings: { directReportLimit: 1 }, reason: R, version: saved.version }, levelUpdateResponseSchema);
    expect(draft.settings.directReportLimit).toBe(500);
    expect(draft.draftSettings).toMatchObject({ directReportLimit: 1 });
    expect(draft.preview?.violations[0]).toMatchObject({ quota: 'directReportLimit', limit: 1 });
    const e = await fail(api.patch(`${H}/trees/ORG_REPORTING/levels/${l.id}`, { publish: true, reason: R, version: draft.version }));
    expect(e).toMatchObject({ code: 'QUOTA_EXCEEDED', details: { quota: 'directReportLimit', limit: 1 } });
  });

  it('every HierarchyLevelSettings field drafts with a preview, discardDraft drops it; unknown keys and bad values → 400', async () => {
    const url = (id: string) => `${H}/trees/ORG_REPORTING/levels/${id}`;
    const l = (await getAs(`${H}/trees/ORG_REPORTING/levels`, z.array(levelSchema))).find((x) => x.active && x.id === levels[1].id)!;
    const settings = { visibility: 'SUBTREE', defaultRoleTemplateKeys: ['AREA_MANAGER'], effectiveFrom: addDays(todayIso(), 3), allowSkipLevels: true, planningResponsibility: true };
    const d = await patchAs(url(l.id), { settings, reason: R, version: l.version }, levelUpdateResponseSchema);
    expect(d.draftSettings).toMatchObject(settings);
    expect(d.settings).toEqual(l.settings);
    expect(d.preview).toMatchObject({ violations: [], nodesAffected: l.nodeCount, usersAffected: l.userCount });
    // GET shows the waiting draft; discarding it leaves the live settings untouched.
    const again = (await getAs(`${H}/trees/ORG_REPORTING/levels`, z.array(levelSchema))).find((x) => x.id === l.id)!;
    expect(again.draftSettings).toMatchObject(settings);
    const gone = await patchAs(url(l.id), { discardDraft: true, reason: R, version: d.version }, levelUpdateResponseSchema);
    expect(gone).toMatchObject({ draftSettings: null, preview: null, settings: l.settings });
    expect(await fail(api.patch(url(l.id), { publish: true, reason: R, version: gone.version }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'publish' }] });
    for (const bad of [{ typo: true }, { effectiveFrom: '2026-02-31' }, { visibility: 'x'.repeat(65) }, { defaultRoleTemplateKeys: [''] }, { allowSkipLevels: 'yes' }])
      expect(await fail(api.patch(url(l.id), { settings: bad, reason: R, version: gone.version })), JSON.stringify(bad)).toMatchObject({ code: 'VALIDATION_FAILED' });
    // labels merge (a partial update keeps the other languages)
    const renamed = await patchAs(url(l.id), { labels: { en: 'Renamed' }, reason: R, version: gone.version }, levelUpdateResponseSchema);
    expect(renamed.labels.en).toBe('Renamed');
  });

  it('active: a level with nodes → 409 LEVEL_IN_USE (explained); an empty level deactivates and activates again', async () => {
    const url = (id: string) => `${H}/trees/ORG_REPORTING/levels/${id}`;
    const busy = levels[0];
    const e = await fail(api.patch(url(busy.id), { active: false, reason: R, version: (await getAs(`${H}/trees/ORG_REPORTING/levels`, z.array(levelSchema))).find((x) => x.id === busy.id)!.version }));
    expect(e).toMatchObject({ code: 'CONFLICT', status: 409, details: { reason: 'LEVEL_IN_USE' } });
    expect(platformErrorView(e).message).toMatch(/Nodes still sit on this level/);
    const added = await postAs(`${H}/trees/ORG_REPORTING/levels`, { key: 'UT_EMPTY', labels: { en: 'Empty level' }, reason: R }, levelSchema);
    const off = await patchAs(url(added.id), { active: false, reason: R, version: added.version }, levelUpdateResponseSchema);
    expect(off).toMatchObject({ active: false, position: 0 });
    const list = await getAs(`${H}/trees/ORG_REPORTING/levels`, z.array(levelSchema));
    expect(list.find((x) => x.id === added.id)?.active).toBe(false);
    const on = await patchAs(url(added.id), { active: true, reason: R, version: off.version }, levelUpdateResponseSchema);
    expect(on.active).toBe(true);
    expect(await fail(api.patch(url(added.id), { active: 'no', reason: R, version: on.version }))).toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('§11.2 tree gates (review M2)', () => {
  it('territory.node.* open only the TERRITORY tree (gate rows from the server seed); the reporting tree stays closed', async () => {
    const role = (await api.post<{ id: string; version: number; calculatedChannel: string }>('/admin/roles', { key: 'UNIT_TERR', name: 'Unit territory', dataScope: 'ORG', permissionKeys: ['portal.org.access', 'territory.node.view', 'territory.node.manage'], reason: R })).data;
    const on = (await api.post<{ id: string }>(`/admin/roles/${role.id}/confirm-channel`, { channel: role.calculatedChannel, reason: R, version: role.version })).data;
    const ws = getWs('ten_nova');
    const who = ws.employees.filter((e) => e.id !== caller.userId && e.status === 'ACTIVE').slice(-1)[0];
    const u = (await api.get<{ version: number }>(`/admin/users/${who.id}`)).data;
    await api.put(`/admin/users/${who.id}/roles`, { roleIds: [on.id], reason: R, version: u.version });
    const terrRoot = (await getAs(`${H}/trees/TERRITORY/nodes`, z.array(nodeSchema), { root: 'true' }))[0];
    const orgRoot = (await top())[0];
    const saved = caller;
    caller = { tenantId: 'ten_nova', userId: who.id };
    try {
      expect((await getAs(`${H}/trees`, z.array(treeSchema))).map((t) => t.key)).toEqual(['TERRITORY']);
      expect((await getAs(`${H}/trees/TERRITORY/levels`, z.array(levelSchema))).length).toBeGreaterThan(0);
      expect(await fail(api.get(`${H}/trees/ORG_REPORTING/levels`))).toMatchObject({ code: 'FORBIDDEN', status: 403, details: { permission: 'hierarchy.node.view' } });
      expect(await fail(api.get(`${H}/nodes/${orgRoot.id}`))).toMatchObject({ code: 'NOT_FOUND' });
      expect((await getAs(`${H}/nodes/${terrRoot.id}`, nodeDetailSchema)).id).toBe(terrRoot.id);
      const quota = (await api.get<{ trees: { treeKey: string }[] }>(`${H}/quotas/usage`)).data;
      expect(quota.trees.map((t) => t.treeKey)).toEqual(['TERRITORY']);
      // territory.node.manage writes the territory tree, never the reporting one
      const n = await postAs(`${H}/nodes`, { treeKey: 'TERRITORY', parentId: terrRoot.id, code: 'UT-T1', name: 'Gate node', reason: R }, nodeDetailSchema);
      expect(n.treeKey).toBe('TERRITORY');
      expect(await fail(api.post(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: orgRoot.id, code: 'UT-T2', name: 'x', reason: R }))).toMatchObject({ code: 'FORBIDDEN' });
    } finally {
      caller = saved;
    }
  });
});

describe('drag-and-drop move rule', () => {
  const levelsMap = new Map([
    ['L1', { position: 1, settings: {} }],
    ['L2', { position: 2, settings: {} }],
    ['L3', { position: 3, settings: {} }],
    ['L4', { position: 4, settings: { allowSkipLevels: true } }],
  ]);
  const nodes: Record<string, { id: string; parentId: string | null; levelId: string; status: string }> = {
    r: { id: 'r', parentId: null, levelId: 'L1', status: 'ACTIVE' },
    a: { id: 'a', parentId: 'r', levelId: 'L2', status: 'ACTIVE' },
    b: { id: 'b', parentId: 'r', levelId: 'L2', status: 'ACTIVE' },
    off: { id: 'off', parentId: 'r', levelId: 'L2', status: 'INACTIVE' },
    a1: { id: 'a1', parentId: 'a', levelId: 'L3', status: 'ACTIVE' },
    b1: { id: 'b1', parentId: 'b', levelId: 'L3', status: 'ACTIVE' },
    x: { id: 'x', parentId: 'a1', levelId: 'L4', status: 'ACTIVE' },
  };
  const check = (d: string, t: string, canManage = true) => dropRefusal({ dragged: nodes[d], target: nodes[t], parentOf: (id) => nodes[id]?.parentId, levels: levelsMap, canManage });
  it('valid drops and each refusal', () => {
    expect(check('a1', 'b')).toBeNull();
    expect(check('a1', 'b', false)).toBe('noPermission');
    expect(check('a1', 'a1')).toBe('self');
    expect(check('r', 'a')).toBe('topLevel');
    expect(check('a', 'a1')).toBe('descendant');
    expect(check('a', 'x')).toBe('descendant');
    expect(check('a1', 'a')).toBe('sameParent');
    expect(check('a1', 'r')).toBe('wrongLevel');
    expect(check('b1', 'a1')).toBe('wrongLevel');
    expect(check('a1', 'off')).toBe('inactiveTarget');
    // allowSkipLevels on the dragged node's level: any level above is accepted
    expect(check('x', 'b1')).toBeNull();
    expect(check('x', 'b')).toBeNull();
  });
});

describe('review-fix contract (PHASE5_CONTRACT §11.1)', () => {
  const preview = (body: object) => postAs(`${H}/trees/ORG_REPORTING/restructure/preview`, body, previewSchema);
  const apply = (body: object) => postAs(`${H}/trees/ORG_REPORTING/restructure/apply`, body, restructureOperationSchema);

  it('POST /nodes needs a reason; unknown / other-tree parents are 404; dates must be real calendar days', async () => {
    const root = (await top())[0];
    expect(await fail(api.post(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-NR', name: 'No reason' }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'reason' }] });
    expect(await fail(api.post(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: '7f1c2c50-6f0b-4d3e-9a39-2f0b6f0a1c11', code: 'UT-NP', name: 'x', reason: R }))).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(await fail(api.post(`${H}/nodes`, { treeKey: 'TERRITORY', parentId: root.id, code: 'UT-OT', name: 'x', reason: R }))).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    expect(await fail(api.get(`${H}/nodes/${root.id}/assignments`, { query: { asOf: '2026-02-31' } }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'asOf' }] });
  });

  it('descendants are keyset-paged: following nextCursor returns the whole ordered list once; a bad cursor is 400', async () => {
    const root = (await top())[0];
    const all = await api.get(`${H}/nodes/${root.id}/descendants`);
    expect(all.pagination).toMatchObject({ hasMore: false, nextCursor: null });
    const ids = (all.data as HNode[]).map((n) => n.id);
    expect(ids.length).toBeGreaterThan(2);
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { items: HNode[]; nextCursor: string | null } = await api.getPage<HNode>(`${H}/nodes/${root.id}/descendants`, { cursor, limit: 2 });
      paged.push(...page.items.map((n) => n.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged).toEqual(ids);
    const depths = (all.data as HNode[]).map((n) => n.depth!);
    expect([...depths].sort((a, b) => a - b)).toEqual(depths);
    expect(await fail(api.get(`${H}/nodes/${root.id}/descendants`, { query: { cursor: 'nonsense' } }))).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'cursor' }] });
    expect(await fail(api.get(`${H}/nodes/${root.id}/descendants`, { query: { limit: '5001' } }))).toMatchObject({ details: [{ path: 'limit' }] });
  });

  it('history rows carry action + params (rendered with i18n); a restructure is `restructured` with params.operation', async () => {
    const root = (await top())[0];
    await postAs(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-H', name: 'History node', reason: R }, nodeDetailSchema);
    const body = { operation: 'ADD_BOTTOM_LEVEL', level: { key: 'UT_HIST', labels: { en: 'Kiosk' } }, reason: R };
    const p = await preview(body);
    await apply({ ...body, previewToken: p.previewToken });
    const [rs, created] = await getAs(`${H}/trees/ORG_REPORTING/history`, z.array(historyRowSchema));
    expect(created).toMatchObject({ action: 'node.created', params: { code: 'UT-H', name: 'History node', parentId: root.id } });
    expect(historyText(created)).toBe('Node added · History node');
    expect(rs).toMatchObject({ action: 'restructured', params: { operation: 'ADD_BOTTOM_LEVEL', levelKey: 'UT_HIST' } });
    expect(historyText(rs)).toBe('Restructure: level added at the bottom · Kiosk');
    expect(historyText({ action: 'something.new', params: {}, summary: 'English fallback' })).toBe('English fallback');
  });

  it('future-dated restructures are refused; previews are bound to the actor; apply without a token says PREVIEW_REQUIRED', async () => {
    const body = { operation: 'ADD_BOTTOM_LEVEL', level: { key: 'UT_FUT', labels: { en: 'Future' } }, reason: R };
    const e = await fail(api.post(`${H}/trees/ORG_REPORTING/restructure/preview`, { ...body, effectiveFrom: addDays(todayIso(), 2) }));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'effectiveFrom', reason: 'FUTURE_RESTRUCTURE_NOT_SUPPORTED' }] });
    expect(platformErrorView(e).message).toMatch(/today/);
    expect(await fail(api.post(`${H}/trees/ORG_REPORTING/restructure/apply`, body))).toMatchObject({ details: [{ path: 'previewToken', reason: 'PREVIEW_REQUIRED' }] });
    const p = await preview(body);
    const me = caller.userId;
    const other = getWs('ten_nova').employees.find((x) => x.id !== me && x.roleIds.includes('role_org_admin'));
    if (other) {
      caller = { ...caller, userId: other.id };
      try {
        expect(await fail(apply({ ...body, previewToken: p.previewToken }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'STALE_PREVIEW' } });
      } finally {
        caller = { ...caller, userId: me };
      }
    }
    await apply({ ...body, previewToken: p.previewToken });
  });

  it('a placement never starts before its node existed (BEFORE_NODE_EXISTED); transfer to the same node is ALREADY_ON_NODE', async () => {
    const root = (await top())[0];
    const fresh = await postAs(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-NEW', name: 'Brand new', reason: R }, nodeDetailSchema);
    const unplaced = (await api.get(`${H}/unplaced`, { query: { pageSize: 50 } })).data as { userId: string; status: string }[];
    const u = unplaced.find((x) => x.status === 'ACTIVE' && x.userId !== caller.userId);
    expect(u).toBeTruthy();
    if (!u) return;
    const e = await fail(api.post(`${H}/users/${u.userId}/transfer`, { treeKey: 'ORG_REPORTING', toNodeId: fresh.id, effectiveFrom: addDays(todayIso(), -2), reason: R }));
    expect(e).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'effectiveFrom', reason: 'BEFORE_NODE_EXISTED' }] });
    await postAs(`${H}/users/${u.userId}/transfer`, { treeKey: 'ORG_REPORTING', toNodeId: fresh.id, effectiveFrom: todayIso(), reason: R }, transferResultSchema);
    expect(await fail(api.post(`${H}/users/${u.userId}/transfer`, { treeKey: 'ORG_REPORTING', toNodeId: fresh.id, reason: R }))).toMatchObject({ code: 'CONFLICT', details: { reason: 'ALREADY_ON_NODE' } });
    // placing yourself without ORG scope is SCOPE_ESCALATION (the Org Admin has ORG scope: allowed past that check)
    const self = await fail(api.post(`${H}/assignments`, { nodeId: fresh.id, userId: u.userId, isPrimary: true, reason: R }));
    expect(self).toMatchObject({ code: 'CONFLICT' });
  });

  it('quota violations name levelId and day; a later planned start is checked on its own day; reactivation is refused when it breaks a quota', async () => {
    const plat = mockPlatformState();
    const saved = plat.quotas['ten_nova'];
    try {
      const root = (await top())[0];
      const node = await postAs(`${H}/nodes`, { treeKey: 'ORG_REPORTING', parentId: root.id, code: 'UT-Q', name: 'Quota node', reason: R }, nodeDetailSchema);
      const position = levels.findIndex((l) => l.id === node.levelId) + 1;
      plat.quotas['ten_nova'] = [{ treeKey: 'ORG_REPORTING', levelOrder: position, levelName: null, maxUsersInLevel: null, maxUsersPerNode: 1, maxChildNodes: null }];
      const unplaced = ((await api.get(`${H}/unplaced`, { query: { pageSize: 50 } })).data as { userId: string; status: string }[]).filter((x) => x.status === 'ACTIVE' && x.userId !== caller.userId);
      expect(unplaced.length).toBeGreaterThanOrEqual(2);
      const [a, b] = unplaced;
      const later = addDays(todayIso(), 5);
      await postAs(`${H}/users/${a.userId}/transfer`, { treeKey: 'ORG_REPORTING', toNodeId: node.id, effectiveFrom: later, reason: R }, transferResultSchema);
      // b today is fine on today, but on `later` the node would hold two people
      const e = await fail(api.post(`${H}/users/${b.userId}/transfer`, { treeKey: 'ORG_REPORTING', toNodeId: node.id, reason: R }));
      expect(e).toMatchObject({ code: 'QUOTA_EXCEEDED', details: { quota: 'maxUsersPerNode', levelId: node.levelId, nodeId: node.id, day: later } });
      expect(platformErrorView(e).message).toMatch(/planned position/);
      // a deactivated holder does not count; reactivating them is refused while someone else fills the place
      const detail = (await api.get(`/admin/users/${a.userId}`)).data as { version: number };
      const off = (await api.patch(`/admin/users/${a.userId}`, { status: 'INACTIVE', reason: R, version: detail.version })).data as { version: number };
      await postAs(`${H}/users/${b.userId}/transfer`, { treeKey: 'ORG_REPORTING', toNodeId: node.id, effectiveFrom: later, reason: R }, transferResultSchema);
      const re = await fail(api.patch(`/admin/users/${a.userId}`, { status: 'ACTIVE', reason: R, version: off.version }));
      expect(re).toMatchObject({ code: 'QUOTA_EXCEEDED', status: 409, details: { quota: 'maxUsersPerNode', nodeId: node.id } });
    } finally {
      plat.quotas['ten_nova'] = saved;
    }
  });

  it('quota rows follow their level when a restructure inserts or removes a level', async () => {
    const plat = mockPlatformState();
    const saved = plat.quotas['ten_nova'];
    const row = (levelOrder: number, name: string) => ({ treeKey: 'ORG_REPORTING', levelOrder, levelName: name, maxUsersInLevel: null, maxUsersPerNode: null, maxChildNodes: null });
    try {
      plat.quotas['ten_nova'] = levels.map((l, i) => row(i + 1, l.key));
      const areas = (await getAs(`${H}/trees/ORG_REPORTING/nodes`, z.array(nodeSchema), { levelId: levels[1].id })).filter((n) => n.status === 'ACTIVE');
      const grouping = Object.values(areas.reduce<Record<string, HNode[]>>((m, a) => ({ ...m, [a.parentId!]: [...(m[a.parentId!] ?? []), a] }), {})).map((list, i) => ({
        newNode: { code: `UT-QR${i}`, name: `Group ${i}` },
        childNodeIds: list.map((x) => x.id),
      }));
      const body = { operation: 'INSERT_MIDDLE_LEVEL', aboveLevelId: levels[0].id, level: { key: 'UT_QREG', labels: { en: 'QRegion' } }, grouping, reason: R };
      const p = await preview(body);
      await apply({ ...body, previewToken: p.previewToken });
      const rows = plat.quotas['ten_nova'].map((q) => [q.levelOrder, q.levelName]);
      expect(rows).toEqual([[1, levels[0].key], ...levels.slice(1).map((l, i) => [i + 3, l.key])]);
    } finally {
      plat.quotas['ten_nova'] = saved;
    }
  });
});
