import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, MapPin, Pause, Play, Route as RouteIcon } from 'lucide-react';
import type { TimelinePoint } from '@/types';
import { buildDayTimeline } from '@/lib/gps';
import { addDays, fmtDate, fmtDuration, fmtTime, fmtWeekday, minutesBetween, nowISO, todayISO } from '@/lib/time';
import { initials } from '@/lib/utils';
import { useTenant, useTerm, useWorkspace } from '@/hooks';
import { SimulatedMap, type MapMarker } from '@/components/domain/SimulatedMap';
import { Avatar, Badge, Button, Callout, EmptyState, IconButton, Input, Panel, SimulatedBadge, StatusBadge, Timeline, type TimelineItem } from '@/components/ui';
import { attendanceOn, todaysStops } from './helpers';

const KIND_LABEL: Record<TimelinePoint['kind'], string> = {
  CHECK_IN: 'Check-in',
  PING: 'GPS fix',
  VISIT_START: 'Visit start',
  VISIT_END: 'Visit end',
  IDLE: 'Idle',
  CHECK_OUT: 'Check-out',
};

/**
 * Employee day timeline: location history for a date with raw vs accuracy-filtered distance and a
 * playback slider. Points are simulated from attendance + visit data (lib/gps.buildDayTimeline).
 */
