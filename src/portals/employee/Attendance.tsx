import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { CalendarCheck, Clock3, FilePenLine, GitBranch, LogIn, LogOut, ShieldAlert, Smartphone } from 'lucide-react';
import type { AttendanceCorrection, AttendancePunch } from '@/types';
import { resolvePolicy } from '@/lib/policy';
import { addDays, dateRange, daysBetween, fmtDate, fmtDuration, fmtShortDate, fmtTime, fmtWeekday, minutesBetween, nowISO, startOfMonth, todayISO } from '@/lib/time';
import { fmtDistance } from '@/lib/geo';
import { useMe, usePerms, useWorkspace, useWriteBlock } from '@/hooks';
import { ApprovalRoute } from '@/components/domain/Common';
import {
  Badge, Button, Callout, DataTable, Dialog, Drawer, EmptyState, Field, Input, KeyValue, PageHeader, Panel, Segmented, Select, StatCard, StatusBadge, Textarea, type Column,
} from '@/components/ui';
import { AttendanceCalendar } from '@/features/ops/AttendanceCalendar';
import { PunchDialog } from '@/features/ops/PunchDialog';
import { requestCorrection } from '@/features/ops/actions';
import { ATT_COLOR, ATT_LABEL, attendanceOn, bucketOf } from '@/features/ops/helpers';

type PunchType = 'CHECK_IN' | 'CHECK_OUT' | 'BOTH';
const PUNCH_LABEL: Record<PunchType, string> = { CHECK_IN: 'Check-in', CHECK_OUT: 'Check-out', BOTH: 'Both punches' };

