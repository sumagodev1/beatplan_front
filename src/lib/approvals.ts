/**
 * Dynamic Approval & Rule Engine (PRD §2 engine 6, §6.1).
 * A JSONLogic rule is matched per request type; each rule level resolves approvers by
 * Back-Traversal (N reporting levels up), role or named users, applies delegation, and
 * enforces ANY/ALL quorum with SLA escalation and Org Admin fallback.
 */
import type {
  ApprovalLevelDef,
  ApprovalRequest,
  ApprovalRequestType,
  ApprovalRule,
  ApprovalStep,
  Workspace,
} from '@/types';
import { activeAssignments, levelById, managerChain } from './hierarchy';
import { truthy } from './jsonlogic';
import { notify } from './notify';
import { isOrgAdmin, orgAdmins, userRoleIds } from './rbac';
import { addMinutes, dateRange, nowISO, todayISO } from './time';
import { uid } from './utils';

export interface RequestTypeMeta {
  label: string;
  icon: string;
  link: string;
  contextFields: { key: string; label: string; kind: 'number' | 'text' }[];
}

export const REQUEST_TYPES: Record<ApprovalRequestType, RequestTypeMeta> = {
  BEAT_PLAN: { label: 'Beat plan', icon: 'Route', link: 'beat-plans', contextFields: [{ key: 'stops', label: 'Number of stops', kind: 'number' }, { key: 'days', label: 'Plan days', kind: 'number' }] },
  LEAVE: { label: 'Leave', icon: 'CalendarDays', link: 'leave', contextFields: [{ key: 'days', label: 'Leave days', kind: 'number' }, { key: 'leaveType', label: 'Leave type', kind: 'text' }] },
  ATTENDANCE_CORRECTION: { label: 'Attendance correction', icon: 'Clock', link: 'attendance', contextFields: [{ key: 'daysAgo', label: 'Days since punch', kind: 'number' }] },
  CUSTOMER_ONBOARDING: { label: 'Customer onboarding', icon: 'UserPlus', link: 'customers', contextFields: [{ key: 'category', label: 'Class', kind: 'text' }, { key: 'customerType', label: 'Customer type', kind: 'text' }] },
  ORDER: { label: 'Order', icon: 'ShoppingCart', link: 'approvals', contextFields: [{ key: 'amount', label: 'Order value', kind: 'number' }] },
  TASK: { label: 'Task closure', icon: 'ListTodo', link: 'tasks', contextFields: [{ key: 'priority', label: 'Priority', kind: 'text' }] },
  EXPENSE: { label: 'Expense claim', icon: 'Receipt', link: 'expenses', contextFields: [{ key: 'amount', label: 'Claim amount', kind: 'number' }, { key: 'violations', label: 'Policy violations', kind: 'number' }, { key: 'grade', label: 'Employee grade', kind: 'text' }] },
  UNPLANNED_VISIT: { label: 'Unplanned visit', icon: 'MapPinPlus', link: 'visits', contextFields: [{ key: 'distanceM', label: 'Distance from customer (m)', kind: 'number' }] },
};

export function matchRule(ws: Workspace, type: ApprovalRequestType, context: Record<string, unknown>): ApprovalRule | undefined {
  return ws.approvalRules
    .filter((r) => r.isActive && r.requestType === type)
    .sort((a, b) => a.priority - b.priority)
    .find((r) => truthy(r.condition, context));
}

function activeDelegate(ws: Workspace, userId: string, type: ApprovalRequestType): string | null {
  const today = todayISO();
  const d = ws.delegations.find(
    (x) => x.active && x.fromUserId === userId && x.startsOn <= today && x.endsOn >= today && (x.types === 'ALL' || x.types.includes(type)),
  );
  return d ? d.toUserId : null;
}

export interface ResolvedLevel {
  approverIds: string[];
  via: ApprovalStep['resolvedVia'];
  label: string;
  nodeName?: string;
  delegations: { fromUserId: string; toUserId: string }[];
}

