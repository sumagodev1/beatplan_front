/**
 * Write actions for tracking / attendance / leave / tasks. Every change goes through mutateWs so
 * read-only tenants, audit entries and engine rules (approvals, workflow) are enforced in one place.
 */
import type { AttendancePunch, AttendanceRecord, EvidenceRules, LatLng, LeaveRequest, Task, Workspace } from '@/types';
import { createApproval, decide, matchRule } from '@/lib/approvals';
import { notify } from '@/lib/notify';
import { atTime, minutesBetween, nowISO, todayISO } from '@/lib/time';
import { uid } from '@/lib/utils';
import { mutateWs } from '@/store/workspaces';
import { toast } from '@/store/toast';
import { useSession } from '@/store/session';
import { closureApproval, taskWorkflow, type TaskWithEvidence } from './helpers';

const me = () => useSession.getState().userId;

/* ---------------- approvals ---------------- */
export function decideApproval(approvalId: string, decision: 'APPROVED' | 'REJECTED' | 'RETURNED', comment?: string, label = 'Request'): boolean {
  let message = '';
  const ok = mutateWs(
    (d) => {
      const r = decide(d as Workspace, approvalId, me(), decision, comment);
      if (!r.ok) throw new Error(r.message);
      message = r.message;
    },
    { audit: { module: 'Approvals', action: `approval.${decision.toLowerCase()}`, target: label, after: { decision, comment } } },
  );
  if (ok) toast.success(message || 'Decision recorded', label);
  return ok;
}

/* ---------------- attendance punches ---------------- */
export interface PunchInput {
  kind: 'IN' | 'OUT';
  location?: LatLng;
  selfie: boolean;
  geofenceOk: boolean;
  distanceM?: number;
  mockDetected: boolean;
}

export function recordPunch(input: PunchInput): boolean {
  const userId = me();
  const at = nowISO();
  const date = todayISO();
  let summary = '';
  const ok = mutateWs(
    (d) => {
      const emp = d.employees.find((e) => e.id === userId);
      if (!emp) throw new Error('Employee not found');
      const shift = d.shifts.find((s) => s.id === emp.shiftId) ?? d.shifts[0];
      const punch: AttendancePunch = { at, location: input.location, selfie: input.selfie, geofenceOk: input.geofenceOk, distanceM: input.distanceM, mockDetected: input.mockDetected, source: 'WEB' };
      let rec = d.attendance.find((a) => a.employeeId === userId && a.date === date);
      if (input.kind === 'IN') {
        if (rec?.checkIn) throw new Error('You have already checked in today.');
        if (!rec) {
          const r: AttendanceRecord = { id: uid('att'), employeeId: userId, date, shiftId: emp.shiftId, status: 'PRESENT', mode: emp.workMode === 'OFFICE' ? 'OFFICE' : 'FIELD' };
          d.attendance.push(r);
          rec = d.attendance[d.attendance.length - 1];
        }
        rec.checkIn = punch;
        const grace = shift?.graceMin ?? d.policies.attendance.lateGraceMin;
        const late = shift ? minutesBetween(atTime(date, shift.start), at) : 0;
        if (late > grace) {
          rec.status = 'LATE';
          rec.lateMinutes = late;
        } else rec.status = 'PRESENT';
        summary = rec.status === 'LATE' ? `Checked in ${late} min late` : 'Checked in on time';
        const live = d.live.find((l) => l.employeeId === userId);
        if (live && input.location) {
          live.status = 'LIVE';
          live.lat = input.location.lat;
          live.lng = input.location.lng;
          live.lastPingAt = at;
          live.activity = 'Checked in';
          live.mockDetected = input.mockDetected;
        }
      } else {
        if (!rec?.checkIn) throw new Error('Check in first.');
        if (rec.checkOut) throw new Error('You have already checked out today.');
        rec.checkOut = punch;
        rec.workMinutes = minutesBetween(rec.checkIn.at, at);
        const pol = d.policies.attendance;
        if (rec.workMinutes < pol.halfDayMinHours * 60) rec.status = 'HALF_DAY';
        if (shift) {
          const early = minutesBetween(at, atTime(date, shift.end));
          if (early > 0) rec.earlyMinutes = early;
        }
        summary = `Checked out · ${Math.floor(rec.workMinutes / 60)}h ${rec.workMinutes % 60}m worked`;
        const live = d.live.find((l) => l.employeeId === userId);
        if (live) {
          live.status = 'NOT_TRACKING';
          live.activity = 'Not on duty';
          live.lastPingAt = at;
        }
      }
    },
    { audit: { module: 'Attendance', action: input.kind === 'IN' ? 'attendance.check_in' : 'attendance.check_out', target: date, after: { source: 'WEB', geofenceOk: input.geofenceOk, selfie: input.selfie, mock: input.mockDetected } } },
  );
  if (ok) toast.success(summary, 'Web punch recorded (simulated verification)');
  return ok;
}

