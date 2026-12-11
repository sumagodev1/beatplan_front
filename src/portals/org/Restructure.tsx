import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowRightLeft, CalendarClock, Combine, GitFork, History, MoveRight, Split, Workflow } from 'lucide-react';
import type { NodeAssignment, RestructureEvent, RestructureOp, TreeKey, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { fmtDate, fmtDateTime, relativeTime, todayISO } from '@/lib/time';
import {
  activeAssignments, activeLevels, childrenOf, descendantsOf, levelById, levelNoOf, nodeById, opAddNode, opAssign, opDeactivateNode, opEndAssignment, opMoveNode, TREE_LABEL,
} from '@/lib/hierarchy';
import { useWorkspace, useWriteBlock } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { usePerms, useTerm } from '@/hooks';
import { Badge, Button, Callout, Checkbox, DataTable, EmptyState, Field, Input, PageHeader, Panel, Segmented, Select, StatCard, Switch, Tabs, type Column } from '@/components/ui';
import { NodePath, roleName } from '@/components/domain/Common';
import { ImpactPreview, NodeSelect, runHierarchyChange, simulateImpact, TreeSwitch, useOpCtx } from '@/features/hierarchy/shared';

type OpKey = 'move' | 'transfer' | 'merge' | 'split';
type TabKey = 'guided' | 'log' | 'history';

const OPS: { key: OpKey; title: string; icon: typeof MoveRight; desc: string }[] = [
  { key: 'move', title: 'Move a subtree', icon: MoveRight, desc: 'Re-parent a node and everything below it.' },
  { key: 'transfer', title: 'Transfer an employee', icon: ArrowRightLeft, desc: 'End one assignment and start another, keeping history.' },
  { key: 'merge', title: 'Merge two nodes', icon: Combine, desc: 'Children, people and records move to the target; the source retires.' },
  { key: 'split', title: 'Split a node', icon: Split, desc: 'Create a sibling and move selected children or records into it.' },
];

const OP_TONE: Partial<Record<RestructureOp, 'blue' | 'green' | 'amber' | 'red' | 'violet' | 'sky' | 'teal' | 'neutral'>> = {
  ADD_LEVEL: 'green',
  INSERT_LEVEL: 'violet',
  COLLAPSE_LEVEL: 'amber',
  REMOVE_LEAF_LEVEL: 'red',
  RENAME_LEVEL: 'neutral',
  ADD_NODE: 'green',
  EDIT_NODE: 'neutral',
  MOVE_NODE: 'blue',
  DEACTIVATE_NODE: 'red',
  ASSIGN: 'teal',
  UNASSIGN: 'amber',
};

export default function RestructurePage() {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TabKey) || 'guided';
  const canRun = perms.has('hierarchy.restructure.execute');
  const last30 = ws.restructureLog.filter((e) => Date.now() - new Date(e.at).getTime() < 30 * 86400000).length;

  return (
    <>
      <PageHeader
        icon={GitFork}
        title="Hierarchy restructuring"
        description="Guided reorganisations with a dry-run impact preview: reporting lines, re-routed approvals and territory changes are shown before anything is saved. Every execution is one atomic, versioned change."
        breadcrumbs={[{ label: 'Hierarchy builder', to: '/org/hierarchy' }, { label: 'Restructuring' }]}
      />
      {block && <Callout tone="warning" className="mb-4" title="Read-only">{block}</Callout>}
      {!canRun && (
        <Callout tone="neutral" className="mb-4" title="View only">
          Executing restructures requires the permission <span className="font-mono">hierarchy.restructure.execute</span>. You can still preview impact and browse history.
        </Callout>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Restructure events" value={ws.restructureLog.length} icon={History} hint="All time" />
        <StatCard label="Last 30 days" value={last30} icon={CalendarClock} hint="Changes logged" />
        <StatCard label="Config version" value={`v${ws.configVersion}`} icon={Workflow} hint="Bumped on every change" />
        <StatCard label="Closed assignments" value={ws.assignments.filter((a) => a.effectiveTo !== null).length} icon={ArrowRightLeft} hint="Kept for history" />
      </div>
      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => setParams({ tab: k }, { replace: true })}
        items={[
          { key: 'guided', label: 'Guided operations', icon: GitFork },
          { key: 'log', label: 'Restructure log', icon: History, count: ws.restructureLog.length },
          { key: 'history', label: 'Historical assignments', icon: CalendarClock },
        ]}
      />
      {tab === 'guided' && <GuidedOps ws={ws} canRun={canRun} />}
      {tab === 'log' && <RestructureLog ws={ws} />}
      {tab === 'history' && <HistoricalAssignments ws={ws} />}
    </>
  );
}

/* ------------------------------------------------------------------ guided ops */

function GuidedOps({ ws, canRun }: { ws: Workspace; canRun: boolean }) {
  const [op, setOp] = useState<OpKey>('move');
  const [tree, setTree] = useState<TreeKey>('ORG_REPORTING');
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <div className="space-y-2">
        {OPS.map((o) => (
          <button
            key={o.key}
            type="button"
            onClick={() => setOp(o.key)}
            className={cn('flex w-full items-start gap-3 rounded-xl border bg-surface p-3 text-left shadow-card transition-colors', op === o.key ? 'border-brand-400 ring-1 ring-brand-200' : 'border-line hover:border-line-strong')}
          >
            <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', op === o.key ? 'bg-brand-600 text-brand-contrast' : 'bg-slate-100 text-ink-2')}>
              <o.icon size={16} />
            </span>
            <span>
              <span className="block text-[13px] font-semibold">{o.title}</span>
              <span className="block text-xs text-ink-3">{o.desc}</span>
            </span>
          </button>
        ))}
      </div>
      <Panel
        title={OPS.find((o) => o.key === op)!.title}
        description={TREE_LABEL[tree]}
        actions={op !== 'transfer' ? <TreeSwitch size="sm" value={tree} onChange={setTree} /> : undefined}
      >
        <div className="p-4">
          {op === 'move' && <MoveOp key={tree} ws={ws} tree={tree} canRun={canRun} />}
          {op === 'transfer' && <TransferOp ws={ws} canRun={canRun} />}
          {op === 'merge' && <MergeOp key={tree} ws={ws} tree={tree} canRun={canRun} />}
          {op === 'split' && <SplitOp key={tree} ws={ws} tree={tree} canRun={canRun} />}
        </div>
      </Panel>
    </div>
  );
}

