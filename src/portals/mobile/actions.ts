/**
 * Mobile write path. Every change the field app makes is a serialisable MobileAction:
 *  - online  → applied to the tenant workspace through mutateWs() (engine rules enforced);
 *  - offline → appended to the local outbox (sync queue) and shown optimistically through an
 *              overlay of the workspace; "Sync now" replays the queue in order, detecting
 *              conflicts with server-side edits made meanwhile.
 * Nothing here talks to a server — the "server" is the shared demo workspace.
 */
import { useMemo } from 'react';
import { produce } from 'immer';
import type { Customer, ExpenseClaim, ExpenseItem, LatLng, Task, Visit, Workspace } from '@/types';
import { createApproval, matchRule } from '@/lib/approvals';
import { notify } from '@/lib/notify';
import { resolvePolicy } from '@/lib/policy';
import { atTime, minutesBetween, nowISO, todayISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { getWs, mutateWs, useWorkspace, writeBlockReason } from '@/store/workspaces';
import { useSession } from '@/store/session';
import { toast } from '@/store/toast';
import { useMobile, type ConflictField, type QueueItem, type SyncConflict } from './store';

export type PunchPayload = {
  kind: 'PUNCH';
  employeeId: string;
  dir: 'IN' | 'OUT';
  date: string;
  recordId: string;
  at: string;
  location?: LatLng;
  selfie: boolean;
  geofenceOk: boolean;
  distanceM?: number;
  mockDetected: boolean;
  offline: boolean;
};

export type MobileAction =
  | PunchPayload
  | {
      kind: 'VISIT_START';
      employeeId: string;
      visitId: string;
      customerId: string;
      stopId?: string;
      beatPlanId?: string;
      planned: boolean;
      date: string;
      at: string;
      location: LatLng;
      distanceM: number;
      withinRadius: boolean;
      flagged: boolean;
      flagReason?: string;
      mock: boolean;
    }
  | {
      kind: 'VISIT_COMPLETE';
      employeeId: string;
      visitId: string;
      at: string;
      outcome: string;
      notes: string;
      formKey?: string;
      formData?: Record<string, unknown>;
      photos: number;
      signature: boolean;
      orderValue?: number;
      followUp?: { date: string; note: string; taskId: string };
      jointWithUserId?: string;
      needsApproval: boolean;
      shortVisitNote?: string;
    }
  | { kind: 'VISIT_MISSED'; employeeId: string; visitId: string; stopId: string; beatPlanId: string; customerId: string; date: string; reason: string; at: string; skip: boolean }
  | { kind: 'CUSTOMER_CREATE'; employeeId: string; customer: Customer }
  | { kind: 'CUSTOMER_UPDATE'; employeeId: string; customerId: string; changes: Record<string, string>; base: Record<string, string> }
  | {
      kind: 'TASK_UPDATE';
      employeeId: string;
      taskId: string;
      step: 'ACCEPT' | 'START' | 'SUBMIT';
      at: string;
      evidence?: { photos: number; gps?: LatLng; signature: boolean; comment?: string };
      baseAssigneeId: string;
    }
  | { kind: 'EXPENSE_SUBMIT'; employeeId: string; claimId: string; existing: boolean; title: string; items: ExpenseItem[]; at: string }
  | {
      kind: 'FORM_SUBMIT';
      employeeId: string;
      formKey: string;
      formName: string;
      purpose: string;
      entityKey?: string;
      recordId: string;
      values: Record<string, unknown>;
      at: string;
      location?: LatLng;
      nodeId: string | null;
      amount?: number;
    };

export type MobileActionKind = MobileAction['kind'];

export const ACTION_META: Record<MobileActionKind, { label: string; module: string; offlineOk: boolean }> = {
  PUNCH: { label: 'Attendance punch', module: 'Attendance', offlineOk: true },
  VISIT_START: { label: 'Visit check-in', module: 'Visits', offlineOk: true },
  VISIT_COMPLETE: { label: 'Visit check-out & form', module: 'Visits', offlineOk: true },
  VISIT_MISSED: { label: 'Missed / skipped stop', module: 'Beat plans', offlineOk: true },
  CUSTOMER_CREATE: { label: 'Customer onboarding', module: 'Customers', offlineOk: true },
  CUSTOMER_UPDATE: { label: 'Customer contact update', module: 'Customers', offlineOk: true },
  TASK_UPDATE: { label: 'Task update', module: 'Tasks', offlineOk: true },
  EXPENSE_SUBMIT: { label: 'Expense claim', module: 'Expenses', offlineOk: true },
  FORM_SUBMIT: { label: 'Form submission', module: 'Forms', offlineOk: true },
};

const custName = (ws: Workspace, id: string) => ws.customers.find((c) => c.id === id)?.name ?? 'customer';

function upsertLive(ws: Workspace, employeeId: string, patch: { lat: number; lng: number; at: string; status: 'LIVE' | 'STALE' | 'NOT_TRACKING'; activity: string; mock?: boolean }) {
  const cur = ws.live.find((l) => l.employeeId === employeeId);
  if (cur) {
    cur.lat = patch.lat;
    cur.lng = patch.lng;
    cur.lastPingAt = patch.at;
    cur.status = patch.status;
    cur.activity = patch.activity;
    cur.gpsEnabled = true;
    if (patch.mock !== undefined) cur.mockDetected = patch.mock;
  } else {
    ws.live.push({ employeeId, lat: patch.lat, lng: patch.lng, lastPingAt: patch.at, battery: 81, accuracyM: 12, speedKmh: 0, status: patch.status, mockDetected: patch.mock ?? false, gpsEnabled: true, activity: patch.activity });
  }
}

/** Apply one action to a workspace draft. Throws Error with a user-facing message when a rule blocks it. */
export function applyAction(ws: Workspace, a: MobileAction): void {
  const emp = ws.employees.find((e) => e.id === a.employeeId);
  if (!emp) throw new Error('Unknown user');
  const term = ws.terminology;
  switch (a.kind) {
    case 'PUNCH': {
      const pol = resolvePolicy(ws, emp.id).effective.attendance;
      let rec = ws.attendance.find((r) => r.employeeId === emp.id && r.date === a.date);
      const punch = { at: a.at, location: a.location, selfie: a.selfie, geofenceOk: a.geofenceOk, distanceM: a.distanceM, mockDetected: a.mockDetected, offline: a.offline, source: 'MOBILE' as const };
      const shift = ws.shifts.find((s) => s.id === emp.shiftId) ?? ws.shifts[0];
      if (a.dir === 'IN') {
        if (rec?.checkIn) throw new Error('You have already checked in today.');
        if (!rec) {
          rec = { id: a.recordId, employeeId: emp.id, date: a.date, shiftId: emp.shiftId, status: 'PRESENT', mode: emp.workMode === 'OFFICE' ? 'OFFICE' : 'FIELD' };
          ws.attendance.push(rec);
        }
        rec.checkIn = punch;
        const late = shift ? minutesBetween(atTime(a.date, shift.start), a.at) : 0;
        const grace = shift?.graceMin ?? pol.lateGraceMin;
        if (late > grace) {
          rec.status = 'LATE';
          rec.lateMinutes = late;
        } else {
          rec.status = 'PRESENT';
          rec.lateMinutes = undefined;
        }
        if (a.location) upsertLive(ws, emp.id, { lat: a.location.lat, lng: a.location.lng, at: a.at, status: a.offline ? 'STALE' : 'LIVE', activity: 'Checked in', mock: a.mockDetected });
      } else {
        if (!rec?.checkIn) throw new Error('Check in before checking out.');
        if (rec.checkOut) throw new Error('You have already checked out today.');
        rec.checkOut = punch;
        rec.workMinutes = Math.max(0, minutesBetween(rec.checkIn.at, a.at));
        const early = shift ? minutesBetween(a.at, atTime(a.date, shift.end)) : 0;
        rec.earlyMinutes = early > 0 ? early : undefined;
        if (rec.workMinutes < pol.fullDayMinHours * 60 && rec.status !== 'LATE') rec.status = 'HALF_DAY';
        const live = ws.live.find((l) => l.employeeId === emp.id);
        if (live) {
          live.status = 'NOT_TRACKING';
          live.activity = 'Not on duty';
          live.lastPingAt = a.at;
        }
      }
      return;
    }
    case 'VISIT_START': {
      const pol = resolvePolicy(ws, emp.id).effective;
      const att = ws.attendance.find((r) => r.employeeId === emp.id && r.date === a.date);
      if (!att?.checkIn) throw new Error(`Check in your attendance before starting a ${term.visit.toLowerCase()}.`);
      if (att.checkOut) throw new Error('You have already checked out for the day.');
      const open = ws.visits.find((v) => v.employeeId === emp.id && v.status === 'IN_PROGRESS' && v.id !== a.visitId);
      if (open) throw new Error(`Finish your ${term.visit.toLowerCase()} at ${custName(ws, open.customerId)} first.`);
      if (!a.withinRadius && pol.visit.outOfRadiusAction === 'BLOCK') throw new Error(`You are ${a.distanceM} m away — check-in is only allowed within ${pol.visit.radiusM} m.`);
      if (a.mock && pol.gps.mockLocationAction === 'BLOCK') throw new Error('Mock location app detected — check-in blocked by policy.');
      if (!a.planned && !pol.visit.allowUnplanned) throw new Error(`Unplanned ${term.visits.toLowerCase()} are not allowed by your policy.`);
      if (ws.visits.some((v) => v.id === a.visitId)) throw new Error('Visit already started.');
      const v: Visit = {
        id: a.visitId,
        code: `VS-${String(60000 + ws.visits.length)}`,
        customerId: a.customerId,
        employeeId: emp.id,
        beatPlanId: a.beatPlanId,
        stopId: a.stopId,
        planned: a.planned,
        date: a.date,
        checkInAt: a.at,
        distanceFromCustomerM: a.distanceM,
        withinRadius: a.withinRadius,
        flagged: a.flagged,
        flagReason: a.flagReason,
        status: 'IN_PROGRESS',
        photos: 0,
        signature: false,
        documents: 0,
        location: a.location,
        mockLocation: a.mock,
        source: 'MOBILE',
      };
      ws.visits.push(v);
      if (a.stopId && a.beatPlanId) {
        const plan = ws.beatPlans.find((p) => p.id === a.beatPlanId);
        const stop = plan?.stops.find((s) => s.id === a.stopId);
        if (stop) stop.visitId = v.id;
        if (plan && plan.status === 'APPROVED') plan.status = 'IN_PROGRESS';
      }
      const cust = ws.customers.find((c) => c.id === a.customerId);
      if (cust) ws.geofenceEvents.unshift({ id: uid('gf'), employeeId: emp.id, type: 'ENTER', targetType: 'CUSTOMER', targetName: cust.name, at: a.at, location: cust.location });
      upsertLive(ws, emp.id, { lat: a.location.lat, lng: a.location.lng, at: a.at, status: 'LIVE', activity: `At ${cust?.name ?? 'customer'}`, mock: a.mock });
      return;
    }
    case 'VISIT_COMPLETE': {
      const v = ws.visits.find((x) => x.id === a.visitId);
      if (!v) throw new Error('Visit not found.');
      if (v.status !== 'IN_PROGRESS') throw new Error('This visit is not in progress.');
      v.status = 'COMPLETED';
      v.checkOutAt = a.at;
      v.durationMin = Math.max(1, minutesBetween(v.checkInAt ?? a.at, a.at));
      v.outcome = a.outcome;
      v.notes = a.notes;
      v.formKey = a.formKey;
      v.formData = a.formData;
      v.photos = a.photos;
      v.signature = a.signature;
      v.orderValue = a.orderValue;
      v.jointWithUserId = a.jointWithUserId || undefined;
      if (a.shortVisitNote) {
        v.flagged = true;
        v.flagReason = v.flagReason ? `${v.flagReason}; ${a.shortVisitNote}` : a.shortVisitNote;
      }
      const cust = ws.customers.find((c) => c.id === v.customerId);
      if (cust && (!cust.lastVisitAt || cust.lastVisitAt < (v.checkInAt ?? a.at))) cust.lastVisitAt = v.checkInAt ?? a.at;
      if (v.beatPlanId && v.stopId) {
        const stop = ws.beatPlans.find((p) => p.id === v.beatPlanId)?.stops.find((s) => s.id === v.stopId);
        if (stop) {
          stop.status = 'VISITED';
          stop.visitId = v.id;
        }
      }
      if (a.followUp) {
        const cat = ws.taskCategories.find((c) => /follow|collection/i.test(c.name)) ?? ws.taskCategories[0];
        const task: Task = {
          id: a.followUp.taskId,
          code: `TK-${String(4000 + ws.tasks.length)}`,
          title: `Follow-up: ${cust?.name ?? term.customer}`,
          description: a.followUp.note || `Follow-up scheduled during ${term.visit.toLowerCase()} ${v.code}`,
          categoryId: cat?.id ?? 'tc_collection',
          assigneeId: emp.id,
          createdBy: emp.id,
          priority: 'MEDIUM',
          dueDate: a.followUp.date,
          status: 'OPEN',
          link: cust ? { type: 'CUSTOMER', id: cust.id, label: cust.name } : undefined,
          createdAt: a.at,
          updatedAt: a.at,
          evidence: { photos: 0, signature: false },
          activity: [{ id: uid('act'), at: a.at, actorId: emp.id, type: 'CREATE', text: `Follow-up scheduled from ${term.visit.toLowerCase()} ${v.code}` }],
        };
        ws.tasks.unshift(task);
        v.followUp = { date: a.followUp.date, note: a.followUp.note, taskId: task.id };
      }
      if (!v.planned && a.needsApproval) {
        const req = createApproval(ws, {
          type: 'UNPLANNED_VISIT',
          refId: v.id,
          title: `Unplanned ${term.visit.toLowerCase()}: ${cust?.name ?? ''}`,
          summary: `${v.code} · ${v.durationMin} min · ${v.distanceFromCustomerM ?? 0} m from ${term.customer.toLowerCase()} · from mobile`,
          requesterId: emp.id,
          context: { distanceM: v.distanceFromCustomerM ?? 0 },
          createdAt: a.at,
        });
        void req;
      }
      if (cust) ws.geofenceEvents.unshift({ id: uid('gf'), employeeId: emp.id, type: 'EXIT', targetType: 'CUSTOMER', targetName: cust.name, at: a.at, location: cust.location });
      const live = ws.live.find((l) => l.employeeId === emp.id);
      if (live) live.activity = 'Travelling';
      return;
    }
    case 'VISIT_MISSED': {
      const plan = ws.beatPlans.find((p) => p.id === a.beatPlanId);
      const stop = plan?.stops.find((s) => s.id === a.stopId);
      if (!stop) throw new Error('Stop not found.');
      if (stop.status !== 'PLANNED') throw new Error('This stop is already closed.');
      if (stop.visitId && ws.visits.find((v) => v.id === stop.visitId)?.status === 'IN_PROGRESS') throw new Error(`A ${term.visit.toLowerCase()} is in progress at this stop.`);
      stop.status = a.skip ? 'SKIPPED' : 'MISSED';
      ws.visits.push({
        id: a.visitId,
        code: `VS-${String(60000 + ws.visits.length)}`,
        customerId: a.customerId,
        employeeId: emp.id,
        beatPlanId: a.beatPlanId,
        stopId: a.stopId,
        planned: true,
        date: a.date,
        flagged: false,
        status: 'MISSED',
        missedReason: a.reason,
        photos: 0,
        signature: false,
        documents: 0,
        source: 'MOBILE',
      });
      stop.visitId = a.visitId;
      return;
    }
    case 'CUSTOMER_CREATE': {
      if (ws.customers.some((c) => c.id === a.customer.id)) throw new Error('Already created.');
      const c = structuredClone(a.customer) as Customer;
      if (ws.customers.some((x) => x.code === c.code)) c.code = `${c.code}-${ws.customers.length}`;
      ws.customers.push(c);
      if (c.status === 'PENDING_VERIFICATION') {
        createApproval(ws, {
          type: 'CUSTOMER_ONBOARDING',
          refId: c.id,
          title: `New ${term.customer.toLowerCase()}: ${c.name}`,
          summary: `${c.type} · Class ${c.category} · added from mobile with GPS + photo${c.duplicateOfId ? ' · possible duplicate' : ''}`,
          requesterId: emp.id,
          context: { category: c.category, customerType: c.type },
          createdAt: c.createdAt,
        });
      }
      return;
    }
    case 'CUSTOMER_UPDATE': {
      const c = ws.customers.find((x) => x.id === a.customerId);
      if (!c) throw new Error(`${term.customer} not found.`);
      for (const [k, v] of Object.entries(a.changes)) (c as unknown as Record<string, unknown>)[k] = v;
      return;
    }
    case 'TASK_UPDATE': {
      const t = ws.tasks.find((x) => x.id === a.taskId);
      if (!t) throw new Error(`${term.task} not found.`);
      if (t.assigneeId !== emp.id) throw new Error(`This ${term.task.toLowerCase()} has been reassigned to someone else.`);
      if (a.step === 'ACCEPT') {
        if (t.status !== 'OPEN') throw new Error('Only open tasks can be accepted.');
        t.status = 'ACCEPTED';
        t.activity.push({ id: uid('act'), at: a.at, actorId: emp.id, type: 'STATUS', text: 'Accepted (mobile)' });
      } else if (a.step === 'START') {
        if (!['OPEN', 'ACCEPTED', 'RETURNED'].includes(t.status)) throw new Error('This task cannot be started now.');
        t.status = 'IN_PROGRESS';
        t.activity.push({ id: uid('act'), at: a.at, actorId: emp.id, type: 'STATUS', text: t.activity.some((x) => x.type === 'RETURN') ? 'Rework started (mobile)' : 'Started (mobile)' });
      } else {
        if (t.status !== 'IN_PROGRESS') throw new Error('Start the task before submitting.');
        const cat = ws.taskCategories.find((c) => c.id === t.categoryId);
        const ev = a.evidence ?? { photos: 0, signature: false };
        if (cat?.evidence.photo && ev.photos < 1) throw new Error('Photo evidence is required for this task category.');
        if (cat?.evidence.gps && !ev.gps) throw new Error('GPS location evidence is required.');
        if (cat?.evidence.signature && !ev.signature) throw new Error('A signature is required.');
        if (cat?.evidence.comment && !ev.comment?.trim()) throw new Error('A comment is required.');
        t.evidence = { photos: ev.photos, gps: ev.gps, signature: ev.signature, comment: ev.comment };
        t.status = 'SUBMITTED';
        t.updatedAt = a.at;
        t.activity.push({ id: uid('act'), at: a.at, actorId: emp.id, type: 'EVIDENCE', text: `Submitted with ${ev.photos} photo(s)${ev.gps ? ', GPS' : ''}${ev.signature ? ', signature' : ''}${ev.comment ? ` — “${ev.comment}”` : ''}` });
        if (matchRule(ws, 'TASK', { priority: t.priority })) {
          createApproval(ws, { type: 'TASK', refId: t.id, title: `${t.code} · ${t.title}`, summary: `Submitted from mobile with evidence`, requesterId: emp.id, context: { priority: t.priority }, createdAt: a.at });
        } else {
          notify(ws, [t.createdBy], { title: `${term.task} submitted for review`, body: `${emp.fullName}: ${t.title}`, eventKey: 'task.submitted', module: 'Tasks', link: 'tasks', at: a.at });
        }
      }
      t.updatedAt = a.at;
      return;
    }
    case 'EXPENSE_SUBMIT': {
      const violations = a.items.filter((i) => i.violation).length;
      let claim: ExpenseClaim | undefined;
      if (a.existing) {
        claim = ws.claims.find((c) => c.id === a.claimId);
        if (!claim) throw new Error('Claim not found.');
        if (!['DRAFT', 'RETURNED'].includes(claim.status)) throw new Error('This claim was already submitted.');
        claim.items = structuredClone(a.items);
        claim.total = a.items.reduce((s, i) => s + i.amount, 0);
        claim.status = 'SUBMITTED';
        claim.submittedAt = a.at;
        claim.history.push({ at: a.at, actor: emp.fullName, text: 'Submitted from mobile' });
      } else {
        if (a.items.length === 0) throw new Error('Add at least one expense.');
        const dates = a.items.map((i) => i.date).sort();
        claim = {
          id: a.claimId,
          claimNo: `EXP-${String(7000 + ws.claims.length)}`,
          employeeId: emp.id,
          title: a.title,
          periodFrom: dates[0],
          periodTo: dates[dates.length - 1],
          items: structuredClone(a.items),
          total: a.items.reduce((s, i) => s + i.amount, 0),
          status: 'SUBMITTED',
          createdAt: a.at,
          submittedAt: a.at,
          history: [
            { at: a.at, actor: emp.fullName, text: 'Claim created on mobile' },
            { at: a.at, actor: emp.fullName, text: 'Submitted' },
          ],
        };
        ws.claims.unshift(claim);
      }
      const req = createApproval(ws, {
        type: 'EXPENSE',
        refId: claim.id,
        title: `${claim.claimNo} · ${claim.title}`,
        summary: `${claim.items.length} items${violations ? ` · ${violations} policy flag(s)` : ''} · from mobile`,
        requesterId: emp.id,
        amount: claim.total,
        context: { violations, grade: emp.grade },
        createdAt: a.at,
      });
      claim.approvalRequestId = req.id;
      return;
    }
    case 'FORM_SUBMIT': {
      if (!a.entityKey) return; // stand-alone questionnaire: kept as an audited submission
      const ent = ws.entities.find((e) => e.key === a.entityKey);
      if (!ent || !ent.isActive) throw new Error('This form is linked to an entity that is no longer active.');
      if (ws.records.some((r) => r.id === a.recordId)) throw new Error('Already submitted.');
      const wf = ws.workflows.find((w) => w.key === ent.workflowKey);
      const status = wf ? (wf.states.find((st) => st.key === 'SUBMITTED')?.key ?? wf.states.find((st) => st.isInitial)?.key ?? wf.states[0]?.key ?? 'ACTIVE') : 'ACTIVE';
      const rec = { id: a.recordId, entityKey: ent.key, nodeId: a.nodeId, ownerUserId: emp.id, status, data: structuredClone(a.values), location: ent.hasLocation ? a.location : undefined, createdAt: a.at, updatedAt: a.at };
      ws.records.unshift(rec);
      if ((a.purpose === 'ORDER' || ent.key === 'order') && a.amount) {
        createApproval(ws, { type: 'ORDER', refId: rec.id, title: `Order ${String(a.values.order_no ?? rec.id.slice(-6).toUpperCase())}`, summary: `Value ₹${a.amount.toLocaleString('en-IN')} · captured on mobile`, requesterId: emp.id, amount: a.amount, createdAt: a.at });
      }
      return;
    }
  }
}

export function describeAction(ws: Workspace, a: MobileAction): string {
  const t = ws.terminology;
  switch (a.kind) {
    case 'PUNCH':
      return a.dir === 'IN' ? 'Attendance check-in' : 'Attendance check-out';
    case 'VISIT_START':
      return `${t.visit} check-in · ${custName(ws, a.customerId)}`;
    case 'VISIT_COMPLETE': {
      const v = ws.visits.find((x) => x.id === a.visitId);
      return `${t.visit} completed · ${v ? custName(ws, v.customerId) : ''} · ${a.outcome}`;
    }
    case 'VISIT_MISSED':
      return `${a.skip ? 'Skipped' : 'Missed'} stop · ${custName(ws, a.customerId)} (${a.reason})`;
    case 'CUSTOMER_CREATE':
      return `New ${t.customer.toLowerCase()} · ${a.customer.name}`;
    case 'CUSTOMER_UPDATE':
      return `${t.customer} contact update · ${custName(ws, a.customerId)}`;
    case 'TASK_UPDATE': {
      const task = ws.tasks.find((x) => x.id === a.taskId);
      return `${t.task} ${a.step.toLowerCase()} · ${task?.code ?? ''} ${task?.title ?? ''}`.trim();
    }
    case 'EXPENSE_SUBMIT':
      return `Expense claim · ${a.items.length} item(s) · ₹${a.items.reduce((s, i) => s + i.amount, 0).toLocaleString('en-IN')}`;
    case 'FORM_SUBMIT':
      return `${a.formName} submitted`;
  }
}

const OPEN_STATUSES = new Set(['PENDING', 'FAILED', 'CONFLICT']);

/** Workspace as the device sees it: server state + unsynced outbox actions applied optimistically. */
export function overlayOf(ws: Workspace, queue: QueueItem[]): Workspace {
  const pending = queue.filter((q) => OPEN_STATUSES.has(q.status));
  if (pending.length === 0) return ws;
  return produce(ws, (d) => {
    for (const q of pending) {
      try {
        applyAction(d as Workspace, q.action);
      } catch {
        /* an action that no longer applies (e.g. conflict) is simply not shown */
      }
    }
  });
}

export function useMobileWs(): Workspace {
  const ws = useWorkspace();
  const queue = useMobile((s) => s.queue);
  return useMemo(() => overlayOf(ws, queue), [ws, queue]);
}

function dryRun(base: Workspace, a: MobileAction): string | null {
  try {
    produce(base, (d) => applyAction(d as Workspace, a));
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export function mobileActor(ws: Workspace, userId: string) {
  const e = ws.employees.find((x) => x.id === userId);
  const dev = ws.devices.find((d) => d.employeeId === userId && d.status === 'ACTIVE');
  return { id: userId, name: e?.fullName ?? 'Mobile user', type: 'TENANT_USER' as const, deviceId: `MOBILE-${(dev?.model ?? 'device').replace(/\s+/g, '-')}` };
}

const AUDIT_ACTION: Record<MobileActionKind, string> = {
  PUNCH: 'attendance.punch',
  VISIT_START: 'visit.checked_in',
  VISIT_COMPLETE: 'visit.completed',
  VISIT_MISSED: 'visit.missed',
  CUSTOMER_CREATE: 'customer.onboarded_mobile',
  CUSTOMER_UPDATE: 'customer.contact_updated',
  TASK_UPDATE: 'task.updated',
  EXPENSE_SUBMIT: 'expense.submitted',
  FORM_SUBMIT: 'form.submitted',
};

function commit(a: MobileAction, label: string, viaSync: boolean): boolean {
  const ws = getWs();
  return mutateWs((d) => applyAction(d as Workspace, a), {
    actor: mobileActor(ws, a.employeeId),
    audit: {
      module: `${ACTION_META[a.kind].module} (mobile)`,
      action: AUDIT_ACTION[a.kind],
      target: label,
      after: a.kind === 'FORM_SUBMIT' ? { form: a.formKey, values: a.values, ...(viaSync && { replayedFromOfflineQueue: true }) } : viaSync ? { replayedFromOfflineQueue: true } : undefined,
    },
    quiet: viaSync,
  });
}

/**
 * Perform a mobile action. Online: validated and written to the workspace. Offline: validated
 * against the device's optimistic state and queued. Returns true when accepted.
 */
export function perform(a: MobileAction, opts: { successMessage?: string } = {}): boolean {
  const st = useMobile.getState();
  const server = getWs();
  const label = describeAction(overlayOf(server, st.queue), a);
  if (st.offline) {
    if (!ACTION_META[a.kind].offlineOk) {
      toast.warning('Needs a connection', 'This action is not available offline.');
      return false;
    }
    const err = dryRun(overlayOf(server, st.queue), a);
    if (err) {
      toast.error('Not allowed', err);
      return false;
    }
    const item: QueueItem = { id: uid('q'), action: a, label, createdAt: nowISO(), status: 'PENDING', attempts: 0 };
    useMobile.setState((s) => ({ queue: [...s.queue, item] }));
    toast.info('Saved offline', `${label} — queued, will sync when you are back online.`);
    return true;
  }
  const block = writeBlockReason(useSession.getState().tenantId);
  if (block) {
    toast.warning('Read-only', block);
    return false;
  }
  const err = dryRun(server, a);
  if (err) {
    toast.error('Not allowed', err);
    return false;
  }
  const ok = commit(a, label, false);
  if (ok && opts.successMessage) toast.success(opts.successMessage);
  return ok;
}

/* ---------------- sync ---------------- */
const CONTACT_LABEL: Record<string, string> = { contactPerson: 'Contact person', phone: 'Phone', address: 'Address' };

function detectConflict(server: Workspace, item: QueueItem): SyncConflict | null {
  const a = item.action;
  if (a.kind === 'CUSTOMER_UPDATE') {
    const c = server.customers.find((x) => x.id === a.customerId);
    if (!c) return null;
    const fields: ConflictField[] = [];
    for (const [k, mine] of Object.entries(a.changes)) {
      const serverVal = String((c as unknown as Record<string, unknown>)[k] ?? '');
      const base = a.base[k] ?? '';
      if (serverVal !== base && serverVal !== mine) fields.push({ key: k, label: CONTACT_LABEL[k] ?? k, base, mine, server: serverVal, choice: 'MINE', merged: k === 'phone' ? mine : `${serverVal} / ${mine}` });
    }
    if (!fields.length) return null;
    return { id: uid('cf'), queueItemId: item.id, kind: 'FIELDS', entityLabel: server.terminology.customer, recordLabel: c.name, recordId: c.id, detectedAt: nowISO(), note: 'The record was edited on the server after you changed it offline.', fields };
  }
  if (a.kind === 'TASK_UPDATE') {
    const t = server.tasks.find((x) => x.id === a.taskId);
    if (!t || t.assigneeId === a.baseAssigneeId) return null;
    const nm = (id: string) => server.employees.find((e) => e.id === id)?.fullName ?? id;
    return {
      id: uid('cf'),
      queueItemId: item.id,
      kind: 'REASSIGNED',
      entityLabel: server.terminology.task,
      recordLabel: `${t.code} · ${t.title}`,
      recordId: t.id,
      detectedAt: nowISO(),
      note: `Your manager reassigned this ${server.terminology.task.toLowerCase()} while your “${a.step.toLowerCase()}” update was waiting offline.`,
      fields: [{ key: 'assigneeId', label: 'Assigned to', base: nm(a.baseAssigneeId), mine: `${nm(a.baseAssigneeId)} (you) — apply my ${a.step.toLowerCase()}`, server: nm(t.assigneeId), choice: 'SERVER', merged: `Keep ${nm(t.assigneeId)}, add my update as a comment` }],
    };
  }
  return null;
}

export interface SyncResult {
  synced: number;
  failed: number;
  conflicts: number;
}

/** Replay the outbox in order (idempotent per item id). */
export function syncNow(): SyncResult {
  const st = useMobile.getState();
  const res: SyncResult = { synced: 0, failed: 0, conflicts: 0 };
  if (st.offline) {
    toast.warning('Offline', 'Go online to sync.');
    return res;
  }
  const queue = st.queue.map((q) => ({ ...q }));
  const newConflicts: SyncConflict[] = [];
  for (const q of queue) {
    if (q.status !== 'PENDING' && q.status !== 'FAILED') continue;
    q.attempts += 1;
    const server = getWs();
    const conflict = detectConflict(server, q);
    if (conflict) {
      q.status = 'CONFLICT';
      q.error = 'Conflict with a server-side change';
      newConflicts.push(conflict);
      res.conflicts++;
      continue;
    }
    const err = dryRun(server, q.action);
    if (err) {
      q.status = 'FAILED';
      q.error = err;
      res.failed++;
      continue;
    }
    if (commit(q.action, q.label, true)) {
      q.status = 'SYNCED';
      q.syncedAt = nowISO();
      q.error = undefined;
      res.synced++;
    } else {
      q.status = 'FAILED';
      q.error = writeBlockReason(useSession.getState().tenantId) ?? 'Server rejected the change';
      res.failed++;
    }
  }
  useMobile.setState((s) => ({ queue, conflicts: [...s.conflicts.filter((c) => !newConflicts.some((n) => n.queueItemId === c.queueItemId)), ...newConflicts], lastSyncAt: nowISO() }));
  if (res.synced + res.failed + res.conflicts === 0) toast.info('Up to date', 'Nothing to sync.');
  else if (res.conflicts || res.failed) toast.warning('Sync finished with issues', `${res.synced} synced · ${res.conflicts} conflict(s) · ${res.failed} failed`);
  else toast.success('Sync complete', `${res.synced} change(s) uploaded.`);
  return res;
}

/** Apply the user's field-level resolution of a conflict. */
export function resolveConflict(conflictId: string): boolean {
  const st = useMobile.getState();
  const cf = st.conflicts.find((c) => c.id === conflictId);
  const item = cf && st.queue.find((q) => q.id === cf.queueItemId);
  if (!cf || !item) return false;
  if (st.offline) {
    toast.warning('Offline', 'Go online to resolve conflicts.');
    return false;
  }
  const a = item.action;
  const ws = getWs();
  let ok = false;
  if (cf.kind === 'FIELDS' && a.kind === 'CUSTOMER_UPDATE') {
    const resolved: Record<string, string> = { ...a.changes };
    for (const f of cf.fields) resolved[f.key] = f.choice === 'MINE' ? f.mine : f.choice === 'SERVER' ? f.server : f.merged;
    ok = mutateWs(
      (d) => {
        const c = d.customers.find((x) => x.id === a.customerId);
        if (!c) throw new Error('Record not found');
        for (const [k, v] of Object.entries(resolved)) (c as unknown as Record<string, unknown>)[k] = v;
      },
      { actor: mobileActor(ws, a.employeeId), audit: { module: 'Customers (mobile)', action: 'sync.conflict_resolved', target: cf.recordLabel, before: Object.fromEntries(cf.fields.map((f) => [f.key, f.server])), after: resolved } },
    );
  } else if (cf.kind === 'REASSIGNED' && a.kind === 'TASK_UPDATE') {
    const choice = cf.fields[0]?.choice ?? 'SERVER';
    if (choice === 'SERVER') ok = true;
    else
      ok = mutateWs(
        (d) => {
          const t = d.tasks.find((x) => x.id === a.taskId);
          if (!t) throw new Error('Task not found');
          if (choice === 'MINE') {
            t.activity.push({ id: uid('act'), at: nowISO(), actorId: a.employeeId, type: 'COMMENT', text: 'Re-claimed after sync conflict (was reassigned while offline)' });
            t.assigneeId = a.employeeId;
            applyAction(d as Workspace, a);
          } else {
            t.activity.push({ id: uid('act'), at: nowISO(), actorId: a.employeeId, type: 'COMMENT', text: `Offline update merged as comment: ${a.step.toLowerCase()}${a.evidence?.comment ? ` — “${a.evidence.comment}”` : ''}` });
          }
        },
        { actor: mobileActor(ws, a.employeeId), audit: { module: 'Tasks (mobile)', action: 'sync.conflict_resolved', target: cf.recordLabel, after: { resolution: choice } } },
      );
  }
  if (!ok) return false;
  useMobile.setState((s) => ({
    conflicts: s.conflicts.filter((c) => c.id !== conflictId),
    queue: s.queue.map((q) => (q.id === item.id ? { ...q, status: 'SYNCED', syncedAt: nowISO(), error: undefined } : q)),
  }));
  toast.success('Conflict resolved', `${cf.recordLabel} is in sync.`);
  return true;
}

/**
 * Demo helper: go offline, make offline edits, then change the same records "on the server"
 * (as the back office) so that the next sync raises conflicts.
 */
export function createConflictScenario(userId: string): string {
  const server = getWs();
  const me = server.employees.find((e) => e.id === userId);
  if (!me) return 'Sign in first.';
  useMobile.setState({ offline: true });
  const st = useMobile.getState();
  const view = overlayOf(server, st.queue);
  const today = todayISO();
  const plan = view.beatPlans.find((p) => p.employeeId === userId && !p.isTemplate && p.stops.some((s) => s.date === today));
  const custId = plan?.stops.find((s) => s.date === today)?.customerId ?? view.customers.find((c) => c.ownerUserId === userId && c.status === 'ACTIVE')?.id;
  const cust = view.customers.find((c) => c.id === custId);
  const made: string[] = [];
  if (cust) {
    const base = { contactPerson: cust.contactPerson, phone: cust.phone };
    const mine = { contactPerson: `${cust.contactPerson.split(' ')[0]} (owner)`, phone: `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}` };
    const a: MobileAction = { kind: 'CUSTOMER_UPDATE', employeeId: userId, customerId: cust.id, changes: mine, base };
    useMobile.setState((s) => ({ queue: [...s.queue, { id: uid('q'), action: a, label: describeAction(view, a), createdAt: nowISO(), status: 'PENDING', attempts: 0 }] }));
    mutateWs(
      (d) => {
        const c = d.customers.find((x) => x.id === cust.id);
        if (c) {
          c.phone = `97${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
          c.contactPerson = `${cust.contactPerson.split(' ')[0]} Sharma`;
        }
      },
      { actor: { id: 'system', name: 'Back office (web)', type: 'TENANT_USER', deviceId: 'WEB-BROWSER' }, audit: { module: 'Customers', action: 'customer.updated', target: cust.name, before: base, after: { note: 'Edited on web while the field user was offline (demo)' } }, quiet: true },
    );
    made.push(`${server.terminology.customer.toLowerCase()} contact`);
  }
  const task = view.tasks.find((t) => t.assigneeId === userId && ['OPEN', 'ACCEPTED', 'RETURNED'].includes(t.status));
  const colleague = server.employees.find((e) => e.id !== userId && e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && e.roleIds.some((r) => me.roleIds.includes(r)));
  if (task && colleague) {
    const a: MobileAction = { kind: 'TASK_UPDATE', employeeId: userId, taskId: task.id, step: task.status === 'OPEN' ? 'ACCEPT' : 'START', at: nowISO(), baseAssigneeId: userId };
    useMobile.setState((s) => ({ queue: [...s.queue, { id: uid('q'), action: a, label: describeAction(view, a), createdAt: nowISO(), status: 'PENDING', attempts: 0 }] }));
    mutateWs(
      (d) => {
        const t = d.tasks.find((x) => x.id === task.id);
        if (t) {
          t.assigneeId = colleague.id;
          t.activity.push({ id: uid('act'), at: nowISO(), actorId: t.createdBy, type: 'COMMENT', text: `Reassigned to ${colleague.fullName} (web)` });
        }
      },
      { actor: { id: 'system', name: 'Manager (web)', type: 'TENANT_USER', deviceId: 'WEB-BROWSER' }, audit: { module: 'Tasks', action: 'task.reassigned', target: task.code, after: { assigneeId: colleague.id } }, quiet: true },
    );
    made.push(server.terminology.task.toLowerCase());
  }
  return made.length ? `Offline edits queued for ${made.join(' and ')}; the same records were changed on the server. Go online and sync to see the conflicts.` : 'No suitable records found for a conflict scenario.';
}
