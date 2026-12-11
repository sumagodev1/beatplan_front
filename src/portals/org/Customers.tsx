import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { AlertTriangle, CalendarClock, Download, List, Map as MapIcon, MoreHorizontal, Pencil, Plus, ShieldCheck, Store, UserRoundCog, Users } from 'lucide-react';
import type { Column } from '@/components/ui';
import type { Customer, Workspace } from '@/types';
import { displayValue } from '@/lib/forms';
import { descendantsOf, levelById, nodeById, pathOf, treeNodes } from '@/lib/hierarchy';
import { fmtDate, relativeTime } from '@/lib/time';
import { downloadText, toCsv } from '@/lib/utils';
import { notify } from '@/lib/notify';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { usePerms, useScope, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, DataTable, Dialog, Drawer, Field, FilterBar, IconButton, Menu, PageHeader, Panel, SearchInput, Segmented, Select, StatCard, StatusBadge, Tabs } from '@/components/ui';
import { empName } from '@/components/domain/Common';
import { SimulatedMap, type MapMarker } from '@/components/domain/SimulatedMap';
import { CLASS_COLOR, CLASS_TONE, customerFields, customerValues, daysSince, isDueForVisit, pendingApprovalFor } from '@/features/field/helpers';
import { CustomerFormDialog, CustomerVerifyPanel } from '@/features/field/CustomerForm';
import { currentStep } from '@/lib/approvals';

type TabKey = 'all' | 'pending';

