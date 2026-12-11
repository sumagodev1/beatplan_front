import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Copy, KeyRound, Layers3, Lock, MoreHorizontal, PencilLine, Plus, Power, RotateCcw, ShieldCheck, SlidersHorizontal, UserMinus, UserPlus, Users } from 'lucide-react';
import type { DataScope, PolicyOverride, Role, Workspace } from '@/types';
import { cn, uid } from '@/lib/utils';
import { fmtDate, nowISO } from '@/lib/time';
import { SCOPE_META } from '@/lib/rbac';
import { countOverrides, getAt, POLICY_FIELDS, POLICY_SECTIONS, setAt, unsetAt, type PolicyFieldMeta } from '@/lib/policy';
import { nodeById } from '@/lib/hierarchy';
import { mutateWs, useWorkspace, useWriteBlock } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { usePerms } from '@/hooks';
import {
  Badge, Button, Callout, DataTable, Dialog, Drawer, Field, IconButton, Input, KeyValue, Menu, NumberInput, PageHeader, Panel, Progress, Radio, SearchInput, Segmented, Select, StatCard, Switch, Tabs, Textarea, type Column,
} from '@/components/ui';
import { NodePath, PersonCell } from '@/components/domain/Common';
import { allPermissionKeys, deactivationImpact, permissionCatalogue, ROLE_COLORS, roleHolders } from '@/features/rbac/shared';

const SCOPE_TONE: Record<DataScope, 'neutral' | 'teal' | 'violet' | 'blue'> = { OWN: 'neutral', TERRITORY_SUBTREE: 'teal', REPORTING_SUBTREE: 'violet', ORG: 'blue' };

export function ScopeBadge({ scope }: { scope: DataScope }) {
  return <Badge tone={SCOPE_TONE[scope]}>{SCOPE_META[scope].label}</Badge>;
}

type FormMode = { mode: 'create' } | { mode: 'edit'; roleId: string } | { mode: 'clone'; roleId: string };