export default function AttendancePage() {
  const ws = useWorkspace();
  const me = useMe();
  const perms = usePerms();
  const block = useWriteBlock();
  const today = todayISO();
  const pol = resolvePolicy(ws, me.id).effective.attendance;
  const shift = ws.shifts.find((s) => s.id === me.shiftId) ?? ws.shifts[0];
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState(startOfMonth(today));
  const [selected, setSelected] = useState(today);
  const [punch, setPunch] = useState<'IN' | 'OUT' | null>(null);
  const [corrFor, setCorrFor] = useState<string | null>(null);

  const myCorrections = ws.corrections.filter((c) => c.employeeId === me.id);
  const corrDrawer = myCorrections.find((c) => c.id === params.get('id'));
  const rec = attendanceOn(ws, me.id, today);
  const bucket = bucketOf(ws, me, today);
  const canMark = perms.has('att.record.mark');
  const canCorrect = perms.has('att.correction.request');

  const monthStats = useMemo(() => {
    const days = dateRange(startOfMonth(today), today);
    const recs = ws.attendance.filter((a) => a.employeeId === me.id && a.date >= days[0] && a.date <= today);
    const buckets = days.map((d) => bucketOf(ws, me, d));
    const worked = recs.reduce((s, r) => s + (r.workMinutes ?? 0), 0);
    const ins = recs.filter((r) => r.checkIn).map((r) => minutesBetween(`${r.date}T00:00:00`, r.checkIn!.at));
    const avgIn = ins.length ? Math.round(ins.reduce((s, x) => s + x, 0) / ins.length) : null;
    return {
      present: buckets.filter((x) => x === 'PRESENT' || x === 'LATE' || x === 'HALF_DAY').length,
      late: buckets.filter((x) => x === 'LATE').length,
      half: buckets.filter((x) => x === 'HALF_DAY').length,
      absent: buckets.filter((x) => x === 'ABSENT' || x === 'MISSED_PUNCH').length,
      leave: buckets.filter((x) => x === 'ON_LEAVE').length,
      worked,
      avgIn: avgIn === null ? '—' : `${String(Math.floor(avgIn / 60)).padStart(2, '0')}:${String(avgIn % 60).padStart(2, '0')}`,
    };
  }, [ws, me, today]);

  const selRec = attendanceOn(ws, me.id, selected);
  const selBucket = bucketOf(ws, me, selected);
  const selAge = daysBetween(selected, today);
  const selPending = myCorrections.find((c) => c.date === selected && c.status === 'PENDING');
  const missingPunch = !selRec?.checkIn || !selRec?.checkOut || selBucket === 'MISSED_PUNCH' || selBucket === 'ABSENT' || selBucket === 'NOT_MARKED';
  const inWindow = selAge >= 0 && selAge <= pol.correctionWindowDays;
  const correctable = canCorrect && inWindow && !selPending && missingPunch && selBucket !== 'WEEKLY_OFF' && selBucket !== 'HOLIDAY' && selBucket !== 'ON_LEAVE';

  const openCorrection = (id: string) => setParams({ id }, { replace: true });

  const cols: Column<AttendanceCorrection>[] = [
    { key: 'date', header: 'Date', cell: (c) => <span className="whitespace-nowrap">{fmtShortDate(c.date)}</span>, sortValue: (c) => c.date },
    { key: 'type', header: 'Missed', cell: (c) => PUNCH_LABEL[c.punchType], sortValue: (c) => c.punchType },
    { key: 'req', header: 'Requested', cell: (c) => [c.requestedIn && `In ${fmtTime(c.requestedIn)}`, c.requestedOut && `Out ${fmtTime(c.requestedOut)}`].filter(Boolean).join(' · ') || '—', sortable: false, hideBelow: 'md' },
    { key: 'reason', header: 'Reason', cell: (c) => <span className="line-clamp-1 max-w-[240px] text-ink-3">{c.reason}</span>, sortable: false, hideBelow: 'lg' },
    { key: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} />, sortValue: (c) => c.status },
  ];

  const workedLabel = rec?.workMinutes ? fmtDuration(rec.workMinutes) : rec?.checkIn && !rec.checkOut ? `${fmtDuration(minutesBetween(rec.checkIn.at, nowISO()))} so far` : '—';

  return (
    <>
      <PageHeader
        icon={CalendarCheck}
        title="My attendance"
        description={`${shift ? `${shift.name} · ${shift.start}–${shift.end}` : 'No shift assigned'} · late after ${shift?.graceMin ?? pol.lateGraceMin} min grace`}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="space-y-4">
          <Panel
            title="Today"
            description={fmtDate(today)}
            bodyClassName="p-4"
            actions={
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs font-medium">
                <span className="size-2 rounded-full" style={{ background: ATT_COLOR[bucket] }} />
                {ATT_LABEL[bucket]}
              </span>
            }
          >
            <div className="grid grid-cols-2 gap-3">
              <PunchBox label="Check-in" punch={rec?.checkIn} extra={rec?.lateMinutes ? <Badge tone="amber">{rec.lateMinutes} min late</Badge> : null} />
              <PunchBox label="Check-out" punch={rec?.checkOut} extra={rec?.earlyMinutes ? <Badge tone="amber">{fmtDuration(rec.earlyMinutes)} early</Badge> : null} />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-ink-3">
              <span>
                Worked: <b className="tabular text-ink">{workedLabel}</b>
              </span>
              <span>
                Full day ≥ {pol.fullDayMinHours} h · half day ≥ {pol.halfDayMinHours} h
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button icon={LogIn} disabled={!canMark || Boolean(rec?.checkIn) || Boolean(block)} title={!canMark ? 'Requires att.record.mark' : (block ?? undefined)} onClick={() => setPunch('IN')}>
                Check in
              </Button>
              <Button variant="secondary" icon={LogOut} disabled={!canMark || !rec?.checkIn || Boolean(rec?.checkOut) || Boolean(block)} title={!canMark ? 'Requires att.record.mark' : (block ?? undefined)} onClick={() => setPunch('OUT')}>
                Check out
              </Button>
            </div>
            <p className="mt-3 flex items-start gap-1.5 text-[11px] text-ink-3">
              <Smartphone size={13} className="mt-px shrink-0" /> The mobile app is the primary channel for punches. Web check-in uses simulated selfie, GPS and geofence verification.
            </p>
          </Panel>
          <div className="grid grid-cols-2 gap-3">
            <StatCard label="Present days (MTD)" value={monthStats.present} hint={`${monthStats.late} late · ${monthStats.half} half day`} />
            <StatCard label="Absent / missed" value={monthStats.absent} hint={`${monthStats.leave} on leave`} />
            <StatCard label="Hours worked" value={fmtDuration(monthStats.worked)} hint="Month to date" />
            <StatCard label="Avg. check-in" value={monthStats.avgIn} hint={shift ? `Shift starts ${shift.start}` : undefined} />
          </div>
        </div>
        <div className="min-w-0 space-y-4">
          <Panel title="Attendance calendar" description="Select a day to see its punches or request a correction." bodyClassName="p-4">
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_260px]">
              <AttendanceCalendar employee={me} month={month} onMonthChange={setMonth} selected={selected} onSelect={setSelected} />
              <div className="min-w-0 rounded-lg border border-line p-3">
                <div className="text-[13px] font-semibold">{fmtWeekday(selected)}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
                  <span className="size-2 rounded-full" style={{ background: ATT_COLOR[selBucket] }} /> {ATT_LABEL[selBucket]}
                </div>
                {selRec ? (
                  <div className="mt-3 space-y-2 text-xs">
                    <DayPunch label="In" punch={selRec.checkIn} />
                    <DayPunch label="Out" punch={selRec.checkOut} auto={selRec.autoCheckout} />
                    {selRec.workMinutes ? <div className="text-ink-3">Worked {fmtDuration(selRec.workMinutes)}</div> : null}
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-ink-3">{selected > today ? 'Upcoming day.' : 'No punches recorded.'}</p>
                )}
                {selPending && (
                  <Callout tone="info" className="mt-3" icon={Clock3}>
                    Correction pending approval.{' '}
                    <button type="button" className="font-medium text-brand-700 underline" onClick={() => openCorrection(selPending.id)}>
                      View route
                    </button>
                  </Callout>
                )}
                {correctable && (
                  <Button size="sm" variant="secondary" icon={FilePenLine} className="mt-3 w-full" disabled={Boolean(block)} onClick={() => setCorrFor(selected)}>
                    Request correction
                  </Button>
                )}
                {canCorrect && !selPending && missingPunch && selected <= today && !inWindow && (
                  <p className="mt-3 text-[11px] text-ink-4">Outside the {pol.correctionWindowDays}-day correction window.</p>
                )}
              </div>
            </div>
          </Panel>
          <Panel
            title="My correction requests"
            description={`Missed-punch corrections can be requested up to ${pol.correctionWindowDays} days back and are routed for approval.`}
            actions={
              canCorrect ? (
                <Button size="sm" variant="secondary" icon={FilePenLine} disabled={Boolean(block)} onClick={() => setCorrFor(addDays(today, -1))}>
                  New request
                </Button>
              ) : undefined
            }
          >
            <DataTable
              rows={myCorrections}
              columns={cols}
              rowKey={(c) => c.id}
              onRowClick={(c) => openCorrection(c.id)}
              pageSize={6}
              dense
              initialSort={{ key: 'date', dir: 'desc' }}
              empty={<EmptyState compact icon={FilePenLine} title="No correction requests" description="If you forget to punch, request a correction from the calendar." />}
            />
          </Panel>
        </div>
      </div>

      <PunchDialog open={punch !== null} kind={punch ?? 'IN'} onClose={() => setPunch(null)} />
      {corrFor && <CorrectionDialog key={corrFor} date={corrFor} onClose={() => setCorrFor(null)} />}
      <Drawer open={Boolean(corrDrawer)} onClose={() => setParams({}, { replace: true })} title={corrDrawer ? `Correction · ${fmtDate(corrDrawer.date)}` : ''} width="md">
        {corrDrawer && <CorrectionDetail c={corrDrawer} />}
      </Drawer>
    </>
  );
}

