/**
 * Review M12: unit tests of the lazy tree state (top of a scoped view, paging, reveal through out-of-scope ancestors,
 * the as-of cap). The API is stubbed; the mock server's behaviour is covered in hierarchy.test.ts.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import type { HNode, Level, NodeDetail } from './schemas';
import type { NodeQuery } from './api';

const api = vi.hoisted(() => ({
  nodes: vi.fn(),
  node: vi.fn(),
  userAssignments: vi.fn(),
  levels: vi.fn(),
  full: vi.fn(),
  descendantsUpTo: vi.fn(),
}));
vi.mock('./api', () => ({ hierarchyApi: api, CHILD_PAGE: 50 }));

import { AS_OF_CAP, fetchTop, useLazyTree } from './useLazyTree';

const LB = { en: 'x', hi: undefined, mr: undefined };
const L = (id: string, levelOrder: number): Level =>
  ({ id, treeKey: 'T', key: id.toUpperCase(), levelOrder, labels: { en: id }, settings: {}, active: true, version: 1 }) as unknown as Level;
const N = (id: string, parentId: string | null, levelId = 'l1', childCount = 0): HNode => ({
  id,
  treeKey: 'T',
  levelId,
  parentId,
  code: id.toUpperCase(),
  name: id,
  labels: LB,
  status: 'ACTIVE',
  childCount,
  assignmentCount: 0,
  version: 1,
  metadata: {},
  hasBoundary: false,
});
const D = (n: HNode, crumbs: string[]): NodeDetail => ({ ...n, breadcrumb: crumbs.map((id) => ({ id, code: id, name: id, levelId: 'l1', levelLabels: LB })), levelLabels: LB });
const page = (rows: HNode[], total = rows.length, hasMore = false) => ({ rows, page: 1, pageSize: 50, total, hasMore });
const notFound = () => new ApiError({ code: 'NOT_FOUND', message: 'x', status: 404 });
const open = (from: string) => ({ nodeId: '', effectiveFrom: from, effectiveTo: null as string | null });

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
});

describe('fetchTop', () => {
  it('the roots when the caller sees them (kept for the following pages)', async () => {
    api.nodes.mockResolvedValue(page([N('r', null)]));
    const q = { current: null };
    const res = await fetchTop('T', 1, q, 'u1');
    expect(res.rows.map((n) => n.id)).toEqual(['r']);
    expect(q.current).toEqual({ root: true });
    expect(api.userAssignments).not.toHaveBeenCalled();
  });

  it('a scoped viewer: every current position is an anchor, minus those inside another anchor (review M10)', async () => {
    api.nodes.mockResolvedValue(page([]));
    api.userAssignments.mockResolvedValue([
      { ...open('2020-01-01'), nodeId: 'a' },
      { ...open('2020-01-01'), nodeId: 'b' },
      { ...open('2020-01-01'), nodeId: 'a1' }, // inside a
      { nodeId: 'old', effectiveFrom: '2020-01-01', effectiveTo: '2020-02-01' }, // ended
      { ...open('2999-01-01'), nodeId: 'future' }, // not started
    ]);
    api.node.mockImplementation(async (id: string) => ({ a: D(N('a', 'r'), ['r']), b: D(N('b', 'x', 'l2'), ['r', 'x']), a1: D(N('a1', 'a'), ['r', 'a']) })[id] ?? Promise.reject(notFound()));
    const q = { current: null };
    const res = await fetchTop('T', 1, q, 'u1');
    expect(res.rows.map((n) => n.id).sort()).toEqual(['a', 'b']);
    expect(api.node).toHaveBeenCalledTimes(3);
    expect(q.current).toBeNull(); // a refresh of the top finds the anchors again
    expect(api.levels).not.toHaveBeenCalled();
  });

  it('no position: the highest level with visible nodes (probed in parallel)', async () => {
    api.userAssignments.mockResolvedValue([]);
    api.levels.mockResolvedValue([L('l1', 1), L('l2', 2), L('l3', 3)]);
    api.nodes.mockImplementation(async (_t: string, q: { root?: boolean; levelId?: string }) => (q.levelId === 'l2' ? page([N('x', 'r', 'l2')]) : page([])));
    const q: { current: NodeQuery | null } = { current: null };
    const res = await fetchTop('T', 1, q, 'u1');
    expect(res.rows.map((n) => n.id)).toEqual(['x']);
    expect(q.current).toEqual({ levelId: 'l2' });
  });
});

describe('useLazyTree', () => {
  it('loads the top, opens a node lazily and pages its children', async () => {
    api.nodes.mockImplementation(async (_t: string, q: { root?: boolean; parentId?: string }, p = 1) => {
      if (q.root) return page([N('r', null, 'l1', 3)]);
      if (q.parentId === 'r') return p === 1 ? page([N('c1', 'r'), N('c2', 'r')], 3, true) : { ...page([N('c2', 'r'), N('c3', 'r')], 3, false), page: 2 };
      return page([]);
    });
    const { result } = renderHook(() => useLazyTree('T', null));
    await waitFor(() => expect(result.current.topState.loading).toBe(false));
    expect(result.current.rows.map((r) => (r.kind === 'node' ? r.node.id : r.kind))).toEqual(['r']);
    await act(() => result.current.expand('r'));
    expect(result.current.rows.map((r) => (r.kind === 'node' ? r.node.id : r.kind))).toEqual(['r', 'c1', 'c2', 'more']);
    await act(() => result.current.loadMore('r'));
    // the second page adds only new ids (no duplicate c2), complete → natural order, no "more" row
    expect(result.current.rows.map((r) => (r.kind === 'node' ? r.node.id : r.kind))).toEqual(['r', 'c1', 'c2', 'c3']);
  });

  it('reveal skips ancestors outside the scope (404) and shows the first visible one at the top (review H2)', async () => {
    api.nodes.mockImplementation(async (_t: string, q: { root?: boolean; parentId?: string }) => (q.parentId === 'a' ? page([N('a1', 'a')]) : page([])));
    api.userAssignments.mockResolvedValue([]);
    api.levels.mockResolvedValue([L('l1', 1)]);
    api.node.mockImplementation(async (id: string) => (id === 'a' ? D(N('a', 'r', 'l1', 1), ['r']) : Promise.reject(notFound())));
    const { result } = renderHook(() => useLazyTree('T', null));
    await waitFor(() => expect(result.current.topState.loading).toBe(false));
    await act(() => result.current.reveal(['r', 'a']));
    expect(result.current.rows.map((r) => (r.kind === 'node' ? r.node.id : r.kind))).toEqual(['a', 'a1']);
    expect(result.current.expanded.has('a')).toBe(true);
  });

  it('as of a date: the whole tree from cursor pages, capped at AS_OF_CAP with a notice (review L10)', async () => {
    const big = Array.from({ length: AS_OF_CAP + 10 }, (_, i) => N(`n${i}`, null));
    api.full.mockImplementation(async (_t: string, q: { cursor?: string }) => {
      const from = Number(q.cursor ?? 0);
      const nodes = big.slice(from, from + 1000 + 7); // pages that do not divide the cap
      const next = from + nodes.length;
      return { treeKey: 'T', version: 1, asOf: '2026-01-01', levels: [L('l1', 1)], nodes, nextCursor: next < big.length ? String(next) : null };
    });
    const { result } = renderHook(() => useLazyTree('T', '2026-01-01'));
    await waitFor(() => expect(result.current.topState.loading).toBe(false));
    expect(result.current.truncated).toBe(true);
    expect(result.current.nodes.size).toBe(AS_OF_CAP);
    expect(result.current.historicLevels?.map((l) => l.id)).toEqual(['l1']);
    expect(api.nodes).not.toHaveBeenCalled();
  });
});
