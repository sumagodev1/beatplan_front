import { useEffect, useMemo, useState } from 'react';
import { UserX } from 'lucide-react';
import type { Employee, Workspace } from '@/types';
import { directManager } from '@/lib/hierarchy';
import { useTenant, useTerm } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { Button, Callout, Checkbox, Dialog, Field, Select, Textarea } from '@/components/ui';
import { deactivateEmployee } from './employeeOps';

/** Deactivate & transfer dependencies (PRD M3). Supports one or many employees. */
export function DeactivateDialog({ ws, employees, open, onClose, actorName, onDone }: { ws: Workspace; employees: Employee[]; open: boolean; onClose: () => void; actorName: string; onDone?: () => void }) {
  const tenant = useTenant();
  const term = useTerm();
  const [reason, setReason] = useState('');
  const [transferTo, setTransferTo] = useState('');
  const [revoke, setRevoke] = useState(true);
  const single = employees.length === 1 ? employees[0] : null;
  const ids = useMemo(() => new Set(employees.map((e) => e.id)), [employees]);

  useEffect(() => {
    if (!open) return;
    setReason('');
    setRevoke(true);
    setTransferTo(single ? directManager(ws, single.id)?.id ?? '' : '');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const deps = useMemo(() => {
    const customers = ws.customers.filter((c) => c.ownerUserId && ids.has(c.ownerUserId)).length;
    const tasks = ws.tasks.filter((t) => ids.has(t.assigneeId) && ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'RETURNED'].includes(t.status)).length;
    const approvals = ws.approvals.filter((a) => a.status === 'PENDING' && a.steps[a.currentStep]?.approverIds.some((x) => ids.has(x))).length;
    const assignments = ws.assignments.filter((a) => a.effectiveTo === null && ids.has(a.userId)).length;
    const devices = ws.devices.filter((d) => ids.has(d.employeeId) && d.status === 'ACTIVE').length;
    return { customers, tasks, approvals, assignments, devices };
  }, [ws, ids]);

  const candidates = ws.employees.filter((e) => e.status === 'ACTIVE' && !ids.has(e.id));

  const submit = () => {
    let summary = { customers: 0, tasks: 0, rerouted: 0 };
    const ok = mutateWs(
      (d) => {
        for (const e of employees) {
          const r = deactivateEmployee(d, { actor: actorName, tenant }, e.id, { reason: reason.trim(), transferToId: transferTo || null, revokeDevices: revoke });
          summary = { customers: summary.customers + r.customers, tasks: summary.tasks + r.tasks, rerouted: summary.rerouted + r.rerouted };
        }
      },
      {
        audit: {
          module: 'Employees',
          action: 'employee.deactivated',
          target: employees.map((e) => `${e.fullName} (${e.employeeCode})`).join(', '),
          before: { status: 'ACTIVE' },
          after: { status: 'INACTIVE', transferredTo: candidates.find((c) => c.id === transferTo)?.fullName ?? null, devicesRevoked: revoke },
          reason: reason.trim(),
        },
      },
    );
    if (ok) {
      toast.success(
        employees.length === 1 ? `${employees[0].fullName} deactivated` : `${employees.length} ${term.employees.toLowerCase()} deactivated`,
        `${summary.customers} ${term.customers.toLowerCase()} and ${summary.tasks} open ${term.tasks.toLowerCase()} transferred · ${summary.rerouted} approval(s) re-routed · licences released`,
      );
      onDone?.();
      onClose();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      icon={UserX}
      tone="danger"
      size="md"
      title={single ? `Deactivate ${single.fullName}?` : `Deactivate ${employees.length} ${term.employees.toLowerCase()}?`}
      description="Sign-in is blocked immediately. History, visits and audit records are kept."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={submit} disabled={reason.trim().length < 3}>
            Deactivate
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Callout tone="neutral" title="Dependencies">
          {deps.customers} owned {term.customers.toLowerCase()} · {deps.tasks} open {term.tasks.toLowerCase()} · {deps.approvals} pending approvals as approver · {deps.assignments} active node assignment(s) · {deps.devices} bound device(s)
        </Callout>
        <Field label="Transfer owned records to" hint={`${term.customers} ownership and open ${term.tasks.toLowerCase()} move to this person. Pending approvals are re-routed up the hierarchy automatically.`}>
          <Select value={transferTo} onChange={setTransferTo} placeholder="Do not transfer" options={candidates.map((c) => ({ value: c.id, label: `${c.fullName} — ${c.designation}` }))} />
        </Field>
        <Checkbox checked={revoke} onChange={setRevoke} label="Revoke device bindings" description="The mobile app signs out at next sync." />
        <Field label="Reason" required hint="Stored in the immutable audit log">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="e.g. Resigned — last working day 30 Nov" />
        </Field>
      </div>
    </Dialog>
  );
}