export function DayTimelineView({ employeeId, date, onDateChange, onBack, mapHeight = 520 }: { employeeId: string; date: string; onDateChange: (d: string) => void; onBack?: () => void; mapHeight?: number }) {
  const ws = useWorkspace();
  const term = useTerm();
  const tenant = useTenant();
  const emp = ws.employees.find((e) => e.id === employeeId);
  const tl = useMemo(() => buildDayTimeline(ws, employeeId, date), [ws, employeeId, date]);
  const att = attendanceOn(ws, employeeId, date);
  const stops = useMemo(() => todaysStops(ws, employeeId, date), [ws, employeeId, date]);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const minDate = addDays(todayISO(), -29);

  useEffect(() => {
    setIdx(tl.points.length ? tl.points.length - 1 : 0);
    setPlaying(false);
  }, [tl]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setIdx((i) => {
        if (i >= tl.points.length - 1) {
          setPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, 550);
    return () => clearInterval(t);
  }, [playing, tl.points.length]);

  const kept = tl.points.filter((p) => !p.filtered);
  const cur = tl.points[Math.min(idx, tl.points.length - 1)];
  const visitStarts = tl.points.filter((p) => p.kind === 'VISIT_START');

  const markers: MapMarker[] = [];
  // planned stops of the day
  stops.forEach((s) => {
    const c = ws.customers.find((x) => x.id === s.customerId);
    if (!c) return;
    const visited = s.status === 'VISITED';
    markers.push({
      id: `stop_${s.id}`,
      pos: c.location,
      kind: 'customer',
      color: visited ? '#059669' : s.status === 'MISSED' ? '#dc2626' : '#64748b',
      text: String(s.sequence),
      label: c.name,
      faded: !visited,
      title: `${term.customer}: ${c.name} · stop ${s.sequence} · ${s.status.toLowerCase()}`,
    });
  });
  tl.points.forEach((p, i) => {
    if (p.filtered) markers.push({ id: `drop_${i}`, pos: p, kind: 'point', color: '#dc2626', title: `Dropped fix · accuracy ±${p.accuracyM} m · ${fmtTime(p.at)}` });
    else if (p.kind === 'CHECK_IN') markers.push({ id: `in_${i}`, pos: p, kind: 'pin', color: '#059669', label: `In ${fmtTime(p.at)}`, title: `Attendance check-in · ${fmtTime(p.at)}` });
    else if (p.kind === 'CHECK_OUT') markers.push({ id: `out_${i}`, pos: p, kind: 'pin', color: '#475467', label: `Out ${fmtTime(p.at)}`, title: `Attendance check-out · ${fmtTime(p.at)}` });
  });
  if (cur) markers.push({ id: 'playhead', pos: cur, kind: 'person', color: tenant.branding.primary, text: emp ? initials(emp.fullName) : '', selected: true, accuracyM: cur.accuracyM, label: fmtTime(cur.at), pulse: playing });

  const fieldMinutes = att?.checkIn ? minutesBetween(att.checkIn.at, att.checkOut?.at ?? (date === todayISO() ? nowISO() : att.checkIn.at)) : 0;
  const events: TimelineItem[] = tl.points
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.kind !== 'PING' || p.label)
    .map(({ p, i }) => ({
      id: String(i),
      title: (
        <button type="button" className="text-left hover:text-brand-700" onClick={() => setIdx(i)}>
          {p.label ?? KIND_LABEL[p.kind]}
        </button>
      ),
      meta: `${fmtTime(p.at)} · ±${p.accuracyM} m`,
      tone: p.kind === 'CHECK_IN' ? 'green' : p.kind === 'CHECK_OUT' ? 'neutral' : p.kind === 'VISIT_START' ? 'blue' : p.kind === 'VISIT_END' ? 'sky' : 'neutral',
    }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {onBack && (
          <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onBack}>
            Live map
          </Button>
        )}
        {emp && (
          <span className="flex items-center gap-2">
            <Avatar name={emp.fullName} size="sm" />
            <span className="text-sm font-semibold">{emp.fullName}</span>
            <span className="text-xs text-ink-3">{emp.designation}</span>
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <IconButton icon={ChevronLeft} label="Previous day" size="sm" disabled={date <= minDate} onClick={() => onDateChange(addDays(date, -1))} />
          <Input filter type="date" inputSize="sm" value={date} min={minDate} max={todayISO()} onChange={(e) => e.target.value && onDateChange(e.target.value)} className="max-w-40" aria-label="Timeline date" />
          <IconButton icon={ChevronRight} label="Next day" size="sm" disabled={date >= todayISO()} onClick={() => onDateChange(addDays(date, 1))} />
        </div>
      </div>

      {tl.points.length === 0 ? (
        <Panel>
          <EmptyState
            icon={RouteIcon}
            title={`No location history for ${fmtWeekday(date)}`}
            description={att ? `Attendance status: ${att.status.replace(/_/g, ' ').toLowerCase()}. Tracking runs only between check-in and check-out.` : 'No attendance check-in was recorded on this date, so no tracking data exists.'}
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-3">
            <SimulatedMap
              height={mapHeight}
              seed={employeeId + date}
              markers={markers}
              paths={[
                { id: 'raw', points: tl.points, color: '#f87171', dashed: true, width: 1.5, opacity: 0.7 },
                { id: 'filtered', points: kept, color: '#2563eb', width: 3 },
              ]}
              legend={
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-0.5 w-4 bg-blue-600" /> Filtered path
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-0 w-4 border-t border-dashed border-red-400" /> Raw incl. jumps
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-red-600" /> Dropped fix
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2.5 w-2.5 rounded-full border-2 border-emerald-600 bg-white" /> {term.visit} done
                  </span>
                </div>
              }
            />
            <Panel bodyClassName="px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <IconButton icon={playing ? Pause : Play} label={playing ? 'Pause playback' : 'Play route'} variant="secondary" size="sm" onClick={() => {
                  if (!playing && idx >= tl.points.length - 1) setIdx(0);
                  setPlaying((p) => !p);
                }} />
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, tl.points.length - 1)}
                  value={idx}
                  onChange={(e) => {
                    setPlaying(false);
                    setIdx(Number(e.target.value));
                  }}
                  className="min-w-[160px] flex-1 accent-[var(--brand)]"
                  aria-label="Playback position"
                />
                <span className="tabular w-[190px] text-xs text-ink-2">
                  {cur ? (
                    <>
                      <span className="font-medium text-ink">{fmtTime(cur.at)}</span> · {cur.label ?? KIND_LABEL[cur.kind]}
                      {cur.filtered && <span className="text-red-600"> (dropped)</span>}
                    </>
                  ) : null}
                </span>
              </div>
            </Panel>
          </div>

          <div className="min-w-0 space-y-3">
            <Panel title="Day summary" actions={<SimulatedBadge label="Simulated GPS" />}>
              <div className="grid grid-cols-2 gap-px bg-line">
                {[
                  ['Raw distance', `${tl.rawKm.toFixed(1)} km`],
                  ['Filtered distance', `${tl.filteredKm.toFixed(1)} km`],
                  ['Dropped fixes', String(tl.droppedPoints)],
                  [`${term.visits} on route`, String(visitStarts.length)],
                  ['Check-in', att?.checkIn ? fmtTime(att.checkIn.at) : '—'],
                  ['Check-out', att?.checkOut ? fmtTime(att.checkOut.at) : date === todayISO() ? 'On duty' : '—'],
                  ['Time on duty', fmtDuration(fieldMinutes)],
                  ['GPS fixes', String(tl.points.length)],
                ].map(([k, v]) => (
                  <div key={k} className="bg-surface px-3 py-2">
                    <div className="text-[11px] text-ink-3">{k}</div>
                    <div className="tabular text-sm font-semibold">{v}</div>
                  </div>
                ))}
              </div>
              <div className="px-3 py-2.5">
                <Callout tone="neutral" className="text-xs">
                  Raw distance adds up every fix. Fixes with poor accuracy or implausible jumps are dropped before the <b>filtered distance</b> is calculated, which is the figure used for travel-allowance checks.
                </Callout>
              </div>
            </Panel>
            <Panel title="Timeline" description={fmtDate(date)} actions={att ? <StatusBadge status={att.status} /> : undefined} bodyClassName="max-h-[360px] overflow-y-auto px-4 py-3">
              <Timeline items={events} />
              <div className="mt-3 flex items-center gap-1.5 text-xs text-ink-3">
                <MapPin size={12} /> {tl.points.filter((p) => p.kind === 'PING').length} travel fixes between events
                {tl.droppedPoints > 0 && <Badge tone="red">{tl.droppedPoints} dropped</Badge>}
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
