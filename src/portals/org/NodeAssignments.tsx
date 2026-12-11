import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowUpRight, History, Network, Plus, Search, UserCog, UserMinus, UserRoundSearch } from 'lucide-react';
import type { NodeAssignment, TreeKey, Workspace } from '@/types';
import { cn } from '@/lib/utils';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { activeAssignments, checkAssign, childrenOf, directReports, levelById, levelNoOf, managerChain, nodeById, opAssign, opEndAssignment, quotaFor, TREE_LABEL } from '@/lib/hierarchy';
import { SCOPE_META, userRoles } from '@/lib/rbac';
import { useWorkspace, useWriteBlock } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { usePerms, useTenant, useTerm } from '@/hooks';
import {
  Badge, Button, Callout, Checkbox, DataTable, Dialog, EmptyState, Field, Input, PageHeader, Panel, QuotaMeter, SearchInput, Select, Tabs, type Column,
} from '@/components/ui';
import { NodePath, PersonCell, roleName } from '@/components/domain/Common';
import { HierarchyTree, ImpactPreview, LevelBadge, runHierarchyChange, simulateImpact, TreeSwitch, useExpansion, useOpCtx } from '@/features/hierarchy/shared';

type TabKey = 'node' | 'vacant' | 'employee';

export default function NodeAssignmentsPage() {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TabKey) || 'node';
  const tree: TreeKey = params.get('tree') === 'TERRITORY' ? 'TERRITORY' : 'ORG_REPORTING';
  const nodeId = params.get('node');
  const [assignFor, setAssignFor] = useState<{ nodeId: string; userId?: string } | null>(null);
  const canAssign = perms.has('hierarchy.assignment.manage');

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  const vacantCount = ws.nodes.filter((n) => n.treeKey === tree && n.isActive && !activeAssignments(ws).some((a) => a.nodeId === n.id)).length;

  return (
    <>
      <PageHeader
        icon={UserCog}
        title="Node assignments"
        description="Place people on hierarchy nodes with a role at that node. Assignments are effective-dated — ending one sets an end date, so historical reports stay accurate."
        breadcrumbs={[{ label: 'Hierarchy builder', to: '/org/hierarchy' }, { label: 'Node assignments' }]}
        actions={<TreeSwitch value={tree} onChange={(t) => setParam({ tree: t, node: null })} />}
      />
      {block && <Callout tone="warning" className="mb-4" title="Read-only">{block}</Callout>}
      <Callout tone="info" className="mb-4" title="How node roles combine">
        A person's effective permissions are the union of the roles on their employee record and every role they hold through an active node assignment. Data scope is the broadest of those roles (Own → Territory → Reporting subtree → Organization).
      </Callout>

      <Tabs
        className="mb-4"
        value={tab}
        onChange={(k) => setParam({ tab: k })}
        items={[
          { key: 'node', label: 'By node', icon: Network },
          { key: 'vacant', label: 'Vacant nodes', icon: Search, count: vacantCount },
          { key: 'employee', label: 'Employee lookup', icon: UserRoundSearch },
        ]}
      />

      {tab === 'node' && <ByNode ws={ws} tree={tree} nodeId={nodeId} canAssign={canAssign} onSelect={(id) => setParam({ node: id })} onAssign={(id) => setAssignFor({ nodeId: id })} />}
      {tab === 'vacant' && (
        <VacantNodes
          ws={ws}
          tree={tree}
          canAssign={canAssign}
          onOpen={(id) => setParam({ tab: 'node', node: id })}
          onAssign={(id) => {
            setParam({ tab: 'node', node: id });
            setAssignFor({ nodeId: id });
          }}
        />
      )}
      {tab === 'employee' && <EmployeeLookup ws={ws} initialUserId={params.get('employee')} onUser={(id) => setParam({ employee: id })} onOpenNode={(id, t) => setParam({ tab: 'node', node: id, tree: t })} />}

      {assignFor && <AssignDialog ws={ws} nodeId={assignFor.nodeId} presetUserId={assignFor.userId} onClose={() => setAssignFor(null)} />}
    </>
  );
}

/* ------------------------------------------------------------------ by node */

