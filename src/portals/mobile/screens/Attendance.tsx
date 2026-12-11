/* Attendance: selfie + GPS geofence verified check-in/out, shift indicators, leave and missed-punch corrections. */
import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarDays, Camera, CheckCircle2, Clock, Crosshair, History, LogIn, LogOut, MapPin, RefreshCw, ScanFace, ShieldCheck, UserRound } from 'lucide-react';
import type { AttendanceCorrection, LeaveRequest, LatLng } from '@/types';
import { cn, uid } from '@/lib/utils';
import { addDays, daysBetween, dateRange, dayOfWeek, fmtDate, fmtDuration, fmtTime, fmtWeekday, nowISO, todayISO, atTime } from '@/lib/time';
import { distanceM, fmtDistance } from '@/lib/geo';
import { createApproval } from '@/lib/approvals';
import { Badge, StatusBadge } from '@/components/ui';
import { SimulatedMap } from '@/components/domain/SimulatedMap';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { mobileActor, perform } from '../actions';
import { mobile, useMobile } from '../store';
import { simulatedFix, todaysPlan, useMobileCtx, useNow } from '../lib';
import { ChipGroup, KV, MButton, MCard, MEmpty, MField, MHeader, MInput, MList, MRow, MScreen, MSection, MSelect, MSwitchRow, MTextarea, Sheet, SimTag } from '../ui';

