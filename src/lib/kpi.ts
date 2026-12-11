/**
 * Central versioned KPI engine (M10). Every dashboard, report, manager view and the mobile
 * home calls these functions, so the same metric shows the same number everywhere.
 */
import type { Employee, Visit, Workspace } from '@/types';
import { pct } from './format';
import { buildDayTimeline, liveView } from './gps';
import { addDays, dateRange, todayISO } from './time';

export const KPI_ENGINE = { version: '3.2.0', releasedOn: '2026-11-02' };

export interface DateRangeISO {
  from: string;
  to: string;
}

export interface KpiScope {
  employeeIds?: Set<string> | null; // null/undefined = everyone in tenant
}

const NEGATIVE_OUTCOME = /(unavailable|not available|closed|denied|refused|not contactable|not ready|absent)/i;

export function isProductive(v: Visit): boolean {
  if (v.status !== 'COMPLETED') return false;
  if ((v.orderValue ?? 0) > 0) return true;
  return !!v.outcome && !NEGATIVE_OUTCOME.test(v.outcome);
}

export function presetRange(preset: 'today' | '7d' | '30d' | 'mtd' | 'week'): DateRangeISO {
  const t = todayISO();
  switch (preset) {
    case 'today':
      return { from: t, to: t };
    case '7d':
      return { from: addDays(t, -6), to: t };
    case '30d':
      return { from: addDays(t, -29), to: t };
    case 'mtd':
      return { from: t.slice(0, 8) + '01', to: t };
    case 'week': {
      const d = new Date(t);
      const dow = (d.getDay() + 6) % 7;
      return { from: addDays(t, -dow), to: t };
    }
  }
}

export function scopedEmployees(ws: Workspace, scope: KpiScope): Employee[] {
  return ws.employees.filter((e) => e.status === 'ACTIVE' && (!scope.employeeIds || scope.employeeIds.has(e.id)));
}

export interface KpiSnapshot {
  employees: number;
  fieldEmployees: number;
  today: { present: number; late: number; halfDay: number; absent: number; onLeave: number; notMarked: number; checkedIn: number };
  attendancePct: number;
  plannedStops: number;
  visitedStops: number;
  missedStops: number;
  pendingStops: number;
  beatAdherencePct: number;
  completedVisits: number;
  missedVisits: number;
  inProgressVisits: number;
  unplannedVisits: number;
  flaggedVisits: number;
  productivePct: number;
  avgVisitMin: number;
  customersInScope: number;
  customersVisited: number;
  coveragePct: number;
  frequencyCompliancePct: number;
  orderValue: number;
  targetValue: number;
  targetAchievedValue: number;
  targetAchievementPct: number;
  tasksOpen: number;
  tasksOverdue: number;
  tasksClosed: number;
  claimsSubmittedValue: number;
  claimsApprovedValue: number;
  /** Point-in-time: claims awaiting approval right now (not range-bound). */
  claimsPending: number;
  /** Policy-flagged expense items on claims created in the range. */
  policyViolations: number;
  pendingApprovals: number;
  live: number;
  stale: number;
  offline: number;
  notTracking: number;
  distanceKm: number;
}

