/* GPS location map: my (simulated) position with accuracy halo, today's stops, travelled path, tracking status. */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Battery, LocateFixed, Navigation, Radio, Route as RouteIcon, Signal } from 'lucide-react';
import type { MapMarker } from '@/components/domain/SimulatedMap';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { buildDayTimeline, liveView } from '@/lib/gps';
import { fmtDistance } from '@/lib/geo';
import { fmtTime, relativeTime, todayISO } from '@/lib/time';
import { cn } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/ui';
import { useMobile } from '../store';
import { lastKnownPosition, todaysPlan, useMobileCtx, useNow } from '../lib';
import { ChipGroup, KV, MCard, MHeader, MList, MRow, MScreen, SimTag } from '../ui';

const STOP_COLOR: Record<string, string> = { PLANNED: '#2563eb', VISITED: '#059669', MISSED: '#dc2626', SKIPPED: '#94a3b8' };
const GPS_MODE_LABEL: Record<string, string> = { DISABLED: 'Disabled', CHECKIN_ONLY: 'Only at punches', PERIODIC: 'Periodic', LIVE: 'Live', GEOFENCE: 'Geofence events' };

export function MapScreen() {
  const { ws, me, policy, term } = useMobileCtx();
  const navigate = useNavigate();
  const nowD = useNow(5000);
  const offline = useMobile((s) => s.offline);
  const mock = useMobile((s) => s.mockLocation);
  const [tab, setTab] = useState<'map' | 'timeline'>('map');
  const today = todayISO();
  const { stops } = todaysPlan(ws, me.id, today);
  const tl = buildDayTimeline(ws, me.id, today);
  const live = ws.live.find((l) => l.employeeId === me.id);
  const lv = live ? liveView(live, nowD) : undefined;
  const pos = lv && lv.displayStatus !== 'NOT_TRACKING' ? { lat: lv.lat, lng: lv.lng } : lastKnownPosition(ws, me.id);
  const status = offline ? 'OFFLINE' : (lv?.displayStatus ?? 'NOT_TRACKING');
  const events = ws.geofenceEvents.filter((g) => g.employeeId === me.id && g.at.slice(0, 10) === today).slice(0, 12);

  const markers: MapMarker[] = [
    ...stops.flatMap((s): MapMarker[] => {
      const c = ws.customers.find((x) => x.id === s.customerId);
      return c ? [{ id: s.id, pos: c.location, kind: 'stop', text: String(s.sequence), color: STOP_COLOR[s.status], label: c.name, onClick: () => navigate(`/m/customers/${c.id}`), title: `${c.name} · ${s.status.toLowerCase()}` }] : [];
    }),
    { id: 'me', pos, kind: 'person', text: 'ME', color: status === 'LIVE' ? '#059669' : status === 'STALE' ? '#d97706' : '#64748b', accuracyM: lv?.accuracyM ?? 15, pulse: status === 'LIVE', label: 'You' },
  ];
  const kept = tl.points.filter((p) => !p.filtered);

  return (
    <MScreen header={<MHeader title="My location" subtitle={`GPS: ${GPS_MODE_LABEL[policy.gps.mode] ?? policy.gps.mode}${policy.gps.mode === 'PERIODIC' ? ` · every ${policy.gps.periodicMinutes} min` : policy.gps.mode === 'LIVE' ? ` · every ${policy.gps.liveSeconds}s` : ''}`} back right={<SimTag>Simulated GPS</SimTag>} />}>
      <div className="border-b border-line bg-surface px-4 py-2.5">
        <ChipGroup value={tab} onChange={setTab} options={[{ key: 'map', label: 'Map' }, { key: 'timeline', label: 'Day timeline', count: tl.points.length }]} />
      </div>
      {tab === 'map' ? (
        <>
          <SimulatedMap
            height={330}
            seed={`m-${me.id}`}
            markers={markers}
            paths={[
              { id: 'raw', points: tl.points.map((p) => ({ lat: p.lat, lng: p.lng })), color: '#94a3b8', dashed: true, width: 2, opacity: 0.6 },
              { id: 'kept', points: kept.map((p) => ({ lat: p.lat, lng: p.lng })), color: '#2563eb', width: 3 },
            ]}
            circles={stops.slice(0, 12).flatMap((s) => {
              const c = ws.customers.find((x) => x.id === s.customerId);
              return c ? [{ id: `g${s.id}`, center: c.location, radiusM: policy.visit.radiusM, color: STOP_COLOR[s.status], dashed: true }] : [];
            })}
            legend={
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#2563eb]" />Planned</span>
                <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#059669]" />Visited</span>
                <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#dc2626]" />Missed</span>
              </div>
            }
          />
          <div className="space-y-3 px-4 py-4">
            <MCard>
              <div className="flex items-center gap-3">
                <span className={cn('flex h-11 w-11 items-center justify-center rounded-full', status === 'LIVE' ? 'bg-emerald-50 text-emerald-700' : status === 'STALE' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600')}>
                  <LocateFixed size={22} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[15px] font-semibold">
                    Tracking <StatusBadge status={status} />
                  </div>
                  <div className="text-[12.5px] text-ink-3">{offline ? 'No network — fixes are buffered on the device' : lv ? `Last fix ${relativeTime(lv.lastPingAt, nowD)} · ±${lv.accuracyM} m · ${lv.activity}` : 'No fix yet today'}</div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <Tile icon={Battery} label="Battery" value={lv ? `${lv.battery}%` : '—'} />
                <Tile icon={Signal} label="GPS" value={lv?.gpsEnabled === false ? 'Off' : 'On'} />
                <Tile icon={Navigation} label="Speed" value={lv ? `${Math.round(lv.speedKmh)} km/h` : '—'} />
              </div>
              {(mock || lv?.mockDetected) && <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-800">Mock-location app detected on this device — your {term.manager.toLowerCase()} is alerted.</div>}
              {policy.gps.workWindowOnly && <p className="mt-2 text-[12px] text-ink-3">Location is collected only between check-in and check-out.</p>}
            </MCard>
            <MCard>
              <div className="mb-1 flex items-center gap-2 text-[14px] font-semibold">
                <RouteIcon size={17} /> Distance today
              </div>
              <KV label="Filtered distance" value={<span className="text-[16px]">{tl.filteredKm.toFixed(1)} km</span>} />
              <KV label="Raw GPS distance" value={`${tl.rawKm.toFixed(1)} km`} />
              <KV label="Noisy fixes dropped" value={tl.droppedPoints} />
              <p className="mt-1 text-[12px] text-ink-3">Poor-accuracy points and impossible jumps are excluded before distance is used for travel claims.</p>
            </MCard>
          </div>
        </>
      ) : (
        <div className="space-y-3 px-4 py-4">
          {tl.points.length === 0 ? (
            <MCard>
              <p className="text-[13.5px] text-ink-3">Your timeline starts when you check in.</p>
            </MCard>
          ) : (
            <MList>
              {tl.points
                .filter((p) => p.kind !== 'PING' || p.filtered)
                .map((p, i) => (
                  <MRow
                    key={i}
                    left={<span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', p.filtered ? 'bg-slate-300' : p.kind === 'CHECK_IN' || p.kind === 'CHECK_OUT' ? 'bg-brand-600' : p.kind === 'IDLE' ? 'bg-amber-500' : 'bg-emerald-600')} />}
                    title={p.label ?? p.kind.replace('_', ' ').toLowerCase()}
                    subtitle={`${fmtTime(p.at)} · ±${p.accuracyM} m${p.filtered ? ' · dropped (noisy fix)' : ''}`}
                  />
                ))}
            </MList>
          )}
          <div>
            <h2 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold tracking-wide text-ink-3 uppercase">
              <Radio size={14} /> Geofence events
            </h2>
            {events.length === 0 ? (
              <p className="text-[13px] text-ink-3">No enter/exit events yet today.</p>
            ) : (
              <MList>
                {events.map((g) => (
                  <MRow key={g.id} title={g.targetName} subtitle={`${fmtTime(g.at)} · ${g.targetType.toLowerCase()}`} right={<Badge tone={g.type === 'ENTER' ? 'green' : 'neutral'}>{g.type === 'ENTER' ? 'Entered' : 'Exited'}</Badge>} />
                ))}
              </MList>
            )}
          </div>
          <p className="text-center text-[12px] text-ink-3">Distance between fixes: {fmtDistance(tl.filteredKm * 1000)} filtered</p>
        </div>
      )}
    </MScreen>
  );
}

function Tile({ icon: Icon, label, value }: { icon: typeof Battery; label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-2 py-2">
      <Icon size={16} className="mx-auto text-ink-3" />
      <div className="mt-0.5 text-[14px] font-semibold tabular">{value}</div>
      <div className="text-[11px] text-ink-3">{label}</div>
    </div>
  );
}
