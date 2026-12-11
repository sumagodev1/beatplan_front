import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import {
  ArrowDownToLine, ArrowUp, ChevronsDownUp, ChevronsUpDown, CornerDownRight, FoldVertical, GitBranch, Layers, MoreHorizontal, MoveRight,
  Network, PencilLine, Plus, Power, Rows3, Trash2, UserCog,
} from 'lucide-react';
import type { HierarchyLevel, RestructureEvent, TreeKey, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { fmtDate, relativeTime } from '@/lib/time';
import {
  activeLevels, assignmentsAt, checkAddChild, checkAddLevel, childrenOf, descendantsOf, levelById, levelNoOf, levelUsage, nextLevelBelow, nodeById,
  opAddLevel, opAddNode, opCollapseLevel, opDeactivateNode, opInsertLevel, opMoveNode, opRemoveLeafLevel, opRenameLevel, opUpdateNode, pathOf, quotaFor, TREE_LABEL,
} from '@/lib/hierarchy';
import { useWorkspace, useWriteBlock } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { usePerms, useTenant, useTerm } from '@/hooks';
import {
  Badge, Button, Callout, Checkbox, Dialog, EmptyState, Field, IconButton, Input, Menu, PageHeader, Panel, QuotaMeter, SearchInput, Select, StatCard, Switch, Timeline,
} from '@/components/ui';
import { PersonCell, roleName } from '@/components/domain/Common';
import { HierarchyTree, ImpactPreview, LevelBadge, NodeSelect, runHierarchyChange, simulateImpact, TreeSwitch, useExpansion, useOpCtx } from '@/features/hierarchy/shared';

type DialogState =
  | { kind: 'add-child'; parentId: string | null }
  | { kind: 'edit'; nodeId: string }
  | { kind: 'move'; nodeId: string }
  | { kind: 'deactivate'; nodeId: string }
  | { kind: 'rename-level'; levelId: string }
  | { kind: 'add-level' }
  | { kind: 'insert-level'; levelId: string }
  | { kind: 'collapse-level'; levelId: string }
  | { kind: 'remove-leaf'; levelId: string }
  | null;

export default function HierarchyBuilderPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const perms = usePerms();
  const block = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const tree: TreeKey = params.get('tree') === 'TERRITORY' ? 'TERRITORY' : 'ORG_REPORTING';
  const selectedId = params.get('node');
  const [query, setQuery] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const exp = useExpansion(ws, tree, 3);

  const select = (id: string | null, t: TreeKey = tree) => {
    const next = new URLSearchParams(params);
    next.set('tree', t);
    if (id) next.set('node', id);
    else next.delete('node');
    setParams(next, { replace: true });
    if (id) exp.expandTo(id);
  };

  useEffect(() => {
    if (selectedId) exp.expandTo(selectedId);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const selected = nodeById(ws, selectedId);
  // Without ?node= the root of the current tree is shown, so the panel is never empty.
  const nodeSelected = selected && selected.treeKey === tree ? selected : selectedId ? undefined : ws.nodes.find((n) => n.treeKey === tree && n.isActive && !n.parentId);

  const levels = activeLevels(ws, tree);
  const treeNodeList = ws.nodes.filter((n) => n.treeKey === tree && n.isActive);
  const assignedNodeIds = new Set(ws.assignments.filter((a) => a.effectiveTo === null).map((a) => a.nodeId));
  const people = new Set(ws.assignments.filter((a) => a.effectiveTo === null && treeNodeList.some((n) => n.id === a.nodeId)).map((a) => a.userId));
  const vacant = treeNodeList.filter((n) => !assignedNodeIds.has(n.id)).length;
  const lastChange = ws.restructureLog.find((r) => r.treeKey === tree);

  const canNode = perms.has('hierarchy.node.manage');
  const canLevel = perms.has('hierarchy.level.manage');

  return (
    <>
      <PageHeader
        icon={Network}
        title="Hierarchy builder"
        description="Dynamic hierarchy engine — unlimited levels with your own names, parent–child nodes, node-wise people and roles. Every change is versioned and respects the quotas set by Super Admin."
        actions={
          <>
            <TreeSwitch value={tree} onChange={(t) => select(null, t)} />
            {canNode && (
              <Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'add-child', parentId: null })} disabled={levels.length === 0}>
                Add top-level node
              </Button>
            )}
          </>
        }
      />
      {block && <Callout tone="warning" className="mb-4" title="Read-only">{block}</Callout>}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Levels in use" value={`${levels.length} / ${tenant.maxHierarchyLevels}`} icon={Layers} hint="Max set by Super Admin" />
        <StatCard label="Active nodes" value={treeNodeList.length} icon={GitBranch} hint={TREE_LABEL[tree]} />
        <StatCard label="People placed" value={people.size} icon={UserCog} hint="Active node assignments" />
        <StatCard label="Vacant nodes" value={vacant} icon={Rows3} hint={tree === 'ORG_REPORTING' ? 'No one assigned' : 'No field owner'} />
        <StatCard label="Last change" value={lastChange ? relativeTime(lastChange.at) : '—'} icon={Network} hint={lastChange ? lastChange.op.replace(/_/g, ' ').toLowerCase() : 'No changes'} className="col-span-2 lg:col-span-1" />
      </div>

      <LevelsPanel ws={ws} tree={tree} canLevel={canLevel} onDialog={setDialog} />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_400px]">
        <Panel
          title={TREE_LABEL[tree]}
          description="Expand, collapse and select a node to see its path, people and quota usage."
          actions={
            <>
              <IconButton icon={ChevronsUpDown} label="Expand all" size="sm" variant="secondary" onClick={exp.expandAll} />
              <IconButton icon={ChevronsDownUp} label="Collapse all" size="sm" variant="secondary" onClick={exp.collapseAll} />
            </>
          }
        >
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
            <SearchInput value={query} onChange={setQuery} placeholder="Search node, code or person…" className="min-w-[200px] flex-1" />
            <Switch size="sm" checked={showInactive} onChange={setShowInactive} label={<span className="text-xs font-normal text-ink-2">Show retired</span>} />
          </div>
          <div className="max-h-[640px] overflow-y-auto px-2">
            <HierarchyTree
              ws={ws}
              tree={tree}
              expanded={exp.expanded}
              onToggle={exp.toggle}
              selectedId={nodeSelected?.id ?? null}
              onSelect={(id) => select(id)}
              query={query}
              showInactive={showInactive}
              emptyText={levels.length ? 'No nodes yet — add a top-level node.' : 'Define a level first.'}
            />
          </div>
        </Panel>
        <div className="lg:sticky lg:top-0 lg:self-start">
          {nodeSelected ? (
            <NodePanel ws={ws} nodeId={nodeSelected.id} canNode={canNode} onSelect={(id) => select(id)} onDialog={setDialog} />
          ) : (
            <Panel title="Node details">
              <EmptyState icon={Network} title="Select a node" description="Pick any node in the tree to navigate up and down, manage its children and see quota usage." compact />
            </Panel>
          )}
        </div>
      </div>

      <HierarchyDialogs ws={ws} tree={tree} dialog={dialog} onClose={() => setDialog(null)} onSelect={(id) => select(id)} />
    </>
  );
}

