import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Battery, BatteryLow, Clock, Gauge, History, LocateFixed, MapPinOff, Radio, ShieldAlert, Smartphone, X } from 'lucide-react';
import type { Employee, LiveStatus } from '@/types';
import { FRESHNESS_RULES, liveView, type LiveView } from '@/lib/gps';
import { fmtDateTime, fmtTime, now, relativeTime, todayISO } from '@/lib/time';
import { cn, initials } from '@/lib/utils';
import { pathOf, treeNodes } from '@/lib/hierarchy';
import { usePerms, useTenant, useTerm, useWorkspace } from '@/hooks';
import { SimulatedMap, boundaryToLatLngs, type MapMarker, type MapPolygon } from '@/components/domain/SimulatedMap';
import { Avatar, Badge, Button, Callout, Dot, EmptyState, IconButton, KeyValue, Panel, SearchInput, Select, SimulatedBadge, StatusBadge } from '@/components/ui';
import { DayTimelineView } from './DayTimeline';
import { GeofenceAlerts } from './GeofenceAlerts';
import { LIVE_COLOR, LIVE_LABEL, attendanceOn, primaryDevice, territoryFilterSet } from './helpers';

const TICK_MS = 15000;

export interface TrackedRow {
  employee: Employee;
  view: LiveView | null; // null = no tracking record (office staff)
  status: LiveStatus;
}

/** Live view of employees with a simulated 15-second refresh tick. */
export function useLiveRows(employeeIds: Set<string>) {
  const ws = useWorkspace();
  const [ref, setRef] = useState(() => now());
  useEffect(() => {
    const t = setInterval(() => setRef(now()), TICK_MS);
    return () => clearInterval(t);
  }, []);
  const rows = useMemo<TrackedRow[]>(
    () =>
      ws.employees
        .filter((e) => employeeIds.has(e.id) && e.status === 'ACTIVE' && e.workMode !== 'OFFICE')
        .map((employee) => {
          const l = ws.live.find((x) => x.employeeId === employee.id);
          const view = l ? liveView(l, ref) : null;
          return { employee, view, status: view?.displayStatus ?? 'NOT_TRACKING' };
        }),
    [ws.employees, ws.live, employeeIds, ref],
  );
  return { rows, ref };
}

const STATUS_ORDER: LiveStatus[] = ['LIVE', 'STALE', 'OFFLINE', 'NOT_TRACKING'];

/**
 * Live tracking workspace: map + filterable list + employee detail; switching to "Day timeline"
 * replays the selected employee's location history. Used by the Org and Manager portals.
 */
