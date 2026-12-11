/**
 * Shared selectors & rules for GPS tracking, attendance/leave and tasks (F6 area).
 * Pure functions over a Workspace (or an immer draft of it).
 */
import type {
  AttendanceRecord,
  AttendanceStatus,
  EvidenceRules,
  Employee,
  LatLng,
  LiveStatus,
  Task,
  TaskStatus,
  Workspace,
  WorkflowTransition,
} from '@/types';
import { dateRange, dayOfWeek, todayISO } from '@/lib/time';
import { descendantsOf, directManager, nodeById, pathOf } from '@/lib/hierarchy';
import { distanceM } from '@/lib/geo';
import { resolvePolicy } from '@/lib/policy';
import { userRoleIds } from '@/lib/rbac';

/* ---------------- attendance ---------------- */
export const ATT_STATUSES: AttendanceStatus[] = ['PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE', 'MISSED_PUNCH', 'WEEKLY_OFF', 'HOLIDAY'];

/** Reserved state colours for attendance (always shown with a label). */
export const ATT_COLOR: Record<AttendanceStatus | 'NOT_MARKED', string> = {
  PRESENT: '#059669',
  LATE: '#d97706',
  HALF_DAY: '#ea580c',
  ABSENT: '#dc2626',
  ON_LEAVE: '#7c3aed',
  MISSED_PUNCH: '#be123c',
  WEEKLY_OFF: '#cbd5e1',
  HOLIDAY: '#7dd3fc',
  NOT_MARKED: '#94a3b8',
};

export const ATT_LABEL: Record<AttendanceStatus | 'NOT_MARKED', string> = {
  PRESENT: 'Present',
  LATE: 'Late',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  ON_LEAVE: 'On leave',
  MISSED_PUNCH: 'Missed punch',
  WEEKLY_OFF: 'Weekly off',
  HOLIDAY: 'Holiday',
  NOT_MARKED: 'Not marked',
};

export type AttendanceBucket = AttendanceStatus | 'NOT_MARKED';

export function attendanceOn(ws: Workspace, employeeId: string, date: string): AttendanceRecord | undefined {
  return ws.attendance.find((a) => a.employeeId === employeeId && a.date === date);
}

/** Status of an employee on a date, including "not marked" when no record exists. */
export function bucketOf(ws: Workspace, employee: Employee, date: string): AttendanceBucket {
  const rec = attendanceOn(ws, employee.id, date);
  if (rec) return rec.status;
  const shift = ws.shifts.find((s) => s.id === employee.shiftId);
  if (shift?.weeklyOffs.includes(dayOfWeek(date))) return 'WEEKLY_OFF';
  if (ws.holidays.some((h) => h.date === date && h.type !== 'OPTIONAL')) return 'HOLIDAY';
  if (ws.leaves.some((l) => l.employeeId === employee.id && l.status === 'APPROVED' && l.from <= date && l.to >= date)) return 'ON_LEAVE';
  return 'NOT_MARKED';
}

export function breakdown(ws: Workspace, employees: Employee[], date: string): Record<AttendanceBucket, number> {
  const out = Object.fromEntries([...ATT_STATUSES, 'NOT_MARKED'].map((k) => [k, 0])) as Record<AttendanceBucket, number>;
  for (const e of employees) out[bucketOf(ws, e, date)]++;
  return out;
}

/** Working days between two dates (excludes the shift's weekly offs and non-optional holidays). */
export function workingDays(ws: Workspace, employee: Employee, from: string, to: string): number {
  if (!from || !to || to < from) return 0;
  const shift = ws.shifts.find((s) => s.id === employee.shiftId);
  const offs = shift?.weeklyOffs ?? [0];
  const hol = new Set(ws.holidays.filter((h) => h.type !== 'OPTIONAL').map((h) => h.date));
  return dateRange(from, to).filter((d) => !offs.includes(dayOfWeek(d)) && !hol.has(d)).length;
}