export default function RolesPage() {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('active');
  const [form, setForm] = useState<FormMode | null>(null);
  const [deactivating, setDeactivating] = useState<string | null>(null);
  const canManage = perms.has('role.record.manage');
  const totalPerms = allPermissionKeys(ws).length;

  const rows = useMemo(
    () => ws.roles.filter((r) => (status === 'all' || (status === 'active' ? r.isActive : !r.isActive)) && (!q || `${r.name} ${r.description}`.toLowerCase().includes(q.toLowerCase()))),
    [ws.roles, status, q],
  );
  const holders = useMemo(() => new Map(ws.roles.map((r) => [r.id, roleHolders(ws, r.id)])), [ws]);
  const multiRole = ws.employees.filter((e) => e.status === 'ACTIVE' && new Set([...e.roleIds, ...ws.assignments.filter((a) => a.effectiveTo === null && a.userId === e.id).map((a) => a.roleId)]).size > 1).length;

  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('id', id);
    else {
      next.delete('id');
      next.delete('tab');
    }
    setParams(next, { replace: true });
  };

  const reactivate = (r: Role) => {
    if (mutateWs((d) => { const x = d.roles.find((y) => y.id === r.id); if (x) x.isActive = true; }, { config: { area: 'ROLES', summary: `Reactivated role “${r.name}”` }, audit: { module: 'Roles', action: 'role.reactivated', target: r.name, before: { isActive: false }, after: { isActive: true } } })) toast.success('Role reactivated', `${r.name} grants its permissions again.`);
  };

  const cols: Column<Role>[] = [
    {
      key: 'name',
      header: 'Role',
      sortValue: (r) => r.name,
      cell: (r) => (
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: r.color }} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-medium">{r.name}</span>
              {r.isSystem && <Badge tone="blue" icon={<Lock size={10} />}>System</Badge>}
              {r.clonedFrom && <Badge tone="neutral">Clone of {ws.roles.find((x) => x.id === r.clonedFrom)?.name ?? 'role'}</Badge>}
            </div>
            <div className="max-w-md truncate text-xs text-ink-3">{r.description || '—'}</div>
          </div>
        </div>
      ),
    },
    { key: 'scope', header: 'Data scope', sortValue: (r) => r.dataScope, cell: (r) => <ScopeBadge scope={r.dataScope} /> },
    {
      key: 'perms',
      header: 'Permissions',
      sortValue: (r) => r.permissions.length,
      cell: (r) => (
        <div className="w-28">
          <div className="mb-1 text-xs tabular text-ink-2">
            {r.permissions.length} / {totalPerms}
          </div>
          <Progress value={r.permissions.length} max={totalPerms} size="sm" />
        </div>
      ),
      hideBelow: 'md',
    },
    {
      key: 'users',
      header: 'Users',
      align: 'right',
      sortValue: (r) => holders.get(r.id)?.uniqueIds.size ?? 0,
      cell: (r) => {
        const h = holders.get(r.id)!;
        return (
          <span className="flex flex-col items-end leading-tight" title={`${h.direct.length} on employee record, ${h.viaNode.length} via node assignment`}>
            <span className="text-[13px] tabular">{h.uniqueIds.size}</span>
            {h.viaNode.length > 0 && <span className="text-[11px] whitespace-nowrap text-ink-3">{h.viaNode.length} via node</span>}
          </span>
        );
      },
    },
    { key: 'policy', header: 'Policy overrides', align: 'right', sortValue: (r) => countOverrides(r.policyOverride), cell: (r) => countOverrides(r.policyOverride) || '—', hideBelow: 'lg' },
    { key: 'status', header: 'Status', sortValue: (r) => Number(r.isActive), cell: (r) => <Badge tone={r.isActive ? 'green' : 'neutral'} dot>{r.isActive ? 'Active' : 'Inactive'}</Badge> },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: (r) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Menu
            items={[
              { label: 'Open details', icon: ShieldCheck, onClick: () => open(r.id) },
              { label: 'Edit permissions', icon: KeyRound, onClick: () => navigate(`/org/permissions?role=${r.id}`) },
              { label: 'Edit role', icon: PencilLine, disabled: !canManage, onClick: () => setForm({ mode: 'edit', roleId: r.id }) },
              { label: 'Clone role', icon: Copy, disabled: !canManage, onClick: () => setForm({ mode: 'clone', roleId: r.id }) },
              { divider: true, label: '' },
              r.isActive
                ? { label: 'Deactivate', icon: Power, danger: true, disabled: !canManage || r.isSystem, hint: r.isSystem ? 'system' : undefined, onClick: () => setDeactivating(r.id) }
                : { label: 'Reactivate', icon: RotateCcw, disabled: !canManage, onClick: () => reactivate(r) },
            ]}
            trigger={(p) => <IconButton icon={MoreHorizontal} label={`Actions for ${r.name}`} size="sm" {...p} />}
          />
        </span>
      ),
    },
  ];

  const openRole = ws.roles.find((r) => r.id === openId);

  return (
    <>
      <PageHeader
        icon={ShieldCheck}
        title="Roles"
        description="Unlimited custom roles. Each role bundles atomic permissions, a data scope and optional policy overrides. People can hold several roles — their access is the union."
        actions={
          <>
            <Button icon={KeyRound} onClick={() => navigate('/org/permissions')}>
              Permission matrix
            </Button>
            {canManage && (
              <Button variant="primary" icon={Plus} onClick={() => setForm({ mode: 'create' })}>
                New role
              </Button>
            )}
          </>
        }
      />
      {block && <Callout tone="warning" className="mb-4" title="Read-only">{block}</Callout>}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Active roles" value={`${ws.roles.filter((r) => r.isActive).length} / ${ws.roles.length}`} icon={ShieldCheck} hint="No limit on custom roles" />
        <StatCard label="Custom roles" value={ws.roles.filter((r) => !r.isSystem).length} icon={Layers3} hint="Created or cloned by the tenant" />
        <StatCard label="Permission catalogue" value={totalPerms} icon={KeyRound} hint={`${allPermissionKeys(ws).filter((k) => k.startsWith('entity.')).length} from dynamic entities`} />
        <StatCard label="People with 2+ roles" value={multiRole} icon={Users} hint="Effective access = union" />
      </div>
      <Panel
        title="All roles"
        actions={
          <>
            <SearchInput value={q} onChange={setQ} placeholder="Search roles…" className="w-full sm:w-56" />
            <Segmented size="sm" value={status} onChange={setStatus} options={[{ key: 'active', label: 'Active' }, { key: 'inactive', label: 'Inactive' }, { key: 'all', label: 'All' }]} />
          </>
        }
      >
        <DataTable rows={rows} columns={cols} rowKey={(r) => r.id} onRowClick={(r) => open(r.id)} rowClassName={(r) => (!r.isActive ? 'opacity-60' : undefined)} emptyTitle="No roles match" />
      </Panel>

      {openRole && (
        <RoleDrawer
          ws={ws}
          role={openRole}
          canManage={canManage}
          tab={(params.get('tab') as DrawerTab) || 'overview'}
          onTab={(t) => {
            const next = new URLSearchParams(params);
            next.set('tab', t);
            setParams(next, { replace: true });
          }}
          onClose={() => open(null)}
          onEdit={() => setForm({ mode: 'edit', roleId: openRole.id })}
          onClone={() => setForm({ mode: 'clone', roleId: openRole.id })}
          onDeactivate={() => setDeactivating(openRole.id)}
          onReactivate={() => reactivate(openRole)}
        />
      )}
      {form && <RoleFormDialog ws={ws} form={form} onClose={() => setForm(null)} onSaved={(id) => open(id)} />}
      {deactivating && <DeactivateDialog ws={ws} roleId={deactivating} onClose={() => setDeactivating(null)} />}
    </>
  );
}

