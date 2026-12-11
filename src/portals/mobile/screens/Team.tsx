/* Manager team view: scope-limited live status & freshness, mini map, per-person day summary, simulated call/message. */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Battery, MessageSquare, Phone, Users } from 'lucide-react';
import type { MapMarker } from '@/components/domain/SimulatedMap';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { buildDayTimeline, liveView, type LiveView } from '@/lib/gps';
import { scopedEmployeeIds } from '@/lib/rbac';
import { fmtTime, relativeTime, todayISO } from '@/lib/time';
import { cn, initials } from '@/lib/utils';
import { Badge, StatusBadge } from '@/components/ui';
import { toast } from '@/store/toast';
import { todaysPlan, useMobileCtx, useNow } from '../lib';
import { ChipGroup, KV, MButton, MEmpty, MHeader, MList, MRow, MScreen, Sheet, SimTag } from '../ui';

const STATUS_COLOR: Record<string, string> = { LIVE: '#059669', STALE: '#d97706', OFFLINE: '#dc2626', NOT_TRACKING: '#94a3b8' };
type Filter = 'all' | 'LIVE' | 'STALE' | 'OFFLINE' | 'absent';

export function TeamScreen() {
  const { ws, me, perms, term } = useMobileCtx();
  const navigate = useNavigate();
  const nowD = useNow(10000);
  const today = todayISO();
  const [filter, setFilter] = useState<Filter>('all');
  const [sel, setSel] = useState<string | null>(null);
  const rows = useMemo(() => {
    const ids = scopedEmployeeIds(ws, me.id);
    return ws.employees
      .filter((e) => ids.has(e.id) && e.id !== me.id && e.status === 'ACTIVE' && e.workMode !== 'OFFICE')
      .map((e) => {
        const l = ws.live.find((x) => x.employeeId === e.id);
        const lv: LiveView | undefined = l ? liveView(l, nowD) : undefined;
        const att = ws.attendance.find((a) => a.employeeId === e.id && a.date === today);
        const { stops } = todaysPlan(ws, e.id, today);
        return { e, lv, att, stops, visited: stops.filter((s) => s.status === 'VISITED').length, status: (lv?.displayStatus ?? 'NOT_TRACKING') as string };
      })
      .sort((a, b) => a.e.fullName.localeCompare(b.e.fullName));
  }, [ws, me.id, nowD, today]);

  if (!perms.has('gps.live.view')) return <MScreen header={<MHeader title="My team" back />}><MEmpty icon={Users} title="Not available for your role" text="Team live view needs the live-location permission." /></MScreen>;

  const count = (f: Filter) => rows.filter((r) => (f === 'absent' ? !r.att?.checkIn : r.status === f)).length;
  const list = filter === 'all' ? rows : rows.filter((r) => (filter === 'absent' ? !r.att?.checkIn : r.status === filter));
  const markers: MapMarker[] = list.filter((r) => r.lv && r.status !== 'NOT_TRACKING').map((r) => ({ id: r.e.id, pos: { lat: r.lv!.lat, lng: r.lv!.lng }, kind: 'person', text: initials(r.e.fullName), color: STATUS_COLOR[r.status], pulse: r.status === 'LIVE', label: r.e.fullName.split(' ')[0], onClick: () => setSel(r.e.id) }));
  const s = rows.find((r) => r.e.id === sel);

  return (
    <MScreen header={<MHeader title="My team" subtitle={`${rows.length} people in your scope · refreshed ${fmtTime(nowD.toISOString())}`} back right={<SimTag>Simulated feed</SimTag>} />}>
      <SimulatedMap height={200} compact seed={`team-${me.id}`} markers={markers} showLabels />
      <div className="border-b border-line bg-surface px-4 py-2.5">
        <ChipGroup
          value={filter}
          onChange={setFilter}
          options={[
            { key: 'all', label: 'All', count: rows.length },
            { key: 'LIVE', label: 'Live', count: count('LIVE') },
            { key: 'STALE', label: 'Stale', count: count('STALE') },
            { key: 'OFFLINE', label: 'Offline', count: count('OFFLINE') },
            { key: 'absent', label: 'Not checked in', count: count('absent') },
          ]}
        />
      </div>
      {list.length === 0 ? (
        <MEmpty icon={Users} title="Nobody in this filter" />
      ) : (
        <div className="px-4 py-3">
          <MList>
            {list.map((r) => (
              <MRow
                key={r.e.id}
                onClick={() => setSel(r.e.id)}
                left={
                  <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[13px] font-semibold text-ink-2">
                    {initials(r.e.fullName)}
                    <i className="absolute -right-0.5 -bottom-0.5 h-3.5 w-3.5 rounded-full border-2 border-white" style={{ background: STATUS_COLOR[r.status] }} />
                  </span>
                }
                title={r.e.fullName}
                subtitle={r.lv && r.status !== 'NOT_TRACKING' ? `${r.lv.activity} · ${relativeTime(r.lv.lastPingAt, nowD)}` : r.att?.checkOut ? 'Checked out' : r.att?.checkIn ? 'Checked in · no recent fix' : 'Not checked in'}
                meta={
                  <div className="flex items-center gap-2 text-[12px] text-ink-3">
                    <span>
                      {r.visited}/{r.stops.length} {term.visits.toLowerCase()}
                    </span>
                    {r.lv && (
                      <span className={cn('flex items-center gap-0.5', r.lv.battery < 20 && 'text-red-700')}>
                        <Battery size={12} /> {r.lv.battery}%
                      </span>
                    )}
                    {r.lv?.mockDetected && <Badge tone="red">mock GPS</Badge>}
                    {r.att?.status === 'LATE' && <Badge tone="amber">late</Badge>}
                  </div>
                }
                right={<StatusBadge status={r.status} />}
              />
            ))}
          </MList>
        </div>
      )}

      <Sheet open={!!s} onClose={() => setSel(null)} title={s?.e.fullName ?? ''} tall>
        {s && <MemberDetail row={s} onAssign={() => navigate('/m/tasks')} />}
      </Sheet>
    </MScreen>
  );
}