function ByNode({ ws, tree, nodeId, canAssign, onSelect, onAssign }: { ws: Workspace; tree: TreeKey; nodeId: string | null; canAssign: boolean; onSelect: (id: string) => void; onAssign: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const exp = useExpansion(ws, tree, 3);
  const node = nodeById(ws, nodeId);
  const root = ws.nodes.find((n) => n.treeKey === tree && n.isActive && !n.parentId);
  const valid = node && node.treeKey === tree ? node : nodeId ? undefined : root;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Panel title="Pick a node" description={TREE_LABEL[tree]}>
        <div className="border-b border-line px-3 py-2">
          <SearchInput value={query} onChange={setQuery} placeholder="Search nodes or people…" />
        </div>
        <div className="max-h-[560px] overflow-y-auto px-1.5">
          <HierarchyTree ws={ws} tree={tree} expanded={exp.expanded} onToggle={exp.toggle} selectedId={valid?.id ?? null} onSelect={onSelect} query={query} compact />
        </div>
      </Panel>
      {valid ? (
        <NodeAssignmentsDetail ws={ws} nodeId={valid.id} canAssign={canAssign} onAssign={() => onAssign(valid.id)} onSelect={onSelect} />
      ) : (
        <Panel title="Assignments">
          <EmptyState icon={Network} title="Select a node" description="Choose a node on the left to see who is assigned there, with which role, and since when." />
        </Panel>
      )}
    </div>
  );
}

