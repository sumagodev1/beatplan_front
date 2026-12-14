import { describe, expect, it } from 'vitest';
import {
  applyOutcome,
  buildRoute,
  canAct,
  createApproval,
  currentStep,
  decide,
  escalate,
  isStepOverdue,
  matchRule,
  pendingFor,
  rerouteOrphanedApprovals,
  resolveLevel,
  runSlaCheck,
} from './approvals';
import { opEndAssignment } from './hierarchy';
import { addDays, addMinutes, nowISO, todayISO } from './time';
import { smallOrg } from '@/test/fixtures';
import type { ApprovalLevelDef, ApprovalRequest, ApprovalRule, AttendanceRecord, BeatPlan, Customer, ExpenseClaim, LeaveRequest, Task, Visit, Workspace } from '@/types';

const level = (patch: Partial<ApprovalLevelDef>): ApprovalLevelDef => ({
  id: 'l',
  levelNo: 1,
  approverType: 'BACK_TRAVERSAL',
  upLevels: 1,
  quorum: 'ANY',
  slaHours: 24,
  onSlaBreach: 'ESCALATE_NEXT',
  ...patch,
});

function customRule(ws: Workspace, levels: ApprovalLevelDef[], patch: Partial<ApprovalRule> = {}): ApprovalRule {
  const r: ApprovalRule = {
    id: 'rule_custom',
    name: 'Custom',
    requestType: 'ORDER',
    description: '',
    combinator: 'and',
    conditions: [],
    condition: { '>': [{ var: 'amount' }, 1_000_000] },
    priority: 0,
    levels,
    allowDelegation: true,
    fallbackToOrgAdmin: true,
    isActive: true,
    updatedAt: nowISO(),
    ...patch,
  };
  ws.approvalRules.push(r);
  return r;
}

function newRequest(ws: Workspace, requesterId: string, type: ApprovalRequest['type'], extra: Partial<Parameters<typeof createApproval>[1]> = {}) {
  return createApproval(ws, { type, refId: 'ref_1', title: 'Test request', summary: 's', requesterId, ...extra });
}

describe('approval rule matching', () => {
  it('matches by request type, JSONLogic condition and priority', () => {
    const { ws } = smallOrg();
    expect(matchRule(ws, 'EXPENSE', { amount: 6000 })?.id).toBe('rule_exp_high');
    expect(matchRule(ws, 'EXPENSE', { amount: 5000 })?.id).toBe('rule_exp');
    expect(matchRule(ws, 'LEAVE', { days: 2 })?.id).toBe('rule_leave_short');
    expect(matchRule(ws, 'LEAVE', { days: 5 })?.id).toBe('rule_leave_long');
    expect(matchRule(ws, 'TASK', { priority: 'LOW' })).toBeUndefined();
    ws.approvalRules.find((r) => r.id === 'rule_exp_high')!.isActive = false;
    expect(matchRule(ws, 'EXPENSE', { amount: 6000 })).toBeUndefined();
  });
});