function ExecuteBar({ canRun, disabled, onRun, label }: { canRun: boolean; disabled: boolean; onRun: () => void; label: string }) {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
      {!canRun && <span className="text-xs text-ink-3">Requires hierarchy.restructure.execute</span>}
      <Button variant="primary" disabled={disabled || !canRun} onClick={onRun} title={!canRun ? 'Requires hierarchy.restructure.execute' : undefined}>
        {label}
      </Button>
    </div>
  );
}

function MoveOp({ ws, tree, canRun }: { ws: Workspace; tree: TreeKey; canRun: boolean }) {
  const ctx = useOpCtx();
  const term = useTerm();
  const [nodeId, setNodeId] = useState('');
  const [target, setTarget] = useState('');
  const node = nodeById(ws, nodeId);
  const parentLevel = node ? activeLevels(ws, tree)[levelNoOf(ws, node.levelId) - 2] : undefined;
  const impact = useMemo(() => (nodeId && target ? simulateImpact(ws, (d) => void opMoveNode(d, ctx, nodeId, target)) : null), [ws, ctx, nodeId, target]);
  const run = () => {
    if (runHierarchyChange((d, set) => set(opMoveNode(d, ctx, nodeId, target).summary), { summary: 'Moved subtree', action: 'hierarchy.restructure_move', target: node?.name ?? '', actor: ctx.actor, after: { to: nodeById(ws, target)?.name } })) {
      toast.success('Subtree moved', `${node?.name} and ${descendantsOf(ws, nodeId).length} descendant node(s) re-parented.`);
      setNodeId('');
      setTarget('');
    }
  };
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Node to move">
          <NodeSelect ws={ws} tree={tree} value={nodeId} onChange={(v) => { setNodeId(v); setTarget(''); }} filter={(n) => Boolean(n.parentId)} />
        </Field>
        <Field label={`New parent${parentLevel ? ` (${parentLevel.levelName})` : ''}`}>
          <NodeSelect ws={ws} tree={tree} value={target} onChange={setTarget} filter={(n) => Boolean(node) && n.levelId === parentLevel?.id && n.id !== node?.parentId} placeholder={node ? 'Select new parent…' : 'Pick a node first'} />
        </Field>
      </div>
      {node && <p className="mt-2 text-xs text-ink-3">Subtree size: {descendantsOf(ws, node.id, true).length} node(s), {activeAssignments(ws).filter((a) => descendantsOf(ws, node.id, true).some((d) => d.id === a.nodeId)).length} assignment(s).</p>}
      <div className="mt-3">
        <ImpactPreview impact={impact} customersLabel={term.customers} />
      </div>
      <ExecuteBar canRun={canRun} disabled={!impact?.ok} onRun={run} label="Execute move" />
    </>
  );
}

