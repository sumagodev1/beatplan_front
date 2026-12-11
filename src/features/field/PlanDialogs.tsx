import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { CalendarClock, Copy, Plus, UserRoundCog } from 'lucide-react';
import type { BeatPlan, Workspace } from '@/types';
import { addDays, endOfMonth, startOfMonth, startOfWeek, todayISO } from '@/lib/time';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, useScope, useTerm } from '@/hooks';
import { Button, Checkbox, Dialog, Field, Input, Select, Textarea } from '@/components/ui';
import { PERIOD_LABEL, RECURRENCE_LABEL } from './helpers';
import { copyPlan, createPlan, reassignPlan, reschedulePlan } from './ops';

/** Field employees the acting user may plan for. */
export function usePlannableEmployees(ws: Workspace) {
  const scope = useScope();
  return useMemo(
    () => ws.employees.filter((e) => e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && scope.employeeIds.has(e.id)).sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [ws.employees, scope.employeeIds],
  );
}

function periodEnd(period: BeatPlan['period'], start: string): string {
  if (period === 'DAILY') return start;
  if (period === 'WEEKLY') return addDays(start, 5);
  return endOfMonth(start);
}

export function CreatePlanDialog({ ws, open, onClose, fixedEmployeeId, basePath }: { ws: Workspace; open: boolean; onClose: () => void; fixedEmployeeId?: string; basePath: (id: string) => string }) {
  const term = useTerm();
  const me = useMe();
  const navigate = useNavigate();
  const emps = usePlannableEmployees(ws);
  const nextWeek = addDays(startOfWeek(todayISO()), 7);
  const [employeeId, setEmployeeId] = useState(fixedEmployeeId ?? '');
  const [period, setPeriod] = useState<BeatPlan['period']>('WEEKLY');
  const [recurrence, setRecurrence] = useState<BeatPlan['recurrence']>('NONE');
  const [start, setStart] = useState(nextWeek);
  const [end, setEnd] = useState(addDays(nextWeek, 5));
  const [name, setName] = useState('');
  const [template, setTemplate] = useState(false);
  useEffect(() => {
    if (open) {
      setEmployeeId(fixedEmployeeId ?? emps[0]?.id ?? '');
      setName('');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const setP = (p: BeatPlan['period']) => {
    setPeriod(p);
    const s = p === 'MONTHLY' ? startOfMonth(addDays(endOfMonth(todayISO()), 1)) : p === 'WEEKLY' ? nextWeek : addDays(todayISO(), 1);
    setStart(s);
    setEnd(periodEnd(p, s));
  };
  const emp = ws.employees.find((e) => e.id === employeeId);
  const submit = () => {
    let id = '';
    const ok = mutateWs(
      (d) => {
        id = createPlan(d as Workspace, { id: me.id, name: me.fullName }, { employeeId, name: name || `${emp?.fullName.split(' ')[0] ?? ''} ${term.beatPlan} · ${start.slice(8, 10)}/${start.slice(5, 7)}`, period, recurrence, startDate: start, endDate: end, isTemplate: template }).id;
      },
      { audit: { module: 'Beat plans', action: 'beat_plan.created', target: name || 'New plan', after: { employeeId, period, start, end, recurrence } } },
    );
    if (ok) {
      toast.success(`${term.beatPlan} created`, 'Add stops, then submit for approval.');
      onClose();
      navigate(basePath(id));
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`New ${term.beatPlan.toLowerCase()}`}
      icon={Plus}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!employeeId}>
            Create draft
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!fixedEmployeeId && (
          <Field label={term.employee} required className="sm:col-span-2">
            <Select value={employeeId} onChange={setEmployeeId} options={emps.map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} placeholder="Select…" />
          </Field>
        )}
        <Field label="Name" className="sm:col-span-2" hint="Optional — a name is generated when left blank">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={`e.g. ${term.beat} A — week plan`} />
        </Field>
        <Field label="Period">
          <Select value={period} onChange={(v) => setP(v as BeatPlan['period'])} options={(Object.keys(PERIOD_LABEL) as BeatPlan['period'][]).map((k) => ({ value: k, label: PERIOD_LABEL[k] }))} />
        </Field>
        <Field label="Recurrence" hint="Recurring plans are re-created from this one by the scheduler">
          <Select value={recurrence} onChange={(v) => setRecurrence(v as BeatPlan['recurrence'])} options={(Object.keys(RECURRENCE_LABEL) as BeatPlan['recurrence'][]).map((k) => ({ value: k, label: RECURRENCE_LABEL[k] }))} />
        </Field>
        <Field label="Start date">
          <Input
            type="date"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              setEnd(periodEnd(period, e.target.value));
            }}
          />
        </Field>
        <Field label="End date">
          <Input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
        </Field>
        <Checkbox className="sm:col-span-2" checked={template} onChange={setTemplate} label="Save as reusable template" description="Templates are not submitted; copy them into real plans." />
      </div>
    </Dialog>
  );
}

