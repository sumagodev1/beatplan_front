import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Ban, Check, Cpu, Eraser, History, KeyRound, Network, Pencil, Plus, Send, Shield, SlidersHorizontal, Trash2, UserCheck, UserRound, UserX, Activity, X } from 'lucide-react';
import type { PolicyOverride, Workspace } from '@/types';
import { useMe, usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { usePlatform } from '@/store/platform';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { PERMISSION_GROUPS } from '@/data/permissions';
import { broadestScope, dynamicEntityPermissionGroups, scopedCustomerIds, scopedEmployeeIds, SCOPE_META, userRoles } from '@/lib/rbac';
import { activeAssignments, directManager, directReports, levelById, managerChain, nodeById } from '@/lib/hierarchy';
import { getAt, POLICY_FIELDS, POLICY_SECTIONS, setAt, unsetAt } from '@/lib/policy';
import { addDays, dateRange, fmtDate, fmtDateTime, fmtShortDate, relativeTime, todayISO } from '@/lib/time';
import { fmtPct, humanize } from '@/lib/format';
import { isProductive } from '@/lib/kpi';
import { cn, uid } from '@/lib/utils';
import { nowISO } from '@/lib/time';
import { Avatar, Badge, Button, Callout, Card, CardHeader, DataTable, Dialog, EmptyState, Input, KeyValue, PageHeader, Panel, Select, StatCard, StatusBadge, Tabs, Timeline, type Column } from '@/components/ui';
import { BarChartX, STATE_COLORS, StackBar, Legend } from '@/components/charts';
import { NodePath, PersonCell } from '@/components/domain/Common';
import { EmployeeFormDialog, LANGUAGES } from '@/features/org-admin/EmployeeFormDialog';
import { DeactivateDialog } from '@/features/org-admin/DeactivateDialog';
import { acceptInvite, licenceInfo, reactivateEmployee } from '@/features/org-admin/employeeOps';
import { fmtPolicyValue, inheritedPolicy, PolicyFieldInput } from '@/features/org-admin/PolicyFields';
import { revokeDevice, versionState, wipeDevice } from '@/features/org-admin/deviceActions';
import { t } from '@/i18n';

type TabKey = 'profile' | 'access' | 'hierarchy' | 'policy' | 'devices' | 'activity' | 'history';

export default function EmployeeDetailPage() {
  const { employeeId } = useParams();
  const ws = useWorkspace();
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const tenant = useTenant();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TabKey) || 'profile';
  const setTab = (t: TabKey) => {
    params.set('tab', t);
    setParams(params, { replace: true });
  };
  const [editing, setEditing] = useState(false);
  const [deactivating, setDeactivating] = useState(false);

  const emp = ws.employees.find((e) => e.id === employeeId);
  if (!emp) {
    return (
      <EmptyState
        icon={UserRound}
        title={`${term.employee} not found`}
        description="The record may have been removed from this workspace."
        action={<Button onClick={() => navigate('/org/employees')}>Back to {term.employees.toLowerCase()}</Button>}
      />
    );
  }

  const mgr = directManager(ws, emp.id);
  const canEdit = perms.has('employee.record.edit');
  const canDeactivate = perms.has('employee.record.deactivate');
  const lic = licenceInfo(ws, tenant);

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: term.employees, to: '/org/employees' }, { label: emp.fullName }]}
        title={
          <span className="flex items-center gap-3">
            <Avatar name={emp.fullName} size="lg" />
            {emp.fullName}
          </span>
        }
        badge={<StatusBadge status={emp.status} />}
        description={`${emp.employeeCode} · ${emp.designation} · ${emp.department} · Grade ${emp.grade}`}
        actions={
          <>
            {emp.status === 'INVITED' && (
              <Button
                icon={UserCheck}
                title="Demo only: marks the invitation as accepted, as if the person signed in for the first time"
                onClick={() => {
                  if (mutateWs((d) => void acceptInvite(d, { actor: emp.fullName, tenant }, emp.id, 'first sign-in, simulated'), { audit: { module: 'Employees', action: 'employee.invite_accepted', target: `${emp.fullName} (${emp.employeeCode})`, before: { status: 'INVITED' }, after: { status: 'ACTIVE', via: 'Simulated first sign-in' } } }))
                    toast.success(`${emp.fullName} is now Active`, 'Simulated first sign-in — in production this happens when they open the invite and sign in on the app.');
                }}
              >
                Simulate first sign-in
              </Button>
            )}
            {emp.status === 'INVITED' && (
              <Button
                icon={Send}
                onClick={() => {
                  if (mutateWs(() => undefined, { audit: { module: 'Employees', action: 'employee.invite_resent', target: `${emp.fullName} (${emp.employeeCode})` } }))
                    toast.info('Invitation re-sent (simulated)', `SMS to ${emp.mobile} — nothing is actually sent in this demo.`);
                }}
              >
                Resend invite
              </Button>
            )}
            <Button icon={Pencil} onClick={() => setEditing(true)} disabled={!canEdit} title={canEdit ? undefined : 'Requires employee.record.edit'}>
              Edit
            </Button>
            {emp.status === 'INACTIVE' ? (
              <Button
                icon={UserCheck}
                disabled={!canDeactivate}
                onClick={async () => {
                  if (lic.remaining <= 0) return toast.error('Licence limit reached');
                  if (await confirm({ title: `Reactivate ${emp.fullName}?`, confirmLabel: 'Reactivate' }))
                    if (mutateWs((d) => reactivateEmployee(d, { actor: me.fullName, tenant }, emp.id), { audit: { module: 'Employees', action: 'employee.reactivated', target: `${emp.fullName} (${emp.employeeCode})`, after: { status: 'ACTIVE' } } }))
                      toast.success(`${emp.fullName} reactivated`);
                }}
              >
                Reactivate
              </Button>
            ) : (
              <Button variant="danger" icon={UserX} disabled={!canDeactivate || emp.id === me.id} title={emp.id === me.id ? 'You cannot deactivate yourself' : undefined} onClick={() => setDeactivating(true)}>
                Deactivate
              </Button>
            )}
          </>
        }
      />

      <Card className="mb-4">
        <KeyValue
          cols={4}
          items={[
            { label: 'Mobile (login)', value: <span className="tabular">{emp.mobile}</span> },
            { label: 'Email', value: emp.email || '—' },
            { label: `Reports to`, value: mgr ? <Link className="text-brand-700 hover:underline" to={`/org/employees/${mgr.id}`}>{mgr.fullName}</Link> : <span className="text-ink-3">No manager (top of tree or unplaced)</span> },
            { label: 'Reporting position', value: <NodePath ws={ws} nodeId={emp.orgNodeId} /> },
          ]}
        />
      </Card>

      <Tabs<TabKey>
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { key: 'profile', label: 'Profile', icon: UserRound },
          { key: 'access', label: 'Roles & permissions', icon: KeyRound },
          { key: 'hierarchy', label: 'Hierarchy', icon: Network },
          { key: 'policy', label: 'Policy overrides', icon: SlidersHorizontal },
          { key: 'devices', label: 'Devices', icon: Cpu, count: ws.devices.filter((d) => d.employeeId === emp.id).length },
          { key: 'activity', label: 'Activity', icon: Activity },
          { key: 'history', label: 'History', icon: History },
        ]}
      />

      {tab === 'profile' && <ProfileTab ws={ws} empId={emp.id} canEdit={canEdit} actor={me.fullName} />}
      {tab === 'access' && <AccessTab ws={ws} empId={emp.id} canEdit={canEdit} actor={me.fullName} />}
      {tab === 'hierarchy' && <HierarchyTab ws={ws} empId={emp.id} />}
      {tab === 'policy' && <PolicyTab ws={ws} empId={emp.id} canEdit={perms.has('org.policy.manage') || canEdit} />}
      {tab === 'devices' && <DevicesTab ws={ws} empId={emp.id} actor={me.fullName} canRevoke={perms.has('device.record.revoke')} canWipe={perms.has('device.record.wipe')} />}
      {tab === 'activity' && <ActivityTab ws={ws} empId={emp.id} />}
      {tab === 'history' && <HistoryTab ws={ws} empId={emp.id} />}

      <EmployeeFormDialog ws={ws} open={editing} onClose={() => setEditing(false)} employee={emp} actorName={me.fullName} />
      <DeactivateDialog ws={ws} employees={[emp]} open={deactivating} onClose={() => setDeactivating(false)} actorName={me.fullName} />
    </>
  );
}

