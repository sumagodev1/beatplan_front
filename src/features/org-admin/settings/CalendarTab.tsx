import { useMemo, useState } from 'react';
import { CalendarDays, Clock, Pencil, Plus, Sun, Trash2 } from 'lucide-react';
import type { Holiday, Shift, Workspace } from '@/types';
import { mutateWs } from '@/store/workspaces';
import { confirm, toast } from '@/store/toast';
import { fmtDate } from '@/lib/time';
import { cn, uid } from '@/lib/utils';
import { Badge, Button, Callout, Card, CardHeader, DataTable, Dialog, Field, IconButton, Input, NumberInput, Panel, Segmented, Select, type Column } from '@/components/ui';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const toMin = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + (m || 0);
};
export function shiftHours(s: Pick<Shift, 'start' | 'end' | 'breakMin'>) {
  let mins = toMin(s.end) - toMin(s.start);
  if (mins <= 0) mins += 24 * 60;
  return Math.max(0, mins - s.breakMin) / 60;
}

const blankShift = (): Shift => ({ id: '', name: '', start: '09:30', end: '18:30', graceMin: 15, breakMin: 30, weeklyOffs: [0], appliesTo: 'ALL' });

function ShiftDialog({ ws, shift, open, onClose, canEdit }: { ws: Workspace; shift: Shift | null; open: boolean; onClose: () => void; canEdit: boolean }) {
  const [d, setD] = useState<Shift>(shift ?? blankShift());
  const isNew = !shift;
  const errs: Record<string, string> = {};
  if (!d.name.trim()) errs.name = 'Required';
  else if (ws.shifts.some((s) => s.id !== d.id && s.name.toLowerCase() === d.name.trim().toLowerCase())) errs.name = 'A shift with this name exists';
  if (!d.start || !d.end) errs.time = 'Start and end are required';
  else if (d.start === d.end) errs.time = 'Start and end cannot be the same';
  if (d.weeklyOffs.length > 3) errs.offs = 'At most 3 weekly offs';
  const hours = shiftHours(d);
  const overnight = d.start && d.end && toMin(d.end) <= toMin(d.start);
  const halfBelow = ws.policies.attendance.halfDayMinHours;
  const fullFrom = ws.policies.attendance.fullDayMinHours;

  const save = () => {
    if (Object.keys(errs).length) return;
    const clean = { ...d, name: d.name.trim(), id: d.id || uid('shift'), weeklyOffs: [...d.weeklyOffs].sort() };
    const ok = mutateWs(
      (w) => {
        const i = w.shifts.findIndex((s) => s.id === clean.id);
        if (i >= 0) w.shifts[i] = clean;
        else w.shifts.push(clean);
      },
      {
        audit: { module: 'Settings', action: isNew ? 'org.shift.created' : 'org.shift.updated', target: clean.name, before: shift ?? undefined, after: clean },
        config: { area: 'CALENDAR', summary: `${isNew ? 'Added' : 'Updated'} shift ${clean.name} (${clean.start}–${clean.end})` },
      },
    );
    if (ok) {
      toast.success(isNew ? 'Shift added' : 'Shift updated');
      onClose();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={isNew ? 'Add shift' : `Edit shift · ${shift?.name}`}
      icon={Clock}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!canEdit || Object.keys(errs).length > 0} onClick={save}>
            {isNew ? 'Add shift' : 'Save shift'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Shift name" required error={errs.name}>
          <Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Field shift" invalid={!!errs.name} />
        </Field>
        <Field label="Applies to" hint="Default shift suggested when creating employees">
          <Select value={d.appliesTo} onChange={(v) => setD({ ...d, appliesTo: v as Shift['appliesTo'] })} options={[{ value: 'ALL', label: 'Everyone' }, { value: 'FIELD', label: 'Field staff' }, { value: 'OFFICE', label: 'Office staff' }]} />
        </Field>
        <Field label="Start" required error={errs.time}>
          <Input type="time" value={d.start} onChange={(e) => setD({ ...d, start: e.target.value })} invalid={!!errs.time} />
        </Field>
        <Field label="End" hint={overnight ? 'Ends next day (overnight shift)' : undefined}>
          <Input type="time" value={d.end} onChange={(e) => setD({ ...d, end: e.target.value })} invalid={!!errs.time} />
        </Field>
        <Field label="Late grace" hint="Check-ins within grace are not marked late">
          <NumberInput value={d.graceMin} onChange={(v) => setD({ ...d, graceMin: Math.min(120, Math.max(0, v ?? 0)) })} min={0} max={120} unit="min" />
        </Field>
        <Field label="Break">
          <NumberInput value={d.breakMin} onChange={(v) => setD({ ...d, breakMin: Math.min(180, Math.max(0, v ?? 0)) })} min={0} max={180} unit="min" />
        </Field>
        <Field label="Weekly offs" error={errs.offs} className="sm:col-span-2">
          <div className="flex flex-wrap gap-1.5">
            {DAYS.map((day, i) => {
              const on = d.weeklyOffs.includes(i);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setD({ ...d, weeklyOffs: on ? d.weeklyOffs.filter((x) => x !== i) : [...d.weeklyOffs, i] })}
                  className={cn('h-8 w-12 rounded-md border text-[13px] font-medium', on ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-2 hover:bg-slate-50')}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </Field>
      </div>
      <Callout tone="neutral" className="mt-4">
        Net working time {hours.toFixed(1)} h. Day classification (org policy): half day below {halfBelow} h, full day from {fullFrom} h
        {hours < fullFrom && <strong className="text-amber-700"> — this shift is shorter than a full day, so a complete shift would still count as a half day.</strong>}
      </Callout>
    </Dialog>
  );
}

function DayRulesCard({ ws, canEdit }: { ws: Workspace; canEdit: boolean }) {
  const a = ws.policies.attendance;
  const [half, setHalf] = useState(a.halfDayMinHours);
  const [full, setFull] = useState(a.fullDayMinHours);
  const [corrWin, setCorrWin] = useState(a.correctionWindowDays);
  const dirty = half !== a.halfDayMinHours || full !== a.fullDayMinHours || corrWin !== a.correctionWindowDays;
  const err = full <= half ? 'Full day must be more hours than half day' : null;
  const save = () => {
    const ok = mutateWs(
      (d) => {
        d.policies.attendance.halfDayMinHours = half;
        d.policies.attendance.fullDayMinHours = full;
        d.policies.attendance.correctionWindowDays = corrWin;
      },
      {
        audit: { module: 'Settings', action: 'org.policy.updated', target: 'Attendance day rules', before: { halfDayMinHours: a.halfDayMinHours, fullDayMinHours: a.fullDayMinHours, correctionWindowDays: a.correctionWindowDays }, after: { halfDayMinHours: half, fullDayMinHours: full, correctionWindowDays: corrWin } },
        config: { area: 'POLICIES', summary: `Day rules: half day < ${half} h, full day ≥ ${full} h, corrections within ${corrWin} days` },
      },
    );
    if (ok) toast.success('Day rules saved');
  };
  return (
    <Card>
      <CardHeader title="Half-day & full-day rules" icon={Sun} description="Org default — roles or individuals may override in Policies" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 2xl:grid-cols-1">
        <Field label="Half day below">
          <NumberInput value={half} onChange={(v) => setHalf(Math.min(8, Math.max(1, v ?? 1)))} min={1} max={8} unit="h" disabled={!canEdit} />
        </Field>
        <Field label="Full day from" error={err}>
          <NumberInput value={full} onChange={(v) => setFull(Math.min(12, Math.max(4, v ?? 4)))} min={4} max={12} unit="h" disabled={!canEdit} />
        </Field>
        <Field label="Missed-punch correction window">
          <NumberInput value={corrWin} onChange={(v) => setCorrWin(Math.min(31, Math.max(1, v ?? 1)))} min={1} max={31} unit="days" disabled={!canEdit} />
        </Field>
      </div>
      <p className="mt-3 text-xs text-ink-3">
        Worked &lt; {half} h → Absent/short · {half}–{full} h → Half day · ≥ {full} h → Present. Late = check-in after shift start + grace.
      </p>
      <div className="mt-3 flex justify-end gap-2">
        <Button
          size="sm"
          disabled={!dirty}
          onClick={() => {
            setHalf(a.halfDayMinHours);
            setFull(a.fullDayMinHours);
            setCorrWin(a.correctionWindowDays);
          }}
        >
          Discard
        </Button>
        <Button size="sm" variant="primary" disabled={!dirty || !!err || !canEdit} onClick={save}>
          Save rules
        </Button>
      </div>
    </Card>
  );
}

export function CalendarTab({ ws, block, policyBlock }: { ws: Workspace; block: string | null; policyBlock: string | null }) {
  const canEdit = !block;
  const [editing, setEditing] = useState<Shift | null | 'new'>(null);
  const [deleting, setDeleting] = useState<Shift | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const years = useMemo(() => [...new Set([ws.demoDate.slice(0, 4), String(Number(ws.demoDate.slice(0, 4)) + 1), ...ws.holidays.map((h) => h.date.slice(0, 4))])].sort(), [ws.holidays, ws.demoDate]);
  const [year, setYear] = useState(ws.demoDate.slice(0, 4));
  const [hol, setHol] = useState<{ date: string; name: string; type: Holiday['type'] }>({ date: '', name: '', type: 'NATIONAL' });
  const usage = (id: string) => ws.employees.filter((e) => e.shiftId === id && e.status !== 'INACTIVE').length;

  const holErr = !hol.date ? null : ws.holidays.some((h) => h.date === hol.date) ? 'A holiday already exists on this date' : null;
  const addHoliday = () => {
    if (!hol.date || !hol.name.trim() || holErr) return;
    const h: Holiday = { id: uid('hol'), date: hol.date, name: hol.name.trim(), type: hol.type };
    const ok = mutateWs(
      (d) => {
        d.holidays.push(h);
        d.holidays.sort((a, b) => a.date.localeCompare(b.date));
      },
      { audit: { module: 'Settings', action: 'org.holiday.added', target: `${h.name} (${h.date})`, after: h }, config: { area: 'CALENDAR', summary: `Added holiday ${h.name} on ${fmtDate(h.date)}` } },
    );
    if (ok) {
      toast.success('Holiday added', `${h.name} · ${fmtDate(h.date)}`);
      setHol({ date: '', name: '', type: 'NATIONAL' });
      setYear(h.date.slice(0, 4));
    }
  };
  const removeHoliday = async (h: Holiday) => {
    if (!(await confirm({ title: `Remove ${h.name}?`, message: `${fmtDate(h.date)} becomes a working day. Attendance already marked for that date is not recalculated.`, confirmLabel: 'Remove', tone: 'danger' }))) return;
    const ok = mutateWs(
      (d) => {
        d.holidays = d.holidays.filter((x) => x.id !== h.id);
      },
      { audit: { module: 'Settings', action: 'org.holiday.removed', target: `${h.name} (${h.date})`, before: h }, config: { area: 'CALENDAR', summary: `Removed holiday ${h.name} (${fmtDate(h.date)})` } },
    );
    if (ok) toast.success('Holiday removed');
  };

  const deleteShift = () => {
    if (!deleting) return;
    const n = usage(deleting.id);
    if (ws.shifts.length <= 1) return toast.error('Keep at least one shift');
    if (n > 0 && !moveTo) return;
    const ok = mutateWs(
      (d) => {
        for (const e of d.employees) if (e.shiftId === deleting.id) e.shiftId = moveTo;
        d.shifts = d.shifts.filter((s) => s.id !== deleting.id);
      },
      {
        audit: { module: 'Settings', action: 'org.shift.deleted', target: deleting.name, before: deleting, after: n ? { reassignedTo: ws.shifts.find((s) => s.id === moveTo)?.name, employees: n } : undefined },
        config: { area: 'CALENDAR', summary: `Deleted shift ${deleting.name}${n ? `; ${n} people moved to ${ws.shifts.find((s) => s.id === moveTo)?.name}` : ''}` },
      },
    );
    if (ok) {
      toast.success('Shift deleted');
      setDeleting(null);
    }
  };

  const shiftCols: Column<Shift>[] = [
    { key: 'name', header: 'Shift', cell: (s) => <span className="font-medium">{s.name}</span> },
    { key: 'timing', header: 'Timing', cell: (s) => <span className="tabular">{s.start}–{s.end}{toMin(s.end) <= toMin(s.start) && <Badge className="ml-1.5">overnight</Badge>}</span>, sortValue: (s) => s.start },
    { key: 'hours', header: 'Net hrs', align: 'right', cell: (s) => <span className="tabular">{shiftHours(s).toFixed(1)}</span>, sortValue: (s) => shiftHours(s), hideBelow: 'md' },
    { key: 'graceMin', header: 'Grace', align: 'right', cell: (s) => `${s.graceMin} min`, hideBelow: 'md' },
    { key: 'breakMin', header: 'Break', align: 'right', cell: (s) => `${s.breakMin} min`, hideBelow: 'lg' },
    {
      key: 'offs',
      header: 'Weekly offs',
      sortable: false,
      cell: (s) => (
        <span className="flex flex-wrap gap-1">
          {s.weeklyOffs.length ? s.weeklyOffs.map((i) => <Badge key={i}>{DAYS[i]}</Badge>) : <span className="text-ink-4">None</span>}
        </span>
      ),
    },
    { key: 'appliesTo', header: 'For', cell: (s) => (s.appliesTo === 'ALL' ? 'Everyone' : s.appliesTo === 'FIELD' ? 'Field' : 'Office'), hideBelow: 'lg' },
    { key: 'people', header: 'People', align: 'right', cell: (s) => usage(s.id), sortValue: (s) => usage(s.id) },
    {
      key: 'actions',
      header: '',
      sortable: false,
      align: 'right',
      cell: (s) => (
        <span className="inline-flex gap-1">
          <IconButton icon={Pencil} label={canEdit ? 'Edit shift' : block ?? ''} size="sm" onClick={() => setEditing(s)} />
          <IconButton
            icon={Trash2}
            label={!canEdit ? block ?? '' : ws.shifts.length <= 1 ? 'Keep at least one shift' : 'Delete shift'}
            size="sm"
            disabled={!canEdit || ws.shifts.length <= 1}
            onClick={() => {
              setMoveTo(ws.shifts.find((x) => x.id !== s.id)?.id ?? '');
              setDeleting(s);
            }}
          />
        </span>
      ),
    },
  ];

  const yearHolidays = ws.holidays.filter((h) => h.date.startsWith(year)).sort((a, b) => a.date.localeCompare(b.date));
  const holCols: Column<Holiday>[] = [
    { key: 'date', header: 'Date', cell: (h) => <span className="tabular">{fmtDate(h.date)}</span>, sortValue: (h) => h.date },
    { key: 'day', header: 'Day', cell: (h) => DAYS[new Date(`${h.date}T00:00:00`).getDay()], hideBelow: 'md', sortable: false },
    { key: 'name', header: 'Holiday', cell: (h) => <span className={cn(h.date < ws.demoDate && 'text-ink-3')}>{h.name}</span> },
    { key: 'type', header: 'Type', cell: (h) => <Badge tone={h.type === 'NATIONAL' ? 'blue' : h.type === 'REGIONAL' ? 'teal' : 'neutral'}>{h.type.toLowerCase()}</Badge> },
    {
      key: 'x',
      header: '',
      align: 'right',
      sortable: false,
      cell: (h) => <IconButton icon={Trash2} label={canEdit ? 'Remove holiday' : block ?? ''} size="sm" disabled={!canEdit} onClick={() => removeHoliday(h)} />,
    },
  ];

  return (
    <>
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-3">
        <Panel
          className="2xl:col-span-2"
          title="Shifts"
          description="Work timings, late grace and weekly offs used by attendance"
          actions={
            <Button size="sm" variant="primary" icon={Plus} disabled={!canEdit} title={block ?? undefined} onClick={() => setEditing('new')}>
              Add shift
            </Button>
          }
          bodyClassName="p-0"
        >
          <DataTable rows={ws.shifts} columns={shiftCols} rowKey={(s) => s.id} emptyTitle="No shifts configured" />
        </Panel>
        <DayRulesCard key={JSON.stringify(ws.policies.attendance)} ws={ws} canEdit={!policyBlock} />
      </div>

      <Panel
        className="mt-4"
        title={
          <span className="flex items-center gap-2">
            <CalendarDays size={15} className="text-ink-3" /> Holiday calendar
          </span>
        }
        description={`${yearHolidays.length} holiday${yearHolidays.length === 1 ? '' : 's'} in ${year}. Holidays are excluded from attendance, beat-plan days and SLA timers.`}
        actions={<Segmented ariaLabel="Year" size="sm" options={years.map((y) => ({ key: y, label: y }))} value={year} onChange={setYear} />}
        bodyClassName="p-0"
      >
        <div className="flex flex-wrap items-end gap-2 border-b border-line px-4 py-3">
          <Field label="Date" error={holErr} className="w-40">
            <Input inputSize="sm" type="date" value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} disabled={!canEdit} invalid={!!holErr} />
          </Field>
          <Field label="Name" className="min-w-[180px] flex-1">
            <Input inputSize="sm" value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })} placeholder="e.g. Gudi Padwa" disabled={!canEdit} onKeyDown={(e) => e.key === 'Enter' && addHoliday()} />
          </Field>
          <Field label="Type" className="w-36">
            <Select selectSize="sm" value={hol.type} onChange={(v) => setHol({ ...hol, type: v as Holiday['type'] })} options={[{ value: 'NATIONAL', label: 'National' }, { value: 'REGIONAL', label: 'Regional' }, { value: 'OPTIONAL', label: 'Optional' }]} disabled={!canEdit} />
          </Field>
          <Button size="sm" icon={Plus} disabled={!canEdit || !hol.date || !hol.name.trim() || !!holErr} title={block ?? undefined} onClick={addHoliday}>
            Add holiday
          </Button>
        </div>
        <DataTable rows={yearHolidays} columns={holCols} rowKey={(h) => h.id} pageSize={15} emptyTitle={`No holidays in ${year}`} emptyDescription="Add national, regional or optional holidays above." rowClassName={(h) => cn(h.date === ws.demoDate && 'bg-brand-50/60')} />
      </Panel>

      {editing && <ShiftDialog key={editing === 'new' ? 'new' : editing.id} ws={ws} shift={editing === 'new' ? null : editing} open onClose={() => setEditing(null)} canEdit={canEdit} />}

      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete shift · ${deleting?.name ?? ''}`}
        tone="danger"
        icon={Trash2}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="danger" disabled={!!deleting && usage(deleting.id) > 0 && !moveTo} onClick={deleteShift}>
              Delete shift
            </Button>
          </>
        }
      >
        {deleting && usage(deleting.id) > 0 ? (
          <>
            <p className="mb-3 text-[13px] text-ink-2">{usage(deleting.id)} active people are on this shift. Move them to:</p>
            <Select value={moveTo} onChange={setMoveTo} options={ws.shifts.filter((s) => s.id !== deleting.id).map((s) => ({ value: s.id, label: `${s.name} (${s.start}–${s.end})` }))} />
          </>
        ) : (
          <p className="text-[13px] text-ink-2">Nobody is on this shift. It will be removed; past attendance keeps its original timings.</p>
        )}
      </Dialog>
    </>
  );
}
