/**
 * Client state of one tree in the builder: nodes are loaded lazily, one parent at a time and CHILD_PAGE children per
 * page ("show more" for wide nodes), so a 50,000-node tree only ever holds what the user opened. In "as of" mode the
 * historical structure is read with GET /trees/:tree/full?asOf= (cursor pages, capped) and expanded locally.
 *
 * The visible rows (depth-first over expanded nodes, plus "show more" / loading rows) feed both the virtualized
 * outline and the chart.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hierarchyApi, CHILD_PAGE, type NodeQuery } from './api';
import type { PageResult } from '@/features/platform/api';
import type { HNode, Level } from './schemas';
import { useSession } from '@/store/session';
import { useServerAuthz } from '@/store/serverMe';
import { todayIso } from './engine';

/** As-of view: at most this many historical nodes are loaded (a notice says so when the tree is bigger). */
export const AS_OF_CAP = 5000;
/** "Open all below" opens this many levels under the node. */
export const EXPAND_BELOW_DEPTH = 3;
const TOP = '';

interface Bucket {
  ids: string[];
  total: number;
  page: number;
  hasMore: boolean;
  loading: boolean;
  error: unknown;
}

export type TreeRow =
  | { kind: 'node'; node: HNode; depth: number; pos: number; size: number; parentKey: string; expanded: boolean; loading: boolean }
  | { kind: 'more'; parentKey: string; depth: number; shown: number; total: number; loading: boolean }
  | { kind: 'error'; parentKey: string; depth: number; error: unknown };

export interface LazyTree {
  rows: TreeRow[];
  nodes: Map<string, HNode>;
  topState: { loading: boolean; error: unknown; empty: boolean };
  historicLevels: Level[] | null;
  truncated: boolean;
  expanded: ReadonlySet<string>;
  toggle(id: string): void;
  expand(id: string): Promise<void>;
  collapse(id: string): void;
  loadMore(parentKey: string): Promise<void>;
  /**
   * Open everything below a node up to `depth` levels in one go (GET /nodes/:id/descendants, keyset pages, capped):
   * every parent whose children all arrived is opened; deeper ones stay closed and open lazily as usual.
   */
  expandBelow(id: string, depth?: number): Promise<{ opened: number; truncated: boolean }>;
  /** Expand the ancestors of a node (breadcrumb root first) so it becomes visible. */
  reveal(path: string[]): Promise<void>;
  /** Reload the children of these parents (after a write); `null` = the top. */
  refresh(parents: (string | null)[]): Promise<void>;
  reloadAll(): void;
}