/* ---------------- Profile ---------------- */
function ProfileTab({ ws, empId, canEdit, actor }: { ws: Workspace; empId: string; canEdit: boolean; actor: string }) {
  const emp = ws.employees.find((e) => e.id === empId)!;
  const shift = ws.shifts.find((s) => s.id === emp.shiftId);
  const [editCustom, setEditCustom] = useState(false);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Employee master" />
        <KeyValue
          cols={3}
          items={[
            { label: 'Employee code', value: <span className="font-mono">{emp.employeeCode}</span> },
            { label: 'Designation', value: emp.designation },
            { label: 'Department', value: emp.department },
            { label: 'Grade', value: emp.grade },
            { label: 'Work mode', value: humanize(emp.workMode) },
            { label: 'Shift', value: shift ? `${shift.name} (${shift.start}–${shift.end})` : '—' },
            { label: 'Base city', value: emp.city },
            { label: 'Joined on', value: fmtDate(emp.joinedOn) },
            { label: 'App language', value: LANGUAGES[emp.language] ?? emp.language.toUpperCase() },
            { label: 'Quiet hours', value: emp.quietHours.enabled ? `${emp.quietHours.start}–${emp.quietHours.end}` : 'Off' },
            { label: 'Deactivated on', value: emp.deactivatedOn ? fmtDate(emp.deactivatedOn) : '—' },
          ]}
        />
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader
            title="Additional fields"
            description="Tenant-defined employee attributes"
            actions={
              <Button size="sm" icon={Pencil} disabled={!canEdit} onClick={() => setEditCustom(true)}>
                Edit
              </Button>
            }
          />
          {Object.keys(emp.customData).length === 0 ? (
            <p className="text-[13px] text-ink-3">No additional fields captured.</p>
          ) : (
            <KeyValue cols={2} items={Object.entries(emp.customData).map(([k, v]) => ({ label: humanize(k.replace(/([A-Z])/g, '_$1')), value: String(v ?? '—') }))} />
          )}
        </Card>
        <Card>
          <CardHeader title="Leave balances" />
          <div className="grid grid-cols-2 gap-2">
            {ws.leaveTypes.map((lt) => (
              <div key={lt.code} className="rounded-lg border border-line px-3 py-2">
                <div className="text-xs text-ink-3">{lt.name}</div>
                <div className="tabular text-lg font-semibold">{emp.leaveBalances[lt.code] ?? 0}</div>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <CustomDataDialog ws={ws} empId={empId} open={editCustom} onClose={() => setEditCustom(false)} actor={actor} />
    </div>
  );
}

function CustomDataDialog({ ws, empId, open, onClose, actor }: { ws: Workspace; empId: string; open: boolean; onClose: () => void; actor: string }) {
  const emp = ws.employees.find((e) => e.id === empId)!;
  const [rows, setRows] = useState<[string, string][]>([]);
  useEffect(() => {
    if (open) setRows(Object.entries(emp.customData).map(([k, v]) => [k, String(v ?? '')]));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => {
    const data: Record<string, unknown> = {};
    for (const [k, v] of rows) if (k.trim()) data[k.trim()] = v;
    if (
      mutateWs(
        (d) => {
          const e = d.employees.find((x) => x.id === empId)!;
          e.customData = data;
        },
        { audit: { module: 'Employees', action: 'employee.custom_fields_updated', target: emp.fullName, before: emp.customData, after: data } },
      )
    ) {
      toast.success('Additional fields saved');
      onClose();
    }
    void actor;
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Additional fields"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {rows.map(([k, v], i) => (
          <div key={i} className="flex gap-2">
            <Input value={k} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} placeholder="Field key" className="font-mono" />
            <Input value={v} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} placeholder="Value" />
            <Button variant="ghost" icon={Trash2} aria-label="Remove field" onClick={() => setRows((r) => r.filter((_, j) => j !== i))} />
          </div>
        ))}
        <Button size="sm" icon={Plus} onClick={() => setRows((r) => [...r, ['', '']])}>
          Add field
        </Button>
      </div>
    </Dialog>
  );
}