function TransferOp({ ws, canRun }: { ws: Workspace; canRun: boolean }) {
  const ctx = useOpCtx();
  const term = useTerm();
  const [userId, setUserId] = useState('');
  const [fromId, setFromId] = useState('');
  const [toNode, setToNode] = useState('');
  const [roleId, setRoleId] = useState('');
  const emp = ws.employees.find((e) => e.id === userId);
  const mine = activeAssignments(ws).filter((a) => a.userId === userId);
  const from = mine.find((a) => a.id === fromId) ?? (mine.length === 1 ? mine[0] : undefined);
  const fromNode = nodeById(ws, from?.nodeId);
  const role = roleId || from?.roleId || '';
  const impact = useMemo(
    () =>
      from && toNode && role
        ? simulateImpact(ws, (d) => {
            opAssign(d, ctx, { nodeId: toNode, userId, roleId: role, isPrimary: from.isPrimary, note: `Transferred from ${fromNode?.name}` });
            opEndAssignment(d, ctx, from.id);
          })
        : null,
    [ws, ctx, from, toNode, role, userId, fromNode],
  );
  const run = () => {
    if (!from) return;
    const target = nodeById(ws, toNode);
    if (
      runHierarchyChange(
        (d, set) => {
          opAssign(d, ctx, { nodeId: toNode, userId, roleId: role, isPrimary: from.isPrimary, note: `Transferred from ${fromNode?.name}` });
          opEndAssignment(d, ctx, from.id);
          set(`Transferred ${emp?.fullName} from “${fromNode?.name}” to “${target?.name}”`);
        },
        { summary: 'Transferred employee', action: 'hierarchy.transfer', target: emp?.fullName ?? '', actor: ctx.actor, after: { from: fromNode?.name, to: target?.name, role: roleName(ws, role) } },
      )
    ) {
      toast.success('Transfer complete', `${emp?.fullName} now reports through ${target?.name}. The old assignment is end-dated.`);
      setFromId('');
      setToNode('');
    }
  };
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Employee">
          <Select
            value={userId}
            onChange={(v) => {
              setUserId(v);
              setFromId('');
              setToNode('');
              setRoleId('');
            }}
            placeholder="Select employee…"
            options={ws.employees.filter((e) => e.status === 'ACTIVE' && activeAssignments(ws).some((a) => a.userId === e.id)).map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))}
          />
        </Field>
        <Field label="From assignment">
          <Select
            value={from?.id ?? ''}
            onChange={setFromId}
            placeholder={userId ? 'Select current assignment…' : 'Pick an employee first'}
            options={mine.map((a) => ({ value: a.id, label: `${nodeById(ws, a.nodeId)?.name} · ${roleName(ws, a.roleId)}${a.isPrimary ? ' (primary)' : ''}` }))}
          />
        </Field>
        <Field label="To node">
          {fromNode ? (
            <NodeSelect ws={ws} tree={fromNode.treeKey} value={toNode} onChange={setToNode} filter={(n) => n.id !== fromNode.id} />
          ) : (
            <Select value="" onChange={() => undefined} options={[]} placeholder="Pick the assignment first" disabled />
          )}
        </Field>
        <Field label="Role at new node">
          <Select value={role} onChange={setRoleId} options={ws.roles.filter((r) => r.isActive).map((r) => ({ value: r.id, label: r.name }))} placeholder="Same role" />
        </Field>
      </div>
      <div className="mt-3">
        <ImpactPreview impact={impact} customersLabel={term.customers} />
      </div>
      <ExecuteBar canRun={canRun} disabled={!impact?.ok} onRun={run} label="Execute transfer" />
    </>
  );
}