export default function CustomersPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const scope = useScope();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const redirectId = params.get('id');
  const tab = (params.get('tab') as TabKey) ?? 'all';
  const verifyId = params.get('verify');
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const [view, setView] = useState<'list' | 'map'>('list');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [cls, setCls] = useState('');
  const [terr, setTerr] = useState('');
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [bulkOwner, setBulkOwner] = useState<string | null>(null);

  useEffect(() => setSelected([]), [tab]);

  const fields = useMemo(() => customerFields(ws), [ws]);
  const listFields = fields.filter((f) => f.showInList && !['photo', 'signature', 'geo'].includes(f.type));
  const scoped = useMemo(() => ws.customers.filter((c) => scope.customerIds.has(c.id)), [ws.customers, scope.customerIds]);
  const terrSet = useMemo(() => (terr ? new Set(descendantsOf(ws, terr, true).map((n) => n.id)) : null), [ws, terr]);

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return scoped.filter(
      (c) =>
        (!type || c.type === type) &&
        (!cls || c.category === cls) &&
        (!terrSet || terrSet.has(c.territoryNodeId)) &&
        (!status || c.status === status) &&
        (!owner || (owner === '__none' ? !c.ownerUserId : c.ownerUserId === owner)) &&
        (!qq || c.name.toLowerCase().includes(qq) || c.code.toLowerCase().includes(qq) || c.phone.includes(qq) || c.contactPerson.toLowerCase().includes(qq)),
    );
  }, [scoped, q, type, cls, terrSet, status, owner]);

  const pending = useMemo(() => scoped.filter((c) => c.status === 'PENDING_VERIFICATION'), [scoped]);
  const due = useMemo(() => filtered.filter((c) => c.status === 'ACTIVE' && isDueForVisit(ws, c)).length, [filtered, ws]);
  const owners = useMemo(() => ws.employees.filter((e) => scope.employeeIds.has(e.id) && e.workMode !== 'OFFICE' && e.status === 'ACTIVE').sort((a, b) => a.fullName.localeCompare(b.fullName)), [ws.employees, scope.employeeIds]);
  const terrOptions = useMemo(
    () =>
      treeNodes(ws, 'TERRITORY')
        .filter((n) => (levelById(ws, n.levelId)?.levelOrder ?? 0) > 10)
        .map((n) => ({ value: n.id, label: `${'  '.repeat(Math.max(0, pathOf(ws, n.id).length - 2))}${n.name} · ${levelById(ws, n.levelId)?.levelName ?? ''}` }))
        .sort((a, b) => pathOf(ws, a.value).map((p) => p.name).join('/').localeCompare(pathOf(ws, b.value).map((p) => p.name).join('/'))),
    [ws],
  );

  if (redirectId) return <Navigate to={`/org/customers/${redirectId}`} replace />;

  const canCreate = perms.has('customer.record.create');
  const canEdit = perms.has('customer.record.edit');
  const canExport = perms.has('customer.record.export');
  const verifyCustomer = verifyId ? ws.customers.find((c) => c.id === verifyId) : undefined;

  const columns: Column<Customer>[] = [
    ...listFields.map<Column<Customer>>((f) => {
      if (f.key === 'name')
        return {
          key: 'name',
          header: f.label,
          sortValue: (c) => c.name,
          cell: (c) => (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-medium text-ink">
                <span className="truncate">{c.name}</span>
                {c.duplicateOfId && <Badge tone="red" icon={<AlertTriangle size={11} />}>Duplicate?</Badge>}
              </div>
              <div className="truncate text-xs text-ink-3">{c.contactPerson || c.phone}</div>
            </div>
          ),
        };
      if (f.key === 'category') return { key: 'category', header: 'Class', sortValue: (c) => c.category, cell: (c) => <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>, width: '70px' };
      if (f.key === 'code') return { key: 'code', header: f.label, sortValue: (c) => c.code, cell: (c) => <span className="tabular text-xs text-ink-2">{c.code}</span>, hideBelow: 'md' };
      if (f.key === 'city') return { key: 'city', header: f.label, sortValue: (c) => c.city, hideBelow: 'lg' };
      if (f.key === 'type') return { key: 'type', header: f.label, sortValue: (c) => c.type, hideBelow: 'sm' };
      return { key: f.key, header: f.label, sortValue: (c) => String(customerValues(c)[f.key] ?? ''), cell: (c) => <span className="text-ink-2">{displayValue(f, customerValues(c)[f.key])}</span>, hideBelow: 'xl' };
    }),
    { key: 'terr', header: term.territory, sortValue: (c) => nodeById(ws, c.territoryNodeId)?.name ?? '', cell: (c) => <span className="text-ink-2">{nodeById(ws, c.territoryNodeId)?.name ?? '—'}</span>, hideBelow: 'lg' },
    { key: 'owner', header: 'Owner', sortValue: (c) => empName(ws, c.ownerUserId), cell: (c) => <span className="text-ink-2">{c.ownerUserId ? empName(ws, c.ownerUserId) : <span className="text-ink-4">Unassigned</span>}</span>, hideBelow: 'md' },
    {
      key: 'last',
      header: `Last ${term.visit.toLowerCase()}`,
      sortValue: (c) => c.lastVisitAt ?? '',
      cell: (c) => (
        <div className="text-xs">
          <div className="text-ink-2">{c.lastVisitAt ? relativeTime(c.lastVisitAt) : 'Never'}</div>
          {c.status === 'ACTIVE' && isDueForVisit(ws, c) && <span className="font-medium text-amber-700">Due</span>}
        </div>
      ),
      hideBelow: 'sm',
    },
    { key: 'status', header: 'Status', sortValue: (c) => c.status, cell: (c) => <StatusBadge status={c.status} /> },
    {
      key: 'menu',
      header: '',
      sortable: false,
      width: '44px',
      cell: (c) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Menu
            trigger={(p) => <IconButton {...p} icon={MoreHorizontal} label="Actions" size="sm" />}
            items={[
              { label: 'Open 360° view', icon: Store, onClick: () => navigate(`/org/customers/${c.id}`) },
              { label: 'Edit', icon: Pencil, onClick: () => setEditId(c.id), disabled: !canEdit },
              ...(c.status === 'PENDING_VERIFICATION' ? [{ label: 'Verify / reject', icon: ShieldCheck, onClick: () => setParams({ tab: 'pending', verify: c.id }, { replace: true }) }] : []),
            ]}
          />
        </div>
      ),
    },
  ];

  const pendingColumns: Column<Customer>[] = [
    {
      key: 'name',
      header: term.customer,
      sortValue: (c) => c.name,
      cell: (c) => (
        <div>
          <div className="flex items-center gap-1.5 font-medium">
            {c.name}
            {c.duplicateOfId && <Badge tone="red" icon={<AlertTriangle size={11} />}>Possible duplicate</Badge>}
          </div>
          <div className="text-xs text-ink-3">
            {c.code} · {c.type}
          </div>
        </div>
      ),
    },
    { key: 'category', header: 'Class', cell: (c) => <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>, sortValue: (c) => c.category },
    { key: 'by', header: 'Added by', sortValue: (c) => empName(ws, c.createdBy), cell: (c) => <span className="text-ink-2">{empName(ws, c.createdBy)}</span>, hideBelow: 'sm' },
    { key: 'source', header: 'Source', cell: (c) => <Badge tone="neutral">{c.source.toLowerCase()}</Badge>, hideBelow: 'md' },
    { key: 'at', header: 'Added', sortValue: (c) => c.createdAt, cell: (c) => <span className="text-xs text-ink-2">{relativeTime(c.createdAt)}</span>, hideBelow: 'md' },
    {
      key: 'step',
      header: 'Waiting on',
      sortable: false,
      cell: (c) => {
        const req = pendingApprovalFor(ws, 'CUSTOMER_ONBOARDING', c.id);
        const step = req ? currentStep(req) : undefined;
        return <span className="text-xs text-ink-2">{step ? step.approverIds.map((id) => empName(ws, id)).join(', ') || step.label : 'Any verifier'}</span>;
      },
      hideBelow: 'lg',
    },
    {
      key: 'act',
      header: '',
      sortable: false,
      align: 'right',
      cell: () => (
        <Button size="xs" icon={ShieldCheck}>
          Review
        </Button>
      ),
    },
  ];

  const exportCsv = () => {
    downloadText(`${term.customers.toLowerCase()}-${fmtDate(new Date().toISOString()).replace(/\s/g, '-')}.csv`, toCsv(filtered.map((c) => customerCsvRow(ws, c))), 'text/csv');
    toast.success('CSV downloaded', `${filtered.length} ${term.customers.toLowerCase()} (all entity fields).`);
  };

  const markers: MapMarker[] = filtered.slice(0, 700).map((c) => ({ id: c.id, pos: c.location, kind: 'point', color: CLASS_COLOR[c.category], title: `${c.name} · ${c.code}`, faded: c.status !== 'ACTIVE', onClick: () => navigate(`/org/customers/${c.id}`) }));

  return (
    <>
      <PageHeader
        icon={Store}
        title={term.customers}
        description={`${term.customer} master driven by the dynamic ${term.customer.toLowerCase()} entity — fields, list columns and validations come from configuration.`}
        actions={
          <>
            <Button icon={Download} onClick={exportCsv} disabled={!canExport || !filtered.length} title={canExport ? undefined : 'Requires customer.record.export'}>
              Export CSV
            </Button>
            {canCreate ? (
              <Button variant="primary" icon={Plus} onClick={() => setFormOpen(true)}>
                New {term.customer.toLowerCase()}
              </Button>
            ) : (
              <Button variant="primary" icon={Plus} disabled title="Requires customer.record.create">
                New {term.customer.toLowerCase()}
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label={`${term.customers} in scope`} value={scoped.length} icon={Store} hint={`${scope.scope.replace('_', ' ').toLowerCase()} scope`} />
        <StatCard label="Active" value={scoped.filter((c) => c.status === 'ACTIVE').length} icon={Users} />
        <StatCard label="Pending verification" value={pending.length} icon={ShieldCheck} hint={`${pending.filter((c) => c.duplicateOfId).length} possible duplicates`} onClick={() => setParam('tab', 'pending')} />
        {(['A', 'B', 'C'] as const).map((k) => (
          <StatCard key={k} label={`Class ${k}`} value={scoped.filter((c) => c.category === k).length} hint={`norm ${ws.visitNorms[k]} ${term.visits.toLowerCase()}/month`} onClick={() => setCls(cls === k ? '' : k)} />
        ))}
      </div>

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 pt-1">
          <Tabs
            value={tab}
            onChange={(k) => setParams(k === 'all' ? {} : { tab: k }, { replace: true })}
            items={[
              { key: 'all', label: `All ${term.customers.toLowerCase()}`, count: filtered.length },
              { key: 'pending', label: 'Pending verification', icon: ShieldCheck, count: pending.length },
            ]}
          />
          {tab === 'all' && (
            <Segmented
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { key: 'list', label: 'List', icon: List },
                { key: 'map', label: 'Map', icon: MapIcon },
              ]}
              className="my-1.5"
            />
          )}
        </div>

        {tab === 'all' ? (
          <>
            <FilterBar className="border-b border-line px-4 py-3">
              <SearchInput value={q} onChange={setQ} placeholder="Name, code, phone…" className="w-full sm:w-56" />
              <Select selectSize="sm" value={type} onChange={setType} placeholder="All types" options={ws.customerTypes} className="w-40" />
              <Select selectSize="sm" value={cls} onChange={setCls} placeholder="All classes" options={['A', 'B', 'C'].map((k) => ({ value: k, label: `Class ${k}` }))} className="w-32" />
              <Select selectSize="sm" value={terr} onChange={setTerr} placeholder={`All ${term.territories.toLowerCase()}`} options={terrOptions} className="w-48" />
              <Select selectSize="sm" value={status} onChange={setStatus} placeholder="Any status" options={['ACTIVE', 'PENDING_VERIFICATION', 'REJECTED', 'INACTIVE'].map((s) => ({ value: s, label: s.replace('_', ' ').toLowerCase() }))} className="w-40" />
              <Select selectSize="sm" value={owner} onChange={setOwner} placeholder="Any owner" options={[{ value: '__none', label: 'Unassigned' }, ...owners.map((e) => ({ value: e.id, label: e.fullName }))]} className="w-44" />
              {due > 0 && (
                <Badge tone="amber" icon={<CalendarClock size={12} />}>
                  {due} due for a {term.visit.toLowerCase()}
                </Badge>
              )}
            </FilterBar>
            {selected.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-line bg-brand-50/50 px-4 py-2 text-sm">
                <span className="font-medium">{selected.length} selected</span>
                <Button size="xs" icon={UserRoundCog} onClick={() => setBulkOwner('')} disabled={!canEdit} title={canEdit ? undefined : 'Requires customer.record.edit'}>
                  Assign owner
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setSelected([])}>
                  Clear
                </Button>
              </div>
            )}
            {view === 'list' ? (
              <DataTable
                rows={filtered}
                columns={columns}
                rowKey={(c) => c.id}
                onRowClick={(c) => navigate(`/org/customers/${c.id}`)}
                selectable={canEdit}
                selected={selected}
                onSelectedChange={setSelected}
                pageSize={15}
                initialSort={{ key: 'name', dir: 'asc' }}
                emptyTitle={`No ${term.customers.toLowerCase()} match these filters`}
              />
            ) : (
              <div className="p-3">
                <SimulatedMap
                  height={520}
                  markers={markers}
                  seed="customers"
                  legend={
                    <div className="flex flex-wrap items-center gap-3">
                      {(['A', 'B', 'C'] as const).map((k) => (
                        <span key={k} className="inline-flex items-center gap-1.5">
                          <span className="size-2.5 rounded-full" style={{ background: CLASS_COLOR[k] }} /> Class {k}
                        </span>
                      ))}
                      <span className="text-ink-3">· faded = not active</span>
                    </div>
                  }
                />
                {filtered.length > 700 && <div className="mt-2 text-xs text-ink-3">Showing the first 700 of {filtered.length} — narrow the filters to see the rest.</div>}
              </div>
            )}
          </>
        ) : (
          <DataTable
            rows={pending}
            columns={pendingColumns}
            rowKey={(c) => c.id}
            onRowClick={(c) => setParam('verify', c.id)}
            initialSort={{ key: 'at', dir: 'desc' }}
            emptyTitle="Nothing to verify"
          />
        )}
      </Panel>

      <CustomerFormDialog ws={ws} open={formOpen || !!editId} customerId={editId} onClose={() => {
          setFormOpen(false);
          setEditId(null);
        }} onSaved={(_id, isPending) => !editId && isPending && setParams({ tab: 'pending' }, { replace: true })} />

      <Drawer open={!!verifyCustomer} onClose={() => setParam('verify', null)} title={verifyCustomer ? `Verify ${verifyCustomer.name}` : ''} description={verifyCustomer ? `${verifyCustomer.code} · ${verifyCustomer.type}` : undefined} width="lg">
        {verifyCustomer && <CustomerVerifyPanel ws={ws} customer={verifyCustomer} onDone={() => setParam('verify', null)} />}
      </Drawer>

      <BulkOwnerDialog ws={ws} ids={selected} open={bulkOwner !== null} onClose={() => setBulkOwner(null)} onDone={() => setSelected([])} owners={owners.map((e) => ({ value: e.id, label: e.fullName }))} />
    </>
  );
}

