/**
 * Dataset resolver for standard reports and the dynamic report builder. Every dataset key used by
 * REPORT_CATALOG is implemented here, plus one dataset per active dynamic entity (records:<key>).
 * Rows are plain objects; hidden helper keys start with "_" (_id, _emp, _terr, _link).
 */
import type { EntityDef, Terminology, Workspace } from '@/types';
import type { ReportDef } from '@/data/reports';
import { displayValue } from '@/lib/forms';
import { buildDayTimeline, liveView } from '@/lib/gps';
import { isProductive, isTaskOverdue, scorecards, type DateRangeISO } from '@/lib/kpi';
import { REQUEST_TYPES, isStepOverdue } from '@/lib/approvals';
import { daysBetween, hhmm, todayISO, dateRange } from '@/lib/time';
import { humanize } from '@/lib/format';

export type ColumnType = 'text' | 'number' | 'money' | 'date' | 'datetime' | 'time' | 'status' | 'boolean' | 'percent' | 'duration' | 'km';

export interface ColumnDef {
  key: string;
  label: string;
  type: ColumnType;
}

export type Row = Record<string, unknown> & { _id: string; _emp?: string | null; _terr?: string[]; _link?: string };

export type BaseDatasetKey = ReportDef['dataset'];

export interface DatasetMeta {
  key: string; // BaseDatasetKey or records:<entityKey>
  label: string;
  description: string;
  /** How the date range applies to this dataset. */
  dateMode: 'date' | 'overlap' | 'computed' | 'none';
  columns: ColumnDef[];
  defaultColumns: string[];
}

export interface BuildContext {
  range: DateRangeISO;
  /** null = all employees (org scope). */
  employeeIds: Set<string> | null;
  term: Terminology;
}

const C = (key: string, label: string, type: ColumnType = 'text'): ColumnDef => ({ key, label, type });