function MergeOp({ ws, tree, canRun }: { ws: Workspace; tree: TreeKey; canRun: boolean }) {
  const ctx = useOpCtx();
  const term = useTerm();
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const source = nodeById(ws, sourceId);
  const target = nodeById(ws, targetId);
  const recipe = (d: Workspace) => {
    if (!source || !target) return;
    for (const c of childrenOf(d, source.id)) opMoveNode(d, ctx, c.id, target.id);
    for (const a of d.assignments.filter((x) => x.nodeId === source.id && x.effectiveTo === null)) {
      if (!d.assignments.some((x) => x.nodeId === target.id && x.userId === a.userId && x.roleId === a.roleId && x.effectiveTo === null)) {
        opAssign(d, ctx, { nodeId: target.id, userId: a.userId, roleId: a.roleId, isPrimary: a.isPrimary, note: `Merged from ${source.name}` });
      }
    }
    for (const cu of d.customers) if (cu.territoryNodeId === source.id) cu.territoryNodeId = target.id;
    for (const e of d.employees) if (e.territoryNodeIds.includes(source.id)) e.territoryNodeIds = Array.from(new Set(e.territoryNodeIds.map((t) => (t === source.id ? target.id : t))));
    opDeactivateNode(d, ctx, source.id);
  };
  const impact = useMemo(() => (source && target ? simulateImpact(ws, recipe) : null), [ws, sourceId, targetId]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = () => {
    if (runHierarchyChange((d, set) => {
      recipe(d);
      set(`Merged “${source?.name}” into “${target?.name}”`);
    }, { summary: 'Merged nodes', action: 'hierarchy.merge', target: `${source?.name} → ${target?.name}`, actor: ctx.actor })) {
      toast.success('Nodes merged', `${source?.name} is retired; its children, people and ${term.customers.toLowerCase()} now belong to ${target?.name}.`);
      setSourceId('');
      setTargetId('');
    }
  };
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Source node (will retire)">
          <NodeSelect ws={ws} tree={tree} value={sourceId} onChange={(v) => { setSourceId(v); setTargetId(''); }} />
        </Field>
        <Field label="Merge into (same level)">
          <NodeSelect ws={ws} tree={tree} value={targetId} onChange={setTargetId} filter={(n) => Boolean(source) && n.levelId === source?.levelId && n.id !== source?.id} placeholder={source ? 'Select target…' : 'Pick the source first'} />
        </Field>
      </div>
      {source && (
        <p className="mt-2 text-xs text-ink-3">
          {source.name}: {childrenOf(ws, source.id).length} child node(s), {activeAssignments(ws).filter((a) => a.nodeId === source.id).length} assignment(s), {ws.customers.filter((c) => c.territoryNodeId === source.id).length} {term.customers.toLowerCase()}.
        </p>
      )}
      <div className="mt-3">
        <ImpactPreview impact={impact} customersLabel={term.customers} />
      </div>
      <ExecuteBar canRun={canRun} disabled={!impact?.ok} onRun={run} label="Execute merge" />
    </>
  );
}

function SplitOp({ ws, tree, canRun }: { ws: Workspace; tree: TreeKey; canRun: boolean }) {
  const ctx = useOpCtx();
  const term = useTerm();
  const [sourceId, setSourceId] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const source = nodeById(ws, sourceId);
  const kids = source ? childrenOf(ws, source.id) : [];
  const isLeaf = source ? kids.length === 0 : false;
  const custs = source && isLeaf ? ws.customers.filter((c) => c.territoryNodeId === source.id) : [];
  const recipe = (d: Workspace) => {
    if (!source || !name.trim()) return;
    const sib = opAddNode(d, ctx, { tree, parentId: source.parentId, name: name.trim() });
    if (sib.levelId !== source.levelId) throw new Error('The new sibling would land on a different level');
    if (isLeaf) {
      for (const c of d.customers) if (picked.includes(c.id)) c.territoryNodeId = sib.id;
    } else {
      for (const id of picked) opMoveNode(d, ctx, id, sib.id);
    }
  };
  const impact = useMemo(() => (source && name.trim() ? simulateImpact(ws, recipe) : null), [ws, sourceId, name, picked]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = () => {
    if (runHierarchyChange((d, set) => {
      recipe(d);
      set(`Split “${source?.name}”: new sibling “${name.trim()}” with ${picked.length} ${isLeaf ? term.customers.toLowerCase() : 'child node(s)'}`);
    }, { summary: 'Split node', action: 'hierarchy.split', target: source?.name ?? '', actor: ctx.actor, after: { newNode: name.trim(), moved: picked.length } })) {
      toast.success('Node split', `${name.trim()} created next to ${source?.name}. Assign someone to it from Node assignments.`);
      setName('');
      setPicked([]);
    }
  };
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Node to split">
          <NodeSelect ws={ws} tree={tree} value={sourceId} onChange={(v) => { setSourceId(v); setPicked([]); }} />
        </Field>
        <Field label={`New sibling ${source ? levelById(ws, source.levelId)?.levelName ?? 'node' : 'node'} name`}>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={source ? `${source.name} B` : 'Name'} />
        </Field>
      </div>
      {source && (
        <div className="mt-3">
          <div className="mb-1 flex items-center justify-between text-[13px] font-medium text-ink-2">
            <span>{isLeaf ? `${term.customers} to move into the new node` : 'Child nodes to move into the new node'}</span>
            <span className="text-xs font-normal text-ink-3">{picked.length} selected</span>
          </div>
          <div className="max-h-56 overflow-y-auto rounded-lg border border-line p-2">
            {(isLeaf ? custs.map((c) => ({ id: c.id, label: c.name })) : kids.map((k) => ({ id: k.id, label: k.name }))).map((x) => (
              <div key={x.id} className="py-0.5">
                <Checkbox checked={picked.includes(x.id)} onChange={(v) => setPicked((p) => (v ? [...p, x.id] : p.filter((i) => i !== x.id)))} label={x.label} />
              </div>
            ))}
            {(isLeaf ? custs.length : kids.length) === 0 && <p className="py-2 text-center text-xs text-ink-3">Nothing to move — the new node will start empty.</p>}
          </div>
        </div>
      )}
      <div className="mt-3">
        <ImpactPreview impact={impact} customersLabel={term.customers} />
      </div>
      <ExecuteBar canRun={canRun} disabled={!impact?.ok || !name.trim()} onRun={run} label="Execute split" />
    </>
  );
}

