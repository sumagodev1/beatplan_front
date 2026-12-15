/**
 * Visual Tree Hierarchy Builder (BUILD_GUIDE I.3, J.2 #15/#16; PHASE5_CONTRACT §8) on the API: both trees (or one,
 * for the Territories screen), lazy expansion one level at a time, an accessible outline and a React Flow chart over
 * the same rows, node search with reveal, breadcrumbs, node drawer, add node, level settings, quota usage, unplaced
 * people, history and a read-only "view as of date". Every state (loading, empty, error, not yet served by the
 * backend, permission denied) is handled; the URL keeps tree, tab, view, date and selected node.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarClock, ChevronsDown, GitBranch, History, Layers, ListTree, Network, Plus, Gauge, UserX, X, Search } from 'lucide-react';
import { t } from '@/i18n';
import { useAsync } from '@/auth/hooks';
import { Button, Callout, EmptyState, Input, PageHeader, Segmented, Tabs, type TabItem } from '@/components/ui';
import { ErrorState, LoadingState, useDebounced } from '@/features/platform/ui';
import { DeniedState } from '@/features/rbac/ui';
import { DESCENDANTS_CAP, hierarchyApi } from './api';
import { toast } from '@/store/toast';
import { errorMessage } from '@/features/platform/errors';
import { todayIso } from './engine';
import { activeLevelsOf, invalidateHierarchy, levelName, treeName, useHierarchyPerms, useLevels, useTrees } from './hooks';
import { useLazyTree, AS_OF_CAP } from './useLazyTree';
import { TreeOutline } from './TreeOutline';
import { NodeDrawer, type NodeChange } from './NodeDrawer';
import { AddNodeDialog } from './dialogs';
import { HistoryPanel, LevelsPanel, QuotaPanel, UnplacedPanel } from './panels';
import { LevelChip, dateText } from './ui';
import type { HNode } from './schemas';

const TreeChart = lazy(() => import('./TreeChart'));

type Tab = 'tree' | 'levels' | 'quotas' | 'unplaced' | 'history';
type View = 'outline' | 'chart';

export function HierarchyWorkspace({ fixedTree, title, description, icon = Network, actions }: { fixedTree?: string; title: string; description?: ReactNode; icon?: typeof Network; actions?: ReactNode }) {
  const perms = useHierarchyPerms();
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
    ...(tree.key === 'ORG_REPORTING' ? [{ key: 'unplaced' as const, label: t('h.tab.unplaced'), icon: UserX }] : []),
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
          {t('h.treeMeta', { levels: tree.levelCount, nodes: tree.nodeCount, version: tree.version })}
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
        <HistoryPanel treeKey={tree.key} onViewAsOf={(d) => set({ tab: null, asOf: d < todayIso() ? d : null, node: null })} />
      )}
    </>
  );
}

function TreeTab({ treeKey, treeLabel, view, asOf, selected, set }: { treeKey: string; treeLabel: string; view: View; asOf: string | null; selected: string | null; set: (p: Record<string, string | null>) => void }) {
  const perms = useHierarchyPerms();
  const lazyTree = useLazyTree(treeKey, asOf);
  const levelsNow = useLevels(asOf ? null : treeKey);
  const levelList = useMemo(() => activeLevelsOf(asOf ? (lazyTree.historicLevels ?? undefined) : levelsNow.data), [asOf, lazyTree.historicLevels, levelsNow.data]);
  const levels = useMemo(() => new Map(levelList.map((l) => [l.id, l])), [levelList]);
  const [addTop, setAddTop] = useState(false);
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
    hierarchyApi.node(selected).then(
      (d) => void reveal(d.breadcrumb.map((c) => c.id)),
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
        <NodeSearch treeKey={treeKey} asOf={asOf} localNodes={lazyTree.nodes} onPick={(ancestors, id) => void goTo(ancestors, id)} />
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
            set({ asOf: dateDraft && dateDraft < todayIso() ? dateDraft : null, node: null });
          }}
        >
          <label className="text-[12px] text-ink-2">
            <span className="mb-0.5 block">{t('h.asOf.label')}</span>
            <Input type="date" value={dateDraft} max={todayIso()} onChange={(e) => setDateDraft(e.target.value)} inputSize="sm" data-testid="as-of-input" />
          </label>
          <Button size="sm" variant="ghost" type="submit" icon={CalendarClock}>
            {t('h.asOf.view')}
          </Button>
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
        <nav aria-label={t('h.breadcrumb')} className="flex flex-wrap items-center gap-1 text-[12px] text-ink-3" data-testid="tree-breadcrumb">
          <button type="button" className="text-brand-700 hover:underline" onClick={() => select(null)}>
            {treeLabel}
          </button>
          {path.map((n, i) => (
            <span key={n.id} className="inline-flex items-center gap-1">
              <span aria-hidden>›</span>
              {i === path.length - 1 ? (
                <span aria-current="location" className="text-ink-2">
                  {n.name}
                </span>
              ) : (
                <button type="button" className="text-brand-700 hover:underline" onClick={() => select(n.id)}>
                  {n.name}
                </button>
              )}
            </span>
          ))}
          {selectedNode && <LevelChip position={levels.get(selectedNode.levelId)?.position ?? 0} name={levelName(levels.get(selectedNode.levelId))} />}
        </nav>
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
        <Suspense fallback={<LoadingState />}>
          <TreeChart rows={lazyTree.rows} levels={levels} selectedId={selected} onSelect={select} onToggle={lazyTree.toggle} label={t('h.chart.label', { tree: treeLabel })} />
        </Suspense>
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
        />
      )}
      <p className="text-[12px] text-ink-3">{t(view === 'chart' ? 'h.chart.help' : 'h.tree.help')}</p>
      {selected && (
        <NodeDrawer
          nodeId={selected}
          name={selectedNode?.name}
          levels={levels}
          asOf={asOf}
          onClose={() => select(null)}
          onChanged={onChanged}
          onNavigate={(ancestors, id) => void goTo(ancestors, id)}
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

/** Node search: server-side (name or code) on today's tree; within the loaded historical tree in the as-of view. */
function NodeSearch({ treeKey, asOf, localNodes, onPick }: { treeKey: string; asOf: string | null; localNodes: Map<string, HNode>; onPick: (ancestors: string[], id: string) => void }) {
  const [q, setQ] = useState('');
  const search = useDebounced(q.trim(), 250);
  const res = useAsync(search && !asOf ? () => hierarchyApi.nodes(treeKey, { search }, 1, 10) : null, [treeKey, search, asOf]);
  const local = useMemo(() => {
    if (!asOf || !search) return [];
    const s = search.toLowerCase();
    return [...localNodes.values()].filter((n) => n.name.toLowerCase().includes(s) || n.code.toLowerCase().includes(s)).slice(0, 10);
  }, [asOf, search, localNodes]);
  const rows = asOf ? local : (res.data?.rows ?? []);
  const pick = async (n: HNode) => {
    setQ('');
    if (asOf) {
      const up: string[] = [];
      let cur = n.parentId ? localNodes.get(n.parentId) : undefined;
      while (cur) {
        up.unshift(cur.id);
        cur = cur.parentId ? localNodes.get(cur.parentId) : undefined;
      }
      onPick(up, n.id);
      return;
    }
    const d = await hierarchyApi.node(n.id);
    onPick(
      d.breadcrumb.map((c) => c.id),
      n.id,
    );
  };
  return (
    <div className="relative w-72">
      <label className="text-[12px] text-ink-2">
        <span className="mb-0.5 block">{t('h.search.label')}</span>
        <span className="relative block">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('h.search.placeholder')} inputSize="sm" className="pl-8" data-testid="node-search" />
        </span>
      </label>
      {search && (
        <div className="absolute z-20 mt-1 w-full rounded-lg border border-line bg-surface shadow-pop" data-testid="node-search-results">
          <p className="sr-only" aria-live="polite">
            {t('h.search.count', { n: rows.length })}
          </p>
          {!rows.length ? (
            <p className="px-3 py-2 text-[13px] text-ink-3">{res.loading ? t('common.loading') : t('h.search.none')}</p>
          ) : (
            <ul>
              {rows.map((n) => (
                <li key={n.id}>
                  <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-mint focus-visible:bg-mint" onClick={() => void pick(n)}>
                    <span className="min-w-0 flex-1 truncate">{n.name}</span>
                    <span className="font-mono text-[11px] text-ink-3">{n.code}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
