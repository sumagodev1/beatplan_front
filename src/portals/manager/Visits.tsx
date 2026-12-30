import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { AlertTriangle, CalendarPlus, CheckCircle2, ClipboardCheck, Clock, MapPinOff, PlayCircle, Users, XCircle } from 'lucide-react';
import type { Column } from '@/components/ui';
import type { Employee, Visit, Workspace } from '@/types';
import { isProductive } from '@/lib/kpi';
import { addDays, fmtShortDate, fmtTime, fmtWeekday, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, usePerms, useScope, useTerm, useWorkspace } from '@/hooks';
import { Badge, Button, DataTable, Dialog, EmptyState, Field, FilterBar, Input, ListRow, PageHeader, Panel, SearchInput, Segmented, Select, StatCard, StatusBadge, Switch, Tabs, Textarea } from '@/components/ui';
import { BarChartX } from '@/components/charts';
import { PersonCell, custName, empName } from '@/components/domain/Common';
import { VisitsTable } from '@/features/field/VisitsTable';
import { VisitDetailDrawer } from '@/features/field/VisitDetail';
import { plannableCustomers } from '@/features/field/CustomerPicker';
import { scheduleJointVisit } from '@/features/field/ops';

type TabKey = 'today' | 'all' | 'joint';

interface MemberToday {
  emp: Employee;
  planned: number;
  remaining: number;
  inProgress?: Visit;
  completed: number;
  productive: number;
  missed: number;
  flagged: number;
  last?: Visit;
}