/* ------------------------------------------------------------------ metadata */
export function datasetMeta(ws: Workspace, key: string, term: Terminology): DatasetMeta | null {
  const t = term;
  switch (key) {
    case 'attendance':
      return {
        key,
        label: 'Attendance',
        description: 'One row per employee per day (check-in/out, selfie, geofence).',
        dateMode: 'date',
        columns: [
          C('date', 'Date', 'date'), C('employee', t.employee), C('employeeCode', 'Emp. code'), C('territory', t.territory), C('shift', 'Shift'), C('status', 'Status', 'status'),
          C('checkIn', 'Check-in', 'time'), C('checkOut', 'Check-out', 'time'), C('workMinutes', 'Worked', 'duration'), C('lateMinutes', 'Late (min)', 'number'), C('earlyMinutes', 'Early exit (min)', 'number'),
          C('selfie', 'Selfie', 'boolean'), C('geofenceOk', 'In geofence', 'boolean'), C('punchDistanceM', 'Punch distance (m)', 'number'), C('mode', 'Mode'), C('autoCheckout', 'Auto check-out', 'boolean'), C('mockDetected', 'Mock location', 'boolean'),
        ],
        defaultColumns: ['date', 'employee', 'status', 'checkIn', 'checkOut', 'workMinutes', 'lateMinutes', 'selfie', 'geofenceOk'],
      };
    case 'leaves':
      return {
        key,
        label: 'Leave requests',
        description: 'Leave applications, approvals and balances.',
        dateMode: 'overlap',
        columns: [C('appliedAt', 'Applied', 'datetime'), C('employee', t.employee), C('leaveType', 'Leave type'), C('from', 'From', 'date'), C('to', 'To', 'date'), C('days', 'Days', 'number'), C('halfDay', 'Half day', 'boolean'), C('reason', 'Reason'), C('status', 'Status', 'status'), C('balance', 'Balance left', 'number')],
        defaultColumns: ['appliedAt', 'employee', 'leaveType', 'from', 'to', 'days', 'status', 'balance'],
      };
    case 'corrections':
      return {
        key,
        label: 'Attendance corrections',
        description: 'Missed-punch correction requests.',
        dateMode: 'date',
        columns: [C('appliedAt', 'Applied', 'datetime'), C('employee', t.employee), C('date', 'Attendance date', 'date'), C('punchType', 'Punch'), C('requestedIn', 'Requested in'), C('requestedOut', 'Requested out'), C('reason', 'Reason'), C('daysAfter', 'Days after', 'number'), C('status', 'Status', 'status')],
        defaultColumns: ['appliedAt', 'employee', 'date', 'punchType', 'requestedIn', 'requestedOut', 'reason', 'status'],
      };
    case 'beatStops':
      return {
        key,
        label: `${t.beatPlan} stops`,
        description: 'Planned stops vs actual visits.',
        dateMode: 'date',
        columns: [
          C('date', 'Date', 'date'), C('employee', t.employee), C('plan', t.beatPlan), C('planStatus', 'Plan status', 'status'), C('customer', t.customer), C('class', 'Class'), C('sequence', 'Seq.', 'number'),
          C('window', 'Time window'), C('priority', 'Priority', 'status'), C('purpose', 'Purpose'), C('status', 'Stop status', 'status'), C('visitStatus', `${t.visit} status`, 'status'), C('outcome', 'Outcome'),
        ],
        defaultColumns: ['date', 'employee', 'customer', 'sequence', 'window', 'priority', 'status', 'outcome'],
      };
    case 'beatPlans':
      return {
        key,
        label: t.beatPlans,
        description: 'Plans by state with adherence.',
        dateMode: 'overlap',
        columns: [
          C('code', 'Code'), C('name', 'Name'), C('employee', t.employee), C('period', 'Period'), C('recurrence', 'Recurrence'), C('startDate', 'Start', 'date'), C('endDate', 'End', 'date'), C('status', 'Status', 'status'),
          C('stops', 'Stops', 'number'), C('visited', 'Visited', 'number'), C('missed', 'Missed', 'number'), C('adherencePct', 'Adherence', 'percent'), C('submittedAt', 'Submitted', 'datetime'), C('approvedAt', 'Approved', 'datetime'),
        ],
        defaultColumns: ['code', 'employee', 'period', 'startDate', 'endDate', 'status', 'stops', 'visited', 'adherencePct'],
      };
    case 'visits':
      return {
        key,
        label: t.visits,
        description: 'Visit check-in/out, outcomes, radius checks and orders.',
        dateMode: 'date',
        columns: [
          C('code', 'Code'), C('date', 'Date', 'date'), C('employee', t.employee), C('customer', t.customer), C('customerType', 'Type'), C('class', 'Class'), C('planned', 'Planned', 'boolean'), C('status', 'Status', 'status'),
          C('checkIn', 'Check-in', 'time'), C('checkOut', 'Check-out', 'time'), C('durationMin', 'Duration', 'duration'), C('distanceM', 'Distance from site (m)', 'number'), C('withinRadius', 'Within radius', 'boolean'),
          C('flagged', 'Flagged', 'boolean'), C('flagReason', 'Flag reason'), C('outcome', 'Outcome'), C('productive', 'Productive', 'boolean'), C('orderValue', 'Order value', 'money'), C('photos', 'Photos', 'number'),
          C('signature', 'Signature', 'boolean'), C('missedReason', 'Missed reason'), C('jointWith', 'Joint with'), C('followUp', 'Follow-up', 'date'), C('mockLocation', 'Mock location', 'boolean'), C('source', 'Source'),
        ],
        defaultColumns: ['date', 'employee', 'customer', 'status', 'durationMin', 'outcome'],
      };
    case 'customers':
      return {
        key,
        label: t.customers,
        description: 'Customer master with visits in the period and A/B/C frequency compliance.',
        dateMode: 'computed',
        columns: [
          C('code', 'Code'), C('name', t.customer), C('type', 'Type'), C('class', 'Class'), C('territory', t.territory), C('city', 'City'), C('owner', 'Owner'), C('status', 'Status', 'status'), C('source', 'Source'),
          C('createdAt', 'Created', 'datetime'), C('lastVisitAt', 'Last visit', 'datetime'), C('visitsInRange', `${t.visits} in period`, 'number'), C('norm', 'Norm for period', 'number'), C('compliant', 'Meets norm', 'boolean'),
          C('daysSinceVisit', 'Days since visit', 'number'), C('duplicate', 'Possible duplicate', 'boolean'), C('verificationNote', 'Verification note'),
        ],
        defaultColumns: ['code', 'name', 'class', 'territory', 'owner', 'visitsInRange', 'norm', 'compliant'],
      };
    case 'gpsDaily':
      return {
        key,
        label: 'GPS daily distance',
        description: 'Per employee per day: points, filtered distance and tracking flags (simulated GPS).',
        dateMode: 'date',
        columns: [
          C('date', 'Date', 'date'), C('employee', t.employee), C('checkIn', 'Check-in', 'time'), C('checkOut', 'Check-out', 'time'), C('points', 'GPS points', 'number'), C('droppedPoints', 'Dropped (accuracy/jump)', 'number'),
          C('rawKm', 'Raw distance', 'km'), C('filteredKm', 'Filtered distance', 'km'), C('liveStatus', 'Current freshness', 'status'), C('mockDetected', 'Mock location', 'boolean'), C('gpsEnabled', 'GPS on', 'boolean'), C('battery', 'Battery %', 'number'),
        ],
        defaultColumns: ['date', 'employee', 'checkIn', 'checkOut', 'points', 'droppedPoints', 'rawKm', 'filteredKm'],
      };
    case 'geofence':
      return {
        key,
        label: 'Geofence events',
        description: 'Customer, territory and office enter/exit events.',
        dateMode: 'date',
        columns: [C('at', 'Time', 'datetime'), C('date', 'Date', 'date'), C('employee', t.employee), C('type', 'Event', 'status'), C('targetType', 'Target type'), C('target', 'Target')],
        defaultColumns: ['at', 'employee', 'type', 'targetType', 'target'],
      };
    case 'tasks':
      return {
        key,
        label: t.tasks,
        description: 'Tasks with status, priority, age and evidence.',
        dateMode: 'date',
        columns: [
          C('code', 'Code'), C('title', 'Title'), C('category', 'Category'), C('assignee', 'Assignee'), C('createdBy', 'Created by'), C('priority', 'Priority', 'status'), C('status', 'Status', 'status'),
          C('dueDate', 'Due', 'date'), C('createdAt', 'Created', 'datetime'), C('ageDays', 'Age (days)', 'number'), C('overdue', 'Overdue', 'boolean'), C('overdueDays', 'Days overdue', 'number'), C('linked', 'Linked to'), C('evidencePhotos', 'Evidence photos', 'number'),
        ],
        defaultColumns: ['code', 'title', 'assignee', 'priority', 'status', 'dueDate', 'ageDays', 'overdue'],
      };
    case 'claims':
      return {
        key,
        label: `Expense ${t.claims.toLowerCase()}`,
        description: 'Claims by status for payroll / accounting.',
        dateMode: 'date',
        columns: [C('claimNo', 'Claim no.'), C('employee', t.employee), C('title', 'Title'), C('periodFrom', 'From', 'date'), C('periodTo', 'To', 'date'), C('items', 'Items', 'number'), C('total', 'Total', 'money'), C('violations', 'Policy flags', 'number'), C('status', 'Status', 'status'), C('submittedAt', 'Submitted', 'datetime'), C('paidAt', 'Paid', 'datetime'), C('exportedAt', 'Exported', 'datetime')],
        defaultColumns: ['claimNo', 'employee', 'total', 'status', 'violations'],
      };
    case 'claimItems':
      return {
        key,
        label: 'Expense items',
        description: 'Line items with policy caps, receipts and GPS distance.',
        dateMode: 'date',
        columns: [
          C('claimNo', 'Claim no.'), C('employee', t.employee), C('date', 'Date', 'date'), C('type', 'Type'), C('description', 'Description'), C('amount', 'Amount', 'money'), C('limit', 'Policy cap', 'money'),
          C('claimedKm', 'Claimed km', 'km'), C('gpsKm', 'GPS km', 'km'), C('kmGap', 'Km gap', 'km'), C('receipt', 'Receipt', 'boolean'), C('violation', 'Violation', 'boolean'), C('violationNote', 'Violation note'), C('claimStatus', 'Claim status', 'status'),
        ],
        defaultColumns: ['claimNo', 'employee', 'date', 'type', 'amount', 'limit', 'receipt', 'violation', 'violationNote'],
      };
    case 'approvals':
      return {
        key,
        label: 'Approval requests',
        description: 'Turnaround, SLA and escalations per request.',
        dateMode: 'date',
        columns: [
          C('code', 'Request'), C('type', 'Type'), C('title', 'Title'), C('requester', 'Requester'), C('amount', 'Amount', 'money'), C('status', 'Status', 'status'), C('createdAt', 'Raised', 'datetime'), C('resolvedAt', 'Resolved', 'datetime'),
          C('turnaroundHours', 'Turnaround (h)', 'number'), C('levels', 'Levels', 'number'), C('currentLevel', 'Current level'), C('slaBreached', 'SLA breached', 'boolean'), C('escalated', 'Escalated', 'boolean'), C('rule', 'Rule'),
        ],
        defaultColumns: ['code', 'type', 'requester', 'status', 'createdAt', 'turnaroundHours', 'levels', 'slaBreached', 'escalated'],
      };
    case 'scorecards':
      return {
        key,
        label: 'Productivity scorecards',
        description: 'KPI-engine weighted score per employee for the period.',
        dateMode: 'computed',
        columns: [
          C('employee', t.employee), C('designation', 'Designation'), C('plannedStops', 'Planned stops', 'number'), C('visitedStops', 'Visited stops', 'number'), C('adherencePct', 'Adherence', 'percent'), C('completedVisits', `Completed ${t.visits.toLowerCase()}`, 'number'),
          C('productivePct', 'Productive', 'percent'), C('avgVisitMin', 'Avg duration', 'duration'), C('attendancePct', 'Attendance', 'percent'), C('tasksClosed', `${t.tasks} closed`, 'number'), C('tasksOverdue', `${t.tasks} overdue`, 'number'),
          C('orderValue', 'Order value', 'money'), C('targetPct', 'Target achieved', 'percent'), C('score', 'Score', 'number'),
        ],
        defaultColumns: ['employee', 'adherencePct', 'productivePct', 'attendancePct', 'tasksOverdue', 'orderValue', 'score'],
      };
  }
  if (key.startsWith('records:')) {
    const ent = ws.entities.find((e) => e.key === key.slice(8));
    if (!ent) return null;
    const cols = recordColumns(ent);
    return {
      key,
      label: ent.pluralName,
      description: ent.description,
      dateMode: 'date',
      columns: cols,
      defaultColumns: [...ent.fields.filter((f) => f.showInList).map((f) => f.key).slice(0, 6), 'status', 'owner', 'createdAt'],
    };
  }
  return null;
}

