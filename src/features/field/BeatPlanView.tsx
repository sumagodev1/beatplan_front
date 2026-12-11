import { useMemo } from 'react';
import type { BeatPlan, BeatStop, Workspace } from '@/types';
import { fmtDuration, fmtTime, fmtWeekday, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useTerm } from '@/hooks';
import { Badge, DataTable, Progress, StatusBadge, type Column } from '@/components/ui';
import { SimulatedMap, type MapMarker } from '@/components/domain/SimulatedMap';
import { custName } from '@/components/domain/Common';
import { CLASS_TONE, planStats, PRIORITY_TONE, stopsByDay } from './helpers';

const STOP_COLOR: Record<BeatStop['status'], string> = { PLANNED: '#2563eb', VISITED: '#059669', MISSED: '#dc2626', SKIPPED: '#94a3b8' };

/** Numbered stops for one day with the planned route (sequence order). */
export function DayRouteMap({ ws, stops, height = 300, selectedStopId, onSelect }: { ws: Workspace; stops: BeatStop[]; height?: number; selectedStopId?: string | null; onSelect?: (id: string) => void }) {
  const ordered = useMemo(() => stops.slice().sort((a, b) => a.sequence - b.sequence), [stops]);
  const pts = ordered.map((s) => ws.customers.find((c) => c.id === s.customerId)?.location).filter((p): p is NonNullable<typeof p> => !!p);
  const markers: MapMarker[] = ordered.flatMap((s) => {
    const c = ws.customers.find((x) => x.id === s.customerId);
    if (!c) return [];
    return [{ id: s.id, pos: c.location, kind: 'stop' as const, text: String(s.sequence), color: STOP_COLOR[s.status], label: c.name, selected: s.id === selectedStopId, onClick: onSelect ? () => onSelect(s.id) : undefined, title: `${s.sequence}. ${c.name} · ${s.windowStart}–${s.windowEnd}` }];
  });
  if (!markers.length) {
    return (
      <div className="flex items-center justify-center rounded-xl border border-dashed border-line-strong bg-slate-50 text-[13px] text-ink-3" style={{ height }}>
        No stops on this day
      </div>
    );
  }
  return (
    <SimulatedMap
      height={height}
      seed={ordered[0]?.date ?? 'route'}
      markers={markers}
      paths={pts.length > 1 ? [{ id: 'route', points: pts, color: '#2563eb', dashed: true, width: 2 }] : []}
      legend={
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          {(['PLANNED', 'VISITED', 'MISSED'] as const).map((k) => (
            <span key={k} className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: STOP_COLOR[k] }} />
              {k[0] + k.slice(1).toLowerCase()}
            </span>
          ))}
          <span className="text-ink-3">Dashed line = planned sequence (straight-line, simulated)</span>
        </span>
      }
    />
  );
}