export default function ManagerVisitsPage() {
  const ws = useWorkspace();
  const term = useTerm();
  const me = useMe();
  const perms = usePerms();
  const scope = useScope();
  const [params, setParams] = useSearchParams();
  const openId = params.get('id');
  const tab = (params.get('tab') as TabKey) ?? 'today';
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };
  const today = todayISO();
  const [jointOpen, setJointOpen] = useState(false);
  const canJoint = perms.has('visit.joint.create');

  const team = useMemo(() => ws.employees.filter((e) => scope.employeeIds.has(e.id) && e.id !== me.id && e.status === 'ACTIVE' && e.workMode !== 'OFFICE').sort((a, b) => a.fullName.localeCompare(b.fullName)), [ws.employees, scope.employeeIds, me.id]);
  const teamIds = useMemo(() => new Set(team.map((e) => e.id)), [team]);
  const teamVisits = useMemo(() => ws.visits.filter((v) => teamIds.has(v.employeeId)), [ws.visits, teamIds]);
  const todayVisits = teamVisits.filter((v) => v.date === today);

  const members: MemberToday[] = useMemo(
    () =>
      team.map((emp) => {
        const vs = todayVisits.filter((v) => v.employeeId === emp.id);
        const stops = ws.beatPlans.filter((p) => p.employeeId === emp.id && ['APPROVED', 'IN_PROGRESS'].includes(p.status)).flatMap((p) => p.stops.filter((s) => s.date === today));
        const completed = vs.filter((v) => v.status === 'COMPLETED');
        return {
          emp,
          planned: stops.length,
          remaining: stops.filter((s) => s.status === 'PLANNED').length,
          inProgress: vs.find((v) => v.status === 'IN_PROGRESS'),
          completed: completed.length,
          productive: completed.filter(isProductive).length,
          missed: vs.filter((v) => v.status === 'MISSED').length,
          flagged: vs.filter((v) => v.flagged || v.mockLocation).length,
          last: completed.sort((a, b) => (b.checkOutAt ?? '').localeCompare(a.checkOutAt ?? ''))[0],
        };
      }),
    [team, todayVisits, ws.beatPlans, today],
  );

  const flagged7 = teamVisits.filter((v) => v.date >= addDays(today, -6) && (v.flagged || v.mockLocation)).sort((a, b) => b.date.localeCompare(a.date));
  const missed30 = teamVisits.filter((v) => v.status === 'MISSED' && v.date >= addDays(today, -29));
  const reasons = Object.entries(
    missed30.reduce<Record<string, number>>((acc, v) => {
      const k = v.missedReason ?? 'No reason recorded';
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {}),
  )
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
  const pendingUnplanned = useMemo(() => {
    const ids = new Set(ws.approvals.filter((a) => a.type === 'UNPLANNED_VISIT' && a.status === 'PENDING').map((a) => a.refId));
    return teamVisits.filter((v) => ids.has(v.id));
  }, [ws.approvals, teamVisits]);
  const joint = teamVisits.filter((v) => v.jointWithUserId === me.id).sort((a, b) => b.date.localeCompare(a.date));

  const memberColumns: Column<MemberToday>[] = [
    { key: 'emp', header: term.employee, sortValue: (r) => r.emp.fullName, cell: (r) => <PersonCell name={r.emp.fullName} sub={r.inProgress ? <span className="text-brand-700">At {custName(ws, r.inProgress.customerId)} since {fmtTime(r.inProgress.checkInAt)}</span> : r.last ? `Last: ${custName(ws, r.last.customerId)} ${fmtTime(r.last.checkOutAt)}` : r.emp.designation} /> },
    { key: 'planned', header: 'Planned', align: 'right', sortValue: (r) => r.planned, cell: (r) => <span className="tabular">{r.planned}</span>, hideBelow: 'sm' },
    { key: 'completed', header: 'Done', align: 'right', sortValue: (r) => r.completed, cell: (r) => <span className="tabular font-medium">{r.completed}</span> },
    { key: 'productive', header: 'Productive', align: 'right', sortValue: (r) => r.productive, cell: (r) => <span className="tabular">{r.productive}</span>, hideBelow: 'md' },
    { key: 'remaining', header: 'Remaining', align: 'right', sortValue: (r) => r.remaining, cell: (r) => <span className="tabular text-ink-2">{r.remaining}</span>, hideBelow: 'md' },
    { key: 'missed', header: 'Missed', align: 'right', sortValue: (r) => r.missed, cell: (r) => <span className={cn('tabular', r.missed > 0 && 'font-medium text-red-600')}>{r.missed}</span> },
    { key: 'flagged', header: 'Flagged', align: 'right', sortValue: (r) => r.flagged, cell: (r) => (r.flagged ? <Badge tone="amber">{r.flagged}</Badge> : <span className="text-ink-4">0</span>), hideBelow: 'sm' },
    { key: 'state', header: 'Now', sortValue: (r) => (r.inProgress ? 0 : 1), cell: (r) => (r.inProgress ? <Badge tone="blue" dot>in visit</Badge> : r.planned && !r.completed && !r.missed ? <Badge tone="neutral">not started</Badge> : <span className="text-xs text-ink-3">—</span>), hideBelow: 'lg' },
  ];

  return (
    <>
      <PageHeader
        icon={ClipboardCheck}
        title={`${term.visit} monitoring`}
        description={`Your team's ${term.visits.toLowerCase()} today, flagged check-ins (outside radius / mock location), missed reasons and joint ${term.visits.toLowerCase()}.`}
        actions={
          <Button variant="primary" icon={CalendarPlus} onClick={() => setJointOpen(true)} disabled={!canJoint} title={canJoint ? undefined : 'Requires visit.joint.create'}>
            Schedule joint {term.visit.toLowerCase()}
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Planned today" value={members.reduce((s, m) => s + m.planned, 0)} icon={ClipboardCheck} hint={`${team.length} members`} />
        <StatCard label="In progress" value={todayVisits.filter((v) => v.status === 'IN_PROGRESS').length} icon={PlayCircle} />
        <StatCard label="Completed" value={todayVisits.filter((v) => v.status === 'COMPLETED').length} icon={CheckCircle2} hint={`${members.reduce((s, m) => s + m.productive, 0)} productive`} />
        <StatCard label="Missed" value={todayVisits.filter((v) => v.status === 'MISSED').length} icon={XCircle} />
        <StatCard label="Flagged (7 days)" value={flagged7.length} icon={MapPinOff} />
        <StatCard label="Unplanned awaiting you" value={pendingUnplanned.length} icon={Clock} onClick={() => setParams({ tab: 'all', pending: '1' }, { replace: true })} />
      </div>

      <Panel>
        <div className="border-b border-line px-4 pt-1">
          <Tabs
            value={tab}
            onChange={(k) => setParams(k === 'today' ? {} : { tab: k }, { replace: true })}
            items={[
              { key: 'today', label: 'Team today', icon: Users },
              { key: 'all', label: `All ${term.visits.toLowerCase()}`, count: pendingUnplanned.length || undefined },
              { key: 'joint', label: `Joint ${term.visits.toLowerCase()}`, count: joint.filter((v) => v.date >= today).length || undefined },
            ]}
          />
        </div>

        {tab === 'today' && (
          <div className="grid grid-cols-1 gap-0 2xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="min-w-0 border-b border-line 2xl:border-r 2xl:border-b-0">
              <DataTable rows={members} columns={memberColumns} rowKey={(r) => r.emp.id} onRowClick={(r) => setParams({ tab: 'all', emp: r.emp.id, range: 'today' }, { replace: true })} initialSort={{ key: 'emp', dir: 'asc' }} pageSize={15} emptyTitle="No field team in your scope" />
            </div>
            <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0 2xl:grid-cols-1 2xl:divide-x-0 2xl:divide-y">
              <section className="p-4">
                <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                  <AlertTriangle size={14} className="text-amber-600" /> Flagged check-ins · 7 days
                </h4>
                {flagged7.length === 0 ? (
                  <div className="text-xs text-ink-3">No flagged {term.visits.toLowerCase()}.</div>
                ) : (
                  <div className="-mx-2 max-h-72 overflow-y-auto">
                    {flagged7.slice(0, 20).map((v) => (
                      <ListRow
                        key={v.id}
                        title={`${empName(ws, v.employeeId)} · ${custName(ws, v.customerId)}`}
                        subtitle={`${fmtShortDate(v.date)} · ${v.mockLocation ? 'Mock location detected' : v.flagReason ?? (v.withinRadius === false ? `${v.distanceFromCustomerM} m from ${term.customer.toLowerCase()}` : 'Flagged')}`}
                        right={<StatusBadge status={v.status} />}
                        onClick={() => setParam('id', v.id)}
                      />
                    ))}
                  </div>
                )}
              </section>
              <section className="p-4">
                <h4 className="mb-2 text-sm font-semibold">Missed reasons · 30 days</h4>
                {reasons.length === 0 ? (
                  <div className="text-xs text-ink-3">No missed {term.visits.toLowerCase()}.</div>
                ) : (
                  <BarChartX data={reasons.slice(0, 7)} xKey="reason" series={[{ key: 'count', label: 'Missed', color: '#ec4647' }]} horizontal height={Math.max(140, reasons.slice(0, 7).length * 30)} />
                )}
              </section>
            </div>
          </div>
        )}

        {tab === 'all' && <AllVisits ws={ws} visits={teamVisits} team={team} pendingIds={new Set(pendingUnplanned.map((v) => v.id))} onOpen={(v) => setParam('id', v.id)} />}

        {tab === 'joint' &&
          (joint.length === 0 ? (
            <EmptyState
              icon={Users}
              title={`No joint ${term.visits.toLowerCase()} yet`}
              description="Schedule one to coach a team member in the field."
              action={
                <Button icon={CalendarPlus} onClick={() => setJointOpen(true)} disabled={!canJoint}>
                  Schedule
                </Button>
              }
            />
          ) : (
            <VisitsTable ws={ws} rows={joint} onOpen={(v) => setParam('id', v.id)} />
          ))}
      </Panel>

      <VisitDetailDrawer visitId={openId} onClose={() => setParam('id', null)} portal="MANAGER" />
      <JointVisitDialog ws={ws} team={team} open={jointOpen} onClose={() => setJointOpen(false)} onDone={() => setParams({ tab: 'joint' }, { replace: true })} />
    </>
  );
}

function AllVisits({ ws, visits, team, pendingIds, onOpen }: { ws: Workspace; visits: Visit[]; team: Employee[]; pendingIds: Set<string>; onOpen: (v: Visit) => void }) {
  const term = useTerm();
  const [params] = useSearchParams();
  const today = todayISO();
  const [range, setRange] = useState<'today' | '7d' | '30d'>((params.get('range') as 'today') ?? '7d');
  const [emp, setEmp] = useState(params.get('emp') ?? '');
  const [status, setStatus] = useState('');
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [pendingOnly, setPendingOnly] = useState(params.get('pending') === '1');
  const [q, setQ] = useState('');
  useEffect(() => {
    if (params.get('emp')) setEmp(params.get('emp')!);
    if (params.get('range')) setRange(params.get('range') as 'today');
    if (params.get('pending')) setPendingOnly(true);
  }, [params]);
  const from = range === 'today' ? today : addDays(today, range === '7d' ? -6 : -29);
  const rows = visits.filter(
    (v) =>
      (pendingOnly ? pendingIds.has(v.id) : v.date >= from && v.date <= addDays(today, 7)) &&
      (!emp || v.employeeId === emp) &&
      (!status || v.status === status) &&
      (!flaggedOnly || v.flagged || v.mockLocation) &&
      (!q || custName(ws, v.customerId).toLowerCase().includes(q.toLowerCase()) || v.code.toLowerCase().includes(q.toLowerCase())),
  );
  return (
    <>
      <FilterBar className="border-b border-line px-4 py-3">
        <Segmented ariaLabel="Period" size="sm" value={range} onChange={setRange} options={[{ key: 'today', label: 'Today' }, { key: '7d', label: '7 days' }, { key: '30d', label: '30 days' }]} />
        <SearchInput value={q} onChange={setQ} placeholder={`${term.customer} or code…`} className="w-full sm:w-52" />
        <Select selectSize="sm" value={emp} onChange={setEmp} placeholder="Whole team" options={team.map((e) => ({ value: e.id, label: e.fullName }))} className="w-44" />
        <Select selectSize="sm" value={status} onChange={setStatus} placeholder="Any status" options={['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'MISSED', 'CANCELLED'].map((s) => ({ value: s, label: s.replace('_', ' ').toLowerCase() }))} className="w-36" />
        <label className="inline-flex items-center gap-2 text-xs text-ink-2">
          <Switch size="sm" checked={flaggedOnly} onChange={setFlaggedOnly} /> Flagged only
        </label>
        <label className="inline-flex items-center gap-2 text-xs text-ink-2">
          <Switch size="sm" checked={pendingOnly} onChange={setPendingOnly} /> Unplanned awaiting approval ({pendingIds.size})
        </label>
      </FilterBar>
      <VisitsTable ws={ws} rows={rows} onOpen={onOpen} />
    </>
  );
}

function JointVisitDialog({ ws, team, open, onClose, onDone }: { ws: Workspace; team: Employee[]; open: boolean; onClose: () => void; onDone: () => void }) {
  const term = useTerm();
  const me = useMe();
  const [emp, setEmp] = useState('');
  const [cust, setCust] = useState('');
  const [date, setDate] = useState(addDays(todayISO(), 1));
  const [note, setNote] = useState('');
  useEffect(() => {
    if (open) {
      setEmp(team[0]?.id ?? '');
      setCust('');
      setDate(addDays(todayISO(), 1));
      setNote('');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const custs = useMemo(() => (emp ? plannableCustomers(ws, emp).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)) : []), [ws, emp]);
  const plannedThatDay = ws.beatPlans.filter((p) => p.employeeId === emp && ['APPROVED', 'IN_PROGRESS', 'SUBMITTED'].includes(p.status)).flatMap((p) => p.stops.filter((s) => s.date === date));
  const save = () => {
    const ok = mutateWs((d) => void scheduleJointVisit(d as Workspace, { id: me.id, name: me.fullName }, { employeeId: emp, customerId: cust, date, note }), {
      audit: { module: 'Visits', action: 'visit.joint_scheduled', target: `${empName(ws, emp)} · ${custName(ws, cust)}`, after: { date, note } },
    });
    if (ok) {
      toast.success(`Joint ${term.visit.toLowerCase()} scheduled`, `${empName(ws, emp)} has been notified.`);
      onDone();
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={CalendarPlus}
      title={`Schedule joint ${term.visit.toLowerCase()}`}
      description={`You will accompany the ${term.employee.toLowerCase()}; the ${term.visit.toLowerCase()} is recorded against them with you as the joint participant.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={!emp || !cust || !date}>
            Schedule
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Team member" required>
          <Select value={emp} onChange={(v) => (setEmp(v), setCust(''))} options={team.map((e) => ({ value: e.id, label: e.fullName }))} placeholder="Select…" />
        </Field>
        <Field label="Date" required hint={plannedThatDay.length ? `${plannedThatDay.length} stops already planned (${fmtWeekday(date)})` : undefined}>
          <Input type="date" value={date} min={todayISO()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={term.customer} required className="sm:col-span-2">
          <Select
            value={cust}
            onChange={setCust}
            placeholder={`Select ${term.customer.toLowerCase()}…`}
            options={custs.map((c) => ({ value: c.id, label: `${c.name} · ${c.category}${plannedThatDay.some((s) => s.customerId === c.id) ? ' · on plan' : ''}` }))}
          />
        </Field>
        <Field label="Objective" className="sm:col-span-2">
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Coach on scheme pitch; review shelf share" />
        </Field>
      </div>
    </Dialog>
  );
}
