import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Activity, AlertTriangle, History, LayoutGrid, List, MapPin, ShieldAlert, Users } from 'lucide-react';
import type { Employee, Tone, Visit } from '@/types';
import type { LiveView } from '@/lib/gps';
import { atTime, fmtTime, now, relativeTime, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useMe, useScope, useTerm, useWorkspace } from '@/hooks';
import { PersonCell } from '@/components/domain/Common';
import { Badge, Button, Callout, DataTable, Drawer, EmptyState, KeyValue, PageHeader, Panel, Progress, SearchInput, Segmented, SimulatedBadge, StatCard, StatusBadge, type Column } from '@/components/ui';
import { useLiveRows, BatteryText } from '@/features/ops/LiveTrackingView';
import { ATT_LABEL, bucketOf, todaysStops, type AttendanceBucket } from '@/features/ops/helpers';
import type { LiveStatus } from '@/types';

interface Alert {
  key: string;
  label: string;
  tone: Tone;
}

interface Row {
  employee: Employee;
  live: LiveView | null;
  liveStatus: LiveStatus | null;
  bucket: AttendanceBucket;
  checkInAt?: string;
  checkOutAt?: string;
  current?: Visit;
  last?: Visit;
  planned: number;
  visited: number;
  alerts: Alert[];
}

