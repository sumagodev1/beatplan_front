import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Map as MapIcon, MapPinned, Pencil, Plus, Store, UserMinus, UserPlus, Users } from 'lucide-react';
import type { Employee, HierarchyNode, Workspace } from '@/types';
import { activeLevels, levelById, levelNoOf, nodeById, opAddNode, opUpdateNode, pathOf, quotaFor, checkAddChild } from '@/lib/hierarchy';
import { fmtDate, nowISO, startOfMonth, todayISO } from '@/lib/time';
import { cn, uid } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { AvatarStack, Badge, Button, Callout, Dialog, Drawer, EmptyState, Field, IconButton, Input, KeyValue, ListRow, PageHeader, Panel, Progress, SearchInput, Select, StatCard } from '@/components/ui';
import { NodePath } from '@/components/domain/Common';
import { CLASS_COLOR, daysSince, normIntervalDays } from '@/features/field/helpers';

interface Agg {
  customers: number;
  active: number;
  covered: number;
  a: number;
  b: number;
  c: number;
  visitsMonth: number;
  employees: number;
}
const zero = (): Agg => ({ customers: 0, active: 0, covered: 0, a: 0, b: 0, c: 0, visitsMonth: 0, employees: 0 });

function useTerritoryStats(ws: Workspace) {
  return useMemo(() => {
    const nodes = ws.nodes.filter((n) => n.treeKey === 'TERRITORY' && n.isActive);
    const kids = new Map<string | null, HierarchyNode[]>();
    for (const n of nodes) kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n]);
    for (const list of kids.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    const direct = new Map<string, Agg>();
    const get = (id: string) => direct.get(id) ?? (direct.set(id, zero()), direct.get(id)!);
    const custNode = new Map<string, string>();
    for (const c of ws.customers) {
      custNode.set(c.id, c.territoryNodeId);
      const a = get(c.territoryNodeId);
      a.customers++;
      if (c.status === 'ACTIVE') {
        a.active++;
        const since = daysSince(c.lastVisitAt);
        if (since !== null && since <= normIntervalDays(ws, c)) a.covered++;
        if (c.category === 'A') a.a++;
        else if (c.category === 'B') a.b++;
        else a.c++;
      }
    }
    const month = startOfMonth(todayISO());
    for (const v of ws.visits) {
      if (v.status !== 'COMPLETED' || v.date < month) continue;
      const nid = custNode.get(v.customerId);
      if (nid) get(nid).visitsMonth++;
    }
    for (const e of ws.employees) if (e.status === 'ACTIVE') for (const t of e.territoryNodeIds) get(t).employees++;
    const total = new Map<string, Agg>();
    const roll = (n: HierarchyNode): Agg => {
      const agg = { ...(direct.get(n.id) ?? zero()) };
      for (const ch of kids.get(n.id) ?? []) {
        const s = roll(ch);
        (Object.keys(agg) as (keyof Agg)[]).forEach((k) => k !== 'employees' && (agg[k] += s[k]));
      }
      total.set(n.id, agg);
      return agg;
    };
    for (const r of kids.get(null) ?? []) roll(r);
    return { kids, total, direct };
  }, [ws]);
}

