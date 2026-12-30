import { useMemo, useState } from 'react';
import { t } from '@/i18n';
import { useSearchParams } from 'react-router';
import { CalendarClock, Camera, CircleAlert, Clock, Download, Edit3, MapPin, Plus, ShieldAlert, WifiOff } from 'lucide-react';
import type { AttendanceCorrection, AttendanceRecord, AttendanceStatus, Employee, LeaveRequest, Shift } from '@/types';
import { addDays, dayOfWeek, fmtDate, fmtDateTime, fmtDuration, fmtShortDate, fmtTime, fmtWeekday, todayISO } from '@/lib/time';
import { cn, downloadText, toCsv, uid } from '@/lib/utils';
import { fmtDistance } from '@/lib/geo';
import { usePerms, useTerm, useWorkspace, useWriteBlock } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { ApprovalRoute, PersonCell } from '@/components/domain/Common';
import { SimulatedMap, type MapMarker } from '@/components/domain/SimulatedMap';
import { PhotoTile } from '@/components/domain/DynamicForm';
import { DonutChart, StackBar } from '@/components/charts';
import {
  Badge, Button, Callout, Checkbox, DataTable, Dialog, Drawer, EmptyState, Field, Input, KeyValue, NumberInput, Panel, SearchInput,
  Segmented, Select, StatCard, StatusBadge, Textarea, type Column,
} from '@/components/ui';
import { ApprovalActions } from './ApprovalActions';
import { overrideAttendance } from './actions';
import { ATT_COLOR, ATT_LABEL, ATT_STATUSES, attendanceAnchor, breakdown, bucketOf, teamLabel, territoryLabel, type AttendanceBucket } from './helpers';

const empById = (ws: ReturnType<typeof useWorkspace>, id: string) => ws.employees.find((e) => e.id === id);

/* =====================================================================================
 * Daily summary
 * ===================================================================================== */