/* ------------------------------------------------------------------ create / edit / clone */

function RoleFormDialog({ ws, form, onClose, onSaved }: { ws: Workspace; form: FormMode; onClose: () => void; onSaved: (id: string) => void }) {
  const src = form.mode === 'create' ? undefined : ws.roles.find((r) => r.id === form.roleId);
  const [name, setName] = useState(form.mode === 'clone' ? `${src?.name} (copy)` : src?.name ?? '');
  const [description, setDescription] = useState(src?.description ?? '');
  const [color, setColor] = useState(form.mode === 'edit' ? src?.color ?? ROLE_COLORS[0] : ROLE_COLORS[ws.roles.length % ROLE_COLORS.length]);
  const [scope, setScope] = useState<DataScope>(src?.dataScope ?? 'OWN');
  const [startFrom, setStartFrom] = useState('');
  const isSystem = form.mode === 'edit' && src?.isSystem;
  const dup = ws.roles.some((r) => r.name.trim().toLowerCase() === name.trim().toLowerCase() && (form.mode !== 'edit' || r.id !== src?.id));

  const submit = () => {
    const clean = name.trim();
    if (form.mode === 'edit' && src) {
      const ok = mutateWs(
        (d) => {
          const r = d.roles.find((x) => x.id === src.id);
          if (!r) return;
          if (!r.isSystem) r.name = clean;
          r.description = description.trim();
          r.color = color;
          if (!r.isSystem) r.dataScope = scope;
        },
        { config: { area: 'ROLES', summary: `Edited role “${clean}”` }, audit: { module: 'Roles', action: 'role.updated', target: clean, before: { name: src.name, dataScope: src.dataScope }, after: { name: clean, dataScope: scope } } },
      );
      if (ok) {
        toast.success('Role saved');
        onClose();
      }
      return;
    }
    const id = uid('role');
    const base = form.mode === 'clone' ? src : ws.roles.find((r) => r.id === startFrom);
    const role: Role = {
      id,
      name: clean,
      description: description.trim(),
      dataScope: scope,
      permissions: base ? [...base.permissions] : [],
      policyOverride: base ? structuredClone(base.policyOverride) : {},
      isSystem: false,
      isActive: true,
      color,
      createdAt: nowISO(),
      clonedFrom: form.mode === 'clone' ? src?.id : undefined,
    };
    const ok = mutateWs(
      (d) => {
        d.roles.push(role);
      },
      {
        config: { area: 'ROLES', summary: form.mode === 'clone' ? `Cloned “${src?.name}” as “${clean}”` : `Created role “${clean}”` },
        audit: { module: 'Roles', action: form.mode === 'clone' ? 'role.cloned' : 'role.created', target: clean, after: { dataScope: scope, permissions: role.permissions.length } },
      },
    );
    if (ok) {
      toast.success(form.mode === 'clone' ? 'Role cloned' : 'Role created', role.permissions.length ? `${role.permissions.length} permissions copied.` : 'Grant permissions in the matrix next.');
      onClose();
      onSaved(id);
    }
  };

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      icon={form.mode === 'clone' ? Copy : form.mode === 'edit' ? PencilLine : Plus}
      title={form.mode === 'create' ? 'New role' : form.mode === 'clone' ? `Clone ${src?.name}` : `Edit ${src?.name}`}
      description={form.mode === 'clone' ? 'The copy starts with the same permissions, scope and policy overrides — then diverges independently.' : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!name.trim() || dup}>
            {form.mode === 'edit' ? 'Save' : form.mode === 'clone' ? 'Create clone' : 'Create role'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {isSystem && <Callout tone="info">System role: the name and scope are locked. You can change its description and colour.</Callout>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Role name" required error={dup ? 'A role with this name already exists' : null}>
            <Input value={name} onChange={(e) => setName(e.target.value)} disabled={isSystem} placeholder="e.g. Key Account Manager" />
          </Field>
          <Field label="Colour">
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ROLE_COLORS.map((c) => (
                <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => setColor(c)} className={cn('h-6 w-6 rounded-full ring-offset-2', color === c && 'ring-2 ring-ink')} style={{ background: c }} />
              ))}
            </div>
          </Field>
        </div>
        <Field label="Description">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="What this role is for" />
        </Field>
        <div>
          <div className="mb-1.5 text-[13px] font-medium text-ink-2">Data scope</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(Object.keys(SCOPE_META) as DataScope[]).map((s) => (
              <div key={s} className={cn('rounded-lg border p-2.5', scope === s ? 'border-brand-400 bg-brand-50/50' : 'border-line')}>
                <Radio name="scope" checked={scope === s} onChange={() => setScope(s)} disabled={isSystem} label={SCOPE_META[s].label} description={SCOPE_META[s].description} />
              </div>
            ))}
          </div>
        </div>
        {form.mode === 'create' && (
          <Field label="Start from" hint="Copy permissions and policy overrides from an existing role, or start blank.">
            <Select value={startFrom} onChange={setStartFrom} placeholder="Blank role (no permissions)" options={ws.roles.filter((r) => r.isActive).map((r) => ({ value: r.id, label: `${r.name} — ${r.permissions.length} permissions` }))} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ deactivate */

function DeactivateDialog({ ws, roleId, onClose }: { ws: Workspace; roleId: string; onClose: () => void }) {
  const role = ws.roles.find((r) => r.id === roleId)!;
  const impact = deactivationImpact(ws, roleId);
  const stranded = impact.filter((i) => i.remainingRoles.length === 0);
  const submit = () => {
    if (mutateWs((d) => { const r = d.roles.find((x) => x.id === roleId); if (r) r.isActive = false; }, { config: { area: 'ROLES', summary: `Deactivated role “${role.name}”` }, audit: { module: 'Roles', action: 'role.deactivated', target: role.name, before: { isActive: true }, after: { isActive: false, usersAffected: impact.length } } })) {
      toast.success('Role deactivated', `${impact.length} user(s) no longer receive its permissions. Assignments are kept so you can reactivate it.`);
      onClose();
    }
  };
  return (
    <Dialog
      open
      size="lg"
      tone="danger"
      icon={Power}
      onClose={onClose}
      title={`Deactivate ${role.name}?`}
      description="Deactivated roles stop granting permissions immediately but stay on employee records and node assignments."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="danger" onClick={submit}>Deactivate role</Button></>}
    >
      {impact.length === 0 ? (
        <Callout tone="success">Nobody currently holds this role.</Callout>
      ) : (
        <>
          {stranded.length > 0 && (
            <Callout tone="danger" className="mb-3" title={`${stranded.length} user(s) will be left without any active role`}>
              They will lose access to every portal until another role is assigned.
            </Callout>
          )}
          <div className="max-h-72 overflow-y-auto rounded-lg border border-line">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line bg-slate-50 text-left text-xs text-ink-3">
                  <th className="px-3 py-2 font-medium">User</th>
                  <th className="px-3 py-2 font-medium">Remaining roles</th>
                  <th className="px-3 py-2 text-right font-medium">Perms lost</th>
                </tr>
              </thead>
              <tbody>
                {impact.map((i) => (
                  <tr key={i.employee.id} className="border-b border-line last:border-0">
                    <td className="px-3 py-2">
                      <div className="font-medium">{i.employee.fullName}</div>
                      {i.lostPortals.length > 0 && <div className="text-xs text-red-700">Loses: {i.lostPortals.join(', ')}</div>}
                    </td>
                    <td className="px-3 py-2 text-xs text-ink-2">{i.remainingRoles.map((r) => r.name).join(', ') || <span className="text-red-700">none</span>}</td>
                    <td className="px-3 py-2 text-right tabular">{i.lostPerms}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Dialog>
  );
}

/* ------------------------------------------------------------------ drawer */

type DrawerTab = 'overview' | 'users' | 'policy';

function RoleDrawer({ ws, role, canManage, tab, onTab, onClose, onEdit, onClone, onDeactivate, onReactivate }: { ws: Workspace; role: Role; canManage: boolean; tab: DrawerTab; onTab: (t: DrawerTab) => void; onClose: () => void; onEdit: () => void; onClone: () => void; onDeactivate: () => void; onReactivate: () => void }) {
  const navigate = useNavigate();
  const h = roleHolders(ws, role.id);
  return (
    <Drawer
      open
      width="lg"
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <span className="h-3 w-3 rounded-full" style={{ background: role.color }} />
          {role.name}
          {role.isSystem && <Badge tone="blue">System</Badge>}
          {!role.isActive && <Badge tone="neutral">Inactive</Badge>}
        </span>
      }
      description={role.description}
      headerExtra={
        // w-0 + min-w-full: contributes no intrinsic width, so the scrollable tab strip can't widen the drawer on phones.
        <div className="w-0 min-w-full space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={KeyRound} onClick={() => navigate(`/org/permissions?role=${role.id}`)}>
              Permissions
            </Button>
            {canManage && (
              <>
                <Button size="sm" icon={PencilLine} onClick={onEdit}>
                  Edit
                </Button>
                <Button size="sm" icon={Copy} onClick={onClone}>
                  Clone
                </Button>
                {role.isActive ? (
                  <Button size="sm" variant="ghost" icon={Power} onClick={onDeactivate} disabled={role.isSystem} title={role.isSystem ? 'System roles cannot be deactivated' : undefined}>
                    Deactivate
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" icon={RotateCcw} onClick={onReactivate}>
                    Reactivate
                  </Button>
                )}
              </>
            )}
          </div>
          <Tabs
            size="sm"
            value={tab}
            onChange={onTab}
            items={[
              { key: 'overview', label: 'Permission summary', icon: KeyRound },
              { key: 'users', label: 'Users', icon: Users, count: h.uniqueIds.size },
              { key: 'policy', label: 'Policy overrides', icon: SlidersHorizontal, count: countOverrides(role.policyOverride) },
            ]}
          />
        </div>
      }
    >
      <div className="w-0 min-w-full">
        {tab === 'overview' && <RoleOverview ws={ws} role={role} />}
        {tab === 'users' && <RoleUsers ws={ws} role={role} canManage={canManage} />}
        {tab === 'policy' && <RolePolicy key={role.id} ws={ws} role={role} canManage={canManage} />}
      </div>
    </Drawer>
  );
}

function RoleOverview({ ws, role }: { ws: Workspace; role: Role }) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const granted = new Set(role.permissions);
  const groups = permissionCatalogue(ws);
  return (
    <div className="space-y-5">
      <KeyValue
        items={[
          { label: 'Data scope', value: <span className="flex flex-col items-start gap-1"><ScopeBadge scope={role.dataScope} /><span className="text-xs text-ink-3">{SCOPE_META[role.dataScope].description}</span></span> },
          { label: 'Permissions granted', value: `${role.permissions.length} of ${allPermissionKeys(ws).length}` },
          { label: 'Created', value: fmtDate(role.createdAt) },
          { label: 'Cloned from', value: role.clonedFrom ? ws.roles.find((r) => r.id === role.clonedFrom)?.name ?? '—' : '—' },
        ]}
      />
      <div>
        <div className="mb-2 text-[13px] font-semibold">Permissions by module</div>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {groups.map((g) => {
            const n = g.perms.filter((p) => granted.has(p.key)).length;
            const isOpen = openGroup === g.key;
            return (
              <li key={g.key}>
                <button type="button" onClick={() => setOpenGroup(isOpen ? null : g.key)} className="grid w-full grid-cols-[1fr_90px_44px] items-center gap-3 px-3 py-2 text-left hover:bg-slate-50">
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">{g.label}</span>
                    <span className="block text-[11px] text-ink-3">{g.module}</span>
                  </span>
                  <Progress value={n} max={g.perms.length} size="sm" tone={n === 0 ? 'neutral' : n === g.perms.length ? 'green' : 'blue'} />
                  <span className="text-right text-xs tabular text-ink-2">
                    {n}/{g.perms.length}
                  </span>
                </button>
                {isOpen && (
                  <ul className="grid grid-cols-1 gap-1 bg-slate-50/60 px-3 pb-2.5 sm:grid-cols-2">
                    {g.perms.map((p) => (
                      <li key={p.key} className={cn('flex items-center gap-1.5 text-xs', granted.has(p.key) ? 'text-ink' : 'text-ink-4 line-through')}>
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', granted.has(p.key) ? 'bg-emerald-500' : 'bg-slate-300')} />
                        {p.label}
                        {p.sensitive && <Lock size={10} className="text-amber-600" />}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function RoleUsers({ ws, role, canManage }: { ws: Workspace; role: Role; canManage: boolean }) {
  const navigate = useNavigate();
  const h = roleHolders(ws, role.id);
  const [pick, setPick] = useState('');
  const candidates = ws.employees.filter((e) => e.status !== 'INACTIVE' && !e.roleIds.includes(role.id));
  const add = () => {
    const emp = ws.employees.find((e) => e.id === pick);
    if (!emp) return;
    if (
      mutateWs(
        (d) => {
          const e = d.employees.find((x) => x.id === pick);
          if (!e) return;
          e.roleIds.push(role.id);
          e.history.unshift({ id: uid('hist'), at: nowISO(), field: 'ROLE', from: '—', to: `+ ${role.name}`, by: 'Org Admin' });
        },
        { config: { area: 'ROLES', summary: `Granted role “${role.name}” to ${emp.fullName}` }, audit: { module: 'Roles', action: 'role.assigned', target: `${emp.fullName} ← ${role.name}` } },
      )
    ) {
      toast.success('Role granted', `${emp.fullName} now also holds ${role.name}.`);
      setPick('');
    }
  };
  const remove = (empId: string) => {
    const emp = ws.employees.find((e) => e.id === empId)!;
    if (role.isSystem && h.direct.length <= 1) {
      toast.error('Not allowed', 'At least one Org Admin must remain.');
      return;
    }
    if (
      mutateWs(
        (d) => {
          const e = d.employees.find((x) => x.id === empId);
          if (!e) return;
          e.roleIds = e.roleIds.filter((r) => r !== role.id);
          e.history.unshift({ id: uid('hist'), at: nowISO(), field: 'ROLE', from: role.name, to: '—', by: 'Org Admin' });
        },
        { config: { area: 'ROLES', summary: `Removed role “${role.name}” from ${emp.fullName}` }, audit: { module: 'Roles', action: 'role.unassigned', target: `${emp.fullName} − ${role.name}` } },
      )
    )
      toast.success('Role removed', emp.roleIds.length <= 1 ? `${emp.fullName} has no other role on their record.` : undefined);
  };
  return (
    <div className="space-y-5">
      {canManage && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Grant this role to" className="min-w-[220px] flex-1">
            <Select value={pick} onChange={setPick} placeholder="Select employee…" options={candidates.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} />
          </Field>
          <Button icon={UserPlus} variant="primary" onClick={add} disabled={!pick}>
            Add
          </Button>
        </div>
      )}
      <div>
        <div className="mb-2 text-[13px] font-semibold">On the employee record ({h.direct.length})</div>
        {h.direct.length === 0 ? (
          <p className="text-xs text-ink-3">Nobody holds this role directly.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {h.direct.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <button type="button" className="min-w-0 text-left" onClick={() => navigate(`/org/employees/${e.id}`)}>
                  <PersonCell name={e.fullName} sub={`${e.designation} · ${e.roleIds.length} role(s)`} />
                </button>
                {canManage && <IconButton icon={UserMinus} label={`Remove ${role.name} from ${e.fullName}`} size="sm" variant="danger" onClick={() => remove(e.id)} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13px] font-semibold">Through node assignments ({h.viaNode.length})</span>
          <Button size="xs" variant="link" onClick={() => navigate('/org/hierarchy/assignments')}>
            Node assignments
          </Button>
        </div>
        {h.viaNode.length === 0 ? (
          <p className="text-xs text-ink-3">No active node assignment grants this role.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {h.viaNode.map(({ employee, assignment }) => (
              <li key={assignment.id} className="px-3 py-2">
                <PersonCell name={employee.fullName} sub={<NodePath ws={ws} nodeId={assignment.nodeId} />} right={assignment.isPrimary ? <Badge tone="blue">Primary</Badge> : undefined} />
                {!nodeById(ws, assignment.nodeId)?.isActive && <span className="text-xs text-amber-700">Node retired</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function RolePolicy({ ws, role, canManage }: { ws: Workspace; role: Role; canManage: boolean }) {
  const [draft, setDraft] = useState<PolicyOverride>(() => structuredClone(role.policyOverride ?? {}));
  const dirty = JSON.stringify(draft) !== JSON.stringify(role.policyOverride ?? {});
  const sections = Object.keys(POLICY_SECTIONS) as (keyof typeof POLICY_SECTIONS)[];
  const toggle = (f: PolicyFieldMeta, on: boolean) =>
    setDraft((d) => {
      const next = structuredClone(d) as Record<string, unknown>;
      if (on) setAt(next, f.path, getAt(ws.policies, f.path));
      else {
        unsetAt(next, f.path);
        const sec = next[f.section] as Record<string, unknown> | undefined;
        if (sec && Object.keys(sec).length === 0) delete next[f.section];
      }
      return next as PolicyOverride;
    });
  const setVal = (f: PolicyFieldMeta, v: unknown) =>
    setDraft((d) => {
      const next = structuredClone(d) as Record<string, unknown>;
      setAt(next, f.path, v);
      return next as PolicyOverride;
    });
  const save = () => {
    if (mutateWs((d) => { const r = d.roles.find((x) => x.id === role.id); if (r) r.policyOverride = structuredClone(draft); }, { config: { area: 'ROLES', summary: `Updated policy overrides for “${role.name}” (${countOverrides(draft)} overrides)` }, audit: { module: 'Roles', action: 'role.policy_updated', target: role.name, before: role.policyOverride, after: draft } })) toast.success('Policy overrides saved', 'Effective policy updates for every holder of this role.');
  };
  return (
    <div className="space-y-4">
      <Callout tone="info" title="Cascade: Organization → Role → Employee">
        Settings not overridden here inherit the organization default. If two of a person's roles override the same setting, the role listed later wins; an employee-level override always wins.
      </Callout>
      {sections.map((sec) => (
        <div key={sec}>
          <div className="mb-1.5 text-[13px] font-semibold">{POLICY_SECTIONS[sec]}</div>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {POLICY_FIELDS.filter((f) => f.section === sec).map((f) => {
              const over = getAt(draft, f.path);
              const isOver = over !== undefined;
              const orgVal = getAt(ws.policies, f.path);
              return (
                <li key={f.path} className="grid grid-cols-1 items-center gap-2 px-3 py-2 sm:grid-cols-[1fr_auto_170px]">
                  <div className="min-w-0">
                    <div className="text-[13px]">{f.label}</div>
                    <div className="text-[11px] text-ink-3">Org default: {fmtPolicy(orgVal, f)}</div>
                  </div>
                  <Switch size="sm" checked={isOver} onChange={(v) => toggle(f, v)} disabled={!canManage} />
                  <div className={cn(!isOver && 'pointer-events-none opacity-40')}>
                    <PolicyControl field={f} value={isOver ? over : orgVal} onChange={(v) => setVal(f, v)} disabled={!canManage || !isOver} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {canManage && (
        <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-line bg-surface py-3">
          {dirty && <span className="mr-auto text-xs text-amber-700">Unsaved changes</span>}
          <Button onClick={() => setDraft(structuredClone(role.policyOverride ?? {}))} disabled={!dirty}>
            Discard
          </Button>
          <Button variant="primary" onClick={save} disabled={!dirty}>
            Save overrides
          </Button>
        </div>
      )}
    </div>
  );
}

function fmtPolicy(v: unknown, f: PolicyFieldMeta): string {
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (v === undefined || v === null) return '—';
  return `${String(v).replace(/_/g, ' ')}${f.unit ? ` ${f.unit}` : ''}`;
}

function PolicyControl({ field: f, value, onChange, disabled }: { field: PolicyFieldMeta; value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  if (f.kind === 'bool') return <Switch checked={Boolean(value)} onChange={onChange} disabled={disabled} />;
  if (f.kind === 'select') return <Select selectSize="sm" value={String(value ?? '')} onChange={onChange} options={(f.options ?? []).map((o) => ({ value: o, label: o.replace(/_/g, ' ').toLowerCase() }))} disabled={disabled} />;
  if (f.kind === 'time') return <Input inputSize="sm" type="time" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
  return <NumberInput value={typeof value === 'number' ? value : Number(value ?? 0)} onChange={(v) => onChange(v ?? f.min ?? 0)} min={f.min} max={f.max} unit={f.unit} disabled={disabled} />;
}