export function LiveTrackingView({ employeeIds, showGeofence = true, mapHeight = 560 }: { employeeIds: Set<string>; showGeofence?: boolean; mapHeight?: number }) {
  const ws = useWorkspace();
  const term = useTerm();
  const tenant = useTenant();
  const perms = usePerms();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('id');
  const mode = params.get('view') === 'timeline' ? 'timeline' : 'live';
  const date = params.get('date') ?? todayISO();
  const [statusFilter, setStatusFilter] = useState<LiveStatus | 'ALL'>('ALL');
  const [territory, setTerritory] = useState('');
  const [q, setQ] = useState('');
  const [labels, setLabels] = useState(false);
  const { rows, ref } = useLiveRows(employeeIds);

  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  const terrSet = useMemo(() => territoryFilterSet(ws, territory || null), [ws, territory]);
  const territoryOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const r of rows) for (const t of r.employee.territoryNodeIds) for (const n of pathOf(ws, t)) ids.add(n.id);
    return treeNodes(ws, 'TERRITORY')
      .filter((n) => ids.has(n.id))
      .map((n) => ({ n, depth: pathOf(ws, n.id).length }))
      .sort((a, b) => pathOf(ws, a.n.id).map((x) => x.name).join('/').localeCompare(pathOf(ws, b.n.id).map((x) => x.name).join('/')))
      .map(({ n, depth }) => ({ value: n.id, label: `${' '.repeat(depth - 1)}${n.name}` }));
  }, [rows, ws]);

  const base = rows.filter((r) => (!terrSet || r.employee.territoryNodeIds.some((t) => terrSet.has(t))) && (!q || r.employee.fullName.toLowerCase().includes(q.toLowerCase()) || r.employee.employeeCode.toLowerCase().includes(q.toLowerCase())));
  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, base.filter((r) => r.status === s).length])) as Record<LiveStatus, number>;
  const visible = base
    .filter((r) => statusFilter === 'ALL' || r.status === statusFilter)
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || a.employee.fullName.localeCompare(b.employee.fullName));
  const selected = rows.find((r) => r.employee.id === selectedId) ?? null;

  if (!perms.has('gps.live.view') && !perms.has('gps.timeline.view')) {
    return <EmptyState icon={MapPinOff} title="Live location is not available for your role" description="Requires gps.live.view or gps.timeline.view." />;
  }

  if (mode === 'timeline' && selectedId) {
    if (!perms.has('gps.timeline.view')) {
      return (
        <Callout tone="warning" title="Timeline not permitted" action={<Button size="sm" onClick={() => setParam({ view: null })}>Back</Button>}>
          Requires gps.timeline.view.
        </Callout>
      );
    }
    return <DayTimelineView employeeId={selectedId} date={date} onDateChange={(d) => setParam({ date: d })} onBack={() => setParam({ view: null, date: null })} mapHeight={mapHeight - 40} />;
  }

  const markers: MapMarker[] = visible
    .filter((r) => r.view && r.status !== 'NOT_TRACKING')
    .map((r) => ({
      id: r.employee.id,
      pos: { lat: r.view!.lat, lng: r.view!.lng },
      kind: 'person' as const,
      color: LIVE_COLOR[r.status],
      text: initials(r.employee.fullName),
      pulse: r.status === 'LIVE',
      accuracyM: r.view!.accuracyM,
      selected: r.employee.id === selectedId,
      label: r.employee.fullName,
      title: `${r.employee.fullName} · ${LIVE_LABEL[r.status]} · last fix ${relativeTime(r.view!.lastPingAt, ref)}`,
      onClick: () => setParam({ id: r.employee.id }),
    }));
  ws.officeLocations.forEach((o) => markers.push({ id: o.id, pos: o.location, kind: 'office', color: '#334155', label: o.name, title: o.name }));

  const polygons: MapPolygon[] = [];
  if (territory) {
    for (const id of terrSet ?? []) {
      const n = ws.nodes.find((x) => x.id === id);
      if (n?.boundary?.type === 'POLYGON') polygons.push({ id: n.id, points: boundaryToLatLngs(n.boundary.points), color: '#2563eb', label: n.name, dashed: true });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by live status">
          <StatusChip active={statusFilter === 'ALL'} onClick={() => setStatusFilter('ALL')} label="All" count={base.length} />
          {STATUS_ORDER.map((s) => (
            <StatusChip key={s} active={statusFilter === s} onClick={() => setStatusFilter(s)} label={LIVE_LABEL[s]} count={counts[s]} color={LIVE_COLOR[s]} />
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Select selectSize="sm" value={territory} onChange={setTerritory} options={territoryOptions} placeholder={`All ${term.territories.toLowerCase()}`} className="w-48" />
          <SearchInput value={q} onChange={setQ} placeholder={`Search ${term.employees.toLowerCase()}`} className="w-52" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <SimulatedMap
            height={mapHeight}
            seed={tenant.id}
            markers={markers}
            polygons={polygons}
            showLabels={labels}
            overlay={
              <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface/95 px-2 py-1 text-[11px] text-ink-2 shadow-card">
                  <Radio size={12} className="text-emerald-600" /> Updated {fmtTime(ref.toISOString())} · auto-refresh 15 s
                </span>
                <SimulatedBadge label="Simulated feed" />
                <button type="button" onClick={() => setLabels((v) => !v)} className="rounded-md border border-line bg-surface/95 px-2 py-1 text-[11px] text-ink-2 shadow-card hover:bg-slate-50">
                  {labels ? 'Hide names' : 'Show names'}
                </button>
              </div>
            }
            legend={
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <Dot tone="green" /> Live ≤ {FRESHNESS_RULES.liveWithinMin} min
                </span>
                <span className="inline-flex items-center gap-1">
                  <Dot tone="amber" /> Stale ≤ {FRESHNESS_RULES.staleWithinMin} min
                </span>
                <span className="inline-flex items-center gap-1">
                  <Dot tone="neutral" /> Offline &gt; {FRESHNESS_RULES.staleWithinMin} min
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-[2px] bg-slate-700" /> Office
                </span>
              </div>
            }
          />
        </div>

        <div className="min-w-0">
          {selected ? (
            <EmployeeLivePanel
              row={selected}
              refDate={ref}
              onClose={() => setParam({ id: null })}
              onTimeline={() => setParam({ view: 'timeline', date: todayISO() })}
              canTimeline={perms.has('gps.timeline.view')}
            />
          ) : (
            <Panel title={`${term.employees} (${visible.length})`} description="Select a person to see details and their day timeline." bodyClassName="max-h-[492px] overflow-y-auto">
              {visible.length === 0 ? (
                <EmptyState compact icon={MapPinOff} title="No one matches these filters" />
              ) : (
                <ul className="divide-y divide-line">
                  {visible.map((r) => (
                    <li key={r.employee.id}>
                      <button type="button" onClick={() => setParam({ id: r.employee.id })} className={cn('flex w-full items-center gap-2.5 px-4 py-2 text-left hover:bg-slate-50', r.status === 'NOT_TRACKING' && 'opacity-70')}>
                        <span className="relative">
                          <Avatar name={r.employee.fullName} size="sm" />
                          <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface" style={{ background: LIVE_COLOR[r.status] }} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{r.employee.fullName}</span>
                          <span className="block truncate text-xs text-ink-3">
                            {r.status === 'NOT_TRACKING' ? notTrackingReason(r, ws) : `${r.view?.activity ?? ''} · ${relativeTime(r.view?.lastPingAt, ref)}`}
                          </span>
                        </span>
                        {r.view && r.status !== 'NOT_TRACKING' && <BatteryText pct={r.view.battery} />}
                        {r.view?.mockDetected && <ShieldAlert size={14} className="text-red-600" aria-label="Mock location detected" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </div>
      </div>

      {showGeofence && perms.has('gps.alert.view') && <GeofenceAlerts employeeIds={employeeIds} onSelect={(id) => setParam({ id })} />}
    </div>
  );
}

function notTrackingReason(r: TrackedRow, ws: ReturnType<typeof useWorkspace>) {
  const att = attendanceOn(ws, r.employee.id, todayISO());
  if (att?.checkOut) return `Checked out ${fmtTime(att.checkOut.at)}`;
  if (att && !att.checkIn) return att.status.replace(/_/g, ' ').toLowerCase();
  if (!att) return 'Not checked in';
  return 'Not tracking';
}

function StatusChip({ active, onClick, label, count, color }: { active: boolean; onClick: () => void; label: string; count: number; color?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors', active ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong bg-surface text-ink-2 hover:bg-slate-50')}
    >
      {color && <span className="h-2 w-2 rounded-full" style={{ background: color }} />}
      {label}
      <span className="tabular text-xs text-ink-3">{count}</span>
    </button>
  );
}

export function BatteryText({ pct }: { pct: number }) {
  const low = pct < 20;
  const Icon = low ? BatteryLow : Battery;
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-0.5 text-xs tabular', low ? 'text-red-600' : 'text-ink-3')} title={`Battery ${pct}%`}>
      <Icon size={14} />
      {pct}%
    </span>
  );
}

function EmployeeLivePanel({ row, refDate, onClose, onTimeline, canTimeline }: { row: TrackedRow; refDate: Date; onClose: () => void; onTimeline: () => void; canTimeline: boolean }) {
  const ws = useWorkspace();
  const term = useTerm();
  const e = row.employee;
  const v = row.view;
  const att = attendanceOn(ws, e.id, todayISO());
  const dev = primaryDevice(ws, e.id);
  const visitsToday = ws.visits.filter((x) => x.employeeId === e.id && x.date === todayISO());
  const current = visitsToday.find((x) => x.status === 'IN_PROGRESS');
  const done = visitsToday.filter((x) => x.status === 'COMPLETED').length;
  const custName = (id?: string) => ws.customers.find((c) => c.id === id)?.name ?? '—';
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Avatar name={e.fullName} size="sm" />
          <span className="truncate">{e.fullName}</span>
        </span>
      }
      description={`${e.designation} · ${e.employeeCode}`}
      actions={<IconButton icon={X} label="Close details" size="sm" onClick={onClose} />}
      bodyClassName="px-4 py-3"
      footer={
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" icon={History} onClick={onTimeline} disabled={!canTimeline} title={canTimeline ? undefined : 'Requires gps.timeline.view'}>
            Day timeline & history
          </Button>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <StatusBadge status={row.status} />
        {v && row.status !== 'NOT_TRACKING' && <span className="text-xs text-ink-3">Last fix {relativeTime(v.lastPingAt, refDate)}</span>}
        {v?.mockDetected && <Badge tone="red" icon={<ShieldAlert size={11} />}>Mock location</Badge>}
        {v && !v.gpsEnabled && <Badge tone="amber">GPS off</Badge>}
      </div>
      {row.status === 'OFFLINE' && (
        <Callout tone="warning" className="mb-3 text-xs">
          No fix for over {FRESHNESS_RULES.staleWithinMin} minutes — the device may be offline or the app killed. Pings sync when connectivity returns.
        </Callout>
      )}
      <KeyValue
        cols={2}
        items={[
          { label: 'Activity', value: v?.activity ?? '—' },
          { label: 'Last fix', value: v ? fmtDateTime(v.lastPingAt) : '—' },
          { label: 'Accuracy', value: v ? <span className="inline-flex items-center gap-1"><LocateFixed size={12} />±{v.accuracyM} m</span> : '—' },
          { label: 'Speed', value: v ? <span className="inline-flex items-center gap-1"><Gauge size={12} />{v.speedKmh} km/h</span> : '—' },
          { label: 'Battery', value: v ? <BatteryText pct={v.battery} /> : '—' },
          { label: 'Coordinates', value: v ? <span className="tabular text-xs">{v.lat.toFixed(5)}, {v.lng.toFixed(5)}</span> : '—' },
          { label: 'App / device', value: dev ? <span className="inline-flex items-center gap-1"><Smartphone size={12} />v{dev.appVersion} · {dev.model}</span> : 'No active device' },
          { label: 'Check-in today', value: att?.checkIn ? <span className="inline-flex items-center gap-1"><Clock size={12} />{fmtTime(att.checkIn.at)}{att.lateMinutes ? <Badge tone="amber">late {att.lateMinutes}m</Badge> : null}</span> : 'Not checked in' },
          { label: `Current ${term.visit.toLowerCase()}`, value: current ? custName(current.customerId) : '—', full: true },
          { label: `${term.visits} completed today`, value: String(done) },
        ]}
      />
    </Panel>
  );
}