describe('approval routing (back-traversal, role, user, fallback, delegation)', () => {
  it('routes a high-value claim manager → manager’s manager → finance-level role', () => {
    // An EMPTY workspace has no seeded Finance employee, so the seed points level 3 at the Org Admin role.
    const { ws, people } = smallOrg();
    const req = newRequest(ws, people.exec1.id, 'EXPENSE', { amount: 6000 });
    expect(req.ruleId).toBe('rule_exp_high');
    expect(req.steps.map((s) => [s.resolvedVia, s.approverIds, s.quorum, s.status])).toEqual([
      ['BACK_TRAVERSAL', [people.am.id], 'ANY', 'PENDING'],
      ['BACK_TRAVERSAL', [people.zm.id], 'ANY', 'WAITING'],
      ['ROLE', [people.admin.id], 'ALL', 'WAITING'],
    ]);
    expect(req.steps[0].label).toMatch(/1 level up · Area/);
    expect(req.code).toBe('APR-1001');
    expect(ws.approvals[0]).toBe(req);
    // The first approver is notified.
    expect(ws.notifications.some((n) => n.userId === people.am.id && n.eventKey === 'approval.requested')).toBe(true);
  });

  it('uses the default direct-manager route when no rule matches', () => {
    const { ws, people } = smallOrg();
    const steps = buildRoute(ws, undefined, people.exec2.id, 'TASK', nowISO());
    expect(steps).toHaveLength(1);
    expect(steps[0].approverIds).toEqual([people.am.id]);
    const req = newRequest(ws, people.exec2.id, 'TASK', { context: { priority: 'LOW' } });
    expect(req.ruleName).toBe('Default: direct manager');
  });

  it('falls back to Org Admin when back-traversal finds nobody', () => {
    const { ws, people } = smallOrg();
    const r = resolveLevel(ws, level({ upLevels: 1 }), people.zm.id, 'LEAVE', true);
    expect(r).toMatchObject({ via: 'FALLBACK', approverIds: [people.admin.id], label: 'Org Admin fallback' });
    expect(resolveLevel(ws, level({ upLevels: 1 }), people.zm.id, 'LEAVE', false).approverIds).toEqual([]);
  });

  it('skips a level whose approvers repeat the previous level', () => {
    const { ws, people } = smallOrg();
    const rule = customRule(ws, [level({ levelNo: 1, upLevels: 5 }), level({ levelNo: 2, upLevels: 6 })]);
    const steps = buildRoute(ws, rule, people.exec1.id, 'ORDER', nowISO());
    expect(steps).toHaveLength(1);
    expect(steps[0].resolvedVia).toBe('FALLBACK');
  });

  it('resolves ROLE and SPECIFIC_USER approvers, excluding the requester and inactive users', () => {
    const { ws, people } = smallOrg();
    const role = resolveLevel(ws, level({ approverType: 'ROLE', roleId: 'role_t4' }), people.exec1.id, 'ORDER', false);
    expect(role.approverIds).toEqual([people.exec2.id]);
    expect(role.label).toMatch(/^Role · /);
    people.zm.status = 'INACTIVE';
    const users = resolveLevel(ws, level({ approverType: 'SPECIFIC_USER', userIds: [people.am.id, people.zm.id, people.exec1.id] }), people.exec1.id, 'ORDER', false);
    expect(users).toMatchObject({ via: 'USER', approverIds: [people.am.id] });
    expect(resolveLevel(ws, level({ approverType: 'ROLE', roleId: 'nope' }), people.exec1.id, 'ORDER', false).label).toBe('Role · Unknown role');
  });

  it('applies active delegations for matching request types', () => {
    const { ws, people } = smallOrg();
    ws.delegations.push({
      id: 'd1',
      fromUserId: people.am.id,
      toUserId: people.zm.id,
      startsOn: addDays(todayISO(), -1),
      endsOn: addDays(todayISO(), 1),
      types: ['LEAVE'],
      reason: 'Vacation',
      active: true,
    });
    const r = resolveLevel(ws, level({}), people.exec1.id, 'LEAVE', true);
    expect(r.approverIds).toEqual([people.zm.id]);
    expect(r.delegations).toEqual([{ fromUserId: people.am.id, toUserId: people.zm.id }]);
    // Other request types are not delegated.
    expect(resolveLevel(ws, level({}), people.exec1.id, 'EXPENSE', true).approverIds).toEqual([people.am.id]);

    const req = newRequest(ws, people.exec1.id, 'LEAVE', { context: { days: 1 } });
    expect(decide(ws, req.id, people.zm.id, 'APPROVED').ok).toBe(true);
    expect(req.steps[0].decisions[0].onBehalfOf).toBe(people.am.id);
    expect(req.history.at(-1)?.actor).toMatch(/on behalf of Arun Area/);
  });

  it('auto-approves when no approver can be resolved at all', () => {
    const { ws, people } = smallOrg();
    people.admin.status = 'INACTIVE';
    const req = newRequest(ws, people.zm.id, 'ORDER', { amount: 10 });
    expect(req.status).toBe('APPROVED');
    expect(req.steps).toHaveLength(0);
  });
});