export function computeKpis(ws: Workspace, scope: KpiScope, range: DateRangeISO, opts: { withDistance?: boolean } = {}): KpiSnapshot {
  const today = todayISO();
  const emps = scopedEmployees(ws, scope);
  const ids = new Set(emps.map((e) => e.id));
  const inR = (d: string) => d >= range.from && d <= range.to;

  const todayAtt = ws.attendance.filter((a) => a.date === today && ids.has(a.employeeId));
  const t = { present: 0, late: 0, halfDay: 0, absent: 0, onLeave: 0, notMarked: 0, checkedIn: 0 };
  for (const e of emps) {
    const a = todayAtt.find((x) => x.employeeId === e.id);
    if (!a) {
      t.notMarked++;
      continue;
    }
    if (a.checkIn && !a.checkOut) t.checkedIn++;
    if (a.status === 'PRESENT') t.present++;
    else if (a.status === 'LATE') t.late++;
    else if (a.status === 'HALF_DAY') t.halfDay++;
    else if (a.status === 'ABSENT') t.absent++;
    else if (a.status === 'ON_LEAVE') t.onLeave++;
    else if (a.status === 'MISSED_PUNCH') t.notMarked++;
  }

  const attR = ws.attendance.filter((a) => ids.has(a.employeeId) && inR(a.date) && !['WEEKLY_OFF', 'HOLIDAY', 'ON_LEAVE'].includes(a.status));
  const attended = attR.reduce((s, a) => s + (a.status === 'PRESENT' || a.status === 'LATE' ? 1 : a.status === 'HALF_DAY' ? 0.5 : 0), 0);

  const plans = ws.beatPlans.filter((p) => ids.has(p.employeeId) && ['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(p.status));
  const stops = plans.flatMap((p) => p.stops).filter((s) => inR(s.date));
  const due = stops.filter((s) => s.date < today || s.status !== 'PLANNED');
  const visitedStops = stops.filter((s) => s.status === 'VISITED').length;
  const missedStops = stops.filter((s) => s.status === 'MISSED' || s.status === 'SKIPPED').length;

  const visits = ws.visits.filter((v) => ids.has(v.employeeId) && inR(v.date));
  const completed = visits.filter((v) => v.status === 'COMPLETED');
  const productive = completed.filter(isProductive);

  const custScope = ws.customers.filter((c) => c.status === 'ACTIVE' && (!scope.employeeIds || (c.ownerUserId && ids.has(c.ownerUserId))));
  const custIds = new Set(custScope.map((c) => c.id));
  const visitedCust = new Set(completed.filter((v) => custIds.has(v.customerId)).map((v) => v.customerId));
  const days = Math.max(1, dateRange(range.from, range.to).length);
  const visitCount = new Map<string, number>();
  for (const v of completed) visitCount.set(v.customerId, (visitCount.get(v.customerId) ?? 0) + 1);
  const compliant = custScope.filter((c) => (visitCount.get(c.id) ?? 0) >= Math.max(1, Math.round((ws.visitNorms[c.category] * days) / 30))).length;

  const month = range.to.slice(0, 7);
  const targets = ws.targets.filter((tg) => ids.has(tg.employeeId) && tg.month === month);
  const targetValue = targets.reduce((s, x) => s + x.target, 0);
  const targetAchieved = targets.reduce((s, x) => s + x.achieved, 0);

  const tasks = ws.tasks.filter((x) => ids.has(x.assigneeId));
  const claims = ws.claims.filter((c) => ids.has(c.employeeId));
  const claimsInR = claims.filter((c) => c.submittedAt && inR(c.submittedAt.slice(0, 10)));

  const liveViews = ws.live.filter((l) => ids.has(l.employeeId)).map((l) => liveView(l));

  let distanceKm = 0;
  if (opts.withDistance) {
    for (const a of ws.attendance) {
      if (ids.has(a.employeeId) && inR(a.date) && a.checkIn) distanceKm += buildDayTimeline(ws, a.employeeId, a.date).filteredKm;
    }
  }

  return {
    employees: emps.length,
    fieldEmployees: emps.filter((e) => e.workMode !== 'OFFICE').length,
    today: t,
    attendancePct: pct(attended, attR.length),
    plannedStops: stops.length,
    visitedStops,
    missedStops,
    pendingStops: stops.filter((s) => s.status === 'PLANNED' && s.date >= today).length,
    beatAdherencePct: pct(visitedStops, due.length),
    completedVisits: completed.length,
    missedVisits: visits.filter((v) => v.status === 'MISSED').length,
    inProgressVisits: visits.filter((v) => v.status === 'IN_PROGRESS').length,
    unplannedVisits: visits.filter((v) => !v.planned).length,
    flaggedVisits: visits.filter((v) => v.flagged).length,
    productivePct: pct(productive.length, completed.length),
    avgVisitMin: completed.length ? Math.round(completed.reduce((s, v) => s + (v.durationMin ?? 0), 0) / completed.length) : 0,
    customersInScope: custScope.length,
    customersVisited: visitedCust.size,
    coveragePct: pct(visitedCust.size, custScope.length),
    frequencyCompliancePct: pct(compliant, custScope.length),
    orderValue: completed.reduce((s, v) => s + (v.orderValue ?? 0), 0),
    targetValue,
    targetAchievedValue: targetAchieved,
    targetAchievementPct: pct(targetAchieved, targetValue),
    tasksOpen: tasks.filter((x) => x.status !== 'CLOSED').length,
    tasksOverdue: tasks.filter((x) => isTaskOverdue(x.status, x.dueDate)).length,
    tasksClosed: tasks.filter((x) => x.status === 'CLOSED' && inR(x.updatedAt.slice(0, 10))).length,
    claimsSubmittedValue: claimsInR.reduce((s, c) => s + c.total, 0),
    claimsApprovedValue: claimsInR.filter((c) => c.status === 'APPROVED' || c.status === 'PAID').reduce((s, c) => s + c.total, 0),
    claimsPending: claims.filter((c) => c.status === 'SUBMITTED').length,
    policyViolations: claimsInR.flatMap((c) => c.items).filter((i) => i.violation).length,
    pendingApprovals: ws.approvals.filter((r) => r.status === 'PENDING' && ids.has(r.requesterId)).length,
    live: liveViews.filter((l) => l.displayStatus === 'LIVE').length,
    stale: liveViews.filter((l) => l.displayStatus === 'STALE').length,
    offline: liveViews.filter((l) => l.displayStatus === 'OFFLINE').length,
    notTracking: liveViews.filter((l) => l.displayStatus === 'NOT_TRACKING').length,
    distanceKm: Math.round(distanceKm * 10) / 10,
  };
}

export function isTaskOverdue(status: string, dueDate: string): boolean {
  return !['CLOSED', 'SUBMITTED'].includes(status) && dueDate < todayISO();
}

export interface DailyVisitPoint {
  date: string;
  planned: number;
  completed: number;
  missed: number;
}

export function dailyVisitSeries(ws: Workspace, scope: KpiScope, range: DateRangeISO): DailyVisitPoint[] {
  const ids = new Set(scopedEmployees(ws, scope).map((e) => e.id));
  return dateRange(range.from, range.to).map((date) => {
    const stops = ws.beatPlans.filter((p) => ids.has(p.employeeId) && p.status !== 'DRAFT' && p.status !== 'REJECTED' && p.status !== 'SUBMITTED').flatMap((p) => p.stops).filter((s) => s.date === date);
    const visits = ws.visits.filter((v) => ids.has(v.employeeId) && v.date === date);
    return {
      date,
      planned: stops.length,
      completed: visits.filter((v) => v.status === 'COMPLETED').length,
      missed: visits.filter((v) => v.status === 'MISSED').length,
    };
  });
}

export interface Scorecard {
  employee: Employee;
  plannedStops: number;
  visitedStops: number;
  adherencePct: number;
  completedVisits: number;
  productivePct: number;
  avgVisitMin: number;
  attendancePct: number;
  tasksClosed: number;
  tasksOverdue: number;
  orderValue: number;
  targetPct: number;
  distanceKm: number;
  score: number;
}

/** Weighted productivity score (KPI v3.2): adherence 35%, productive 25%, attendance 25%, tasks 15%. */
export function scorecards(ws: Workspace, employeeIds: string[], range: DateRangeISO, withDistance = false): Scorecard[] {
  return employeeIds
    .map((id) => ws.employees.find((e) => e.id === id))
    .filter((e): e is Employee => !!e && e.status === 'ACTIVE')
    .map((employee) => {
      const k = computeKpis(ws, { employeeIds: new Set([employee.id]) }, range, { withDistance });
      const taskScore = k.tasksOverdue === 0 ? 100 : Math.max(0, 100 - k.tasksOverdue * 20);
      const score = Math.round(k.beatAdherencePct * 0.35 + k.productivePct * 0.25 + k.attendancePct * 0.25 + taskScore * 0.15);
      return {
        employee,
        plannedStops: k.plannedStops,
        visitedStops: k.visitedStops,
        adherencePct: k.beatAdherencePct,
        completedVisits: k.completedVisits,
        productivePct: k.productivePct,
        avgVisitMin: k.avgVisitMin,
        attendancePct: k.attendancePct,
        tasksClosed: k.tasksClosed,
        tasksOverdue: k.tasksOverdue,
        orderValue: k.orderValue,
        targetPct: k.targetAchievementPct,
        distanceKm: k.distanceKm,
        score,
      };
    });
}
