/**
 * Shared building blocks for the Dynamic Hierarchy Engine screens: a reusable expandable tree,
 * node pickers, an impact simulator (dry-run of an engine op on an immer draft) and an op runner
 * that writes through mutateWs with config versioning, audit and approval re-routing.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { produce } from 'immer';
import { AlertTriangle, ArrowRight, ChevronDown, ChevronRight, GitBranch, Inbox, MapPin, Network, Users } from 'lucide-react';
import type { HierarchyNode, TreeKey, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { activeAssignments, activeLevels, levelById, levelNoOf, managerChain, nodeById, type OpCtx } from '@/lib/hierarchy';
import { rerouteOrphanedApprovals } from '@/lib/approvals';
import { mutateWs } from '@/store/workspaces';
import { useMe, useTenant } from '@/hooks';
import { AvatarStack, Badge, Callout, Segmented, Select } from '@/components/ui';

/* ------------------------------------------------------------------ level badge */

const LEVEL_TONES = [
  'bg-blue-50 text-blue-700 ring-blue-200',
  'bg-teal-50 text-teal-700 ring-teal-200',
  'bg-violet-50 text-violet-700 ring-violet-200',
  'bg-amber-50 text-amber-800 ring-amber-200',
  'bg-sky-50 text-sky-700 ring-sky-200',
  'bg-rose-50 text-rose-700 ring-rose-200',
  'bg-emerald-50 text-emerald-700 ring-emerald-200',
  'bg-slate-100 text-slate-700 ring-slate-200',
];

export function levelTone(levelNo: number) {
  return LEVEL_TONES[Math.max(0, levelNo - 1) % LEVEL_TONES.length];
}

export function LevelBadge({ ws, levelId, short }: { ws: Workspace; levelId: string; short?: boolean }) {
  const lvl = levelById(ws, levelId);
  const no = levelNoOf(ws, levelId);
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-px text-[11px] leading-4 font-medium ring-1 ring-inset', no ? levelTone(no) : 'bg-slate-100 text-slate-500 ring-slate-200')}>
      {no ? `L${no}` : '—'}
      {!short && <span className="max-w-[110px] truncate font-normal">{lvl?.levelName ?? 'Retired level'}</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ context helpers */

export function useOpCtx(): OpCtx {
  const me = useMe();
  const tenant = useTenant();
  return useMemo(() => ({ actor: me.fullName, tenant }), [me.fullName, tenant]);
}

export function TreeSwitch({ value, onChange, size = 'md' }: { value: TreeKey; onChange: (t: TreeKey) => void; size?: 'sm' | 'md' }) {
  return (
    <Segmented
      size={size}
      value={value}
      onChange={onChange}
      options={[
        { key: 'ORG_REPORTING', label: 'Reporting tree', icon: Network },
        { key: 'TERRITORY', label: 'Territory tree', icon: MapPin },
      ]}
    />
  );
}

/** Children of a node (optionally including retired ones), sorted by name. */
export function childNodes(ws: Workspace, parentId: string | null, tree: TreeKey, includeInactive = false): HierarchyNode[] {
  return ws.nodes.filter((n) => n.parentId === parentId && n.treeKey === tree && (includeInactive || n.isActive)).sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name));
}

