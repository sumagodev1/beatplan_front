import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Download, Eye, MoreHorizontal, Pencil, Send, ShieldPlus, Upload, UserCheck, UserPlus, Users, UserX, Clock } from 'lucide-react';
import type { Employee } from '@/types';
import { useMe, usePerms, useScope, useTenant, useTerm, useWorkspace } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { downloadText, toCsv, uid } from '@/lib/utils';
import { fmtDate, nowISO } from '@/lib/time';
import { pathOf } from '@/lib/hierarchy';
import { Badge, Button, DataTable, FilterBar, IconButton, Menu, PageHeader, Panel, QuotaMeter, SearchInput, Select, SimulatedBadge, StatusBadge, type Column } from '@/components/ui';
import { NodePath, PersonCell, RoleChips } from '@/components/domain/Common';
import { EmployeeFormDialog, nodeOptions } from '@/features/org-admin/EmployeeFormDialog';
import { DeactivateDialog } from '@/features/org-admin/DeactivateDialog';
import { acceptInvite, licenceInfo, reactivateEmployee } from '@/features/org-admin/employeeOps';

export default function EmployeesPage() {
  const ws = useWorkspace();
  const tenant = useTenant();
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const scope = useScope();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [node, setNode] = useState('');
  const [terr, setTerr] = useState('');
  const [mode, setMode] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Employee | null | 'new'>(null);
  const [deactivating, setDeactivating] = useState<Employee[] | null>(null);
  const [bulkRole, setBulkRole] = useState('');
  const [bulkShift, setBulkShift] = useState('');

  useEffect(() => {
    const id = params.get('id');
    if (id) navigate(`/org/employees/${id}`, { replace: true });
    if (params.get('new') === '1') {
      setEditing('new');
      params.delete('new');
      setParams(params, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const lic = licenceInfo(ws, tenant);
  const canCreate = perms.has('employee.record.create');
  const canEdit = perms.has('employee.record.edit');
  const canDeactivate = perms.has('employee.record.deactivate');
  const canImport = perms.has('employee.record.import');

  const visible = useMemo(() => ws.employees.filter((e) => scope.employeeIds.has(e.id)), [ws.employees, scope.employeeIds]);
  const nodeOpts = useMemo(() => nodeOptions(ws, 'ORG_REPORTING'), [ws]);
  const terrOpts = useMemo(() => nodeOptions(ws, 'TERRITORY'), [ws]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return visible.filter((e) => {
      if (needle && ![e.fullName, e.employeeCode, e.mobile, e.email, e.designation].some((s) => s.toLowerCase().includes(needle))) return false;
      if (role && !e.roleIds.includes(role)) return false;
      if (status && e.status !== status) return false;
      if (mode && e.workMode !== mode) return false;
      if (node && !(e.orgNodeId && (e.orgNodeId === node || pathOf(ws, e.orgNodeId).some((n) => n.id === node)))) return false;
      if (terr && !e.territoryNodeIds.some((t) => t === terr || pathOf(ws, t).some((n) => n.id === terr))) return false;
      return true;
    });
  }, [visible, q, role, status, mode, node, terr, ws]);

  const counts = useMemo(() => ({ ACTIVE: visible.filter((e) => e.status === 'ACTIVE').length, INVITED: visible.filter((e) => e.status === 'INVITED').length, INACTIVE: visible.filter((e) => e.status === 'INACTIVE').length }), [visible]);
  const selectedEmps = ws.employees.filter((e) => selected.includes(e.id));

  const reactivate = (e: Employee) => {
    if (lic.remaining <= 0) return toast.error('Licence limit reached', `All ${lic.limit} licences are in use.`);
    void confirm({ title: `Reactivate ${e.fullName}?`, message: 'The person can sign in again. Re-place them in the hierarchy from their profile.', confirmLabel: 'Reactivate' }).then((ok) => {
      if (!ok) return;
      if (mutateWs((d) => reactivateEmployee(d, { actor: me.fullName, tenant }, e.id), { audit: { module: 'Employees', action: 'employee.reactivated', target: `${e.fullName} (${e.employeeCode})`, before: { status: e.status }, after: { status: 'ACTIVE' } } }))
        toast.success(`${e.fullName} reactivated`);
    });
  };

  const simulateSignIn = (e: Employee) => {
    if (mutateWs((d) => void acceptInvite(d, { actor: e.fullName, tenant }, e.id, 'first sign-in, simulated'), { audit: { module: 'Employees', action: 'employee.invite_accepted', target: `${e.fullName} (${e.employeeCode})`, before: { status: 'INVITED' }, after: { status: 'ACTIVE', via: 'Simulated first sign-in' } } }))
      toast.success(`${e.fullName} is now Active`, 'Simulated first sign-in — in production this happens when they open the invite and sign in on the app.');
  };

  const resendInvite = (e: Employee) => {
    if (mutateWs(() => undefined, { audit: { module: 'Employees', action: 'employee.invite_resent', target: `${e.fullName} (${e.employeeCode})`, after: { channels: ['SMS', 'EMAIL'] } } }))
      toast.info('Invitation re-sent (simulated)', `SMS to ${e.mobile} and email to ${e.email || '—'} — no message is actually sent in this demo.`);
  };

  const exportCsv = (list: Employee[]) => {
    const roleName = (id: string) => ws.roles.find((r) => r.id === id)?.name ?? id;
    const csv = toCsv(
      list.map((e) => ({ code: e.employeeCode, name: e.fullName, mobile: e.mobile, email: e.email, designation: e.designation, department: e.department, grade: e.grade, roles: e.roleIds.map(roleName).join('|'), node: e.orgNodeId ? pathOf(ws, e.orgNodeId).map((n) => n.name).join(' > ') : '', workMode: e.workMode, status: e.status, joinedOn: e.joinedOn })),
    );
    downloadText(`employees_${tenant.code}.csv`, csv, 'text/csv');
    mutateWs(() => undefined, { audit: { module: 'Employees', action: 'employee.exported', target: `${list.length} employees (CSV)` }, quiet: true });
  };

  const bulkAddRole = () => {
    const r = ws.roles.find((x) => x.id === bulkRole);
    if (!r) return;
    if (
      mutateWs(
        (d) => {
          for (const e of d.employees) if (selected.includes(e.id) && !e.roleIds.includes(r.id)) {
            e.history.unshift({ id: uid('hist'), at: nowISO(), field: 'ROLE', from: e.roleIds.join(', '), to: [...e.roleIds, r.id].join(', '), by: me.fullName });
            e.roleIds.push(r.id);
          }
        },
        { audit: { module: 'Employees', action: 'employee.bulk_role_added', target: `${selected.length} employees`, after: { role: r.name } } },
      )
    ) {
      toast.success(`Role “${r.name}” added to ${selected.length} ${term.employees.toLowerCase()}`);
      setBulkRole('');
    }
  };

  const bulkSetShift = () => {
    const s = ws.shifts.find((x) => x.id === bulkShift);
    if (!s) return;
    if (mutateWs((d) => d.employees.forEach((e) => selected.includes(e.id) && (e.shiftId = s.id)), { audit: { module: 'Employees', action: 'employee.bulk_shift_changed', target: `${selected.length} employees`, after: { shift: s.name } } })) {
      toast.success(`Shift set to “${s.name}” for ${selected.length} ${term.employees.toLowerCase()}`);
      setBulkShift('');
    }
  };

  const columns: Column<Employee>[] = [
    { key: 'fullName', header: term.employee, cell: (e) => <PersonCell name={e.fullName} sub={`${e.employeeCode} · ${e.designation}`} />, sortValue: (e) => e.fullName },
    { key: 'roles', header: 'Roles', cell: (e) => <RoleChips ws={ws} employee={e} max={2} />, sortable: false },
    { key: 'node', header: 'Reporting position', cell: (e) => <NodePath ws={ws} nodeId={e.orgNodeId} />, sortValue: (e) => (e.orgNodeId ? pathOf(ws, e.orgNodeId).map((n) => n.name).join('/') : ''), hideBelow: 'md' },
    { key: 'terr', header: term.territories, cell: (e) => (e.territoryNodeIds.length ? <span className="text-xs text-ink-2">{e.territoryNodeIds.map((t) => ws.nodes.find((n) => n.id === t)?.name ?? t).join(', ')}</span> : <span className="text-ink-4">—</span>), sortValue: (e) => e.territoryNodeIds.length, hideBelow: 'xl' },
    { key: 'workMode', header: 'Mode', cell: (e) => <Badge>{e.workMode.charAt(0) + e.workMode.slice(1).toLowerCase()}</Badge>, hideBelow: 'lg' },
    { key: 'status', header: 'Status', cell: (e) => <StatusBadge status={e.status} /> },
    { key: 'joinedOn', header: 'Joined', cell: (e) => <span className="text-ink-2">{fmtDate(e.joinedOn)}</span>, hideBelow: 'lg' },
    {
      key: 'actions',
      header: '',
      sortable: false,
      align: 'right',
      cell: (e) => (
        <span onClick={(ev) => ev.stopPropagation()}>
          <Menu
            trigger={(p) => <IconButton icon={MoreHorizontal} label={`Actions for ${e.fullName}`} size="sm" {...p} />}
            items={[
              { label: 'View profile', icon: Eye, onClick: () => navigate(`/org/employees/${e.id}`) },
              { label: 'Edit', icon: Pencil, disabled: !canEdit, onClick: () => setEditing(e) },
              ...(e.status === 'INVITED'
                ? [
                    { label: 'Simulate first sign-in', icon: UserCheck, hint: 'demo', onClick: () => simulateSignIn(e) },
                    { label: 'Resend invitation', icon: Send, onClick: () => resendInvite(e) },
                  ]
                : []),
              { divider: true, label: '' },
              e.status === 'INACTIVE'
                ? { label: 'Reactivate', icon: UserCheck, disabled: !canDeactivate, onClick: () => reactivate(e) }
                : { label: 'Deactivate & transfer…', icon: UserX, danger: true, disabled: !canDeactivate || e.id === me.id, onClick: () => setDeactivating([e]) },
            ]}
          />
        </span>
      ),
    },
  ];

  const filtersActive = Boolean(q || role || status || node || terr || mode);

  return (
    <>
      <PageHeader
        title={term.employees}
        icon={Users}
        description={`Employee master — roles, reporting position, ${term.territories.toLowerCase()}, shift and licence usage. ${scope.scope !== 'ORG' ? `Showing your ${scope.scope.replace(/_/g, ' ').toLowerCase()} only.` : ''}`}
        actions={
          <>
            <Button icon={Download} onClick={() => exportCsv(rows)} disabled={rows.length === 0}>
              Export CSV
            </Button>
            <Button icon={Upload} onClick={() => navigate('/org/employees/import')} disabled={!canImport} title={canImport ? undefined : 'Requires employee.record.import'}>
              Bulk import
            </Button>
            <Button variant="primary" icon={UserPlus} onClick={() => setEditing('new')} disabled={!canCreate || lic.remaining <= 0} title={!canCreate ? 'Requires employee.record.create' : lic.remaining <= 0 ? 'Licence limit reached' : undefined}>
              New {term.employee.toLowerCase()}
            </Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="col-span-2 rounded-xl border border-line bg-surface p-3.5 shadow-card lg:col-span-1">
          <QuotaMeter used={lic.used} limit={lic.limit} label="User licences in use" />
          <p className="mt-1.5 text-xs text-ink-3">Set by Sumago on the {tenant.planId.toLowerCase()} plan</p>
        </div>
        {(['ACTIVE', 'INVITED', 'INACTIVE'] as const).map((s) => (
          <button key={s} type="button" onClick={() => setStatus(status === s ? '' : s)} className={`rounded-xl border bg-surface p-3.5 text-left shadow-card transition-colors ${status === s ? 'border-brand-400' : 'border-line hover:border-line-strong'}`}>
            <div className="text-[13px] font-medium text-ink-3">{s === 'ACTIVE' ? 'Active' : s === 'INVITED' ? 'Invited (not signed in yet)' : 'Deactivated'}</div>
            <div className="tabular mt-1 text-2xl font-semibold">{counts[s]}</div>
          </button>
        ))}
      </div>

      <Panel
        title={
          <span className="flex items-center gap-2">
            {rows.length} {rows.length === 1 ? term.employee.toLowerCase() : term.employees.toLowerCase()}
            {filtersActive && (
              <button
                type="button"
                className="text-xs font-normal text-brand-700 hover:underline"
                onClick={() => {
                  setQ('');
                  setRole('');
                  setStatus('');
                  setNode('');
                  setTerr('');
                  setMode('');
                }}
              >
                Clear filters
              </button>
            )}
          </span>
        }
        actions={
          <FilterBar>
            <SearchInput value={q} onChange={setQ} placeholder="Name, code, mobile, email…" className="w-full sm:w-60" />
            <Select selectSize="sm" value={role} onChange={setRole} placeholder="All roles" options={ws.roles.map((r) => ({ value: r.id, label: r.name }))} className="w-40" />
            <Select selectSize="sm" value={status} onChange={setStatus} placeholder="Any status" options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INVITED', label: 'Invited' }, { value: 'INACTIVE', label: 'Inactive' }]} className="w-32" />
            <Select selectSize="sm" value={node} onChange={setNode} placeholder="Any org node" options={nodeOpts} className="w-44" />
            <Select selectSize="sm" value={terr} onChange={setTerr} placeholder={`Any ${term.territory.toLowerCase()}`} options={terrOpts} className="w-44" />
            <Select selectSize="sm" value={mode} onChange={setMode} placeholder="Any mode" options={[{ value: 'FIELD', label: 'Field' }, { value: 'OFFICE', label: 'Office' }, { value: 'HYBRID', label: 'Hybrid' }]} className="w-32" />
          </FilterBar>
        }
      >
        {selected.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/60 px-4 py-2 text-[13px]">
            <span className="font-medium text-brand-800">{selected.length} selected</span>
            <span className="mx-1 h-4 w-px bg-line-strong" />
            <Select selectSize="sm" value={bulkRole} onChange={setBulkRole} placeholder="Add role…" options={ws.roles.filter((r) => r.isActive).map((r) => ({ value: r.id, label: r.name }))} className="w-40" />
            <Button size="sm" icon={ShieldPlus} disabled={!bulkRole || !canEdit} onClick={bulkAddRole}>
              Add
            </Button>
            <Select selectSize="sm" value={bulkShift} onChange={setBulkShift} placeholder="Set shift…" options={ws.shifts.map((s) => ({ value: s.id, label: s.name }))} className="w-36" />
            <Button size="sm" icon={Clock} disabled={!bulkShift || !canEdit} onClick={bulkSetShift}>
              Apply
            </Button>
            <Button size="sm" icon={Download} onClick={() => exportCsv(selectedEmps)}>
              Export
            </Button>
            <Button size="sm" variant="danger" icon={UserX} disabled={!canDeactivate || selectedEmps.every((e) => e.status === 'INACTIVE')} onClick={() => setDeactivating(selectedEmps.filter((e) => e.status !== 'INACTIVE' && e.id !== me.id))}>
              Deactivate
            </Button>
            <button type="button" className="ml-auto text-xs text-ink-3 hover:text-ink" onClick={() => setSelected([])}>
              Clear selection
            </button>
          </div>
        )}
        <DataTable
          rows={rows}
          columns={columns}
          rowKey={(e) => e.id}
          onRowClick={(e) => navigate(`/org/employees/${e.id}`)}
          selectable
          selected={selected}
          onSelectedChange={setSelected}
          initialSort={{ key: 'fullName', dir: 'asc' }}
          emptyTitle={filtersActive ? 'No matches' : `No ${term.employees.toLowerCase()} yet`}
          emptyDescription={filtersActive ? 'Try clearing a filter.' : 'Create one or import a CSV file.'}
          rowClassName={(e) => (e.status === 'INACTIVE' ? 'opacity-60' : undefined)}
        />
      </Panel>
      <p className="mt-2 flex items-center gap-2 text-xs text-ink-3">
        <SimulatedBadge /> Invitations and OTP delivery are simulated; licence counting treats Active + Invited users as billable.
      </p>

      <EmployeeFormDialog ws={ws} open={editing !== null} onClose={() => setEditing(null)} employee={editing === 'new' ? null : editing} actorName={me.fullName} onSaved={(id) => editing === 'new' && id && navigate(`/org/employees/${id}`)} />
      <DeactivateDialog ws={ws} employees={deactivating ?? []} open={deactivating !== null && deactivating.length > 0} onClose={() => setDeactivating(null)} actorName={me.fullName} onDone={() => setSelected([])} />
    </>
  );
}