export function DailySummary({ employees, date, onDateChange, onOpenRecord }: { employees: Employee[]; date: string; onDateChange: (d: string) => void; onOpenRecord?: (recordId: string) => void }) {
  const ws = useWorkspace();
  const [groupBy, setGroupBy] = useState<'team' | 'territory'>('team');
  const b = useMemo(() => breakdown(ws, employees, date), [ws, employees, date]);
  const working = employees.length - b.WEEKLY_OFF - b.HOLIDAY;
  const presentish = b.PRESENT + b.LATE + b.HALF_DAY + b.MISSED_PUNCH;
  const pctPresent = working > 0 ? Math.round((presentish / working) * 100) : 0;

  const groups = useMemo(() => {
    const map = new Map<string, Employee[]>();
    for (const e of employees) {
      const k = groupBy === 'team' ? teamLabel(ws, e.id) : territoryLabel(ws, e);
      map.set(k, [...(map.get(k) ?? []), e]);
    }
    return [...map.entries()].map(([name, list]) => ({ name, list, b: breakdown(ws, list, date) }));
  }, [ws, employees, date, groupBy]);

  const records = employees.map((e) => ({ e, rec: ws.attendance.find((a) => a.employeeId === e.id && a.date === date) }));
  const late = records.filter((r) => r.rec?.lateMinutes).sort((a, z) => (z.rec!.lateMinutes ?? 0) - (a.rec!.lateMinutes ?? 0));
  const early = records.filter((r) => r.rec?.earlyMinutes || r.rec?.status === 'HALF_DAY');
  const notMarked = employees.filter((e) => bucketOf(ws, e, date) === 'NOT_MARKED');

  const donut = (['PRESENT', 'LATE', 'HALF_DAY', 'MISSED_PUNCH', 'ABSENT', 'ON_LEAVE', 'NOT_MARKED', 'WEEKLY_OFF', 'HOLIDAY'] as AttendanceBucket[]).map((k) => ({ key: k, label: ATT_LABEL[k], value: b[k], color: ATT_COLOR[k] }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" inputSize="sm" value={date} max={todayISO()} min={addDays(todayISO(), -29)} onChange={(e) => e.target.value && onDateChange(e.target.value)} className="max-w-40" aria-label="Summary date" />
        <span className="text-[13px] text-ink-3">{fmtWeekday(date)}{date === todayISO() ? ' · today (live)' : ''}</span>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <StatCard label="Attendance" value={`${pctPresent}%`} hint={`${presentish} of ${working} working`} />
        <StatCard label="Present" value={b.PRESENT} />
        <StatCard label="Late arrivals" value={b.LATE} hint="after shift grace" />
        <StatCard label="Half day" value={b.HALF_DAY} />
        <StatCard label="Absent" value={b.ABSENT} />
        <StatCard label={date === todayISO() ? 'Not checked in yet' : 'Not marked'} value={b.NOT_MARKED} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
        <Panel title="Status breakdown" description={`${employees.length} people in scope`} bodyClassName="p-4">
          <DonutChart data={donut} centerValue={`${pctPresent}%`} centerLabel="attendance" />
        </Panel>
        <Panel
          title={groupBy === 'team' ? 'By team' : 'By territory'}
          actions={<Segmented ariaLabel="Group by" size="sm" value={groupBy} onChange={setGroupBy} options={[{ key: 'team', label: 'Team' }, { key: 'territory', label: 'Territory' }]} />}
        >
          <DataTable
            rows={groups}
            rowKey={(g) => g.name}
            pageSize={10}
            dense
            initialSort={{ key: 'pct', dir: 'asc' }}
            columns={[
              { key: 'name', header: groupBy === 'team' ? 'Team' : 'Territory', cell: (g) => <span className="font-medium whitespace-nowrap">{g.name}</span>, sortValue: (g) => g.name },
              { key: 'n', header: 'People', align: 'right', cell: (g) => g.list.length, sortValue: (g) => g.list.length },
              {
                key: 'mix',
                header: 'Mix',
                sortable: false,
                hideBelow: 'md',
                cell: (g) => <StackBar className="min-w-[120px]" segments={(['PRESENT', 'LATE', 'HALF_DAY', 'MISSED_PUNCH', 'ABSENT', 'ON_LEAVE', 'NOT_MARKED'] as AttendanceBucket[]).map((k) => ({ label: ATT_LABEL[k], value: g.b[k], color: ATT_COLOR[k] }))} />,
              },
              { key: 'p', header: 'Present', align: 'right', cell: (g) => g.b.PRESENT, sortValue: (g) => g.b.PRESENT },
              { key: 'l', header: 'Late', align: 'right', cell: (g) => (g.b.LATE ? <span className="text-amber-700">{g.b.LATE}</span> : 0), sortValue: (g) => g.b.LATE },
              { key: 'h', header: 'Half', align: 'right', cell: (g) => g.b.HALF_DAY, sortValue: (g) => g.b.HALF_DAY, hideBelow: 'lg' },
              { key: 'a', header: 'Absent', align: 'right', cell: (g) => (g.b.ABSENT ? <span className="text-red-700">{g.b.ABSENT}</span> : 0), sortValue: (g) => g.b.ABSENT },
              { key: 'lv', header: 'Leave', align: 'right', cell: (g) => g.b.ON_LEAVE, sortValue: (g) => g.b.ON_LEAVE, hideBelow: 'lg' },
              { key: 'nm', header: 'Not marked', align: 'right', cell: (g) => g.b.NOT_MARKED, sortValue: (g) => g.b.NOT_MARKED, hideBelow: 'lg' },
              {
                key: 'pct',
                header: 'Att. %',
                align: 'right',
                sortValue: (g) => {
                  const w = g.list.length - g.b.WEEKLY_OFF - g.b.HOLIDAY;
                  return w ? (g.b.PRESENT + g.b.LATE + g.b.HALF_DAY + g.b.MISSED_PUNCH) / w : 1;
                },
                cell: (g) => {
                  const w = g.list.length - g.b.WEEKLY_OFF - g.b.HOLIDAY;
                  return w ? `${Math.round(((g.b.PRESENT + g.b.LATE + g.b.HALF_DAY + g.b.MISSED_PUNCH) / w) * 100)}%` : '—';
                },
              },
            ]}
          />
        </Panel>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <MiniList title="Late arrivals" icon={Clock} empty="No late arrivals" items={late.map((r) => ({ id: r.rec!.id, name: r.e.fullName, right: <Badge tone="amber">+{r.rec!.lateMinutes} min · {fmtTime(r.rec!.checkIn?.at)}</Badge> }))} onOpen={onOpenRecord} />
        <MiniList title="Early check-out / half day" icon={CalendarClock} empty="None" items={early.map((r) => ({ id: r.rec!.id, name: r.e.fullName, right: r.rec!.status === 'HALF_DAY' ? <Badge tone="amber">Half day</Badge> : <Badge tone="neutral">−{r.rec!.earlyMinutes} min · {fmtTime(r.rec!.checkOut?.at)}</Badge> }))} onOpen={onOpenRecord} />
        <MiniList title={date === todayISO() ? 'Not checked in yet' : 'Not marked'} icon={CircleAlert} empty="Everyone is accounted for" items={notMarked.map((e) => ({ id: '', name: e.fullName, right: <span className="text-xs text-ink-3">{e.designation}</span> }))} />
      </div>
    </div>
  );
}

function MiniList({ title, icon: Icon, items, empty, onOpen }: { title: string; icon: typeof Clock; items: { id: string; name: string; right: React.ReactNode }[]; empty: string; onOpen?: (id: string) => void }) {
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <Icon size={15} className="text-ink-3" />
          {title}
          <span className="tabular text-xs font-normal text-ink-3">{items.length}</span>
        </span>
      }
      bodyClassName="max-h-64 overflow-y-auto"
    >
      {items.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-ink-3">{empty}</p>
      ) : (
        <ul className="divide-y divide-line">
          {items.map((it, i) => (
            <li key={it.id || i}>
              <button type="button" disabled={!it.id || !onOpen} onClick={() => it.id && onOpen?.(it.id)} className="flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-[13px] enabled:hover:bg-slate-50">
                <span className="truncate">{it.name}</span>
                {it.right}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* =====================================================================================
 * Register (date range)
 * ===================================================================================== */
type Flag = '' | 'late' | 'early' | 'geofence' | 'mock' | 'offline' | 'auto' | 'web';

export function AttendanceRegister({ employeeIds, initialDays = 7 }: { employeeIds: Set<string>; initialDays?: number }) {
  const ws = useWorkspace();
  const [params, setParams] = useSearchParams();
  const [from, setFrom] = useState(addDays(todayISO(), -(initialDays - 1)));
  const [to, setTo] = useState(todayISO());
  const [status, setStatus] = useState('');
  const [flag, setFlag] = useState<Flag>('');
  const [q, setQ] = useState('');
  const selectedId = params.get('id');

  const rows = useMemo(
    () =>
      ws.attendance.filter((a) => {
        if (!employeeIds.has(a.employeeId) || a.date < from || a.date > to) return false;
        if (status && a.status !== status) return false;
        const e = empById(ws, a.employeeId);
        if (q && !e?.fullName.toLowerCase().includes(q.toLowerCase()) && !e?.employeeCode.toLowerCase().includes(q.toLowerCase())) return false;
        switch (flag) {
          case 'late':
            return Boolean(a.lateMinutes);
          case 'early':
            return Boolean(a.earlyMinutes);
          case 'geofence':
            return Boolean(a.checkIn && !a.checkIn.geofenceOk);
          case 'mock':
            return Boolean(a.checkIn?.mockDetected);
          case 'offline':
            return Boolean(a.checkIn?.offline || a.checkOut?.offline);
          case 'auto':
            return Boolean(a.autoCheckout);
          case 'web':
            return a.checkIn?.source === 'WEB' || a.checkIn?.source === 'CORRECTION';
          default:
            return true;
        }
      }),
    [ws, employeeIds, from, to, status, flag, q],
  );

  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('id', id);
    else next.delete('id');
    setParams(next, { replace: true });
  };

  const exportCsv = () => {
    const data = rows.map((a) => {
      const e = empById(ws, a.employeeId);
      return {
        date: a.date,
        code: e?.employeeCode,
        employee: e?.fullName,
        status: a.status,
        checkIn: a.checkIn ? fmtTime(a.checkIn.at) : '',
        checkOut: a.checkOut ? fmtTime(a.checkOut.at) : '',
        workHours: a.workMinutes ? (a.workMinutes / 60).toFixed(2) : '',
        lateMinutes: a.lateMinutes ?? '',
        earlyMinutes: a.earlyMinutes ?? '',
        geofence: a.checkIn ? (a.checkIn.geofenceOk ? 'OK' : 'OUTSIDE') : '',
        selfie: a.checkIn?.selfie ? 'YES' : '',
        mockLocation: a.checkIn?.mockDetected ? 'YES' : '',
        source: a.checkIn?.source ?? '',
      };
    });
    downloadText(`attendance_${from}_${to}.csv`, toCsv(data), 'text/csv');
    toast.success(`Exported ${data.length} rows`, 'CSV generated in your browser');
  };

  const columns: Column<AttendanceRecord>[] = [
    { key: 'date', header: 'Date', cell: (a) => <span className="whitespace-nowrap">{fmtShortDate(a.date)}</span>, sortValue: (a) => a.date },
    { key: 'emp', header: 'Employee', cell: (a) => <PersonCell name={empById(ws, a.employeeId)?.fullName ?? '—'} sub={empById(ws, a.employeeId)?.employeeCode} size="xs" />, sortValue: (a) => empById(ws, a.employeeId)?.fullName ?? '' },
    { key: 'status', header: 'Status', cell: (a) => <StatusBadge status={a.status} />, sortValue: (a) => a.status },
    {
      key: 'in',
      header: 'Check-in',
      cell: (a) =>
        a.checkIn ? (
          <span className="tabular whitespace-nowrap">
            {fmtTime(a.checkIn.at)} {a.lateMinutes ? <span className="text-xs text-amber-700">+{a.lateMinutes}m</span> : null}
          </span>
        ) : (
          '—'
        ),
      sortValue: (a) => a.checkIn?.at ?? '',
    },
    {
      key: 'out',
      header: 'Check-out',
      cell: (a) =>
        a.checkOut ? (
          <span className="tabular whitespace-nowrap">
            {fmtTime(a.checkOut.at)} {a.autoCheckout ? <Badge tone="neutral">auto</Badge> : a.earlyMinutes ? <span className="text-xs text-ink-3">−{a.earlyMinutes}m</span> : null}
          </span>
        ) : (
          '—'
        ),
      sortValue: (a) => a.checkOut?.at ?? '',
    },
    { key: 'work', header: 'Worked', align: 'right', cell: (a) => fmtDuration(a.workMinutes), sortValue: (a) => a.workMinutes ?? -1, hideBelow: 'md' },
    {
      key: 'flags',
      header: 'Verification',
      sortable: false,
      hideBelow: 'md',
      cell: (a) => (
        <span className="flex flex-wrap gap-1">
          {a.checkIn?.selfie && <Badge tone="neutral" icon={<Camera size={10} />}>Selfie</Badge>}
          {a.checkIn && (a.checkIn.geofenceOk ? <Badge tone="green" icon={<MapPin size={10} />}>In fence</Badge> : <Badge tone="amber" icon={<MapPin size={10} />}>Outside {a.checkIn.distanceM ? fmtDistance(a.checkIn.distanceM) : ''}</Badge>)}
          {a.checkIn?.mockDetected && <Badge tone="red" icon={<ShieldAlert size={10} />}>Mock</Badge>}
          {(a.checkIn?.offline || a.checkOut?.offline) && <Badge tone="sky" icon={<WifiOff size={10} />}>Offline</Badge>}
          {a.checkIn && a.checkIn.source !== 'MOBILE' && <Badge tone="violet">{a.checkIn.source.toLowerCase()}</Badge>}
        </span>
      ),
    },
  ];

  const selected = ws.attendance.find((a) => a.id === selectedId);

  return (
    <>
      <Panel
        title="Attendance register"
        description={`${rows.length} records · ${fmtDate(from)} – ${fmtDate(to)}`}
        actions={
          <Button size="sm" icon={Download} onClick={exportCsv} disabled={!rows.length}>
            Export CSV
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <Input type="date" inputSize="sm" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="max-w-38" aria-label="From date" />
          <span className="text-xs text-ink-3">to</span>
          <Input type="date" inputSize="sm" value={to} min={from} max={todayISO()} onChange={(e) => e.target.value && setTo(e.target.value)} className="max-w-38" aria-label="To date" />
          <Select selectSize="sm" value={status} onChange={setStatus} placeholder="All statuses" options={ATT_STATUSES.map((s) => ({ value: s, label: ATT_LABEL[s] }))} className="w-40" />
          <Select
            selectSize="sm"
            value={flag}
            onChange={(v) => setFlag(v as Flag)}
            placeholder="Any flag"
            options={[
              { value: 'late', label: 'Late arrival' },
              { value: 'early', label: 'Early check-out' },
              { value: 'geofence', label: 'Outside geofence' },
              { value: 'mock', label: 'Mock location' },
              { value: 'offline', label: 'Offline punch' },
              { value: 'auto', label: 'Auto check-out' },
              { value: 'web', label: 'Web / correction punch' },
            ]}
            className="w-44"
          />
          <SearchInput value={q} onChange={setQ} placeholder={t('p10.term.searchPerson')} className="w-48" />
        </div>
        <DataTable rows={rows} columns={columns} rowKey={(a) => a.id} onRowClick={(a) => open(a.id)} initialSort={{ key: 'date', dir: 'desc' }} pageSize={15} emptyTitle="No attendance records" emptyDescription="Widen the date range or clear filters." rowClassName={(a) => (a.checkIn?.mockDetected ? 'bg-red-50/40' : undefined)} />
      </Panel>
      <AttendanceRecordDrawer record={selected} onClose={() => open(null)} />
    </>
  );
}

export function AttendanceRecordDrawer({ record, onClose }: { record: AttendanceRecord | undefined; onClose: () => void }) {
  const ws = useWorkspace();
  const perms = usePerms();
  const block = useWriteBlock();
  const [overriding, setOverriding] = useState(false);
  const [newStatus, setNewStatus] = useState<AttendanceStatus>('PRESENT');
  const [reason, setReason] = useState('');
  const emp = record ? empById(ws, record.employeeId) : undefined;
  const shift = record ? ws.shifts.find((s) => s.id === record.shiftId) : undefined;
  const anchor = record ? attendanceAnchor(ws, record.employeeId, record.date) : null;
  const corrections = record ? ws.corrections.filter((c) => c.employeeId === record.employeeId && c.date === record.date) : [];
  const markers: MapMarker[] = [];
  if (record?.checkIn?.location) markers.push({ id: 'in', pos: record.checkIn.location, kind: 'pin', color: '#059669', label: `In ${fmtTime(record.checkIn.at)}` });
  if (record?.checkOut?.location) markers.push({ id: 'out', pos: { lat: record.checkOut.location.lat + 0.0004, lng: record.checkOut.location.lng + 0.0004 }, kind: 'pin', color: '#475467', label: `Out ${fmtTime(record.checkOut.at)}` });
  if (anchor) markers.push({ id: 'anchor', pos: anchor.location, kind: 'office', color: '#334155', label: anchor.label });
  const canOverride = perms.has('att.correction.approve');

  return (
    <Drawer
      open={Boolean(record)}
      onClose={onClose}
      title={emp ? `${emp.fullName} · ${record ? fmtWeekday(record.date) : ''}` : 'Attendance'}
      description={shift ? `${shift.name} ${shift.start}–${shift.end} · grace ${shift.graceMin} min` : undefined}
      width="lg"
      footer={
        canOverride ? (
          <Button icon={Edit3} disabled={Boolean(block)} title={block ?? undefined} onClick={() => setOverriding(true)}>
            Override status
          </Button>
        ) : undefined
      }
    >
      {record && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={record.status} />
            {record.lateMinutes ? <Badge tone="amber">Late by {record.lateMinutes} min</Badge> : null}
            {record.earlyMinutes ? <Badge tone="neutral">Left {record.earlyMinutes} min early</Badge> : null}
            {record.autoCheckout && <Badge tone="neutral">Auto check-out at policy time</Badge>}
            <span className="text-xs text-ink-3">Worked {fmtDuration(record.workMinutes)} · {record.mode.toLowerCase()} mode</span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <PunchCard title="Check-in" punch={record.checkIn} name={`SELFIE_${record.date.replace(/-/g, '')}_${emp?.employeeCode ?? ''}`} />
            <PunchCard title="Check-out" punch={record.checkOut} name={`OUT_${record.date.replace(/-/g, '')}`} />
          </div>
          {markers.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-3">Punch locations {anchor ? `vs. geofence anchor (${anchor.label}, ${anchor.radiusM} m)` : ''}</div>
              <SimulatedMap height={240} compact seed={record.id} markers={markers} circles={anchor ? [{ id: 'fence', center: anchor.location, radiusM: anchor.radiusM, color: '#0284c7', dashed: true }] : []} showLabels />
            </div>
          )}
          {corrections.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-ink-3">Correction requests</div>
              {corrections.map((c) => (
                <div key={c.id} className="mb-2 rounded-lg border border-line p-3 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      {c.punchType.replace('_', '-').toLowerCase()} · {c.requestedIn ? `in ${fmtTime(c.requestedIn)} ` : ''}
                      {c.requestedOut ? `out ${fmtTime(c.requestedOut)}` : ''}
                    </span>
                    <StatusBadge status={c.status} />
                  </div>
                  <div className="mt-1 text-xs text-ink-3">“{c.reason}”</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <Dialog
        open={overriding}
        onClose={() => setOverriding(false)}
        title="Override attendance status"
        description="Manual overrides are written to the immutable audit log with your reason."
        size="sm"
        footer={
          <>
            <Button onClick={() => setOverriding(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={reason.trim().length < 3}
              onClick={() => {
                if (record && overrideAttendance(record.id, newStatus, reason.trim())) {
                  setOverriding(false);
                  setReason('');
                }
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="New status">
            <Select value={newStatus} onChange={(v) => setNewStatus(v as AttendanceStatus)} options={ATT_STATUSES.map((s) => ({ value: s, label: ATT_LABEL[s] }))} />
          </Field>
          <Field label="Reason" required>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        </div>
      </Dialog>
    </Drawer>
  );
}

function PunchCard({ title, punch, name }: { title: string; punch: AttendanceRecord['checkIn']; name: string }) {
  return (
    <div className="rounded-lg border border-line p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-semibold">{title}</span>
        {punch && <Badge tone={punch.source === 'MOBILE' ? 'neutral' : 'violet'}>{punch.source.toLowerCase()}</Badge>}
      </div>
      {!punch ? (
        <p className="text-xs text-ink-3">Not recorded</p>
      ) : (
        <div className="flex gap-3">
          {punch.selfie ? (
            <div className="shrink-0 text-center">
              <PhotoTile name={name} size={64} />
              <span className="mt-1 block text-[10px] text-ink-3">Face match ✓ (sim.)</span>
            </div>
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-line text-[10px] text-ink-4">No selfie</div>
          )}
          <dl className="min-w-0 space-y-0.5 text-xs">
            <div>
              <dt className="inline text-ink-3">Time </dt>
              <dd className="inline font-medium">{fmtDateTime(punch.at)}</dd>
            </div>
            <div>
              <dt className="inline text-ink-3">GPS </dt>
              <dd className="tabular inline">{punch.location ? `${punch.location.lat.toFixed(5)}, ${punch.location.lng.toFixed(5)}` : '—'}</dd>
            </div>
            <div>
              <dt className="inline text-ink-3">Geofence </dt>
              <dd className={cn('inline font-medium', punch.geofenceOk ? 'text-emerald-700' : 'text-amber-700')}>
                {punch.geofenceOk ? 'Inside' : 'Outside'}
                {punch.distanceM !== undefined ? ` · ${fmtDistance(punch.distanceM)} from anchor` : ''}
              </dd>
            </div>
            {punch.mockDetected && <dd className="font-medium text-red-700">Mock location detected</dd>}
            {punch.offline && <dd className="text-sky-700">Captured offline, synced later</dd>}
          </dl>
        </div>
      )}
    </div>
  );
}

/* =====================================================================================
 * Leave
 * ===================================================================================== */
export function LeavePanel({ employeeIds }: { employeeIds: Set<string> }) {
  const ws = useWorkspace();
  const [view, setView] = useState<'requests' | 'balances' | 'types'>('requests');
  const [status, setStatus] = useState('PENDING');
  const [q, setQ] = useState('');
  const [params, setParams] = useSearchParams();
  const leaveId = params.get('leave');
  const typeName = (c: string) => ws.leaveTypes.find((t) => t.code === c)?.name ?? c;
  const rows = ws.leaves.filter((l) => employeeIds.has(l.employeeId) && (!status || l.status === status) && (!q || empById(ws, l.employeeId)?.fullName.toLowerCase().includes(q.toLowerCase())));
  const openLeave = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('leave', id);
    else next.delete('leave');
    setParams(next, { replace: true });
  };
  const selected = ws.leaves.find((l) => l.id === leaveId);
  const selectedReq = selected ? ws.approvals.find((a) => a.id === selected.approvalRequestId) : undefined;
  const people = ws.employees.filter((e) => employeeIds.has(e.id) && e.status === 'ACTIVE');

  const columns: Column<LeaveRequest>[] = [
    { key: 'emp', header: 'Employee', cell: (l) => <PersonCell name={empById(ws, l.employeeId)?.fullName ?? '—'} sub={empById(ws, l.employeeId)?.designation} size="xs" />, sortValue: (l) => empById(ws, l.employeeId)?.fullName ?? '' },
    { key: 'type', header: 'Type', cell: (l) => typeName(l.typeCode), sortValue: (l) => l.typeCode },
    { key: 'dates', header: 'Dates', cell: (l) => <span className="whitespace-nowrap">{fmtShortDate(l.from)}{l.to !== l.from ? ` – ${fmtShortDate(l.to)}` : ''}</span>, sortValue: (l) => l.from },
    { key: 'days', header: 'Days', align: 'right', cell: (l) => (l.halfDay ? '½' : l.days), sortValue: (l) => l.days },
    { key: 'reason', header: 'Reason', cell: (l) => <span className="line-clamp-1 max-w-[220px] text-ink-2">{l.reason}</span>, sortable: false, hideBelow: 'lg' },
    { key: 'applied', header: 'Applied', cell: (l) => fmtShortDate(l.appliedAt), sortValue: (l) => l.appliedAt, hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (l) => <StatusBadge status={l.status} />, sortValue: (l) => l.status },
    { key: 'act', header: '', sortable: false, cell: (l) => (l.status === 'PENDING' ? <ApprovalActions req={ws.approvals.find((a) => a.id === l.approvalRequestId)} size="xs" label={`Leave · ${empById(ws, l.employeeId)?.fullName}`} /> : null) },
  ];

  return (
    <>
      <Panel
        title="Leave management"
        actions={<Segmented ariaLabel="Show" size="sm" value={view} onChange={setView} options={[{ key: 'requests', label: 'Requests' }, { key: 'balances', label: 'Balances' }, { key: 'types', label: 'Leave types' }]} />}
      >
        {view === 'requests' && (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
              <Segmented ariaLabel="Status" size="sm" value={status} onChange={setStatus} options={[{ key: 'PENDING', label: 'Pending' }, { key: 'APPROVED', label: 'Approved' }, { key: 'REJECTED', label: 'Rejected' }, { key: 'CANCELLED', label: 'Cancelled' }, { key: '', label: 'All' }]} />
              <SearchInput value={q} onChange={setQ} placeholder={t('p10.term.searchPerson')} className="w-48" />
              <span className="ml-auto text-xs text-ink-3">Routed by approval rules “Short leave (≤ 3 days)” / “Long leave (&gt; 3 days)”</span>
            </div>
            <DataTable rows={rows} columns={columns} rowKey={(l) => l.id} onRowClick={(l) => openLeave(l.id)} initialSort={{ key: 'applied', dir: 'desc' }} emptyTitle="No leave requests" />
          </>
        )}
        {view === 'balances' && (
          <DataTable
            rows={people}
            rowKey={(e) => e.id}
            pageSize={15}
            dense
            columns={[
              { key: 'emp', header: 'Employee', cell: (e) => <PersonCell name={e.fullName} sub={e.employeeCode} size="xs" />, sortValue: (e) => e.fullName },
              ...ws.leaveTypes.map(
                (t): Column<Employee> => ({
                  key: t.code,
                  header: t.code,
                  align: 'right',
                  sortValue: (e) => e.leaveBalances[t.code] ?? 0,
                  cell: (e) => (t.annualQuota === 0 ? <span className="text-ink-4">n/a</span> : <span className={cn((e.leaveBalances[t.code] ?? 0) < 2 && 'text-amber-700')}>{e.leaveBalances[t.code] ?? 0}</span>),
                }),
              ),
              { key: 'pending', header: 'Pending', align: 'right', cell: (e) => ws.leaves.filter((l) => l.employeeId === e.id && l.status === 'PENDING').length, sortValue: (e) => ws.leaves.filter((l) => l.employeeId === e.id && l.status === 'PENDING').length },
            ]}
          />
        )}
        {view === 'types' && (
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
            {ws.leaveTypes.map((t) => (
              <div key={t.code} className="rounded-lg border border-line p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{t.name}</span>
                  <Badge>{t.code}</Badge>
                </div>
                <KeyValue
                  className="mt-2"
                  items={[
                    { label: 'Annual quota', value: t.annualQuota ? `${t.annualQuota} days` : 'Unpaid' },
                    { label: 'Accrual', value: t.accrual.toLowerCase() },
                    { label: 'Carry forward', value: t.carryForward ? 'Yes' : 'No' },
                  ]}
                />
              </div>
            ))}
          </div>
        )}
      </Panel>
      <Drawer
        open={Boolean(selected)}
        onClose={() => openLeave(null)}
        title={selected ? `${typeName(selected.typeCode)} · ${empById(ws, selected.employeeId)?.fullName}` : ''}
        description={selected ? `${fmtDate(selected.from)} – ${fmtDate(selected.to)} · ${selected.halfDay ? 'half day' : `${selected.days} day(s)`}` : undefined}
        footer={selected?.status === 'PENDING' ? <ApprovalActions req={selectedReq} label={`Leave · ${empById(ws, selected.employeeId)?.fullName}`} /> : undefined}
      >
        {selected && (
          <div className="space-y-4">
            <KeyValue
              items={[
                { label: 'Status', value: <StatusBadge status={selected.status} /> },
                { label: 'Applied', value: fmtDateTime(selected.appliedAt) },
                { label: 'Balance now', value: `${empById(ws, selected.employeeId)?.leaveBalances[selected.typeCode] ?? 0} day(s)` },
                { label: 'Rule', value: selectedReq?.ruleName ?? '—' },
                { label: 'Reason', value: selected.reason, full: true },
              ]}
            />
            {selectedReq ? <ApprovalRoute ws={ws} req={selectedReq} /> : <Callout tone="neutral">No approval request linked.</Callout>}
          </div>
        )}
      </Drawer>
    </>
  );
}

/* =====================================================================================
 * Missed-punch corrections
 * ===================================================================================== */
export function CorrectionsPanel({ employeeIds }: { employeeIds: Set<string> }) {
  const ws = useWorkspace();
  const [status, setStatus] = useState('PENDING');
  const [sel, setSel] = useState<string | null>(null);
  const rows = ws.corrections.filter((c) => employeeIds.has(c.employeeId) && (!status || c.status === status));
  const selected = ws.corrections.find((c) => c.id === sel);
  const req = selected ? ws.approvals.find((a) => a.id === selected.approvalRequestId) : undefined;
  const original = selected ? ws.attendance.find((a) => a.employeeId === selected.employeeId && a.date === selected.date) : undefined;
  const pol = ws.policies.attendance;

  const columns: Column<AttendanceCorrection>[] = [
    { key: 'emp', header: 'Employee', cell: (c) => <PersonCell name={empById(ws, c.employeeId)?.fullName ?? '—'} size="xs" />, sortValue: (c) => empById(ws, c.employeeId)?.fullName ?? '' },
    { key: 'date', header: 'Date', cell: (c) => fmtShortDate(c.date), sortValue: (c) => c.date },
    { key: 'type', header: 'Missed', cell: (c) => (c.punchType === 'BOTH' ? 'Both punches' : c.punchType === 'CHECK_IN' ? 'Check-in' : 'Check-out'), sortValue: (c) => c.punchType },
    { key: 'req', header: 'Requested', cell: (c) => <span className="tabular text-xs">{[c.requestedIn && `in ${fmtTime(c.requestedIn)}`, c.requestedOut && `out ${fmtTime(c.requestedOut)}`].filter(Boolean).join(' · ')}</span>, sortable: false },
    { key: 'reason', header: 'Reason', cell: (c) => <span className="line-clamp-1 max-w-[240px] text-ink-2">{c.reason}</span>, sortable: false, hideBelow: 'lg' },
    { key: 'applied', header: 'Applied', cell: (c) => fmtShortDate(c.appliedAt), sortValue: (c) => c.appliedAt, hideBelow: 'md' },
    { key: 'status', header: 'Status', cell: (c) => <StatusBadge status={c.status} />, sortValue: (c) => c.status },
    { key: 'act', header: '', sortable: false, cell: (c) => (c.status === 'PENDING' ? <ApprovalActions req={ws.approvals.find((a) => a.id === c.approvalRequestId)} size="xs" label={`Correction · ${empById(ws, c.employeeId)?.fullName}`} /> : null) },
  ];

  return (
    <>
      <Panel
        title="Missed-punch corrections"
        description={`Employees can request a correction within ${pol.correctionWindowDays} days. Approval updates the attendance record (source: correction).`}
        actions={<Segmented ariaLabel="Status" size="sm" value={status} onChange={setStatus} options={[{ key: 'PENDING', label: 'Pending' }, { key: 'APPROVED', label: 'Approved' }, { key: 'REJECTED', label: 'Rejected' }, { key: '', label: 'All' }]} />}
      >
        <DataTable rows={rows} columns={columns} rowKey={(c) => c.id} onRowClick={(c) => setSel(c.id)} initialSort={{ key: 'applied', dir: 'desc' }} emptyTitle="No correction requests" />
      </Panel>
      <Drawer open={Boolean(selected)} onClose={() => setSel(null)} title={selected ? `Correction · ${empById(ws, selected.employeeId)?.fullName}` : ''} description={selected ? fmtWeekday(selected.date) : undefined} footer={selected?.status === 'PENDING' ? <ApprovalActions req={req} label="Attendance correction" /> : undefined}>
        {selected && (
          <div className="space-y-4">
            <KeyValue
              items={[
                { label: 'Original status', value: original ? <StatusBadge status={original.status} /> : 'No record' },
                { label: 'Original punches', value: original ? `${fmtTime(original.checkIn?.at)} → ${fmtTime(original.checkOut?.at)}` : '—' },
                { label: 'Requested check-in', value: fmtTime(selected.requestedIn) },
                { label: 'Requested check-out', value: fmtTime(selected.requestedOut) },
                { label: 'Reason', value: selected.reason, full: true },
              ]}
            />
            {req && <ApprovalRoute ws={ws} req={req} />}
          </div>
        )}
      </Drawer>
    </>
  );
}

/* =====================================================================================
 * Shifts & weekly offs
 * ===================================================================================== */
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ShiftsPanel() {
  const ws = useWorkspace();
  const perms = usePerms();
  const term = useTerm();
  const block = useWriteBlock();
  const [editing, setEditing] = useState<Shift | null>(null);
  const canEdit = perms.has('org.calendar.manage');
  const pol = ws.policies.attendance;
  const upcoming = ws.holidays.filter((h) => h.date >= todayISO()).sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, 8);

  const save = (s: Shift) => {
    const isNew = !ws.shifts.some((x) => x.id === s.id);
    const ok = mutateWs(
      (d) => {
        if (!s.name.trim()) throw new Error('Shift name is required');
        if (s.end <= s.start) throw new Error('Shift end must be after start');
        const i = d.shifts.findIndex((x) => x.id === s.id);
        if (i >= 0) d.shifts[i] = s;
        else d.shifts.push(s);
      },
      { config: { area: 'CALENDAR', summary: `${isNew ? 'Added' : 'Updated'} shift “${s.name}” (${s.start}–${s.end})` }, audit: { module: 'Attendance', action: isNew ? 'shift.created' : 'shift.updated', target: s.name, after: s } },
    );
    if (ok) {
      toast.success(isNew ? 'Shift added' : 'Shift updated', 'Recorded as a new configuration version');
      setEditing(null);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <Panel
        title="Shifts & weekly offs"
        description="Late, early and half-day indicators are derived from these timings and the attendance policy."
        actions={
          canEdit && (
            <Button size="sm" icon={Plus} disabled={Boolean(block)} onClick={() => setEditing({ id: uid('shift'), name: '', start: '09:30', end: '18:30', graceMin: 15, breakMin: 60, weeklyOffs: [0], appliesTo: 'ALL' })}>
              Add shift
            </Button>
          )
        }
      >
        <DataTable
          rows={ws.shifts}
          rowKey={(s) => s.id}
          onRowClick={canEdit ? (s) => setEditing(structuredClone(s)) : undefined}
          columns={[
            { key: 'name', header: 'Shift', cell: (s) => <span className="font-medium">{s.name}</span> },
            { key: 'time', header: 'Timing', cell: (s) => <span className="tabular">{s.start} – {s.end}</span>, sortValue: (s) => s.start },
            { key: 'grace', header: 'Grace', align: 'right', cell: (s) => `${s.graceMin} min`, sortValue: (s) => s.graceMin },
            { key: 'break', header: 'Break', align: 'right', cell: (s) => `${s.breakMin} min`, sortValue: (s) => s.breakMin, hideBelow: 'md' },
            { key: 'offs', header: 'Weekly offs', cell: (s) => s.weeklyOffs.map((d) => DOW[d]).join(', ') || 'None', sortable: false },
            { key: 'applies', header: 'Applies to', cell: (s) => <Badge>{s.appliesTo.toLowerCase()}</Badge>, sortValue: (s) => s.appliesTo, hideBelow: 'md' },
            { key: 'n', header: term.employees, align: 'right', cell: (s) => ws.employees.filter((e) => e.shiftId === s.id && e.status === 'ACTIVE').length, sortValue: (s) => ws.employees.filter((e) => e.shiftId === s.id).length },
          ]}
        />
        <div className="border-t border-line px-4 py-3">
          <div className="mb-2 text-xs font-semibold text-ink-2">Attendance rules (organization policy)</div>
          <KeyValue
            cols={4}
            items={[
              { label: 'Late grace (policy)', value: `${pol.lateGraceMin} min` },
              { label: 'Half day if worked <', value: `${pol.halfDayMinHours} h` },
              { label: 'Full day', value: `≥ ${pol.fullDayMinHours} h` },
              { label: 'Auto check-out', value: pol.autoCheckoutTime },
              { label: 'Selfie at check-in', value: pol.selfieRequired ? 'Required' : 'Optional' },
              { label: 'Geofence', value: pol.geofenceRequired ? `${pol.geofenceAnchor === 'OFFICE' ? 'Office' : 'First customer'} · ${pol.geofenceRadiusM} m` : 'Not enforced' },
              { label: 'Offline punch', value: pol.offlineAllowed ? 'Allowed' : 'Not allowed' },
              { label: 'Correction window', value: `${pol.correctionWindowDays} days` },
            ]}
          />
          <p className="mt-2 text-xs text-ink-3">Policies cascade Org → Role → Employee. Edit them under Organization settings → Policies.</p>
        </div>
      </Panel>
      <Panel title="Upcoming holidays" description="Holiday calendar (Organization settings → Calendar)">
        {upcoming.length === 0 ? (
          <EmptyState compact title="No upcoming holidays" />
        ) : (
          <ul className="divide-y divide-line">
            {upcoming.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-2 px-4 py-2 text-[13px]">
                <span>
                  <span className="font-medium">{h.name}</span>
                  <span className="block text-xs text-ink-3">{fmtWeekday(h.date)}</span>
                </span>
                <Badge tone={h.type === 'NATIONAL' ? 'blue' : h.type === 'REGIONAL' ? 'sky' : 'neutral'}>{h.type.toLowerCase()}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <ShiftDialog shift={editing} onClose={() => setEditing(null)} onSave={save} />
    </div>
  );
}

function ShiftDialog({ shift, onClose, onSave }: { shift: Shift | null; onClose: () => void; onSave: (s: Shift) => void }) {
  const [draft, setDraft] = useState<Shift | null>(shift);
  const [prevId, setPrevId] = useState<string | null>(null);
  if ((shift?.id ?? null) !== prevId) {
    setPrevId(shift?.id ?? null);
    setDraft(shift);
  }
  if (!draft) return null;
  const set = (p: Partial<Shift>) => setDraft({ ...draft, ...p });
  return (
    <Dialog
      open={Boolean(shift)}
      onClose={onClose}
      title={draft.name ? `Edit shift · ${draft.name}` : 'New shift'}
      description="Saving creates a new configuration version (CALENDAR) that can be rolled back."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => onSave(draft)}>
            Save shift
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" required className="col-span-2">
          <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Start">
          <Input type="time" value={draft.start} onChange={(e) => set({ start: e.target.value })} />
        </Field>
        <Field label="End">
          <Input type="time" value={draft.end} onChange={(e) => set({ end: e.target.value })} />
        </Field>
        <Field label="Late grace">
          <NumberInput value={draft.graceMin} onChange={(v) => set({ graceMin: v ?? 0 })} min={0} max={120} unit="min" />
        </Field>
        <Field label="Break">
          <NumberInput value={draft.breakMin} onChange={(v) => set({ breakMin: v ?? 0 })} min={0} max={180} unit="min" />
        </Field>
        <Field label="Applies to" className="col-span-2">
          <Select value={draft.appliesTo} onChange={(v) => set({ appliesTo: v as Shift['appliesTo'] })} options={[{ value: 'ALL', label: 'Everyone' }, { value: 'FIELD', label: 'Field staff' }, { value: 'OFFICE', label: 'Office staff' }]} />
        </Field>
        <Field label="Weekly offs" className="col-span-2">
          <div className="flex flex-wrap gap-3">
            {DOW.map((d, i) => (
              <Checkbox key={d} label={d} checked={draft.weeklyOffs.includes(i)} onChange={(c) => set({ weeklyOffs: c ? [...draft.weeklyOffs, i].sort() : draft.weeklyOffs.filter((x) => x !== i) })} />
            ))}
          </div>
        </Field>
      </div>
    </Dialog>
  );
}

/* =====================================================================================
 * Team leave calendar (two-week strip)
 * ===================================================================================== */
export function TeamLeaveCalendar({ employeeIds, days = 21 }: { employeeIds: Set<string>; days?: number }) {
  const ws = useWorkspace();
  const start = addDays(todayISO(), -3);
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const end = dates[dates.length - 1];
  const leaves = ws.leaves.filter((l) => employeeIds.has(l.employeeId) && (l.status === 'APPROVED' || l.status === 'PENDING') && l.from <= end && l.to >= start);
  const people = [...new Set(leaves.map((l) => l.employeeId))].map((id) => empById(ws, id)).filter(Boolean) as Employee[];
  const hol = new Set(ws.holidays.map((h) => h.date));
  return (
    <Panel title="Team leave calendar" description="Approved and pending leave over the next three weeks" actions={<span className="flex items-center gap-3 text-[11px] text-ink-3"><span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-violet-500" />Approved</span><span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border border-violet-500 bg-violet-100" />Pending</span></span>}>
      {people.length === 0 ? (
        <EmptyState compact title="No leave planned" description="Nobody in this team has approved or pending leave in this window." />
      ) : (
        <div className="overflow-x-auto p-4">
          <table className="border-separate border-spacing-[2px] text-[11px]">
            <thead>
              <tr>
                <th className="sticky left-0 z-[1] min-w-[140px] bg-surface pr-2 text-left font-medium text-ink-3">Member</th>
                {dates.map((d) => (
                  <th key={d} className={cn('w-7 text-center font-medium', d === todayISO() ? 'text-brand-700' : 'text-ink-3')}>
                    <div>{['S', 'M', 'T', 'W', 'T', 'F', 'S'][dayOfWeek(d)]}</div>
                    <div className="tabular">{Number(d.slice(8))}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {people.map((e) => (
                <tr key={e.id}>
                  <td className="sticky left-0 z-[1] truncate bg-surface pr-2 text-[12px] text-ink">{e.fullName}</td>
                  {dates.map((d) => {
                    const l = leaves.find((x) => x.employeeId === e.id && x.from <= d && x.to >= d);
                    const off = dayOfWeek(d) === 0 || hol.has(d);
                    return (
                      <td
                        key={d}
                        title={l ? `${l.typeCode} · ${l.status.toLowerCase()} · ${l.reason}` : off ? 'Off' : ''}
                        className={cn('h-6 w-7 rounded-sm', l ? (l.status === 'APPROVED' ? 'bg-violet-500' : 'border border-violet-500 bg-violet-100') : off ? 'bg-slate-100' : 'bg-slate-50')}
                      />
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