/** Nodes of a tree in depth-first order with their depth (for indented pickers). */
export function flattenTree(ws: Workspace, tree: TreeKey, includeInactive = false): { node: HierarchyNode; depth: number }[] {
  const out: { node: HierarchyNode; depth: number }[] = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const n of childNodes(ws, parentId, tree, includeInactive)) {
      out.push({ node: n, depth });
      walk(n.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

/* ------------------------------------------------------------------ expansion state */

export function useExpansion(ws: Workspace, tree: TreeKey, defaultDepth = 2) {
  const initial = useCallback(() => {
    const s = new Set<string>();
    for (const { node, depth } of flattenTree(ws, tree)) if (depth < defaultDepth - 1) s.add(node.id);
    return s;
  }, [ws, tree, defaultDepth]);
  const [expanded, setExpanded] = useState<Set<string>>(initial);
  // Reset when switching trees.
  useEffect(() => {
    setExpanded(initial());
  }, [tree]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const expandAll = () => setExpanded(new Set(ws.nodes.filter((n) => n.treeKey === tree).map((n) => n.id)));
  const collapseAll = () => setExpanded(new Set());
  const expandTo = (nodeId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      let cur = nodeById(ws, nodeId);
      while (cur?.parentId) {
        next.add(cur.parentId);
        cur = nodeById(ws, cur.parentId);
      }
      return next;
    });
  return { expanded, toggle, expandAll, collapseAll, expandTo };
}

/* ------------------------------------------------------------------ tree */

export interface HierarchyTreeProps {
  ws: Workspace;
  tree: TreeKey;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  query?: string;
  showInactive?: boolean;
  compact?: boolean;
  /** Extra content at the end of a row. */
  renderExtra?: (node: HierarchyNode) => ReactNode;
  emptyText?: string;
}

export function HierarchyTree({ ws, tree, expanded, onToggle, selectedId, onSelect, query = '', showInactive, compact, renderExtra, emptyText = 'No nodes yet' }: HierarchyTreeProps) {
  const active = useMemo(() => activeAssignments(ws), [ws]);
  const assignees = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const a of active) {
      const name = ws.employees.find((e) => e.id === a.userId)?.fullName;
      if (!name) continue;
      const arr = m.get(a.nodeId) ?? [];
      if (!arr.includes(name)) arr.push(name);
      m.set(a.nodeId, arr);
    }
    return m;
  }, [active, ws.employees]);

  const q = query.trim().toLowerCase();
  const { matches, visible } = useMemo(() => {
    if (!q) return { matches: new Set<string>(), visible: null as Set<string> | null };
    const m = new Set<string>();
    const v = new Set<string>();
    for (const n of ws.nodes) {
      if (n.treeKey !== tree || (!showInactive && !n.isActive)) continue;
      const people = assignees.get(n.id) ?? [];
      if (n.name.toLowerCase().includes(q) || n.code.toLowerCase().includes(q) || people.some((p) => p.toLowerCase().includes(q))) {
        m.add(n.id);
        let cur: HierarchyNode | undefined = n;
        while (cur) {
          v.add(cur.id);
          cur = cur.parentId ? nodeById(ws, cur.parentId) : undefined;
        }
      }
    }
    return { matches: m, visible: v };
  }, [q, ws, tree, showInactive, assignees]);

  const roots = childNodes(ws, null, tree, showInactive);
  if (roots.length === 0) return <div className="px-4 py-8 text-center text-[13px] text-ink-3">{emptyText}</div>;
  if (visible && visible.size === 0) return <div className="px-4 py-8 text-center text-[13px] text-ink-3">No node matches “{query}”.</div>;

  const renderNode = (n: HierarchyNode, depth: number): ReactNode => {
    if (visible && !visible.has(n.id)) return null;
    const kids = childNodes(ws, n.id, tree, showInactive);
    const isOpen = visible ? true : expanded.has(n.id);
    const people = assignees.get(n.id) ?? [];
    const selected = selectedId === n.id;
    return (
      <li key={n.id} role="treeitem" aria-expanded={kids.length ? isOpen : undefined} aria-selected={selected}>
        <div
          className={cn(
            'group flex items-center gap-1.5 rounded-md pr-2',
            compact ? 'h-8' : 'h-9',
            selected ? 'bg-brand-50 ring-1 ring-brand-200 ring-inset' : 'hover:bg-slate-50',
            !n.isActive && 'opacity-55',
          )}
          style={{ paddingLeft: depth * 18 + 4 }}
        >
          {kids.length ? (
            <button type="button" onClick={() => onToggle(n.id)} className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-ink-3 hover:bg-slate-200/60 hover:text-ink" aria-label={isOpen ? `Collapse ${n.name}` : `Expand ${n.name}`}>
              {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>
          ) : (
            <span className="flex h-6 w-6 shrink-0 items-center justify-center">
              <span className="h-1 w-1 rounded-full bg-slate-300" />
            </span>
          )}
          <button type="button" onClick={() => onSelect?.(n.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title={`${n.name} (${n.code})`}>
            <LevelBadge ws={ws} levelId={n.levelId} short={compact} />
            <span className={cn('min-w-0 truncate text-[13px]', matches.has(n.id) ? 'font-semibold text-brand-800' : 'font-medium text-ink', !n.isActive && 'line-through')}>{n.name}</span>
            {!compact && <span className="hidden shrink-0 font-mono text-[10px] text-ink-4 sm:inline">{n.code}</span>}
            {!n.isActive && <Badge tone="neutral">Retired</Badge>}
          </button>
          {people.length > 0 ? (
            <span className="hidden shrink-0 sm:inline-flex" title={people.join(', ')}>
              <AvatarStack names={people} max={compact ? 2 : 3} size="xs" />
            </span>
          ) : n.isActive && tree === 'ORG_REPORTING' ? (
            <span className="hidden shrink-0 text-[11px] text-ink-4 sm:inline">vacant</span>
          ) : null}
          {kids.length > 0 && <span className="shrink-0 rounded bg-slate-100 px-1.5 text-[11px] leading-4 text-ink-3 tabular">{kids.filter((k) => k.isActive).length}</span>}
          {renderExtra?.(n)}
        </div>
        {kids.length > 0 && isOpen && <ul role="group">{kids.map((k) => renderNode(k, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <ul role="tree" aria-label="Hierarchy tree" className="py-1">
      {roots.map((r) => renderNode(r, 0))}
    </ul>
  );
}

/* ------------------------------------------------------------------ pickers */

export function NodeSelect({
  ws,
  tree,
  value,
  onChange,
  filter,
  placeholder = 'Select node…',
  disabledReason,
  className,
}: {
  ws: Workspace;
  tree: TreeKey;
  value: string;
  onChange: (id: string) => void;
  filter?: (n: HierarchyNode) => boolean;
  placeholder?: string;
  /** Return a reason to show the option as disabled. */
  disabledReason?: (n: HierarchyNode) => string | null;
  className?: string;
}) {
  const options = flattenTree(ws, tree)
    .filter(({ node }) => !filter || filter(node))
    .map(({ node, depth }) => {
      const reason = disabledReason?.(node) ?? null;
      return {
        value: node.id,
        label: `${' '.repeat(depth)}${depth ? '└ ' : ''}${node.name} · ${levelById(ws, node.levelId)?.levelName ?? ''}${reason ? ` — ${reason}` : ''}`,
        disabled: Boolean(reason),
      };
    });
  return <Select className={className} value={value} onChange={onChange} options={options} placeholder={placeholder} />;
}

/* ------------------------------------------------------------------ impact simulation */

export interface ChainChange {
  employeeId: string;
  name: string;
  /** 1 = direct manager, 2 = the level above, … — the first approval level that differs. */
  level: number;
  before: string;
  after: string;
}

export interface Impact {
  ok: boolean;
  error?: string;
  chainChanges: ChainChange[];
  rerouted: number;
  customersMoved: { id: string; name: string; from: string; to: string }[];
  assignmentsClosed: number;
  assignmentsCreated: number;
  nodesAdded: number;
  nodesRetired: number;
  nodesReparented: number;
  levelsChanged: string[];
}

const EMPTY_IMPACT: Impact = { ok: true, chainChanges: [], rerouted: 0, customersMoved: [], assignmentsClosed: 0, assignmentsCreated: 0, nodesAdded: 0, nodesRetired: 0, nodesReparented: 0, levelsChanged: [] };

function chainLevels(ws: Workspace, userId: string): { sig: string; label: string }[] {
  return managerChain(ws, userId).map((l) => ({ sig: `${l.node.id}:${l.users.map((u) => u.id).sort().join(',')}`, label: `${l.users.map((u) => u.fullName).join(', ')} (${l.node.name})` }));
}

/**
 * Dry-run a hierarchy recipe on a copy of the workspace (immer) and diff the result:
 * reporting lines, approvals that would re-route, customers that change territory, nodes and assignments.
 */
export function simulateImpact(ws: Workspace, recipe: (d: Workspace) => void, actor = 'Impact preview'): Impact {
  let rerouted = 0;
  let next: Workspace;
  try {
    next = produce(ws, (d) => {
      recipe(d as Workspace);
      rerouted = rerouteOrphanedApprovals(d as Workspace, actor);
    });
  } catch (err) {
    return { ...EMPTY_IMPACT, ok: false, error: err instanceof Error ? err.message : String(err) };
  }
  if (next === ws) return EMPTY_IMPACT;
  const chainChanges: ChainChange[] = [];
  for (const e of ws.employees) {
    if (e.status === 'INACTIVE') continue;
    const a = chainLevels(ws, e.id);
    const b = chainLevels(next, e.id);
    const n = Math.max(a.length, b.length);
    let i = 0;
    while (i < n && a[i]?.sig === b[i]?.sig) i++;
    if (i < n) {
      const none = i === 0 ? 'No manager — Org Admin fallback' : 'none (top of chain)';
      chainChanges.push({ employeeId: e.id, name: e.fullName, level: i + 1, before: a[i]?.label ?? none, after: b[i]?.label ?? none });
    }
  }
  const beforeCust = new Map(ws.customers.map((c) => [c.id, c.territoryNodeId]));
  const customersMoved = next.customers
    .filter((c) => beforeCust.get(c.id) !== c.territoryNodeId)
    .map((c) => ({ id: c.id, name: c.name, from: nodeById(ws, beforeCust.get(c.id))?.name ?? '—', to: nodeById(next, c.territoryNodeId)?.name ?? '—' }));
  const beforeAsg = new Map(ws.assignments.map((a) => [a.id, a]));
  let assignmentsClosed = 0;
  let assignmentsCreated = 0;
  for (const a of next.assignments) {
    const prev = beforeAsg.get(a.id);
    if (!prev) {
      if (a.effectiveTo === null) assignmentsCreated++;
    } else if (prev.effectiveTo === null && a.effectiveTo !== null) assignmentsClosed++;
  }
  const beforeNodes = new Map(ws.nodes.map((n) => [n.id, n]));
  let nodesAdded = 0;
  let nodesRetired = 0;
  let nodesReparented = 0;
  for (const n of next.nodes) {
    const prev = beforeNodes.get(n.id);
    if (!prev) nodesAdded++;
    else {
      if (prev.isActive && !n.isActive) nodesRetired++;
      if (prev.parentId !== n.parentId) nodesReparented++;
    }
  }
  const levelsChanged: string[] = [];
  const beforeLevels = new Map(ws.levels.map((l) => [l.id, l]));
  for (const l of next.levels) {
    const prev = beforeLevels.get(l.id);
    if (!prev) levelsChanged.push(`+ ${l.levelName}`);
    else if (prev.isActive && !l.isActive) levelsChanged.push(`− ${l.levelName}`);
    else if (prev.levelName !== l.levelName) levelsChanged.push(`${prev.levelName} → ${l.levelName}`);
  }
  return { ok: true, chainChanges, rerouted, customersMoved, assignmentsClosed, assignmentsCreated, nodesAdded, nodesRetired, nodesReparented, levelsChanged };
}

export function ImpactPreview({ impact, customersLabel, title = 'Impact preview' }: { impact: Impact | null; customersLabel: string; title?: string }) {
  if (!impact) return null;
  if (!impact.ok) {
    return (
      <Callout tone="danger" title="This change is blocked by the hierarchy engine">
        {impact.error}
      </Callout>
    );
  }
  const stats: { label: string; value: number; icon: typeof Users }[] = [
    { label: 'Nodes added', value: impact.nodesAdded, icon: GitBranch },
    { label: 'Nodes re-parented', value: impact.nodesReparented, icon: ArrowRight },
    { label: 'Nodes retired', value: impact.nodesRetired, icon: AlertTriangle },
    { label: 'Assignments closed', value: impact.assignmentsClosed, icon: Users },
    { label: 'Assignments created', value: impact.assignmentsCreated, icon: Users },
    { label: 'Approvals re-routed', value: impact.rerouted, icon: Inbox },
    { label: `${customersLabel} moved`, value: impact.customersMoved.length, icon: MapPin },
    { label: 'Reporting lines changed', value: impact.chainChanges.length, icon: Network },
  ];
  return (
    <div className="rounded-lg border border-line bg-slate-50/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-semibold">{title}</span>
        <span className="text-[11px] text-ink-3">Dry run on a copy — nothing is saved yet</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className={cn('rounded-md border bg-surface px-2 py-1.5', s.value ? 'border-brand-200' : 'border-line')}>
            <div className="text-[11px] leading-4 text-ink-3">{s.label}</div>
            <div className={cn('tabular text-base leading-6 font-semibold', !s.value && 'text-ink-4')}>{s.value}</div>
          </div>
        ))}
      </div>
      {impact.levelsChanged.length > 0 && <div className="mt-2 text-xs text-ink-2">Levels: {impact.levelsChanged.join(' · ')}</div>}
      {impact.chainChanges.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-xs font-medium text-ink-2">Reporting line changes (first approval level that differs)</div>
          <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">
            {impact.chainChanges.slice(0, 40).map((c) => (
              <li key={c.employeeId} className="rounded bg-surface px-2 py-1">
                <span className="font-medium text-ink">{c.name}</span>
                <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] text-ink-3">{c.level === 1 ? 'manager' : `level ${c.level}`}</span>
                <span className="text-ink-3">: {c.before}</span>
                <span className="mx-1 text-ink-4">→</span>
                <span className="text-ink-2">{c.after}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {impact.customersMoved.length > 0 && (
        <div className="mt-3">
          <div className="mb-1 text-xs font-medium text-ink-2">{customersLabel} changing territory</div>
          <ul className="max-h-28 space-y-0.5 overflow-y-auto text-xs text-ink-2">
            {impact.customersMoved.slice(0, 25).map((c) => (
              <li key={c.id}>
                {c.name}: {c.from} → {c.to}
              </li>
            ))}
            {impact.customersMoved.length > 25 && <li className="text-ink-3">+{impact.customersMoved.length - 25} more</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ runner */

/**
 * Execute a hierarchy change in one atomic mutateWs: the recipe may set `summary` (e.g. from the
 * RestructureEvent the engine returns); orphaned approvals are re-routed afterwards.
 */
export function runHierarchyChange(
  recipe: (d: Workspace, setSummary: (s: string) => void) => void,
  opts: { summary: string; action: string; target: string; actor: string; after?: unknown; reason?: string },
): boolean {
  const config = { area: 'HIERARCHY' as const, summary: opts.summary };
  const audit = { module: 'Hierarchy', action: opts.action, target: opts.target, after: opts.after as unknown, reason: opts.reason };
  return mutateWs(
    (d) => {
      const ws = d as Workspace;
      recipe(ws, (s) => {
        config.summary = s;
        audit.after = audit.after ?? { summary: s };
      });
      const moved = rerouteOrphanedApprovals(ws, opts.actor);
      if (moved) config.summary += ` · ${moved} approval(s) re-routed`;
    },
    { config, audit },
  );
}

export function levelNameOf(ws: Workspace, tree: TreeKey, levelNo: number): string {
  return activeLevels(ws, tree)[levelNo - 1]?.levelName ?? `Level ${levelNo}`;
}