export default function TeamStatusPage() {
  const ws = useWorkspace();
  const me = useMe();
  const term = useTerm();
  const { employeeIds } = useScope();
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [filter, setFilter] = useState<'all' | 'alerts' | 'notin'>('all');
  const [q, setQ] = useState('');
  const team = useMemo(() => new Set([...employeeIds].filter((id) => id !== me.id)), [employeeIds, me.id]);
  const { rows: liveRows, ref } = useLiveRows(team);
  const today = todayISO();

  const rows = useMemo<Row[]>(() => {
    const liveBy = new Map(liveRows.map((r) => [r.employee.id, r]));
    return ws.employees
      .filter((e) => team.has(e.id) && e.status === 'ACTIVE')
      .map((employee) => {
        const lr = liveBy.get(employee.id);
        const att = ws.attendance.find((a) => a.employeeId === employee.id && a.date === today);
        const bucket = bucketOf(ws, employee, today);
        const visits = ws.visits.filter((v) => v.employeeId === employee.id && v.date === today);
        const current = visits.find((v) => v.status === 'IN_PROGRESS');
        const last = visits.filter((v) => v.status === 'COMPLETED' && v.checkOutAt).sort((a, b) => (a.checkOutAt! < b.checkOutAt! ? 1 : -1))[0];
        const stops = todaysStops(ws, employee.id, today);
        const alerts: Alert[] = [];
        const liveStatus = lr ? lr.status : null;
        if (liveStatus === 'OFFLINE') alerts.push({ key: 'offline', label: 'No fix > 60 min', tone: 'red' });
        if (liveStatus === 'STALE') alerts.push({ key: 'stale', label: 'Location stale', tone: 'amber' });
        const shift = ws.shifts.find((s) => s.id === employee.shiftId);
        const shiftStarted = shift ? now().toISOString() > atTime(today, shift.start) : true;
        if (bucket === 'NOT_MARKED' && shiftStarted) alerts.push({ key: 'notin', label: 'Not checked in', tone: 'amber' });
        if (bucket === 'ABSENT') alerts.push({ key: 'absent', label: 'Absent', tone: 'red' });
        const outOfRadius = visits.filter((v) => v.flagged || v.withinRadius === false).length;
        if (outOfRadius) alerts.push({ key: 'radius', label: `${outOfRadius} out-of-radius ${term.visit.toLowerCase()}${outOfRadius > 1 ? 's' : ''}`, tone: 'amber' });
        if (lr?.view?.mockDetected || att?.checkIn?.mockDetected) alerts.push({ key: 'mock', label: 'Mock location', tone: 'red' });
        if (lr?.view && lr.status !== 'NOT_TRACKING' && lr.view.battery < 20) alerts.push({ key: 'battery', label: 'Battery low', tone: 'amber' });
        return {
          employee,
          live: lr?.view ?? null,
          liveStatus,
          bucket,
          checkInAt: att?.checkIn?.at,
          checkOutAt: att?.checkOut?.at,
          current,
          last,
          planned: stops.length,
          visited: stops.filter((s) => s.status === 'VISITED').length,
          alerts,
        };
      });
  }, [ws, team, liveRows, today, term.visit]);

  const filtered = rows.filter(
    (r) =>
      (filter === 'all' || (filter === 'alerts' ? r.alerts.length > 0 : r.bucket === 'NOT_MARKED')) &&
      (!q || r.employee.fullName.toLowerCase().includes(q.toLowerCase())),
  );
  const selected = rows.find((r) => r.employee.id === params.get('id'));
  const custName = (id?: string) => ws.customers.find((c) => c.id === id)?.name ?? '—';
  const checkedIn = rows.filter((r) => r.checkInAt).length;
  const liveCount = rows.filter((r) => r.liveStatus === 'LIVE').length;
  const staleOff = rows.filter((r) => r.liveStatus === 'STALE' || r.liveStatus === 'OFFLINE').length;
  const notIn = rows.filter((r) => r.bucket === 'NOT_MARKED').length;
  const withAlerts = rows.filter((r) => r.alerts.length).length;
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('id', id);
    else next.delete('id');
    setParams(next, { replace: true });
  };

  const columns: Column<Row>[] = [
    { key: 'name', header: 'Member', cell: (r) => <PersonCell name={r.employee.fullName} sub={r.employee.designation} />, sortValue: (r) => r.employee.fullName },
    {
      key: 'live',
      header: 'Live status',
      cell: (r) =>
        r.liveStatus ? (
          <span className="flex flex-col">
            <StatusBadge status={r.liveStatus} />
            {r.live && r.liveStatus !== 'NOT_TRACKING' && <span className="mt-0.5 text-[11px] text-ink-3">{relativeTime(r.live.lastPingAt, ref)}</span>}
          </span>
        ) : (
          <span className="text-xs text-ink-3">Office · not tracked</span>
        ),
      sortValue: (r) => r.liveStatus ?? 'Z',
    },
    {
      key: 'att',
      header: 'Attendance',
      cell: (r) => (
        <span className="flex flex-col">
          {r.bucket === 'NOT_MARKED' ? <Badge tone="neutral">Not marked</Badge> : <StatusBadge status={r.bucket} />}
          {r.checkInAt && <span className="mt-0.5 text-[11px] text-ink-3">In {fmtTime(r.checkInAt)}{r.checkOutAt ? ` · Out ${fmtTime(r.checkOutAt)}` : ''}</span>}
        </span>
      ),
      sortValue: (r) => r.bucket,
    },
    {
      key: 'visit',
      header: `Current / last ${term.visit.toLowerCase()}`,
      cell: (r) =>
        r.current ? (
          <span className="text-[13px]">
            <Badge tone="blue">Now</Badge> <span className="ml-1">{custName(r.current.customerId)}</span>
          </span>
        ) : r.last ? (
          <span className="text-[13px] text-ink-2">
            {custName(r.last.customerId)} <span className="text-xs text-ink-3">· {fmtTime(r.last.checkOutAt)}</span>
          </span>
        ) : (
          <span className="text-xs text-ink-4">—</span>
        ),
      sortable: false,
      hideBelow: 'lg',
    },
    {
      key: 'stops',
      header: 'Stops today',
      cell: (r) =>
        r.planned ? (
          <span className="flex min-w-[90px] flex-col gap-1">
            <span className="tabular text-xs">
              {r.visited} / {r.planned}
            </span>
            <Progress value={r.visited} max={r.planned} size="sm" />
          </span>
        ) : (
          <span className="text-xs text-ink-4">No plan</span>
        ),
      sortValue: (r) => (r.planned ? r.visited / r.planned : -1),
      hideBelow: 'md',
    },
    { key: 'battery', header: 'Battery', cell: (r) => (r.live && r.liveStatus !== 'NOT_TRACKING' ? <BatteryText pct={r.live.battery} /> : <span className="text-xs text-ink-4">—</span>), sortValue: (r) => r.live?.battery ?? 999, hideBelow: 'md' },
    {
      key: 'alerts',
      header: 'Alerts',
      cell: (r) =>
        r.alerts.length ? (
          <span className="flex flex-wrap gap-1">
            {r.alerts.map((a) => (
              <Badge key={a.key} tone={a.tone}>
                {a.label}
              </Badge>
            ))}
          </span>
        ) : (
          <span className="text-xs text-emerald-700">OK</span>
        ),
      sortValue: (r) => -r.alerts.length,
    },
  ];

  return (
    <>
      <PageHeader
        icon={Activity}
        title="Team live status"
        description="Who is on duty, where they are, today's attendance and route progress — with alerts for stale or missing locations."
        badge={<SimulatedBadge label="Simulated live feed" />}
        actions={
          <Link to="/mgr/location">
            <Button icon={MapPin}>Open team map</Button>
          </Link>
        }
      />
      {rows.length === 0 ? (
        <Panel>
          <EmptyState icon={Users} title="No team members in your scope" description="People assigned beneath your hierarchy node appear here." />
        </Panel>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatCard label="Team" value={rows.length} icon={Users} />
            <StatCard label="Checked in" value={checkedIn} hint={`${Math.round((checkedIn / Math.max(1, rows.length)) * 100)}% of team`} onClick={() => setFilter('all')} />
            <StatCard label="Live now" value={liveCount} hint="fix ≤ 5 min" />
            <StatCard label="Stale / offline" value={staleOff} hint="needs attention" />
            <StatCard label="Not checked in" value={notIn} onClick={() => setFilter('notin')} />
            <StatCard label="With alerts" value={withAlerts} icon={AlertTriangle} onClick={() => setFilter('alerts')} />
          </div>

          <Panel
            title="Team"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Segmented ariaLabel="Show" size="sm" value={filter} onChange={setFilter} options={[{ key: 'all', label: 'All' }, { key: 'alerts', label: 'With alerts' }, { key: 'notin', label: 'Not checked in' }]} />
                <SearchInput value={q} onChange={setQ} placeholder="Search team" className="w-44" />
                <Segmented ariaLabel="View" size="sm" value={view} onChange={setView} options={[{ key: 'table', label: 'Table', icon: List }, { key: 'cards', label: 'Cards', icon: LayoutGrid }]} />
              </div>
            }
          >
            {view === 'table' ? (
              <DataTable rows={filtered} columns={columns} rowKey={(r) => r.employee.id} onRowClick={(r) => open(r.employee.id)} pageSize={20} initialSort={{ key: 'alerts', dir: 'asc' }} emptyTitle="Nobody matches this filter" />
            ) : filtered.length === 0 ? (
              <EmptyState compact title="Nobody matches this filter" />
            ) : (
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
                {filtered.map((r) => (
                  <button key={r.employee.id} type="button" onClick={() => open(r.employee.id)} className={cn('rounded-xl border bg-surface p-3 text-left shadow-card hover:border-brand-300', r.alerts.some((a) => a.tone === 'red') ? 'border-red-200' : 'border-line')}>
                    <div className="flex items-start justify-between gap-2">
                      <PersonCell name={r.employee.fullName} sub={r.employee.designation} />
                      {r.liveStatus ? <StatusBadge status={r.liveStatus} /> : <Badge>Office</Badge>}
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <div className="text-ink-3">Attendance</div>
                        <div className="font-medium">{ATT_LABEL[r.bucket]}{r.checkInAt ? ` · ${fmtTime(r.checkInAt)}` : ''}</div>
                      </div>
                      <div>
                        <div className="text-ink-3">Stops</div>
                        <div className="tabular font-medium">{r.planned ? `${r.visited}/${r.planned}` : '—'}</div>
                      </div>
                      <div className="col-span-2">
                        <div className="text-ink-3">{r.current ? `Current ${term.visit.toLowerCase()}` : `Last ${term.visit.toLowerCase()}`}</div>
                        <div className="truncate font-medium">{r.current ? custName(r.current.customerId) : r.last ? custName(r.last.customerId) : '—'}</div>
                      </div>
                    </div>
                    {r.alerts.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {r.alerts.map((a) => (
                          <Badge key={a.key} tone={a.tone}>
                            {a.label}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      <Drawer
        open={Boolean(selected)}
        onClose={() => open(null)}
        title={selected?.employee.fullName ?? ''}
        description={selected ? `${selected.employee.designation} · ${selected.employee.employeeCode}` : undefined}
        footer={
          selected && (
            <>
              <Link to={`/mgr/location?id=${selected.employee.id}`}>
                <Button icon={MapPin}>Show on map</Button>
              </Link>
              <Link to={`/mgr/location?id=${selected.employee.id}&view=timeline`}>
                <Button variant="primary" icon={History}>
                  Day timeline
                </Button>
              </Link>
            </>
          )
        }
      >
        {selected && (
          <div className="space-y-4">
            {selected.alerts.length > 0 && (
              <Callout tone={selected.alerts.some((a) => a.tone === 'red') ? 'danger' : 'warning'} title="Alerts" icon={ShieldAlert}>
                {selected.alerts.map((a) => a.label).join(' · ')}
              </Callout>
            )}
            <KeyValue
              items={[
                { label: 'Live status', value: selected.liveStatus ? <StatusBadge status={selected.liveStatus} /> : 'Office staff — not tracked' },
                { label: 'Last fix', value: selected.live && selected.liveStatus !== 'NOT_TRACKING' ? relativeTime(selected.live.lastPingAt, ref) : '—' },
                { label: 'Activity', value: selected.live?.activity ?? '—' },
                { label: 'Battery', value: selected.live ? <BatteryText pct={selected.live.battery} /> : '—' },
                { label: 'Attendance', value: ATT_LABEL[selected.bucket] },
                { label: 'Check-in / out', value: `${fmtTime(selected.checkInAt)} / ${fmtTime(selected.checkOutAt)}` },
                { label: `Stops today`, value: selected.planned ? `${selected.visited} of ${selected.planned} visited` : 'No approved plan for today' },
                { label: `Current ${term.visit.toLowerCase()}`, value: selected.current ? custName(selected.current.customerId) : '—' },
              ]}
            />
            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-3">Today's {term.visits.toLowerCase()}</div>
              <ul className="divide-y divide-line rounded-lg border border-line">
                {ws.visits
                  .filter((v) => v.employeeId === selected.employee.id && v.date === todayISO())
                  .sort((a, b) => ((a.checkInAt ?? '') < (b.checkInAt ?? '') ? -1 : 1))
                  .map((v) => (
                    <li key={v.id} className="flex items-center justify-between gap-2 px-3 py-2 text-[13px]">
                      <span className="min-w-0 truncate">{custName(v.customerId)}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {(v.flagged || v.withinRadius === false) && <Badge tone="amber">{v.distanceFromCustomerM ?? '?'} m away</Badge>}
                        <span className="text-xs text-ink-3">{fmtTime(v.checkInAt)}</span>
                        <StatusBadge status={v.status} />
                      </span>
                    </li>
                  ))}
                {ws.visits.filter((v) => v.employeeId === selected.employee.id && v.date === todayISO()).length === 0 && <li className="px-3 py-3 text-xs text-ink-3">No {term.visits.toLowerCase()} yet today.</li>}
              </ul>
            </div>
          </div>
        )}
      </Drawer>
    </>
  );
}