function PunchBox({ label, punch, extra }: { label: string; punch?: AttendancePunch; extra?: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-line p-3">
      <div className="text-[11px] font-medium tracking-wide text-ink-3 uppercase">{label}</div>
      <div className="tabular mt-1 text-lg font-semibold">{punch ? fmtTime(punch.at) : '—'}</div>
      {punch && (
        <div className="mt-1 flex flex-wrap gap-1">
          <Badge tone="neutral">{punch.source}</Badge>
          {!punch.geofenceOk && <Badge tone="amber">Outside fence</Badge>}
          {punch.mockDetected && <Badge tone="red">Mock</Badge>}
        </div>
      )}
      {extra && <div className="mt-1">{extra}</div>}
    </div>
  );
}

function DayPunch({ label, punch, auto }: { label: string; punch?: AttendancePunch; auto?: boolean }) {
  if (!punch)
    return (
      <div className="flex items-center justify-between">
        <span className="text-ink-3">{label}</span>
        <span className="text-red-600">Missing</span>
      </div>
    );
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-ink-3">{label}</span>
      <span className="flex flex-wrap items-center justify-end gap-1">
        <b className="tabular">{fmtTime(punch.at)}</b>
        <Badge tone="neutral">{auto ? 'AUTO' : punch.source}</Badge>
        {punch.distanceM !== undefined && <span className="text-ink-4">{fmtDistance(punch.distanceM)}</span>}
        {!punch.geofenceOk && <ShieldAlert size={13} className="text-amber-600" aria-label="Outside geofence" />}
      </span>
    </div>
  );
}