/** Group label for an employee: their manager (team) or parent territory. */
export function teamLabel(ws: Workspace, employeeId: string): string {
  const m = directManager(ws, employeeId);
  return m ? `${m.fullName}'s team` : 'Leadership / unassigned';
}

export function territoryLabel(ws: Workspace, employee: Employee): string {
  const nodeId = employee.territoryNodeIds[0];
  if (!nodeId) return employee.workMode === 'OFFICE' ? 'Office' : 'Unassigned';
  const path = pathOf(ws, nodeId);
  // group by the parent of the employee's own territory (e.g. beat → city)
  const parent = path.length >= 2 ? path[path.length - 2] : path[0];
  return parent?.name ?? nodeById(ws, nodeId)?.name ?? 'Unassigned';
}

/** Geofence anchor for attendance punches (office or first planned customer of the day). */
export function attendanceAnchor(ws: Workspace, employeeId: string, date: string): { label: string; location: LatLng; radiusM: number } | null {
  const pol = resolvePolicy(ws, employeeId).effective.attendance;
  const emp = ws.employees.find((e) => e.id === employeeId);
  if (pol.geofenceAnchor === 'FIRST_CUSTOMER' && emp?.workMode !== 'OFFICE') {
    const stops = todaysStops(ws, employeeId, date).sort((a, b) => a.sequence - b.sequence);
    const cust = stops.length ? ws.customers.find((c) => c.id === stops[0].customerId) : undefined;
    if (cust) return { label: `First stop · ${cust.name}`, location: cust.location, radiusM: pol.geofenceRadiusM };
  }
  const office = nearestOffice(ws, emp);
  if (office) return { label: office.name, location: office.location, radiusM: Math.max(office.radiusM, pol.geofenceRadiusM) };
  const terr = emp?.territoryNodeIds[0] ? nodeById(ws, emp.territoryNodeIds[0]) : undefined;
  if (terr?.center) return { label: terr.name, location: terr.center, radiusM: pol.geofenceRadiusM };
  return null;
}

function nearestOffice(ws: Workspace, emp: Employee | undefined) {
  if (!ws.officeLocations.length) return undefined;
  const terr = emp?.territoryNodeIds[0] ? nodeById(ws, emp.territoryNodeIds[0]) : undefined;
  const ref = terr?.center;
  if (!ref) return ws.officeLocations[0];
  return ws.officeLocations.slice().sort((a, b) => distanceM(a.location, ref) - distanceM(b.location, ref))[0];
}

/** Beat-plan stops scheduled for an employee on a date (submitted/approved/in-progress/completed plans). */
export function todaysStops(ws: Workspace, employeeId: string, date: string = todayISO()) {
  return ws.beatPlans
    .filter((p) => p.employeeId === employeeId && !p.isTemplate && p.status !== 'DRAFT' && p.status !== 'REJECTED')
    .flatMap((p) => p.stops)
    .filter((s) => s.date === date);
}

/* ---------------- live tracking ---------------- */
export const LIVE_COLOR: Record<LiveStatus, string> = {
  LIVE: '#059669',
  STALE: '#d97706',
  OFFLINE: '#94a3b8',
  NOT_TRACKING: '#cbd5e1',
};

export const LIVE_LABEL: Record<LiveStatus, string> = {
  LIVE: 'Live',
  STALE: 'Stale',
  OFFLINE: 'Offline',
  NOT_TRACKING: 'Not tracking',
};

export function territoryFilterSet(ws: Workspace, nodeId: string | null): Set<string> | null {
  if (!nodeId) return null;
  return new Set(descendantsOf(ws, nodeId, true).map((n) => n.id));
}

export function primaryDevice(ws: Workspace, employeeId: string) {
  return ws.devices.find((d) => d.employeeId === employeeId && d.status === 'ACTIVE' && d.isPrimary) ?? ws.devices.find((d) => d.employeeId === employeeId && d.status === 'ACTIVE');
}