export function CopyPlanDialog({ ws, plan, open, onClose, basePath, allowOtherEmployee = true }: { ws: Workspace; plan: BeatPlan | null; open: boolean; onClose: () => void; basePath: (id: string) => string; allowOtherEmployee?: boolean }) {
  const term = useTerm();
  const me = useMe();
  const navigate = useNavigate();
  const emps = usePlannableEmployees(ws);
  const [employeeId, setEmployeeId] = useState('');
  const [start, setStart] = useState('');
  const [asTemplate, setAsTemplate] = useState(false);
  useEffect(() => {
    if (plan && open) {
      setEmployeeId(plan.employeeId);
      const w = startOfWeek(plan.startDate);
      const next = addDays(startOfWeek(todayISO()), 7);
      setStart(plan.isTemplate ? next : w < next ? next : addDays(w, 7));
      setAsTemplate(false);
    }
  }, [plan, open]);
  if (!plan) return null;
  const submit = () => {
    let id = '';
    const ok = mutateWs(
      (d) => {
        id = copyPlan(d as Workspace, { id: me.id, name: me.fullName }, plan.id, { employeeId, startDate: start, asTemplate }).id;
      },
      { audit: { module: 'Beat plans', action: 'beat_plan.copied', target: plan.code, after: { employeeId, start, asTemplate } } },
    );
    if (ok) {
      toast.success(asTemplate ? 'Saved as template' : `${term.beatPlan} copied`, `Stops shifted to start ${start}.`);
      onClose();
      navigate(basePath(id));
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={Copy}
      title={`Copy ${plan.code}`}
      description={`${plan.stops.length} stops are copied and shifted to the new start date as a draft.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!start || !employeeId}>
            Copy
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {allowOtherEmployee && (
          <Field label={term.employee}>
            <Select value={employeeId} onChange={setEmployeeId} options={emps.map((e) => ({ value: e.id, label: e.fullName }))} />
          </Field>
        )}
        <Field label="New start date" hint={`Original: ${plan.startDate} → ${plan.endDate}`}>
          <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Checkbox checked={asTemplate} onChange={setAsTemplate} label="Save the copy as a template" />
      </div>
    </Dialog>
  );
}

export function ReassignPlanDialog({ ws, plan, open, onClose }: { ws: Workspace; plan: BeatPlan | null; open: boolean; onClose: () => void }) {
  const term = useTerm();
  const me = useMe();
  const emps = usePlannableEmployees(ws);
  const [employeeId, setEmployeeId] = useState('');
  const [reason, setReason] = useState('');
  useEffect(() => {
    if (open) {
      setEmployeeId('');
      setReason('');
    }
  }, [open]);
  if (!plan) return null;
  const submit = () => {
    const ok = mutateWs((d) => reassignPlan(d as Workspace, { id: me.id, name: me.fullName }, plan.id, employeeId, reason), {
      audit: { module: 'Beat plans', action: 'beat_plan.reassigned', target: plan.code, before: { employeeId: plan.employeeId }, after: { employeeId }, reason },
    });
    if (ok) {
      toast.success(`${term.beatPlan} reassigned`);
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={UserRoundCog}
      title={`Reassign ${plan.code}`}
      description={plan.status === 'SUBMITTED' ? 'The pending approval is cancelled and the new owner must resubmit.' : `Future stops move to the new ${term.employee.toLowerCase()}; completed visits stay with the original owner.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!employeeId || reason.trim().length < 3}>
            Reassign
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={`New ${term.employee.toLowerCase()}`} required>
          <Select value={employeeId} onChange={setEmployeeId} placeholder="Select…" options={emps.filter((e) => e.id !== plan.employeeId).map((e) => ({ value: e.id, label: `${e.fullName} · ${e.designation}` }))} />
        </Field>
        <Field label="Reason" required>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. Covering for leave" />
        </Field>
      </div>
    </Dialog>
  );
}

export function ReschedulePlanDialog({ ws, plan, open, onClose }: { ws: Workspace; plan: BeatPlan | null; open: boolean; onClose: () => void }) {
  const term = useTerm();
  const me = useMe();
  const [start, setStart] = useState('');
  useEffect(() => {
    if (plan && open) setStart(addDays(plan.startDate, 7));
  }, [plan, open]);
  if (!plan) return null;
  void ws;
  const submit = () => {
    const ok = mutateWs((d) => reschedulePlan(d as Workspace, { id: me.id, name: me.fullName }, plan.id, start), {
      audit: { module: 'Beat plans', action: 'beat_plan.rescheduled', target: plan.code, before: { startDate: plan.startDate }, after: { startDate: start } },
    });
    if (ok) {
      toast.success(`${term.beatPlan} rescheduled`);
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={CalendarClock}
      title={`Reschedule ${plan.code}`}
      description="All stops that have not been executed shift by the same number of days."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!start || start === plan.startDate}>
            Reschedule
          </Button>
        </>
      }
    >
      <Field label="New start date" hint={`Current: ${plan.startDate} → ${plan.endDate}`}>
        <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
      </Field>
    </Dialog>
  );
}