/** Read-only list of stops grouped by day. */
export function PlanDaysList({ ws, plan, compact }: { ws: Workspace; plan: BeatPlan; compact?: boolean }) {
  const term = useTerm();
  const days = stopsByDay(plan);
  if (!days.length) return <p className="text-[13px] text-ink-3">No stops planned yet.</p>;
  return (
    <div className="space-y-3">
      {days.map(([date, stops]) => (
        <div key={date} className="rounded-lg border border-line">
          <div className={cn('flex items-center justify-between border-b border-line bg-slate-50/70 px-3 py-1.5 text-xs font-medium text-ink-2', date === todayISO() && 'bg-brand-50 text-brand-800')}>
            <span>
              {fmtWeekday(date)}
              {date === todayISO() ? ' · Today' : ''}
            </span>
            <span className="text-ink-3">
              {stops.length} {stops.length === 1 ? 'stop' : 'stops'}
            </span>
          </div>
          <ol className="divide-y divide-line">
            {stops.map((s) => {
              const c = ws.customers.find((x) => x.id === s.customerId);
              return (
                <li key={s.id} className="flex items-center gap-2.5 px-3 py-1.5 text-[13px]">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white" style={{ background: STOP_COLOR[s.status] }}>
                    {s.sequence}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{c?.name ?? term.customer}</span>
                  {c && <Badge tone={CLASS_TONE[c.category]}>{c.category}</Badge>}
                  {!compact && <span className="hidden text-xs text-ink-3 sm:inline">{s.windowStart}–{s.windowEnd}</span>}
                  {!compact && <Badge tone={PRIORITY_TONE[s.priority]}>{s.priority.toLowerCase()}</Badge>}
                  {s.status !== 'PLANNED' && <StatusBadge status={s.status} />}
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </div>
  );
}

interface PvaRow {
  stop: BeatStop;
  customer: string;
  checkIn?: string;
  inWindow: boolean | null;
  duration?: number;
  outcome?: string;
  visitId?: string;
}

/** Planned vs actual: each planned stop against its visit. */
export function PlannedVsActual({ ws, plan, onOpenVisit }: { ws: Workspace; plan: BeatPlan; onOpenVisit?: (visitId: string) => void }) {
  const term = useTerm();
  const st = planStats(plan);
  const rows: PvaRow[] = plan.stops
    .slice()
    .sort((a, b) => (a.date === b.date ? a.sequence - b.sequence : a.date.localeCompare(b.date)))
    .map((s) => {
      const v = s.visitId ? ws.visits.find((x) => x.id === s.visitId) : undefined;
      const t = v?.checkInAt ? fmtTime(v.checkInAt) : undefined;
      let inWindow: boolean | null = null;
      if (v?.checkInAt) {
        const d = new Date(v.checkInAt);
        const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        inWindow = hm >= s.windowStart && hm <= s.windowEnd;
      }
      return { stop: s, customer: custName(ws, s.customerId), checkIn: t, inWindow, duration: v?.durationMin, outcome: v?.outcome ?? v?.missedReason, visitId: v?.id };
    });
  const cols: Column<PvaRow>[] = [
    { key: 'date', header: 'Day', cell: (r) => <span className="whitespace-nowrap">{fmtWeekday(r.stop.date)}</span>, sortValue: (r) => r.stop.date + String(r.stop.sequence).padStart(2, '0') },
    { key: 'seq', header: '#', cell: (r) => r.stop.sequence, sortValue: (r) => r.stop.sequence, width: '40px' },
    { key: 'customer', header: term.customer, cell: (r) => <span className="font-medium">{r.customer}</span> },
    { key: 'window', header: 'Planned window', cell: (r) => `${r.stop.windowStart}–${r.stop.windowEnd}`, hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.stop.date > todayISO() && r.stop.status === 'PLANNED' ? 'SCHEDULED' : r.stop.status} />, sortValue: (r) => r.stop.status },
    {
      key: 'actual',
      header: 'Actual check-in',
      cell: (r) =>
        r.checkIn ? (
          <span className="inline-flex items-center gap-1.5">
            {r.checkIn}
            {r.inWindow === false && <Badge tone="amber">outside window</Badge>}
          </span>
        ) : (
          '—'
        ),
    },
    { key: 'dur', header: 'Duration', cell: (r) => fmtDuration(r.duration), hideBelow: 'lg', sortValue: (r) => r.duration ?? -1 },
    {
      key: 'outcome',
      header: 'Outcome / reason',
      cell: (r) =>
        r.visitId && onOpenVisit ? (
          <button type="button" onClick={() => onOpenVisit(r.visitId!)} className="text-left text-brand-700 hover:underline">
            {r.outcome ?? 'View'}
          </button>
        ) : (
          r.outcome ?? '—'
        ),
      hideBelow: 'md',
    },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Mini label="Planned stops" value={st.total} />
        <Mini label="Visited" value={st.visited} />
        <Mini label="Missed / skipped" value={st.missed + st.skipped} />
        <div className="rounded-lg border border-line px-3 py-2">
          <div className="text-xs text-ink-3">Adherence (due stops)</div>
          <div className="tabular text-lg font-semibold">{st.adherencePct}%</div>
          <Progress value={st.adherencePct} size="sm" tone={st.adherencePct >= 80 ? 'green' : st.adherencePct >= 60 ? 'amber' : 'red'} />
        </div>
      </div>
      <DataTable rows={rows} columns={cols} rowKey={(r) => r.stop.id} pageSize={20} dense emptyTitle="No stops" />
    </div>
  );
}

function Mini({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-line px-3 py-2">
      <div className="text-xs text-ink-3">{label}</div>
      <div className="tabular text-lg font-semibold">{value}</div>
    </div>
  );
}

/** Class-A coverage within a plan vs the A-class customers the employee owns. */
export function classACoverage(ws: Workspace, plan: BeatPlan): { planned: number; owned: number } {
  const owned = ws.customers.filter((c) => c.ownerUserId === plan.employeeId && c.status === 'ACTIVE' && c.category === 'A');
  const plannedIds = new Set(plan.stops.map((s) => s.customerId));
  return { planned: owned.filter((c) => plannedIds.has(c.id)).length, owned: owned.length };
}