/* ---------------- tasks ---------------- */
export const TASK_PRIORITIES: Task['priority'][] = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'];

/** A task may carry its own evidence requirements (set at creation); otherwise the category's rules apply. */
export type TaskWithEvidence = Task & { requiredEvidence?: EvidenceRules };

export function taskWorkflow(ws: Workspace) {
  return ws.workflows.find((w) => w.key === 'task');
}

export const TASK_ORDER: TaskStatus[] = ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'RETURNED', 'CLOSED'];

export function taskStates(ws: Workspace): { key: string; label: string }[] {
  const wf = taskWorkflow(ws);
  if (!wf) return TASK_ORDER.map((k) => ({ key: k, label: k }));
  const order = (k: string) => {
    const i = TASK_ORDER.indexOf(k as TaskStatus);
    return i === -1 ? 50 : i;
  };
  return wf.states.slice().sort((a, b) => order(a.key) - order(b.key)).map((s) => ({ key: s.key, label: s.label }));
}

export function requiredEvidence(ws: Workspace, task: TaskWithEvidence, transition?: WorkflowTransition): EvidenceRules {
  const cat = ws.taskCategories.find((c) => c.id === task.categoryId)?.evidence;
  const base = task.requiredEvidence ?? cat ?? { photo: false, gps: false, signature: false, comment: false };
  const tr = transition?.evidence;
  // Category / task evidence applies to the submission transition; the workflow can add more.
  const submitting = transition?.to === 'SUBMITTED';
  return {
    photo: Boolean((submitting && base.photo) || tr?.photo),
    gps: Boolean((submitting && base.gps) || tr?.gps),
    signature: Boolean((submitting && base.signature) || tr?.signature),
    comment: Boolean((submitting && base.comment) || tr?.comment),
  };
}

export type TaskActorRole = 'ASSIGNEE' | 'REVIEWER';

/** Transitions out of SUBMITTED are review actions; everything else is done by the assignee. */
export function transitionActor(t: WorkflowTransition): TaskActorRole {
  return t.from === 'SUBMITTED' || t.to === 'CLOSED' || t.to === 'RETURNED' ? 'REVIEWER' : 'ASSIGNEE';
}

export interface TransitionCheck {
  transition: WorkflowTransition;
  allowed: boolean;
  reason?: string;
}

/** Workflow-driven transitions available to a user for a task (role guards + actor rules + permissions). */
export function taskTransitions(ws: Workspace, task: Task, userId: string, perms: { has: (k: string) => boolean; isOrgAdmin: boolean }): TransitionCheck[] {
  const wf = taskWorkflow(ws);
  if (!wf) return [];
  const roles = new Set(userRoleIds(ws, userId));
  return wf.transitions
    .filter((t) => t.from === task.status)
    .map((t) => {
      const actor = transitionActor(t);
      if (t.allowedRoleIds.length && !t.allowedRoleIds.some((r) => roles.has(r)) && !perms.isOrgAdmin) {
        return { transition: t, allowed: false, reason: 'Your role is not allowed to perform this transition (workflow guard)' };
      }
      if (actor === 'ASSIGNEE') {
        if (task.assigneeId !== userId) return { transition: t, allowed: false, reason: 'Only the assignee can do this' };
        if (!perms.has('task.record.execute')) return { transition: t, allowed: false, reason: 'Requires task.record.execute' };
      } else {
        if (!perms.has('task.record.close')) return { transition: t, allowed: false, reason: 'Requires task.record.close' };
        if (task.assigneeId === userId && !perms.isOrgAdmin) return { transition: t, allowed: false, reason: 'You cannot review your own task' };
      }
      return { transition: t, allowed: true };
    });
}

export function closureApproval(ws: Workspace, taskId: string) {
  return ws.approvals.find((a) => a.type === 'TASK' && a.refId === taskId && a.status === 'PENDING');
}

export function isOpenTask(status: string) {
  return ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'RETURNED'].includes(status);
}
