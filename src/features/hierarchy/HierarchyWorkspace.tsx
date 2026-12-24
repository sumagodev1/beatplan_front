/**
 * Visual Tree Hierarchy Builder (BUILD_GUIDE I.3, J.2 #15/#16; PHASE5_CONTRACT §8) on the API: both trees (or one,
 * for the Territories screen), lazy expansion one level at a time, an accessible outline and a React Flow chart over
 * the same rows, node search with reveal, breadcrumbs, node drawer, add node, level settings, quota usage, unplaced
 * people, history and a read-only "view as of date". Every state (loading, empty, error, not yet served by the
 * backend, permission denied) is handled; the URL keeps tree, tab, view, date and selected node.
 */
import { completeDateText } from '@/lib/dateEntry';
import { Suspense, useCallback, useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarClock, ChevronsDown, GitBranch, History, Layers, ListTree, Network, Plus, Gauge, UserX, X, Search } from 'lucide-react';
import { t, tn } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Button, Callout, EmptyState, Input, PageHeader, Segmented, Tabs, type TabItem } from '@/components/ui';
import { ErrorState, LoadingState, useDebounced } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { DESCENDANTS_CAP, hierarchyApi } from './api';
import { toast } from '@/store/toast';
import { errorMessage } from '@/features/platform/errors';
import { addDays, dropRefusal, todayIso } from './engine';
import { activeLevelsOf, invalidateHierarchy, levelName, treeName, useHierarchyPerms, useLevels, useTrees } from './hooks';
import { useLazyTree, AS_OF_CAP } from './useLazyTree';
import { TreeOutline } from './TreeOutline';
import { NodeDrawer, type NodeChange } from './NodeDrawer';
import { AddNodeDialog, MoveNodeDialog } from './dialogs';
import { HistoryPanel, IntegrityPanel, LevelsPanel, QuotaPanel, UnplacedPanel } from './panels';
import { Crumbs, LevelChip, dateText } from './ui';
import { REPORTING_TREE, type HNode, type Level, type NodeDetail } from './schemas';
import { cn } from '@/lib/utils';
import { lazyRetry } from '@/lib/lazyRetry';
import { ChunkErrorBoundary } from '@/components/layout/ChunkErrorBoundary';

const TreeChart = lazyRetry(() => import('./TreeChart'));

type Tab = 'tree' | 'levels' | 'quotas' | 'unplaced' | 'history';
type View = 'outline' | 'chart';