export function resolveLevel(ws: Workspace, level: ApprovalLevelDef, requesterId: string, type: ApprovalRequestType, fallback: boolean): ResolvedLevel {
  let ids: string[] = [];
  let via: ApprovalStep['resolvedVia'] = 'BACK_TRAVERSAL';
  let label = '';
  let nodeName: string | undefined;
  if (level.approverType === 'BACK_TRAVERSAL') {
    const chain = managerChain(ws, requesterId);
    const link = chain[level.upLevels - 1];
    if (link) {
      ids = link.users.filter((u) => u.status === 'ACTIVE').map((u) => u.id);
      nodeName = link.node.name;
      label = `${level.upLevels} level${level.upLevels > 1 ? 's' : ''} up · ${levelById(ws, link.node.levelId)?.levelName ?? ''}`;
    }
  } else if (level.approverType === 'ROLE') {
    via = 'ROLE';
    ids = ws.employees.filter((e) => e.status === 'ACTIVE' && userRoleIds(ws, e.id).includes(level.roleId ?? '')).map((e) => e.id);
    label = `Role · ${ws.roles.find((r) => r.id === level.roleId)?.name ?? 'Unknown role'}`;
  } else {
    via = 'USER';
    ids = (level.userIds ?? []).filter((id) => ws.employees.some((e) => e.id === id && e.status === 'ACTIVE'));
    label = 'Named approver(s)';
  }
  ids = ids.filter((id) => id !== requesterId);
  if (ids.length === 0 && fallback) {
    ids = orgAdmins(ws).map((e) => e.id).filter((id) => id !== requesterId);
    via = 'FALLBACK';
    label = 'Org Admin fallback';
    nodeName = undefined;
  }
  const delegations: ResolvedLevel['delegations'] = [];
  ids = ids.map((id) => {
    const to = activeDelegate(ws, id, type);
    if (to && to !== requesterId) {
      delegations.push({ fromUserId: id, toUserId: to });
      return to;
    }
    return id;
  });
  return { approverIds: Array.from(new Set(ids)), via, label, nodeName, delegations };
}

export function buildRoute(ws: Workspace, rule: ApprovalRule | undefined, requesterId: string, type: ApprovalRequestType, createdAt: string): ApprovalStep[] {
  const levels: ApprovalLevelDef[] = rule?.levels.length
    ? rule.levels
    : [{ id: 'default', levelNo: 1, approverType: 'BACK_TRAVERSAL', upLevels: 1, quorum: 'ANY', slaHours: 24, onSlaBreach: 'ESCALATE_NEXT' }];
  const steps: ApprovalStep[] = [];
  for (const lvl of levels.slice().sort((a, b) => a.levelNo - b.levelNo)) {
    const r = resolveLevel(ws, lvl, requesterId, type, rule?.fallbackToOrgAdmin ?? true);
    if (r.approverIds.length === 0) continue;
    // Skip a level whose approvers exactly repeat the previous level (e.g. fallback twice).
    const prev = steps[steps.length - 1];
    if (prev && prev.approverIds.join() === r.approverIds.join()) continue;
    steps.push({
      levelNo: steps.length + 1,
      label: r.label,
      approverIds: r.approverIds,
      quorum: lvl.quorum,
      status: steps.length === 0 ? 'PENDING' : 'WAITING',
      decisions: [],
      dueAt: addMinutes(createdAt, lvl.slaHours * 60),
      resolvedVia: r.via,
      nodeName: r.nodeName,
      slaHours: lvl.slaHours,
      onSlaBreach: lvl.onSlaBreach,
      delegations: r.delegations.length ? r.delegations : undefined,
    });
  }
  return steps;
}

export interface CreateApprovalInput {
  type: ApprovalRequestType;
  refId: string;
  title: string;
  summary: string;
  requesterId: string;
  amount?: number;
  context?: Record<string, string | number>;
  createdAt?: string;
}

export function createApproval(ws: Workspace, input: CreateApprovalInput): ApprovalRequest {
  const createdAt = input.createdAt ?? nowISO();
  const context: Record<string, string | number> = { ...(input.context ?? {}) };
  if (input.amount !== undefined) context.amount = input.amount;
  const rule = matchRule(ws, input.type, context);
  const steps = buildRoute(ws, rule, input.requesterId, input.type, createdAt);
  const requester = ws.employees.find((e) => e.id === input.requesterId);
  const req: ApprovalRequest = {
    id: uid('apr'),
    code: `APR-${String(1001 + ws.approvals.length)}`,
    type: input.type,
    refId: input.refId,
    title: input.title,
    summary: input.summary,
    requesterId: input.requesterId,
    amount: input.amount,
    context,
    ruleId: rule?.id,
    ruleName: rule?.name ?? 'Default: direct manager',
    status: 'PENDING',
    currentStep: 0,
    steps,
    createdAt,
    updatedAt: createdAt,
    history: [{ at: createdAt, actor: requester?.fullName ?? 'System', text: `Submitted · matched rule “${rule?.name ?? 'Default'}” · ${steps.length} level(s)` }],
  };
  ws.approvals.unshift(req);
  if (steps.length === 0) {
    req.status = 'APPROVED';
    req.history.push({ at: createdAt, actor: 'Rule engine', text: 'No approver resolved — auto-approved by policy' });
    applyOutcome(ws, req, 'System');
  } else {
    notify(ws, steps[0].approverIds, {
      title: `${REQUEST_TYPES[input.type].label} awaiting your approval`,
      body: `${requester?.fullName ?? 'Someone'}: ${input.title}`,
      eventKey: 'approval.requested',
      module: 'Approvals',
      link: 'approvals',
      priority: 'HIGH',
      mandatory: true,
      at: createdAt,
    });
  }
  return req;
}

