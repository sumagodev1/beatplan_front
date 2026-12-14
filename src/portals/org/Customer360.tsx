import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { Ban, CalendarCheck2, ClipboardList, IndianRupee, MapPin, Pencil, RotateCcw, Route, ShieldCheck, Store, Timer, TrendingUp } from 'lucide-react';
import type { Column } from '@/components/ui';
import type { ApprovalRequest, BeatPlan, EntityRecord, Task, Workspace } from '@/types';
import { REQUEST_TYPES, currentStep } from '@/lib/approvals';
import { displayValue } from '@/lib/forms';
import { nodeById } from '@/lib/hierarchy';
import { addDays, fmtDate, fmtDateTime, fmtMonth, fmtShortDate, relativeTime, startOfMonth, todayISO } from '@/lib/time';
import { mutateWs } from '@/store/workspaces';
import { confirmWithReason, toast } from '@/store/toast';
import { usePerms, useScope, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, DataTable, Drawer, EmptyState, KeyValue, PageHeader, Panel, StatCard, StatusBadge, Tabs, Timeline, type TimelineItem } from '@/components/ui';
import { BarChartX } from '@/components/charts';
import { NodePath, empName } from '@/components/domain/Common';
import { PhotoTile } from '@/components/domain/DynamicForm';
import { SimulatedMap, boundaryToLatLngs, type MapMarker } from '@/components/domain/SimulatedMap';
import { CLASS_COLOR, CLASS_TONE, customerFields, customerValues, daysSince, fmtINR, normIntervalDays, planStats } from '@/features/field/helpers';
import { VisitsTable } from '@/features/field/VisitsTable';
import { CustomerFormDialog, CustomerVerifyPanel } from '@/features/field/CustomerForm';
import { AddToPlanDialog, CustomerTaskDialog } from '@/features/field/CustomerActions';

type TabKey = 'overview' | 'visits' | 'records' | 'tasks' | 'plans' | 'approvals' | 'timeline';