export function HierarchyWorkspace({ fixedTree, title, description, icon = Network, actions }: { fixedTree?: string; title: string; description?: ReactNode; icon?: typeof Network; actions?: ReactNode }) {
  const perms = useHierarchyPerms(fixedTree);
  const trees = useTrees(perms.view);
  const [params, setParams] = useSearchParams();
  const set = useCallback(
    (patch: Record<string, string | null>) =>
      setParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') n.delete(k);
            else n.set(k, v);
          }
          return n;
        },
        { replace: true },
      ),
    [setParams],
  );
  const treeKey = fixedTree ?? params.get('tree') ?? trees.data?.[0]?.key ?? null;
  const tab = (['tree', 'levels', 'quotas', 'unplaced', 'history'].includes(params.get('tab') ?? '') ? params.get('tab') : 'tree') as Tab;
  const view: View = params.get('view') === 'chart' ? 'chart' : 'outline';
  const asOfRaw = params.get('asOf');
  const asOf = asOfRaw && /^\d{4}-\d{2}-\d{2}$/.test(asOfRaw) && asOfRaw < todayIso() ? asOfRaw : null;

  if (!perms.view) return <DeniedState error={{ code: 'FORBIDDEN', details: { permission: 'hierarchy.node.view' } }} />;
  const header = <PageHeader icon={icon} title={title} description={description} actions={actions} />;
  if (trees.error && !trees.data)
    return (
      <>
        {header}
        <ErrorState error={trees.error} onRetry={trees.reload} missingAsPending />
      </>
    );
  if (!trees.data) return <LoadingState />;
  const tree = trees.data.find((x) => x.key === treeKey);
  if (!tree)
    return (
      <>
        {header}
        <EmptyState icon={GitBranch} title={t('h.noTree')} />
      </>
    );

  const tabs: TabItem<Tab>[] = [
    { key: 'tree', label: t('h.tab.tree'), icon: ListTree },
    { key: 'levels', label: t('h.tab.levels'), icon: Layers },
    { key: 'quotas', label: t('h.tab.quotas'), icon: Gauge },
    ...(tree.key === REPORTING_TREE ? [{ key: 'unplaced' as const, label: t('h.tab.unplaced'), icon: UserX }] : []),
    { key: 'history', label: t('h.tab.history'), icon: History },
  ];
  return (
    <>
      {header}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {!fixedTree && trees.data.length > 1 && (
          <Segmented<string> value={tree.key} onChange={(k) => set({ tree: k, node: null })} options={trees.data.map((x) => ({ key: x.key, label: treeName(x) }))} />
        )}
        <span className="text-[12px] text-ink-3" data-testid="tree-meta">
          {t('h.treeMeta', { levels: tn('h.count.levels', tree.levelCount), nodes: tn('h.count.nodes', tree.nodeCount), version: tree.version })}
        </span>
      </div>
      <Tabs<Tab> className="mb-4" value={tabs.some((x) => x.key === tab) ? tab : 'tree'} onChange={(k) => set({ tab: k === 'tree' ? null : k })} items={tabs} />
      {tab === 'tree' || !tabs.some((x) => x.key === tab) ? (
        <TreeTab key={`${tree.key}|${asOf ?? ''}`} treeKey={tree.key} treeLabel={treeName(tree)} view={view} asOf={asOf} selected={params.get('node')} set={set} />
      ) : tab === 'levels' ? (
        <LevelsPanel treeKey={tree.key} />
      ) : tab === 'quotas' ? (
        <QuotaPanel treeKey={tree.key} />
      ) : tab === 'unplaced' ? (
        <UnplacedPanel />
      ) : (
        <>
          <HistoryPanel treeKey={tree.key} onViewAsOf={(d) => set({ tab: null, asOf: d < todayIso() ? d : null, node: null })} />
          {perms.restructure && <IntegrityPanel treeKey={tree.key} />}
        </>
      )}
    </>
  );
}