function NodeAssignmentsDetail({ ws, nodeId, canAssign, onAssign, onSelect }: { ws: Workspace; nodeId: string; canAssign: boolean; onAssign: () => void; onSelect: (id: string) => void }) {
  const tenant = useTenant();
  const ctx = useOpCtx();
  const navigate = useNavigate();
  const node = nodeById(ws, nodeId)!;
  const levelNo = levelNoOf(ws, node.levelId);
  const q = quotaFor(tenant, node.treeKey, levelNo);
  const all = ws.assignments.filter((a) => a.nodeId === nodeId);
  const current = all.filter((a) => a.effectiveTo === null);
  const history = [...all].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  const levelNodes = new Set(ws.nodes.filter((n) => n.levelId === node.levelId && n.isActive).map((n) => n.id));
  const levelPeople = new Set(activeAssignments(ws).filter((a) => levelNodes.has(a.nodeId)).map((a) => a.userId)).size;

  const end = async (a: NodeAssignment) => {
    const emp = ws.employees.find((e) => e.id === a.userId);
    const impact = simulateImpact(ws, (d) => opEndAssignment(d, ctx, a.id));
    const ok = await confirm({
      title: `End ${emp?.fullName}'s assignment?`,
      message: `${roleName(ws, a.roleId)} at ${node.name} gets effective_to = now. ${impact.chainChanges.length} reporting line(s) change and ${impact.rerouted} pending approval(s) will be re-routed via back-traversal.`,
      confirmLabel: 'End assignment',
      tone: 'danger',
    });
    if (!ok) return;
    if (runHierarchyChange((d, set) => {
      opEndAssignment(d, ctx, a.id);
      set(`Ended ${emp?.fullName}'s assignment at “${node.name}”`);
    }, { summary: 'Ended assignment', action: 'hierarchy.assignment_ended', target: `${emp?.fullName} @ ${node.name}`, actor: ctx.actor })) toast.success('Assignment ended', 'History keeps the effective-dated record.');
  };

  const currentCols: Column<NodeAssignment>[] = [
    { key: 'user', header: 'Person', sortValue: (a) => ws.employees.find((e) => e.id === a.userId)?.fullName ?? '', cell: (a) => {
      const e = ws.employees.find((x) => x.id === a.userId);
      return <button type="button" className="text-left" onClick={() => navigate(`/org/employees/${a.userId}`)}><PersonCell name={e?.fullName ?? 'Unknown'} sub={e?.designation} /></button>;
    } },
    { key: 'role', header: 'Role at node', sortValue: (a) => roleName(ws, a.roleId), cell: (a) => <RoleTag ws={ws} roleId={a.roleId} /> },
    { key: 'primary', header: 'Primary', sortable: false, cell: (a) => (a.isPrimary ? <Badge tone="blue">Primary</Badge> : <span className="text-xs text-ink-3">Secondary</span>) },
    { key: 'from', header: 'Effective from', sortValue: (a) => a.effectiveFrom, cell: (a) => fmtDate(a.effectiveFrom), hideBelow: 'sm' },
    { key: 'by', header: 'Assigned by', sortValue: (a) => a.assignedBy, cell: (a) => <span className="text-ink-2">{a.assignedBy}</span>, hideBelow: 'md' },
    { key: 'note', header: 'Note', sortable: false, cell: (a) => <span className="text-xs text-ink-3">{a.note ?? '—'}</span>, hideBelow: 'lg' },
    { key: 'act', header: '', sortable: false, align: 'right', cell: (a) => canAssign ? <Button size="xs" variant="ghost" icon={UserMinus} onClick={() => end(a)}>End</Button> : null },
  ];

  const historyCols: Column<NodeAssignment>[] = [
    { key: 'user', header: 'Person', sortValue: (a) => ws.employees.find((e) => e.id === a.userId)?.fullName ?? '', cell: (a) => ws.employees.find((e) => e.id === a.userId)?.fullName ?? '—' },
    { key: 'role', header: 'Role', sortValue: (a) => roleName(ws, a.roleId), cell: (a) => roleName(ws, a.roleId) },
    { key: 'from', header: 'From', sortValue: (a) => a.effectiveFrom, cell: (a) => fmtDate(a.effectiveFrom) },
    { key: 'to', header: 'To', sortValue: (a) => a.effectiveTo ?? '9999', cell: (a) => (a.effectiveTo ? fmtDate(a.effectiveTo) : <Badge tone="green">Active</Badge>) },
    { key: 'note', header: 'Note', sortable: false, cell: (a) => <span className="text-xs text-ink-3">{a.note ?? '—'}</span>, hideBelow: 'md' },
  ];

  return (
    <div className="min-w-0 space-y-4">
      <Panel
        title={
          <span className="flex min-w-0 items-center gap-2">
            <LevelBadge ws={ws} levelId={node.levelId} />
            <span className="truncate">{node.name}</span>
          </span>
        }
        description={<NodePath ws={ws} nodeId={nodeId} onNavigate={onSelect} />}
        actions={
          <>
            <Button size="sm" icon={ArrowUpRight} onClick={() => navigate(`/org/hierarchy?tree=${node.treeKey}&node=${nodeId}`)}>
              Open in builder
            </Button>
            {canAssign ? (
              <Button size="sm" variant="primary" icon={Plus} onClick={onAssign} disabled={!node.isActive}>
                Assign person
              </Button>
            ) : (
              <Badge tone="neutral">Requires hierarchy.assignment.manage</Badge>
            )}
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 px-4 py-3 sm:grid-cols-3">
          <QuotaMeter used={new Set(current.map((a) => a.userId)).size} limit={q?.maxUsersPerNode ?? null} label="People on this node" />
          <QuotaMeter used={levelPeople} limit={q?.maxUsersInLevel ?? null} label={`People at ${levelById(ws, node.levelId)?.levelName} level`} />
          <QuotaMeter used={childrenOf(ws, nodeId).length} limit={q?.maxChildNodes ?? null} label="Child nodes" />
        </div>
        <div className="border-t border-line">
          <DataTable rows={current} columns={currentCols} rowKey={(a) => a.id} emptyTitle="Vacant node" emptyDescription="Nobody is assigned here. Approvals from people below skip vacant nodes and route to the next assigned level." />
        </div>
      </Panel>
      <Panel title={<span className="inline-flex items-center gap-2"><History size={15} className="text-ink-3" /> Assignment history</span>} description="Effective-dated rows (effective_from / effective_to) — ended assignments are kept for historical reporting.">
        <DataTable rows={history} columns={historyCols} rowKey={(a) => a.id} pageSize={8} dense emptyTitle="No assignments yet" />
      </Panel>
    </div>
  );
}

function RoleTag({ ws, roleId }: { ws: Workspace; roleId: string }) {
  const r = ws.roles.find((x) => x.id === roleId);
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-ink-2">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: r?.color ?? '#94a3b8' }} />
      {r?.name ?? 'Unknown role'}
      {r && !r.isActive && <span className="text-ink-4">(inactive)</span>}
    </span>
  );
}