export default function Customer360Page() {
  const { customerId = '' } = useParams();
  const ws = useWorkspace();
  const term = useTerm();
  const perms = usePerms();
  const scope = useScope();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as TabKey) ?? 'overview';
  const [editOpen, setEditOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);

  const c = ws.customers.find((x) => x.id === customerId);
  const today = todayISO();
  const visits = useMemo(() => ws.visits.filter((v) => v.customerId === customerId), [ws.visits, customerId]);
  const records = useMemo(() => linkedRecords(ws, customerId), [ws, customerId]);
  const tasks = useMemo(() => ws.tasks.filter((t) => t.link?.type === 'CUSTOMER' && t.link.id === customerId), [ws.tasks, customerId]);
  const plans = useMemo(() => ws.beatPlans.filter((p) => !p.isTemplate && p.stops.some((s) => s.customerId === customerId)).sort((a, b) => b.startDate.localeCompare(a.startDate)), [ws.beatPlans, customerId]);
  const approvals = useMemo(() => {
    const refIds = new Set<string>([customerId, ...visits.map((v) => v.id), ...records.flatMap((g) => g.rows.map((r) => r.id))]);
    return ws.approvals.filter((a) => refIds.has(a.refId));
  }, [ws.approvals, customerId, visits, records]);

  const crumbs = [{ label: term.customers, to: '/org/customers' }, { label: c?.name ?? 'Not found' }];
  if (!c) return <EmptyState icon={Store} title={`${term.customer} not found`} description="It may have been removed or belongs to another organization." action={<Button onClick={() => navigate('/org/customers')}>Back to list</Button>} />;
  if (!scope.customerIds.has(c.id))
    return (
      <>
        <PageHeader title={c.name} breadcrumbs={crumbs} />
        <EmptyState icon={ShieldCheck} title="Outside your data scope" description={`Your role's data scope (${scope.scope}) does not include this ${term.customer.toLowerCase()}.`} />
      </>
    );

  const completed = visits.filter((v) => v.status === 'COMPLETED');
  const last90 = completed.filter((v) => v.date >= addDays(today, -89));
  const last30 = completed.filter((v) => v.date >= addDays(today, -29)).length;
  const norm = ws.visitNorms[c.category];
  const orderValue = last90.reduce((s, v) => s + (v.orderValue ?? 0), 0);
  const since = daysSince(c.lastVisitAt);
  const overdue = since !== null && since > normIntervalDays(ws, c);
  const fields = customerFields(ws);
  const vals = customerValues(c);
  const terr = nodeById(ws, c.territoryNodeId);

  const canEdit = perms.has('customer.record.edit');
  const canPlan = perms.has('bpl.plan.create');
  const canTask = perms.has('task.record.create');
  const canVerify = perms.has('customer.record.verify');
  const setTab = (k: TabKey) => setParams(k === 'overview' ? {} : { tab: k }, { replace: true });

  const toggleActive = async () => {
    const deactivate = c.status !== 'INACTIVE';
    const reason = await confirmWithReason({
      title: deactivate ? `Deactivate ${c.name}?` : `Reactivate ${c.name}?`,
      message: deactivate ? `Inactive ${term.customers.toLowerCase()} are hidden from planning and cannot be visited. History is kept.` : `The ${term.customer.toLowerCase()} becomes plannable again.`,
      requireReason: 'Reason',
      confirmLabel: deactivate ? 'Deactivate' : 'Reactivate',
      tone: deactivate ? 'danger' : 'primary',
    });
    if (reason === null) return;
    const ok = mutateWs(
      (d) => {
        const x = (d as Workspace).customers.find((y) => y.id === c.id);
        if (x) x.status = deactivate ? 'INACTIVE' : 'ACTIVE';
      },
      { audit: { module: 'Customers', action: deactivate ? 'customer.deactivated' : 'customer.reactivated', target: `${c.name} (${c.code})`, before: { status: c.status }, after: { status: deactivate ? 'INACTIVE' : 'ACTIVE' }, reason } },
    );
    if (ok) toast.success(deactivate ? 'Deactivated' : 'Reactivated', c.name);
  };

  // visits per month (last 6 months)
  const months = Array.from({ length: 6 }, (_, i) => startOfMonth(addDays(startOfMonth(today), -30 * (5 - i)))).filter((m, i, a) => a.indexOf(m) === i);
  const trend = months.map((m) => {
    const key = m.slice(0, 7);
    return { m: fmtMonth(key), completed: visits.filter((v) => v.date.startsWith(key) && v.status === 'COMPLETED').length, missed: visits.filter((v) => v.date.startsWith(key) && v.status === 'MISSED').length };
  });

  const mapMarkers: MapMarker[] = [
    { id: c.id, pos: c.location, kind: 'customer', color: CLASS_COLOR[c.category], label: c.name, selected: true },
    ...completed
      .filter((v) => v.location)
      .slice(0, 12)
      .map<MapMarker>((v) => ({ id: v.id, pos: v.location!, kind: 'point', color: v.withinRadius === false ? '#dc2626' : '#64748b', title: `${v.code} check-in · ${v.distanceFromCustomerM ?? 0} m` })),
  ];

  return (
    <>
      <PageHeader
        icon={Store}
        breadcrumbs={crumbs}
        title={c.name}
        badge={
          <>
            <Badge tone={CLASS_TONE[c.category]}>Class {c.category}</Badge>
            <StatusBadge status={c.status} />
            {c.duplicateOfId && <Badge tone="red">Possible duplicate</Badge>}
          </>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="tabular">{c.code}</span>· {c.type} · Owner {c.ownerUserId ? empName(ws, c.ownerUserId) : 'unassigned'} ·
            <NodePath ws={ws} nodeId={c.territoryNodeId} onNavigate={(id) => navigate(`/org/territories/map?node=${id}`)} />
          </span>
        }
        actions={
          <>
            {c.status === 'PENDING_VERIFICATION' && (
              <Button variant="primary" icon={ShieldCheck} onClick={() => setVerifyOpen(true)} disabled={!canVerify} title={canVerify ? undefined : 'Requires customer.record.verify'}>
                Verify
              </Button>
            )}
            <Button icon={Route} onClick={() => setPlanOpen(true)} disabled={!canPlan || c.status !== 'ACTIVE'} title={!canPlan ? 'Requires bpl.plan.create' : c.status !== 'ACTIVE' ? `Only active ${term.customers.toLowerCase()} can be planned` : undefined}>
              Add to {term.beatPlan.toLowerCase()}
            </Button>
            <Button icon={ClipboardList} onClick={() => setTaskOpen(true)} disabled={!canTask} title={canTask ? undefined : 'Requires task.record.create'}>
              Create {term.task.toLowerCase()}
            </Button>
            <Button icon={Pencil} onClick={() => setEditOpen(true)} disabled={!canEdit} title={canEdit ? undefined : 'Requires customer.record.edit'}>
              Edit
            </Button>
            {(c.status === 'ACTIVE' || c.status === 'INACTIVE') && (
              <Button variant={c.status === 'INACTIVE' ? 'secondary' : 'ghost'} icon={c.status === 'INACTIVE' ? RotateCcw : Ban} onClick={toggleActive} disabled={!canEdit} title={canEdit ? undefined : 'Requires customer.record.edit'}>
                {c.status === 'INACTIVE' ? 'Reactivate' : 'Deactivate'}
              </Button>
            )}
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label={`${term.visits} (90 days)`} value={last90.length} icon={CalendarCheck2} hint={`${visits.filter((v) => v.status === 'MISSED' && v.date >= addDays(today, -89)).length} missed`} onClick={() => setTab('visits')} />
        <StatCard label={`Last ${term.visit.toLowerCase()}`} value={c.lastVisitAt ? relativeTime(c.lastVisitAt) : 'Never'} icon={Timer} hint={overdue ? <span className="font-medium text-amber-800">Overdue vs class norm</span> : c.lastVisitAt ? fmtDate(c.lastVisitAt) : undefined} />
        <StatCard label="Frequency vs norm" value={`${last30} / ${norm}`} icon={TrendingUp} hint={`last 30 days · class ${c.category} norm ${norm}/month`} />
        <StatCard label={`${term.order} value (90 days)`} value={fmtINR(orderValue)} icon={IndianRupee} hint={`${records.find((g) => g.entityKey === 'order')?.rows.length ?? 0} ${term.orders.toLowerCase()} on record`} />
        <StatCard label={`Open ${term.tasks.toLowerCase()}`} value={tasks.filter((t) => t.status !== 'CLOSED').length} icon={ClipboardList} onClick={() => setTab('tasks')} />
      </div>

      <Panel>
        <div className="border-b border-line px-4 pt-1">
          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { key: 'overview', label: 'Overview' },
              { key: 'visits', label: term.visits, count: visits.length },
              { key: 'records', label: `${term.orders} & records`, count: records.reduce((s, g) => s + g.rows.length, 0) },
              { key: 'tasks', label: term.tasks, count: tasks.length },
              { key: 'plans', label: term.beatPlans, count: plans.length },
              { key: 'approvals', label: 'Approvals', count: approvals.length },
              { key: 'timeline', label: 'Timeline' },
            ]}
          />
        </div>

        {tab === 'overview' && (
          <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-5">
            <div className="space-y-4 lg:col-span-3">
              <section>
                <h4 className="mb-2 text-sm font-semibold">Details</h4>
                <KeyValue
                  cols={2}
                  items={fields
                    .filter((f) => f.type !== 'geo' && f.type !== 'signature')
                    .map((f) => ({
                      label: f.label,
                      full: f.type === 'textarea' || f.type === 'photo',
                      value: f.type === 'photo' ? vals[f.key] ? <PhotoTile name={`${c.code}-${f.key}`} size={64} /> : '—' : f.key === 'category' ? <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge> : displayValue(f, vals[f.key]),
                    }))}
                />
              </section>
              <section>
                <h4 className="mb-2 text-sm font-semibold">Ownership & coverage</h4>
                <KeyValue
                  cols={2}
                  items={[
                    { label: 'Owner', value: c.ownerUserId ? empName(ws, c.ownerUserId) : 'Unassigned' },
                    { label: term.territory, value: terr ? terr.name : '—' },
                    { label: 'Geofence radius', value: `${c.geofenceRadiusM} m` },
                    { label: 'Visit interval norm', value: `every ${normIntervalDays(ws, c)} days` },
                    { label: 'Source', value: c.source.toLowerCase() },
                    { label: 'Created', value: `${fmtDateTime(c.createdAt)} by ${empName(ws, c.createdBy)}` },
                    ...(c.verificationNote ? [{ label: 'Verification', value: c.verificationNote, full: true }] : []),
                  ]}
                />
              </section>
              <section>
                <h4 className="mb-2 text-sm font-semibold">{term.visits} per month</h4>
                <BarChartX
                  data={trend}
                  xKey="m"
                  height={180}
                  series={[
                    { key: 'completed', label: 'Completed', color: '#257de0' },
                    { key: 'missed', label: 'Missed', color: '#ec4647' },
                  ]}
                />
              </section>
            </div>
            <div className="lg:col-span-2">
              <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <MapPin size={14} /> Location & recent check-ins
              </h4>
              <SimulatedMap
                height={340}
                markers={mapMarkers}
                circles={[{ id: 'gf', center: c.location, radiusM: c.geofenceRadiusM, color: '#257de0', dashed: true, label: `${c.geofenceRadiusM} m` }]}
                polygons={terr?.boundary?.type === 'POLYGON' ? [{ id: terr.id, points: boundaryToLatLngs(terr.boundary.points), color: '#94a3b8', label: terr.name, dashed: true }] : []}
                fit={[c.location, ...mapMarkers.map((m) => m.pos)]}
                seed={c.id}
                legend={<span className="text-ink-2">Grey = check-in inside radius · red = outside</span>}
              />
              <div className="mt-2 text-xs text-ink-3 tabular">
                {c.location.lat.toFixed(5)}, {c.location.lng.toFixed(5)}
              </div>
            </div>
          </div>
        )}

        {tab === 'visits' && <VisitsTable ws={ws} rows={visits} onOpen={(v) => navigate(`/org/visits?id=${v.id}`)} emptyTitle={`No ${term.visits.toLowerCase()} yet`} />}

        {tab === 'records' &&
          (records.length === 0 ? (
            <EmptyState compact title="No linked records" description={`Records of dynamic entities that reference this ${term.customer.toLowerCase()} appear here.`} />
          ) : (
            <div className="divide-y divide-line">
              {records.map((g) => (
                <RecordGroup key={g.entityKey} ws={ws} group={g} onOpen={(r) => navigate(`/org/records/${g.entityKey}?id=${r.id}`)} />
              ))}
            </div>
          ))}

        {tab === 'tasks' && <TaskTable ws={ws} rows={tasks} onOpen={(t) => navigate(`/org/tasks?id=${t.id}`)} />}

        {tab === 'plans' && <PlanTable ws={ws} rows={plans} customerId={c.id} onOpen={(p) => navigate(`/org/beat-plans/${p.id}`)} />}

        {tab === 'approvals' && <ApprovalTable ws={ws} rows={approvals} onOpen={(a) => navigate(`/org/approvals?id=${a.id}`)} />}

        {tab === 'timeline' && (
          <div className="p-4">
            <Timeline items={timelineOf(ws, c.id, visits, tasks, records.flatMap((g) => g.rows), approvals)} />
          </div>
        )}
      </Panel>

      <CustomerFormDialog ws={ws} open={editOpen} customerId={c.id} onClose={() => setEditOpen(false)} />
      <AddToPlanDialog ws={ws} customer={c} open={planOpen} onClose={() => setPlanOpen(false)} planPath={(id) => `/org/beat-plans/${id}`} />
      <CustomerTaskDialog ws={ws} customer={c} open={taskOpen} onClose={() => setTaskOpen(false)} />
      <Drawer open={verifyOpen} onClose={() => setVerifyOpen(false)} title={`Verify ${c.name}`} width="lg">
        <CustomerVerifyPanel ws={ws} customer={c} onDone={() => setVerifyOpen(false)} />
      </Drawer>
    </>
  );
}