/* ---------------- Roles & permissions ---------------- */
function AccessTab({ ws, empId, canEdit, actor }: { ws: Workspace; empId: string; canEdit: boolean; actor: string }) {
  const emp = ws.employees.find((e) => e.id === empId)!;
  const term = useTerm();
  const [addRole, setAddRole] = useState('');
  const roles = userRoles(ws, empId);
  const viaNode = activeAssignments(ws).filter((a) => a.userId === empId && !emp.roleIds.includes(a.roleId));
  const scope = broadestScope(roles);
  const visibleEmps = useMemo(() => scopedEmployeeIds(ws, empId).size, [ws, empId]);
  const visibleCust = useMemo(() => scopedCustomerIds(ws, empId).size, [ws, empId]);
  const granted = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of roles) for (const p of r.permissions) m.set(p, [...(m.get(p) ?? []), r.name]);
    return m;
  }, [roles]);
  const groups = useMemo(() => [...PERMISSION_GROUPS.map((g) => ({ key: g.key, label: g.label, perms: g.perms.map((p) => ({ key: p.key, label: p.label })) })), ...dynamicEntityPermissionGroups(ws)], [ws]);

  const changeRoles = (next: string[], what: string) => {
    if (next.length === 0) return toast.error('At least one role is required');
    if (
      mutateWs(
        (d) => {
          const e = d.employees.find((x) => x.id === empId)!;
          e.history.unshift({ id: uid('hist'), at: nowISO(), field: 'ROLE', from: e.roleIds.map((r) => d.roles.find((x) => x.id === r)?.name).join(', '), to: next.map((r) => d.roles.find((x) => x.id === r)?.name).join(', '), by: actor });
          e.roleIds = next;
        },
        { audit: { module: 'Employees', action: 'employee.roles_changed', target: emp.fullName, before: { roles: emp.roleIds }, after: { roles: next } } },
      )
    )
      toast.success(what, 'Menus, actions and data visibility update immediately for this person.');
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="space-y-4">
        <Card>
          <CardHeader title="Assigned roles" description="Effective access is the union of all roles" />
          <ul className="space-y-2">
            {emp.roleIds.map((rid) => {
              const r = ws.roles.find((x) => x.id === rid);
              if (!r) return null;
              return (
                <li key={rid} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.color }} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">
                      {r.name} {!r.isActive && <Badge tone="neutral">Inactive role</Badge>}
                    </div>
                    <div className="text-xs text-ink-3">
                      Direct · {SCOPE_META[r.dataScope].label} · {r.permissions.length} permissions
                    </div>
                  </div>
                  <button type="button" disabled={!canEdit || emp.roleIds.length === 1} onClick={() => changeRoles(emp.roleIds.filter((x) => x !== rid), `Role “${r.name}” removed`)} className="rounded p-1 text-ink-4 hover:bg-slate-100 hover:text-red-600 disabled:opacity-30" aria-label={`Remove ${r.name}`}>
                    <X size={14} />
                  </button>
                </li>
              );
            })}
            {viaNode.map((a) => {
              const r = ws.roles.find((x) => x.id === a.roleId);
              return (
                <li key={a.id} className="flex items-center gap-2 rounded-lg border border-dashed border-line-strong px-3 py-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r?.color }} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">{r?.name}</div>
                    <div className="text-xs text-ink-3">Via node assignment · {nodeById(ws, a.nodeId)?.name}</div>
                  </div>
                </li>
              );
            })}
          </ul>
          {canEdit && (
            <div className="mt-3 flex gap-2">
              <Select selectSize="sm" value={addRole} onChange={setAddRole} placeholder="Add a role…" options={ws.roles.filter((r) => r.isActive && !emp.roleIds.includes(r.id)).map((r) => ({ value: r.id, label: r.name }))} className="flex-1" />
              <Button
                size="sm"
                icon={Plus}
                disabled={!addRole}
                onClick={() => {
                  changeRoles([...emp.roleIds, addRole], `Role “${ws.roles.find((r) => r.id === addRole)?.name}” added`);
                  setAddRole('');
                }}
              >
                Add
              </Button>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Data scope" icon={Shield} />
          <div className="text-[15px] font-semibold">{SCOPE_META[scope].label}</div>
          <p className="text-xs text-ink-3">{SCOPE_META[scope].description} — broadest scope across all roles wins.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <div className="text-xs text-ink-3">{term.employees} visible</div>
              <div className="tabular text-lg font-semibold">{visibleEmps}</div>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <div className="text-xs text-ink-3">{term.customers} visible</div>
              <div className="tabular text-lg font-semibold">{visibleCust}</div>
            </div>
          </div>
        </Card>
      </div>
      <Panel className="lg:col-span-2" title="Effective permissions" description={`${granted.size} granted · hover a permission to see which role grants it`}>
        <div className="divide-y divide-line">
          {groups.map((g) => {
            const n = g.perms.filter((p) => granted.has(p.key)).length;
            return (
              <div key={g.key} className="px-4 py-3">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium">{g.label}</span>
                  <span className={cn('tabular text-xs', n === 0 ? 'text-ink-4' : n === g.perms.length ? 'text-emerald-700' : 'text-ink-2')}>
                    {n}/{g.perms.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {g.perms.map((p) => {
                    const by = granted.get(p.key);
                    return (
                      <span
                        key={p.key}
                        title={by ? `${p.key} — granted by ${by.join(', ')}` : `${p.key} — not granted`}
                        className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs', by ? 'bg-blue-50 text-blue-800 ring-1 ring-blue-200 ring-inset' : 'bg-slate-50 text-ink-4')}
                      >
                        {by ? <Check size={11} /> : <Ban size={11} />}
                        {p.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </Panel>
    </div>
  );
}

/* ---------------- Hierarchy ---------------- */
function HierarchyTab({ ws, empId }: { ws: Workspace; empId: string }) {
  const emp = ws.employees.find((e) => e.id === empId)!;
  const term = useTerm();
  const chain = managerChain(ws, empId);
  const reports = directReports(ws, empId);
  const history = ws.assignments.filter((a) => a.userId === empId).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1));
  const cols: Column<(typeof history)[number]>[] = [
    { key: 'node', header: 'Node', cell: (a) => <NodePath ws={ws} nodeId={a.nodeId} />, sortValue: (a) => nodeById(ws, a.nodeId)?.name ?? '' },
    { key: 'level', header: 'Level', cell: (a) => levelById(ws, nodeById(ws, a.nodeId)?.levelId ?? '')?.levelName ?? '—', hideBelow: 'md' },
    { key: 'role', header: 'Role', cell: (a) => ws.roles.find((r) => r.id === a.roleId)?.name ?? '—' },
    { key: 'primary', header: 'Primary', cell: (a) => (a.isPrimary ? <Badge tone="blue">Primary</Badge> : <span className="text-ink-4">—</span>), hideBelow: 'md' },
    { key: 'effectiveFrom', header: 'From', cell: (a) => fmtShortDate(a.effectiveFrom), sortValue: (a) => a.effectiveFrom },
    { key: 'effectiveTo', header: 'To', cell: (a) => (a.effectiveTo ? fmtShortDate(a.effectiveTo) : <Badge tone="green">Current</Badge>), sortValue: (a) => a.effectiveTo ?? '9999' },
    { key: 'note', header: 'Note', cell: (a) => <span className="text-xs text-ink-3">{a.note ?? '—'}</span>, hideBelow: 'lg' },
  ];
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader title="Manager chain" description="Back-traversal used for approvals & escalation" />
        {chain.length === 0 ? (
          <p className="text-[13px] text-ink-3">No reporting levels above this person.</p>
        ) : (
          <ol className="space-y-2">
            {chain.map((c) => (
              <li key={c.node.id} className="rounded-lg border border-line px-3 py-2">
                <div className="flex items-center justify-between text-xs text-ink-3">
                  <span>
                    Level {c.distance} up · {levelById(ws, c.node.levelId)?.levelName}
                  </span>
                  <span>{c.node.name}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {c.users.map((u) => (
                    <Link key={u.id} to={`/org/employees/${u.id}`} className="inline-flex items-center gap-1 rounded-md bg-slate-50 px-1.5 py-0.5 text-xs hover:bg-slate-100">
                      <Avatar name={u.fullName} size="xs" />
                      {u.fullName}
                    </Link>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
      <Card>
        <CardHeader title={`Direct reports (${reports.length})`} description="Forward traversal, first level" />
        {reports.length === 0 ? (
          <p className="text-[13px] text-ink-3">Nobody reports directly to this person.</p>
        ) : (
          <ul className="space-y-1">
            {reports.map((r) => (
              <li key={r.id}>
                <Link to={`/org/employees/${r.id}`} className="block rounded-md px-1.5 py-1 hover:bg-slate-50">
                  <PersonCell name={r.fullName} sub={r.designation} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title={`Assigned ${term.territories.toLowerCase()}`} />
        {emp.territoryNodeIds.length === 0 ? (
          <p className="text-[13px] text-ink-3">None.</p>
        ) : (
          <ul className="space-y-1.5">
            {emp.territoryNodeIds.map((t) => (
              <li key={t}>
                <NodePath ws={ws} nodeId={t} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Panel className="lg:col-span-3" title="Node assignment history" description="Effective-dated — closed assignments keep historical reports accurate after restructures">
        <DataTable rows={history} columns={cols} rowKey={(a) => a.id} initialSort={{ key: 'effectiveFrom', dir: 'desc' }} emptyTitle="Never placed in the hierarchy" pageSize={10} />
      </Panel>
    </div>
  );
}

/* ---------------- Policy overrides ---------------- */
function PolicyTab({ ws, empId, canEdit }: { ws: Workspace; empId: string; canEdit: boolean }) {
  const emp = ws.employees.find((e) => e.id === empId)!;
  const [draft, setDraft] = useState<PolicyOverride>(() => structuredClone(emp.policyOverride));
  useEffect(() => setDraft(structuredClone(emp.policyOverride)), [emp.policyOverride]);
  const inherited = useMemo(() => inheritedPolicy(ws, empId), [ws, empId]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(emp.policyOverride);
  const count = POLICY_FIELDS.filter((f) => getAt(draft, f.path) !== undefined).length;

  const toggle = (path: string, on: boolean) => {
    const next = structuredClone(draft) as Record<string, unknown>;
    if (on) setAt(next, path, getAt(inherited.value, path));
    else {
      unsetAt(next, path);
      const sec = path.split('.')[0];
      if (next[sec] && Object.keys(next[sec] as object).length === 0) delete next[sec];
    }
    setDraft(next as PolicyOverride);
  };
  const setVal = (path: string, v: unknown) => {
    const next = structuredClone(draft) as Record<string, unknown>;
    setAt(next, path, v);
    setDraft(next as PolicyOverride);
  };
  const save = () => {
    if (
      mutateWs(
        (d) => {
          d.employees.find((x) => x.id === empId)!.policyOverride = draft;
        },
        { audit: { module: 'Policies', action: 'policy.employee_override_updated', target: emp.fullName, before: emp.policyOverride, after: draft } },
      )
    )
      toast.success('Employee policy overrides saved', 'Pushed to the mobile app at next config sync (simulated).');
  };

  return (
    <Panel
      title="Employee-level policy overrides"
      description="Cascade: Org default → Role override → Employee override (most specific wins). Only switch on what must differ for this person."
      actions={
        <>
          <Badge tone={count ? 'amber' : 'neutral'}>{count} override(s)</Badge>
          <Button size="sm" disabled={!dirty} onClick={() => setDraft(structuredClone(emp.policyOverride))}>
            Discard
          </Button>
          <Button size="sm" variant="primary" disabled={!dirty || !canEdit} onClick={save}>
            Save overrides
          </Button>
        </>
      }
    >
      <div className="divide-y divide-line">
        {(Object.keys(POLICY_SECTIONS) as (keyof typeof POLICY_SECTIONS)[]).map((sec) => (
          <div key={sec} className="px-4 py-3">
            <div className="mb-1 text-[11px] font-semibold tracking-wide text-ink-4 uppercase">{POLICY_SECTIONS[sec]}</div>
            {POLICY_FIELDS.filter((f) => f.section === sec).map((f) => {
              const ov = getAt(draft, f.path);
              const on = ov !== undefined;
              return (
                <div key={f.path} className={cn('flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md px-2 py-1.5', on && 'bg-amber-50/70')}>
                  <span className="min-w-[200px] flex-1 text-[13px]">{f.label}</span>
                  <span className="w-48 text-xs text-ink-3">
                    Inherited: <span className="font-medium text-ink-2">{fmtPolicyValue(f, getAt(inherited.value, f.path))}</span>
                    <span className="block text-[11px] text-ink-4">{inherited.sourceOf(f.path)}</span>
                  </span>
                  <label className="flex items-center gap-1.5 text-xs text-ink-2">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--brand)]" checked={on} disabled={!canEdit} onChange={(e) => toggle(f.path, e.target.checked)} />
                    Override
                  </label>
                  <div className="w-48">{on ? <PolicyFieldInput meta={f} value={ov} onChange={(v) => setVal(f.path, v)} disabled={!canEdit} /> : <span className="text-xs text-ink-4">—</span>}</div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Panel>
  );
}

/* ---------------- Devices ---------------- */
function DevicesTab({ ws, empId, actor, canRevoke, canWipe }: { ws: Workspace; empId: string; actor: string; canRevoke: boolean; canWipe: boolean }) {
  const versions = usePlatform((s) => s.appVersions);
  const devices = ws.devices.filter((d) => d.employeeId === empId);
  if (devices.length === 0) return <Card><EmptyState icon={Cpu} title="No devices bound" description="The person has not signed in on the mobile app yet." compact /></Card>;
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {devices.map((d) => {
        const vs = versionState(d, versions);
        return (
          <Card key={d.id}>
            <CardHeader
              title={d.deviceName}
              description={`${d.model} · ${d.os === 'IOS' ? 'iOS' : 'Android'} ${d.osVersion.replace(/^(Android|iOS)\s*/i, '')}`}
              actions={
                <span className="flex flex-wrap items-center gap-1">
                  <StatusBadge status={d.status} />
                  {d.wipeRequested && <Badge tone="amber">{t('devices.badge.wipe')}</Badge>}
                </span>
              }
            />
            <KeyValue
              cols={2}
              items={[
                { label: 'App version', value: <span className="flex items-center gap-1.5">{d.appVersion}{vs === 'BELOW_MIN' ? <Badge tone="red">Below minimum</Badge> : vs === 'UPDATE_AVAILABLE' ? <Badge tone="amber">Update available</Badge> : null}</span> },
                { label: 'Bound', value: fmtDate(d.boundAt) },
                { label: 'Last seen', value: relativeTime(d.lastSeenAt) },
                { label: 'Biometric unlock', value: d.biometricEnabled ? 'Enabled' : 'Off' },
              ]}
            />
            {(d.rooted || d.mockLocationDetected) && (
              <Callout tone="warning" className="mt-3">
                {d.rooted && 'Rooted / jailbroken device detected. '}
                {d.mockLocationDetected && 'Mock-location app detected — GPS points are flagged.'}
              </Callout>
            )}
            {d.status === 'ACTIVE' && (
              <div className="mt-3 flex gap-2">
                <Button size="sm" icon={Ban} disabled={!canRevoke} onClick={() => revokeDevice(ws, d, actor)}>
                  Revoke binding
                </Button>
                <Button size="sm" variant="danger" icon={Eraser} disabled={!canWipe} onClick={() => wipeDevice(ws, d, actor)}>
                  Remote wipe
                </Button>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

/* ---------------- Activity ---------------- */
function ActivityTab({ ws, empId }: { ws: Workspace; empId: string }) {
  const term = useTerm();
  const to = todayISO();
  const from = addDays(to, -29);
  const att = ws.attendance.filter((a) => a.employeeId === empId && a.date >= from && a.date <= to);
  const visits = ws.visits.filter((v) => v.employeeId === empId && v.date >= from && v.date <= to);
  const completed = visits.filter((v) => v.status === 'COMPLETED');
  const missed = visits.filter((v) => v.status === 'MISSED');
  const productive = completed.filter(isProductive).length;
  const avgDur = completed.length ? Math.round(completed.reduce((s, v) => s + (v.durationMin ?? 0), 0) / completed.length) : 0;
  const byStatus = (s: string) => att.filter((a) => a.status === s).length;
  const series = dateRange(from, to).map((d) => ({ day: d.slice(5), Completed: visits.filter((v) => v.date === d && v.status === 'COMPLETED').length, Missed: visits.filter((v) => v.date === d && v.status === 'MISSED').length }));
  const segs = [
    { label: 'Present', value: byStatus('PRESENT'), color: STATE_COLORS.good },
    { label: 'Late', value: byStatus('LATE'), color: STATE_COLORS.warning },
    { label: 'Half day', value: byStatus('HALF_DAY'), color: STATE_COLORS.serious },
    { label: 'Absent / missed punch', value: byStatus('ABSENT') + byStatus('MISSED_PUNCH'), color: STATE_COLORS.critical },
    { label: 'Leave / off / holiday', value: byStatus('ON_LEAVE') + byStatus('WEEKLY_OFF') + byStatus('HOLIDAY'), color: STATE_COLORS.neutral },
  ];
  if (att.length === 0 && visits.length === 0) return <Card><EmptyState icon={Activity} title="No activity in the last 30 days" compact /></Card>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={`${term.visits} completed`} value={completed.length} hint={`${missed.length} missed · last 30 days`} />
        <StatCard label="Productive" value={fmtPct(completed.length ? (productive / completed.length) * 100 : 0)} hint={`${productive} with order or positive outcome`} />
        <StatCard label="Avg. duration" value={`${avgDur} min`} hint={`${visits.filter((v) => v.flagged).length} flagged (radius / mock GPS)`} />
        <StatCard label="Days present" value={byStatus('PRESENT') + byStatus('LATE') + byStatus('HALF_DAY')} hint={`${byStatus('LATE')} late arrivals`} />
      </div>
      <Card>
        <CardHeader title="Attendance mix" description={`${fmtShortDate(from)} – ${fmtShortDate(to)}`} />
        <StackBar segments={segs} height={12} />
        <Legend className="mt-2" items={segs.map((s) => ({ label: s.label, color: s.color, value: s.value }))} />
      </Card>
      <Card>
        <CardHeader title={`${term.visits} per day`} />
        <BarChartX data={series} xKey="day" series={[{ key: 'Completed', label: 'Completed' }, { key: 'Missed', label: 'Missed', color: STATE_COLORS.critical }]} stacked height={200} />
      </Card>
    </div>
  );
}

/* ---------------- History ---------------- */
function HistoryTab({ ws, empId }: { ws: Workspace; empId: string }) {
  const emp = ws.employees.find((e) => e.id === empId)!;
  const items = useMemo(() => {
    const h = emp.history.map((x) => ({ id: x.id, at: x.at, title: <span><span className="font-medium">{humanize(x.field)}</span> changed: {x.from} → {x.to}</span>, meta: `${fmtDateTime(x.at)} · by ${x.by}`, tone: 'blue' as const }));
    const a = ws.audit
      .filter((x) => x.target.includes(emp.fullName) || x.actorId === empId)
      .slice(0, 40)
      .map((x) => ({ id: x.id, at: x.at, title: <span><span className="font-mono text-xs">{x.action}</span> · {x.target}</span>, meta: `${fmtDateTime(x.at)} · ${x.actorId === empId ? 'performed by this person' : `by ${x.actorName}`} · ${x.deviceId}`, tone: 'neutral' as const }));
    return [...h, ...a].sort((p, q) => (p.at < q.at ? 1 : -1));
  }, [emp, ws.audit, empId]);
  return (
    <Panel title="Change history" description="Employee history (manager, node, role, grade, status, device) merged with audit entries" bodyClassName="p-4">
      {items.length === 0 ? <EmptyState icon={History} title="No history yet" compact /> : <Timeline items={items} />}
    </Panel>
  );
}
