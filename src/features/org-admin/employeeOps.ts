/**
 * Employee master operations (M3) — run inside mutateWs recipes. Node placement goes through the
 * hierarchy engine (opAssign / opEndAssignment) so Super Admin quotas and effective-dated
 * assignment history are always respected.
 */
import type { Employee, Tenant, Workspace } from '@/types';
import { activeAssignments, checkAssign, nodeById, opAssign, opEndAssignment, type OpCtx } from '@/lib/hierarchy';
import { rerouteOrphanedApprovals } from '@/lib/approvals';
import { nowISO, todayISO } from '@/lib/time';
import { uid } from '@/lib/utils';

export const MOBILE_RE = /^[6-9]\d{9}$/;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface EmployeeInput {
  fullName: string;
  employeeCode: string;
  mobile: string;
  email: string;
  designation: string;
  department: string;
  grade: string;
  roleIds: string[];
  orgNodeId: string | null;
  territoryNodeIds: string[];
  shiftId: string;
  workMode: Employee['workMode'];
  city: string;
  joinedOn: string;
  language: string;
}

export function emptyInput(ws: Workspace): EmployeeInput {
  return {
    fullName: '',
    employeeCode: nextEmployeeCode(ws),
    mobile: '',
    email: '',
    designation: '',
    department: '',
    grade: ws.expensePolicies[0]?.grade ?? 'G1',
    roleIds: [],
    orgNodeId: null,
    territoryNodeIds: [],
    shiftId: ws.shifts[0]?.id ?? '',
    workMode: 'FIELD',
    city: ws.company.city,
    joinedOn: todayISO(),
    language: ws.localization.language,
  };
}

export function inputOf(e: Employee): EmployeeInput {
  return {
    fullName: e.fullName,
    employeeCode: e.employeeCode,
    mobile: e.mobile,
    email: e.email,
    designation: e.designation,
    department: e.department,
    grade: e.grade,
    roleIds: [...e.roleIds],
    orgNodeId: e.orgNodeId,
    territoryNodeIds: [...e.territoryNodeIds],
    shiftId: e.shiftId,
    workMode: e.workMode,
    city: e.city,
    joinedOn: e.joinedOn,
    language: e.language,
  };
}

export function nextEmployeeCode(ws: Workspace, extraTaken: string[] = []): string {
  const prefix = ws.company.employeeIdPrefix || 'EMP';
  const taken = new Set([...ws.employees.map((e) => e.employeeCode), ...extraTaken]);
  let max = 1000;
  for (const code of taken) {
    if (code.startsWith(prefix)) {
      const n = Number(code.slice(prefix.length));
      if (Number.isFinite(n)) max = Math.max(max, n);
    }
  }
  let next = max + 1;
  while (taken.has(`${prefix}${next}`)) next++;
  return `${prefix}${next}`;
}

/** Licences in use: every employee who is not deactivated (active + invited). */
export function licenceInfo(ws: Workspace, tenant: Tenant) {
  const used = ws.employees.filter((e) => e.status !== 'INACTIVE').length;
  const limit = tenant.limits.maxUsers;
  return { used, limit, remaining: limit === null ? Infinity : Math.max(0, limit - used) };
}

export function validateEmployee(ws: Workspace, tenant: Tenant, input: EmployeeInput, selfId?: string): Record<string, string> {
  const err: Record<string, string> = {};
  const others = ws.employees.filter((e) => e.id !== selfId);
  if (!input.fullName.trim()) err.fullName = 'Name is required';
  if (!input.employeeCode.trim()) err.employeeCode = 'Employee code is required';
  else if (others.some((e) => e.employeeCode.toLowerCase() === input.employeeCode.trim().toLowerCase())) err.employeeCode = 'Code already used by another employee';
  if (!MOBILE_RE.test(input.mobile)) err.mobile = 'Enter a valid 10-digit Indian mobile number';
  else if (others.some((e) => e.mobile === input.mobile)) err.mobile = 'Mobile number already registered (used for OTP login)';
  if (input.email && !EMAIL_RE.test(input.email)) err.email = 'Enter a valid email';
  else if (input.email && others.some((e) => e.email.toLowerCase() === input.email.toLowerCase())) err.email = 'Email already used by another employee';
  if (!input.designation.trim()) err.designation = 'Designation is required';
  if (input.roleIds.length === 0) err.roleIds = 'Assign at least one role';
  const current = selfId ? ws.employees.find((e) => e.id === selfId) : undefined;
  if (input.orgNodeId && input.orgNodeId !== current?.orgNodeId) {
    const q = checkAssign(ws, tenant, input.orgNodeId, selfId ?? '__new__');
    if (q) err.orgNodeId = q;
  }
  return err;
}

