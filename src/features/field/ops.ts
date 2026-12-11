/**
 * Field-operations mutations. Every function runs inside a mutateWs() recipe (immer draft) and throws
 * an Error with a user-facing message when a business rule blocks the change.
 */
import type { ApprovalRequestType, BeatPlan, BeatStop, Customer, Priority, Task, Visit, Workspace } from '@/types';
import { canAct, createApproval, currentStep, decide } from '@/lib/approvals';
import { resolvePolicy } from '@/lib/policy';
import { notify } from '@/lib/notify';
import { addDays, daysBetween, nowISO, todayISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { lockInstant, pendingApprovalFor } from './helpers';

export interface Actor {
  id: string;
  name: string;
}

/* ------------------------------------------------------------------ beat plans */

export function nextPlanCode(ws: Workspace): string {
  let n = 2400 + ws.beatPlans.length;
  while (ws.beatPlans.some((p) => p.code === `BP-${n}`)) n++;
  return `BP-${n}`;
}

export interface NewPlanInput {
  employeeId: string;
  name: string;
  period: BeatPlan['period'];
  recurrence: BeatPlan['recurrence'];
  startDate: string;
  endDate: string;
  notes?: string;
  isTemplate?: boolean;
}

export function createPlan(ws: Workspace, actor: Actor, input: NewPlanInput): BeatPlan {
  if (!input.employeeId) throw new Error('Choose an employee for the plan');
  if (input.endDate < input.startDate) throw new Error('End date must be on or after the start date');
  if (daysBetween(input.startDate, input.endDate) > 31) throw new Error('A plan can cover at most one month — use recurrence for longer schedules');
  const plan: BeatPlan = {
    id: uid('bp'),
    code: nextPlanCode(ws),
    name: input.name.trim() || 'New plan',
    employeeId: input.employeeId,
    period: input.period,
    recurrence: input.recurrence,
    startDate: input.startDate,
    endDate: input.endDate,
    status: 'DRAFT',
    stops: [],
    createdBy: actor.id,
    createdAt: nowISO(),
    notes: input.notes,
    isTemplate: input.isTemplate,
    history: [{ at: nowISO(), actor: actor.name, text: input.isTemplate ? 'Template created' : 'Plan created as draft' }],
  };
  ws.beatPlans.unshift(plan);
  return plan;
}

/** Copy a plan (or template) to a new start date and/or employee; stop dates shift by the same offset. */
export function copyPlan(ws: Workspace, actor: Actor, planId: string, input: { employeeId: string; startDate: string; asTemplate?: boolean; name?: string }): BeatPlan {
  const src = ws.beatPlans.find((p) => p.id === planId);
  if (!src) throw new Error('Plan not found');
  const offset = daysBetween(src.startDate, input.startDate);
  const emp = ws.employees.find((e) => e.id === input.employeeId);
  const plan: BeatPlan = {
    id: uid('bp'),
    code: nextPlanCode(ws),
    name: input.name?.trim() || (input.asTemplate ? `Template · ${src.name}` : src.name.replace(/ · week of .*$/, '') + ` · week of ${input.startDate.slice(8, 10)}/${input.startDate.slice(5, 7)}`),
    employeeId: input.employeeId,
    period: src.period,
    recurrence: src.recurrence,
    startDate: input.startDate,
    endDate: addDays(src.endDate, offset),
    status: 'DRAFT',
    stops: src.stops.map((s) => ({ ...s, id: uid('stp'), date: addDays(s.date, offset), status: 'PLANNED' as const, visitId: undefined })),
    createdBy: actor.id,
    createdAt: nowISO(),
    isTemplate: input.asTemplate || undefined,
    notes: src.notes,
    history: [{ at: nowISO(), actor: actor.name, text: `Copied from ${src.code}${input.employeeId !== src.employeeId ? ` for ${emp?.fullName ?? 'employee'}` : ''}` }],
  };
  ws.beatPlans.unshift(plan);
  return plan;
}

export function reassignPlan(ws: Workspace, actor: Actor, planId: string, employeeId: string, reason: string) {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  if (plan.status === 'COMPLETED') throw new Error('Completed plans cannot be reassigned');
  if (plan.employeeId === employeeId) throw new Error('The plan already belongs to that employee');
  const from = ws.employees.find((e) => e.id === plan.employeeId)?.fullName ?? '—';
  const to = ws.employees.find((e) => e.id === employeeId)?.fullName ?? '—';
  const pending = pendingApprovalFor(ws, 'BEAT_PLAN', plan.id);
  if (pending) {
    pending.status = 'CANCELLED';
    pending.history.push({ at: nowISO(), actor: actor.name, text: 'Cancelled — plan reassigned before approval' });
    plan.status = 'DRAFT';
  }
  plan.employeeId = employeeId;
  plan.history.push({ at: nowISO(), actor: actor.name, text: `Reassigned from ${from} to ${to}${reason ? ` — “${reason}”` : ''}${pending ? ' (pending approval cancelled; resubmit required)' : ''}` });
  notify(ws, [employeeId], { title: 'Plan assigned to you', body: `${plan.code} · ${plan.name}`, eventKey: 'beat_plan.assigned', module: 'Beat plans', link: 'beat-plan' });
}

/** Shift every not-yet-executed stop so the plan starts on `newStart`. */
export function reschedulePlan(ws: Workspace, actor: Actor, planId: string, newStart: string) {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  if (plan.status === 'COMPLETED') throw new Error('Completed plans cannot be rescheduled');
  const offset = daysBetween(plan.startDate, newStart);
  if (offset === 0) throw new Error('Pick a different start date');
  let moved = 0;
  for (const s of plan.stops) {
    if (s.status === 'PLANNED' && !s.visitId) {
      s.date = addDays(s.date, offset);
      moved++;
    }
  }
  const oldStart = plan.startDate;
  plan.startDate = newStart;
  plan.endDate = addDays(plan.endDate, offset);
  plan.history.push({ at: nowISO(), actor: actor.name, text: `Rescheduled from ${oldStart} to ${newStart} (${moved} stop(s) moved)` });
}

export interface StopInput {
  customerId: string;
  date: string;
  windowStart?: string;
  windowEnd?: string;
  priority?: Priority;
  purpose?: string;
}

export function addStops(ws: Workspace, planId: string, inputs: StopInput[]) {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  for (const i of inputs) {
    if (i.date < plan.startDate || i.date > plan.endDate) throw new Error(`${i.date} is outside the plan period`);
    if (plan.stops.some((s) => s.date === i.date && s.customerId === i.customerId)) continue;
    const dayStops = plan.stops.filter((s) => s.date === i.date);
    const seq = dayStops.length + 1;
    const startMin = 10 * 60 + (seq - 1) * 60;
    const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const cust = ws.customers.find((c) => c.id === i.customerId);
    plan.stops.push({
      id: uid('stp'),
      customerId: i.customerId,
      date: i.date,
      sequence: seq,
      windowStart: i.windowStart ?? hm(startMin),
      windowEnd: i.windowEnd ?? hm(startMin + 45),
      priority: i.priority ?? (cust?.category === 'A' ? 'HIGH' : cust?.category === 'B' ? 'MEDIUM' : 'LOW'),
      purpose: i.purpose ?? 'Relationship call',
      status: 'PLANNED',
    });
  }
}

export function removeStop(ws: Workspace, planId: string, stopId: string) {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  const stop = plan.stops.find((s) => s.id === stopId);
  if (!stop) return;
  if (stop.visitId) throw new Error('This stop already has a visit and cannot be removed');
  plan.stops = plan.stops.filter((s) => s.id !== stopId);
  plan.stops.filter((s) => s.date === stop.date).sort((a, b) => a.sequence - b.sequence).forEach((s, i) => (s.sequence = i + 1));
}

/** Persist a new order for one day (ids in visiting order). */
export function reorderDay(ws: Workspace, planId: string, date: string, orderedIds: string[]) {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  orderedIds.forEach((id, i) => {
    const s = plan.stops.find((x) => x.id === id && x.date === date);
    if (s) s.sequence = i + 1;
  });
}

export function updateStop(ws: Workspace, planId: string, stopId: string, patch: Partial<Pick<BeatStop, 'windowStart' | 'windowEnd' | 'priority' | 'purpose' | 'date'>>) {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  const s = plan?.stops.find((x) => x.id === stopId);
  if (!plan || !s) throw new Error('Stop not found');
  if (patch.windowStart && patch.windowEnd && patch.windowEnd <= patch.windowStart) throw new Error('Time window end must be after its start');
  if (patch.date && patch.date !== s.date) {
    const old = s.date;
    s.date = patch.date;
    s.sequence = plan.stops.filter((x) => x.date === patch.date && x.id !== s.id).length + 1;
    plan.stops.filter((x) => x.date === old).sort((a, b) => a.sequence - b.sequence).forEach((x, i) => (x.sequence = i + 1));
  }
  Object.assign(s, { ...patch, date: s.date });
}

export interface PlanIssue {
  level: 'error' | 'warning';
  text: string;
}

/** Policy validation shown in the editor and enforced on submit. */
export function validatePlan(ws: Workspace, plan: BeatPlan): PlanIssue[] {
  const pol = resolvePolicy(ws, plan.employeeId).effective.beat;
  const issues: PlanIssue[] = [];
  if (plan.stops.length === 0) issues.push({ level: 'error', text: 'Add at least one stop' });
  const byDay = new Map<string, number>();
  for (const s of plan.stops) byDay.set(s.date, (byDay.get(s.date) ?? 0) + 1);
  for (const [d, n] of byDay) if (n > pol.maxStopsPerDay) issues.push({ level: 'error', text: `${d}: ${n} stops exceed the policy maximum of ${pol.maxStopsPerDay} per day` });
  for (const s of plan.stops) {
    if (s.windowEnd <= s.windowStart) issues.push({ level: 'error', text: `Stop on ${s.date} has an invalid time window` });
    if (s.date < plan.startDate || s.date > plan.endDate) issues.push({ level: 'error', text: `A stop on ${s.date} falls outside the plan period` });
    const c = ws.customers.find((x) => x.id === s.customerId);
    if (c && c.status !== 'ACTIVE') issues.push({ level: 'warning', text: `${c.name} is ${c.status.toLowerCase().replace('_', ' ')}` });
  }
  const lock = lockInstant(plan, pol.lockTime, pol.lockDaysBefore);
  if (['DRAFT', 'REJECTED'].includes(plan.status) && nowISO() > lock && plan.startDate >= todayISO()) issues.push({ level: 'warning', text: `Lock time passed (${pol.lockDaysBefore} day(s) before start at ${pol.lockTime}) — submission will be marked late` });
  return issues;
}

/** Submit for approval (or auto-approve when policy beat.approvalRequired is off). */
export function submitPlan(ws: Workspace, actor: Actor, planId: string, note?: string): ApprovalRequestType | 'AUTO' {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  if (plan.isTemplate) throw new Error('Templates are not submitted — copy the template into a plan first');
  if (!['DRAFT', 'REJECTED'].includes(plan.status)) throw new Error(`A ${plan.status.toLowerCase()} plan cannot be submitted`);
  const errors = validatePlan(ws, plan).filter((i) => i.level === 'error');
  if (errors.length) throw new Error(errors[0].text);
  const pol = resolvePolicy(ws, plan.employeeId).effective.beat;
  const late = nowISO() > lockInstant(plan, pol.lockTime, pol.lockDaysBefore) && plan.startDate >= todayISO();
  plan.submittedAt = nowISO();
  plan.lockAt = lockInstant(plan, pol.lockTime, pol.lockDaysBefore);
  if (!pol.approvalRequired) {
    plan.status = plan.startDate <= todayISO() ? 'IN_PROGRESS' : 'APPROVED';
    plan.approvedAt = nowISO();
    plan.history.push({ at: nowISO(), actor: actor.name, text: 'Submitted — auto-approved (policy: plans do not need approval)' });
    return 'AUTO';
  }
  plan.status = 'SUBMITTED';
  plan.history.push({ at: nowISO(), actor: actor.name, text: `Submitted for approval${late ? ' (after lock time)' : ''}${note ? ` — “${note}”` : ''}` });
  const req = createApproval(ws, {
    type: 'BEAT_PLAN',
    refId: plan.id,
    title: plan.name,
    summary: `${plan.stops.length} stops · ${plan.startDate} → ${plan.endDate}${late ? ' · late submission' : ''}`,
    requesterId: plan.employeeId,
    context: { stops: plan.stops.length, days: new Set(plan.stops.map((s) => s.date)).size },
  });
  plan.approvalRequestId = req.id;
  return 'BEAT_PLAN';
}

/** Employee asks to change an approved plan: it returns to draft and needs re-approval. */
export function requestPlanChange(ws: Workspace, actor: Actor, planId: string, reason: string) {
  const plan = ws.beatPlans.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan not found');
  if (!['APPROVED', 'SUBMITTED'].includes(plan.status)) throw new Error('Only submitted or approved plans that have not started can be reopened');
  if (plan.startDate <= todayISO()) throw new Error('The plan has started — changes now go through ad-hoc visits');
  const pending = pendingApprovalFor(ws, 'BEAT_PLAN', plan.id);
  if (pending) {
    pending.status = 'CANCELLED';
    pending.history.push({ at: nowISO(), actor: actor.name, text: 'Withdrawn by requester for changes' });
  }
  plan.status = 'DRAFT';
  plan.history.push({ at: nowISO(), actor: actor.name, text: `Reopened for changes — “${reason}”` });
}

/* ------------------------------------------------------------------ approvals (generic wrapper) */

export function decideFor(ws: Workspace, actorId: string, type: ApprovalRequestType, refId: string, decision: 'APPROVED' | 'REJECTED' | 'RETURNED', comment?: string): string {
  const req = pendingApprovalFor(ws, type, refId);
  if (!req) throw new Error('There is no pending approval for this record');
  if (!canAct(ws, req, actorId)) {
    const step = currentStep(req);
    const names = (step?.approverIds ?? []).map((id) => ws.employees.find((e) => e.id === id)?.fullName).filter(Boolean).join(', ');
    throw new Error(`You are not an approver at this level${names ? ` — waiting for ${names}` : ''}`);
  }
  const res = decide(ws, req.id, actorId, decision, comment);
  if (!res.ok) throw new Error(res.message);
  if (type === 'UNPLANNED_VISIT' && req.status === 'REJECTED') {
    const v = ws.visits.find((x) => x.id === refId);
    if (v && v.status === 'SCHEDULED') {
      v.status = 'CANCELLED';
      v.notes = `Unplanned visit rejected${comment ? `: ${comment}` : ''}`;
    }
  }
  return res.message;
}

/* ------------------------------------------------------------------ visits */

export function nextVisitCode(ws: Workspace): string {
  let n = 50000 + ws.visits.length;
  while (ws.visits.some((v) => v.code === `VS-${n}`)) n++;
  return `VS-${n}`;
}

/** Record why a planned stop was missed (creates the MISSED visit row when there is none yet). */
export function recordMissedReason(ws: Workspace, actor: Actor, planId: string, stopId: string, reason: string) {
  if (!reason.trim()) throw new Error('Pick a reason');
  const plan = ws.beatPlans.find((p) => p.id === planId);
  const stop = plan?.stops.find((s) => s.id === stopId);
  if (!plan || !stop) throw new Error('Stop not found');
  if (stop.status === 'VISITED') throw new Error('This stop was visited');
  if (stop.date > todayISO()) throw new Error('Missed reasons can only be recorded for today or past stops');
  let visit = stop.visitId ? ws.visits.find((v) => v.id === stop.visitId) : undefined;
  if (!visit) {
    visit = {
      id: uid('vis'),
      code: nextVisitCode(ws),
      customerId: stop.customerId,
      employeeId: plan.employeeId,
      beatPlanId: plan.id,
      stopId: stop.id,
      planned: true,
      date: stop.date,
      flagged: false,
      status: 'MISSED',
      photos: 0,
      signature: false,
      documents: 0,
      source: 'WEB',
    };
    ws.visits.unshift(visit);
    stop.visitId = visit.id;
  }
  visit.status = 'MISSED';
  visit.missedReason = reason;
  stop.status = 'MISSED';
  plan.history.push({ at: nowISO(), actor: actor.name, text: `Missed reason recorded for stop on ${stop.date}: ${reason}` });
}

/** Unplanned (ad-hoc) visit request, policy-gated (visit.allowUnplanned / unplannedNeedsApproval). */
export function requestUnplannedVisit(ws: Workspace, _actor: Actor, input: { employeeId: string; customerId: string; date: string; purpose: string }): { visit: Visit; needsApproval: boolean } {
  const pol = resolvePolicy(ws, input.employeeId).effective.visit;
  if (!pol.allowUnplanned) throw new Error('Your visit policy does not allow unplanned visits');
  const cust = ws.customers.find((c) => c.id === input.customerId);
  if (!cust) throw new Error('Choose a customer');
  if (input.date < todayISO()) throw new Error('Unplanned visits can be requested for today or later');
  const visit: Visit = {
    id: uid('vis'),
    code: nextVisitCode(ws),
    customerId: input.customerId,
    employeeId: input.employeeId,
    planned: false,
    date: input.date,
    flagged: pol.unplannedNeedsApproval,
    flagReason: pol.unplannedNeedsApproval ? 'Unplanned visit awaiting approval' : undefined,
    status: 'SCHEDULED',
    notes: input.purpose,
    photos: 0,
    signature: false,
    documents: 0,
    source: 'WEB',
  };
  ws.visits.unshift(visit);
  if (pol.unplannedNeedsApproval) {
    createApproval(ws, {
      type: 'UNPLANNED_VISIT',
      refId: visit.id,
      title: `Unplanned visit: ${cust.name}`,
      summary: `${input.date} · ${input.purpose || 'Ad-hoc visit'}`,
      requesterId: input.employeeId,
      context: { distanceM: 0 },
    });
  }
  return { visit, needsApproval: pol.unplannedNeedsApproval };
}

/** Manager schedules a joint visit with a team member. */
export function scheduleJointVisit(ws: Workspace, actor: Actor, input: { employeeId: string; customerId: string; date: string; note: string }): Visit {
  const cust = ws.customers.find((c) => c.id === input.customerId);
  if (!cust) throw new Error('Choose a customer');
  if (input.date < todayISO()) throw new Error('Pick today or a future date');
  if (input.employeeId === actor.id) throw new Error('Choose a team member');
  const visit: Visit = {
    id: uid('vis'),
    code: nextVisitCode(ws),
    customerId: input.customerId,
    employeeId: input.employeeId,
    planned: true,
    date: input.date,
    flagged: false,
    status: 'SCHEDULED',
    notes: input.note || 'Joint visit',
    photos: 0,
    signature: false,
    documents: 0,
    jointWithUserId: actor.id,
    source: 'WEB',
  };
  ws.visits.unshift(visit);
  notify(ws, [input.employeeId], { title: 'Joint visit scheduled', body: `${actor.name} will join you at ${cust.name} on ${input.date}`, eventKey: 'visit.joint_scheduled', module: 'Visits', link: 'visits' });
  return visit;
}

/* ------------------------------------------------------------------ customers */

export function nextCustomerId(ws: Workspace): string {
  let n = ws.customers.length + 1;
  while (ws.customers.some((c) => c.id === `cus_${n}`)) n++;
  return `cus_${n}`;
}

export function suggestCustomerCode(ws: Workspace, prefixWord: string, city: string): string {
  const prefix = prefixWord.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'CUS';
  const c3 = (city || 'GEN').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'GEN';
  let n = ws.customers.length + 1;
  let code = `${prefix}-${c3}-${String(n).padStart(4, '0')}`;
  while (ws.customers.some((c) => c.code === code)) code = `${prefix}-${c3}-${String(++n).padStart(4, '0')}`;
  return code;
}

/** Possible duplicates: same phone, or very similar name within ~policy radius. */
export function findDuplicates(ws: Workspace, c: Pick<Customer, 'id' | 'name' | 'phone' | 'location'>, radiusM: number): Customer[] {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const n = norm(c.name);
  return ws.customers.filter((o) => {
    if (o.id === c.id || o.status === 'REJECTED') return false;
    if (c.phone && o.phone === c.phone) return true;
    const dLat = (o.location.lat - c.location.lat) * 111_320;
    const dLng = (o.location.lng - c.location.lng) * 111_320 * Math.cos((c.location.lat * Math.PI) / 180);
    const near = Math.hypot(dLat, dLng) <= radiusM;
    const on = norm(o.name);
    return near && n.length > 3 && (on.includes(n.slice(0, Math.max(4, n.length - 2))) || n.includes(on.slice(0, Math.max(4, on.length - 2))));
  });
}

/* ------------------------------------------------------------------ tasks linked to a customer */

export function nextTaskCode(ws: Workspace): string {
  let n = 3300 + ws.tasks.length;
  while (ws.tasks.some((t) => t.code === `TK-${n}`)) n++;
  return `TK-${n}`;
}

/** Create a task linked to a customer (Customer 360 / visit follow-up). */
export function createCustomerTask(
  ws: Workspace,
  actor: Actor,
  input: { customerId: string; title: string; description: string; categoryId: string; assigneeId: string; priority: Task['priority']; dueDate: string },
): Task {
  const cust = ws.customers.find((c) => c.id === input.customerId);
  if (!cust) throw new Error('Customer not found');
  if (!input.title.trim()) throw new Error('Enter a title');
  if (!input.assigneeId) throw new Error('Choose an assignee');
  if (input.dueDate < todayISO()) throw new Error('Due date cannot be in the past');
  const at = nowISO();
  const task: Task = {
    id: uid('tsk'),
    code: nextTaskCode(ws),
    title: input.title.trim(),
    description: input.description,
    categoryId: input.categoryId,
    assigneeId: input.assigneeId,
    createdBy: actor.id,
    priority: input.priority,
    dueDate: input.dueDate,
    status: 'OPEN',
    link: { type: 'CUSTOMER', id: cust.id, label: cust.name },
    createdAt: at,
    updatedAt: at,
    evidence: { photos: 0, signature: false },
    activity: [{ id: uid('act'), at, actorId: actor.id, type: 'CREATE', text: `Created from ${cust.name}` }],
  };
  ws.tasks.unshift(task);
  notify(ws, [input.assigneeId], { title: 'New task assigned', body: `${task.code} · ${task.title} (${cust.name})`, eventKey: 'task.assigned', module: 'Tasks', link: 'tasks' });
  return task;
}

/** Missed reason for a visit that is not tied to a plan stop (e.g. a cancelled joint / unplanned visit). */
export function setVisitMissedReason(ws: Workspace, actor: Actor, visitId: string, reason: string) {
  if (!reason.trim()) throw new Error('Pick a reason');
  const v = ws.visits.find((x) => x.id === visitId);
  if (!v) throw new Error('Visit not found');
  if (v.status === 'COMPLETED') throw new Error('This visit was completed');
  if (v.beatPlanId && v.stopId) return recordMissedReason(ws, actor, v.beatPlanId, v.stopId, reason);
  v.status = 'MISSED';
  v.missedReason = reason;
}