export function AttendanceScreen() {
  const { ws, me, policy, perms, term } = useMobileCtx();
  const nowD = useNow(15000);
  const today = todayISO();
  const offline = useMobile((s) => s.offline);
  const sim = useMobile((s) => s.simPosition);
  const mock = useMobile((s) => s.mockLocation);
  const [tab, setTab] = useState<'today' | 'history' | 'leave'>('today');
  const [salt, setSalt] = useState(0);
  const [selfie, setSelfie] = useState<string | null>(null);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [corr, setCorr] = useState<string | null>(null);
  const pol = policy.attendance;
  const shift = ws.shifts.find((s) => s.id === me.shiftId) ?? ws.shifts[0];
  const rec = ws.attendance.find((a) => a.employeeId === me.id && a.date === today);
  const dir: 'IN' | 'OUT' | null = !rec?.checkIn ? 'IN' : !rec.checkOut ? 'OUT' : null;
  const holiday = ws.holidays.find((h) => h.date === today);
  const weeklyOff = shift?.weeklyOffs.includes(dayOfWeek(today));
  const onLeave = ws.leaves.find((l) => l.employeeId === me.id && l.status === 'APPROVED' && l.from <= today && l.to >= today);

  /* geofence anchor per policy */
  const anchor = useMemo((): { name: string; pos: LatLng; kind: 'office' | 'customer' } | null => {
    if (pol.geofenceAnchor === 'FIRST_CUSTOMER') {
      const first = todaysPlan(ws, me.id, today).stops[0];
      const c = first && ws.customers.find((x) => x.id === first.customerId);
      if (c) return { name: `${c.name} (first ${term.customer.toLowerCase()})`, pos: c.location, kind: 'customer' };
    }
    const office = ws.officeLocations[0];
    return office ? { name: office.name, pos: office.location, kind: 'office' } : null;
  }, [pol.geofenceAnchor, ws, me.id, today, term.customer]);
  const radius = pol.geofenceRadiusM;
  const fix = simulatedFix(ws, me.id, sim, anchor?.pos, radius, `att:${salt}`);
  const dist = anchor ? Math.round(distanceM(fix.pos, anchor.pos)) : undefined;
  const geofenceOk = !anchor || (dist ?? 0) <= radius;

  let blocker: string | null = null;
  if (!perms.has('att.record.mark')) blocker = 'Your role does not mark attendance on the app.';
  else if (dir === 'IN' && pol.geofenceRequired && !geofenceOk) blocker = `Check-in must be within ${radius} m of ${anchor?.name}. You are ${fmtDistance(dist)} away.`;
  else if (mock && policy.gps.mockLocationAction === 'BLOCK') blocker = 'A mock-location app is active — punches are blocked by policy.';
  else if (offline && !pol.offlineAllowed) blocker = 'Offline punches are disabled by your organization. Connect to the internet to punch.';
  else if (dir === 'IN' && pol.selfieRequired && !selfie) blocker = 'Capture a selfie to check in.';

  const punch = () => {
    if (!dir) return;
    const ok = perform(
      { kind: 'PUNCH', employeeId: me.id, dir, date: today, recordId: rec?.id ?? uid('att'), at: nowISO(), location: fix.pos, selfie: !!selfie, geofenceOk, distanceM: dist, mockDetected: mock, offline },
      { successMessage: dir === 'IN' ? 'Checked in — have a good day' : 'Checked out' },
    );
    if (ok) setSelfie(null);
  };

  const last7 = dateRange(addDays(today, -6), today)
    .reverse()
    .map((d) => ({ d, r: ws.attendance.find((a) => a.employeeId === me.id && a.date === d) }));
  const correctable = last7.filter(({ d, r }) => d !== today && daysBetween(d, today) <= pol.correctionWindowDays && r && (r.status === 'MISSED_PUNCH' || (r.checkIn && !r.checkOut)) && !ws.corrections.some((c) => c.employeeId === me.id && c.date === d && c.status === 'PENDING'));
  const myLeaves = ws.leaves.filter((l) => l.employeeId === me.id).sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));
  const myCorrections = ws.corrections.filter((c) => c.employeeId === me.id).sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));

  return (
    <MScreen header={<MHeader title="Attendance" subtitle={`${shift?.name ?? 'Shift'} · ${shift?.start}–${shift?.end} · grace ${shift?.graceMin ?? pol.lateGraceMin} min`} back />}>
      <div className="border-b border-line bg-surface px-4 py-2.5">
        <ChipGroup
          value={tab}
          onChange={setTab}
          options={[
            { key: 'today', label: 'Today' },
            { key: 'history', label: 'History' },
            { key: 'leave', label: 'Leave', count: myLeaves.filter((l) => l.status === 'PENDING').length || undefined },
          ]}
        />
      </div>

      {tab === 'today' && (
        <div className="space-y-3 px-4 py-4">
          <MCard>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[12.5px] text-ink-3">{fmtWeekday(today)}</div>
                <div className="text-[28px] leading-9 font-semibold tabular">{nowD.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
              </div>
              {rec ? <StatusBadge status={rec.status} /> : <Badge tone="neutral">Not checked in</Badge>}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Stat label="Check-in" value={rec?.checkIn ? fmtTime(rec.checkIn.at) : '—'} />
              <Stat label="Check-out" value={rec?.checkOut ? fmtTime(rec.checkOut.at) : '—'} />
              <Stat label="Worked" value={rec?.workMinutes ? fmtDuration(rec.workMinutes) : rec?.checkIn && !rec.checkOut ? fmtDuration(Math.max(0, Math.round((nowD.getTime() - new Date(rec.checkIn.at).getTime()) / 60000))) : '—'} />
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {rec?.lateMinutes ? <Badge tone="amber">Late by {rec.lateMinutes} min</Badge> : null}
              {rec?.earlyMinutes ? <Badge tone="amber">Left {rec.earlyMinutes} min early</Badge> : null}
              {rec?.status === 'HALF_DAY' && <Badge tone="amber">Half day (&lt; {pol.fullDayMinHours} h)</Badge>}
              {rec?.checkIn?.offline && <Badge tone="neutral">Punched offline</Badge>}
              {rec?.checkIn && !rec.checkIn.geofenceOk && <Badge tone="amber">Outside geofence</Badge>}
              {rec?.checkIn?.mockDetected && <Badge tone="red">Mock location</Badge>}
              {rec?.checkIn?.selfie && <Badge tone="green">Selfie verified</Badge>}
            </div>
            {(holiday || weeklyOff || onLeave) && (
              <div className="mt-3 rounded-lg bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900">
                {onLeave ? `You are on approved leave today.` : holiday ? `Today is a holiday: ${holiday.name}.` : 'Today is your weekly off.'} Punches will be recorded as extra working time.
              </div>
            )}
          </MCard>

          {dir ? (
            <>
              {dir === 'IN' && pol.selfieRequired && (
                <MCard>
                  <div className="mb-2 flex items-center justify-between">
                    <div className="flex items-center gap-2 text-[14px] font-semibold">
                      <ScanFace size={18} /> Selfie verification
                    </div>
                    <SimTag>Simulated camera</SimTag>
                  </div>
                  {selfie ? (
                    <div className="flex items-center gap-3">
                      <SelfieTile at={selfie} />
                      <div className="min-w-0 flex-1 text-[13px]">
                        <div className="flex items-center gap-1 font-medium text-emerald-700">
                          <CheckCircle2 size={15} /> Face detected · liveness passed
                        </div>
                        <div className="text-ink-3">Captured {fmtTime(selfie)} with GPS watermark</div>
                        <button type="button" onClick={() => setSelfie(null)} className="mt-1 h-9 text-[13px] font-medium text-brand-700">
                          Retake
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setSelfie(nowISO())} className="flex h-32 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong bg-slate-50 text-ink-3 active:bg-slate-100">
                      <Camera size={28} />
                      <span className="text-[14px] font-medium">Tap to take selfie</span>
                    </button>
                  )}
                </MCard>
              )}

              <MCard className={cn(!geofenceOk && 'border-amber-300')}>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[14px] font-semibold">
                    <MapPin size={18} /> Location check
                  </div>
                  <button type="button" onClick={() => setSalt((n) => n + 1)} className="flex h-9 items-center gap-1 text-[13px] font-medium text-brand-700">
                    <RefreshCw size={14} /> Refresh
                  </button>
                </div>
                {anchor && (
                  <SimulatedMap
                    height={150}
                    compact
                    seed={`att-${me.id}`}
                    markers={[
                      { id: 'a', pos: anchor.pos, kind: anchor.kind, color: '#1d4ed8', label: anchor.name },
                      { id: 'me', pos: fix.pos, kind: 'person', text: 'ME', color: geofenceOk ? '#059669' : '#d97706', accuracyM: fix.accuracyM, pulse: true },
                    ]}
                    circles={[{ id: 'g', center: anchor.pos, radiusM: radius, color: geofenceOk ? '#059669' : '#d97706', dashed: true }]}
                    fit={[anchor.pos, fix.pos]}
                  />
                )}
                <div className="mt-2 flex items-start gap-2 text-[13px]">
                  {geofenceOk ? <ShieldCheck size={17} className="mt-0.5 shrink-0 text-emerald-600" /> : <AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-600" />}
                  <div>
                    <div className="font-medium">{anchor ? `${fmtDistance(dist)} from ${anchor.name}` : 'No geofence anchor configured'}</div>
                    <div className="text-ink-3">
                      Geofence {radius} m · anchor: {pol.geofenceAnchor === 'OFFICE' ? 'office' : `first ${term.customer.toLowerCase()} of the day`} · {pol.geofenceRequired ? 'required' : 'informational'} · ±{fix.accuracyM} m
                    </div>
                  </div>
                </div>
                {mock && <div className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-800">Mock-location app detected — this punch will be {policy.gps.mockLocationAction === 'BLOCK' ? 'blocked' : 'flagged'}.</div>}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {(['NEAR', 'FAR'] as const).map((p) => (
                    <button key={p} type="button" onClick={() => mobile.set({ simPosition: p })} className={cn('flex h-10 items-center justify-center gap-1.5 rounded-xl border text-[13px] font-medium', sim === p ? 'border-brand-600 bg-brand-50 text-brand-800' : 'border-line-strong text-ink-2')}>
                      <Crosshair size={14} /> {p === 'NEAR' ? 'Demo: inside' : 'Demo: outside'}
                    </button>
                  ))}
                </div>
              </MCard>

              {offline && pol.offlineAllowed && <div className="rounded-xl bg-slate-100 px-3 py-2 text-[12.5px] text-ink-2">You are offline — the punch is stored with its original time and synced later.</div>}
              {blocker && <div className="rounded-xl bg-red-50 px-3 py-2.5 text-[13px] text-red-800">{blocker}</div>}
              <MButton variant={dir === 'IN' ? 'primary' : 'danger'} icon={dir === 'IN' ? LogIn : LogOut} disabled={!!blocker} onClick={punch} className="h-14 text-[16px]">
                {dir === 'IN' ? 'Check in' : 'Check out'}
              </MButton>
              {dir === 'OUT' && ws.visits.some((v) => v.employeeId === me.id && v.status === 'IN_PROGRESS') && <p className="text-center text-[12.5px] text-amber-800">You still have a {term.visit.toLowerCase()} in progress.</p>}
            </>
          ) : (
            <MCard className="border-emerald-200">
              <div className="flex items-center gap-3">
                <CheckCircle2 size={24} className="text-emerald-600" />
                <div className="text-[14px]">Day closed. Worked {fmtDuration(rec?.workMinutes)}. See you tomorrow!</div>
              </div>
            </MCard>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-3 px-4 py-4">
          <MList>
            {last7.map(({ d, r }) => (
              <MRow
                key={d}
                title={fmtWeekday(d)}
                subtitle={r?.checkIn ? `${fmtTime(r.checkIn.at)} – ${r.checkOut ? fmtTime(r.checkOut.at) : 'no check-out'}${r.workMinutes ? ` · ${fmtDuration(r.workMinutes)}` : ''}` : 'No punches'}
                right={<StatusBadge status={r?.status ?? (shift?.weeklyOffs.includes(dayOfWeek(d)) ? 'WEEKLY_OFF' : 'ABSENT')} />}
              />
            ))}
          </MList>
          <MSection title="Missed punches" className="px-0">
            {correctable.length === 0 ? (
              <p className="text-[13px] text-ink-3">Nothing to correct in the last {pol.correctionWindowDays} days.</p>
            ) : (
              <MList>
                {correctable.map(({ d, r }) => (
                  <MRow key={d} title={fmtWeekday(d)} subtitle={r?.checkIn ? `Checked in ${fmtTime(r.checkIn.at)} · check-out missing` : 'Punch missing'} right={<MButton small block={false} variant="secondary" onClick={() => setCorr(d)}>Request fix</MButton>} />
                ))}
              </MList>
            )}
            {myCorrections.length > 0 && (
              <MList className="mt-3">
                {myCorrections.slice(0, 5).map((c) => (
                  <MRow key={c.id} left={<History size={18} className="text-ink-3" />} title={`Correction · ${fmtDate(c.date)}`} subtitle={c.reason} right={<StatusBadge status={c.status} />} />
                ))}
              </MList>
            )}
          </MSection>
        </div>
      )}

      {tab === 'leave' && (
        <div className="space-y-3 px-4 py-4">
          <div className="grid grid-cols-3 gap-2">
            {ws.leaveTypes.slice(0, 6).map((lt) => (
              <div key={lt.code} className="rounded-xl border border-line bg-surface px-2 py-2.5 text-center shadow-card">
                <div className="text-[20px] font-semibold tabular">{me.leaveBalances[lt.code] ?? 0}</div>
                <div className="truncate text-[11.5px] text-ink-3">{lt.name}</div>
              </div>
            ))}
          </div>
          {perms.has('leave.request.create') && (
            <MButton icon={CalendarDays} onClick={() => (offline ? toast.warning('Needs a connection', 'Leave requests need a connection.') : setLeaveOpen(true))}>
              Apply for leave
            </MButton>
          )}
          {myLeaves.length === 0 ? (
            <MEmpty icon={CalendarDays} title="No leave requests yet" />
          ) : (
            <MList>
              {myLeaves.slice(0, 10).map((l) => (
                <MRow key={l.id} title={`${ws.leaveTypes.find((t) => t.code === l.typeCode)?.name ?? l.typeCode} · ${l.days} day${l.days === 1 ? '' : 's'}`} subtitle={`${fmtDate(l.from)}${l.to !== l.from ? ` → ${fmtDate(l.to)}` : ''} · ${l.reason}`} right={<StatusBadge status={l.status} />} />
              ))}
            </MList>
          )}
        </div>
      )}

      <LeaveSheet open={leaveOpen} onClose={() => setLeaveOpen(false)} />
      <CorrectionSheet date={corr} onClose={() => setCorr(null)} />
    </MScreen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-2 py-2">
      <div className="text-[11.5px] text-ink-3">{label}</div>
      <div className="text-[15px] font-semibold tabular">{value}</div>
    </div>
  );
}