export function overrideAttendance(recordId: string, status: AttendanceRecord['status'], reason: string): boolean {
  let before = '';
  const ok = mutateWs(
    (d) => {
      const r = d.attendance.find((a) => a.id === recordId);
      if (!r) throw new Error('Record not found');
      before = r.status;
      r.status = status;
    },
    { audit: { module: 'Attendance', action: 'attendance.override', target: recordId, before: { status: before }, after: { status }, reason } },
  );
  if (ok) toast.success('Attendance status updated');
  return ok;
}

/* ---------------- corrections ---------------- */
export function requestCorrection(input: { date: string; punchType: 'CHECK_IN' | 'CHECK_OUT' | 'BOTH'; inTime?: string; outTime?: string; reason: string; daysAgo: number }): boolean {
  const userId = me();
  let routed = '';
  const ok = mutateWs(
    (d) => {
      if (d.corrections.some((c) => c.employeeId === userId && c.date === input.date && c.status === 'PENDING')) throw new Error('A correction for this date is already pending.');
      const c = {
        id: uid('cor'),
        employeeId: userId,
        date: input.date,
        punchType: input.punchType,
        requestedIn: input.inTime ? atTime(input.date, input.inTime) : undefined,
        requestedOut: input.outTime ? atTime(input.date, input.outTime) : undefined,
        reason: input.reason,
        status: 'PENDING' as const,
        appliedAt: nowISO(),
      };
      d.corrections.unshift(c);
      const label = input.punchType === 'BOTH' ? 'Missed punches' : input.punchType === 'CHECK_IN' ? 'Missed check-in' : 'Missed check-out';
      const req = createApproval(d as Workspace, { type: 'ATTENDANCE_CORRECTION', refId: c.id, title: `${label} on ${input.date}`, summary: input.reason, requesterId: userId, context: { daysAgo: input.daysAgo } });
      d.corrections[0].approvalRequestId = req.id;
      routed = `${req.ruleName} · ${req.steps.length} level(s)`;
    },
    { audit: { module: 'Attendance', action: 'attendance.correction_requested', target: input.date, after: { punchType: input.punchType } } },
  );
  if (ok) toast.success('Correction submitted for approval', routed);
  return ok;
}

/* ---------------- leave ---------------- */
export function applyLeave(input: { typeCode: string; typeName: string; from: string; to: string; days: number; halfDay: boolean; reason: string }): boolean {
  const userId = me();
  let routed = '';
  const ok = mutateWs(
    (d) => {
      const overlap = d.leaves.find((l) => l.employeeId === userId && (l.status === 'PENDING' || l.status === 'APPROVED') && l.from <= input.to && l.to >= input.from);
      if (overlap) throw new Error(`Overlaps an existing ${overlap.status.toLowerCase()} leave (${overlap.from} → ${overlap.to}).`);
      const lv: LeaveRequest = { id: uid('lv'), employeeId: userId, typeCode: input.typeCode, from: input.from, to: input.to, days: input.days, halfDay: input.halfDay, reason: input.reason, status: 'PENDING', appliedAt: nowISO() };
      d.leaves.unshift(lv);
      const req = createApproval(d as Workspace, {
        type: 'LEAVE',
        refId: lv.id,
        title: `${input.days} day(s) ${input.typeName}`,
        summary: `${input.from} → ${input.to} · ${input.reason}`,
        requesterId: userId,
        context: { days: input.days, leaveType: input.typeCode },
      });
      d.leaves[0].approvalRequestId = req.id;
      routed = `Rule: ${req.ruleName} · ${req.steps.length} approval level(s)`;
    },
    { audit: { module: 'Leave', action: 'leave.applied', target: `${input.typeCode} ${input.from} → ${input.to}`, after: { days: input.days } } },
  );
  if (ok) toast.success('Leave request submitted', routed);
  return ok;
}