/** Missed-punch correction request → AttendanceCorrection record + ATTENDANCE_CORRECTION approval. */
function CorrectionDialog({ date, onClose }: { date: string; onClose: () => void }) {
  const ws = useWorkspace();
  const me = useMe();
  const today = todayISO();
  const pol = resolvePolicy(ws, me.id).effective.attendance;
  const shift = ws.shifts.find((s) => s.id === me.shiftId) ?? ws.shifts[0];
  const missing = (d: string): PunchType => {
    const r = attendanceOn(ws, me.id, d);
    return r?.checkIn && !r.checkOut ? 'CHECK_OUT' : !r?.checkIn && r?.checkOut ? 'CHECK_IN' : 'BOTH';
  };
  const [form, setForm] = useState(() => ({ date, punchType: missing(date), inTime: shift?.start ?? '09:30', outTime: shift?.end ?? '18:30', reason: '' }));
  const [error, setError] = useState<string | null>(null);

  const options = dateRange(addDays(today, -pol.correctionWindowDays), today)
    .reverse()
    .map((d) => ({ value: d, label: `${fmtWeekday(d)} · ${ATT_LABEL[bucketOf(ws, me, d)]}` }));

  const submit = () => {
    if (form.reason.trim().length < 5) return setError('Please describe why the punch was missed (min. 5 characters).');
    if (form.punchType !== 'CHECK_OUT' && !form.inTime) return setError('Enter the check-in time.');
    if (form.punchType !== 'CHECK_IN' && !form.outTime) return setError('Enter the check-out time.');
    if (form.punchType === 'BOTH' && form.outTime <= form.inTime) return setError('Check-out must be after check-in.');
    const ok = requestCorrection({
      date: form.date,
      punchType: form.punchType,
      inTime: form.punchType !== 'CHECK_OUT' ? form.inTime : undefined,
      outTime: form.punchType !== 'CHECK_IN' ? form.outTime : undefined,
      reason: form.reason.trim(),
      daysAgo: daysBetween(form.date, today),
    });
    if (ok) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      icon={FilePenLine}
      title="Missed-punch correction"
      description="Your request is routed to your approver by the attendance-correction rule. Approved values replace the missing punches."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit}>Submit for approval</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Date" required hint={`Within the last ${pol.correctionWindowDays} days`}>
          <Select value={form.date} options={options} onChange={(v) => setForm({ ...form, date: v, punchType: missing(v) })} />
        </Field>
        <Field label="Missed punch" required>
          <Segmented
            size="sm"
            value={form.punchType}
            onChange={(v) => setForm({ ...form, punchType: v })}
            options={[
              { key: 'CHECK_IN', label: 'Check-in' },
              { key: 'CHECK_OUT', label: 'Check-out' },
              { key: 'BOTH', label: 'Both' },
            ]}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          {form.punchType !== 'CHECK_OUT' && (
            <Field label="Actual check-in" required>
              <Input type="time" value={form.inTime} onChange={(e) => setForm({ ...form, inTime: e.target.value })} />
            </Field>
          )}
          {form.punchType !== 'CHECK_IN' && (
            <Field label="Actual check-out" required>
              <Input type="time" value={form.outTime} onChange={(e) => setForm({ ...form, outTime: e.target.value })} />
            </Field>
          )}
        </div>
        <Field label="Reason" required error={error}>
          <Textarea rows={3} value={form.reason} placeholder="e.g. Phone battery died at the distributor; left at 18:40" onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

function CorrectionDetail({ c }: { c: AttendanceCorrection }) {
  const ws = useWorkspace();
  const rec = attendanceOn(ws, c.employeeId, c.date);
  const req = ws.approvals.find((a) => a.id === c.approvalRequestId);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <StatusBadge status={c.status} />
        <span className="text-xs text-ink-3">Requested {fmtShortDate(c.appliedAt)}</span>
      </div>
      <KeyValue
        items={[
          { label: 'Missed', value: PUNCH_LABEL[c.punchType] },
          { label: 'Date', value: fmtDate(c.date) },
          { label: 'Recorded in', value: rec?.checkIn ? `${fmtTime(rec.checkIn.at)} · ${rec.checkIn.source}` : 'Missing' },
          { label: 'Requested in', value: c.requestedIn ? fmtTime(c.requestedIn) : '—' },
          { label: 'Recorded out', value: rec?.checkOut ? `${fmtTime(rec.checkOut.at)} · ${rec.checkOut.source}` : 'Missing' },
          { label: 'Requested out', value: c.requestedOut ? fmtTime(c.requestedOut) : '—' },
          { label: 'Reason', value: c.reason, full: true },
        ]}
      />
      {req ? (
        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold">
            <GitBranch size={14} className="text-ink-3" /> Approval route · {req.ruleName}
          </div>
          <ApprovalRoute ws={ws} req={req} />
        </div>
      ) : (
        <Callout tone="neutral">No approval request linked.</Callout>
      )}
      {c.status === 'APPROVED' && <Callout tone="success">Approved — the register shows the corrected punches with source CORRECTION.</Callout>}
    </div>
  );
}