export function currentStep(req: ApprovalRequest): ApprovalStep | undefined {
  return req.status === 'PENDING' ? req.steps[req.currentStep] : undefined;
}

export function canAct(ws: Workspace, req: ApprovalRequest, userId: string): boolean {
  const step = currentStep(req);
  if (!step) return false;
  if (step.decisions.some((d) => d.userId === userId)) return false;
  return step.approverIds.includes(userId) || isOrgAdmin(ws, userId);
}

export function pendingFor(ws: Workspace, userId: string): ApprovalRequest[] {
  return ws.approvals.filter((r) => {
    const s = currentStep(r);
    return !!s && s.approverIds.includes(userId) && !s.decisions.some((d) => d.userId === userId);
  });
}

export function isStepOverdue(step: ApprovalStep | undefined, ref = nowISO()): boolean {
  return !!step && step.status === 'PENDING' && step.dueAt < ref;
}

function activateNext(ws: Workspace, req: ApprovalRequest, at: string) {
  const next = req.steps[req.currentStep + 1];
  if (!next) return false;
  req.currentStep += 1;
  next.status = 'PENDING';
  next.dueAt = addMinutes(at, next.slaHours * 60);
  const requester = ws.employees.find((e) => e.id === req.requesterId);
  notify(ws, next.approverIds, {
    title: `${REQUEST_TYPES[req.type].label} awaiting your approval (level ${next.levelNo})`,
    body: `${requester?.fullName ?? 'Someone'}: ${req.title}`,
    eventKey: 'approval.requested',
    module: 'Approvals',
    link: 'approvals',
    priority: 'HIGH',
    mandatory: true,
    at,
  });
  return true;
}

export function decide(
  ws: Workspace,
  requestId: string,
  actorId: string,
  decision: 'APPROVED' | 'REJECTED' | 'RETURNED',
  comment?: string,
): { ok: boolean; message: string } {
  const req = ws.approvals.find((r) => r.id === requestId);
  if (!req) return { ok: false, message: 'Request not found' };
  const step = currentStep(req);
  if (!step) return { ok: false, message: 'Request is no longer pending' };
  if (!canAct(ws, req, actorId)) return { ok: false, message: 'You are not an approver at this level' };
  if ((decision === 'REJECTED' || decision === 'RETURNED') && !comment?.trim()) return { ok: false, message: 'A comment is required to reject or return' };
  const at = nowISO();
  const actor = ws.employees.find((e) => e.id === actorId);
  const override = !step.approverIds.includes(actorId);
  const delegatedFrom = step.delegations?.find((d) => d.toUserId === actorId)?.fromUserId;
  step.decisions.push({ userId: actorId, decision, comment, at, onBehalfOf: delegatedFrom });
  req.updatedAt = at;
  const who = `${actor?.fullName ?? 'Approver'}${override ? ' (Org Admin override)' : ''}${delegatedFrom ? ` on behalf of ${ws.employees.find((e) => e.id === delegatedFrom)?.fullName}` : ''}`;
  req.history.push({ at, actor: who, text: `${decision === 'APPROVED' ? 'Approved' : decision === 'REJECTED' ? 'Rejected' : 'Returned'} at level ${step.levelNo}${comment ? ` — “${comment}”` : ''}` });

  if (decision !== 'APPROVED') {
    step.status = decision;
    req.status = decision;
    applyOutcome(ws, req, actor?.fullName ?? 'Approver', comment);
    return { ok: true, message: decision === 'REJECTED' ? 'Request rejected' : 'Returned to requester' };
  }
  const approvedIds = new Set(step.decisions.filter((d) => d.decision === 'APPROVED').map((d) => d.userId));
  const quorumMet = override || step.quorum === 'ANY' || step.approverIds.every((id) => approvedIds.has(id));
  if (!quorumMet) {
    return { ok: true, message: `Recorded — waiting for ${step.approverIds.length - approvedIds.size} more approver(s) (ALL quorum)` };
  }
  step.status = 'APPROVED';
  if (activateNext(ws, req, at)) return { ok: true, message: `Approved — moved to level ${req.currentStep + 1}` };
  req.status = 'APPROVED';
  applyOutcome(ws, req, actor?.fullName ?? 'Approver');
  return { ok: true, message: 'Final approval recorded' };
}