export function useLazyTree(treeKey: string | null, asOf: string | null): LazyTree {
  const nodes = useRef(new Map<string, HNode>());
  const buckets = useRef(new Map<string, Bucket>());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [tick, setTick] = useState(0);
  const [historicLevels, setHistoricLevels] = useState<Level[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [generation, setGeneration] = useState(0);
  // Review L6: a change of my authorization (scope, tree gates) reloads what I see.
  const authzVersion = useServerAuthz((s) => s.authz?.authzVersion ?? 0);
  const gen = useRef(0);
  /** How the top bucket is queried: the roots, or — for someone who sees only a subtree — its highest visible level. */
  const topQuery = useRef<NodeQuery | null>(null);
  const bump = () => setTick((x) => x + 1);

  const fetchPage = useCallback(
    async (parentKey: string, page: number, g: number) => {
      if (!treeKey || asOf) return;
      const b = buckets.current.get(parentKey) ?? { ids: [], total: 0, page: 0, hasMore: false, loading: false, error: null };
      b.loading = true;
      b.error = null;
      buckets.current.set(parentKey, b);
      bump();
      try {
        const res = parentKey === TOP ? await fetchTop(treeKey, page, topQuery) : await hierarchyApi.nodes(treeKey, { parentId: parentKey }, page, CHILD_PAGE);
        if (g !== gen.current) return;
        for (const n of res.rows) nodes.current.set(n.id, n);
        const have = new Set(b.ids);
        const ids = page === 1 ? res.rows.map((n) => n.id) : [...b.ids, ...res.rows.map((n) => n.id).filter((id) => !have.has(id))];
        buckets.current.set(parentKey, { ids, total: res.total, page, hasMore: res.hasMore, loading: false, error: null });
      } catch (e) {
        if (g !== gen.current) return;
        buckets.current.set(parentKey, { ...b, loading: false, error: e });
      }
      bump();
    },
    [treeKey, asOf],
  );

  /* (re)start when the tree or the date changes */
  useEffect(() => {
    const g = ++gen.current;
    nodes.current = new Map();
    buckets.current = new Map();
    topQuery.current = null;
    setExpanded(new Set());
    setHistoricLevels(null);
    setTruncated(false);
    bump();
    if (!treeKey) return;
    if (!asOf) {
      void fetchPage(TOP, 1, g);
      return;
    }
    // As of a date: read the historical tree page by page, then index it locally.
    void (async () => {
      buckets.current.set(TOP, { ids: [], total: 0, page: 1, hasMore: false, loading: true, error: null });
      bump();
      try {
        let cursor: string | undefined;
        const all: HNode[] = [];
        let levels: Level[] = [];
        do {
          const page = await hierarchyApi.full(treeKey, { asOf, cursor });
          if (g !== gen.current) return;
          levels = page.levels;
          all.push(...page.nodes);
          cursor = page.nextCursor ?? undefined;
        } while (cursor && all.length < AS_OF_CAP);
        // Review L10: never more than the cap, even when the last page crossed it.
        const capped = all.length > AS_OF_CAP;
        if (capped) all.length = AS_OF_CAP;
        setTruncated(Boolean(cursor) || capped);
        setHistoricLevels(levels);
        const ids = new Set(all.map((n) => n.id));
        const byParent = groupBy(all, (n) => (n.parentId && ids.has(n.parentId) ? n.parentId : TOP));
        for (const n of all) nodes.current.set(n.id, n);
        for (const [k, list] of byParent) buckets.current.set(k, { ids: list, total: list.length, page: 1, hasMore: false, loading: false, error: null });
        if (!byParent.has(TOP)) buckets.current.set(TOP, { ids: [], total: 0, page: 1, hasMore: false, loading: false, error: null });
      } catch (e) {
        if (g !== gen.current) return;
        buckets.current.set(TOP, { ids: [], total: 0, page: 1, hasMore: false, loading: false, error: e });
      }
      bump();
    })();
  }, [treeKey, asOf, fetchPage, generation, authzVersion]);

  const expand = useCallback(
    async (id: string) => {
      setExpanded((s) => (s.has(id) ? s : new Set(s).add(id)));
      const n = nodes.current.get(id);
      if (!asOf && n && n.childCount > 0 && !buckets.current.has(id)) await fetchPage(id, 1, gen.current);
    },
    [asOf, fetchPage],
  );
  const collapse = useCallback((id: string) => {
    setExpanded((s) => {
      if (!s.has(id)) return s;
      const next = new Set(s);
      next.delete(id);
      return next;
    });
  }, []);
  const toggle = useCallback((id: string) => (expanded.has(id) ? collapse(id) : void expand(id)), [expanded, collapse, expand]);
  const loadMore = useCallback(
    async (parentKey: string) => {
      const b = buckets.current.get(parentKey);
      if (b && b.hasMore && !b.loading) await fetchPage(parentKey, b.page + 1, gen.current);
      else if (b?.error) await fetchPage(parentKey, Math.max(1, b.page || 1), gen.current);
    },
    [fetchPage],
  );
  const expandBelow = useCallback(
    async (id: string, depth = EXPAND_BELOW_DEPTH) => {
      if (asOf) return { opened: 0, truncated: false };
      const g = gen.current;
      const { nodes: below, truncated } = await hierarchyApi.descendantsUpTo(id, { depth });
      if (g !== gen.current) return { opened: 0, truncated };
      for (const n of below) nodes.current.set(n.id, n);
      const byParent = groupBy(below, (n) => n.parentId ?? null);
      const open: string[] = [];
      for (const p of [id, ...below.map((n) => n.id)]) {
        const kids = byParent.get(p) ?? [];
        const parent = nodes.current.get(p);
        // Only a complete child list replaces the bucket (a capped or out-of-scope part stays lazy).
        if (!parent || !kids.length || kids.length < parent.childCount) continue;
        buckets.current.set(p, { ids: kids, total: kids.length, page: Math.ceil(kids.length / CHILD_PAGE), hasMore: false, loading: false, error: null });
        open.push(p);
      }
      setExpanded((s) => new Set([...s, ...open]));
      bump();
      return { opened: below.length, truncated };
    },
    [asOf],
  );
  const reveal = useCallback(
    async (path: string[]) => {
      for (const id of path) {
        if (!asOf && !nodes.current.has(id)) {
          // Load the node itself (it may sit beyond the first page of its parent). Review H2: an ancestor outside the
          // caller's scope answers 404 — skip it and go on with the ones below (a subtree viewer's path starts lower).
          try {
            const d = await hierarchyApi.node(id);
            nodes.current.set(id, d);
            // A node whose parent is not shown (the top of a scoped view) sits in the top bucket.
            const parentKey = d.parentId && nodes.current.has(d.parentId) ? d.parentId : TOP;
            const b = buckets.current.get(parentKey);
            if (b && !b.ids.includes(id)) b.ids.push(id);
          } catch {
            continue;
          }
        }
        if (asOf && !nodes.current.has(id)) continue;
        await expand(id);
      }
      bump();
    },
    [asOf, expand],
  );
  const refresh = useCallback(
    async (parents: (string | null)[]) => {
      const g = gen.current;
      for (const p of new Set(parents)) {
        const key = p ?? TOP;
        if (p) {
          try {
            nodes.current.set(p, await hierarchyApi.node(p));
          } catch {
            /* the parent itself may be gone */
          }
        }
        if (key === TOP || buckets.current.has(key)) await fetchPage(key, 1, g);
      }
    },
    [fetchPage],
  );
  const reloadAll = useCallback(() => setGeneration((x) => x + 1), []);

  const rows = useMemo(() => {
    void tick;
    const out: TreeRow[] = [];
    // A node moved between two refreshed buckets may briefly sit in both: show it once.
    const seen = new Set<string>();
    const emit = (key: string, depth: number) => {
      const b = buckets.current.get(key);
      if (!b) return [] as TreeRow[];
      const local: TreeRow[] = [];
      const size = Math.max(b.total, b.ids.length);
      // UI review L9: a complete sibling list reads in natural order ("Area 2" before "Area 10"); a partly loaded one
      // keeps the server order so "show more" only ever appends.
      const ids = b.hasMore ? b.ids : [...b.ids].sort((x, y) => NATURAL.compare(nodes.current.get(x)?.name ?? '', nodes.current.get(y)?.name ?? ''));
      ids.forEach((id, i) => {
        const node = nodes.current.get(id);
        if (!node || seen.has(id)) return;
        seen.add(id);
        const isOpen = expanded.has(id) && node.childCount > 0;
        const child = buckets.current.get(id);
        local.push({ kind: 'node', node, depth, pos: i + 1, size, parentKey: key, expanded: isOpen, loading: Boolean(isOpen && child?.loading && !child.ids.length) });
        if (isOpen) local.push(...emit(id, depth + 1));
      });
      if (b.error) local.push({ kind: 'error', parentKey: key, depth, error: b.error });
      else if (b.hasMore || (b.loading && b.ids.length)) local.push({ kind: 'more', parentKey: key, depth, shown: b.ids.length, total: b.total, loading: b.loading });
      return local;
    };
    // The recursion depth is the number of expanded levels (opened one by one), not the number of nodes.
    out.push(...emit(TOP, 1));
    return out;
  }, [tick, expanded]);

  const top = buckets.current.get(TOP);
  return {
    rows,
    nodes: nodes.current,
    topState: { loading: !top || (top.loading && !top.ids.length), error: top?.ids.length ? null : (top?.error ?? null), empty: Boolean(top && !top.loading && !top.error && !top.ids.length) },
    historicLevels,
    truncated,
    expanded,
    toggle,
    expand,
    expandBelow,
    collapse,
    loadMore,
    reveal,
    refresh,
    reloadAll,
  };
}

/**
 * The top of what the caller sees: the roots (`root=true`); when none is visible (a subtree scope), the highest level
 * with visible nodes — the top of the caller's own subtree. The query found is kept for the following pages.
 */
export async function fetchTop(treeKey: string, page: number, q: { current: NodeQuery | null }, userId: string | null = useSession.getState().userId ?? null): Promise<PageResult<HNode>> {
  if (q.current) return hierarchyApi.nodes(treeKey, q.current, page, CHILD_PAGE);
  const roots = await hierarchyApi.nodes(treeKey, { root: true }, page, CHILD_PAGE);
  if (roots.total > 0 || page > 1) {
    q.current = { root: true };
    return roots;
  }
  // Review M10: a scoped viewer's anchors are the nodes of their own current positions in this tree — every one of
  // them (two areas on different levels included), minus those inside another anchor's branch. Loaded in parallel.
  if (userId) {
    const today = todayIso();
    const mine = await hierarchyApi.userAssignments(userId, { treeKey }).catch(() => []);
    const ids = [...new Set(mine.filter((a) => a.effectiveFrom <= today && (a.effectiveTo === null || today <= a.effectiveTo)).map((a) => a.nodeId))];
    const details = (await Promise.all(ids.map((id) => hierarchyApi.node(id).catch(() => null)))).filter((d): d is NonNullable<typeof d> => Boolean(d));
    const set = new Set(details.map((d) => d.id));
    const anchors = details.filter((d) => !d.breadcrumb.some((c) => c.id !== d.id && set.has(c.id)));
    if (anchors.length) {
      // q.current stays null: a refresh of the top finds the anchors again.
      return { rows: anchors, page: 1, pageSize: anchors.length, total: anchors.length, hasMore: false };
    }
  }
  // Fallback: the highest level with visible nodes (levels probed in parallel).
  const levels = (await hierarchyApi.levels(treeKey)).filter((l) => l.active).sort((a, b) => a.levelOrder - b.levelOrder);
  const found = await Promise.all(levels.slice(1).map((l) => hierarchyApi.nodes(treeKey, { levelId: l.id }, 1, CHILD_PAGE).then((res) => ({ l, res }))));
  const first = found.find((x) => x.res.total > 0);
  if (first) {
    q.current = { levelId: first.l.id };
    return first.res;
  }
  q.current = { root: true };
  return roots;
}

/** Ids grouped by a key in one pass (review L9: no copy per node). */
function groupBy(list: readonly HNode[], keyOf: (n: HNode) => string | null): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of list) {
    const k = keyOf(n);
    if (k === null) continue;
    const ids = out.get(k);
    if (ids) ids.push(n.id);
    else out.set(k, [n.id]);
  }
  return out;
}

const NATURAL = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