function customerCsvRow(ws: Workspace, c: Customer): Record<string, unknown> {
  const fields = customerFields(ws);
  const vals = customerValues(c);
  const row: Record<string, unknown> = {};
  for (const f of fields) row[f.label] = f.type === 'geo' ? `${c.location.lat},${c.location.lng}` : displayValue(f, vals[f.key]) === '—' ? '' : displayValue(f, vals[f.key]);
  row.Territory = nodeById(ws, c.territoryNodeId)?.name ?? '';
  row.Owner = c.ownerUserId ? empName(ws, c.ownerUserId) : '';
  row.Status = c.status;
  row['Last visit'] = c.lastVisitAt ?? '';
  row['Days since visit'] = daysSince(c.lastVisitAt) ?? '';
  return row;
}

function BulkOwnerDialog({ ws, ids, open, onClose, onDone, owners }: { ws: Workspace; ids: string[]; open: boolean; onClose: () => void; onDone: () => void; owners: { value: string; label: string }[] }) {
  const term = useTerm();
  const [ownerId, setOwnerId] = useState('');
  const apply = () => {
    const ok = mutateWs(
      (d) => {
        const w = d as Workspace;
        for (const c of w.customers) if (ids.includes(c.id)) c.ownerUserId = ownerId;
        notify(w, [ownerId], { title: `${ids.length} ${term.customers.toLowerCase()} assigned to you`, body: 'Owner changed by admin', eventKey: 'customer.assigned', module: 'Customers', link: 'customers' });
      },
      { audit: { module: 'Customers', action: 'customer.bulk_owner', target: `${ids.length} ${term.customers.toLowerCase()}`, after: { owner: empName(ws, ownerId), ids: ids.slice(0, 20) } } },
    );
    if (ok) {
      toast.success('Owner assigned', `${ids.length} ${term.customers.toLowerCase()} → ${empName(ws, ownerId)}`);
      onDone();
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Assign owner"
      icon={UserRoundCog}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={apply} disabled={!ownerId}>
            Assign
          </Button>
        </>
      }
    >
      <Field label={`New owner for ${ids.length} ${term.customers.toLowerCase()}`}>
        <Select value={ownerId} onChange={setOwnerId} options={owners} placeholder="Select…" />
      </Field>
    </Dialog>
  );
}