function recordColumns(ent: EntityDef): ColumnDef[] {
  const fieldCols = ent.fields
    .filter((f) => !['photo', 'signature'].includes(f.type))
    .map((f) => C(f.key, f.label, f.type === 'currency' ? 'money' : f.type === 'number' || f.type === 'rating' ? 'number' : f.type === 'date' ? 'date' : f.type === 'checkbox' ? 'boolean' : 'text'));
  return [...fieldCols, C('status', 'Status', 'status'), C('owner', 'Owner'), C('territory', 'Territory'), C('createdAt', 'Created', 'datetime'), C('updatedAt', 'Updated', 'datetime')];
}

/** Datasets offered in the report builder (core + one per active dynamic entity). */
export function builderDatasets(ws: Workspace, term: Terminology): DatasetMeta[] {
  const keys = ['visits', 'attendance', 'beatStops', 'beatPlans', 'customers', 'tasks', 'claims', 'claimItems', 'leaves', 'corrections', 'approvals', 'geofence', 'gpsDaily', 'scorecards'];
  const out = keys.map((k) => datasetMeta(ws, k, term)!).filter(Boolean);
  for (const e of ws.entities.filter((x) => !x.isSystem && x.isActive)) {
    const m = datasetMeta(ws, `records:${e.key}`, term);
    if (m) out.push({ ...m, label: `${m.label} (dynamic entity)` });
  }
  return out;
}