/* ------------------------------------------------------------------ log */

function RestructureLog({ ws }: { ws: Workspace }) {
  const [tree, setTree] = useState<'ALL' | TreeKey>('ALL');
  const [op, setOp] = useState('');
  const rows = ws.restructureLog.filter((e) => (tree === 'ALL' || e.treeKey === tree) && (!op || e.op === op));
  const ops = Array.from(new Set(ws.restructureLog.map((e) => e.op)));
  const cols: Column<RestructureEvent>[] = [
    { key: 'at', header: 'When', sortValue: (e) => e.at, cell: (e) => <span title={fmtDateTime(e.at)}>{relativeTime(e.at)}</span> },
    { key: 'op', header: 'Operation', sortValue: (e) => e.op, cell: (e) => <Badge tone={OP_TONE[e.op] ?? 'neutral'}>{e.op.replace(/_/g, ' ').toLowerCase()}</Badge> },
    { key: 'tree', header: 'Tree', sortValue: (e) => e.treeKey, cell: (e) => <span className="text-xs text-ink-2">{e.treeKey === 'TERRITORY' ? 'Territory' : 'Reporting'}</span>, hideBelow: 'sm' },
    { key: 'summary', header: 'Summary', sortable: false, cell: (e) => <span className="text-[13px]">{e.summary}</span> },
    { key: 'actor', header: 'Actor', sortValue: (e) => e.actor, cell: (e) => <span className="text-ink-2">{e.actor}</span>, hideBelow: 'md' },
    { key: 'nodes', header: 'Nodes', align: 'right', sortValue: (e) => e.affectedNodes, cell: (e) => e.affectedNodes, hideBelow: 'lg' },
    { key: 'closure', header: 'Closure rows', align: 'right', sortValue: (e) => e.closureRowsRebuilt, cell: (e) => e.closureRowsRebuilt, hideBelow: 'lg' },
    { key: 'v', header: 'Version', align: 'right', sortValue: (e) => e.configVersion, cell: (e) => <span className="font-mono text-xs">v{e.configVersion}</span> },
  ];
  return (
    <Panel
      title="Restructure log"
      description="Append-only list of structural changes. Closure rows = ancestor/descendant paths rebuilt for the affected subtree."
      actions={
        <>
          <Segmented size="sm" value={tree} onChange={setTree} options={[{ key: 'ALL', label: 'All' }, { key: 'ORG_REPORTING', label: 'Reporting' }, { key: 'TERRITORY', label: 'Territory' }]} />
          <Select selectSize="sm" className="w-44" value={op} onChange={setOp} placeholder="All operations" options={ops.map((o) => ({ value: o, label: o.replace(/_/g, ' ').toLowerCase() }))} />
        </>
      }
    >
      <DataTable rows={rows} columns={cols} rowKey={(e) => e.id} initialSort={{ key: 'at', dir: 'desc' }} emptyTitle="No restructure events" />
    </Panel>
  );
}