function MemberDetail({ row, onAssign }: { row: { e: { id: string; fullName: string; designation: string; mobile: string }; lv?: LiveView; att?: { status: string; checkIn?: { at: string }; checkOut?: { at: string } }; stops: { id: string; customerId: string; sequence: number; status: string }[]; visited: number; status: string }; onAssign: () => void }) {
  const { ws, term } = useMobileCtx();
  const today = todayISO();
  const tl = buildDayTimeline(ws, row.e.id, today);
  const cust = (id: string) => ws.customers.find((c) => c.id === id);
  return (
    <div className="space-y-3">
      <div className="text-[13px] text-ink-3">{row.e.designation}</div>
      <div className="grid grid-cols-2 gap-2">
        <MButton variant="secondary" icon={Phone} onClick={() => toast.info('Calling (simulated)', `${row.e.fullName} · ${row.e.mobile}`)}>
          Call
        </MButton>
        <MButton variant="secondary" icon={MessageSquare} onClick={() => toast.info('Message (simulated)', `Opening chat with ${row.e.fullName}`)}>
          Message
        </MButton>
      </div>
      <div className="rounded-xl border border-line px-3">
        <KV label="Tracking" value={<StatusBadge status={row.status} />} />
        <KV label="Last fix" value={row.lv ? `${relativeTime(row.lv.lastPingAt)} · ±${row.lv.accuracyM} m` : '—'} />
        <KV label="Attendance" value={row.att ? <StatusBadge status={row.att.status} /> : 'Not checked in'} />
        <KV label="Check-in" value={row.att?.checkIn ? fmtTime(row.att.checkIn.at) : '—'} />
        <KV label="Distance today" value={`${tl.filteredKm.toFixed(1)} km`} />
        <KV label="Battery" value={row.lv ? `${row.lv.battery}%` : '—'} />
      </div>
      {row.stops.length > 0 && (
        <MList>
          {row.stops.map((st) => (
            <MRow key={st.id} title={`${st.sequence}. ${cust(st.customerId)?.name ?? ''}`} subtitle={cust(st.customerId)?.city} right={<StatusBadge status={st.status} />} />
          ))}
        </MList>
      )}
      {row.stops.length === 0 && <p className="text-[13px] text-ink-3">No {term.beatPlan.toLowerCase()} for today.</p>}
      <MButton variant="ghost" onClick={onAssign}>
        Assign a {term.task.toLowerCase()}
      </MButton>
    </div>
  );
}