export function cancelLeave(leaveId: string): boolean {
  const ok = mutateWs(
    (d) => {
      const lv = d.leaves.find((l) => l.id === leaveId);
      if (!lv || lv.status !== 'PENDING') throw new Error('Only pending requests can be cancelled.');
      lv.status = 'CANCELLED';
      const req = d.approvals.find((a) => a.id === lv.approvalRequestId);
      if (req && req.status === 'PENDING') {
        const step = req.steps[req.currentStep];
        if (step) step.status = 'SKIPPED';
        req.status = 'CANCELLED';
        req.updatedAt = nowISO();
        const emp = d.employees.find((e) => e.id === lv.employeeId);
        req.history.push({ at: nowISO(), actor: emp?.fullName ?? 'Requester', text: 'Cancelled by requester' });
        if (step) notify(d as Workspace, step.approverIds, { title: 'Leave request withdrawn', body: `${emp?.fullName}: ${req.title}`, eventKey: 'leave.cancelled', module: 'Leave', link: 'approvals' });
      }
    },
    { audit: { module: 'Leave', action: 'leave.cancelled', target: leaveId } },
  );
  if (ok) toast.success('Leave request cancelled');
  return ok;
}

/* ---------------- tasks ---------------- */
export interface NewTaskInput {
  title: string;
  description: string;
  categoryId: string;
  priority: Task['priority'];
  dueDate: string;
  assigneeIds: string[];
  link?: Task['link'];
  requiredEvidence: EvidenceRules;
}

export function createTasks(input: NewTaskInput): boolean {
  const userId = me();
  const ok = mutateWs(
    (d) => {
      if (!input.assigneeIds.length) throw new Error('Choose at least one assignee.');
      const groupId = input.assigneeIds.length > 1 ? uid('grp') : undefined;
      const at = nowISO();
      const base = 3100 + d.tasks.length;
      input.assigneeIds.forEach((assigneeId, i) => {
        const t: TaskWithEvidence = {
          id: uid('tsk'),
          code: `TK-${base + i}`,
          title: input.title,
          description: input.description,
          categoryId: input.categoryId,
          assigneeId,
          groupId,
          createdBy: userId,
          priority: input.priority,
          dueDate: input.dueDate,
          status: 'OPEN',
          link: input.link,
          createdAt: at,
          updatedAt: at,
          evidence: { photos: 0, signature: false },
          activity: [{ id: uid('act'), at, actorId: userId, type: 'CREATE', text: groupId ? `Assigned to team (fan-out, ${input.assigneeIds.length} people)` : 'Task created and assigned' }],
          requiredEvidence: input.requiredEvidence,
        };
        d.tasks.unshift(t as Task);
      });
      notify(d as Workspace, input.assigneeIds, { title: input.priority === 'URGENT' ? 'Urgent task assigned' : 'New task assigned', body: input.title, eventKey: 'task.assigned', module: 'Tasks', link: 'tasks', priority: input.priority === 'URGENT' ? 'HIGH' : 'NORMAL' });
    },
    { audit: { module: 'Tasks', action: 'task.created', target: input.title, after: { assignees: input.assigneeIds.length, priority: input.priority, due: input.dueDate } } },
  );
  if (ok) toast.success(input.assigneeIds.length > 1 ? `Task assigned to ${input.assigneeIds.length} people` : 'Task created');
  return ok;
}

export interface EvidencePayload {
  photos: string[];
  gps?: LatLng;
  signature?: string;
  comment?: string;
}

/**
 * Apply a workflow transition to a task. Closing an URGENT task (or any task whose TASK approval
 * rule matches) creates an approval request instead of closing directly.
 */
