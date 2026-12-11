/**
 * Customer 360 actions: add the customer to an editable beat plan, create a linked task.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ClipboardList, Route } from 'lucide-react';
import type { Customer, Priority, Task, Workspace } from '@/types';
import { addDays, dateRange, fmtShortDate, fmtWeekday, todayISO } from '@/lib/time';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useMe, useScope, useTerm } from '@/hooks';
import { Button, Callout, Dialog, Field, Input, Select, StatusBadge, Textarea } from '@/components/ui';
import { empName } from '@/components/domain/Common';
import { isPlanEditable } from './helpers';
import { addStops, createCustomerTask } from './ops';

export function AddToPlanDialog({ ws, customer, open, onClose, planPath }: { ws: Workspace; customer: Customer; open: boolean; onClose: () => void; planPath: (id: string) => string }) {
  const term = useTerm();
  const scope = useScope();
  const navigate = useNavigate();
  const today = todayISO();
  const plans = useMemo(
    () =>
      ws.beatPlans
        .filter((p) => !p.isTemplate && isPlanEditable(p) && p.endDate >= today && scope.employeeIds.has(p.employeeId))
        .sort((a, b) => Number(b.employeeId === customer.ownerUserId) - Number(a.employeeId === customer.ownerUserId) || a.startDate.localeCompare(b.startDate)),
    [ws.beatPlans, scope.employeeIds, customer.ownerUserId, today],
  );
  const [planId, setPlanId] = useState('');
  const [date, setDate] = useState('');
  const [priority, setPriority] = useState<Priority>(customer.category === 'A' ? 'HIGH' : customer.category === 'B' ? 'MEDIUM' : 'LOW');
  const [purpose, setPurpose] = useState('Relationship call');
  const plan = plans.find((p) => p.id === planId);
  const days = plan ? dateRange(plan.startDate, plan.endDate).filter((d) => d >= today) : [];
  useEffect(() => {
    if (open) setPlanId(plans[0]?.id ?? '');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setDate(days.find((d) => !plan?.stops.some((s) => s.date === d && s.customerId === customer.id)) ?? days[0] ?? '');
  }, [planId]); // eslint-disable-line react-hooks/exhaustive-deps

  const already = plan?.stops.some((s) => s.date === date && s.customerId === customer.id);
  const add = () => {
    const ok = mutateWs((d) => addStops(d as Workspace, planId, [{ customerId: customer.id, date, priority, purpose }]), {
      audit: { module: 'Beat plans', action: 'beat_plan.stop_added', target: `${plan?.code} · ${customer.name}`, after: { date, priority, purpose } },
    });
    if (ok) {
      toast.success(`Added to ${plan?.code}`, `${customer.name} on ${fmtShortDate(date)}`);
      onClose();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={Route}
      title={`Add to ${term.beatPlan.toLowerCase()}`}
      description={`Only draft or returned ${term.beatPlans.toLowerCase()} can take new stops.`}
      footer={
        <>
          {plan && (
            <Button variant="ghost" onClick={() => navigate(planPath(plan.id))}>
              Open plan
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={add} disabled={!plan || !date || already}>
            Add stop
          </Button>
        </>
      }
    >
      {plans.length === 0 ? (
        <Callout tone="info" title={`No editable ${term.beatPlans.toLowerCase()}`}>
          Create a draft {term.beatPlan.toLowerCase()} first, then add {customer.name} to it.
        </Callout>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={term.beatPlan} className="sm:col-span-2">
            <Select value={planId} onChange={setPlanId} options={plans.map((p) => ({ value: p.id, label: `${p.code} · ${empName(ws, p.employeeId)} · ${fmtShortDate(p.startDate)}–${fmtShortDate(p.endDate)}${p.employeeId === customer.ownerUserId ? ' (owner)' : ''}` }))} />
          </Field>
          {plan && (
            <div className="flex items-center gap-2 text-xs text-ink-3 sm:col-span-2">
              <StatusBadge status={plan.status} /> {plan.stops.length} stops planned · {plan.name}
            </div>
          )}
          <Field label="Day">
            <Select value={date} onChange={setDate} options={days.map((d) => ({ value: d, label: `${fmtWeekday(d)} · ${plan?.stops.filter((s) => s.date === d).length ?? 0} stops` }))} />
          </Field>
          <Field label="Priority">
            <Select value={priority} onChange={(v) => setPriority(v as Priority)} options={['HIGH', 'MEDIUM', 'LOW'].map((p) => ({ value: p, label: p.toLowerCase() }))} />
          </Field>
          <Field label="Purpose" className="sm:col-span-2">
            <Input value={purpose} onChange={(e) => setPurpose(e.target.value)} />
          </Field>
          {already && (
            <Callout tone="warning" className="sm:col-span-2">
              {customer.name} is already on this day.
            </Callout>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function CustomerTaskDialog({ ws, customer, open, onClose }: { ws: Workspace; customer: Customer; open: boolean; onClose: () => void }) {
  const term = useTerm();
  const me = useMe();
  const scope = useScope();
  const assignees = useMemo(() => ws.employees.filter((e) => e.status === 'ACTIVE' && scope.employeeIds.has(e.id)).sort((a, b) => a.fullName.localeCompare(b.fullName)), [ws.employees, scope.employeeIds]);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [cat, setCat] = useState('');
  const [assignee, setAssignee] = useState('');
  const [priority, setPriority] = useState<Task['priority']>('MEDIUM');
  const [due, setDue] = useState(addDays(todayISO(), 3));
  useEffect(() => {
    if (!open) return;
    setTitle('');
    setDesc('');
    setCat(ws.taskCategories[0]?.id ?? '');
    setAssignee(customer.ownerUserId && scope.employeeIds.has(customer.ownerUserId) ? customer.ownerUserId : '');
    setDue(addDays(todayISO(), 3));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const category = ws.taskCategories.find((c) => c.id === cat);
  const evidence = category ? Object.entries(category.evidence).filter(([k, v]) => v === true && k !== 'formKey').map(([k]) => k) : [];
  const create = () => {
    let code = '';
    const ok = mutateWs(
      (d) => {
        code = createCustomerTask(d as Workspace, { id: me.id, name: me.fullName }, { customerId: customer.id, title, description: desc, categoryId: cat, assigneeId: assignee, priority, dueDate: due }).code;
      },
      { audit: { module: 'Tasks', action: 'task.created', target: title, after: { customer: customer.name, assignee: empName(ws, assignee), due, priority } } },
    );
    if (ok) {
      toast.success(`${term.task} ${code} created`, `Assigned to ${empName(ws, assignee)}`);
      onClose();
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={ClipboardList}
      title={`New ${term.task.toLowerCase()} for ${customer.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={create} disabled={!title.trim() || !assignee || !cat}>
            Create {term.task.toLowerCase()}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Title" required className="sm:col-span-2">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Install new visi-cooler branding" />
        </Field>
        <Field label="Category" hint={evidence.length ? `Evidence: ${evidence.join(', ')}` : 'No mandatory evidence'}>
          <Select value={cat} onChange={setCat} options={ws.taskCategories.map((c) => ({ value: c.id, label: c.name }))} />
        </Field>
        <Field label="Assignee" required>
          <Select value={assignee} onChange={setAssignee} options={assignees.map((e) => ({ value: e.id, label: `${e.fullName}${e.id === customer.ownerUserId ? ' (owner)' : ''}` }))} placeholder="Select…" />
        </Field>
        <Field label="Priority">
          <Select value={priority} onChange={(v) => setPriority(v as Task['priority'])} options={['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((p) => ({ value: p, label: p.toLowerCase() }))} />
        </Field>
        <Field label="Due date">
          <Input type="date" value={due} min={todayISO()} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Textarea rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}