/* ------------------------------------------------------------------ rows */
interface Lookups {
  emp: Map<string, { name: string; code: string; terr: string[]; designation: string; grade: string }>;
  cust: Map<string, { name: string; type: string; category: string; terr: string; city: string; owner: string | null }>;
  node: Map<string, string>;
}

function lookups(ws: Workspace): Lookups {
  return {
    emp: new Map(ws.employees.map((e) => [e.id, { name: e.fullName, code: e.employeeCode, terr: e.territoryNodeIds, designation: e.designation, grade: e.grade }])),
    cust: new Map(ws.customers.map((c) => [c.id, { name: c.name, type: c.type, category: c.category, terr: c.territoryNodeId, city: c.city, owner: c.ownerUserId }])),
    node: new Map(ws.nodes.map((n) => [n.id, n.name])),
  };
}

const inRange = (d: string | undefined | null, r: DateRangeISO) => !!d && d.slice(0, 10) >= r.from && d.slice(0, 10) <= r.to;
const overlaps = (from: string, to: string, r: DateRangeISO) => from <= r.to && to >= r.from;

export function buildRows(ws: Workspace, key: string, ctx: BuildContext): Row[] {
  const L = lookups(ws);
  const okEmp = (id: string | null | undefined) => !ctx.employeeIds || (!!id && ctx.employeeIds.has(id));
  const empName = (id: string | null | undefined) => (id ? L.emp.get(id)?.name ?? '—' : '—');
  const terrName = (ids: string[] | undefined) => (ids && ids.length ? ids.map((i) => L.node.get(i) ?? '').filter(Boolean).join(', ') : '—');
  const r = ctx.range;
  const today = todayISO();

  switch (key) {
    case 'attendance': {
      const shift = new Map(ws.shifts.map((s) => [s.id, s.name]));
      return ws.attendance
        .filter((a) => okEmp(a.employeeId) && inRange(a.date, r))
        .map((a) => {
          const e = L.emp.get(a.employeeId);
          return {
            _id: a.id,
            _emp: a.employeeId,
            _terr: e?.terr ?? [],
            date: a.date,
            employee: e?.name ?? '—',
            employeeCode: e?.code ?? '',
            territory: terrName(e?.terr),
            shift: shift.get(a.shiftId) ?? a.shiftId,
            status: a.status,
            checkIn: a.checkIn ? hhmm(a.checkIn.at) : '',
            checkOut: a.checkOut ? hhmm(a.checkOut.at) : '',
            workMinutes: a.workMinutes ?? null,
            lateMinutes: a.lateMinutes ?? 0,
            earlyMinutes: a.earlyMinutes ?? 0,
            selfie: a.checkIn ? a.checkIn.selfie : null,
            geofenceOk: a.checkIn ? a.checkIn.geofenceOk : null,
            punchDistanceM: a.checkIn?.distanceM ?? null,
            mode: humanize(a.mode),
            autoCheckout: Boolean(a.autoCheckout),
            mockDetected: Boolean(a.checkIn?.mockDetected),
          };
        });
    }
    case 'leaves': {
      const lt = new Map(ws.leaveTypes.map((l) => [l.code, l.name]));
      const bal = new Map(ws.employees.map((e) => [e.id, e.leaveBalances]));
      return ws.leaves
        .filter((l) => okEmp(l.employeeId) && overlaps(l.from, l.to, r))
        .map((l) => ({
          _id: l.id,
          _emp: l.employeeId,
          _terr: L.emp.get(l.employeeId)?.terr ?? [],
          _link: 'leave',
          appliedAt: l.appliedAt,
          employee: empName(l.employeeId),
          leaveType: lt.get(l.typeCode) ?? l.typeCode,
          from: l.from,
          to: l.to,
          days: l.days,
          halfDay: l.halfDay,
          reason: l.reason,
          status: l.status,
          balance: bal.get(l.employeeId)?.[l.typeCode] ?? null,
        }));
    }
    case 'corrections':
      return ws.corrections
        .filter((c) => okEmp(c.employeeId) && inRange(c.date, r))
        .map((c) => ({
          _id: c.id,
          _emp: c.employeeId,
          _terr: L.emp.get(c.employeeId)?.terr ?? [],
          appliedAt: c.appliedAt,
          employee: empName(c.employeeId),
          date: c.date,
          punchType: humanize(c.punchType),
          requestedIn: c.requestedIn ?? '',
          requestedOut: c.requestedOut ?? '',
          reason: c.reason,
          daysAfter: Math.max(0, daysBetween(c.date, c.appliedAt.slice(0, 10))),
          status: c.status,
        }));
    case 'beatStops': {
      const visits = new Map(ws.visits.map((v) => [v.id, v]));
      const out: Row[] = [];
      for (const p of ws.beatPlans) {
        if (p.isTemplate || !okEmp(p.employeeId)) continue;
        for (const s of p.stops) {
          if (!inRange(s.date, r)) continue;
          const c = L.cust.get(s.customerId);
          const v = s.visitId ? visits.get(s.visitId) : undefined;
          out.push({
            _id: s.id,
            _emp: p.employeeId,
            _terr: c ? [c.terr] : [],
            _link: `/org/beat-plans/${p.id}`,
            date: s.date,
            employee: empName(p.employeeId),
            plan: p.code,
            planStatus: p.status,
            customer: c?.name ?? '—',
            class: c?.category ?? '',
            sequence: s.sequence,
            window: `${s.windowStart}–${s.windowEnd}`,
            priority: s.priority,
            purpose: s.purpose,
            status: s.status,
            visitStatus: v?.status ?? '',
            outcome: v?.outcome ?? '',
          });
        }
      }
      return out;
    }
    case 'beatPlans':
      return ws.beatPlans
        .filter((p) => !p.isTemplate && okEmp(p.employeeId) && overlaps(p.startDate, p.endDate, r))
        .map((p) => {
          const due = p.stops.filter((s) => s.date < today || s.status !== 'PLANNED');
          const visited = p.stops.filter((s) => s.status === 'VISITED').length;
          return {
            _id: p.id,
            _emp: p.employeeId,
            _terr: L.emp.get(p.employeeId)?.terr ?? [],
            _link: `/org/beat-plans/${p.id}`,
            code: p.code,
            name: p.name,
            employee: empName(p.employeeId),
            period: humanize(p.period),
            recurrence: humanize(p.recurrence),
            startDate: p.startDate,
            endDate: p.endDate,
            status: p.status,
            stops: p.stops.length,
            visited,
            missed: p.stops.filter((s) => s.status === 'MISSED' || s.status === 'SKIPPED').length,
            adherencePct: due.length ? Math.round((visited / due.length) * 1000) / 10 : null,
            submittedAt: p.submittedAt ?? '',
            approvedAt: p.approvedAt ?? '',
          };
        });
    case 'visits':
      return ws.visits
        .filter((v) => okEmp(v.employeeId) && inRange(v.date, r))
        .map((v) => {
          const c = L.cust.get(v.customerId);
          return {
            _id: v.id,
            _emp: v.employeeId,
            _terr: c ? [c.terr] : [],
            _link: `/org/visits?id=${v.id}`,
            code: v.code,
            date: v.date,
            employee: empName(v.employeeId),
            customer: c?.name ?? '—',
            customerType: c?.type ?? '',
            class: c?.category ?? '',
            planned: v.planned,
            status: v.status,
            checkIn: v.checkInAt ? hhmm(v.checkInAt) : '',
            checkOut: v.checkOutAt ? hhmm(v.checkOutAt) : '',
            durationMin: v.durationMin ?? null,
            distanceM: v.distanceFromCustomerM ?? null,
            withinRadius: v.withinRadius ?? null,
            flagged: v.flagged,
            flagReason: v.flagReason ?? '',
            outcome: v.outcome ?? '',
            productive: isProductive(v),
            orderValue: v.orderValue ?? 0,
            photos: v.photos,
            signature: v.signature,
            missedReason: v.missedReason ?? '',
            jointWith: v.jointWithUserId ? empName(v.jointWithUserId) : '',
            followUp: v.followUp?.date ?? '',
            mockLocation: Boolean(v.mockLocation),
            source: humanize(v.source),
          };
        });
    case 'customers': {
      const days = Math.max(1, dateRange(r.from, r.to).length);
      const counts = new Map<string, number>();
      for (const v of ws.visits) if (v.status === 'COMPLETED' && inRange(v.date, r)) counts.set(v.customerId, (counts.get(v.customerId) ?? 0) + 1);
      return ws.customers
        .filter((c) => !ctx.employeeIds || (c.ownerUserId && ctx.employeeIds.has(c.ownerUserId)) || ctx.employeeIds.has(c.createdBy))
        .map((c) => {
          const visits = counts.get(c.id) ?? 0;
          const norm = Math.max(1, Math.round((ws.visitNorms[c.category] * days) / 30));
          return {
            _id: c.id,
            _emp: c.ownerUserId,
            _terr: [c.territoryNodeId],
            _link: `/org/customers/${c.id}`,
            code: c.code,
            name: c.name,
            type: c.type,
            class: c.category,
            territory: L.node.get(c.territoryNodeId) ?? '—',
            city: c.city,
            owner: empName(c.ownerUserId),
            status: c.status,
            source: humanize(c.source),
            createdAt: c.createdAt,
            lastVisitAt: c.lastVisitAt ?? '',
            visitsInRange: visits,
            norm,
            compliant: c.status === 'ACTIVE' ? visits >= norm : null,
            daysSinceVisit: c.lastVisitAt ? Math.max(0, daysBetween(c.lastVisitAt.slice(0, 10), today)) : null,
            duplicate: Boolean(c.duplicateOfId),
            verificationNote: c.verificationNote ?? '',
          };
        });
    }
    case 'gpsDaily': {
      const live = new Map(ws.live.map((l) => [l.employeeId, liveView(l)]));
      return ws.attendance
        .filter((a) => a.checkIn && okEmp(a.employeeId) && inRange(a.date, r))
        .map((a) => {
          const tl = buildDayTimeline(ws, a.employeeId, a.date);
          const lv = live.get(a.employeeId);
          return {
            _id: `${a.employeeId}_${a.date}`,
            _emp: a.employeeId,
            _terr: L.emp.get(a.employeeId)?.terr ?? [],
            _link: `/org/tracking`,
            date: a.date,
            employee: empName(a.employeeId),
            checkIn: a.checkIn ? hhmm(a.checkIn.at) : '',
            checkOut: a.checkOut ? hhmm(a.checkOut.at) : '',
            points: tl.points.length,
            droppedPoints: tl.droppedPoints,
            rawKm: Math.round(tl.rawKm * 10) / 10,
            filteredKm: Math.round(tl.filteredKm * 10) / 10,
            liveStatus: lv?.displayStatus ?? 'NOT_TRACKING',
            mockDetected: Boolean(lv?.mockDetected || a.checkIn?.mockDetected),
            gpsEnabled: lv ? lv.gpsEnabled : null,
            battery: lv?.battery ?? null,
          };
        });
    }
    case 'geofence':
      return ws.geofenceEvents
        .filter((g) => okEmp(g.employeeId) && inRange(g.at, r))
        .map((g) => ({
          _id: g.id,
          _emp: g.employeeId,
          _terr: L.emp.get(g.employeeId)?.terr ?? [],
          at: g.at,
          date: g.at.slice(0, 10),
          employee: empName(g.employeeId),
          type: g.type,
          targetType: humanize(g.targetType),
          target: g.targetName,
        }));
    case 'tasks': {
      const cat = new Map(ws.taskCategories.map((c) => [c.id, c.name]));
      return ws.tasks
        .filter((x) => okEmp(x.assigneeId) && (inRange(x.dueDate, r) || inRange(x.createdAt, r)))
        .map((x) => {
          const overdue = isTaskOverdue(x.status, x.dueDate);
          return {
            _id: x.id,
            _emp: x.assigneeId,
            _terr: L.emp.get(x.assigneeId)?.terr ?? [],
            _link: `/org/tasks?id=${x.id}`,
            code: x.code,
            title: x.title,
            category: cat.get(x.categoryId) ?? '—',
            assignee: empName(x.assigneeId),
            createdBy: empName(x.createdBy),
            priority: x.priority,
            status: x.status,
            dueDate: x.dueDate,
            createdAt: x.createdAt,
            ageDays: Math.max(0, daysBetween(x.createdAt.slice(0, 10), x.status === 'CLOSED' ? x.updatedAt.slice(0, 10) : today)),
            overdue,
            overdueDays: overdue ? daysBetween(x.dueDate, today) : 0,
            linked: x.link?.label ?? '',
            evidencePhotos: x.evidence.photos,
          };
        });
    }
    case 'claims':
      return ws.claims
        .filter((c) => okEmp(c.employeeId) && (inRange(c.submittedAt ?? c.createdAt, r) || overlaps(c.periodFrom, c.periodTo, r)))
        .map((c) => ({
          _id: c.id,
          _emp: c.employeeId,
          _terr: L.emp.get(c.employeeId)?.terr ?? [],
          _link: `/org/expenses?id=${c.id}`,
          claimNo: c.claimNo,
          employee: empName(c.employeeId),
          title: c.title,
          periodFrom: c.periodFrom,
          periodTo: c.periodTo,
          items: c.items.length,
          total: c.total,
          violations: c.items.filter((i) => i.violation).length,
          status: c.status,
          submittedAt: c.submittedAt ?? '',
          paidAt: c.paidAt ?? '',
          exportedAt: c.exportedAt ?? '',
        }));
    case 'claimItems': {
      const out: Row[] = [];
      for (const c of ws.claims) {
        if (!okEmp(c.employeeId)) continue;
        for (const i of c.items) {
          if (!inRange(i.date, r)) continue;
          out.push({
            _id: i.id,
            _emp: c.employeeId,
            _terr: L.emp.get(c.employeeId)?.terr ?? [],
            _link: `/org/expenses?id=${c.id}`,
            claimNo: c.claimNo,
            employee: empName(c.employeeId),
            date: i.date,
            type: EXPENSE_TYPE_LABEL[i.type] ?? i.type,
            description: i.description,
            amount: i.amount,
            limit: i.limit ?? null,
            claimedKm: i.claimedKm ?? null,
            gpsKm: i.gpsKm ?? null,
            kmGap: i.claimedKm !== undefined && i.gpsKm !== undefined ? Math.round((i.claimedKm - i.gpsKm) * 10) / 10 : null,
            receipt: i.receipt,
            violation: i.violation,
            violationNote: i.violationNote ?? '',
            claimStatus: c.status,
          });
        }
      }
      return out;
    }
    case 'approvals':
      return ws.approvals
        .filter((a) => okEmp(a.requesterId) && inRange(a.createdAt, r))
        .map((a) => {
          const resolved = a.status !== 'PENDING';
          const breached = a.steps.some((s) => (s.decisions[0] && s.decisions[0].at > s.dueAt) || (s.status === 'PENDING' && isStepOverdue(s)));
          const escalated = a.steps.some((s) => s.status === 'ESCALATED') || a.history.some((h) => /escalat/i.test(h.text));
          const cur = a.steps[a.currentStep];
          return {
            _id: a.id,
            _emp: a.requesterId,
            _terr: L.emp.get(a.requesterId)?.terr ?? [],
            _link: `/org/approvals?id=${a.id}`,
            code: a.code,
            type: REQUEST_TYPES[a.type]?.label ?? a.type,
            title: a.title,
            requester: empName(a.requesterId),
            amount: a.amount ?? null,
            status: a.status,
            createdAt: a.createdAt,
            resolvedAt: resolved ? a.updatedAt : '',
            turnaroundHours: resolved ? Math.round(((new Date(a.updatedAt).getTime() - new Date(a.createdAt).getTime()) / 3600000) * 10) / 10 : null,
            levels: a.steps.length,
            currentLevel: a.status === 'PENDING' && cur ? `L${cur.levelNo} · ${cur.label}` : '',
            slaBreached: breached,
            escalated,
            rule: a.ruleName ?? '',
          };
        });
    case 'scorecards': {
      const ids = ws.employees.filter((e) => e.status === 'ACTIVE' && e.workMode !== 'OFFICE' && okEmp(e.id)).map((e) => e.id);
      return scorecards(ws, ids, r).map((s) => ({
        _id: s.employee.id,
        _emp: s.employee.id,
        _terr: s.employee.territoryNodeIds,
        employee: s.employee.fullName,
        designation: s.employee.designation,
        plannedStops: s.plannedStops,
        visitedStops: s.visitedStops,
        adherencePct: s.adherencePct,
        completedVisits: s.completedVisits,
        productivePct: s.productivePct,
        avgVisitMin: s.avgVisitMin,
        attendancePct: s.attendancePct,
        tasksClosed: s.tasksClosed,
        tasksOverdue: s.tasksOverdue,
        orderValue: s.orderValue,
        targetPct: s.targetPct,
        score: s.score,
      }));
    }
  }
  if (key.startsWith('records:')) {
    const ent = ws.entities.find((e) => e.key === key.slice(8));
    if (!ent) return [];
    const recName = (entityKey: string, id: string) => {
      if (entityKey === 'customer') return L.cust.get(id)?.name ?? id;
      const rec = ws.records.find((x) => x.id === id);
      const def = ws.entities.find((e) => e.key === entityKey);
      const label = def?.fields.find((f) => f.showInList && f.type !== 'reference');
      return rec && label ? String(rec.data[label.key] ?? id) : id;
    };
    return ws.records
      .filter((x) => x.entityKey === ent.key && (!ctx.employeeIds || (x.ownerUserId && ctx.employeeIds.has(x.ownerUserId))) && inRange(x.createdAt, r))
      .map((x) => {
        const row: Row = {
          _id: x.id,
          _emp: x.ownerUserId,
          _terr: x.nodeId ? [x.nodeId] : [],
          _link: `/org/records/${ent.key}?id=${x.id}`,
          status: x.status,
          owner: empName(x.ownerUserId),
          territory: x.nodeId ? L.node.get(x.nodeId) ?? '—' : '—',
          createdAt: x.createdAt,
          updatedAt: x.updatedAt,
        };
        for (const f of ent.fields) {
          const v = x.data[f.key];
          if (f.type === 'reference') row[f.key] = typeof v === 'string' && v ? recName(f.referenceEntity ?? '', v) : '';
          else if (f.type === 'currency' || f.type === 'number' || f.type === 'rating') row[f.key] = v === undefined || v === '' ? null : Number(v);
          else if (f.type === 'checkbox') row[f.key] = v === undefined ? null : Boolean(v);
          else if (f.type === 'date') row[f.key] = typeof v === 'string' ? v : '';
          else row[f.key] = v === undefined || v === null ? '' : displayValue(f, v);
        }
        return row;
      });
  }
  return [];
}

export const EXPENSE_TYPE_LABEL: Record<string, string> = {
  TA: 'Travel allowance (TA)',
  DA: 'Daily allowance (DA)',
  FUEL: 'Fuel / mileage',
  LODGING: 'Lodging',
  CLIENT_MEAL: 'Client meals',
  MISC: 'Miscellaneous',
};

/** Workflow-ordered status labels for a dynamic entity (for funnels). */
export function entityStatusOrder(ws: Workspace, entityKey: string): { key: string; label: string; isFinal?: boolean }[] {
  const ent = ws.entities.find((e) => e.key === entityKey);
  const wf = ent?.workflowKey ? ws.workflows.find((w) => w.key === ent.workflowKey) : undefined;
  return wf ? wf.states.map((s) => ({ key: s.key, label: s.label, isFinal: s.isFinal })) : [];
}