/* ------------------------------------------------------------------ as-of history */

function HistoricalAssignments({ ws }: { ws: Workspace }) {
  const [tree, setTree] = useState<TreeKey>('ORG_REPORTING');
  const earliest = ws.assignments.reduce((m, a) => (a.effectiveFrom < m ? a.effectiveFrom : m), todayISO()).slice(0, 10);
  const [asOf, setAsOf] = useState(todayISO());
  const [diffOnly, setDiffOnly] = useState(false);
  const endOfDay = `${asOf}T23:59:59.999Z`;
  const activeAt = (a: NodeAssignment, ref: string) => a.effectiveFrom <= ref && (a.effectiveTo === null || a.effectiveTo > ref);
  const nowRef = new Date().toISOString();
  const inTree = ws.assignments.filter((a) => nodeById(ws, a.nodeId)?.treeKey === tree);
  const thenRows = inTree.filter((a) => activeAt(a, endOfDay));
  const nowIds = new Set(inTree.filter((a) => activeAt(a, nowRef)).map((a) => a.id));
  const thenIds = new Set(thenRows.map((a) => a.id));
  const rows = diffOnly ? [...thenRows.filter((a) => !nowIds.has(a.id)), ...inTree.filter((a) => nowIds.has(a.id) && !thenIds.has(a.id))] : thenRows;
  const status = (a: NodeAssignment) => (thenIds.has(a.id) && nowIds.has(a.id) ? 'same' : thenIds.has(a.id) ? 'ended' : 'new');
  const cols: Column<NodeAssignment>[] = [
    { key: 'user', header: 'Person', sortValue: (a) => ws.employees.find((e) => e.id === a.userId)?.fullName ?? '', cell: (a) => <span className="font-medium">{ws.employees.find((e) => e.id === a.userId)?.fullName ?? '—'}</span> },
    { key: 'node', header: 'Node then', sortable: false, cell: (a) => <NodePath ws={ws} nodeId={a.nodeId} /> },
    { key: 'role', header: 'Role', sortValue: (a) => roleName(ws, a.roleId), cell: (a) => roleName(ws, a.roleId), hideBelow: 'sm' },
    { key: 'from', header: 'From', sortValue: (a) => a.effectiveFrom, cell: (a) => fmtDate(a.effectiveFrom), hideBelow: 'md' },
    { key: 'to', header: 'To', sortValue: (a) => a.effectiveTo ?? '9999', cell: (a) => (a.effectiveTo ? fmtDate(a.effectiveTo) : '—'), hideBelow: 'md' },
    {
      key: 'today',
      header: 'Compared with today',
      sortValue: (a) => status(a),
      cell: (a) => {
        const s = status(a);
        return s === 'same' ? <span className="text-xs text-ink-3">Unchanged</span> : s === 'ended' ? <Badge tone="amber">Ended since</Badge> : <Badge tone="green">New since</Badge>;
      },
    },
  ];
  return (
    <Panel
      title="Who was assigned where — as of a date"
      description="Effective-dated assignments let reports reproduce the organisation exactly as it was on any day, even after restructures."
      actions={<TreeSwitch size="sm" value={tree} onChange={setTree} />}
    >
      <div className="flex flex-wrap items-end gap-4 border-b border-line px-4 py-3">
        <Field label="As of date">
          <Input type="date" value={asOf} min={earliest} max={todayISO()} onChange={(e) => setAsOf(e.target.value || todayISO())} className="w-44" />
        </Field>
        <Switch checked={diffOnly} onChange={setDiffOnly} label={<span className="text-[13px] font-normal">Only differences vs today</span>} />
        <span className="ml-auto text-xs text-ink-3">
          {thenRows.length} active assignment(s) on {fmtDate(asOf)} · {Array.from(thenIds).filter((id) => !nowIds.has(id)).length} ended since · {Array.from(nowIds).filter((id) => !thenIds.has(id)).length} started since
        </span>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon={CalendarClock} title={diffOnly ? 'No differences' : 'No assignments on this date'} description={diffOnly ? 'The organisation on that date matches today.' : 'Pick a later date.'} compact />
      ) : (
        <DataTable rows={rows} columns={cols} rowKey={(a) => a.id} pageSize={12} rowClassName={(a) => (status(a) === 'ended' ? 'bg-amber-50/40' : status(a) === 'new' ? 'bg-emerald-50/40' : undefined)} />
      )}
    </Panel>
  );
}