export function transitionTask(taskId: string, transitionId: string, ev: EvidencePayload): boolean {
  const userId = me();
  let message = '';
  let auditTarget = taskId;
  let toStatus = '';
  const ok = mutateWs(
    (d) => {
      const wsd = d as Workspace;
      const task = d.tasks.find((t) => t.id === taskId);
      if (!task) throw new Error('Task not found');
      const tr = taskWorkflow(wsd)?.transitions.find((t) => t.id === transitionId);
      if (!tr) throw new Error('Transition not found in the Task lifecycle workflow');
      if (tr.from !== task.status) throw new Error(`Task is ${task.status.toLowerCase()} — “${tr.label}” is no longer available`);
      auditTarget = `${task.code} · ${task.title}`;
      toStatus = tr.to;
      const at = nowISO();
      const actor = d.employees.find((e) => e.id === userId);
      // evidence
      if (ev.photos.length || ev.gps || ev.signature || ev.comment) {
        if (tr.to === 'SUBMITTED') {
          task.evidence = { photos: ev.photos.length, gps: ev.gps, signature: Boolean(ev.signature), comment: ev.comment };
          const parts = [ev.photos.length ? `${ev.photos.length} photo(s)` : '', ev.gps ? 'GPS' : '', ev.signature ? 'signature' : ''].filter(Boolean).join(', ');
          task.activity.push({ id: uid('act'), at, actorId: userId, type: 'EVIDENCE', text: `Submitted${parts ? ` with ${parts}` : ''}${ev.comment ? ` — “${ev.comment}”` : ''}` });
        } else if (ev.comment && tr.to !== 'RETURNED') {
          task.activity.push({ id: uid('act'), at, actorId: userId, type: 'COMMENT', text: ev.comment });
        }
      }
      if (tr.to === 'CLOSED') {
        const rule = matchRule(wsd, 'TASK', { priority: task.priority });
        if (rule && !closureApproval(wsd, task.id)) {
          const req = createApproval(wsd, { type: 'TASK', refId: task.id, title: `Close ${task.code}: ${task.title}`, summary: `${task.priority} task · closure requested by ${actor?.fullName ?? 'reviewer'}`, requesterId: task.assigneeId, context: { priority: task.priority } });
          task.activity.push({ id: uid('act'), at, actorId: userId, type: 'STATUS', text: `Closure sent for approval (${req.code}, rule “${req.ruleName}”)` });
          task.updatedAt = at;
          message = req.status === 'APPROVED' ? 'Closed (auto-approved by rule)' : `Closure needs approval — ${req.code} created`;
          return;
        }
      }
      task.status = tr.to as Task['status'];
      task.updatedAt = at;
      if (tr.to === 'RETURNED') task.activity.push({ id: uid('act'), at, actorId: userId, type: 'RETURN', text: `Returned: ${ev.comment ?? ''}` });
      else if (tr.to !== 'SUBMITTED') task.activity.push({ id: uid('act'), at, actorId: userId, type: 'STATUS', text: tr.label });
      message = `${tr.label} · ${task.code}`;
      if (tr.to === 'SUBMITTED') notify(wsd, [task.createdBy], { title: 'Task submitted for review', body: `${actor?.fullName}: ${task.title}`, eventKey: 'task.submitted', module: 'Tasks', link: 'tasks' });
      if (tr.to === 'RETURNED') notify(wsd, [task.assigneeId], { title: 'Task returned for rework', body: `${task.title} — ${ev.comment ?? ''}`, eventKey: 'task.returned', module: 'Tasks', link: 'tasks', priority: 'HIGH' });
      if (tr.to === 'CLOSED') notify(wsd, [task.assigneeId], { title: 'Task closed', body: task.title, eventKey: 'task.closed', module: 'Tasks', link: 'tasks' });
    },
    { audit: { module: 'Tasks', action: `task.transition`, target: taskId, after: { to: transitionId } } },
  );
  if (ok) toast.success(message || 'Task updated', toStatus ? auditTarget : undefined);
  return ok;
}

export function commentTask(taskId: string, text: string): boolean {
  const userId = me();
  return mutateWs((d) => {
    const t = d.tasks.find((x) => x.id === taskId);
    if (!t) throw new Error('Task not found');
    t.activity.push({ id: uid('act'), at: nowISO(), actorId: userId, type: 'COMMENT', text });
    t.updatedAt = nowISO();
  });
}

export function reassignTask(taskId: string, assigneeId: string): boolean {
  const ok = mutateWs(
    (d) => {
      const t = d.tasks.find((x) => x.id === taskId);
      if (!t) throw new Error('Task not found');
      const from = d.employees.find((e) => e.id === t.assigneeId)?.fullName;
      const to = d.employees.find((e) => e.id === assigneeId)?.fullName;
      t.assigneeId = assigneeId;
      t.updatedAt = nowISO();
      t.activity.push({ id: uid('act'), at: nowISO(), actorId: me(), type: 'STATUS', text: `Reassigned from ${from} to ${to}` });
      notify(d as Workspace, [assigneeId], { title: 'Task assigned to you', body: t.title, eventKey: 'task.assigned', module: 'Tasks', link: 'tasks' });
    },
    { audit: { module: 'Tasks', action: 'task.reassigned', target: taskId, after: { assigneeId } } },
  );
  if (ok) toast.success('Task reassigned');
  return ok;
}