export default function TerritoriesPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const tenant = useTenant();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('id', id);
    else next.delete('id');
    setParams(next, { replace: true });
  };
  const { kids, total } = useTerritoryStats(ws);
  const levels = activeLevels(ws, 'TERRITORY');
  const roots = kids.get(null) ?? [];
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(roots.flatMap((r) => [r.id, ...(kids.get(r.id) ?? []).map((k) => k.id)])));
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<{ mode: 'add' | 'edit'; nodeId: string | null } | null>(null);
  const canManage = perms.has('territory.node.manage');

  const matches = useMemo(() => {
    const qq = q.trim().toLowerCase();
    if (!qq) return null;
    const keep = new Set<string>();
    for (const n of ws.nodes) if (n.treeKey === 'TERRITORY' && n.isActive && (n.name.toLowerCase().includes(qq) || n.code.toLowerCase().includes(qq))) for (const p of pathOf(ws, n.id)) keep.add(p.id);
    return keep;
  }, [q, ws]);

  const rows: { node: HierarchyNode; depth: number }[] = [];
  const walk = (list: HierarchyNode[], depth: number) => {
    for (const n of list) {
      if (matches && !matches.has(n.id)) continue;
      rows.push({ node: n, depth });
      if (matches || expanded.has(n.id)) walk(kids.get(n.id) ?? [], depth + 1);
    }
  };
  walk(roots, 0);

  const toggle = (id: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allIds = ws.nodes.filter((n) => n.treeKey === 'TERRITORY' && n.isActive).map((n) => n.id);
  const rootTotal = roots.reduce((acc, r) => {
    const t = total.get(r.id) ?? zero();
    return { active: acc.active + t.active, covered: acc.covered + t.covered, visits: acc.visits + t.visitsMonth };
  }, { active: 0, covered: 0, visits: 0 });
  const empByNode = (id: string) => ws.employees.filter((e) => e.status === 'ACTIVE' && e.territoryNodeIds.includes(id));

  return (
    <>
      <PageHeader
        icon={MapPinned}
        title={term.territories}
        description={`The ${term.territory.toLowerCase()} tree is a dynamic hierarchy — levels (${levels.map((l) => l.levelName).join(' → ')}) are tenant-defined. Coverage counts active ${term.customers.toLowerCase()} visited within their class norm.`}
        actions={
          <>
            <Button icon={MapIcon} onClick={() => navigate('/org/territories/map')}>
              {term.territory} map
            </Button>
            {roots.length === 0 && (
              <Button variant="primary" icon={Plus} onClick={() => setEditing({ mode: 'add', nodeId: null })} disabled={!canManage} title={canManage ? undefined : 'Requires territory.node.manage'}>
                Add root
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label={`${term.territories}`} value={allIds.length} icon={MapPinned} hint={`${levels.length} levels`} />
        <StatCard label={`Active ${term.customers.toLowerCase()}`} value={rootTotal.active} icon={Store} />
        <StatCard label="Coverage" value={`${rootTotal.active ? Math.round((rootTotal.covered / rootTotal.active) * 100) : 0}%`} hint="visited within class norm" />
        <StatCard label={`${term.visits} this month`} value={rootTotal.visits} icon={Users} hint="completed" />
      </div>

      <Panel className="mb-4" title="Levels" description="Super Admin quotas apply per level (child nodes per parent).">
        <div className="flex flex-wrap gap-2 p-4">
          {levels.map((l, i) => {
            const count = ws.nodes.filter((n) => n.levelId === l.id && n.isActive).length;
            const qt = quotaFor(tenant, 'TERRITORY', i + 1);
            return (
              <div key={l.id} className="rounded-lg border border-line px-3 py-2 text-sm">
                <div className="font-medium">
                  L{i + 1} · {l.levelName}
                </div>
                <div className="text-xs text-ink-3">
                  {count} nodes{qt?.maxChildNodes != null ? ` · max ${qt.maxChildNodes} children/node` : ''}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel>
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <SearchInput value={q} onChange={setQ} placeholder={`Find ${term.territory.toLowerCase()} by name or code…`} className="w-full sm:w-72" />
          <div className="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" icon={ChevronsUpDown} onClick={() => setExpanded(new Set(allIds))}>
              Expand all
            </Button>
            <Button size="sm" variant="ghost" icon={ChevronsDownUp} onClick={() => setExpanded(new Set())}>
              Collapse
            </Button>
          </div>
        </div>
        {rows.length === 0 ? (
          <EmptyState title={q ? 'No match' : `No ${term.territories.toLowerCase()} yet`} description={q ? 'Try another name or code.' : 'Add a root node to start the tree.'} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line bg-slate-50/70 text-left text-xs font-medium text-ink-3">
                  <th className="px-4 py-2">{term.territory}</th>
                  <th className="hidden px-3 py-2 md:table-cell">Level</th>
                  <th className="hidden px-3 py-2 lg:table-cell">Assigned {term.employees.toLowerCase()}</th>
                  <th className="px-3 py-2 text-right">{term.customers}</th>
                  <th className="hidden px-3 py-2 sm:table-cell">Coverage</th>
                  <th className="hidden px-3 py-2 text-right xl:table-cell">{term.visits} (month)</th>
                  <th className="w-24 px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ node, depth }) => {
                  const t = total.get(node.id) ?? zero();
                  const hasKids = (kids.get(node.id) ?? []).length > 0;
                  const emps = empByNode(node.id);
                  const cov = t.active ? Math.round((t.covered / t.active) * 100) : 0;
                  const addErr = checkAddChild(ws, tenant, node.id);
                  return (
                    <tr key={node.id} className={cn('border-b border-line last:border-0 hover:bg-slate-50/60', openId === node.id && 'bg-brand-50/50')}>
                      <td className="px-4 py-2">
                        <div className="flex items-center gap-1" style={{ paddingLeft: depth * 18 }}>
                          {hasKids ? (
                            <button type="button" onClick={() => toggle(node.id)} className="rounded p-0.5 text-ink-3 hover:bg-slate-100" aria-label={expanded.has(node.id) ? 'Collapse' : 'Expand'}>
                              {expanded.has(node.id) || matches ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            </button>
                          ) : (
                            <span className="w-5" />
                          )}
                          <button type="button" onClick={() => setOpen(node.id)} className="min-w-0 text-left">
                            <div className="truncate font-medium text-ink hover:text-brand-700">{node.name}</div>
                            <div className="text-[11px] text-ink-3 tabular">
                              {node.code}
                              {!node.boundary && <span className="ml-1.5 text-amber-700">· no boundary</span>}
                            </div>
                          </button>
                        </div>
                      </td>
                      <td className="hidden px-3 py-2 md:table-cell">
                        <Badge tone="neutral">{levelById(ws, node.levelId)?.levelName}</Badge>
                      </td>
                      <td className="hidden px-3 py-2 lg:table-cell">{emps.length ? <AvatarStack names={emps.map((e) => e.fullName)} max={4} size="xs" /> : <span className="text-xs text-ink-4">—</span>}</td>
                      <td className="px-3 py-2 text-right tabular">
                        <div className="font-medium">{t.customers}</div>
                        <div className="text-[11px] text-ink-3">
                          <span style={{ color: CLASS_COLOR.A }}>{t.a}A</span> · <span style={{ color: CLASS_COLOR.B }}>{t.b}B</span> · <span style={{ color: CLASS_COLOR.C }}>{t.c}C</span>
                        </div>
                      </td>
                      <td className="hidden px-3 py-2 sm:table-cell">
                        <div className="flex w-32 items-center gap-2">
                          <Progress value={cov} size="sm" tone={cov >= 75 ? 'green' : cov >= 50 ? 'amber' : 'red'} className="flex-1" />
                          <span className="w-9 text-right text-xs tabular">{cov}%</span>
                        </div>
                      </td>
                      <td className="hidden px-3 py-2 text-right tabular xl:table-cell">{t.visitsMonth}</td>
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-0.5">
                          <IconButton icon={Plus} size="sm" label={addErr ?? `Add ${levelById(ws, activeLevels(ws, 'TERRITORY')[levelNoOf(ws, node.levelId)]?.id ?? '')?.levelName ?? 'child'} under ${node.name}`} disabled={!canManage || !!addErr} onClick={() => setEditing({ mode: 'add', nodeId: node.id })} />
                          <IconButton icon={Pencil} size="sm" label={canManage ? 'Edit' : 'Requires territory.node.manage'} disabled={!canManage} onClick={() => setEditing({ mode: 'edit', nodeId: node.id })} />
                          <IconButton icon={MapIcon} size="sm" label="Edit boundary on map" onClick={() => navigate(`/org/territories/map?node=${node.id}`)} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <NodeDialog ws={ws} state={editing} onClose={() => setEditing(null)} onCreated={(id) => setExpanded((s) => new Set([...s, ...pathOf(ws, id).map((n) => n.id)]))} />
      <NodeDrawer ws={ws} nodeId={openId} onClose={() => setOpen(null)} onNavigate={setOpen} stats={total} kids={kids} />
    </>
  );
}

function NodeDialog({ ws, state, onClose, onCreated }: { ws: Workspace; state: { mode: 'add' | 'edit'; nodeId: string | null } | null; onClose: () => void; onCreated: (parentId: string) => void }) {
  const term = useTerm();
  const tenant = useTenant();
  const me = useMe();
  const node = state?.mode === 'edit' ? nodeById(ws, state.nodeId) : undefined;
  const parent = state?.mode === 'add' ? nodeById(ws, state.nodeId) : undefined;
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const stateKey = state ? `${state.mode}:${state.nodeId}` : '';
  if (stateKey !== key) {
    setKey(stateKey);
    setName(node?.name ?? '');
    setCode(node?.code ?? '');
  }
  const levels = activeLevels(ws, 'TERRITORY');
  const childLevel = parent ? levels[levelNoOf(ws, parent.levelId)] : state?.mode === 'add' ? levels[0] : undefined;
  const save = () => {
    const ctx = { actor: me.fullName, tenant };
    const ok = mutateWs(
      (d) => {
        const w = d as Workspace;
        if (node) opUpdateNode(w, ctx, node.id, { name: name.trim(), code: code.trim().toUpperCase() || node.code });
        else opAddNode(w, ctx, { tree: 'TERRITORY', parentId: parent?.id ?? null, name, code });
      },
      {
        config: { area: 'HIERARCHY', summary: node ? `Edited ${term.territory.toLowerCase()} “${name}”` : `Added ${childLevel?.levelName} “${name}”${parent ? ` under ${parent.name}` : ''}` },
        audit: { module: 'Hierarchy', action: node ? 'territory.node.updated' : 'territory.node.created', target: name, before: node ? { name: node.name, code: node.code } : undefined, after: { name, code, parent: parent?.name, level: childLevel?.levelName } },
      },
    );
    if (ok) {
      toast.success(node ? 'Saved' : `${childLevel?.levelName ?? 'Node'} added`, node ? name : `${name} — draw its boundary on the map next.`);
      if (parent) onCreated(parent.id);
      onClose();
    }
  };
  return (
    <Dialog
      open={!!state}
      onClose={onClose}
      size="sm"
      icon={node ? Pencil : Plus}
      title={node ? `Edit ${node.name}` : `Add ${childLevel?.levelName ?? term.territory}`}
      description={parent ? `Under ${pathOf(ws, parent.id).map((p) => p.name).join(' › ')}` : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!name.trim()}>
            {node ? 'Save' : 'Add'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Code" hint={node ? 'Unique within the tree' : 'Leave blank to generate'}>
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        </Field>
        <Callout tone="neutral">Changes bump the configuration version and are logged in the restructure history.</Callout>
      </div>
    </Dialog>
  );
}

function NodeDrawer({ ws, nodeId, onClose, onNavigate, stats, kids }: { ws: Workspace; nodeId: string | null; onClose: () => void; onNavigate: (id: string) => void; stats: Map<string, Agg>; kids: Map<string | null, HierarchyNode[]> }) {
  const term = useTerm();
  const perms = usePerms();
  const tenant = useTenant();
  const me = useMe();
  const navigate = useNavigate();
  const [pick, setPick] = useState('');
  const node = nodeById(ws, nodeId);
  const canManage = perms.has('territory.node.manage');
  if (!node) return null;
  const t = stats.get(node.id) ?? zero();
  const assigned = ws.employees.filter((e) => e.status === 'ACTIVE' && e.territoryNodeIds.includes(node.id));
  const candidates = ws.employees.filter((e) => e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && !e.territoryNodeIds.includes(node.id)).sort((a, b) => a.fullName.localeCompare(b.fullName));
  const quota = quotaFor(tenant, 'TERRITORY', levelNoOf(ws, node.levelId));
  const children = kids.get(node.id) ?? [];

  const setAssignment = (emp: Employee, add: boolean) => {
    const ok = mutateWs(
      (d) => {
        const e = (d as Workspace).employees.find((x) => x.id === emp.id);
        if (!e) throw new Error('Employee not found');
        if (add && quota?.maxUsersPerNode != null && assigned.length >= quota.maxUsersPerNode) throw new Error(`Quota: max ${quota.maxUsersPerNode} users per ${levelById(ws, node.levelId)?.levelName} node`);
        const before = e.territoryNodeIds.map((id) => nodeById(ws, id)?.name).join(', ');
        e.territoryNodeIds = add ? [...e.territoryNodeIds, node.id] : e.territoryNodeIds.filter((x) => x !== node.id);
        e.history.push({ id: uid('hist'), at: nowISO(), field: 'TERRITORY', from: before || '—', to: e.territoryNodeIds.map((id) => nodeById(ws, id)?.name).join(', ') || '—', by: me.fullName });
      },
      { audit: { module: 'Hierarchy', action: add ? 'territory.employee.assigned' : 'territory.employee.unassigned', target: `${emp.fullName} @ ${node.name}`, before: { territories: emp.territoryNodeIds.length }, after: { node: node.name, add } } },
    );
    if (ok) {
      toast.success(add ? 'Assigned' : 'Unassigned', `${emp.fullName} ${add ? '→' : '←'} ${node.name}`);
      setPick('');
    }
  };

  return (
    <Drawer
      open={!!node}
      onClose={onClose}
      width="lg"
      title={node.name}
      description={`${levelById(ws, node.levelId)?.levelName} · ${node.code}`}
      footer={
        <Button icon={MapIcon} onClick={() => navigate(`/org/territories/map?node=${node.id}`)}>
          Edit boundary on map
        </Button>
      }
    >
      <div className="space-y-5">
        <div>
          <div className="mb-1 text-xs font-medium text-ink-3">Path (click to go up)</div>
          <NodePath ws={ws} nodeId={node.id} onNavigate={onNavigate} />
        </div>
        <KeyValue
          cols={2}
          items={[
            { label: term.customers, value: `${t.customers} (${t.active} active)` },
            { label: 'Coverage', value: `${t.active ? Math.round((t.covered / t.active) * 100) : 0}% within norm` },
            { label: 'By class', value: `${t.a} A · ${t.b} B · ${t.c} C` },
            { label: `${term.visits} this month`, value: t.visitsMonth },
            { label: 'Boundary', value: node.boundary ? (node.boundary.type === 'CIRCLE' ? `Circle · ${(node.boundary.radiusM / 1000).toFixed(1)} km` : `Polygon · ${node.boundary.points.length} points`) : <span className="text-amber-700">Not drawn</span> },
            { label: 'Created', value: fmtDate(node.createdAt) },
          ]}
        />

        <section>
          <h4 className="mb-2 flex items-center justify-between text-sm font-semibold">
            Assigned {term.employees.toLowerCase()} <span className="text-xs font-normal text-ink-3">{quota?.maxUsersPerNode != null ? `${assigned.length}/${quota.maxUsersPerNode} quota` : assigned.length}</span>
          </h4>
          {assigned.length === 0 && <div className="mb-2 text-xs text-ink-3">Nobody is assigned directly to this {term.territory.toLowerCase()}.</div>}
          <div className="divide-y divide-line rounded-lg border border-line">
            {assigned.map((e) => (
              <ListRow
                key={e.id}
                title={e.fullName}
                subtitle={e.designation}
                right={
                  <Button size="xs" variant="ghost" icon={UserMinus} onClick={() => setAssignment(e, false)} disabled={!canManage} title={canManage ? undefined : 'Requires territory.node.manage'}>
                    Unassign
                  </Button>
                }
              />
            ))}
          </div>
          <div className="mt-2 flex gap-2">
            <Select selectSize="sm" value={pick} onChange={setPick} options={candidates.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} placeholder={`Assign ${term.employee.toLowerCase()}…`} className="flex-1" disabled={!canManage} />
            <Button size="sm" icon={UserPlus} disabled={!pick || !canManage} onClick={() => setAssignment(ws.employees.find((e) => e.id === pick)!, true)} title={canManage ? undefined : 'Requires territory.node.manage'}>
              Assign
            </Button>
          </div>
        </section>

        {children.length > 0 && (
          <section>
            <h4 className="mb-2 text-sm font-semibold">
              Child {term.territories.toLowerCase()} ({children.length})
            </h4>
            <div className="divide-y divide-line rounded-lg border border-line">
              {children.map((ch) => {
                const s = stats.get(ch.id) ?? zero();
                return <ListRow key={ch.id} title={ch.name} subtitle={`${ch.code} · ${s.customers} ${term.customers.toLowerCase()}`} right={<span className="text-xs tabular text-ink-2">{s.active ? Math.round((s.covered / s.active) * 100) : 0}%</span>} onClick={() => onNavigate(ch.id)} />;
              })}
            </div>
          </section>
        )}
        <Button variant="link" size="sm" onClick={() => navigate(`/org/customers`)}>
          Open {term.customers.toLowerCase()} list
        </Button>
      </div>
    </Drawer>
  );
}