function leaveBalancesFor(ws: Workspace): Record<string, number> {
  const out: Record<string, number> = {};
  for (const lt of ws.leaveTypes) out[lt.code] = lt.accrual === 'MONTHLY' ? Math.round(lt.annualQuota / 12) : lt.annualQuota;
  return out;
}

export function createEmployee(d: Workspace, ctx: OpCtx, input: EmployeeInput, opts: { status?: Employee['status']; id?: string } = {}): Employee {
  const id = opts.id ?? uid('emp');
  const e: Employee = {
    id,
    employeeCode: input.employeeCode.trim(),
    fullName: input.fullName.trim(),
    mobile: input.mobile.trim(),
    email: input.email.trim(),
    designation: input.designation.trim(),
    department: input.department.trim() || 'Sales',
    grade: input.grade,
    roleIds: [...input.roleIds],
    orgNodeId: null,
    territoryNodeIds: [...input.territoryNodeIds],
    status: opts.status ?? 'INVITED',
    workMode: input.workMode,
    shiftId: input.shiftId,
    city: input.city,
    joinedOn: input.joinedOn || todayISO(),
    policyOverride: {},
    language: input.language || 'en',
    quietHours: { enabled: false, start: '21:00', end: '07:00' },
    customData: {},
    history: [],
    leaveBalances: leaveBalancesFor(d),
  };
  d.employees.push(e);
  const draft = d.employees[d.employees.length - 1];
  if (input.orgNodeId) {
    opAssign(d, ctx, { nodeId: input.orgNodeId, userId: id, roleId: input.roleIds[0], isPrimary: true, note: 'Placed at creation' });
  }
  draft.history = [{ id: uid('hist'), at: nowISO(), field: 'STATUS', from: '—', to: draft.status, by: ctx.actor }, ...draft.history];
  return draft;
}

export function updateEmployee(d: Workspace, ctx: OpCtx, id: string, input: EmployeeInput) {
  const e = d.employees.find((x) => x.id === id);
  if (!e) throw new Error('Employee not found');
  const hist = (field: Employee['history'][number]['field'], from: string, to: string) => e.history.unshift({ id: uid('hist'), at: nowISO(), field, from, to, by: ctx.actor });
  const roleName = (rid: string) => d.roles.find((r) => r.id === rid)?.name ?? rid;
  const nodeName = (nid: string | null) => (nid ? nodeById(d, nid)?.name ?? nid : '—');

  if (JSON.stringify([...e.roleIds].sort()) !== JSON.stringify([...input.roleIds].sort())) hist('ROLE', e.roleIds.map(roleName).join(', ') || '—', input.roleIds.map(roleName).join(', '));
  if (e.grade !== input.grade) hist('GRADE', e.grade, input.grade);
  if (JSON.stringify([...e.territoryNodeIds].sort()) !== JSON.stringify([...input.territoryNodeIds].sort()))
    hist('TERRITORY', e.territoryNodeIds.map(nodeName).join(', ') || '—', input.territoryNodeIds.map(nodeName).join(', ') || '—');

  Object.assign(e, {
    employeeCode: input.employeeCode.trim(),
    fullName: input.fullName.trim(),
    mobile: input.mobile.trim(),
    email: input.email.trim(),
    designation: input.designation.trim(),
    department: input.department.trim(),
    grade: input.grade,
    roleIds: [...input.roleIds],
    territoryNodeIds: [...input.territoryNodeIds],
    shiftId: input.shiftId,
    workMode: input.workMode,
    city: input.city,
    joinedOn: input.joinedOn,
    language: input.language,
  });

  if (input.orgNodeId !== e.orgNodeId) {
    // End the current primary reporting placement (effective_to = now) and place at the new node.
    for (const a of activeAssignments(d).filter((x) => x.userId === id && nodeById(d, x.nodeId)?.treeKey === 'ORG_REPORTING')) {
      opEndAssignment(d, ctx, a.id);
    }
    if (input.orgNodeId) opAssign(d, ctx, { nodeId: input.orgNodeId, userId: id, roleId: input.roleIds[0], isPrimary: true, note: 'Transfer from employee master' });
    else {
      hist('NODE', nodeName(e.orgNodeId), '—');
      e.orgNodeId = null;
    }
    rerouteOrphanedApprovals(d, ctx.actor);
  }
}

