import { useEffect, useMemo, useState } from 'react';
import { UserPlus, UserPen } from 'lucide-react';
import type { Employee, TreeKey, Workspace } from '@/types';
import { levelById, pathOf, treeNodes, type OpCtx } from '@/lib/hierarchy';
import { useTenant, useTerm } from '@/hooks';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { Button, Callout, Dialog, Field, Input, MultiSelect, Select, SimulatedBadge } from '@/components/ui';
import { createEmployee, emptyInput, inputOf, licenceInfo, updateEmployee, validateEmployee, type EmployeeInput } from './employeeOps';

export function nodeOptions(ws: Workspace, tree: TreeKey) {
  return treeNodes(ws, tree)
    .map((n) => ({ value: n.id, label: `${pathOf(ws, n.id).map((p) => p.name).join(' › ')}  ·  ${levelById(ws, n.levelId)?.levelName ?? ''}` }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

export const LANGUAGES: Record<string, string> = { en: 'English', hi: 'Hindi', mr: 'Marathi', gu: 'Gujarati', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', bn: 'Bengali' };

export function useOpCtx(actorName: string): OpCtx {
  const tenant = useTenant();
  return { actor: actorName, tenant };
}

export function EmployeeFormDialog({ ws, open, onClose, employee, actorName, onSaved }: { ws: Workspace; open: boolean; onClose: () => void; employee?: Employee | null; actorName: string; onSaved?: (id: string) => void }) {
  const tenant = useTenant();
  const term = useTerm();
  const [v, setV] = useState<EmployeeInput>(() => (employee ? inputOf(employee) : emptyInput(ws)));
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (open) {
      setV(employee ? inputOf(employee) : emptyInput(ws));
      setTouched(false);
    }
  }, [open, employee?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const errors = useMemo(() => validateEmployee(ws, tenant, v, employee?.id), [ws, tenant, v, employee?.id]);
  const lic = licenceInfo(ws, tenant);
  const blockedByLicence = !employee && lic.remaining <= 0;
  const orgOpts = useMemo(() => nodeOptions(ws, 'ORG_REPORTING'), [ws]);
  const terrOpts = useMemo(() => nodeOptions(ws, 'TERRITORY'), [ws]);
  const set = <K extends keyof EmployeeInput>(k: K, val: EmployeeInput[K]) => setV((p) => ({ ...p, [k]: val }));
  const err = (k: string) => (touched ? errors[k] : undefined);

  const save = () => {
    setTouched(true);
    if (Object.keys(errors).length || blockedByLicence) return;
    const ctx = { actor: actorName, tenant };
    let newId = employee?.id ?? '';
    const ok = mutateWs(
      (d) => {
        if (employee) updateEmployee(d, ctx, employee.id, v);
        else newId = createEmployee(d, ctx, v).id;
      },
      {
        audit: employee
          ? { module: 'Employees', action: 'employee.updated', target: `${v.fullName} (${v.employeeCode})`, before: { designation: employee.designation, grade: employee.grade, roles: employee.roleIds, node: employee.orgNodeId }, after: { designation: v.designation, grade: v.grade, roles: v.roleIds, node: v.orgNodeId } }
          : { module: 'Employees', action: 'employee.created', target: `${v.fullName} (${v.employeeCode})`, after: { mobile: v.mobile, roles: v.roleIds, node: v.orgNodeId } },
      },
    );
    if (ok) {
      toast.success(employee ? `${term.employee} updated` : `${term.employee} created`, employee ? undefined : 'Invitation sent by SMS & email (simulated). Status stays “Invited” until first sign-in.');
      onSaved?.(newId);
      onClose();
    }
  };

  const roles = ws.roles.filter((r) => r.isActive);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      icon={employee ? UserPen : UserPlus}
      title={employee ? `Edit ${employee.fullName}` : `New ${term.employee.toLowerCase()}`}
      description={employee ? `${employee.employeeCode} · changes are recorded in the employee history and audit log` : 'Creates the employee, places them in the hierarchy (quota-checked) and sends an invitation.'}
      footer={
        <>
          {!employee && <SimulatedBadge label="Invite is simulated" className="mr-auto" />}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save} disabled={blockedByLicence}>
            {employee ? 'Save changes' : `Create ${term.employee.toLowerCase()}`}
          </Button>
        </>
      }
    >
      {blockedByLicence && (
        <Callout tone="danger" className="mb-4" title="Licence limit reached">
          All {lic.limit} user licences of the {tenant.planId.toLowerCase()} plan are in use. Deactivate someone or ask Sumago to raise the limit.
        </Callout>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Full name" required error={err('fullName')}>
          <Input value={v.fullName} onChange={(e) => set('fullName', e.target.value)} invalid={Boolean(err('fullName'))} />
        </Field>
        <Field label="Employee code" required error={err('employeeCode')} hint={`Prefix ${ws.company.employeeIdPrefix} from organization settings`}>
          <Input value={v.employeeCode} onChange={(e) => set('employeeCode', e.target.value.toUpperCase())} className="font-mono" invalid={Boolean(err('employeeCode'))} />
        </Field>
        <Field label="Mobile (login)" required error={err('mobile')} hint="Used for OTP sign-in on the mobile app">
          <Input value={v.mobile} inputMode="numeric" maxLength={10} onChange={(e) => set('mobile', e.target.value.replace(/\D/g, ''))} invalid={Boolean(err('mobile'))} />
        </Field>
        <Field label="Email" error={err('email')}>
          <Input type="email" value={v.email} onChange={(e) => set('email', e.target.value)} invalid={Boolean(err('email'))} />
        </Field>
        <Field label="Designation" required error={err('designation')}>
          <Input value={v.designation} onChange={(e) => set('designation', e.target.value)} invalid={Boolean(err('designation'))} />
        </Field>
        <Field label="Department">
          <Input value={v.department} onChange={(e) => set('department', e.target.value)} />
        </Field>
        <Field label="Grade" hint="Drives expense entitlements">
          <Select value={v.grade} onChange={(g) => set('grade', g)} options={ws.expensePolicies.map((p) => ({ value: p.grade, label: `${p.grade} · DA ₹${p.daPerDay}/day` }))} />
        </Field>
        <Field label="Work mode">
          <Select value={v.workMode} onChange={(m) => set('workMode', m as EmployeeInput['workMode'])} options={[{ value: 'FIELD', label: 'Field' }, { value: 'OFFICE', label: 'Office' }, { value: 'HYBRID', label: 'Hybrid' }]} />
        </Field>
        <Field label="Roles" required error={err('roleIds')} hint="Multiple roles are allowed — effective permissions are their union" className="sm:col-span-2">
          <MultiSelect value={v.roleIds} onChange={(ids) => set('roleIds', ids)} options={roles.map((r) => ({ value: r.id, label: `${r.name} · ${r.dataScope.replace(/_/g, ' ').toLowerCase()}` }))} placeholder="Select roles…" />
        </Field>
        <Field label="Reporting position (org node)" error={err('orgNodeId')} hint={v.orgNodeId ? 'Placement is checked against Super Admin hierarchy quotas' : 'Optional — unplaced employees have no manager chain'} className="sm:col-span-2">
          <Select value={v.orgNodeId ?? ''} onChange={(n) => set('orgNodeId', n || null)} options={orgOpts} placeholder="Not placed" invalid={Boolean(errors.orgNodeId)} />
        </Field>
        {errors.orgNodeId && !touched && <Callout tone="warning" className="sm:col-span-2">{errors.orgNodeId}</Callout>}
        <Field label={`${term.territories}`} hint={`Assigned ${term.territories.toLowerCase()} drive TERRITORY_SUBTREE visibility`} className="sm:col-span-2">
          <MultiSelect value={v.territoryNodeIds} onChange={(ids) => set('territoryNodeIds', ids)} options={terrOpts} placeholder={`No ${term.territories.toLowerCase()}`} />
        </Field>
        <Field label="Shift">
          <Select value={v.shiftId} onChange={(s) => set('shiftId', s)} options={ws.shifts.map((s) => ({ value: s.id, label: `${s.name} (${s.start}–${s.end})` }))} />
        </Field>
        <Field label="Base city">
          <Input value={v.city} onChange={(e) => set('city', e.target.value)} />
        </Field>
        <Field label="Joined on">
          <Input type="date" value={v.joinedOn} onChange={(e) => set('joinedOn', e.target.value)} />
        </Field>
        <Field label="App language">
          <Select value={v.language} onChange={(l) => set('language', l)} options={(ws.localization.languagesEnabled.length ? ws.localization.languagesEnabled : ['en']).map((l) => ({ value: l, label: LANGUAGES[l] ?? l }))} />
        </Field>
      </div>
    </Dialog>
  );
}