/* ------------------------------------------------------------------ assign dialog */

function AssignDialog({ ws, nodeId, presetUserId, onClose }: { ws: Workspace; nodeId: string; presetUserId?: string; onClose: () => void }) {
  const tenant = useTenant();
  const term = useTerm();
  const ctx = useOpCtx();
  const node = nodeById(ws, nodeId)!;
  const [userId, setUserId] = useState(presetUserId ?? '');
  const emp = ws.employees.find((e) => e.id === userId);
  const [roleId, setRoleId] = useState('');
  const effectiveRoleId = roleId || emp?.roleIds[0] || '';
  const hasPrimaryInTree = activeAssignments(ws).some((a) => a.userId === userId && a.isPrimary && nodeById(ws, a.nodeId)?.treeKey === node.treeKey);
  const [primary, setPrimary] = useState<boolean | null>(null);
  const isPrimary = primary ?? (!hasPrimaryInTree || node.treeKey === 'ORG_REPORTING');
  const [note, setNote] = useState('');
  const quotaMsg = userId ? checkAssign(ws, tenant, nodeId, userId) : null;
  const impact = useMemo(
    () => (userId && effectiveRoleId ? simulateImpact(ws, (d) => void opAssign(d, ctx, { nodeId, userId, roleId: effectiveRoleId, isPrimary, note })) : null),
    [ws, ctx, nodeId, userId, effectiveRoleId, isPrimary, note],
  );
  const currentPrimary = activeAssignments(ws).find((a) => a.userId === userId && a.isPrimary && nodeById(ws, a.nodeId)?.treeKey === node.treeKey);
  const unionRoles = emp ? Array.from(new Set([...userRoles(ws, emp.id).map((r) => r.id), effectiveRoleId].filter(Boolean))) : [];

  const submit = () => {
    const ok = runHierarchyChange(
      (d, set) => {
        opAssign(d, ctx, { nodeId, userId, roleId: effectiveRoleId, isPrimary, note: note || undefined });
        set(`Assigned ${emp?.fullName} as ${roleName(ws, effectiveRoleId)} at “${node.name}”`);
      },
      { summary: 'Assigned person', action: 'hierarchy.assigned', target: `${emp?.fullName} @ ${node.name}`, actor: ctx.actor, after: { role: roleName(ws, effectiveRoleId), primary: isPrimary } },
    );
    if (ok) {
      toast.success('Person assigned', `${emp?.fullName} is now ${roleName(ws, effectiveRoleId)} at ${node.name}.`);
      onClose();
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      icon={UserCog}
      title={`Assign to ${node.name}`}
      description={`${levelById(ws, node.levelId)?.levelName} node in the ${TREE_LABEL[node.treeKey].toLowerCase()}. Quotas from Super Admin are enforced.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!userId || !effectiveRoleId || Boolean(quotaMsg) || (impact !== null && !impact.ok)}>
            Assign
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Employee" required>
            <Select
              value={userId}
              onChange={(v) => {
                setUserId(v);
                setRoleId('');
                setPrimary(null);
              }}
              placeholder="Select employee…"
              options={ws.employees.filter((e) => e.status !== 'INACTIVE').map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))}
            />
          </Field>
          <Field label="Role at this node" required>
            <Select value={effectiveRoleId} onChange={setRoleId} placeholder="Select role…" options={ws.roles.filter((r) => r.isActive).map((r) => ({ value: r.id, label: `${r.name} (${SCOPE_META[r.dataScope].label})` }))} />
          </Field>
        </div>
        {emp && (
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-2">
            Current primary {node.treeKey === 'ORG_REPORTING' ? 'reporting' : 'territory'} node: <span className="font-medium">{currentPrimary ? nodeById(ws, currentPrimary.nodeId)?.name : 'none'}</span>
            {currentPrimary && isPrimary && currentPrimary.nodeId !== nodeId && <span> — will become secondary.</span>}
          </div>
        )}
        <Checkbox checked={isPrimary} onChange={setPrimary} label="Primary assignment in this tree" description="The primary reporting node drives the manager chain, approval routing and the employee's home node." />
        <Field label="Note">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Covering during transfer" />
        </Field>
        {quotaMsg && <Callout tone="danger" title="Quota limit">{quotaMsg}</Callout>}
        {emp && effectiveRoleId && (
          <div>
            <div className="mb-1 text-xs font-medium text-ink-2">Effective roles after this assignment (union)</div>
            <div className="flex flex-wrap gap-1">
              {unionRoles.map((rid) => (
                <span key={rid} className={cn('rounded-md px-1.5 py-0.5 text-xs', rid === effectiveRoleId && !userRoles(ws, emp.id).some((r) => r.id === rid) ? 'bg-brand-50 text-brand-800 ring-1 ring-brand-200' : 'bg-slate-100 text-ink-2')}>
                  {roleName(ws, rid)}
                </span>
              ))}
            </div>
          </div>
        )}
        {!quotaMsg && <ImpactPreview impact={impact} customersLabel={term.customers} />}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ vacant */

function VacantNodes({ ws, tree, canAssign, onOpen, onAssign }: { ws: Workspace; tree: TreeKey; canAssign: boolean; onOpen: (id: string) => void; onAssign: (id: string) => void }) {
  const [q, setQ] = useState('');
  const assigned = new Set(activeAssignments(ws).map((a) => a.nodeId));
  const rows = ws.nodes.filter((n) => n.treeKey === tree && n.isActive && !assigned.has(n.id) && (!q || n.name.toLowerCase().includes(q.toLowerCase())));
  const cols: Column<(typeof rows)[number]>[] = [
    { key: 'name', header: 'Node', sortValue: (n) => n.name, cell: (n) => <button type="button" className="font-medium text-ink hover:text-brand-700 hover:underline" onClick={() => onOpen(n.id)}>{n.name}</button> },
    { key: 'level', header: 'Level', sortValue: (n) => levelNoOf(ws, n.levelId), cell: (n) => <LevelBadge ws={ws} levelId={n.levelId} /> },
    { key: 'path', header: 'Path', sortable: false, cell: (n) => <NodePath ws={ws} nodeId={n.id} />, hideBelow: 'md' },
    { key: 'kids', header: 'Children', align: 'right', sortValue: (n) => childrenOf(ws, n.id).length, cell: (n) => childrenOf(ws, n.id).length },
    { key: 'act', header: '', sortable: false, align: 'right', cell: (n) => canAssign ? <Button size="xs" icon={Plus} onClick={() => onAssign(n.id)}>Assign</Button> : null },
  ];
  return (
    <Panel title={`Vacant nodes · ${TREE_LABEL[tree]}`} description="Nodes with no active assignment. Vacant reporting nodes are skipped by approval back-traversal." actions={<SearchInput value={q} onChange={setQ} placeholder="Filter…" className="w-56" />}>
      <DataTable rows={rows} columns={cols} rowKey={(n) => n.id} initialSort={{ key: 'level', dir: 'asc' }} emptyTitle="No vacant nodes" emptyDescription="Every active node has at least one person assigned." />
    </Panel>
  );
}

/* ------------------------------------------------------------------ employee lookup */

function EmployeeLookup({ ws, initialUserId, onUser, onOpenNode }: { ws: Workspace; initialUserId: string | null; onUser: (id: string) => void; onOpenNode: (id: string, tree: TreeKey) => void }) {
  const navigate = useNavigate();
  // Default to someone placed below the root so the reporting line is meaningful.
  const [userId, setUserId] = useState(() => initialUserId ?? activeAssignments(ws).find((a) => a.isPrimary && nodeById(ws, a.nodeId)?.parentId && ws.employees.some((e) => e.id === a.userId && e.status === 'ACTIVE'))?.userId ?? '');
  const emp = ws.employees.find((e) => e.id === userId);
  const rows = ws.assignments.filter((a) => a.userId === userId).sort((a, b) => Number(a.effectiveTo !== null) - Number(b.effectiveTo !== null) || (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  const chain = emp ? managerChain(ws, emp.id) : [];
  const reports = emp ? directReports(ws, emp.id) : [];
  const roles = emp ? userRoles(ws, emp.id) : [];
  const cols: Column<NodeAssignment>[] = [
    { key: 'tree', header: 'Tree', sortValue: (a) => nodeById(ws, a.nodeId)?.treeKey ?? '', cell: (a) => <Badge tone={nodeById(ws, a.nodeId)?.treeKey === 'TERRITORY' ? 'teal' : 'blue'}>{nodeById(ws, a.nodeId)?.treeKey === 'TERRITORY' ? 'Territory' : 'Reporting'}</Badge> },
    { key: 'node', header: 'Node', sortable: false, cell: (a) => <button type="button" className="text-left" onClick={() => onOpenNode(a.nodeId, nodeById(ws, a.nodeId)?.treeKey ?? 'ORG_REPORTING')}><NodePath ws={ws} nodeId={a.nodeId} /></button> },
    { key: 'role', header: 'Role', sortValue: (a) => roleName(ws, a.roleId), cell: (a) => <RoleTag ws={ws} roleId={a.roleId} /> },
    { key: 'primary', header: 'Primary', sortable: false, cell: (a) => (a.isPrimary ? 'Yes' : 'No'), hideBelow: 'sm' },
    { key: 'from', header: 'From', sortValue: (a) => a.effectiveFrom, cell: (a) => fmtDate(a.effectiveFrom), hideBelow: 'sm' },
    { key: 'to', header: 'To', sortValue: (a) => a.effectiveTo ?? '9999', cell: (a) => (a.effectiveTo ? fmtDateTime(a.effectiveTo) : <Badge tone="green">Active</Badge>) },
  ];
  return (
    <div className="space-y-4">
      <Panel title="Where is this person placed?" description="Every node assignment across both trees, with effective dates, plus the resulting reporting line.">
        <div className="px-4 py-3">
          <Select
            className="max-w-md"
            value={userId}
            onChange={(v) => {
              setUserId(v);
              onUser(v);
            }}
            placeholder="Select employee…"
            options={ws.employees.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.employeeCode}${e.status !== 'ACTIVE' ? ` (${e.status.toLowerCase()})` : ''}` }))}
          />
        </div>
      </Panel>
      {!emp ? (
        <EmptyState icon={UserRoundSearch} title="Pick an employee" description="See their node placements, effective roles and manager chain." />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Panel title={`${emp.fullName} · node assignments`} actions={<Button size="sm" icon={ArrowUpRight} onClick={() => navigate(`/org/employees/${emp.id}`)}>Employee profile</Button>}>
            <DataTable rows={rows} columns={cols} rowKey={(a) => a.id} emptyTitle="Not placed on any node" emptyDescription="Without a primary reporting node this person has no manager chain — approvals fall back to the Org Admin." />
          </Panel>
          <div className="space-y-4">
            <Panel title="Effective roles (union)">
              <div className="space-y-2 px-4 py-3 text-[13px]">
                {roles.length === 0 && <p className="text-xs text-ink-3">No active role.</p>}
                {roles.map((r) => {
                  const direct = emp.roleIds.includes(r.id);
                  const via = activeAssignments(ws).filter((a) => a.userId === emp.id && a.roleId === r.id).map((a) => nodeById(ws, a.nodeId)?.name);
                  return (
                    <div key={r.id} className="flex items-start justify-between gap-2">
                      <RoleTag ws={ws} roleId={r.id} />
                      <span className="text-right text-xs text-ink-3">
                        {direct && 'employee record'}
                        {direct && via.length > 0 && ' + '}
                        {via.length > 0 && `node: ${via.join(', ')}`}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Panel>
            <Panel title="Reporting line" description="Back-traversal: each assigned ancestor is one approval level.">
              <ol className="space-y-2 px-4 py-3">
                {chain.length === 0 && <li className="text-xs text-ink-3">No manager above — Org Admin fallback.</li>}
                {chain.map((l) => (
                  <li key={l.node.id} className="flex items-start gap-2 text-[13px]">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-ink-2">{l.distance}</span>
                    <span className="min-w-0">
                      <span className="block font-medium">{l.users.map((u) => u.fullName).join(', ')}</span>
                      <span className="block text-xs text-ink-3">{l.node.name}</span>
                    </span>
                  </li>
                ))}
              </ol>
              {reports.length > 0 && <div className="border-t border-line px-4 py-2 text-xs text-ink-2">Direct reports: {reports.map((r) => r.fullName).join(', ')}</div>}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