/* ------------------------------------------------------------------ levels */

function LevelsPanel({ ws, tree, canLevel, onDialog }: { ws: Workspace; tree: TreeKey; canLevel: boolean; onDialog: (d: DialogState) => void }) {
  const tenant = useTenant();
  const usage = levelUsage(ws, tenant, tree);
  const addBlock = checkAddLevel(ws, tenant, tree);
  const leaf = usage[usage.length - 1];
  return (
    <Panel
      title="Levels"
      description={`${usage.length} of ${tenant.maxHierarchyLevels} levels used in this tree · quotas per level are assigned by Super Admin`}
      actions={
        canLevel ? (
          <Button size="sm" icon={ArrowDownToLine} onClick={() => onDialog({ kind: 'add-level' })} disabled={Boolean(addBlock)} title={addBlock ?? undefined}>
            Add level at bottom
          </Button>
        ) : (
          <Badge tone="neutral">Requires hierarchy.level.manage</Badge>
        )
      }
    >
      {usage.length === 0 ? (
        <EmptyState icon={Layers} title="No levels defined" description="Add the first level (for example Zone or Region) to start building the tree." compact action={canLevel && <Button size="sm" variant="primary" onClick={() => onDialog({ kind: 'add-level' })}>Add first level</Button>} />
      ) : (
        <ol className="divide-y divide-line">
          {usage.map((u, i) => {
            const isLeaf = i === usage.length - 1;
            const isRoot = i === 0;
            return (
              <li key={u.level.id} className="grid grid-cols-1 items-center gap-x-4 gap-y-2 px-4 py-2.5 md:grid-cols-[minmax(180px,1.1fr)_repeat(3,minmax(120px,1fr))_auto]">
                <div className="flex min-w-0 items-center gap-2.5">
                  <LevelBadge ws={ws} levelId={u.level.id} short />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold">{u.level.levelName}</div>
                    <div className="text-xs text-ink-3">
                      {u.nodeCount} node{u.nodeCount === 1 ? '' : 's'} · order {u.level.levelOrder}
                      {isRoot ? ' · root' : isLeaf ? ' · leaf' : ''}
                    </div>
                  </div>
                </div>
                <QuotaMeter used={u.userCount} limit={u.quota?.maxUsersInLevel ?? null} label="People at level" />
                <QuotaMeter used={u.maxUsersOnNode} limit={u.quota?.maxUsersPerNode ?? null} label="Busiest node" />
                <QuotaMeter used={u.maxChildrenOnNode} limit={isLeaf ? null : u.quota?.maxChildNodes ?? null} label={isLeaf ? 'Children (leaf)' : 'Widest branch'} />
                <div className="flex items-center justify-end gap-1">
                  {canLevel && (
                    <Menu
                      width={250}
                      items={[
                        { label: 'Rename level', icon: PencilLine, onClick: () => onDialog({ kind: 'rename-level', levelId: u.level.id }) },
                        { label: isLeaf ? 'Insert level below (use Add level)' : `Insert level below ${u.level.levelName}`, icon: CornerDownRight, disabled: isLeaf || Boolean(addBlock), hint: addBlock ? 'quota' : undefined, onClick: () => onDialog({ kind: 'insert-level', levelId: u.level.id }) },
                        { label: 'Collapse level', icon: FoldVertical, disabled: isRoot || isLeaf, hint: isRoot ? 'root' : isLeaf ? 'leaf' : undefined, onClick: () => onDialog({ kind: 'collapse-level', levelId: u.level.id }) },
                        { label: 'Remove leaf level', icon: Trash2, danger: true, disabled: !isLeaf || usage.length <= 1, onClick: () => onDialog({ kind: 'remove-leaf', levelId: u.level.id }) },
                      ]}
                      trigger={(p) => <IconButton icon={MoreHorizontal} label={`Actions for ${u.level.levelName}`} size="sm" {...p} />}
                    />
                  )}
                </div>
                {!isLeaf && canLevel && (
                  <div className="md:col-span-5">
                    <button
                      type="button"
                      disabled={Boolean(addBlock)}
                      title={addBlock ?? `Insert a new level between ${u.level.levelName} and ${usage[i + 1].level.levelName}`}
                      onClick={() => onDialog({ kind: 'insert-level', levelId: u.level.id })}
                      className="inline-flex items-center gap-1 rounded text-[11px] font-medium text-ink-4 hover:text-brand-700 disabled:cursor-not-allowed disabled:hover:text-ink-4"
                    >
                      <Plus size={11} /> Insert level between {u.level.levelName} and {usage[i + 1].level.levelName}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {addBlock && leaf && <div className="border-t border-line px-4 py-2 text-xs text-amber-800">{addBlock}</div>}
    </Panel>
  );
}

/* ------------------------------------------------------------------ node panel */

function NodePanel({ ws, nodeId, canNode, onSelect, onDialog }: { ws: Workspace; nodeId: string; canNode: boolean; onSelect: (id: string) => void; onDialog: (d: DialogState) => void }) {
  const tenant = useTenant();
  const term = useTerm();
  const navigate = useNavigate();
  const node = nodeById(ws, nodeId)!;
  const path = pathOf(ws, nodeId);
  const kids = childrenOf(ws, nodeId);
  const levelNo = levelNoOf(ws, node.levelId);
  const q = quotaFor(tenant, node.treeKey, levelNo);
  const asg = assignmentsAt(ws, nodeId);
  const peopleOnNode = new Set(asg.map((a) => a.userId)).size;
  const levelNodes = new Set(ws.nodes.filter((n) => n.levelId === node.levelId && n.isActive).map((n) => n.id));
  const levelPeople = new Set(ws.assignments.filter((a) => a.effectiveTo === null && levelNodes.has(a.nodeId)).map((a) => a.userId)).size;
  const desc = descendantsOf(ws, nodeId);
  const subtreeIds = new Set([nodeId, ...desc.map((d) => d.id)]);
  const subtreePeople = new Set(ws.assignments.filter((a) => a.effectiveTo === null && subtreeIds.has(a.nodeId)).map((a) => a.userId)).size;
  const subtreeCustomers = ws.customers.filter((c) => subtreeIds.has(c.territoryNodeId)).length;
  const addChildBlock = checkAddChild(ws, tenant, nodeId);
  const isLeafLevel = !nextLevelBelow(ws, node.levelId);
  const events = ws.restructureLog.filter((e) => e.summary.includes(node.name)).slice(0, 5);

  return (
    <Panel
      title={
        <span className="flex min-w-0 items-center gap-2">
          <LevelBadge ws={ws} levelId={node.levelId} />
          <span className="truncate">{node.name}</span>
        </span>
      }
      description={
        <span>
          Code <span className="font-mono">{node.code}</span> · created {fmtDate(node.createdAt)}
          {!node.isActive && ` · retired ${fmtDate(node.deactivatedAt)}`}
        </span>
      }
      bodyClassName="divide-y divide-line"
    >
      {/* breadcrumb + navigation */}
      <div className="px-4 py-3">
        <div className="mb-1 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">Path</div>
        <nav aria-label="Node path" className="flex flex-wrap items-center gap-1 text-xs">
          {path.map((p, i) => (
            <span key={p.id} className="inline-flex items-center gap-1">
              {i > 0 && <span className="text-ink-4">›</span>}
              <button type="button" onClick={() => onSelect(p.id)} className={cn('rounded px-1 py-0.5 hover:bg-slate-100', p.id === nodeId ? 'font-semibold text-ink' : 'text-brand-700 hover:underline')}>
                {p.name}
              </button>
            </span>
          ))}
        </nav>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {node.parentId && (
            <Button size="xs" icon={ArrowUp} onClick={() => onSelect(node.parentId!)}>
              Up to {nodeById(ws, node.parentId)?.name}
            </Button>
          )}
          {canNode && node.isActive && (
            <>
              <Button size="xs" icon={Plus} onClick={() => onDialog({ kind: 'add-child', parentId: nodeId })} disabled={Boolean(addChildBlock)} title={addChildBlock ?? undefined}>
                Add child
              </Button>
              <Button size="xs" icon={PencilLine} onClick={() => onDialog({ kind: 'edit', nodeId })}>
                Edit
              </Button>
              <Button size="xs" icon={MoveRight} onClick={() => onDialog({ kind: 'move', nodeId })} disabled={!node.parentId} title={!node.parentId ? 'Top-level nodes have no parent level to move under' : undefined}>
                Move
              </Button>
              <Button size="xs" variant="ghost" icon={Power} onClick={() => onDialog({ kind: 'deactivate', nodeId })} disabled={kids.length > 0} title={kids.length > 0 ? 'Move or collapse its child nodes first' : undefined}>
                Deactivate
              </Button>
            </>
          )}
        </div>
        {canNode && addChildBlock && !isLeafLevel && <p className="mt-2 text-xs text-amber-800">{addChildBlock}</p>}
      </div>

      {/* quota */}
      <div className="space-y-2.5 px-4 py-3">
        <div className="text-[11px] font-semibold tracking-wide text-ink-4 uppercase">Quota usage · level {levelNo}</div>
        <QuotaMeter used={peopleOnNode} limit={q?.maxUsersPerNode ?? null} label="People on this node" />
        {!isLeafLevel && <QuotaMeter used={kids.length} limit={q?.maxChildNodes ?? null} label="Child nodes" />}
        <QuotaMeter used={levelPeople} limit={q?.maxUsersInLevel ?? null} label={`People at ${levelById(ws, node.levelId)?.levelName} level`} />
      </div>

      {/* people */}
      <div className="px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wide text-ink-4 uppercase">Assigned people ({asg.length})</span>
          <Button size="xs" variant="link" onClick={() => navigate(`/org/hierarchy/assignments?tree=${node.treeKey}&node=${nodeId}`)}>
            Manage assignments
          </Button>
        </div>
        {asg.length === 0 ? (
          <p className="text-xs text-ink-3">Vacant — approvals from below skip this node and go to the next assigned level.</p>
        ) : (
          <ul className="space-y-2">
            {asg.map((a) => {
              const e = ws.employees.find((x) => x.id === a.userId);
              return (
                <li key={a.id} className="flex items-center justify-between gap-2">
                  <PersonCell name={e?.fullName ?? 'Unknown'} sub={`${roleName(ws, a.roleId)} · since ${fmtDate(a.effectiveFrom)}`} />
                  {a.isPrimary && <Badge tone="blue">Primary</Badge>}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* children */}
      <div className="px-4 py-3">
        <div className="mb-2 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">
          {isLeafLevel ? 'Leaf node' : `Children · ${nextLevelBelow(ws, node.levelId)?.levelName} (${kids.length})`}
        </div>
        {kids.length === 0 ? (
          <p className="text-xs text-ink-3">{isLeafLevel ? 'This node is on the last level. Add a level below to extend the tree.' : 'No child nodes yet.'}</p>
        ) : (
          <ul className="max-h-48 space-y-0.5 overflow-y-auto">
            {kids.map((k) => (
              <li key={k.id}>
                <button type="button" onClick={() => onSelect(k.id)} className="flex w-full items-center justify-between gap-2 rounded px-1.5 py-1 text-left text-[13px] hover:bg-slate-50">
                  <span className="truncate">{k.name}</span>
                  <span className="shrink-0 text-[11px] text-ink-3">
                    {assignmentsAt(ws, k.id).length} people · {childrenOf(ws, k.id).length} children
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-md bg-slate-50 py-1.5">
            <div className="tabular text-sm font-semibold">{desc.length}</div>
            <div className="text-[11px] text-ink-3">Descendants</div>
          </div>
          <div className="rounded-md bg-slate-50 py-1.5">
            <div className="tabular text-sm font-semibold">{subtreePeople}</div>
            <div className="text-[11px] text-ink-3">People in subtree</div>
          </div>
          <div className="rounded-md bg-slate-50 py-1.5">
            <div className="tabular text-sm font-semibold">{node.treeKey === 'TERRITORY' ? subtreeCustomers : '—'}</div>
            <div className="text-[11px] text-ink-3">{term.customers}</div>
          </div>
        </div>
      </div>

      {events.length > 0 && (
        <div className="px-4 py-3">
          <div className="mb-2 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">Recent changes</div>
          <Timeline items={events.map((e) => ({ id: e.id, title: e.summary, meta: `${e.actor} · ${relativeTime(e.at)} · v${e.configVersion}` }))} />
        </div>
      )}
    </Panel>
  );
}

/* ------------------------------------------------------------------ dialogs */

function HierarchyDialogs({ ws, tree, dialog, onClose, onSelect }: { ws: Workspace; tree: TreeKey; dialog: DialogState; onClose: () => void; onSelect: (id: string) => void }) {
  if (!dialog) return null;
  switch (dialog.kind) {
    case 'add-child':
      return <AddNodeDialog ws={ws} tree={tree} parentId={dialog.parentId} onClose={onClose} onSelect={onSelect} />;
    case 'edit':
      return <EditNodeDialog ws={ws} nodeId={dialog.nodeId} onClose={onClose} />;
    case 'move':
      return <MoveNodeDialog ws={ws} nodeId={dialog.nodeId} onClose={onClose} />;
    case 'deactivate':
      return <DeactivateDialog ws={ws} nodeId={dialog.nodeId} onClose={onClose} onSelect={onSelect} />;
    default:
      return <LevelDialog ws={ws} tree={tree} dialog={dialog} onClose={onClose} />;
  }
}

function AddNodeDialog({ ws, tree, parentId, onClose, onSelect }: { ws: Workspace; tree: TreeKey; parentId: string | null; onClose: () => void; onSelect: (id: string) => void }) {
  const ctx = useOpCtx();
  const tenant = useTenant();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const parent = nodeById(ws, parentId);
  const level = parent ? nextLevelBelow(ws, parent.levelId) : activeLevels(ws, tree)[0];
  const block = parent ? checkAddChild(ws, tenant, parent.id) : level ? null : 'Define at least one level first';
  const submit = () => {
    let newId = '';
    const ok = runHierarchyChange(
      (d, set) => {
        const n = opAddNode(d, ctx, { tree, parentId, name, code });
        newId = n.id;
        set(`Added ${level?.levelName} node “${n.name}”${parent ? ` under ${parent.name}` : ''}`);
      },
      { summary: 'Added node', action: 'hierarchy.node_added', target: name, actor: ctx.actor },
    );
    if (ok) {
      toast.success('Node added', `${name} is now part of the ${level?.levelName} level.`);
      onClose();
      onSelect(newId);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      icon={Plus}
      title={parent ? `Add ${level?.levelName ?? 'child'} under ${parent.name}` : `Add top-level ${level?.levelName ?? 'node'}`}
      description="Nodes get the level directly below their parent. Codes are unique within a tree."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!name.trim() || Boolean(block)}>
            Add node
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {block && <Callout tone="danger">{block}</Callout>}
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`e.g. ${level?.levelName ?? 'Node'} name`} onKeyDown={(e) => e.key === 'Enter' && name.trim() && !block && submit()} />
        </Field>
        <Field label="Code" hint="Leave empty to generate one from the name.">
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="font-mono uppercase" placeholder="AUTO" />
        </Field>
        {parent && <p className="text-xs text-ink-3">Path after adding: {pathOf(ws, parent.id).map((p) => p.name).join(' › ')} › {name || '…'}</p>}
      </div>
    </Dialog>
  );
}

function EditNodeDialog({ ws, nodeId, onClose }: { ws: Workspace; nodeId: string; onClose: () => void }) {
  const ctx = useOpCtx();
  const node = nodeById(ws, nodeId)!;
  const [name, setName] = useState(node.name);
  const [code, setCode] = useState(node.code);
  const submit = () => {
    const ok = runHierarchyChange(
      (d) => opUpdateNode(d, ctx, nodeId, { name: name.trim(), code: code.trim().toUpperCase() }),
      { summary: `Updated node “${name.trim()}”`, action: 'hierarchy.node_updated', target: node.name, actor: ctx.actor, after: { name, code } },
    );
    if (ok) {
      toast.success('Node updated');
      onClose();
    }
  };
  return (
    <Dialog open onClose={onClose} icon={PencilLine} title={`Edit ${node.name}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit} disabled={!name.trim() || !code.trim()}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Code" required hint="Changing a code does not affect history — references use the internal node id.">
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="font-mono uppercase" />
        </Field>
      </div>
    </Dialog>
  );
}

function MoveNodeDialog({ ws, nodeId, onClose }: { ws: Workspace; nodeId: string; onClose: () => void }) {
  const ctx = useOpCtx();
  const tenant = useTenant();
  const term = useTerm();
  const node = nodeById(ws, nodeId)!;
  const levelNo = levelNoOf(ws, node.levelId);
  const parentLevel = activeLevels(ws, node.treeKey)[levelNo - 2];
  const [target, setTarget] = useState('');
  const impact = useMemo(() => (target ? simulateImpact(ws, (d) => opMoveNode(d, ctx, nodeId, target)) : null), [ws, ctx, nodeId, target]);
  const submit = () => {
    const ok = runHierarchyChange(
      (d, set) => set(opMoveNode(d, ctx, nodeId, target).summary),
      { summary: `Moved ${node.name}`, action: 'hierarchy.node_moved', target: node.name, actor: ctx.actor, after: { from: nodeById(ws, node.parentId)?.name, to: nodeById(ws, target)?.name } },
    );
    if (ok) {
      toast.success('Node moved', `${node.name} now sits under ${nodeById(ws, target)?.name}.`);
      onClose();
    }
  };
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      icon={MoveRight}
      title={`Move ${node.name}`}
      description={`A ${levelById(ws, node.levelId)?.levelName} node must sit under a ${parentLevel?.levelName ?? 'higher-level'} node. The whole subtree (${descendantsOf(ws, nodeId).length} nodes) moves with it.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!target || !impact?.ok}>
            Move subtree
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={`New parent (${parentLevel?.levelName ?? '—'})`}>
          <NodeSelect
            ws={ws}
            tree={node.treeKey}
            value={target}
            onChange={setTarget}
            filter={(n) => n.levelId === parentLevel?.id && n.id !== node.parentId}
            disabledReason={(n) => {
              const q = quotaFor(tenant, n.treeKey, levelNoOf(ws, n.levelId));
              return q?.maxChildNodes != null && childrenOf(ws, n.id).length >= q.maxChildNodes ? `full (${q.maxChildNodes} max)` : null;
            }}
          />
        </Field>
        {!ws.nodes.some((n) => n.isActive && n.levelId === parentLevel?.id && n.id !== node.parentId) && (
          <Callout tone="neutral">
            There is no other {parentLevel?.levelName ?? 'parent-level'} node to move it under. Add one first, or use Restructuring → Merge to combine nodes.
          </Callout>
        )}
        <ImpactPreview impact={impact} customersLabel={term.customers} />
      </div>
    </Dialog>
  );
}

function DeactivateDialog({ ws, nodeId, onClose, onSelect }: { ws: Workspace; nodeId: string; onClose: () => void; onSelect: (id: string) => void }) {
  const ctx = useOpCtx();
  const term = useTerm();
  const node = nodeById(ws, nodeId)!;
  const impact = useMemo(() => simulateImpact(ws, (d) => opDeactivateNode(d, ctx, nodeId)), [ws, ctx, nodeId]);
  const submit = () => {
    const ok = runHierarchyChange((d, set) => set(opDeactivateNode(d, ctx, nodeId).summary), { summary: `Deactivated ${node.name}`, action: 'hierarchy.node_deactivated', target: node.name, actor: ctx.actor });
    if (ok) {
      toast.success('Node deactivated', 'Its assignments were closed with an end date; history is kept.');
      onClose();
      if (node.parentId) onSelect(node.parentId);
    }
  };
  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      icon={Power}
      tone="danger"
      title={`Deactivate ${node.name}?`}
      description="Nodes are never deleted: assignments get an end date and the node stays in history and reports."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={submit} disabled={!impact.ok}>
            Deactivate node
          </Button>
        </>
      }
    >
      <ImpactPreview impact={impact} customersLabel={term.customers} />
    </Dialog>
  );
}

function LevelDialog({ ws, tree, dialog, onClose }: { ws: Workspace; tree: TreeKey; dialog: Exclude<DialogState, null | { kind: 'add-child' | 'edit' | 'move' | 'deactivate' }>; onClose: () => void }) {
  const ctx = useOpCtx();
  const term = useTerm();
  const levels = activeLevels(ws, tree);
  const level: HierarchyLevel | undefined = 'levelId' in dialog ? levelById(ws, dialog.levelId) : undefined;
  const below = level ? nextLevelBelow(ws, level.id) : undefined;
  const idx = level ? levels.findIndex((l) => l.id === level.id) : -1;
  const above = idx > 0 ? levels[idx - 1] : undefined;
  const [name, setName] = useState(dialog.kind === 'rename-level' ? level?.levelName ?? '' : '');
  const [childPerLeaf, setChildPerLeaf] = useState(false);
  const [moveUp, setMoveUp] = useState(true);
  const leafNodes = level ? ws.nodes.filter((n) => n.levelId === level.id && n.isActive) : [];
  const [mapping, setMapping] = useState<Record<string, string>>(() => Object.fromEntries(leafNodes.map((n) => [n.id, n.parentId ?? ''])));

  const recipe = (d: Workspace): RestructureEvent | null => {
    switch (dialog.kind) {
      case 'rename-level':
        opRenameLevel(d, ctx, level!.id, name.trim());
        return null;
      case 'add-level':
        return opAddLevel(d, ctx, tree, name.trim(), childPerLeaf);
      case 'insert-level':
        return opInsertLevel(d, ctx, level!.id, name.trim());
      case 'collapse-level':
        return opCollapseLevel(d, ctx, level!.id, moveUp);
      case 'remove-leaf':
        return opRemoveLeafLevel(d, ctx, level!.id, mapping);
    }
  };
  const needsName = dialog.kind === 'rename-level' || dialog.kind === 'add-level' || dialog.kind === 'insert-level';
  const impact = useMemo(
    () => (needsName && !name.trim() ? null : simulateImpact(ws, (d) => void recipe(d))),
    [ws, name, childPerLeaf, moveUp, mapping, dialog.kind], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const meta = {
    'rename-level': { title: `Rename level “${level?.levelName}”`, icon: PencilLine, action: 'hierarchy.level_renamed', cta: 'Rename', desc: 'Names are tenant terminology — every screen and report uses the new name immediately.' },
    'add-level': { title: 'Add a level at the bottom', icon: ArrowDownToLine, action: 'hierarchy.level_added', cta: 'Add level', desc: `The new level goes below “${levels[levels.length - 1]?.levelName ?? '—'}”. Existing nodes are unchanged unless you create one child per leaf.` },
    'insert-level': { title: `Insert a level below “${level?.levelName}”`, icon: CornerDownRight, action: 'hierarchy.level_inserted', cta: 'Insert level', desc: `A new level is placed between ${level?.levelName} and ${below?.levelName}. One middle node is created under every ${level?.levelName} node and its children are re-parented to it (order uses spaced level numbers, e.g. 15 between 10 and 20).` },
    'collapse-level': { title: `Collapse level “${level?.levelName}”`, icon: FoldVertical, action: 'hierarchy.level_collapsed', cta: 'Collapse level', desc: `Every ${level?.levelName} node is retired and its children are promoted to ${above?.levelName}. Assignments are closed with an end date.` },
    'remove-leaf': { title: `Remove leaf level “${level?.levelName}”`, icon: Trash2, action: 'hierarchy.leaf_removed', cta: 'Remove level', desc: 'Retire the bottom level. People and customers on its nodes are reassigned using the mapping below (default: their parent).' },
  }[dialog.kind];

  const submit = () => {
    const ok = runHierarchyChange(
      (d, set) => {
        const ev = recipe(d);
        set(ev ? ev.summary : `Renamed level “${level?.levelName}” to “${name.trim()}”`);
      },
      { summary: meta.title, action: meta.action, target: level?.levelName ?? name.trim(), actor: ctx.actor },
    );
    if (ok) {
      toast.success(meta.cta.replace(/^\w/, (c) => c.toUpperCase()) + ' — done', 'Tree and configuration version updated (demo data in this browser).');
      onClose();
    }
  };

  const parentLevelNodes = above ? ws.nodes.filter((n) => n.levelId === above.id && n.isActive) : [];

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      icon={meta.icon}
      tone={dialog.kind === 'remove-leaf' || dialog.kind === 'collapse-level' ? 'danger' : 'default'}
      title={meta.title}
      description={meta.desc}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={dialog.kind === 'remove-leaf' || dialog.kind === 'collapse-level' ? 'danger' : 'primary'} onClick={submit} disabled={(needsName && !name.trim()) || (impact !== null && !impact.ok)}>
            {meta.cta}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {needsName && (
          <Field label="Level name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={dialog.kind === 'insert-level' ? 'e.g. Area' : 'e.g. Sub-territory'} autoFocus />
          </Field>
        )}
        {dialog.kind === 'add-level' && <Checkbox checked={childPerLeaf} onChange={setChildPerLeaf} label="Create one child node under every current leaf node" description="Useful when every leaf immediately needs a sub-unit; otherwise add nodes manually." />}
        {dialog.kind === 'collapse-level' && <Checkbox checked={moveUp} onChange={setMoveUp} label={`Move people on ${level?.levelName} nodes up to their ${above?.levelName} node`} description="Unticked: their assignments are only closed (they become unplaced)." />}
        {dialog.kind === 'remove-leaf' && leafNodes.length > 0 && (
          <div>
            <div className="mb-1 text-[13px] font-medium text-ink-2">Reassignment mapping</div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-line p-2">
              {leafNodes.map((n) => (
                <div key={n.id} className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[1fr_1fr]">
                  <span className="truncate text-[13px]">
                    {n.name} <span className="text-xs text-ink-3">({assignmentsAt(ws, n.id).length} people, {ws.customers.filter((c) => c.territoryNodeId === n.id).length} {term.customers.toLowerCase()})</span>
                  </span>
                  <Select selectSize="sm" value={mapping[n.id] ?? ''} onChange={(v) => setMapping((m) => ({ ...m, [n.id]: v }))} options={parentLevelNodes.map((p) => ({ value: p.id, label: p.name + (p.id === n.parentId ? ' (parent)' : '') }))} />
                </div>
              ))}
            </div>
          </div>
        )}
        <ImpactPreview impact={impact} customersLabel={term.customers} />
      </div>
    </Dialog>
  );
}