/** SLA escalation (or manual escalation): moves to the next level, else to Org Admin. */
export function escalate(ws: Workspace, requestId: string, actor: string, reason: string) {
  const req = ws.approvals.find((r) => r.id === requestId);
  const step = req && currentStep(req);
  if (!req || !step) return;
  const at = nowISO();
  step.status = 'ESCALATED';
  req.history.push({ at, actor, text: `Escalated from level ${step.levelNo}: ${reason}` });
  if (!activateNext(ws, req, at)) {
    const admins = orgAdmins(ws).map((e) => e.id).filter((id) => id !== req.requesterId);
    req.steps.push({
      levelNo: req.steps.length + 1,
      label: 'Org Admin fallback',
      approverIds: admins,
      quorum: 'ANY',
      status: 'PENDING',
      decisions: [],
      dueAt: addMinutes(at, 24 * 60),
      resolvedVia: 'FALLBACK',
      slaHours: 24,
      onSlaBreach: 'REMIND',
    });
    req.currentStep = req.steps.length - 1;
    notify(ws, admins, { title: 'Escalated approval', body: req.title, eventKey: 'approval.escalated', module: 'Approvals', link: 'approvals', priority: 'HIGH', mandatory: true, at });
  }
  req.updatedAt = at;
}

/** Simulated SLA scheduler: processes overdue pending steps per their breach policy. */
export function runSlaCheck(ws: Workspace): { reminded: number; escalated: number } {
  let reminded = 0;
  let escalated = 0;
  const ref = nowISO();
  for (const req of ws.approvals) {
    const step = currentStep(req);
    if (!step || step.dueAt >= ref) continue;
    if (step.onSlaBreach === 'REMIND') {
      notify(ws, step.approverIds, { title: 'Approval SLA breached', body: `${req.code} · ${req.title}`, eventKey: 'approval.sla_breached', module: 'Approvals', link: 'approvals', priority: 'HIGH', mandatory: true });
      step.dueAt = addMinutes(ref, step.slaHours * 60);
      req.history.push({ at: ref, actor: 'SLA scheduler', text: `Reminder sent to level ${step.levelNo} approvers` });
      reminded++;
    } else {
      escalate(ws, req.id, 'SLA scheduler', `SLA of ${step.slaHours}h breached`);
      escalated++;
    }
  }
  return { reminded, escalated };
}

/** After a restructure, pending steps whose approvers lost their node auto-escalate via back-traversal. */
export function rerouteOrphanedApprovals(ws: Workspace, actor: string): number {
  const assigned = new Set(activeAssignments(ws).map((a) => a.userId));
  let moved = 0;
  for (const req of ws.approvals) {
    const step = currentStep(req);
    if (!step || step.resolvedVia !== 'BACK_TRAVERSAL') continue;
    if (step.approverIds.some((id) => assigned.has(id))) continue;
    const chain = managerChain(ws, req.requesterId);
    const target = chain[0];
    const ids = target ? target.users.map((u) => u.id) : orgAdmins(ws).map((e) => e.id);
    step.approverIds = ids.filter((id) => id !== req.requesterId);
    step.resolvedVia = target ? 'BACK_TRAVERSAL' : 'FALLBACK';
    step.nodeName = target?.node.name;
    step.label = target ? 'Re-routed after restructure' : 'Org Admin fallback';
    req.history.push({ at: nowISO(), actor, text: `Approver node removed — auto-escalated to ${target ? target.node.name : 'Org Admin'}` });
    moved++;
  }
  return moved;
}