function SelfieTile({ at }: { at: string }) {
  return (
    <div className="relative flex h-20 w-20 shrink-0 items-end justify-center overflow-hidden rounded-xl bg-sky-100" title="Simulated selfie">
      <UserRound size={64} className="translate-y-2 text-sky-300" />
      <span className="absolute inset-x-0 bottom-0 bg-black/45 px-1 py-0.5 text-center text-[9px] text-white">{fmtTime(at)} · GPS</span>
    </div>
  );
}

function LeaveSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ws, me } = useMobileCtx();
  const today = todayISO();
  const [typeCode, setType] = useState('');
  const [from, setFrom] = useState(addDays(today, 1));
  const [to, setTo] = useState(addDays(today, 1));
  const [halfDay, setHalfDay] = useState(false);
  const [reason, setReason] = useState('');
  const code = typeCode || ws.leaveTypes[0]?.code || '';
  const days = halfDay ? 0.5 : Math.max(0, daysBetween(from, to) + 1);
  const balance = me.leaveBalances[code] ?? 0;
  const err = !reason.trim() ? 'Give a reason' : to < from ? 'End date is before start date' : days > balance && code !== 'LWP' ? `Only ${balance} day(s) available` : ws.leaves.some((l) => l.employeeId === me.id && ['PENDING', 'APPROVED'].includes(l.status) && l.from <= to && l.to >= from) ? 'Overlaps an existing request' : null;
  const submit = () => {
    if (err) return toast.error('Check the request', err);
    const ok = mutateWs(
      (d) => {
        const lv: LeaveRequest = { id: uid('lv'), employeeId: me.id, typeCode: code, from, to: halfDay ? from : to, days, halfDay, reason: reason.trim(), status: 'PENDING', appliedAt: nowISO() };
        d.leaves.unshift(lv);
        const req = createApproval(d, { type: 'LEAVE', refId: lv.id, title: `${days} day(s) ${ws.leaveTypes.find((t) => t.code === code)?.name ?? code}`, summary: `${from} → ${lv.to} · ${lv.reason} · from mobile`, requesterId: me.id, context: { days, leaveType: code } });
        lv.approvalRequestId = req.id;
      },
      { actor: mobileActor(ws, me.id), audit: { module: 'Leave (mobile)', action: 'leave.requested', target: `${code} ${from}→${to}` } },
    );
    if (ok) {
      toast.success('Leave request submitted', 'Routed to your approver.');
      setReason('');
      onClose();
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Apply for leave" tall footer={<MButton onClick={submit}>Submit request</MButton>}>
      <div className="space-y-3">
        <MField label="Leave type" required hint={`Balance: ${balance} day(s)`}>
          <MSelect value={code} onChange={(e) => setType(e.target.value)} options={ws.leaveTypes.map((t) => ({ value: t.code, label: t.name }))} />
        </MField>
        <div className="grid grid-cols-2 gap-2">
          <MField label="From" required>
            <MInput type="date" value={from} min={today} onChange={(e) => setFrom(e.target.value)} />
          </MField>
          <MField label="To" required>
            <MInput type="date" value={halfDay ? from : to} min={from} disabled={halfDay} onChange={(e) => setTo(e.target.value)} />
          </MField>
        </div>
        <div className="overflow-hidden rounded-xl border border-line">
          <MSwitchRow checked={halfDay} onChange={setHalfDay} label="Half day" />
        </div>
        <MField label="Reason" required>
          <MTextarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
        </MField>
        <KV label="Days requested" value={days} />
        {err && reason && <p className="text-[12.5px] text-red-600">{err}</p>}
      </div>
    </Sheet>
  );
}