export interface DeactivateOptions {
  reason: string;
  transferToId: string | null;
  revokeDevices: boolean;
}

/** Deactivate & transfer dependencies (customers, open tasks), close assignments, reroute approvals. */
export function deactivateEmployee(d: Workspace, ctx: OpCtx, id: string, o: DeactivateOptions) {
  const e = d.employees.find((x) => x.id === id);
  if (!e) throw new Error('Employee not found');
  if (e.status === 'INACTIVE') throw new Error(`${e.fullName} is already inactive`);
  if (d.roles.find((r) => r.isSystem && r.name === 'Org Admin' && e.roleIds.includes(r.id))) {
    const otherAdmins = d.employees.filter((x) => x.id !== id && x.status === 'ACTIVE' && x.roleIds.some((rid) => d.roles.find((r) => r.id === rid)?.isSystem));
    if (otherAdmins.length === 0) throw new Error('At least one active Org Admin must remain.');
  }
  let customers = 0;
  let tasks = 0;
  if (o.transferToId) {
    for (const c of d.customers) if (c.ownerUserId === id) {
      c.ownerUserId = o.transferToId;
      customers++;
    }
    for (const t of d.tasks)
      if (t.assigneeId === id && ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'RETURNED'].includes(t.status)) {
        t.assigneeId = o.transferToId;
        t.activity.push({ id: uid('act'), at: nowISO(), actorId: 'system', type: 'COMMENT', text: `Re-assigned by ${ctx.actor} on deactivation of ${e.fullName}` });
        tasks++;
      }
  }
  for (const a of activeAssignments(d).filter((x) => x.userId === id)) opEndAssignment(d, ctx, a.id);
  if (o.revokeDevices) for (const dev of d.devices) if (dev.employeeId === id && dev.status === 'ACTIVE') dev.status = 'REVOKED';
  e.history.unshift({ id: uid('hist'), at: nowISO(), field: 'STATUS', from: e.status, to: 'INACTIVE', by: ctx.actor });
  e.status = 'INACTIVE';
  e.deactivatedOn = todayISO();
  e.orgNodeId = null;
  const rerouted = rerouteOrphanedApprovals(d, ctx.actor);
  return { customers, tasks, rerouted };
}

/** First sign-in of an invited employee: the invitation counts as accepted and the account becomes Active. */
export function acceptInvite(d: Workspace, ctx: OpCtx, id: string, via: string) {
  const e = d.employees.find((x) => x.id === id);
  if (!e || e.status !== 'INVITED') return false;
  e.history.unshift({ id: uid('hist'), at: nowISO(), field: 'STATUS', from: 'INVITED', to: `ACTIVE (${via})`, by: ctx.actor });
  e.status = 'ACTIVE';
  return true;
}

export function reactivateEmployee(d: Workspace, ctx: OpCtx, id: string) {
  const e = d.employees.find((x) => x.id === id);
  if (!e) throw new Error('Employee not found');
  e.history.unshift({ id: uid('hist'), at: nowISO(), field: 'STATUS', from: e.status, to: 'ACTIVE', by: ctx.actor });
  e.status = 'ACTIVE';
  e.deactivatedOn = undefined;
}

/** Compare dotted versions: -1 / 0 / 1. */
export function cmpVersion(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