function TreeTab({ treeKey, treeLabel, view, asOf, selected, set }: { treeKey: string; treeLabel: string; view: View; asOf: string | null; selected: string | null; set: (p: Record<string, string | null>) => void }) {
  const perms = useHierarchyPerms(treeKey);
  const lazyTree = useLazyTree(treeKey, asOf);
  const levelsNow = useLevels(asOf ? null : treeKey);
  // Review M5: as of a date every level the tree had then counts (one removed or deactivated since included).
  const levelList = useMemo(
    () =>
      asOf
        ? [...(lazyTree.historicLevels ?? [])].sort((a, b) => a.levelOrder - b.levelOrder).map((l, i) => ({ ...l, position: i + 1 }))
        : activeLevelsOf(levelsNow.data),
    [asOf, lazyTree.historicLevels, levelsNow.data],
  );
  const levels = useMemo(() => new Map(levelList.map((l) => [l.id, l])), [levelList]);
  const [addTop, setAddTop] = useState(false);
  // Drag-and-drop move (today's tree, manage permission): a valid drop opens the Move dialog prefilled; a refused one
  // is explained here (role=status) — the card or row has already snapped back.
  const canDrag = perms.manageNode && !asOf;
  const [dropMove, setDropMove] = useState<{ nodeId: string; target: HNode } | null>(null);
  const [dropMsg, setDropMsg] = useState<string | null>(null);
  const [drawerEpoch, setDrawerEpoch] = useState(0);
  const { nodes: loaded } = lazyTree;
  const checkDrop = useCallback(
    (draggedId: string, targetId: string): string | null => {
      const dragged = loaded.get(draggedId);
      const target = loaded.get(targetId);
      if (!dragged || !target) return null;
      const why = dropRefusal({ dragged, target, parentOf: (id) => loaded.get(id)?.parentId, levels, canManage: perms.manageNode });
      if (!why) return null;
      const own = levels.get(dragged.levelId);
      const ordered = [...levels.values()].sort((a, b) => a.position - b.position);
      const above = own ? ordered[own.position - 2] : undefined;
      return t(`h.drop.${why}`, { name: dragged.name, target: target.name, level: levelName(above) });
    },
    [loaded, levels, perms.manageNode],
  );
  const onDropMove = useCallback(
    (draggedId: string, targetId: string) => {
      const target = loaded.get(targetId);
      if (!target) return;
      setDropMsg(null);
      setDropMove({ nodeId: draggedId, target });
    },
    [loaded],
  );
  const onDropRefused = useCallback((m: string) => setDropMsg(m), []);
  const [dateDraft, setDateDraft] = useState(asOf ?? '');
  const { reveal } = lazyTree;

  const select = useCallback((id: string | null) => set({ node: id }), [set]);
  const goTo = useCallback(
    async (ancestors: string[], id: string) => {
      await reveal(ancestors);
      select(id);
    },
    [reveal, select],
  );
  // A deep link (?node=) opens the path to the node once.
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    if (linked || !selected || asOf || lazyTree.topState.loading) return;
    setLinked(true);
    if (lazyTree.nodes.has(selected)) return;
    // Review H2: the path from the scope-filtered ancestors (a subtree viewer cannot open the nodes above their own).
    hierarchyApi.ancestors(selected).then(
      (a) => void reveal(a.map((c) => c.id)),
      () => select(null),
    );
  }, [linked, selected, asOf, lazyTree.topState.loading, lazyTree.nodes, reveal, select]);

  const onChanged = (c: NodeChange) => {
    void lazyTree.refresh(c.parents);
    invalidateHierarchy();
  };
  const path = useMemo(() => {
    const out: HNode[] = [];
    let cur = selected ? lazyTree.nodes.get(selected) : undefined;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      out.unshift(cur);
      cur = cur.parentId ? lazyTree.nodes.get(cur.parentId) : undefined;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, lazyTree.rows]);
  const selectedNode = selected ? lazyTree.nodes.get(selected) : undefined;
  const [expanding, setExpanding] = useState(false);
  const openBelow = async (n: HNode) => {
    setExpanding(true);
    try {
      const r = await lazyTree.expandBelow(n.id);
      if (r.truncated) toast.info(t('h.tree.expandBelowCapped', { n: DESCENDANTS_CAP }));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExpanding(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <NodeSearch treeKey={treeKey} asOf={asOf} localNodes={lazyTree.nodes} levels={levels} onPick={(ancestors, id) => void goTo(ancestors, id)} />
        <Segmented<View>
          value={view}
          onChange={(v) => set({ view: v === 'outline' ? null : v })}
          options={[
            { key: 'outline', label: t('h.view.outline'), icon: ListTree },
            { key: 'chart', label: t('h.view.chart'), icon: GitBranch },
          ]}
        />
        <form
          className="flex items-end gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            // a date still being typed (year 0027) is not applied — the field says "Enter a complete date"
            if (dateDraft && !completeDateText(dateDraft)) return;
            set({ asOf: dateDraft && dateDraft < todayIso() ? dateDraft : null, node: null });
          }}
        >
          <label className="text-[12px] text-ink-2">
            <span className="mb-0.5 block">{t('h.asOf.label')}</span>
            <Input
              type="date"
              value={dateDraft}
              max={addDays(todayIso(), -1)}
              onChange={(e) => setDateDraft(e.target.value)}
              inputSize="sm"
              data-testid="as-of-input"
              aria-invalid={dateDraft >= todayIso() ? true : undefined}
              aria-describedby={dateDraft >= todayIso() ? 'as-of-hint' : undefined}
            />
          </label>
          <Button size="sm" variant="ghost" type="submit" icon={CalendarClock} disabled={Boolean(dateDraft) && dateDraft >= todayIso()}>
            {t('h.asOf.view')}
          </Button>
          {/* UI review L3: today or a later date is the live tree; say so instead of ignoring it. */}
          {Boolean(dateDraft) && dateDraft >= todayIso() && (
            <span id="as-of-hint" className="self-center text-[12px] text-amber-800" data-testid="as-of-hint">
              {t('h.asOf.pastOnly')}
            </span>
          )}
        </form>
        {!asOf && selectedNode && selectedNode.childCount > 0 && (
          <Button size="sm" variant="ghost" icon={ChevronsDown} loading={expanding} onClick={() => void openBelow(selectedNode)} data-testid="expand-below">
            {t('h.tree.expandBelow', { name: selectedNode.name })}
          </Button>
        )}
        {perms.manageNode && !asOf && (
          <Button size="sm" icon={Plus} className="ml-auto" onClick={() => setAddTop(true)}>
            {t('h.add.top')}
          </Button>
        )}
      </div>
      {asOf && (
        <Callout
          tone="warning"
          title={t('h.asOf.title', { date: dateText(asOf) })}
          action={
            <Button size="xs" icon={X} onClick={() => set({ asOf: null, node: null })}>
              {t('h.asOf.back')}
            </Button>
          }
        >
          <span data-testid="as-of-banner" data-as-of={asOf}>
            {t('h.asOf.body')}
          </span>
          {lazyTree.truncated && <span className="block">{t('h.asOf.truncated', { n: AS_OF_CAP })}</span>}
        </Callout>
      )}
      {path.length > 0 && (
        <Crumbs
          testId="tree-breadcrumb"
          label={t('h.breadcrumb')}
          items={[{ id: '__tree', name: treeLabel }, ...path.slice(0, -1)]}
          current={path[path.length - 1].name}
          onPick={(i) => select(i === 0 ? null : path[i - 1].id)}
          trailing={selectedNode && <LevelChip position={levels.get(selectedNode.levelId)?.position ?? 0} name={levelName(levels.get(selectedNode.levelId))} />}
        />
      )}
      {dropMsg && (
        <Callout
          tone="warning"
          action={
            <Button size="xs" variant="ghost" icon={X} onClick={() => setDropMsg(null)} aria-label={t('common.close')}>
              {t('common.close')}
            </Button>
          }
        >
          <span role="status" data-testid="drop-refused">
            {dropMsg}
          </span>
        </Callout>
      )}
      {lazyTree.topState.error ? (
        <ErrorState error={lazyTree.topState.error} onRetry={lazyTree.reloadAll} missingAsPending />
      ) : lazyTree.topState.loading ? (
        <LoadingState />
      ) : lazyTree.topState.empty ? (
        <EmptyState
          icon={Network}
          title={asOf ? t('h.empty.asOf') : t('h.empty.title')}
          description={asOf ? undefined : t('h.empty.body')}
          action={
            perms.manageNode && !asOf ? (
              <Button icon={Plus} onClick={() => setAddTop(true)}>
                {t('h.add.top')}
              </Button>
            ) : undefined
          }
        />
      ) : view === 'chart' ? (
        <ChunkErrorBoundary variant="inline">
          <Suspense fallback={<LoadingState />}>
            <TreeChart
              rows={lazyTree.rows}
              levels={levels}
              selectedId={selected}
              onSelect={select}
              onToggle={lazyTree.toggle}
              label={t('h.chart.label', { tree: treeLabel })}
              canDrag={canDrag}
              checkDrop={checkDrop}
              onDropMove={onDropMove}
              onDropRefused={onDropRefused}
            />
          </Suspense>
        </ChunkErrorBoundary>
      ) : (
        <TreeOutline
          rows={lazyTree.rows}
          levels={levels}
          selectedId={selected}
          onSelect={select}
          onToggle={lazyTree.toggle}
          onExpand={(id) => void lazyTree.expand(id)}
          onCollapse={lazyTree.collapse}
          onLoadMore={(k) => void lazyTree.loadMore(k)}
          label={t('h.tree.label', { tree: treeLabel })}
          canDrag={canDrag}
          checkDrop={checkDrop}
          onDropMove={onDropMove}
          onDropRefused={onDropRefused}
        />
      )}
      <p className="text-[12px] text-ink-3">
        {t(view === 'chart' ? 'h.chart.help' : 'h.tree.help')}
        {canDrag && ` ${t('h.drop.help')}`}
      </p>
      {selected && (
        <NodeDrawer
          key={drawerEpoch}
          nodeId={selected}
          name={selectedNode?.name}
          levelId={selectedNode?.levelId}
          levels={levels}
          asOf={asOf}
          onClose={() => select(null)}
          onChanged={onChanged}
          onNavigate={(ancestors, id) => void goTo(ancestors, id)}
        />
      )}
      {dropMove && (
        <DropMoveDialog
          nodeId={dropMove.nodeId}
          target={dropMove.target}
          levels={levels}
          onClose={() => setDropMove(null)}
          onDone={(n, oldParentId) => {
            setDropMove(null);
            onChanged({ parents: [oldParentId, n.parentId] });
            setDrawerEpoch((x) => x + 1);
            select(n.id);
          }}
        />
      )}
      {addTop && (
        <AddNodeDialog
          treeKey={treeKey}
          parent={null}
          levels={levelList}
          onClose={() => setAddTop(false)}
          onDone={(n) => {
            setAddTop(false);
            onChanged({ parents: [null] });
            select(n.id);
          }}
        />
      )}
    </div>
  );
}