/** Side effects on the source record when a request reaches a terminal state. */
export function applyOutcome(ws: Workspace, req: ApprovalRequest, actor: string, comment?: string) {
  const at = nowISO();
  const ok = req.status === 'APPROVED';
  const returned = req.status === 'RETURNED';
  const verb = ok ? 'approved' : returned ? 'returned' : 'rejected';
  switch (req.type) {
    case 'BEAT_PLAN': {
      const plan = ws.beatPlans.find((p) => p.id === req.refId);
      if (plan) {
        plan.status = ok ? (plan.startDate <= todayISO() ? 'IN_PROGRESS' : 'APPROVED') : returned ? 'DRAFT' : 'REJECTED';
        if (ok) plan.approvedAt = at;
        plan.history.push({ at, actor, text: `Plan ${verb}${comment ? ` — “${comment}”` : ''}` });
      }
      break;
    }
    case 'LEAVE': {
      const lv = ws.leaves.find((l) => l.id === req.refId);
      if (lv) {
        lv.status = ok ? 'APPROVED' : 'REJECTED';
        if (ok) {
          const emp = ws.employees.find((e) => e.id === lv.employeeId);
          if (emp) emp.leaveBalances[lv.typeCode] = Math.max(0, (emp.leaveBalances[lv.typeCode] ?? 0) - lv.days);
          for (const d of dateRange(lv.from, lv.to)) {
            const rec = ws.attendance.find((a) => a.employeeId === lv.employeeId && a.date === d);
            if (rec && rec.status !== 'WEEKLY_OFF' && rec.status !== 'HOLIDAY') rec.status = 'ON_LEAVE';
          }
        }
      }
      break;
    }
    case 'ATTENDANCE_CORRECTION': {
      const c = ws.corrections.find((x) => x.id === req.refId);
      if (c) {
        c.status = ok ? 'APPROVED' : 'REJECTED';
        if (ok) {
          const rec = ws.attendance.find((a) => a.employeeId === c.employeeId && a.date === c.date);
          if (rec) {
            if (c.requestedIn) rec.checkIn = { at: c.requestedIn, selfie: false, geofenceOk: true, source: 'CORRECTION' };
            if (c.requestedOut) rec.checkOut = { at: c.requestedOut, selfie: false, geofenceOk: true, source: 'CORRECTION' };
            rec.status = 'PRESENT';
            if (rec.checkIn && rec.checkOut) rec.workMinutes = Math.round((new Date(rec.checkOut.at).getTime() - new Date(rec.checkIn.at).getTime()) / 60000);
          }
        }
      }
      break;
    }
    case 'CUSTOMER_ONBOARDING': {
      const cu = ws.customers.find((x) => x.id === req.refId);
      if (cu) {
        cu.status = ok ? 'ACTIVE' : 'REJECTED';
        cu.verificationNote = comment ?? (ok ? 'Verified' : undefined);
      }
      break;
    }
    case 'EXPENSE': {
      const cl = ws.claims.find((x) => x.id === req.refId);
      if (cl) {
        cl.status = ok ? 'APPROVED' : returned ? 'RETURNED' : 'REJECTED';
        cl.history.push({ at, actor, text: `Claim ${verb}${comment ? ` — “${comment}”` : ''}` });
      }
      break;
    }
    case 'ORDER': {
      const rec = ws.records.find((x) => x.id === req.refId);
      if (rec) rec.status = ok ? 'APPROVED' : 'REJECTED';
      break;
    }
    case 'TASK': {
      const t = ws.tasks.find((x) => x.id === req.refId);
      if (t) {
        t.status = ok ? 'CLOSED' : 'RETURNED';
        t.activity.push({ id: uid('act'), at, actorId: 'system', type: ok ? 'STATUS' : 'RETURN', text: ok ? 'Closed after approval' : `Returned: ${comment ?? ''}` });
      }
      break;
    }
    case 'UNPLANNED_VISIT': {
      const v = ws.visits.find((x) => x.id === req.refId);
      if (v && ok) {
        v.flagged = false;
        v.flagReason = undefined;
      }
      break;
    }
  }
  notify(ws, [req.requesterId], {
    title: `${REQUEST_TYPES[req.type].label} ${verb}`,
    body: `${req.title}${comment ? ` — ${comment}` : ''}`,
    eventKey: `approval.${verb}`,
    module: 'Approvals',
    link: REQUEST_TYPES[req.type].link,
    priority: ok ? 'NORMAL' : 'HIGH',
    mandatory: true,
    at,
  });
}