function CorrectionSheet({ date, onClose }: { date: string | null; onClose: () => void }) {
  const { ws, me } = useMobileCtx();
  const offline = useMobile((s) => s.offline);
  const rec = date ? ws.attendance.find((a) => a.employeeId === me.id && a.date === date) : undefined;
  const shift = ws.shifts.find((s) => s.id === me.shiftId) ?? ws.shifts[0];
  const [inT, setIn] = useState('');
  const [outT, setOut] = useState('');
  const [reason, setReason] = useState('');
  if (!date) return null;
  const needIn = !rec?.checkIn;
  const inVal = inT || shift?.start || '09:30';
  const outVal = outT || shift?.end || '18:30';
  const submit = () => {
    if (offline) return toast.warning('Needs a connection', 'Correction requests need a connection.');
    if (!reason.trim()) return toast.error('Reason required');
    const ok = mutateWs(
      (d) => {
        const c: AttendanceCorrection = { id: uid('cor'), employeeId: me.id, date, punchType: needIn ? 'BOTH' : 'CHECK_OUT', requestedIn: needIn ? atTime(date, inVal) : undefined, requestedOut: atTime(date, outVal), reason: reason.trim(), status: 'PENDING', appliedAt: nowISO() };
        d.corrections.unshift(c);
        const req = createApproval(d, { type: 'ATTENDANCE_CORRECTION', refId: c.id, title: `Missed ${needIn ? 'punches' : 'check-out'} on ${date}`, summary: `${c.reason} · from mobile`, requesterId: me.id, context: { daysAgo: daysBetween(date, todayISO()) } });
        c.approvalRequestId = req.id;
      },
      { actor: mobileActor(ws, me.id), audit: { module: 'Attendance (mobile)', action: 'attendance.correction_requested', target: date } },
    );
    if (ok) {
      toast.success('Correction requested', 'Your approver has been notified.');
      setReason('');
      onClose();
    }
  };
  return (
    <Sheet open={!!date} onClose={onClose} title={`Fix punches · ${fmtDate(date)}`} footer={<MButton onClick={submit}>Submit correction</MButton>}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <MField label="Check-in">{needIn ? <MInput type="time" value={inVal} onChange={(e) => setIn(e.target.value)} /> : <div className="flex h-12 items-center text-[15px]"><Clock size={15} className="mr-1.5 text-ink-3" />{fmtTime(rec?.checkIn?.at)}</div>}</MField>
          <MField label="Check-out" required>
            <MInput type="time" value={outVal} onChange={(e) => setOut(e.target.value)} />
          </MField>
        </div>
        <MField label="Reason" required>
          <MTextarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. Phone battery died at the last outlet" />
        </MField>
      </div>
    </Sheet>
  );
}