describe('approval decisions and quorum', () => {
  it('ANY quorum: one approval completes the level and activates the next', () => {
    const { ws, people } = smallOrg();
    const req = newRequest(ws, people.exec1.id, 'LEAVE', { context: { days: 5 } });
    expect(req.steps).toHaveLength(2);
    expect(pendingFor(ws, people.am.id).map((r) => r.id)).toEqual([req.id]);
    expect(pendingFor(ws, people.zm.id)).toEqual([]);
    const r1 = decide(ws, req.id, people.am.id, 'APPROVED');
    expect(r1).toEqual({ ok: true, message: 'Approved — moved to level 2' });
    expect(req.currentStep).toBe(1);
    expect(req.steps[1].status).toBe('PENDING');
    expect(pendingFor(ws, people.zm.id).map((r) => r.id)).toEqual([req.id]);
    expect(decide(ws, req.id, people.zm.id, 'APPROVED')).toEqual({ ok: true, message: 'Final approval recorded' });
    expect(req.status).toBe('APPROVED');
    expect(currentStep(req)).toBeUndefined();
    expect(decide(ws, req.id, people.zm.id, 'APPROVED')).toEqual({ ok: false, message: 'Request is no longer pending' });
  });

  it('ALL quorum waits for every approver', () => {
    const { ws, people } = smallOrg();
    customRule(ws, [level({ approverType: 'SPECIFIC_USER', userIds: [people.am.id, people.zm.id], quorum: 'ALL' })]);
    const req = newRequest(ws, people.exec1.id, 'ORDER', { amount: 2_000_000 });
    expect(req.ruleId).toBe('rule_custom');
    expect(decide(ws, req.id, people.am.id, 'APPROVED').message).toMatch(/waiting for 1 more approver/);
    expect(req.status).toBe('PENDING');
    expect(canAct(ws, req, people.am.id)).toBe(false); // already decided
    expect(decide(ws, req.id, people.zm.id, 'APPROVED').message).toBe('Final approval recorded');
    expect(req.status).toBe('APPROVED');
  });

  it('Org Admin can override an ALL quorum', () => {
    const { ws, people } = smallOrg();
    customRule(ws, [level({ approverType: 'SPECIFIC_USER', userIds: [people.am.id, people.zm.id], quorum: 'ALL' })]);
    const req = newRequest(ws, people.exec1.id, 'ORDER', { amount: 2_000_000 });
    expect(canAct(ws, req, people.admin.id)).toBe(true);
    expect(decide(ws, req.id, people.admin.id, 'APPROVED').message).toBe('Final approval recorded');
    expect(req.history.at(-1)?.actor).toMatch(/Org Admin override/);
  });

  it('rejects non-approvers and requires a comment to reject or return', () => {
    const { ws, people } = smallOrg();
    const req = newRequest(ws, people.exec1.id, 'LEAVE', { context: { days: 1 } });
    expect(decide(ws, 'nope', people.am.id, 'APPROVED')).toEqual({ ok: false, message: 'Request not found' });
    expect(decide(ws, req.id, people.exec2.id, 'APPROVED')).toEqual({ ok: false, message: 'You are not an approver at this level' });
    expect(decide(ws, req.id, people.am.id, 'REJECTED', '  ')).toEqual({ ok: false, message: 'A comment is required to reject or return' });
    expect(decide(ws, req.id, people.am.id, 'RETURNED', 'Fix dates')).toEqual({ ok: true, message: 'Returned to requester' });
    expect(req.status).toBe('RETURNED');
    expect(ws.notifications.some((n) => n.userId === people.exec1.id && n.eventKey === 'approval.returned')).toBe(true);
  });
});

describe('SLA, escalation and re-routing', () => {
  it('flags overdue steps', () => {
    const { ws, people } = smallOrg();
    const req = newRequest(ws, people.exec1.id, 'LEAVE', { context: { days: 1 } });
    expect(isStepOverdue(req.steps[0])).toBe(false);
    expect(isStepOverdue(req.steps[0], addMinutes(nowISO(), 25 * 60))).toBe(true);
    expect(isStepOverdue(undefined)).toBe(false);
  });

  it('REMIND breach notifies and pushes the due date; ESCALATE moves to the next level', () => {
    const { ws, people } = smallOrg();
    const shortLeave = newRequest(ws, people.exec1.id, 'LEAVE', { context: { days: 1 }, createdAt: addMinutes(nowISO(), -48 * 60) });
    const longLeave = newRequest(ws, people.exec2.id, 'LEAVE', { context: { days: 5 }, createdAt: addMinutes(nowISO(), -48 * 60) });
    const result = runSlaCheck(ws);
    expect(result).toEqual({ reminded: 1, escalated: 1 });
    expect(shortLeave.steps[0].dueAt > nowISO()).toBe(true);
    expect(longLeave.steps[0].status).toBe('ESCALATED');
    expect(longLeave.currentStep).toBe(1);
  });

  it('escalating the last level appends an Org Admin fallback step', () => {
    const { ws, people } = smallOrg();
    const req = newRequest(ws, people.exec1.id, 'LEAVE', { context: { days: 1 } });
    escalate(ws, req.id, 'tester', 'manual');
    expect(req.steps).toHaveLength(2);
    expect(req.steps[1]).toMatchObject({ label: 'Org Admin fallback', resolvedVia: 'FALLBACK', approverIds: [people.admin.id], status: 'PENDING' });
    expect(req.currentStep).toBe(1);
    escalate(ws, 'nope', 'tester', 'noop');
  });

  it('re-routes pending back-traversal steps whose approver lost their node', () => {
    const { ws, ctx, people, nodes } = smallOrg();
    const req = newRequest(ws, people.exec1.id, 'LEAVE', { context: { days: 1 } });
    const amAssignment = ws.assignments.find((a) => a.userId === people.am.id && a.nodeId === nodes.area.id && a.effectiveTo === null)!;
    opEndAssignment(ws, ctx, amAssignment.id);
    expect(rerouteOrphanedApprovals(ws, 'tester')).toBe(1);
    expect(req.steps[0].approverIds).toEqual([people.zm.id]);
    expect(req.steps[0].label).toBe('Re-routed after restructure');
    expect(rerouteOrphanedApprovals(ws, 'tester')).toBe(0);
  });
});