/* ------------------------------------------------------------------ linked data */

interface RecordGroupData {
  entityKey: string;
  label: string;
  rows: EntityRecord[];
}

function linkedRecords(ws: Workspace, customerId: string): RecordGroupData[] {
  const out: RecordGroupData[] = [];
  for (const e of ws.entities) {
    if (e.isSystem || !e.isActive) continue;
    const refKeys = e.fields.filter((f) => f.type === 'reference' && f.referenceEntity === 'customer').map((f) => f.key);
    if (!refKeys.length) continue;
    const rows = ws.records.filter((r) => r.entityKey === e.key && refKeys.some((k) => r.data[k] === customerId));
    if (rows.length) out.push({ entityKey: e.key, label: e.pluralName, rows: rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
  }
  return out;
}

function RecordGroup({ ws, group, onOpen }: { ws: Workspace; group: RecordGroupData; onOpen: (r: EntityRecord) => void }) {
  const ent = ws.entities.find((e) => e.key === group.entityKey);
  const cols = (ent?.fields ?? []).filter((f) => f.showInList && !(f.type === 'reference' && f.referenceEntity === 'customer')).slice(0, 5);
  const columns: Column<EntityRecord>[] = [
    ...cols.map<Column<EntityRecord>>((f, i) => ({ key: f.key, header: f.label, sortValue: (r) => String(r.data[f.key] ?? ''), cell: (r) => <span className={i === 0 ? 'font-medium' : 'text-ink-2'}>{displayValue(f, r.data[f.key])}</span>, hideBelow: i > 2 ? 'md' : undefined })),
    { key: 'owner', header: 'By', sortValue: (r) => empName(ws, r.ownerUserId), cell: (r) => <span className="text-ink-2">{empName(ws, r.ownerUserId)}</span>, hideBelow: 'sm' },
    { key: 'created', header: 'Created', sortValue: (r) => r.createdAt, cell: (r) => <span className="text-xs text-ink-2">{fmtShortDate(r.createdAt)}</span> },
    { key: 'status', header: 'Status', sortValue: (r) => r.status, cell: (r) => <StatusBadge status={r.status} /> },
  ];
  return (
    <section>
      <div className="flex items-center justify-between px-4 pt-3 pb-1 text-sm font-semibold">
        {group.label} <span className="text-xs font-normal text-ink-3">{group.rows.length}</span>
      </div>
      <DataTable dense rows={group.rows} columns={columns} rowKey={(r) => r.id} onRowClick={onOpen} pageSize={5} initialSort={{ key: 'created', dir: 'desc' }} />
    </section>
  );
}

function TaskTable({ ws, rows, onOpen }: { ws: Workspace; rows: Task[]; onOpen: (t: Task) => void }) {
  const columns: Column<Task>[] = [
    {
      key: 'title',
      header: 'Task',
      sortValue: (t) => t.title,
      cell: (t) => (
        <div>
          <div className="font-medium">{t.title}</div>
          <div className="text-xs text-ink-3">
            {t.code} · {ws.taskCategories.find((k) => k.id === t.categoryId)?.name ?? '—'}
          </div>
        </div>
      ),
    },
    { key: 'assignee', header: 'Assignee', sortValue: (t) => empName(ws, t.assigneeId), cell: (t) => <span className="text-ink-2">{empName(ws, t.assigneeId)}</span>, hideBelow: 'sm' },
    { key: 'due', header: 'Due', sortValue: (t) => t.dueDate, cell: (t) => <span className={t.dueDate < todayISO() && t.status !== 'CLOSED' ? 'font-medium text-red-600' : 'text-ink-2'}>{fmtShortDate(t.dueDate)}</span> },
    { key: 'priority', header: 'Priority', sortValue: (t) => t.priority, cell: (t) => <StatusBadge status={t.priority} />, hideBelow: 'md' },
    { key: 'status', header: 'Status', sortValue: (t) => t.status, cell: (t) => <StatusBadge status={t.status} /> },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(t) => t.id} onRowClick={onOpen} initialSort={{ key: 'due', dir: 'desc' }} emptyTitle="No linked tasks" />;
}

function PlanTable({ ws, rows, customerId, onOpen }: { ws: Workspace; rows: BeatPlan[]; customerId: string; onOpen: (p: BeatPlan) => void }) {
  const columns: Column<BeatPlan>[] = [
    {
      key: 'name',
      header: 'Plan',
      sortValue: (p) => p.code,
      cell: (p) => (
        <div>
          <div className="font-medium">{p.name}</div>
          <div className="text-xs text-ink-3">{p.code}</div>
        </div>
      ),
    },
    { key: 'emp', header: 'Employee', sortValue: (p) => empName(ws, p.employeeId), cell: (p) => <span className="text-ink-2">{empName(ws, p.employeeId)}</span>, hideBelow: 'sm' },
    { key: 'dates', header: 'Period', sortValue: (p) => p.startDate, cell: (p) => <span className="text-xs text-ink-2">{fmtShortDate(p.startDate)} – {fmtShortDate(p.endDate)}</span> },
    {
      key: 'stops',
      header: 'Stops here',
      sortable: false,
      cell: (p) => {
        const s = p.stops.filter((x) => x.customerId === customerId);
        return (
          <span className="text-xs text-ink-2">
            {s.length} · {s.filter((x) => x.status === 'VISITED').length} visited · {s.filter((x) => x.status === 'MISSED').length} missed
          </span>
        );
      },
      hideBelow: 'md',
    },
    { key: 'adh', header: 'Plan adherence', sortValue: (p) => planStats(p).adherencePct, cell: (p) => <span className="tabular text-ink-2">{planStats(p).adherencePct}%</span>, hideBelow: 'lg' },
    { key: 'status', header: 'Status', sortValue: (p) => p.status, cell: (p) => <StatusBadge status={p.status} /> },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(p) => p.id} onRowClick={onOpen} initialSort={{ key: 'dates', dir: 'desc' }} emptyTitle="Not on any plan" />;
}

function ApprovalTable({ ws, rows, onOpen }: { ws: Workspace; rows: ApprovalRequest[]; onOpen: (a: ApprovalRequest) => void }) {
  const columns: Column<ApprovalRequest>[] = [
    {
      key: 'title',
      header: 'Request',
      sortValue: (a) => a.title,
      cell: (a) => (
        <div>
          <div className="font-medium">{a.title}</div>
          <div className="text-xs text-ink-3">{REQUEST_TYPES[a.type]?.label ?? a.type}</div>
        </div>
      ),
    },
    { key: 'by', header: 'Requested by', sortValue: (a) => empName(ws, a.requesterId), cell: (a) => <span className="text-ink-2">{empName(ws, a.requesterId)}</span>, hideBelow: 'sm' },
    { key: 'at', header: 'Raised', sortValue: (a) => a.createdAt, cell: (a) => <span className="text-xs text-ink-2">{relativeTime(a.createdAt)}</span>, hideBelow: 'md' },
    {
      key: 'step',
      header: 'Level',
      sortable: false,
      cell: (a) => {
        const s = currentStep(a);
        return <span className="text-xs text-ink-2">{s ? `${a.currentStep + 1}/${a.steps.length} · ${s.approverIds.map((id) => empName(ws, id)).join(', ')}` : `${a.steps.length} level(s)`}</span>;
      },
      hideBelow: 'lg',
    },
    { key: 'status', header: 'Status', sortValue: (a) => a.status, cell: (a) => <StatusBadge status={a.status} /> },
  ];
  return <DataTable rows={rows} columns={columns} rowKey={(a) => a.id} onRowClick={onOpen} initialSort={{ key: 'at', dir: 'desc' }} emptyTitle="No approvals" />;
}

function timelineOf(ws: Workspace, customerId: string, visits: Workspace['visits'], tasks: Task[], records: EntityRecord[], approvals: ApprovalRequest[]): TimelineItem[] {
  const c = ws.customers.find((x) => x.id === customerId)!;
  const ev: (TimelineItem & { at: string })[] = [];
  ev.push({ id: 'created', at: c.createdAt, title: `Created via ${c.source.toLowerCase()}`, meta: `${fmtDateTime(c.createdAt)} · ${empName(ws, c.createdBy)}`, tone: 'blue' });
  for (const v of visits.slice(0, 40)) {
    const at = v.checkInAt ?? `${v.date}T09:00:00`;
    ev.push({
      id: v.id,
      at,
      title: `${v.code} · ${v.status === 'COMPLETED' ? v.outcome ?? 'Visit completed' : v.status === 'MISSED' ? `Missed${v.missedReason ? ` — ${v.missedReason}` : ''}` : v.status.toLowerCase().replace('_', ' ')}`,
      meta: `${fmtDateTime(at)} · ${empName(ws, v.employeeId)}${v.jointWithUserId ? ` with ${empName(ws, v.jointWithUserId)}` : ''}`,
      body: v.orderValue ? `Order ${fmtINR(v.orderValue)}` : v.notes,
      tone: v.status === 'COMPLETED' ? 'green' : v.status === 'MISSED' ? 'red' : 'neutral',
    });
  }
  for (const t of tasks) ev.push({ id: t.id, at: t.createdAt, title: `${t.code} · ${t.title}`, meta: `${fmtDateTime(t.createdAt)} · assigned to ${empName(ws, t.assigneeId)}`, tone: 'amber' });
  for (const r of records.slice(0, 20)) ev.push({ id: r.id, at: r.createdAt, title: `${ws.entities.find((e) => e.key === r.entityKey)?.displayName ?? r.entityKey} recorded`, meta: `${fmtDateTime(r.createdAt)} · ${empName(ws, r.ownerUserId)}`, body: `Status: ${r.status.toLowerCase().replace(/_/g, ' ')}`, tone: 'violet' });
  for (const a of approvals) ev.push({ id: a.id, at: a.updatedAt ?? a.createdAt, title: `${REQUEST_TYPES[a.type]?.label ?? a.type}: ${a.status.toLowerCase()}`, meta: fmtDateTime(a.updatedAt ?? a.createdAt), tone: a.status === 'APPROVED' ? 'green' : a.status === 'PENDING' ? 'amber' : 'red' });
  for (const au of ws.audit.filter((x) => x.module === 'Customers' && x.target.includes(c.code)).slice(0, 15)) ev.push({ id: au.id, at: au.at, title: au.action.replace('customer.', '').replace(/_/g, ' '), meta: `${fmtDateTime(au.at)} · ${au.actorName}`, body: au.reason, tone: 'neutral' });
  return ev.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);
}