/** The Move dialog for a drop: loads the dragged node (version, breadcrumb), then opens prefilled with the target. */
function DropMoveDialog({ nodeId, target, levels, onClose, onDone }: { nodeId: string; target: HNode; levels: Map<string, Level & { position: number }>; onClose: () => void; onDone: (n: NodeDetail, oldParentId: string | null) => void }) {
  const detail = useAsync(() => hierarchyApi.node(nodeId), [nodeId]);
  useEffect(() => {
    if (!detail.error) return;
    toast.error(errorMessage(detail.error));
    onClose();
  }, [detail.error, onClose]);
  if (!detail.data) return null;
  return <MoveNodeDialog node={detail.data} levels={levels} initialTarget={target} onClose={onClose} onDone={onDone} />;
}

/**
 * Node search (UI review M8: a real combobox): server-side (name or code) on today's tree; within the loaded
 * historical tree in the as-of view. ↑/↓ move, Enter opens, Escape or leaving closes. Each result shows its level and
 * where it sits (the path above it), so two nodes with the same name can be told apart.
 */
function NodeSearch({ treeKey, asOf, localNodes, levels, onPick }: { treeKey: string; asOf: string | null; localNodes: Map<string, HNode>; levels: Map<string, Level & { position: number }>; onPick: (ancestors: string[], id: string) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const search = useDebounced(q.trim(), 250);
  const res = useAsync(search && !asOf ? () => hierarchyApi.nodes(treeKey, { search }, 1, SEARCH_MAX) : null, [treeKey, search, asOf]);
  const local = useMemo(() => {
    if (!asOf || !search) return [];
    const s = search.toLowerCase();
    return [...localNodes.values()].filter((n) => n.name.toLowerCase().includes(s) || n.code.toLowerCase().includes(s));
  }, [asOf, search, localNodes]);
  const rows = asOf ? local.slice(0, SEARCH_MAX) : (res.data?.rows ?? []);
  const total = asOf ? local.length : (res.data?.total ?? 0);
  const localPath = (n: HNode) => {
    const up: HNode[] = [];
    let cur = n.parentId ? localNodes.get(n.parentId) : undefined;
    while (cur) {
      up.unshift(cur);
      cur = cur.parentId ? localNodes.get(cur.parentId) : undefined;
    }
    return up;
  };
  // Where each result sits: from the loaded tree when its parent is loaded; else (review M8: no request per result)
  // only the highlighted result's path is fetched — one request at a time, remembered.
  const [fetched, setFetched] = useState<Map<string, { id: string; name: string }[]>>(() => new Map());
  const activeRow = rows[active];
  const activeNeedsPath = Boolean(!asOf && activeRow && activeRow.parentId && !localNodes.has(activeRow.parentId) && !fetched.has(activeRow.id));
  const activePath = useAsync(activeNeedsPath ? () => hierarchyApi.ancestors(activeRow!.id) : null, [activeNeedsPath ? activeRow!.id : '']);
  useEffect(() => {
    if (!activePath.data || !activeRow) return;
    const list = activePath.data.map((c) => ({ id: c.id, name: c.name }));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFetched((m) => (m.has(activeRow.id) ? m : new Map(m).set(activeRow.id, list)));
  }, [activePath.data, activeRow]);
  const pathOf = (n: HNode) => {
    if (asOf || !n.parentId || localNodes.has(n.parentId)) return localPath(n).map((x) => ({ id: x.id, name: x.name }));
    return fetched.get(n.id) ?? null;
  };
  const show = open && Boolean(search);
  const pick = async (n: HNode) => {
    setQ('');
    setOpen(false);
    const p = pathOf(n);
    if (p) return onPick(p.map((c) => c.id), n.id);
    // Review H2: scope-filtered ancestors (the top of a subtree viewer's tree is their own anchor).
    const a = await hierarchyApi.ancestors(n.id);
    onPick(
      a.map((c) => c.id),
      n.id,
    );
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (show) e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown' && rows.length) {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(rows.length - 1, a + 1));
    } else if (e.key === 'ArrowUp' && rows.length) {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && show && rows[active]) {
      e.preventDefault();
      void pick(rows[active]);
    }
  };
  const optionId = (i: number) => `${listId}-o${i}`;
  return (
    <div className="relative w-72">
      <label className="text-[12px] text-ink-2" htmlFor={`${listId}-input`}>
        <span className="mb-0.5 block">{t('h.search.label')}</span>
      </label>
      <span className="relative block">
        <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" aria-hidden />
        <Input
          id={`${listId}-input`}
          role="combobox"
          aria-expanded={show}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={show && rows[active] ? optionId(active) : undefined}
          autoComplete="off"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKey}
          placeholder={t('h.search.placeholder')}
          inputSize="sm"
          className="pl-8"
          data-testid="node-search"
        />
      </span>
      {show && (
        <div className="absolute z-20 mt-1 w-[22rem] max-w-[90vw] rounded-lg border border-line bg-surface shadow-pop" data-testid="node-search-results">
          {rows.length > 0 && (
            <ul id={listId} role="listbox" aria-label={t('h.search.label')} className="max-h-80 overflow-y-auto py-1">
              {rows.map((n, i) => {
                const lvl = levels.get(n.levelId);
                const p = pathOf(n);
                return (
                  <li
                    key={n.id}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    className={cn('cursor-pointer px-3 py-1.5 text-[13px]', i === active && 'bg-mint')}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      void pick(n);
                    }}
                    onMouseEnter={() => setActive(i)}
                  >
                    <span className="flex items-center gap-2">
                      <LevelChip position={lvl?.position ?? 0} name={levelName(lvl)} short />
                      <span className="min-w-0 flex-1 truncate font-medium">{n.name}</span>
                      <span className="font-mono text-[11px] text-ink-3">{n.code}</span>
                    </span>
                    {p && p.length > 0 && (
                      <span className="mt-0.5 block truncate text-[11px] text-ink-3" title={p.map((c) => c.name).join(' › ')}>
                        {p.length > 2 ? `${p[0].name} › … › ${p[p.length - 1].name}` : p.map((c) => c.name).join(' › ')}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <p role="status" aria-live="polite" className="px-3 py-1.5 text-[12px] text-ink-3">
            {!rows.length ? (res.loading ? t('common.loading') : t('h.search.none')) : total > rows.length ? t('h.search.refine', { shown: rows.length, total }) : t('h.search.count', { n: rows.length })}
          </p>
        </div>
      )}
    </div>
  );
}

/** Search results shown at most. */
const SEARCH_MAX = 10;