describe('approval outcomes update the source record', () => {
  function decideFinal(ws: Workspace, req: ApprovalRequest, status: ApprovalRequest['status'], comment?: string) {
    req.status = status;
    applyOutcome(ws, req, 'tester', comment);
  }

  it('leave approval deducts balance and marks attendance on leave', () => {
    const { ws, people } = smallOrg();
    const today = todayISO();
    ws.leaves.push({ id: 'lv1', employeeId: people.exec1.id, typeCode: 'CL', from: today, to: today, days: 1, halfDay: false, reason: 'x', status: 'PENDING', appliedAt: nowISO() } as LeaveRequest);
    ws.attendance.push({ id: 'a1', employeeId: people.exec1.id, date: today, shiftId: 's', status: 'ABSENT', mode: 'FIELD' } as AttendanceRecord);
    const req = newRequest(ws, people.exec1.id, 'LEAVE', { refId: 'lv1', context: { days: 1 } });
    decide(ws, req.id, people.am.id, 'APPROVED');
    expect(ws.leaves[0].status).toBe('APPROVED');
    expect(people.exec1.leaveBalances.CL).toBe(9);
    expect(ws.attendance[0].status).toBe('ON_LEAVE');
  });

  it('applies outcomes for each request type', () => {
    const { ws, people } = smallOrg();
    const today = todayISO();
    ws.beatPlans.push({ id: 'bp', status: 'SUBMITTED', startDate: addDays(today, 3), history: [] } as unknown as BeatPlan);
    ws.corrections.push({
      id: 'cr',
      employeeId: people.exec1.id,
      date: today,
      status: 'PENDING',
      requestedIn: `${today}T03:30:00.000Z`,
      requestedOut: `${today}T12:30:00.000Z`,
    } as unknown as Workspace['corrections'][number]);
    ws.attendance.push({ id: 'a2', employeeId: people.exec1.id, date: today, shiftId: 's', status: 'MISSED_PUNCH', mode: 'FIELD' } as AttendanceRecord);
    ws.customers.push({ id: 'cu', status: 'PENDING_VERIFICATION' } as unknown as Customer);
    ws.claims.push({ id: 'cl', status: 'SUBMITTED', history: [] } as unknown as ExpenseClaim);
    ws.records.push({ id: 'rec', status: 'PENDING' } as unknown as Workspace['records'][number]);
    ws.tasks.push({ id: 'tk', status: 'SUBMITTED', activity: [] } as unknown as Task);
    ws.visits.push({ id: 'vs', flagged: true, flagReason: 'Unplanned' } as unknown as Visit);

    const mk = (type: ApprovalRequest['type'], refId: string) => ({ ...newRequest(ws, people.exec1.id, type, { refId, context: { priority: 'URGENT', days: 1 } }) });
    decideFinal(ws, mk('BEAT_PLAN', 'bp'), 'APPROVED');
    expect(ws.beatPlans[0].status).toBe('APPROVED');
    decideFinal(ws, mk('ATTENDANCE_CORRECTION', 'cr'), 'APPROVED');
    expect(ws.attendance.find((a) => a.id === 'a2')).toMatchObject({ status: 'PRESENT', workMinutes: 540 });
    decideFinal(ws, mk('CUSTOMER_ONBOARDING', 'cu'), 'REJECTED', 'Duplicate');
    expect(ws.customers[0]).toMatchObject({ status: 'REJECTED', verificationNote: 'Duplicate' });
    decideFinal(ws, mk('EXPENSE', 'cl'), 'RETURNED', 'Receipt missing');
    expect(ws.claims[0].status).toBe('RETURNED');
    decideFinal(ws, mk('ORDER', 'rec'), 'APPROVED');
    expect(ws.records[0].status).toBe('APPROVED');
    decideFinal(ws, mk('TASK', 'tk'), 'REJECTED', 'Redo');
    expect(ws.tasks[0].status).toBe('RETURNED');
    decideFinal(ws, mk('UNPLANNED_VISIT', 'vs'), 'APPROVED');
    expect(ws.visits[0].flagged).toBe(false);
    // Returned beat plan goes back to draft.
    decideFinal(ws, mk('BEAT_PLAN', 'bp'), 'RETURNED', 'Too many stops');
    expect(ws.beatPlans[0].status).toBe('DRAFT');
  });
});
