/**
 * In-browser mock of the Phase 9 web contract (PHASE9_CONTRACT §2–§10; ./api for the paths) for VITE_API_MODE=mock:
 * the notification inbox, preferences and administration (events, templates with preview, channels, delivery log),
 * attendance (register, today, day detail with events, corrections with the no-rule decision, exports), leave
 * (requests with balances and the PENDING_HOLD rule, decisions, balances + ledger + adjustments, calendar), GPS
 * tracking (live positions, day timeline with stops / visits / gaps, distance, geofence events, alerts, compliance,
 * access audit), visits (rows, summary tiles, detail with the event trail, outcomes, evidence, participants and the
 * Phase 8 carry-forward history), tasks on the `task` workflow, expense claims on the `expense_claim` workflow with
 * violations and item adjustments, expense policies, exports and the team live tree.
 *
 * Server rules mirrored here (a permissive mock hides bugs): every route needs its permission set (./perms) and module;
 * data scope follows the caller's grant for the route's keys; writes carry `version` (409 VERSION_CONFLICT); nobody
 * decides their own request (403 SELF_APPROVAL_FORBIDDEN); every location read writes the access audit. Statuses,
 * leave / expense / task / visit codes and notification events come from the masters of the studio mock; workflow
 * states and policy values are seed data of this mock (the server reads them from its tables).
 * State per organization lives in localStorage (`mockFieldwork.v1`), seeded from the Phase 7 / 8 mocks.
 */
import { roadPath } from '@/features/maps/mock';
import { assertChangedYear } from '@/api/mockDateRange';
import { ApiError, mockCursorPage, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { createRng } from '@/lib/random';
import { hashString, uuid } from '@/lib/utils';
import { addDays, orgDayOf, orgLocalToInstant } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockAppendAudit, mockUsersWithRoleKey, mockVisibleUsers } from '@/features/rbac/mock';
import { mockReportingChain } from '@/features/hierarchy/mock';
import { mockMasterValues, setMockWorkForms } from '@/features/studio/mock';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { mockPlanningState } from '@/features/planning/mock';
import { MODULES9, PERMS9, type Perm9 } from './perms';

const KEY = 'mockFieldwork.v1';
const L = (en: string, hi: string, mr: string) => ({ en, hi, mr });
type Labels = Record<string, string>;
type Module = (typeof MODULES9)[keyof typeof MODULES9];

/* ---------------- seed data of this mock (server: workflows / platform catalogues / policies) ---------------- */
const VISIT_STATES: Record<string, { labels: Labels; category: string }> = {
  OPEN: { labels: L('Planned', 'नियोजित', 'नियोजित'), category: 'OPEN' },
  IN_PROGRESS: { labels: L('In progress', 'प्रगति में', 'प्रगतीपथावर'), category: 'IN_PROGRESS' },
  COMPLETED: { labels: L('Completed', 'पूर्ण', 'पूर्ण'), category: 'DONE' },
  MISSED: { labels: L('Missed', 'छूटा', 'चुकले'), category: 'CANCELLED' },
  CANCELLED: { labels: L('Cancelled', 'रद्द', 'रद्द'), category: 'CANCELLED' },
};
/** States that only an older version of the visit workflow has (P11-C78); no sample visit is in one, tests put one there. */
const OLDER_VISIT_STATES: typeof VISIT_STATES = {
  FINISHED: { labels: L('Completed', 'पूर्ण', 'पूर्ण'), category: 'DONE' },
};
const TASK_STATES: Record<string, { labels: Labels; category: string }> = {
  OPEN: { labels: L('Open', 'खुला', 'उघडे'), category: 'OPEN' },
  ACCEPTED: { labels: L('Accepted', 'स्वीकार', 'स्वीकारले'), category: 'OPEN' },
  IN_PROGRESS: { labels: L('In progress', 'प्रगति में', 'प्रगतीपथावर'), category: 'IN_PROGRESS' },
  SUBMITTED: { labels: L('Submitted', 'जमा', 'सादर'), category: 'IN_PROGRESS' },
  CLOSED: { labels: L('Closed', 'बंद', 'बंद'), category: 'DONE' },
  CANCELLED: { labels: L('Cancelled', 'रद्द', 'रद्द'), category: 'CANCELLED' },
};
/** §7 `task` workflow (seed v1). who: ASSIGNEE (task.record.execute), CLOSER (task.record.close, not the assignee), CREATOR. */
const TASK_MOVES: { action: string; from: string[]; to: string; labels: Labels; who: 'ASSIGNEE' | 'CLOSER' | 'CREATOR' | 'ESCALATOR'; reasonRequired?: boolean }[] = [
  { action: 'accept', from: ['OPEN'], to: 'ACCEPTED', labels: L('Accept', 'स्वीकार करें', 'स्वीकारा'), who: 'ASSIGNEE' },
  { action: 'start', from: ['ACCEPTED'], to: 'IN_PROGRESS', labels: L('Start', 'शुरू करें', 'सुरू करा'), who: 'ASSIGNEE' },
  { action: 'submit', from: ['IN_PROGRESS'], to: 'SUBMITTED', labels: L('Submit', 'जमा करें', 'सादर करा'), who: 'ASSIGNEE' },
  { action: 'close', from: ['SUBMITTED'], to: 'CLOSED', labels: L('Close', 'बंद करें', 'बंद करा'), who: 'CLOSER' },
  { action: 'return', from: ['SUBMITTED'], to: 'IN_PROGRESS', labels: L('Return for rework', 'दोबारा काम हेतु लौटाएँ', 'पुन्हा कामासाठी परत करा'), who: 'CLOSER', reasonRequired: true },
  { action: 'cancel', from: ['OPEN', 'ACCEPTED', 'IN_PROGRESS'], to: 'CANCELLED', labels: L('Cancel', 'रद्द करें', 'रद्द करा'), who: 'CREATOR', reasonRequired: true },
  // §11.13 (task workflow v2): escalate keeps the state ('' = same); the assignee or task.record.escalate in scope.
  { action: 'escalate', from: ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED'], to: '', labels: L('Escalate', 'आगे बढ़ाएँ', 'वरिष्ठांकडे पाठवा'), who: 'ESCALATOR', reasonRequired: true },
];
const CLAIM_STATES: Record<string, { labels: Labels; category: string }> = {
  DRAFT: { labels: L('Draft', 'ड्राफ़्ट', 'मसुदा'), category: 'OPEN' },
  SUBMITTED: { labels: L('Submitted', 'जमा', 'सादर'), category: 'OPEN' },
  APPROVED: { labels: L('Approved', 'स्वीकृत', 'मंजूर'), category: 'IN_PROGRESS' },
  PAID: { labels: L('Paid', 'भुगतान हुआ', 'दिले'), category: 'DONE' },
  REJECTED: { labels: L('Rejected', 'अस्वीकृत', 'नाकारले'), category: 'CANCELLED' },
  CANCELLED: { labels: L('Withdrawn', 'वापस लिया', 'मागे घेतले'), category: 'CANCELLED' },
};
const CLAIM_MOVES: { action: string; from: string[]; to: string; labels: Labels; perm: Perm9; reasonRequired?: boolean }[] = [
  { action: 'approve', from: ['SUBMITTED'], to: 'APPROVED', labels: L('Approve', 'स्वीकृत करें', 'मंजूर करा'), perm: 'claimApprove' },
  { action: 'reject', from: ['SUBMITTED'], to: 'REJECTED', labels: L('Reject', 'अस्वीकार करें', 'नाकारा'), perm: 'claimApprove', reasonRequired: true },
  { action: 'return', from: ['SUBMITTED'], to: 'DRAFT', labels: L('Return for correction', 'सुधार हेतु लौटाएँ', 'दुरुस्तीसाठी परत करा'), perm: 'claimApprove', reasonRequired: true },
  { action: 'mark_paid', from: ['APPROVED'], to: 'PAID', labels: L('Mark paid', 'भुगतान दर्ज करें', 'दिले म्हणून नोंदवा'), perm: 'claimExport' },
];
const REQ_STATES: Record<string, Labels> = {
  PENDING: L('Pending', 'लंबित', 'प्रलंबित'),
  APPROVED: L('Approved', 'स्वीकृत', 'मंजूर'),
  REJECTED: L('Rejected', 'अस्वीकृत', 'नाकारले'),
  CANCELLED: L('Cancelled', 'रद्द', 'रद्द'),
};
/** Platform template catalogue (§2, Sumago-maintained). */
const CATALOGUE: { templateKey: string; eventCode: string; variables: string[]; pushVariables: string[]; route: string | null }[] = [
  { templateKey: 'exception.missed', eventCode: 'VISIT_MISSED', variables: ['employeeName', 'customerName', 'date'], pushVariables: ['employeeName', 'date'], route: 'exceptions' },
  { templateKey: 'planning.absence', eventCode: 'ABSENCE_REPLANNING', variables: ['employeeName', 'fromDate', 'toDate'], pushVariables: ['employeeName'], route: 'replanning' },
  { templateKey: 'planning.carry_forward', eventCode: 'CARRY_FORWARD', variables: ['customerName', 'date'], pushVariables: ['date'], route: 'exceptions' },
  { templateKey: 'leave.requested', eventCode: 'LEAVE_REQUEST', variables: ['employeeName', 'fromDate', 'toDate', 'days'], pushVariables: ['employeeName', 'days'], route: 'leave' },
  // round 3 (server catalogue): the one decision notice of a leave request, with the decider's reason
  { templateKey: 'leave.decided', eventCode: 'LEAVE_REQUEST', variables: ['leaveType', 'period', 'from', 'to', 'status', 'comment'], pushVariables: ['period', 'status'], route: 'leave' },
  { templateKey: 'attendance.late_check_in', eventCode: 'LATE_CHECK_IN', variables: ['employeeName', 'minutes'], pushVariables: ['employeeName', 'minutes'], route: 'attendance' },
  { templateKey: 'attendance.correction_decided', eventCode: 'ATTENDANCE_CORRECTION', variables: ['decision', 'date'], pushVariables: ['decision', 'date'], route: 'attendance' },
  { templateKey: 'task.assigned', eventCode: 'TASK_ASSIGNED', variables: ['title', 'dueAt', 'assignedBy'], pushVariables: ['title'], route: 'tasks' },
  { templateKey: 'task.overdue', eventCode: 'TASK_OVERDUE', variables: ['title', 'dueAt'], pushVariables: ['title'], route: 'tasks' },
  // round 3: one notice per claim decision — decided (approve / reject), returned, paid — with the reason
  { templateKey: 'expense.decided', eventCode: 'EXPENSE', variables: ['number', 'period', 'status', 'comment'], pushVariables: ['number', 'status'], route: 'expenses' },
  { templateKey: 'expense.returned', eventCode: 'EXPENSE', variables: ['number', 'comment'], pushVariables: ['number'], route: 'expenses' },
  { templateKey: 'expense.paid', eventCode: 'EXPENSE', variables: ['number'], pushVariables: ['number'], route: 'expenses' },
  { templateKey: 'approval.requested', eventCode: 'APPROVAL_PENDING', variables: ['title', 'requester'], pushVariables: ['title'], route: 'approvals' },
  { templateKey: 'approval.decided', eventCode: 'APPROVAL_DECIDED', variables: ['title', 'decision'], pushVariables: ['title', 'decision'], route: 'approvals' },
  { templateKey: 'tracking.offline', eventCode: 'EMPLOYEE_OFFLINE', variables: ['employeeName', 'minutes'], pushVariables: ['employeeName'], route: 'tracking' },
  // §11.13: the full catalogue.
  { templateKey: 'plan.published', eventCode: 'PLAN_NEW', variables: ['date', 'planId'], pushVariables: ['date'], route: 'plans' },
  { templateKey: 'plan.approved', eventCode: 'PLAN_APPROVED', variables: ['date', 'planId'], pushVariables: ['date'], route: 'plans' },
  { templateKey: 'plan.rejected', eventCode: 'PLAN_REJECTED', variables: ['date', 'planId'], pushVariables: ['date'], route: 'plans' },
  { templateKey: 'plan.submitted', eventCode: 'PLAN_SUBMITTED', variables: ['date', 'ownerName'], pushVariables: ['date'], route: 'plans' },
  // Phase 10 §11.9.7: the owner of an own daily plan the system cancelled (week covers, non-working day, nothing left).
  { templateKey: 'plan.cancelled', eventCode: 'WORKFLOW_UPDATE', variables: ['date'], pushVariables: ['date'], route: 'plans' },
  { templateKey: 'assignment.new', eventCode: 'ASSIGNMENT_NEW', variables: ['kind', 'name', 'count', 'from'], pushVariables: ['name'], route: 'plans' },
  { templateKey: 'user.role_changed', eventCode: 'ROLE_CHANGE', variables: ['roles'], pushVariables: [], route: 'home' },
  { templateKey: 'subscription.expiring', eventCode: 'SUBSCRIPTION_EXPIRING', variables: ['daysLeft', 'periodEnd'], pushVariables: ['daysLeft'], route: 'home' },
  { templateKey: 'target.shortfall', eventCode: 'TARGET_SHORTFALL', variables: ['metric', 'achieved', 'target'], pushVariables: ['metric'], route: 'targets' },
  { templateKey: 'task.escalated', eventCode: 'ESCALATION', variables: ['title', 'userName', 'comment'], pushVariables: ['title'], route: 'tasks' },
  // Phase 11 §13.B1 (beatplan_back faa4eb9): export notices name the report and the job only (never a link to the file:
  // the file is fetched from the exports screen); the productive-rule notice goes once to policy editors of
  // organizations that existed before Phase 11. None of the three has a link on the server.
  { templateKey: 'export.ready', eventCode: 'EXPORT_READY', variables: ['report', 'jobId'], pushVariables: [], route: null },
  { templateKey: 'export.failed', eventCode: 'EXPORT_READY', variables: ['report', 'jobId'], pushVariables: [], route: null },
  { templateKey: 'policy.productive_rule_option', eventCode: 'PRODUCT_NOTICE', variables: [], pushVariables: [], route: null },
];
const DEFAULT_TEXT: Record<string, { subject: string; body: string }> = {
  'exception.missed': { subject: 'Missed {{term.visit}}', body: '{{employeeName}} missed the {{term.visit}} to {{customerName}} on {{date}}.' },
  'planning.absence': { subject: 'Absence to replan', body: '{{employeeName}} is away from {{fromDate}} to {{toDate}}. Their planned work needs a new owner.' },
  'planning.carry_forward': { subject: 'Work carried forward', body: 'The {{term.visit}} to {{customerName}} moved to {{date}}.' },
  'leave.requested': { subject: 'Leave request', body: '{{employeeName}} asks for {{days}} day(s) of leave from {{fromDate}} to {{toDate}}.' },
  'leave.decided': { subject: 'Leave decided', body: 'Your leave ({{leaveType}}) {{period}}: {{status}}. {{comment}}' },
  'attendance.late_check_in': { subject: 'Late check-in', body: '{{employeeName}} checked in {{minutes}} minutes late.' },
  'attendance.correction_decided': { subject: 'Attendance correction {{decision}}', body: 'Your correction for {{date}} was {{decision}}.' },
  'task.assigned': { subject: 'New {{term.task}}', body: '{{assignedBy}} gave you "{{title}}", due {{dueAt}}.' },
  'task.overdue': { subject: '{{term.task}} overdue', body: '"{{title}}" was due {{dueAt}}.' },
  'expense.decided': { subject: 'Expense claim decided', body: 'Claim {{number}} ({{period}}): {{status}}. {{comment}}' },
  'expense.returned': { subject: 'Expense claim returned', body: 'Claim {{number}} was returned: {{comment}}' },
  'expense.paid': { subject: 'Expense claim paid', body: 'Claim {{number}} was paid.' },
  'approval.requested': { subject: 'Waiting for your approval', body: '{{requester}} asks you to approve {{title}}.' },
  'approval.decided': { subject: 'Request {{decision}}', body: '{{title}} was {{decision}}.' },
  'tracking.offline': { subject: 'Location not received', body: 'No location from {{employeeName}} for {{minutes}} minutes.' },
  'plan.published': { subject: 'Your plan for {{date}}', body: 'Your plan for {{date}} is published.' },
  'plan.approved': { subject: 'Plan approved', body: 'Your plan for {{date}} was approved.' },
  'plan.rejected': { subject: 'Plan returned', body: 'Your plan for {{date}} was rejected.' },
  'plan.submitted': { subject: 'Plan submitted', body: '{{ownerName}} submitted the plan for {{date}}.' },
  'plan.cancelled': { subject: 'Plan cancelled', body: 'Your plan from {{date}} was cancelled.' },
  'assignment.new': { subject: 'New assignment', body: 'You now have {{name}} ({{count}}).' },
  'user.role_changed': { subject: 'Your access changed', body: 'Your roles are now: {{roles}}.' },
  'subscription.expiring': { subject: 'Subscription ends soon', body: 'The subscription ends in {{daysLeft}} days ({{periodEnd}}).' },
  'target.shortfall': { subject: 'Target shortfall', body: '{{metric}}: {{achieved}} of {{target}}.' },
  'task.escalated': { subject: '{{term.task}} escalated', body: '{{userName}} escalated "{{title}}": {{comment}}' },
  'export.ready': { subject: 'Export ready', body: 'Your export {{report}} is ready' },
  'export.failed': { subject: 'Export not created', body: 'Your export {{report}} could not be created' },
  'policy.productive_rule_option': {
    subject: 'New rule for productive visits',
    body: 'A {{term.visit}} can now also count as productive when a form was submitted or a task was finished. Your organization keeps its current rule until you change it in the Policy Center.',
  },
};
const SAMPLE: Record<string, string> = {
  employeeName: 'Asha Rao',
  customerName: 'Shree Traders',
  date: '21/12/2026',
  fromDate: '22/12/2026',
  toDate: '24/12/2026',
  days: '3',
  decision: 'approved',
  minutes: '25',
  title: 'Shelf audit',
  dueAt: '23/12/2026',
  assignedBy: 'Ravi K',
  number: 'CLM-0007',
  amount: '₹1,250',
  requester: 'Asha Rao',
  planId: 'plan-1',
  ownerName: 'Asha Rao',
  kind: 'BEAT',
  name: 'North route',
  count: '12',
  from: 'Ravi K',
  roles: 'Field employee',
  daysLeft: '7',
  periodEnd: '31/12/2026',
  metric: 'Sales',
  achieved: '₹42,000',
  target: '₹60,000',
  userName: 'Asha Rao',
  comment: 'Customer asked for a manager',
  leaveType: 'Casual leave',
  period: '22/12/2026 – 24/12/2026',
  to: '24/12/2026',
  status: 'Approved',
};
const CHANNEL_PROVIDERS: Record<string, string> = { IN_APP: 'IN_APP', PUSH: 'MOCK_PUSH', EMAIL: 'CONSOLE', SMS: 'MOCK_SMS', WHATSAPP: 'MOCK_WHATSAPP' };
/** Platform-mandatory events (security, approvals assigned to me). */
const PLATFORM_MANDATORY = new Set(['APPROVAL_PENDING', 'SECURITY_ALERT', 'NEW_DEVICE_LOGIN', 'ORG_SUSPENDED']);
/** Policy defaults (server: effective policy). */
/** The sample organization's leave year is the calendar year (policy `leave.yearStartMonth` 1). */
const LEAVE_YEAR_START_MONTH = 1;
const POLICY = {
  lateGraceMin: 10,
  shiftStart: 9 * 60 + 30,
  shiftEnd: 18 * 60 + 30,
  correctionWindowDays: 7,
  backdateDays: 7,
  radiusM: 150,
  gpsIntervalMin: 10,
  offlineAlertMinutes: 30,
  quietStart: '21:00',
  quietEnd: '07:00',
};
const BASE = { lat: 18.5204, lng: 73.8567 };

/* ---------------- state ---------------- */
interface MNotif {
  id: string;
  userId: string;
  eventCode: string;
  templateKey: string;
  title: string;
  body: string;
  /** §11.14: the texts in every organization language (older stored rows: absent → `{}`). */
  titleLabels?: Record<string, string>;
  bodyLabels?: Record<string, string>;
  link: { route: string; params: Record<string, unknown> } | null;
  urgent: boolean;
  mandatory: boolean;
  readAt: string | null;
  createdAt: string;
}
interface MDelivery {
  id: string;
  notificationId: string | null;
  templateKey: string;
  eventCode: string;
  channel: string;
  userId: string;
  status: string;
  suppressedReason: string | null;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string | null;
  createdAt: string;
  sentAt: string | null;
}
interface MDay {
  id: string;
  userId: string;
  date: string;
  statusCode: string;
  statusCodes: string[];
  workTypeCode: string | null;
  checkInAt: string | null;
  checkOutAt: string | null;
  lateMinutes: number | null;
  earlyExitMinutes: number | null;
  workedMinutes: number | null;
  flags: string[];
  onBreak?: boolean;
  source: string;
  leaveTypeCode: string | null;
  lat: number;
  lng: number;
  events: {
    id: string;
    kind: string;
    at: string;
    clientAt: string | null;
    lat: number | null;
    lng: number | null;
    accuracyM: number | null;
    geofenceResult: string | null;
    source: string;
    actorId: string | null;
  }[];
}
interface MCorr {
  id: string;
  userId: string;
  /** §11.12: who filed it (the person, or an admin on their behalf). */
  filedBy?: string;
  date: string;
  kind: string;
  requestedIn: string | null;
  requestedOut: string | null;
  workTypeCode: string | null;
  reasonCode: string;
  remark: string | null;
  status: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  original: { checkInAt: string | null; checkOutAt: string | null; workTypeCode: string | null; statusCode: string | null };
  version: number;
  createdAt: string;
}
interface MLeave {
  id: string;
  userId: string;
  typeCode: string;
  fromDate: string;
  toDate: string;
  fromHalf: 'FIRST' | 'SECOND' | null;
  toHalf: 'FIRST' | 'SECOND' | null;
  days: number;
  status: string;
  reason: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  version: number;
  createdAt: string;
}
interface MLedger {
  id: string;
  userId: string;
  typeCode: string;
  year: number;
  kind: string;
  amount: number;
  reason: string | null;
  actorId: string | null;
  requestId: string | null;
  at: string;
}
interface MVisit {
  id: string;
  userId: string;
  customerId: string | null;
  date: string;
  sequence: number;
  purposeCode: string | null;
  status: string;
  source: 'PLANNED' | 'UNPLANNED';
  checkInAt: string | null;
  checkOutAt: string | null;
  outcomes: { code: string; value: number | null; note: string | null }[];
  productive: boolean | null;
  radiusResult: string | null;
  /** Phase 10 §11.8 (H8): why a check-in had no position (PERMISSION_DENIED / UNAVAILABLE / SKIPPED; null = older build). */
  noFixReason?: string | null;
  distanceM: number | null;
  flags: string[];
  participants: { userId: string; role: string; joinedAt: string | null; leftAt: string | null }[];
  planItemId: string | null;
  exceptionId: string | null;
  notes: string | null;
  lat: number | null;
  lng: number | null;
  evidence: { id: string; purpose: string; status: string; mime: string; sizeBytes: number; fileName: string; createdAt: string }[];
  events: {
    id: string;
    kind: string;
    at: string;
    clientAt: string | null;
    lat: number | null;
    lng: number | null;
    accuracyM: number | null;
    fromState: string | null;
    toState: string | null;
    actorId: string | null;
    source: string;
    data: Record<string, unknown>;
  }[];
  version: number;
}
interface MTask {
  id: string;
  batchId: string;
  title: string;
  description: string | null;
  categoryCode: string;
  priorityCode: string | null;
  dueAt: string;
  assigneeId: string;
  createdBy: string;
  customerId: string | null;
  visitId: string | null;
  status: string;
  /** `data`: stored like the server's task_history.data (§11.13 escalate: escalatedTo, level). */
  history: { id: string; kind?: string; action: string; fromState: string | null; toState: string | null; comment: string | null; actorId: string | null; at: string; source: string; data?: Record<string, unknown> }[];
  comments: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}
interface MItemX {
  id: string;
  typeCode: string;
  date: string;
  amount: number;
  description: string | null;
  distanceKm: number | null;
  autoDistanceKm: number | null;
  ratePerKm: number | null;
  receipts: number;
  approvedAmount: number | null;
  comment: string | null;
}
interface MClaim {
  id: string;
  number: string;
  userId: string;
  periodFrom: string;
  periodTo: string;
  title: string | null;
  status: string;
  items: MItemX[];
  submittedAt: string | null;
  decidedAt: string | null;
  paidAt: string | null;
  exportedAt: string | null;
  history: {
    id: string;
    kind?: string;
    action: string;
    fromState: string | null;
    toState: string | null;
    comment: string | null;
    actorId: string | null;
    at: string;
    source?: string;
    data?: Record<string, unknown>;
  }[];
  version: number;
}
interface MPolicy {
  id: string;
  code: string;
  name: string;
  typeCode: string;
  appliesTo: { roleIds: string[]; gradeCodes: string[] };
  period: 'PER_ITEM' | 'PER_DAY' | 'PER_MONTH';
  capAmount: number | null;
  ratePerKm: number | null;
  receiptRequiredAbove: number | null;
  distanceTolerancePct: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  active: boolean;
  version: number;
  updatedAt?: string;
}
interface MExport {
  id: string;
  kind: string;
  status: string;
  format: string;
  rowCount: number;
  claimCount: number;
  createdBy: string | null;
  createdAt: string;
  profile?: string;
  markExported?: boolean;
}
interface MAccess {
  id: string;
  actorId: string;
  subjectId: string | null;
  subjects?: number;
  kind: string;
  from: string | null;
  to: string | null;
  at: string;
}
interface TField {
  seededFor: string | null;
  notifs: MNotif[];
  deliveries: MDelivery[];
  prefs: Record<string, { version: number; off: string[] }>;
  /** §13.B7a-3 `/me/preferences`: a person's own language (absent / null = the organization default). */
  languages?: Record<string, string | null>;
  events: Record<string, { enabled?: boolean; urgent?: boolean; defaultChannels?: string[]; version: number }>;
  templates: { templateKey: string; channel: string; locale: string; subject: string | null; body: string; version: number }[];
  channels: Record<string, boolean>;
  channelVersions?: Record<string, number>;
  days: MDay[];
  corrections: MCorr[];
  leaves: MLeave[];
  ledger: MLedger[];
  visits: MVisit[];
  tasks: MTask[];
  claims: MClaim[];
  policies: MPolicy[];
  exports: MExport[];
  access: MAccess[];
  /** Phase 10 §8.1: files uploaded from the web (presign-upload → PUT → complete). Optional: older saved states. */
  uploads?: MUpload[];
  seq: number;
}
interface MUpload {
  id: string;
  purpose: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  fileName: string | null;
  status: 'PENDING_UPLOAD' | 'READY' | 'REJECTED';
  ownerUserId: string;
  /** Bytes the mock PUT received (size), and a data URL of small images so the viewer shows them. */
  received: number | null;
  dataUrl: string | null;
  createdAt: string;
  completedAt: string | null;
}
/**
 * Upload purposes — a copy of the platform data the server seeds (beatplan_back src/files/file-purposes.ts, served by
 * GET /files/purposes). Mock data only: the web reads the purposes from the API.
 */
const MB = 1024 * 1024;
const P_IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];
const P_DOCS = [...P_IMAGES, 'application/pdf'];
export const MOCK_FILE_PURPOSES = [
  { key: 'ATTENDANCE_SELFIE', allowedMime: P_IMAGES, maxBytes: 5 * MB, parentTypes: ['attendance_day'], sensitive: true, systemOnly: false },
  { key: 'VISIT_PHOTO', allowedMime: P_IMAGES, maxBytes: 10 * MB, parentTypes: ['visit'], sensitive: false, systemOnly: false },
  { key: 'VISIT_SIGNATURE', allowedMime: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 2 * MB, parentTypes: ['visit'], sensitive: false, systemOnly: false },
  { key: 'VISIT_DOCUMENT', allowedMime: P_DOCS, maxBytes: 20 * MB, parentTypes: ['visit'], sensitive: false, systemOnly: false },
  { key: 'TASK_EVIDENCE', allowedMime: P_DOCS, maxBytes: 10 * MB, parentTypes: ['task'], sensitive: false, systemOnly: false },
  { key: 'EXPENSE_RECEIPT', allowedMime: P_DOCS, maxBytes: 10 * MB, parentTypes: ['expense_item'], sensitive: false, systemOnly: false },
  { key: 'CUSTOMER_PHOTO', allowedMime: P_IMAGES, maxBytes: 10 * MB, parentTypes: ['customer'], sensitive: false, systemOnly: false },
  { key: 'FORM_FILE', allowedMime: [...P_DOCS, 'text/csv', 'text/plain'], maxBytes: 20 * MB, parentTypes: ['form_submission', 'entity_record', 'visit'], sensitive: false, systemOnly: false },
  { key: 'LEAVE_DOCUMENT', allowedMime: P_DOCS, maxBytes: 10 * MB, parentTypes: ['leave_request'], sensitive: true, systemOnly: false },
  { key: 'CORRECTION_EVIDENCE', allowedMime: P_DOCS, maxBytes: 10 * MB, parentTypes: ['attendance_correction'], sensitive: false, systemOnly: false },
  { key: 'ENTITY_ATTACHMENT', allowedMime: [...P_DOCS, 'text/csv', 'text/plain'], maxBytes: 20 * MB, parentTypes: ['entity_record', 'customer'], sensitive: false, systemOnly: false },
  { key: 'EXPORT', allowedMime: ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], maxBytes: 200 * MB, parentTypes: ['export_job'], sensitive: true, systemOnly: true },
];
interface MockState {
  tenants: Record<string, TField>;
}
let state: MockState = { tenants: {} };
let persist = true;
const save = () => {
  if (persist) saveJSON(KEY, state);
};
let nowFn: () => Date = () => new Date();
/** Test hook: the mock's clock. */
export function setMockFieldworkNow(fn: (() => Date) | null) {
  nowFn = fn ?? (() => new Date());
}
/** Phase 11 (W4): an in-app notice from another mock (export ready / failed), as the server's dispatcher sends it. */
export function mockNotify(tenantId: string, userId: string, templateKey: string, data: Record<string, unknown>) {
  const t = tenantState(tenantId);
  seed(tenantId, t);
  notify(tenantId, t, userId, templateKey, data, {});
  save();
}
/** Phase 11 W7: the seeded field records of an organization, read (never changed) by the calendar and map mocks. */
export function mockFieldRecords(tenantId: string): { days: readonly MDay[]; leaves: readonly MLeave[]; visits: readonly MVisit[]; tasks: readonly MTask[] } {
  const t = tenantState(tenantId);
  seed(tenantId, t);
  return { days: t.days, leaves: t.leaves, visits: t.visits, tasks: t.tasks };
}
export function mockFieldworkState(): MockState {
  return state;
}
const nowIso = () => nowFn().toISOString();
const today = () => orgDayOf(nowFn());
/** The organization's day of an instant (filters, due days, file names), like the server — never its UTC date. */
const dayOf = (iso: string) => orgDayOf(new Date(iso));
/** ISO instant of `minutes` after midnight of an organization day (the sample organization runs on IST). */
const at = (date: string, minutes: number) => new Date(Date.parse(`${date}T00:00:00+05:30`) + minutes * 60_000).toISOString();
const minutesOf = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (path: string, message: string, code?: string, params?: Record<string, unknown>) =>
  err('VALIDATION_FAILED', 'Invalid request', 400, [{ path, message, ...(code ? { code } : {}), ...(params ? { params } : {}) }]);
const notFound = (what: string) => err('NOT_FOUND', `${what} not found`, 404);
/** A stable 64-hex digest for mock file metadata (the server stores the real SHA-256). */
const hashHex = (seed: string) => Array.from({ length: 8 }, (_, i) => (hashString(`${seed}:${i}`) >>> 0).toString(16).padStart(8, '0')).join('');
/** A stable file id (UUID shape, like the server's) derived from a seed. */
const fileIdFrom = (seed: string) => {
  const h = hashHex(seed);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};

/**
 * The visit purpose form as the server stores a published version and returns it in the visit detail
 * (`formVersion.schema`): schemaVersion 1, `labels` per language, options with labels, a photo (list of file ids) and
 * a signature (one file id) — the shape of backend test/integration/phase10-sim2-fixes (`outlet_proof`) and of the
 * form-engine fixtures, never a hand-made `label`.
 */
/**
 * Simulator part 2 (server): completed visits split by whether a live plan item points at them; plannedDone +
 * unplannedDone = the completed figure.
 */
function doneSplit(vs: { status: string; planItemId: string | null }[]) {
  const done = vs.filter((v) => v.status === 'COMPLETED');
  const plannedDone = done.filter((v) => v.planItemId !== null).length;
  return { plannedDone, unplannedDone: done.length - plannedDone };
}
export const MOCK_VISIT_FORM = {
  key: 'visit_report',
  version: 1,
  labels: { en: 'Visit report', hi: 'विज़िट रिपोर्ट', mr: 'भेट अहवाल' },
  schema: {
    schemaVersion: 1,
    fields: [
      { key: 'shelfShare', type: 'number', labels: { en: 'Shelf share (%)', hi: 'शेल्फ हिस्सा (%)', mr: 'शेल्फ वाटा (%)' }, min: 0, max: 100 },
      { key: 'stockAvailable', type: 'checkbox', labels: { en: 'Stock available', hi: 'स्टॉक उपलब्ध', mr: 'स्टॉक उपलब्ध' } },
      {
        key: 'display',
        type: 'radio',
        labels: { en: 'Display', hi: 'डिस्प्ले', mr: 'डिस्प्ले' },
        options: [
          { value: 'GOOD', labels: { en: 'Good', hi: 'अच्छा', mr: 'चांगला' } },
          { value: 'NEEDS_WORK', labels: { en: 'Needs work', hi: 'सुधार चाहिए', mr: 'सुधारणा हवी' } },
        ],
      },
      { key: 'nextVisit', type: 'date', labels: { en: 'Next visit', hi: 'अगली भेट', mr: 'पुढची भेट' } },
      { key: 'shelf', type: 'photo', labels: { en: 'Shelf photo', hi: 'शेल्फ फोटो', mr: 'शेल्फ फोटो' } },
      { key: 'sign', type: 'signature', labels: { en: 'Owner signature', hi: 'मालिक के हस्ताक्षर', mr: 'मालकाची सही' } },
      { key: 'remarks', type: 'longtext', labels: { en: 'Remarks', hi: 'टिप्पणी', mr: 'शेरा' } },
    ],
  },
} as const;
const visitFormFiles = (visitId: string) => ({ shelf: fileIdFrom(`${visitId}:form:shelf`), sign: fileIdFrom(`${visitId}:form:sign`) });
/** The purpose-form answers of a completed visit (one form submission, about the visit's customer — round 3). */
const visitFormSubmissionId = (visitId: string) => fileIdFrom(`${visitId}:form:submission`);
const visitFormValues = (v: { id: string; date: string }) => ({
  shelfShare: 35,
  stockAvailable: true,
  display: 'GOOD',
  nextVisit: addDays(v.date, 7),
  shelf: [visitFormFiles(v.id).shelf],
  sign: visitFormFiles(v.id).sign,
  remarks: 'Display set up',
});

const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const nstr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (d: unknown): d is string => typeof d === 'string' && DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const checkVersion = (b: Record<string, unknown>, current: number) => {
  if (typeof b.version !== 'number') throw invalid('version', 'Required');
  if (b.version !== current) throw err('CONFLICT', 'This record was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
};
const qp = (req: MockRequest, k: string) => req.query.get(k) ?? undefined;
const qbool = (req: MockRequest, k: string) => req.query.get(k) === 'true';
const pageArgs = (req: MockRequest, max = 200) => ({ page: Math.max(1, Number(qp(req, 'page') ?? 1)), pageSize: Math.min(max, Math.max(1, Number(qp(req, 'pageSize') ?? 25))) });
const datesOf = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
};
const isoDow = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;
const haversineM = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};

/**
 * Server leave-rules `leaveDays`: a request's day is half (0.5) when it is the first day and the leave starts in the
 * SECOND half (afternoon only), or the last day and the leave ends in the FIRST half (morning only); else 1. A first
 * day "from the FIRST half" or a last day "to the SECOND half" is a full day.
 */
export const leaveAmountOn = (l: Pick<MLeave, 'fromDate' | 'toDate' | 'fromHalf' | 'toHalf'>, date: string) =>
  (date === l.fromDate && l.fromHalf === 'SECOND') || (date === l.toDate && l.toHalf === 'FIRST') ? 0.5 : 1;
/** The days a request charges (the mock's working days: every day but Sunday), with their amounts. */
const leaveDayList = (l: Pick<MLeave, 'fromDate' | 'toDate' | 'fromHalf' | 'toHalf'>) =>
  datesOf(l.fromDate, l.toDate)
    .filter((d) => isoDow(d) !== 7)
    .map((date) => ({ date, amount: leaveAmountOn(l, date) }));
/**
 * Server attendance-context `leaveParts`: the approved leave of a person on a day, the morning and the afternoon OR'd
 * across requests (a morning request and an afternoon request make a FULL day); null without approved leave.
 */
/** Server leave-rules `leaveHalves`: which halves of `date` a leave covers (attendance day and overlap check). */
function leaveHalvesOn(l: Pick<MLeave, 'fromDate' | 'toDate' | 'fromHalf' | 'toHalf'>, date: string, amount = leaveAmountOn(l, date)) {
  const afternoonOnly = date === l.fromDate && l.fromHalf === 'SECOND';
  const morningOnly = date === l.toDate && l.toHalf === 'FIRST';
  return { morning: amount >= 1 || !afternoonOnly || morningOnly, afternoon: amount >= 1 || !morningOnly || afternoonOnly };
}
/** B4b: the half of an approved half-day leave on that day (day rows `leavePart`); null for none or a whole day. */
function halfOf(t: TField, userId: string, date: string): 'MORNING' | 'AFTERNOON' | null {
  const p = leavePartOn(t, userId, date);
  return p === 'MORNING' || p === 'AFTERNOON' ? p : null;
}
function leavePartOn(t: TField, userId: string, date: string): 'FULL' | 'MORNING' | 'AFTERNOON' | null {
  let morning = false;
  let afternoon = false;
  for (const l of t.leaves) {
    if (l.userId !== userId || l.status !== 'APPROVED' || l.fromDate > date || l.toDate < date || isoDow(date) === 7) continue;
    const h = leaveHalvesOn(l, date);
    morning ||= h.morning;
    afternoon ||= h.afternoon;
  }
  if (!morning && !afternoon) return null;
  return morning && afternoon ? 'FULL' : morning ? 'MORNING' : 'AFTERNOON';
}

/**
 * Totals of a range (server attendance-admin.service `totals`, review H1 #2): every day with a status counts once in
 * attended / absent / leave / weeklyOff / holiday; a worked day (check-in or a correction) is `attended` unless its
 * primary status is ABSENT and never adds to leave / weeklyOff / holiday — it is `halfDayLeave` (approved half-day
 * leave) or `workedOnOffDay` instead. present / late / earlyExit / halfDay / onDuty count status kinds as before.
 * Phase 11 §13.B0 (server `leaveDayOf`): `leaveDays` adds 1 for a leave day without work, 0.5 when that day's leave
 * is a half day, and `halfDayLeaveNotWorked` counts those halves.
 * B4b (P11-B94, §2.9): `absentDays` counts absence in days — an ABSENT day 1, or 0.5 with an approved half-day leave (the
 * other 0.5 in `leaveDays`); a half-day leave without work adds 0.5. A day closed ABSENT counts only in `absent`, also
 * when it was worked (never in present, late, early exit, half day or on duty); an ABSENT row on a day that is no working
 * day of the person is in no total.
 */
function attendanceTotals(t: TField, userId: string, days: MDay[]) {
  const tot = { present: 0, absent: 0, late: 0, earlyExit: 0, halfDay: 0, leave: 0, weeklyOff: 0, holiday: 0, onDuty: 0, workedMinutes: 0, attended: 0, halfDayLeave: 0, workedOnOffDay: 0, leaveDays: 0, halfDayLeaveNotWorked: 0, absentDays: 0 };
  const work: Record<string, 'present' | 'late' | 'earlyExit' | 'halfDay' | 'onDuty'> = { PRESENT: 'present', LATE: 'late', EARLY_EXIT: 'earlyExit', HALF_DAY: 'halfDay', ON_DUTY: 'onDuty' };
  const off: Record<string, 'absent' | 'leave' | 'weeklyOff' | 'holiday'> = { ABSENT: 'absent', LEAVE: 'leave', WEEKLY_OFF: 'weeklyOff', HOLIDAY: 'holiday' };
  const halfLeave = (date: string) => {
    const part = leavePartOn(t, userId, date);
    return part !== null && part !== 'FULL';
  };
  for (const d of days) {
    tot.workedMinutes += d.workedMinutes ?? 0;
    const primary = d.statusCode;
    if (!primary) continue;
    if (primary === 'ABSENT') {
      if (isoDow(d.date) === 7) continue;
      const half = halfLeave(d.date);
      tot.absent++;
      tot.absentDays += half ? 0.5 : 1;
      if (half) tot.leaveDays += 0.5;
      continue;
    }
    const kinds = new Set([primary, ...d.statusCodes]);
    for (const k of kinds) if (work[k]) tot[work[k]]++;
    const worked = Boolean(d.checkInAt) || d.source === 'CORRECTION' || !off[primary];
    if (!worked) {
      tot[off[primary]]++;
      if (primary === 'LEAVE') {
        const amount = halfLeave(d.date) ? 0.5 : 1;
        tot.leaveDays += amount;
        if (amount < 1) {
          tot.halfDayLeaveNotWorked++;
          tot.absentDays += 0.5;
        }
      }
      continue;
    }
    tot.attended++;
    if (kinds.has('LEAVE') && halfLeave(d.date)) tot.halfDayLeave++;
    else if (kinds.has('LEAVE') || kinds.has('WEEKLY_OFF') || kinds.has('HOLIDAY')) tot.workedOnOffDay++;
  }
  return tot;
}
function tenantState(tenantId: string): TField {
  return (state.tenants[tenantId] ??= {
    seededFor: null,
    notifs: [],
    deliveries: [],
    prefs: {},
    events: {},
    templates: [],
    channels: { IN_APP: true, PUSH: true, EMAIL: true, SMS: false, WHATSAPP: false },
    days: [],
    corrections: [],
    leaves: [],
    ledger: [],
    visits: [],
    tasks: [],
    claims: [],
    policies: [],
    exports: [],
    access: [],
    seq: 1,
  });
}

/* ---------------- people ---------------- */
const users = (tenantId: string) => mockTenantUsers(tenantId).filter((u) => u.status === 'ACTIVE');
const userName = (tenantId: string, id: string | null | undefined) => (id ? (mockTenantUsers(tenantId).find((u) => u.id === id)?.name ?? null) : null);
const userCode = (tenantId: string, id: string) => mockTenantUsers(tenantId).find((u) => u.id === id)?.employeeCode ?? null;
const ref = (tenantId: string, id: string | null | undefined) => (id ? { id, name: userName(tenantId, id) ?? id } : null);
const fieldUsers = (tenantId: string) => {
  const all = users(tenantId);
  const field = all.filter((u) => u.roleKeys.some((k) => /FIELD|SALES_EXEC|MERCHANDISER|TEAM_LEADER/.test(k)));
  return field.length ? field : all.filter((u) => !u.roleKeys.includes('ORG_ADMIN'));
};
const nodeName = (tenantId: string, userId: string) => mockReportingChain(tenantId, userId)[0]?.nodeName ?? null;
const managerOf = (tenantId: string, userId: string): string | null => {
  const chain = mockReportingChain(tenantId, userId);
  const boss = (chain[1]?.people ?? []).map((p) => p.userId).find((u) => u !== userId);
  return boss ?? mockUsersWithRoleKey(tenantId, 'ORG_ADMIN').find((u) => u !== userId) ?? null;
};
const customers = (tenantId: string) => (mockOrgCoreTenant(tenantId)?.customers ?? []).filter((c) => !c.deleted);
const customerOf = (tenantId: string, id: string | null) => (id ? (customers(tenantId).find((c) => c.id === id) ?? null) : null);
const masterLabels = (tenantId: string, list: string, code: string | null | undefined): Labels => {
  if (!code) return {};
  return (mockMasterValues(tenantId, list).find((v) => v.code === code)?.labels as Labels | undefined) ?? { en: code };
};
const masterCodes = (tenantId: string, list: string, fallback: string[]) => {
  const v = mockMasterValues(tenantId, list).filter((x) => x.active);
  return v.length ? v.map((x) => x.code) : fallback;
};

/* ---------------- seeding (deterministic per tenant and day) ---------------- */
/** Sample size: kept small enough that the whole mock fits the browser's local storage next to the other mocks. */
const SEED_PEOPLE = 24;
const SEED_VISIT_DAYS = 4;
function seed(tenantId: string, t: TField) {
  const d0 = today();
  if (t.seededFor === d0) return;
  if (t.seededFor !== null) {
    rollForward(tenantId, t, d0);
    t.seededFor = d0;
    save();
    return;
  }
  t.seededFor = d0;
  const rng = createRng(hashString(`${tenantId}|fieldwork`));
  const people = fieldUsers(tenantId).slice(0, SEED_PEOPLE);
  const custs = customers(tenantId);
  const purposes = masterCodes(tenantId, 'visit_purpose', ['ORDER']);
  const outcomes = mockMasterValues(tenantId, 'visit_outcome').filter((v) => v.active);
  const leaveTypes = masterCodes(tenantId, 'leave_type', ['CASUAL']);
  // Attendance: 35 days back through today.
  for (const [ui, u] of people.entries()) {
    const home = { lat: BASE.lat + (ui % 6) * 0.02 - 0.05, lng: BASE.lng + Math.floor(ui / 6) * 0.02 - 0.05 };
    for (const date of datesOf(addDays(d0, -35), d0)) seedDay(tenantId, t, rng, u.id, date, home, leaveTypes, date === d0 ? ui : -1);
  }
  // Visits: the last few days through today.
  for (const u of people) {
    const own = custs.filter((c) => c.assignedUserId === u.id);
    const pool = own.length ? own : custs;
    for (const date of datesOf(addDays(d0, -SEED_VISIT_DAYS), d0)) {
      const day = t.days.find((x) => x.userId === u.id && x.date === date);
      if (!day || !day.checkInAt) continue;
      const count = rng.int(3, 5);
      const picked = pool.length ? rng.pickN(pool, Math.min(count, pool.length)) : [];
      picked.forEach((c, i) => seedVisit(tenantId, t, rng, u.id, date, i + 1, c?.id ?? null, purposes, outcomes, date === d0, day));
    }
  }
  seedNoFix(t, d0);
  seedTotalsCases(tenantId, t, people, d0);
  seedPlanned(tenantId, t);
  // Leave requests, corrections, tasks, claims, policies, notifications.
  for (const [i, u] of people.slice(0, 6).entries()) {
    const from = addDays(d0, 3 + i * 2);
    const status = i < 3 ? 'PENDING' : 'APPROVED';
    const lv: MLeave = {
      id: uuid(),
      userId: u.id,
      typeCode: leaveTypes[i % leaveTypes.length],
      fromDate: from,
      toDate: addDays(from, i % 2),
      fromHalf: null,
      toHalf: null,
      days: (i % 2) + 1,
      status,
      reason: i % 2 ? 'Family function' : 'Medical appointment',
      decidedBy: status === 'APPROVED' ? managerOf(tenantId, u.id) : null,
      decidedAt: status === 'APPROVED' ? at(addDays(d0, -1), 600) : null,
      decisionComment: null,
      version: 1,
      createdAt: at(addDays(d0, -2), 610),
    };
    t.leaves.push(lv);
    ledger(t, u.id, lv.typeCode, Number(from.slice(0, 4)), status === 'PENDING' ? 'PENDING_HOLD' : 'USE', status === 'PENDING' ? lv.days : -lv.days, null, null, lv.id);
  }
  for (const u of people) for (const code of leaveTypes) ledger(t, u.id, code, Number(d0.slice(0, 4)), 'ACCRUAL', code === 'UNPAID' ? 0 : 8, 'Opening accrual', null, null);
  for (const [i, u] of people.slice(0, 4).entries()) {
    const date = addDays(d0, -(i + 1));
    const day = t.days.find((x) => x.userId === u.id && x.date === date);
    t.corrections.push({
      id: uuid(),
      userId: u.id,
      date,
      kind: i % 2 ? 'MISSED_CHECK_OUT' : 'WRONG_TIME',
      requestedIn: at(date, 9 * 60 + 25),
      requestedOut: at(date, 18 * 60 + 40),
      workTypeCode: null,
      reasonCode: i % 2 ? 'FORGOT_CHECK_OUT' : 'APP_PROBLEM',
      remark: 'Network was down at the shop',
      status: 'PENDING',
      decidedBy: null,
      decidedAt: null,
      decisionComment: null,
      original: { checkInAt: day?.checkInAt ?? null, checkOutAt: day?.checkOutAt ?? null, workTypeCode: day?.workTypeCode ?? null, statusCode: day?.statusCode ?? null },
      version: 1,
      createdAt: at(d0, 480 + i),
    });
  }
  const cats = masterCodes(tenantId, 'task_category', ['SURVEY']);
  const creators = mockUsersWithRoleKey(tenantId, 'ORG_ADMIN');
  for (const [i, u] of people.slice(0, 10).entries()) {
    const status = ['OPEN', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'CLOSED'][i % 5];
    const due = at(addDays(d0, (i % 4) - 1), 18 * 60);
    const c = custs[i % Math.max(1, custs.length)] ?? null;
    const by = managerOf(tenantId, u.id) ?? creators[0] ?? u.id;
    const task: MTask = {
      id: uuid(),
      batchId: uuid(),
      title: ['Shelf audit', 'Collect pending payment', 'Competitor price survey', 'Install display stand', 'Train new retailer'][i % 5],
      description: 'Check the shelf share and take a photo of the display.',
      categoryCode: cats[i % cats.length],
      priorityCode: ['HIGH', 'MEDIUM', 'LOW'][i % 3],
      dueAt: due,
      assigneeId: u.id,
      createdBy: by,
      customerId: c?.id ?? null,
      visitId: null,
      status,
      history: [],
      comments: 0,
      version: 1,
      createdAt: at(addDays(d0, -3), 600),
      updatedAt: at(addDays(d0, -1), 600),
    };
    task.history.push({ id: uuid(), action: 'create', fromState: null, toState: 'OPEN', comment: null, actorId: by, at: task.createdAt, source: 'WEB' });
    if (status !== 'OPEN') task.history.push({ id: uuid(), action: 'accept', fromState: 'OPEN', toState: 'ACCEPTED', comment: null, actorId: u.id, at: at(addDays(d0, -2), 620), source: 'SYNC' });
    t.tasks.push(task);
  }
  t.policies.push(
    {
      id: uuid(),
      code: 'TA_DA_DAILY',
      name: 'Daily allowance',
      typeCode: 'TA_DA',
      appliesTo: { roleIds: [], gradeCodes: [] },
      period: 'PER_DAY',
      capAmount: 600,
      ratePerKm: 4,
      receiptRequiredAbove: null,
      distanceTolerancePct: 10,
      effectiveFrom: addDays(d0, -365),
      effectiveTo: null,
      active: true,
      version: 1,
    },
    {
      id: uuid(),
      code: 'FUEL_KM',
      name: 'Fuel per km',
      typeCode: 'FUEL',
      appliesTo: { roleIds: [], gradeCodes: [] },
      period: 'PER_ITEM',
      capAmount: null,
      ratePerKm: 3.5,
      receiptRequiredAbove: null,
      distanceTolerancePct: 15,
      effectiveFrom: addDays(d0, -365),
      effectiveTo: null,
      active: true,
      version: 1,
    },
    {
      id: uuid(),
      code: 'LODGING_NIGHT',
      name: 'Lodging per night',
      typeCode: 'LODGING',
      appliesTo: { roleIds: [], gradeCodes: [] },
      period: 'PER_ITEM',
      capAmount: 2500,
      ratePerKm: null,
      receiptRequiredAbove: 0,
      distanceTolerancePct: null,
      effectiveFrom: addDays(d0, -365),
      effectiveTo: null,
      active: true,
      version: 1,
    },
  );
  for (const [i, u] of people.slice(0, 6).entries()) {
    const from = addDays(d0, -14 - i);
    const status = ['SUBMITTED', 'SUBMITTED', 'APPROVED', 'PAID', 'DRAFT', 'REJECTED'][i];
    const items: MItemX[] = [
      {
        id: uuid(),
        typeCode: 'FUEL',
        date: from,
        amount: 420 + i * 40,
        description: 'Market visits',
        distanceKm: 120 + i * 10,
        autoDistanceKm: 110 + i * 10,
        ratePerKm: 3.5,
        receipts: 0,
        approvedAmount: null,
        comment: null,
      },
      {
        id: uuid(),
        typeCode: 'TA_DA',
        date: addDays(from, 1),
        amount: i === 1 ? 900 : 550,
        description: 'Daily allowance',
        distanceKm: null,
        autoDistanceKm: null,
        ratePerKm: null,
        receipts: 0,
        approvedAmount: null,
        comment: null,
      },
      {
        id: uuid(),
        typeCode: 'LODGING',
        date: addDays(from, 2),
        amount: i === 0 ? 5600 : 1800,
        description: 'Hotel',
        distanceKm: null,
        autoDistanceKm: null,
        ratePerKm: null,
        receipts: i === 0 ? 0 : 1,
        approvedAmount: null,
        comment: null,
      },
    ];
    const claim: MClaim = {
      id: uuid(),
      number: `CLM-${from.slice(0, 4)}-${String(t.seq++).padStart(5, '0')}`,
      userId: u.id,
      periodFrom: from,
      periodTo: addDays(from, 6),
      title: 'Field expenses',
      status,
      items,
      submittedAt: status === 'DRAFT' ? null : at(addDays(from, 7), 600),
      decidedAt: ['APPROVED', 'PAID', 'REJECTED'].includes(status) ? at(addDays(from, 8), 600) : null,
      paidAt: status === 'PAID' ? at(addDays(from, 9), 600) : null,
      exportedAt: null,
      history: [],
      version: 1,
    };
    if (claim.submittedAt) claim.history.push({ id: uuid(), action: 'submit', fromState: 'DRAFT', toState: 'SUBMITTED', comment: null, actorId: u.id, at: claim.submittedAt });
    // the manager's decision (and the payment) — round 3: the claim says who decided and why
    const decider = managerOf(tenantId, u.id);
    if (claim.decidedAt && decider) {
      const rejected = status === 'REJECTED';
      claim.history.push({ id: uuid(), action: rejected ? 'reject' : 'approve', fromState: 'SUBMITTED', toState: rejected ? 'REJECTED' : 'APPROVED', comment: rejected ? 'Fuel bills are missing for two days' : null, actorId: decider, at: claim.decidedAt });
      if (claim.paidAt) claim.history.push({ id: uuid(), action: 'mark_paid', fromState: 'APPROVED', toState: 'PAID', comment: null, actorId: decider, at: claim.paidAt });
    }
    t.claims.push(claim);
  }
  const everyone = users(tenantId);
  for (const u of everyone) {
    const mine = people.slice(0, 3);
    notify(
      tenantId,
      t,
      u.id,
      'task.assigned',
      { title: 'Shelf audit', dueAt: addDays(d0, 1), assignedBy: userName(tenantId, managerOf(tenantId, u.id)) ?? '—' },
      { id: t.tasks[0]?.id ?? null },
      at(addDays(d0, -1), 610),
    );
    for (const p of mine) notify(tenantId, t, u.id, 'attendance.late_check_in', { employeeName: p.name, minutes: '18' }, { userId: p.id }, at(d0, 9 * 60 + 50));
    notify(tenantId, t, u.id, 'approval.requested', { title: 'Leave request', requester: mine[0]?.name ?? '—' }, {}, at(d0, 8 * 60));
    // Phase 11 §13.B1: the sample organizations existed before Phase 11, so their policy editors got the one notice
    // about the new productive-visit option (the access migration sends it once).
    if (authzOf(tenantId, u.id).permissions.includes('org.policy.manage')) notify(tenantId, t, u.id, 'policy.productive_rule_option', {}, {}, at(addDays(d0, -2), 7 * 60));
  }
  // Keep the seeded ids across reloads (deep links such as ?claim= and /visits/:id must keep working).
  save();
}
/** New organization day: the days / visits up to today are seeded; earlier ones stay as they were. */
function rollForward(tenantId: string, t: TField, d0: string) {
  const rng = createRng(hashString(`${tenantId}|${d0}`));
  const leaveTypes = masterCodes(tenantId, 'leave_type', ['CASUAL']);
  const people = fieldUsers(tenantId).slice(0, SEED_PEOPLE);
  const purposes = masterCodes(tenantId, 'visit_purpose', ['ORDER']);
  const outcomes = mockMasterValues(tenantId, 'visit_outcome').filter((v) => v.active);
  for (const [ui, u] of people.entries()) {
    const last = t.days.filter((x) => x.userId === u.id).reduce((m, x) => (x.date > m ? x.date : m), addDays(d0, -1));
    const home = { lat: BASE.lat + (ui % 6) * 0.02 - 0.05, lng: BASE.lng + Math.floor(ui / 6) * 0.02 - 0.05 };
    for (const date of datesOf(addDays(last, 1), d0)) {
      seedDay(tenantId, t, rng, u.id, date, home, leaveTypes, date === d0 ? ui : -1);
      const day = t.days.find((x) => x.userId === u.id && x.date === date);
      if (!day?.checkInAt) continue;
      const pool = customers(tenantId).filter((c) => c.assignedUserId === u.id);
      const pick = pool.length ? rng.pickN(pool, 3) : [];
      pick.forEach((c, i) => seedVisit(tenantId, t, rng, u.id, date, i + 1, c.id, purposes, outcomes, date === d0, day));
    }
  }
  seedPlanned(tenantId, t);
}
function seedDay(_tenantId: string, t: TField, rng: ReturnType<typeof createRng>, userId: string, date: string, home: { lat: number; lng: number }, leaveTypes: string[], todayIndex: number) {
  if (t.days.some((x) => x.userId === userId && x.date === date)) return;
  const dow = isoDow(date);
  const base: MDay = {
    id: uuid(),
    userId,
    date,
    statusCode: 'PRESENT',
    statusCodes: [],
    workTypeCode: 'FIELD',
    checkInAt: null,
    checkOutAt: null,
    lateMinutes: null,
    earlyExitMinutes: null,
    workedMinutes: null,
    flags: [],
    source: 'SYNC',
    leaveTypeCode: null,
    lat: home.lat,
    lng: home.lng,
    events: [],
  };
  if (dow === 7) {
    t.days.push({ ...base, statusCode: 'WEEKLY_OFF', statusCodes: ['WEEKLY_OFF'], workTypeCode: null, source: 'CALENDAR' });
    return;
  }
  const isToday = todayIndex >= 0;
  const roll = rng.next();
  if (!isToday && roll < 0.04) {
    t.days.push({ ...base, statusCode: 'LEAVE', statusCodes: ['LEAVE'], workTypeCode: null, source: 'LEAVE', leaveTypeCode: rng.pick(leaveTypes) });
    return;
  }
  if (!isToday && roll < 0.07) {
    t.days.push({ ...base, statusCode: 'ABSENT', statusCodes: ['ABSENT'], workTypeCode: null, source: 'JOB' });
    return;
  }
  // Today: a third not yet started (no row), the rest checked in; a few already out.
  if (isToday && todayIndex % 3 === 2) return;
  const inMin = POLICY.shiftStart + rng.int(-20, 35);
  const late = inMin > POLICY.shiftStart + POLICY.lateGraceMin ? inMin - POLICY.shiftStart : 0;
  const outMin = isToday ? (todayIndex % 5 === 0 ? POLICY.shiftEnd - 30 : null) : POLICY.shiftEnd + rng.int(-50, 40);
  const nowMin = minutesOf(nowIso());
  if (isToday && inMin > nowMin) return;
  const day: MDay = { ...base, checkInAt: at(date, inMin), lateMinutes: late || null };
  if (rng.chance(0.08)) day.flags.push('OUTSIDE_GEOFENCE');
  if (rng.chance(0.03)) day.flags.push('MOCK_LOCATION');
  day.events.push({
    id: uuid(),
    kind: 'CHECK_IN',
    at: day.checkInAt!,
    clientAt: day.checkInAt,
    lat: home.lat,
    lng: home.lng,
    accuracyM: rng.int(5, 40),
    geofenceResult: day.flags.includes('OUTSIDE_GEOFENCE') ? 'OUTSIDE' : 'INSIDE',
    source: 'SYNC',
    actorId: userId,
  });
  // Phase 10 §11.4: a quarter of the days also have Start field work (policy attendance.startFieldWorkStep), ten
  // minutes after check-in — derived from the person and date so the seeded random sequence does not move.
  if (hashString(`${userId}:${date}:fw`) % 4 === 0 && (!isToday || inMin + 10 <= nowMin))
    day.events.push({ id: uuid(), kind: 'FIELD_WORK_STARTED', at: at(date, inMin + 10), clientAt: at(date, inMin + 10), lat: home.lat, lng: home.lng, accuracyM: 12, geofenceResult: null, source: 'SYNC', actorId: userId });
  if (outMin !== null && (!isToday || outMin <= nowMin)) {
    day.checkOutAt = at(date, outMin);
    day.workedMinutes = outMin - inMin;
    if (outMin < POLICY.shiftEnd - POLICY.lateGraceMin) day.earlyExitMinutes = POLICY.shiftEnd - outMin;
    day.events.push({
      id: uuid(),
      kind: 'CHECK_OUT',
      at: day.checkOutAt,
      clientAt: day.checkOutAt,
      lat: home.lat + 0.01,
      lng: home.lng + 0.01,
      accuracyM: rng.int(5, 40),
      geofenceResult: 'INSIDE',
      source: 'SYNC',
      actorId: userId,
    });
  }
  if (isToday && todayIndex % 7 === 4) day.onBreak = true;
  computeStatus(day);
  t.days.push(day);
}
/**
 * Like the server (attendance-rules computeStatus + attendance-context statusFields): `statusCodes` holds every kind of
 * the day, the primary included; the primary is the first of ABSENT / HALF_DAY / LATE / EARLY_EXIT, else the work type's
 * kind. A day worked although off (P10-BF87): half-day leave halves the hour thresholds; full-day leave, weekly off or
 * holiday has no expected window (no late / early exit / hour thresholds); the off kind is kept as a second code.
 */
function computeStatus(day: MDay, off: { kind: 'LEAVE' | 'WEEKLY_OFF' | 'HOLIDAY'; half: boolean } | null = null) {
  const full = Boolean(off && !off.half);
  if (full) {
    day.lateMinutes = null;
    day.earlyExitMinutes = null;
  }
  const codes: string[] = [];
  if (day.lateMinutes) codes.push('LATE');
  if (day.earlyExitMinutes) codes.push('EARLY_EXIT');
  const scale = full ? 0 : off ? 0.5 : 1;
  if (day.workedMinutes !== null && scale > 0) {
    if (day.workedMinutes < 4 * 60 * scale) codes.unshift('ABSENT');
    else if (day.workedMinutes < 6 * 60 * scale) codes.unshift('HALF_DAY');
  }
  const primary = ['ABSENT', 'HALF_DAY', 'LATE', 'EARLY_EXIT'].find((k) => codes.includes(k)) ?? (day.workTypeCode === 'FIELD' ? 'ON_DUTY' : 'PRESENT');
  if (!codes.includes(primary)) codes.unshift(primary);
  if (off && !codes.includes(off.kind)) codes.push(off.kind);
  day.statusCode = primary;
  day.statusCodes = codes;
}
/**
 * Review H1 #2: one week (Monday to Sunday, three weeks back) with the cases the totals must count once — written
 * without drawing from the seeded random stream, for the last two seeded people:
 * - the last person is late every working day (present 0, worked 6, late 6, weekly off 1);
 * - the one before works Monday, half-day leave (morning) worked Tuesday, a day closed under the minimum hours
 *   Wednesday (absent), Thursday, full-day leave Friday (not worked), Saturday and the weekly off Sunday (worked):
 *   worked 5, absent 1, leave 1, half-day leave 1, worked on a day off 1.
 * Phase 11 §13.B0: the same person has the afternoon off (half-day leave, fromHalf SECOND) on the Thursday of the week
 * before and does not work that day — `leave` 1 and `leaveDays` 0.5 for that week, `halfDayLeaveNotWorked` 1.
 */
export function totalsCaseWeek(d0: string): string[] {
  let mon = addDays(d0, -21);
  while (isoDow(mon) !== 1) mon = addDays(mon, -1);
  return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
}
function seedTotalsCases(tenantId: string, t: TField, people: { id: string }[], d0: string) {
  if (people.length < 2) return;
  const week = totalsCaseWeek(d0);
  const lateOne = people[people.length - 1].id;
  const mixed = people[people.length - 2].id;
  const halfOffDay = addDays(week[3], -7);
  t.days = t.days.filter((x) => !((x.userId === lateOne || x.userId === mixed) && week.includes(x.date)) && !(x.userId === mixed && x.date === halfOffDay));
  const leaveType = masterCodes(tenantId, 'leave_type', ['CASUAL'])[0];
  const blank = (userId: string, date: string): MDay => ({
    id: uuid(),
    userId,
    date,
    statusCode: 'PRESENT',
    statusCodes: [],
    workTypeCode: 'FIELD',
    checkInAt: null,
    checkOutAt: null,
    lateMinutes: null,
    earlyExitMinutes: null,
    workedMinutes: null,
    flags: [],
    source: 'SYNC',
    leaveTypeCode: null,
    lat: BASE.lat,
    lng: BASE.lng,
    events: [],
  });
  const worked = (userId: string, date: string, inMin: number, outMin: number, off: Parameters<typeof computeStatus>[1] = null, window = { start: POLICY.shiftStart, end: POLICY.shiftEnd }) => {
    const d = blank(userId, date);
    d.checkInAt = at(date, inMin);
    d.checkOutAt = at(date, outMin);
    d.workedMinutes = outMin - inMin;
    const late = inMin - window.start;
    d.lateMinutes = late > POLICY.lateGraceMin ? late : null;
    d.earlyExitMinutes = outMin < window.end - POLICY.lateGraceMin ? window.end - outMin : null;
    for (const [kind, m] of [['CHECK_IN', inMin], ['CHECK_OUT', outMin]] as const)
      d.events.push({ id: uuid(), kind, at: at(date, m), clientAt: at(date, m), lat: BASE.lat, lng: BASE.lng, accuracyM: 10, geofenceResult: 'INSIDE', source: 'SYNC', actorId: userId });
    computeStatus(d, off);
    t.days.push(d);
    return d;
  };
  const [mon, tue, wed, thu, fri, sat, sun] = week;
  for (const date of [mon, tue, wed, thu, fri, sat]) worked(lateOne, date, POLICY.shiftStart + 40, POLICY.shiftEnd + 15);
  t.days.push({ ...blank(lateOne, sun), statusCode: 'WEEKLY_OFF', statusCodes: ['WEEKLY_OFF'], workTypeCode: null, source: 'CALENDAR' });
  const mid = Math.round((POLICY.shiftStart + POLICY.shiftEnd) / 2);
  worked(mixed, mon, POLICY.shiftStart - 10, POLICY.shiftEnd + 10);
  worked(mixed, tue, mid, POLICY.shiftEnd + 5, { kind: 'LEAVE', half: true }, { start: mid, end: POLICY.shiftEnd }).leaveTypeCode = leaveType;
  worked(mixed, wed, POLICY.shiftStart, POLICY.shiftStart + 120);
  worked(mixed, thu, POLICY.shiftStart - 5, POLICY.shiftEnd + 5);
  t.days.push({ ...blank(mixed, fri), statusCode: 'LEAVE', statusCodes: ['LEAVE'], workTypeCode: null, source: 'LEAVE', leaveTypeCode: leaveType });
  worked(mixed, sat, POLICY.shiftStart - 5, POLICY.shiftEnd + 5);
  worked(mixed, sun, POLICY.shiftStart + 30, POLICY.shiftStart + 210, { kind: 'WEEKLY_OFF', half: false });
  t.days.push({ ...blank(mixed, halfOffDay), statusCode: 'LEAVE', statusCodes: ['LEAVE'], workTypeCode: null, source: 'LEAVE', leaveTypeCode: leaveType });
  const approver = managerOf(tenantId, mixed);
  // Server halves: the morning off is "ends in the FIRST half" (toHalf), the afternoon off "starts in the SECOND half".
  const cases = [
    [tue, null, 'FIRST', 0.5, 'Doctor in the morning'],
    [fri, null, null, 1, 'Family function'],
    [halfOffDay, 'SECOND', null, 0.5, 'Bank work in the afternoon'],
  ] as const;
  for (const [date, fromHalf, toHalf, days, reason] of cases) {
    const lv: MLeave = {
      id: uuid(),
      userId: mixed,
      typeCode: leaveType,
      fromDate: date,
      toDate: date,
      fromHalf,
      toHalf,
      days,
      status: 'APPROVED',
      reason,
      decidedBy: approver,
      decidedAt: at(addDays(date, -2), 600),
      decisionComment: null,
      version: 1,
      createdAt: at(addDays(date, -3), 610),
    };
    t.leaves.push(lv);
    ledger(t, mixed, leaveType, Number(date.slice(0, 4)), 'USE', -days, null, approver, lv.id);
  }
}
/**
 * Phase 10 §11.8 (H8): a few check-ins without a position, like the server records them (radiusResult NO_FIX, flag
 * NO_FIX, no distance, noFixReason from the phone or null for an older build). Picked without drawing from the seeded
 * random stream, so every other seeded value stays as it was.
 */
const NO_FIX_REASONS = ['PERMISSION_DENIED', 'UNAVAILABLE', null] as const;
function seedNoFix(t: TField, d0: string) {
  // The latest day with visits: today, or (before the first check-in after midnight) yesterday.
  const day = [d0, addDays(d0, -1)].find((d) => t.visits.some((v) => v.radiusResult === 'INSIDE' && v.sequence === 2 && v.date === d)) ?? d0;
  const picked = t.visits.filter((v) => v.radiusResult === 'INSIDE' && v.sequence === 2 && v.date === day).slice(0, NO_FIX_REASONS.length);
  picked.forEach((v, i) => {
    v.radiusResult = 'NO_FIX';
    v.noFixReason = NO_FIX_REASONS[i];
    v.distanceM = null;
    v.flags = [...v.flags, 'NO_FIX'];
    for (const e of v.events)
      if (e.kind === 'CHECK_IN') {
        e.lat = null;
        e.lng = null;
        e.accuracyM = null;
        e.data = { ...e.data, distanceM: null };
      }
  });
}

function seedVisit(
  tenantId: string,
  t: TField,
  rng: ReturnType<typeof createRng>,
  userId: string,
  date: string,
  sequence: number,
  customerId: string | null,
  purposes: string[],
  outcomes: { code: string; metadata: Record<string, unknown> }[],
  isToday: boolean,
  day: MDay,
) {
  const c = customerOf(tenantId, customerId);
  const clat = c?.lat ?? day.lat + rng.float(-0.03, 0.03);
  const clng = c?.lng ?? day.lng + rng.float(-0.03, 0.03);
  const startMin = minutesOf(day.checkInAt!) + 30 + (sequence - 1) * 75;
  const nowMin = minutesOf(nowIso());
  let status = 'COMPLETED';
  if (isToday) status = startMin + 40 < nowMin ? 'COMPLETED' : startMin < nowMin ? 'IN_PROGRESS' : 'OPEN';
  else if (rng.chance(0.1)) status = 'MISSED';
  const v: MVisit = {
    id: uuid(),
    userId,
    customerId,
    date,
    sequence,
    purposeCode: rng.pick(purposes),
    status,
    source: rng.chance(0.12) ? 'UNPLANNED' : 'PLANNED',
    checkInAt: null,
    checkOutAt: null,
    outcomes: [],
    productive: null,
    radiusResult: null,
    distanceM: null,
    flags: [],
    participants: [{ userId, role: 'PRIMARY', joinedAt: null, leftAt: null }],
    planItemId: null,
    exceptionId: null,
    notes: null,
    lat: clat,
    lng: clng,
    evidence: [],
    events: [],
    version: 1,
  };
  v.events.push({
    id: uuid(),
    kind: 'CREATED',
    at: at(date, 7 * 60),
    clientAt: null,
    lat: null,
    lng: null,
    accuracyM: null,
    fromState: null,
    toState: 'OPEN',
    actorId: null,
    source: 'JOB',
    data: { source: v.source },
  });
  if (status !== 'OPEN' && status !== 'MISSED') {
    const dist = rng.chance(0.12) ? rng.int(180, 900) : rng.int(5, 120);
    v.checkInAt = at(date, startMin);
    v.distanceM = c?.lat ? dist : null;
    v.radiusResult = c?.lat ? (dist > POLICY.radiusM ? 'OUTSIDE' : 'INSIDE') : 'NO_CUSTOMER_LOCATION';
    if (v.radiusResult === 'OUTSIDE') v.flags.push('OUT_OF_RADIUS');
    if (v.radiusResult === 'NO_CUSTOMER_LOCATION') v.flags.push('NO_CUSTOMER_LOCATION');
    v.events.push({
      id: uuid(),
      kind: 'CHECK_IN',
      at: v.checkInAt,
      clientAt: v.checkInAt,
      lat: clat + 0.0004,
      lng: clng + 0.0004,
      accuracyM: rng.int(5, 30),
      fromState: 'OPEN',
      toState: 'IN_PROGRESS',
      actorId: userId,
      source: 'SYNC',
      data: { distanceM: v.distanceM },
    });
  }
  if (status === 'COMPLETED') {
    const dur = rng.int(12, 45);
    v.checkOutAt = at(date, startMin + dur);
    const o = outcomes.length ? rng.pick(outcomes) : null;
    if (o) v.outcomes.push({ code: o.code, value: o.metadata.productive ? rng.int(500, 9000) : null, note: null });
    v.productive = Boolean(o?.metadata.productive);
    if (rng.chance(0.6))
      v.evidence.push({
        id: uuid(),
        purpose: 'VISIT_PHOTO',
        status: rng.chance(0.1) ? 'PENDING_UPLOAD' : 'READY',
        mime: 'image/jpeg',
        sizeBytes: 240_000,
        fileName: 'shelf.jpg',
        createdAt: v.checkOutAt,
      });
    if (v.evidence.some((e) => e.status === 'PENDING_UPLOAD')) v.flags.push('EVIDENCE_PENDING_UPLOAD');
    if (dur < 15) v.flags.push('SHORT_DURATION');
    v.events.push({
      id: uuid(),
      kind: 'FORM_SUBMITTED',
      at: v.checkOutAt,
      clientAt: v.checkOutAt,
      lat: null,
      lng: null,
      accuracyM: null,
      fromState: null,
      toState: null,
      actorId: userId,
      source: 'SYNC',
      data: { formKey: 'visit_report' },
    });
    v.events.push({
      id: uuid(),
      kind: 'COMPLETED',
      at: v.checkOutAt,
      clientAt: v.checkOutAt,
      lat: clat,
      lng: clng,
      accuracyM: 12,
      fromState: 'IN_PROGRESS',
      toState: 'COMPLETED',
      actorId: userId,
      source: 'SYNC',
      data: { durationMin: dur },
    });
  }
  if (status === 'MISSED')
    v.events.push({
      id: uuid(),
      kind: 'MISSED',
      at: at(date, 22 * 60),
      clientAt: null,
      lat: null,
      lng: null,
      accuracyM: null,
      fromState: 'OPEN',
      toState: 'MISSED',
      actorId: null,
      source: 'JOB',
      data: { reasonCode: 'SHOP_CLOSED' },
    });
  if (v.source === 'UNPLANNED') v.flags.push('UNPLANNED_PENDING_APPROVAL');
  t.visits.push(v);
}
/** Phase 8 visits published from daily plans (planning mock) join the monitor with their plan item. */
function seedPlanned(tenantId: string, t: TField) {
  const p = mockPlanningState().tenants[tenantId] as unknown as
    { visits?: { id: string; itemId: string; userId: string; customerId: string | null; date: string; sequence: number; status: string }[] } | undefined;
  for (const pv of p?.visits ?? []) {
    if (t.visits.some((v) => v.id === pv.id)) continue;
    const c = customerOf(tenantId, pv.customerId);
    t.visits.push({
      id: pv.id,
      userId: pv.userId,
      customerId: pv.customerId,
      date: pv.date,
      sequence: pv.sequence,
      purposeCode: null,
      status: pv.status,
      source: 'PLANNED',
      checkInAt: null,
      checkOutAt: null,
      outcomes: [],
      productive: null,
      radiusResult: null,
      distanceM: null,
      flags: [],
      participants: [{ userId: pv.userId, role: 'PRIMARY', joinedAt: null, leftAt: null }],
      planItemId: pv.itemId,
      exceptionId: null,
      notes: null,
      lat: c?.lat ?? null,
      lng: c?.lng ?? null,
      evidence: [],
      events: [
        {
          id: uuid(),
          kind: 'CREATED',
          at: at(pv.date, 7 * 60),
          clientAt: null,
          lat: null,
          lng: null,
          accuracyM: null,
          fromState: null,
          toState: 'OPEN',
          actorId: null,
          source: 'JOB',
          data: { source: 'PLANNED' },
        },
      ],
      version: 1,
    });
  }
}
function ledger(t: TField, userId: string, typeCode: string, year: number, kind: string, amount: number, reason: string | null, actorId: string | null, requestId: string | null) {
  t.ledger.push({ id: uuid(), userId, typeCode, year, kind, amount, reason, actorId, requestId, at: nowIso() });
}

/* ---------------- notifications pipeline (in-app + deliveries; dedupe / preferences / mandatory) ---------------- */
function render(tenantId: string, text: string, data: Record<string, unknown>) {
  const terms = (mockOrgCoreTenant(tenantId) as unknown as { terminology?: Record<string, string> } | undefined)?.terminology ?? {};
  return text.replace(/\{\{\s*(term\.)?(\w+)\s*\}\}/g, (_m, term: string | undefined, k: string) => (term ? (terms[k] ?? k).toLowerCase() : String(data[k] ?? `{{${k}}}`)));
}
function eventMeta(tenantId: string, t: TField, code: string) {
  const v = mockMasterValues(tenantId, 'notification_event').find((x) => x.code === code);
  const o = t.events[code] ?? { version: 1 };
  const md = (v?.metadata ?? {}) as Record<string, unknown>;
  const platformMandatory = PLATFORM_MANDATORY.has(code);
  return {
    eventCode: code,
    labels: (v?.labels as Labels | undefined) ?? { en: code },
    enabled: o.enabled ?? (md.enabled as boolean | undefined) ?? true,
    urgent: o.urgent ?? Boolean(md.urgent),
    mandatory: platformMandatory || Boolean(md.mandatory),
    platformMandatory,
    defaultChannels: o.defaultChannels ?? (Array.isArray(md.defaultChannels) ? (md.defaultChannels as string[]) : ['IN_APP', 'PUSH']),
    templateKeys: CATALOGUE.filter((c) => c.eventCode === code).map((c) => c.templateKey),
    version: o.version,
  };
}
function templateText(t: TField, templateKey: string, channel: string, locale: string) {
  const own = t.templates.find((x) => x.templateKey === templateKey && x.channel === channel && x.locale === locale);
  if (own) return { subject: own.subject, body: own.body, source: 'TENANT' as const, version: own.version };
  const d = DEFAULT_TEXT[templateKey] ?? { subject: templateKey, body: templateKey };
  return { subject: channel === 'EMAIL' || channel === 'IN_APP' ? d.subject : null, body: d.body, source: 'PLATFORM' as const, version: null };
}
function notify(tenantId: string, t: TField, userId: string, templateKey: string, data: Record<string, unknown>, params: Record<string, unknown>, createdAt = nowIso()) {
  const cat = CATALOGUE.find((c) => c.templateKey === templateKey);
  if (!cat) throw new Error(`Unknown template ${templateKey}`);
  const ev = eventMeta(tenantId, t, cat.eventCode);
  if (!ev.enabled && !ev.mandatory) return null;
  const tx = templateText(t, templateKey, 'IN_APP', 'en');
  const n: MNotif = {
    id: uuid(),
    userId,
    eventCode: cat.eventCode,
    templateKey,
    title: render(tenantId, tx.subject ?? cat.eventCode, data),
    body: render(tenantId, tx.body, data),
    // §11.14: every organization language is stored (a language without its own template text uses the default text).
    ...(() => {
      const per = (['en', 'hi', 'mr'] as const).map((l) => [l, templateText(t, templateKey, 'IN_APP', l)] as const);
      return {
        titleLabels: Object.fromEntries(per.map(([l, x]) => [l, render(tenantId, x.subject ?? cat.eventCode, data)])),
        bodyLabels: Object.fromEntries(per.map(([l, x]) => [l, render(tenantId, x.body, data)])),
      };
    })(),
    link: cat.route ? { route: cat.route, params } : null,
    urgent: ev.urgent,
    mandatory: ev.mandatory,
    readAt: null,
    createdAt,
  };
  t.notifs.unshift(n);
  const off = new Set(t.prefs[userId]?.off ?? []);
  for (const ch of ev.defaultChannels) {
    const suppressed = !t.channels[ch] ? 'CHANNEL_DISABLED' : !ev.mandatory && off.has(`${cat.eventCode}|${ch}`) ? 'PREFERENCE' : null;
    t.deliveries.unshift({
      id: uuid(),
      notificationId: n.id,
      templateKey,
      eventCode: cat.eventCode,
      channel: ch,
      userId,
      status: suppressed ? 'SUPPRESSED' : ch === 'IN_APP' ? 'DELIVERED' : 'SENT',
      suppressedReason: suppressed,
      attempts: suppressed ? 0 : 1,
      lastError: null,
      nextAttemptAt: null,
      createdAt,
      sentAt: suppressed ? null : createdAt,
    });
  }
  if (t.deliveries.length > 2000) t.deliveries.length = 2000;
  return n;
}

/* ---------------- install ---------------- */
export interface FieldworkMockAuth {
  tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean };
}
interface Caller {
  tenantId: string;
  userId: string;
  t: TField;
  perms: Set<string>;
  name: string | null;
}

/* Navigation rows and `leave.balance.manage` come from the vendored authz seed since PHASE9 §11.3. */

export function installFieldworkMock(server: MockServer, auth: FieldworkMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };
  // the visit purpose form and its answers, read through the forms API (server: one form_submissions row per
  // completed visit, with the visit's customer)
  setMockWorkForms({
    forms: () => [{ key: MOCK_VISIT_FORM.key, labels: MOCK_VISIT_FORM.labels, purpose: 'visit', schema: MOCK_VISIT_FORM.schema as never }],
    submissions: (tenantId, formKey) => {
      if (formKey !== MOCK_VISIT_FORM.key) return [];
      const t = tenantState(tenantId);
      seed(tenantId, t);
      return t.visits
        .filter((v) => v.status === 'COMPLETED')
        .map((v) => ({
          id: visitFormSubmissionId(v.id),
          formKey: MOCK_VISIT_FORM.key,
          formVersion: MOCK_VISIT_FORM.version,
          entityKey: null,
          recordId: null,
          customerId: v.customerId,
          data: visitFormValues(v),
          submittedBy: v.userId,
          operationId: fileIdFrom(`${v.id}:form:op`),
          clientTime: v.checkOutAt,
          createdAt: v.checkOutAt ?? `${v.date}T12:00:00.000Z`,
        }));
    },
    customerName: (tenantId, id) => customerOf(tenantId, id)?.name ?? null,
  });

  const caller = (req: MockRequest, module: Module | null): Caller => {
    const c = auth.tenantCaller(req);
    const mods = mockEnabledModules(c.tenantId);
    if (module && mods && !mods.has(module)) throw err('MODULE_NOT_ENABLED', 'This module is not enabled for your organization', 403, { module });
    const t = tenantState(c.tenantId);
    seed(c.tenantId, t);
    return { tenantId: c.tenantId, userId: c.userId, t, perms: new Set(authzOf(c.tenantId, c.userId).permissions), name: userName(c.tenantId, c.userId) };
  };
  /** P11-C82: work of somebody else is refused before anything is looked at. */
  const ownPerson = (req: MockRequest, c: Caller) => {
    const claimed = (req.body as { forUserId?: unknown } | null)?.forUserId;
    if (typeof claimed === 'string' && claimed !== c.userId) throw err('PERSON_MISMATCH', 'This work belongs to another person. Nothing was stored.', 409);
  };
  const need = (req: MockRequest, module: Module | null, ...sets: Perm9[]): Caller => {
    const c = caller(req, module);
    const keys = sets.flatMap((s) => PERMS9[s]);
    if (!keys.some((k) => c.perms.has(k))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: keys[0] });
    return c;
  };
  const has = (c: Caller, s: Perm9) => PERMS9[s].some((k) => c.perms.has(k));
  const visible = (c: Caller, ...sets: Perm9[]) =>
    mockVisibleUsers(
      c.tenantId,
      c.userId,
      sets.flatMap((s) => PERMS9[s]).filter((k) => c.perms.has(k)),
    );
  const sees = (c: Caller, userId: string, ...sets: Perm9[]) => {
    const v = visible(c, ...sets);
    return v === 'ALL' || v.has(userId);
  };
  const inScope = (c: Caller, ...sets: Perm9[]) => {
    const v = visible(c, ...sets);
    return (id: string) => v === 'ALL' || v.has(id);
  };
  const audit = (c: Caller, action: string, entity: string, entityId: string | null, reason: string | null, after?: unknown) =>
    mockAppendAudit(c.tenantId, { action, entity, entityId, actorUserId: c.userId, actorName: c.name, reason, after: after ?? null });
  // §11.5 location_access_audit: one row per read (`subjects` = how many people the read covered).
  const access = (c: Caller, kind: string, subjectId: string | null, from: string | null = null, to: string | null = null, subjects = 1) => {
    c.t.access.unshift({ id: uuid(), actorId: c.userId, subjectId, kind, from, to, at: nowIso(), subjects });
    if (c.t.access.length > 1000) c.t.access.length = 1000;
  };
  const selfForbidden = () => err('SELF_APPROVAL_FORBIDDEN', 'You cannot decide your own request', 403);

  /* ---------- §2 notifications: own inbox ---------- */
  server.on('GET', '/me/notifications', (req) => {
    const c = caller(req, null);
    const status = qp(req, 'status') ?? 'all';
    const limit = Math.min(100, Math.max(1, Number(qp(req, 'limit') ?? 30)));
    const start = Number(qp(req, 'cursor') ?? 0) || 0;
    const mine = c.t.notifs.filter((n) => n.userId === c.userId && (status === 'all' || !n.readAt)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const items = mine.slice(start, start + limit).map((n) => ({ ...n, titleLabels: n.titleLabels ?? {}, bodyLabels: n.bodyLabels ?? {}, eventLabels: eventMeta(c.tenantId, c.t, n.eventCode).labels }));
    return mockCursorPage(items, start + limit < mine.length ? String(start + limit) : null);
  });
  server.on('GET', '/me/notifications/count', (req) => {
    const c = caller(req, null);
    return { unread: c.t.notifs.filter((n) => n.userId === c.userId && !n.readAt).length };
  });
  // Phase 10 §11.5: open one of my notifications (deep link) — marks it read once; not mine / unknown → 404.
  server.on('GET', '/me/notifications/:id', (req) => {
    const c = caller(req, null);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw invalid('id', 'Invalid id', 'INVALID');
    const n = c.t.notifs.find((x) => x.id === req.params.id && x.userId === c.userId);
    if (!n) throw notFound('Notification');
    if (!n.readAt) {
      n.readAt = nowIso();
      save();
    }
    return { ...n, titleLabels: n.titleLabels ?? {}, bodyLabels: n.bodyLabels ?? {}, eventLabels: eventMeta(c.tenantId, c.t, n.eventCode).labels };
  });
  server.on('POST', '/me/notifications/read', (req) => {
    const c = caller(req, null);
    const b = body(req);
    const ids = Array.isArray(b.ids) ? (b.ids as string[]) : null;
    if (!ids && b.all !== true) throw invalid('ids', 'Give ids or all');
    if (ids && ids.length > 500) throw invalid('ids', 'At most 500', 'TOO_LARGE', { max: 500 });
    let updated = 0;
    for (const n of c.t.notifs)
      if (n.userId === c.userId && !n.readAt && (b.all === true || ids?.includes(n.id))) {
        n.readAt = nowIso();
        updated++;
      }
    save();
    return { updated };
  });
  const prefsOf = (c: Caller) => {
    const p = c.t.prefs[c.userId] ?? { version: 1, off: [] };
    const off = new Set(p.off);
    const codes = mockMasterValues(c.tenantId, 'notification_event')
      .filter((v) => v.active)
      .map((v) => v.code);
    return {
      version: p.version,
      quietHours: { start: POLICY.quietStart, end: POLICY.quietEnd, editable: false },
      events: codes.map((code) => {
        const ev = eventMeta(c.tenantId, c.t, code);
        return {
          eventCode: code,
          labels: ev.labels,
          mandatory: ev.mandatory,
          channels: ['IN_APP', 'PUSH', 'EMAIL', 'SMS', 'WHATSAPP'].map((ch) => ({
            channel: ch,
            available: Boolean(c.t.channels[ch]),
            enabled: ch === 'IN_APP' || ev.mandatory ? true : !off.has(`${code}|${ch}`),
            locked: ch === 'IN_APP' || ev.mandatory,
          })),
        };
      }),
    };
  };
  /** §13.B7a-3: my language, with the organization's languages and its default; a language not offered is refused. */
  const myPrefs = (c: Caller) => {
    const s = mockOrgCoreTenant(c.tenantId).settings;
    return { language: c.t.languages?.[c.userId] ?? null, languages: [...s.languages], defaultLanguage: s.defaultLanguage };
  };
  server.on('GET', '/me/preferences', (req) => myPrefs(caller(req, null)));
  server.on('PATCH', '/me/preferences', (req) => {
    const c = caller(req, null);
    const b = body(req);
    const language = b.language === null ? null : str(b.language);
    if (language !== null && !/^[a-z]{2}(-[A-Z]{2})?$/.test(language)) throw invalid('language', 'Invalid language');
    const offered = mockOrgCoreTenant(c.tenantId).settings.languages as string[];
    // A stored language the organization no longer offers may be sent back unchanged (server setLanguage).
    if (language !== null && !offered.includes(language) && (c.t.languages?.[c.userId] ?? null) !== language) throw err('VALIDATION_FAILED', 'Invalid request', 400, [{ path: 'language', code: 'NOT_IN_LANGUAGES', params: { languages: offered } }]);
    (c.t.languages ??= {})[c.userId] = language;
    save();
    return myPrefs(c);
  });
  server.on('GET', '/me/notification-preferences', (req) => prefsOf(caller(req, null)));
  server.on('PUT', '/me/notification-preferences', (req) => {
    const c = caller(req, null);
    const b = body(req);
    const p = (c.t.prefs[c.userId] ??= { version: 1, off: [] });
    checkVersion(b, p.version);
    const off = new Set(p.off);
    for (const e of (Array.isArray(b.events) ? b.events : []) as { eventCode: string; channel: string; enabled: boolean }[]) {
      const ev = eventMeta(c.tenantId, c.t, e.eventCode);
      if ((ev.mandatory || e.channel === 'IN_APP') && !e.enabled) throw err('CONFLICT', 'This notification cannot be switched off', 409, { reason: 'MANDATORY_EVENT', eventCode: e.eventCode });
      const k = `${e.eventCode}|${e.channel}`;
      if (e.enabled) off.delete(k);
      else off.add(k);
    }
    p.off = [...off];
    p.version++;
    save();
    return prefsOf(c);
  });

  /* ---------- §2 notifications: administration ---------- */
  server.on('GET', '/admin/notifications/events', (req) => {
    const c = need(req, 'notifications', 'notifyAdmin');
    return mockMasterValues(c.tenantId, 'notification_event')
      .filter((v) => v.active)
      .map((v) => eventMeta(c.tenantId, c.t, v.code));
  });
  server.on('PATCH', '/admin/notifications/events/:code', (req) => {
    const c = need(req, 'notifications', 'notifyChannels');
    const b = body(req);
    const ev = eventMeta(c.tenantId, c.t, req.params.code);
    if (!mockMasterValues(c.tenantId, 'notification_event').some((v) => v.code === req.params.code)) throw notFound('Event');
    if (typeof b.version === 'number') checkVersion(b, ev.version);
    if (b.enabled === false && ev.platformMandatory) throw err('CONFLICT', 'This event is mandatory', 409, { reason: 'MANDATORY_EVENT', eventCode: ev.eventCode });
    const o = (c.t.events[req.params.code] ??= { version: 1 });
    if (typeof b.enabled === 'boolean') o.enabled = b.enabled;
    if (typeof b.urgent === 'boolean') o.urgent = b.urgent;
    if (Array.isArray(b.defaultChannels)) {
      if (!(b.defaultChannels as string[]).includes('IN_APP')) throw invalid('defaultChannels', 'In-app is always on', 'NOT_ALLOWED');
      o.defaultChannels = b.defaultChannels as string[];
    }
    o.version++;
    audit(c, 'notification.event.update', 'notification_event', req.params.code, null, o);
    save();
    return eventMeta(c.tenantId, c.t, req.params.code);
  });
  // §11.2 NotificationTemplateRow: `subject` is '' where the channel has none; `variables` + `pushVariables`.
  const tplRow = (cat: (typeof CATALOGUE)[number], channel: string, locale: string, tx: ReturnType<typeof templateText>) => ({
    templateKey: cat.templateKey,
    eventCode: cat.eventCode,
    channel,
    locale,
    subject: tx.subject ?? '',
    body: tx.body,
    source: tx.source,
    variables: cat.variables,
    pushVariables: cat.pushVariables,
    version: tx.version,
  });
  const templateRows = (c: Caller) => {
    const out: unknown[] = [];
    for (const cat of CATALOGUE)
      for (const ch of ['IN_APP', 'PUSH', 'EMAIL', 'SMS', 'WHATSAPP'])
        for (const locale of ['en', 'hi', 'mr']) {
          const tx = templateText(c.t, cat.templateKey, ch, locale);
          out.push(tplRow(cat, ch, locale, tx));
        }
    return out as { templateKey: string; eventCode: string; channel: string; locale: string }[];
  };
  server.on('GET', '/admin/notifications/templates', (req) => {
    const c = need(req, 'notifications', 'notifyAdmin');
    const f = (k: string) => qp(req, k);
    return templateRows(c).filter(
      (r) =>
        (!f('templateKey') || r.templateKey === f('templateKey')) &&
        (!f('eventCode') || r.eventCode === f('eventCode')) &&
        (!f('channel') || r.channel === f('channel')) &&
        (!f('locale') || r.locale === f('locale')),
    );
  });
  const checkTemplate = (key: string, channel: string, subject: string | null, text: string) => {
    const cat = CATALOGUE.find((x) => x.templateKey === key);
    if (!cat) throw notFound('Template');
    const allowed = new Set(channel === 'PUSH' ? cat.pushVariables : cat.variables);
    for (const m of `${subject ?? ''} ${text}`.matchAll(/\{\{\s*(term\.)?(\w+)\s*\}\}/g)) {
      if (m[1]) continue;
      if (!allowed.has(m[2]))
        throw invalid('body', `Unknown variable ${m[2]}`, channel === 'PUSH' && cat.variables.includes(m[2]) ? 'PUSH_VARIABLE_NOT_ALLOWED' : 'UNKNOWN_VARIABLE', { variable: m[2] });
    }
    return cat;
  };
  server.on('PUT', '/admin/notifications/templates/:key/:channel/:locale', (req) => {
    const c = need(req, 'notifications', 'notifyTemplates');
    const b = body(req);
    const { key, channel, locale } = req.params;
    const text = str(b.body);
    if (!text) throw invalid('body', 'Required');
    const subject = channel === 'EMAIL' || channel === 'IN_APP' ? nstr(b.subject) : null;
    const cat = checkTemplate(key, channel, subject, text);
    const own = c.t.templates.find((x) => x.templateKey === key && x.channel === channel && x.locale === locale);
    if (own) {
      checkVersion(b, own.version);
      Object.assign(own, { subject, body: text, version: own.version + 1 });
    } else c.t.templates.push({ templateKey: key, channel, locale, subject, body: text, version: 1 });
    audit(c, 'notification.template.update', 'notification_template', `${key}/${channel}/${locale}`, null, { subject, body: text });
    save();
    return tplRow(cat, channel, locale, templateText(c.t, key, channel, locale));
  });
  server.on('DELETE', '/admin/notifications/templates/:key/:channel/:locale', (req) => {
    const c = need(req, 'notifications', 'notifyTemplates');
    const { key, channel, locale } = req.params;
    c.t.templates = c.t.templates.filter((x) => !(x.templateKey === key && x.channel === channel && x.locale === locale));
    audit(c, 'notification.template.reset', 'notification_template', `${key}/${channel}/${locale}`, null);
    save();
    return {};
  });
  server.on('POST', '/admin/notifications/templates/:key/:channel/:locale/preview', (req) => {
    const c = need(req, 'notifications', 'notifyAdmin');
    const b = body(req);
    const { key, channel, locale } = req.params;
    // §11.2 / §11.12: `{ data?, subject?, body? }` — a draft is checked like a save and rendered in one pass.
    const extra = Object.keys(b).filter((k) => k !== 'data' && k !== 'subject' && k !== 'body');
    if (extra.length) throw invalid(extra[0], 'Not allowed', 'NOT_ALLOWED');
    if (!CATALOGUE.some((x) => x.templateKey === key)) throw notFound('Template');
    const saved = templateText(c.t, key, channel, locale);
    const draftSubject = typeof b.subject === 'string' ? b.subject : null;
    const draftBody = typeof b.body === 'string' ? b.body : null;
    if (draftSubject !== null || draftBody !== null) checkTemplate(key, channel, draftSubject, draftBody ?? '');
    const tx = { subject: draftSubject ?? saved.subject, body: draftBody ?? saved.body };
    const data = { ...SAMPLE, ...((b.data as Record<string, unknown>) ?? {}) };
    return { subject: tx.subject ? render(c.tenantId, tx.subject, data) : '', body: render(c.tenantId, tx.body, data) };
  });
  server.on('GET', '/admin/notifications/channels', (req) => {
    const c = need(req, 'notifications', 'notifyChannels');
    return Object.entries(CHANNEL_PROVIDERS).map(([channel, provider]) => ({
      channel,
      provider,
      enabled: Boolean(c.t.channels[channel]),
      configured: channel === 'IN_APP' || channel === 'EMAIL' || channel === 'PUSH',
      version: c.t.channelVersions?.[channel] ?? 1,
    }));
  });
  server.on('PATCH', '/admin/notifications/channels/:channel', (req) => {
    const c = need(req, 'notifications', 'notifyChannels');
    const ch = req.params.channel;
    if (!(ch in CHANNEL_PROVIDERS)) throw notFound('Channel');
    const b = body(req);
    if (typeof b.enabled !== 'boolean') throw invalid('enabled', 'Required');
    if (ch === 'IN_APP' && !b.enabled) throw err('CONFLICT', 'In-app notifications are always on', 409, { reason: 'MANDATORY_CHANNEL' });
    const versions = (c.t.channelVersions ??= {});
    if (b.version !== undefined) checkVersion(b, versions[ch] ?? 1);
    versions[ch] = (versions[ch] ?? 1) + 1;
    c.t.channels[ch] = b.enabled;
    audit(c, 'notification.channel.update', 'notification_channel', ch, null, { enabled: b.enabled });
    save();
    return { channel: ch, provider: CHANNEL_PROVIDERS[ch], enabled: b.enabled, configured: ch === 'IN_APP' || ch === 'EMAIL' || ch === 'PUSH', version: versions[ch] };
  });
  server.on('GET', '/admin/notifications/deliveries', (req) => {
    const c = need(req, 'notifications', 'notifyChannels');
    const f = (k: string) => qp(req, k);
    const rows = c.t.deliveries
      .filter(
        (d) =>
          (!f('status') || d.status === f('status')) &&
          (!f('channel') || d.channel === f('channel')) &&
          (!f('eventCode') || d.eventCode === f('eventCode')) &&
          (!f('userId') || d.userId === f('userId')) &&
          (!f('from') || dayOf(d.createdAt) >= f('from')!) &&
          (!f('to') || dayOf(d.createdAt) <= f('to')!),
      )
      .map((d) => {
        const u = mockTenantUsers(c.tenantId).find((x) => x.id === d.userId);
        const masked =
          d.channel === 'EMAIL'
            ? u?.email
              ? u.email.replace(/^(.).*(@.*)$/, '$1***$2')
              : null
            : d.channel === 'SMS' || d.channel === 'WHATSAPP'
              ? u?.mobile
                ? `******${u.mobile.slice(-4)}`
                : null
              : (u?.name ?? null);
        return {
          id: d.id,
          notificationId: d.notificationId,
          userId: d.userId,
          userName: u?.name ?? null,
          templateKey: d.templateKey,
          eventCode: d.eventCode,
          channel: d.channel,
          provider: CHANNEL_PROVIDERS[d.channel],
          recipientMasked: masked,
          status: d.status,
          suppressedReason: d.suppressedReason,
          attempts: d.attempts,
          lastError: d.lastError,
          nextAttemptAt: d.nextAttemptAt,
          createdAt: d.createdAt,
          sentAt: d.sentAt,
        };
      });
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('POST', '/admin/notifications/test', (req) => {
    const c = need(req, 'notifications', 'notifyChannels');
    const b = body(req);
    const cat = CATALOGUE.find((x) => x.eventCode === b.eventCode);
    if (!cat) throw invalid('eventCode', 'No template for this event');
    const n = notify(c.tenantId, c.t, c.userId, cat.templateKey, SAMPLE, {});
    save();
    // §11.2 NotificationTestResult: the notification and one delivery line per channel tried.
    return { notificationId: n?.id ?? uuid(), deliveries: c.t.deliveries.filter((d) => n && d.notificationId === n.id).map((d) => ({ channel: d.channel, status: d.status })) };
  });

  /* ---------- §3 attendance ---------- */
  // §11.3 AttendanceRecord (the person is on the day detail, not on the record).
  const fieldWorkOf = (d: MDay) => d.events.find((e) => e.kind === 'FIELD_WORK_STARTED')?.at ?? null;
  const dayDto = (c: Caller, d: MDay) => ({
    id: d.id,
    date: d.date,
    checkInLat: d.checkInAt ? d.lat : null,
    checkInLng: d.checkInAt ? d.lng : null,
    checkOutLat: d.checkOutAt ? d.lat + 0.004 : null,
    checkOutLng: d.checkOutAt ? d.lng + 0.003 : null,
    version: 1 + d.events.length,
    statusCode: d.statusCode,
    statusCodes: d.statusCodes,
    statusLabels: masterLabels(c.tenantId, 'attendance_status', d.statusCode),
    workTypeCode: d.workTypeCode,
    shiftCode: d.workTypeCode ? 'GENERAL' : null,
    // The server sends the expected window as instants (shift times on the day, org time zone) — UI review H4.
    expectedStart: d.workTypeCode ? orgLocalToInstant(d.date, '09:30') : null,
    expectedEnd: d.workTypeCode ? orgLocalToInstant(d.date, '18:30') : null,
    checkInAt: d.checkInAt,
    checkOutAt: d.checkOutAt,
    lateMinutes: d.lateMinutes,
    earlyExitMinutes: d.earlyExitMinutes,
    workedMinutes: d.workedMinutes ?? (d.checkInAt && !d.checkOutAt && d.date === today() ? Math.max(0, Math.round((Date.parse(nowIso()) - Date.parse(d.checkInAt)) / 60_000)) : null),
    breakMinutes: 0,
    onBreakSince: null,
    checkInAccuracyM: d.checkInAt ? 12 : null,
    checkOutAccuracyM: d.checkOutAt ? 18 : null,
    checkInGeofence: d.checkInAt
      ? {
          result: d.flags.includes('OUTSIDE_GEOFENCE') ? 'OUTSIDE' : 'INSIDE',
          anchor: 'OFFICE',
          geofenceId: null,
          customerId: null,
          name: 'Office',
          distanceM: d.flags.includes('OUTSIDE_GEOFENCE') ? 640 : 35,
          radiusM: 200,
        }
      : null,
    checkOutGeofence: null,
    selfieFileId: d.checkInAt ? `selfie-${d.id}` : null,
    flags: d.flags,
    autoCheckedOut: d.flags.includes('AUTO_CHECKOUT'),
    clientCheckInAt: d.checkInAt,
    clientCheckOutAt: d.checkOutAt,
    source: d.source,
    leaveTypeCode: d.leaveTypeCode,
    fieldWorkStartedAt: fieldWorkOf(d),
  });
  const pendingCorr = (t: TField, userId: string, date: string) => t.corrections.some((x) => x.userId === userId && x.date === date && x.status === 'PENDING');
  server.on('GET', '/admin/attendance/register', (req) => {
    const c = need(req, 'attendance', 'attView');
    const from = qp(req, 'from');
    const to = qp(req, 'to');
    if (!isDate(from)) throw invalid('from', 'Required');
    if (!isDate(to) || to < from) throw invalid('to', 'Required');
    if (datesOf(from, to).length > 31) throw invalid('to', 'At most 31 days', 'RANGE', { max: 31 });
    const ok = inScope(c, 'attView');
    const q = (qp(req, 'q') ?? '').toLowerCase();
    const statusCode = qp(req, 'statusCode');
    const flag = qp(req, 'flag');
    const uid = qp(req, 'userId');
    const people = users(c.tenantId).filter(
      (u) => ok(u.id) && (!uid || u.id === uid) && (!q || u.name.toLowerCase().includes(q) || u.employeeCode.toLowerCase().includes(q)) && c.t.days.some((d) => d.userId === u.id),
    );
    const rows = people
      .map((u) => {
        const days = datesOf(from, to).map((date) => {
          const d = c.t.days.find((x) => x.userId === u.id && x.date === date);
          return {
            date,
            dayId: d?.id ?? null,
            statusCode: d?.statusCode ?? null,
            statusCodes: d?.statusCodes ?? [],
            checkInAt: d?.checkInAt ?? null,
            checkOutAt: d?.checkOutAt ?? null,
            workedMinutes: d?.workedMinutes ?? null,
            lateMinutes: d?.lateMinutes ?? null,
            flags: d?.flags ?? [],
            correctionPending: pendingCorr(c.t, u.id, date),
            leaveTypeCode: d?.leaveTypeCode ?? null,
            leavePart: halfOf(c.t, u.id, date),
            fieldWorkStartedAt: d ? fieldWorkOf(d) : null,
          };
        })
          // Like the server (attendance-admin.service): only days that have a record — `days` is sparse.
          .filter((d) => d.dayId !== null);
        return {
          userId: u.id,
          userName: u.name,
          employeeCode: u.employeeCode,
          nodeName: nodeName(c.tenantId, u.id),
          days,
          totals: attendanceTotals(c.t, u.id, c.t.days.filter((x) => x.userId === u.id && x.date >= from && x.date <= to)),
        };
      })
      .filter((r) => (!statusCode || r.days.some((d) => d.statusCode === statusCode || d.statusCodes.includes(statusCode))) && (!flag || r.days.some((d) => d.flags.includes(flag))));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('GET', '/admin/attendance/today', (req) => {
    const c = need(req, 'attendance', 'attView');
    const ok = inScope(c, 'attView');
    const d0 = today();
    const stateFilter = qp(req, 'state');
    const people = fieldUsers(c.tenantId)
      .filter((u) => ok(u.id) && c.t.days.some((d) => d.userId === u.id))
      .map((u) => {
        const d = c.t.days.find((x) => x.userId === u.id && x.date === d0);
        const st = !d
          ? 'NOT_STARTED'
          : d.statusCode === 'LEAVE'
            ? 'ON_LEAVE'
            : ['WEEKLY_OFF', 'HOLIDAY'].includes(d.statusCode)
              ? 'OFF_DAY'
              : d.statusCode === 'ABSENT' && !d.checkInAt
                ? 'ABSENT'
                : d.checkOutAt
                  ? 'CHECKED_OUT'
                  : d.onBreak
                    ? 'ON_BREAK'
                    : 'CHECKED_IN';
        return { userId: u.id, userName: u.name, state: st, checkInAt: d?.checkInAt ?? null, lateMinutes: d?.lateMinutes ?? null, flags: d?.flags ?? [], workTypeCode: d?.workTypeCode ?? null };
      });
    const n = (s: string) => people.filter((p) => p.state === s).length;
    return {
      date: d0,
      counts: {
        checkedIn: n('CHECKED_IN') + n('ON_BREAK'),
        notCheckedIn: n('NOT_STARTED'),
        onBreak: n('ON_BREAK'),
        checkedOut: n('CHECKED_OUT'),
        onLeave: n('ON_LEAVE'),
        offDay: n('OFF_DAY'),
        late: people.filter((p) => p.lateMinutes).length,
        absent: n('ABSENT'),
      },
      // §11.3: people paged inside the object.
      ...(() => {
        const shown = people.filter((p) => !stateFilter || p.state === stateFilter);
        const { page, pageSize } = pageArgs(req);
        return { people: shown.slice((page - 1) * pageSize, page * pageSize), total: shown.length, page, pageSize };
      })(),
    };
  });
  // §1 / §11.1 files: metadata and a short-lived download link of the evidence the screens show (mock: a drawn placeholder).
  const uploadDto = (u: MUpload) => ({
    id: u.id,
    purpose: u.purpose,
    mime: u.mime,
    sizeBytes: u.sizeBytes,
    sha256: u.sha256,
    fileName: u.fileName,
    status: u.status,
    ownerUserId: u.ownerUserId,
    parent: null,
    capturedAt: null,
    exif: null,
    flags: [] as string[],
    createdAt: u.createdAt,
    completedAt: u.completedAt,
  });
  // Phase 10 §8.1: uploads (PHASE9 §11.1 shapes). The PUT target is `mock://files/blob/<id>`; the web's uploader sends
  // that step to PUT /files/blob/:id below (mock only — the real link is a signed storage URL).
  server.on('GET', '/files/purposes', (req) => {
    caller(req, null);
    return MOCK_FILE_PURPOSES.map((p) => ({ ...p, allowedMime: [...p.allowedMime], parentTypes: [...p.parentTypes] }));
  });
  server.on('POST', '/files/presign-upload', (req) => {
    const c = caller(req, null);
    ownPerson(req, c);
    const b = body(req);
    const purpose = MOCK_FILE_PURPOSES.find((p) => p.key === b.purpose);
    if (!purpose || purpose.systemOnly) throw invalid('purpose', 'Not allowed', 'NOT_ALLOWED');
    const mime = str(b.mime);
    if (!purpose.allowedMime.includes(mime)) throw invalid('mime', 'Not allowed', 'NOT_ALLOWED', { allowed: purpose.allowedMime });
    const size = Number(b.sizeBytes);
    if (!Number.isInteger(size) || size < 1) throw invalid('sizeBytes', 'Required');
    if (size > purpose.maxBytes) throw invalid('sizeBytes', 'Too large', 'TOO_LARGE', { max: purpose.maxBytes });
    const sha = str(b.sha256);
    if (!/^[0-9a-f]{64}$/.test(sha)) throw invalid('sha256', 'Invalid');
    const list = (c.t.uploads ??= []);
    const resume = typeof b.fileId === 'string' ? list.find((u) => u.id === b.fileId) : undefined;
    if (resume && resume.ownerUserId !== c.userId) throw err('CONFLICT', 'This file id is already used by another file', 409, { reason: 'FILE_EXISTS' });
    const u: MUpload = resume ?? {
      id: typeof b.fileId === 'string' && b.fileId ? b.fileId : uuid(),
      purpose: purpose.key,
      mime,
      sizeBytes: size,
      sha256: sha,
      fileName: nstr(b.fileName),
      status: 'PENDING_UPLOAD',
      ownerUserId: c.userId,
      received: null,
      dataUrl: null,
      createdAt: nowIso(),
      completedAt: null,
    };
    if (!resume) {
      list.unshift(u);
      if (list.length > 300) list.length = 300;
    }
    save();
    return { fileId: u.id, method: 'PUT', url: `mock://files/blob/${u.id}`, headers: { 'Content-Type': mime }, expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), maxBytes: purpose.maxBytes, status: u.status };
  });
  server.on('PUT', '/files/blob/:id', (req) => {
    const c = caller(req, null);
    const u = (c.t.uploads ?? []).find((x) => x.id === req.params.id && x.ownerUserId === c.userId && x.status === 'PENDING_UPLOAD');
    if (!u) throw err('FORBIDDEN', 'Forbidden', 403);
    const b = body(req);
    u.received = Number(b.sizeBytes) || 0;
    u.dataUrl = typeof b.dataUrl === 'string' && b.dataUrl.startsWith('data:image/') && b.dataUrl.length <= 250_000 ? b.dataUrl : null;
    save();
    return null;
  });
  server.on('POST', '/files/:id/complete', (req) => {
    const c = caller(req, null);
    const u = (c.t.uploads ?? []).find((x) => x.id === req.params.id && x.ownerUserId === c.userId);
    if (!u) throw notFound('File');
    if (u.status === 'READY') return uploadDto(u);
    if (u.received === null) throw err('CONFLICT', 'The file has not been uploaded yet', 409, { reason: 'NOT_UPLOADED' });
    if (str(body(req).sha256) !== u.sha256 || u.received !== u.sizeBytes) {
      u.status = 'REJECTED';
      save();
      return uploadDto(u);
    }
    u.status = 'READY';
    u.completedAt = nowIso();
    save();
    return uploadDto(u);
  });
  const findFile = (c: Caller, id: string) => {
    // Web uploads: the uploader, or anyone of the organization once the file is on a record / submission (mock).
    const up = (c.t.uploads ?? []).find((u) => u.id === id);
    if (up) return uploadDto(up);
    for (const d of c.t.days)
      if (`selfie-${d.id}` === id && d.checkInAt && sees(c, d.userId, 'attView'))
        return {
          id,
          purpose: 'ATTENDANCE_SELFIE',
          mime: 'image/jpeg',
          sizeBytes: 182_000,
          sha256: hashHex(d.id),
          fileName: 'selfie.jpg',
          status: 'READY' as const,
          ownerUserId: d.userId,
          parent: { type: 'attendance_day', id: d.id },
          capturedAt: d.checkInAt,
          exif: null,
          flags: [],
          createdAt: d.checkInAt,
          completedAt: d.checkInAt,
        };
    // the files of a completed visit's purpose form (parent: its form submission)
    for (const v of c.t.visits) {
      if (v.status !== 'COMPLETED' || !sees(c, v.userId, 'visitView')) continue;
      const files = visitFormFiles(v.id);
      const which = id === files.shelf ? 'shelf' : id === files.sign ? 'sign' : null;
      if (which)
        return {
          id,
          purpose: 'FORM_FILE',
          mime: which === 'sign' ? 'image/png' : 'image/jpeg',
          sizeBytes: which === 'sign' ? 12_000 : 210_000,
          sha256: hashHex(id),
          fileName: which === 'sign' ? 'signature.png' : 'shelf.jpg',
          status: 'READY' as const,
          ownerUserId: v.userId,
          parent: { type: 'form_submission', id: visitFormSubmissionId(v.id) },
          capturedAt: v.checkOutAt,
          exif: null,
          flags: [],
          createdAt: v.checkOutAt ?? v.date,
          completedAt: v.checkOutAt ?? v.date,
        };
    }
    for (const v of c.t.visits)
      for (const e of v.evidence)
        if (e.id === id && sees(c, v.userId, 'visitView'))
          return {
            id,
            purpose: e.purpose,
            mime: e.mime,
            sizeBytes: e.sizeBytes,
            sha256: hashHex(e.id),
            fileName: e.fileName,
            status: e.status,
            ownerUserId: v.userId,
            parent: { type: 'visit', id: v.id },
            capturedAt: e.createdAt,
            exif: null,
            flags: [],
            createdAt: e.createdAt,
            completedAt: e.status === 'READY' ? e.createdAt : null,
          };
    for (const cl of c.t.claims)
      for (const it of cl.items)
        if (Array.from({ length: it.receipts }, (_, k) => `${it.id}-r${k}`).includes(id) && (cl.userId === c.userId || sees(c, cl.userId, 'claimView')))
          return {
            id,
            purpose: 'EXPENSE_RECEIPT',
            mime: 'image/jpeg',
            sizeBytes: 96_000,
            sha256: hashHex(id),
            fileName: 'receipt.jpg',
            status: 'READY' as const,
            ownerUserId: cl.userId,
            parent: { type: 'expense_item', id: it.id },
            capturedAt: null,
            exif: null,
            flags: [],
            createdAt: cl.submittedAt ?? it.date,
            completedAt: cl.submittedAt ?? it.date,
          };
    for (const x of c.t.exports)
      if (`export-${x.id}` === id && x.createdBy === c.userId)
        return {
          id,
          purpose: 'EXPORT',
          mime: 'text/csv',
          sizeBytes: 4_000,
          sha256: hashHex(id),
          fileName: `${x.kind.toLowerCase()}-export.csv`,
          status: 'READY' as const,
          ownerUserId: c.userId,
          parent: { type: 'export_job', id: x.id },
          capturedAt: null,
          exif: null,
          flags: [],
          createdAt: x.createdAt,
          completedAt: x.createdAt,
        };
    throw notFound('File');
  };
  server.on('GET', '/files/:id', (req) => findFile(caller(req, null), req.params.id));
  server.on('POST', '/files/:id/presign-download', (req) => {
    const f = findFile(caller(req, null), req.params.id);
    if (f.status !== 'READY') throw err('CONFLICT', 'The file is not ready yet', 409, { reason: 'NOT_READY' });
    const up = (c0: Caller) => (c0.t.uploads ?? []).find((u) => u.id === f.id && u.dataUrl);
    const stored = up(caller(req, null));
    if (stored?.dataUrl) return { url: stored.dataUrl, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() };
    const label = (f.fileName ?? f.purpose).replace(/[<>&]/g, '');
    const body =
      f.mime === 'text/csv'
        ? `data:text/csv;charset=utf-8,${encodeURIComponent('mock export\n')}`
        : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="100%" height="100%" fill="#e2e8f0"/><text x="50%" y="50%" text-anchor="middle" font-family="sans-serif" fill="#334155">${label}</text></svg>`)}`;
    return { url: body, expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() };
  });
  const dayDetail = (c: Caller, d: MDay) => {
    const visits = c.t.visits.filter((v) => v.userId === d.userId && v.date === d.date);
    return {
      day: dayDto(c, d),
      userId: d.userId,
      userName: userName(c.tenantId, d.userId) ?? '—',
      events: d.events.map((e) => ({
        id: e.id,
        kind: e.kind,
        at: e.at,
        serverAt: e.at,
        clientAt: e.clientAt,
        lat: e.lat,
        lng: e.lng,
        accuracyM: e.accuracyM,
        geofence: e.geofenceResult ? { result: e.geofenceResult, anchor: 'OFFICE', name: 'Office' } : null,
        source: e.source,
        actorUserId: e.actorId,
        data: {},
      })),
      corrections: c.t.corrections.filter((x) => x.userId === d.userId && x.date === d.date).map((x) => corrDto(c, x)),
      selfie: d.checkInAt
        ? {
            id: `selfie-${d.id}`,
            purpose: 'ATTENDANCE_SELFIE',
            mime: 'image/jpeg',
            sizeBytes: 182_000,
            sha256: hashHex(d.id),
            fileName: 'selfie.jpg',
            status: 'READY',
            ownerUserId: d.userId,
            parent: { type: 'attendance_day', id: d.id },
            capturedAt: d.checkInAt,
            exif: null,
            flags: [],
            createdAt: d.checkInAt,
            completedAt: d.checkInAt,
          }
        : null,
      visits: { planned: visits.filter((v) => v.source === 'PLANNED').length, completed: visits.filter((v) => v.status === 'COMPLETED').length, ...doneSplit(visits) },
    };
  };
  server.on('GET', '/admin/attendance/days/:id', (req) => {
    const c = need(req, 'attendance', 'attView');
    const d = c.t.days.find((x) => x.id === req.params.id);
    if (!d || !sees(c, d.userId, 'attView')) throw notFound('Attendance day');
    access(c, 'DAY_DETAIL', d.userId, d.date, d.date);
    save();
    return dayDetail(c, d);
  });
  /** §11.12: my own days on the web (every date, oldest first, with the shift for correction defaults). */
  server.on('GET', '/me/attendance', (req) => {
    const c = need(req, 'attendance', 'myAttendance');
    const from = qp(req, 'from');
    const to = qp(req, 'to');
    if (!isDate(from)) throw invalid('from', 'Required');
    if (!isDate(to) || to < from) throw invalid('to', 'Required');
    if (datesOf(from, to).length > 31) throw invalid('to', 'At most 31 days', 'RANGE', { max: 31 });
    const days = datesOf(from, to).map((date) => {
      const d = c.t.days.find((x) => x.userId === c.userId && x.date === date);
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      return {
        date,
        dayId: d?.id ?? null,
        statusCode: d?.statusCode ?? null,
        statusCodes: d?.statusCodes ?? [],
        checkInAt: d?.checkInAt ?? null,
        checkOutAt: d?.checkOutAt ?? null,
        workedMinutes: d?.workedMinutes ?? null,
        lateMinutes: d?.lateMinutes ?? null,
        flags: d?.flags ?? [],
        correctionPending: pendingCorr(c.t, c.userId, date),
        leaveTypeCode: d?.leaveTypeCode ?? null,
        leavePart: halfOf(c.t, c.userId, date),
        nonWorking: !d && weekday === 0 ? { kind: 'WEEKLY_OFF', label: null } : null,
        shift: weekday === 0 ? null : { code: 'GENERAL', start: '09:30', end: '18:30', graceMinutes: 15 },
        expectedStart: orgLocalToInstant(date, '09:30'),
        expectedEnd: orgLocalToInstant(date, '18:30'),
      };
    });
    return {
      userId: c.userId,
      from,
      to,
      days,
      totals: attendanceTotals(c.t, c.userId, c.t.days.filter((x) => x.userId === c.userId && x.date >= from && x.date <= to)),
    };
  });
  server.on('GET', '/me/attendance/days/:id', (req) => {
    const c = need(req, 'attendance', 'myAttendance');
    const d = c.t.days.find((x) => x.id === req.params.id);
    if (!d || d.userId !== c.userId) throw notFound('Attendance day');
    access(c, 'DAY_DETAIL', d.userId, d.date, d.date);
    save();
    return dayDetail(c, d);
  });
  // §11.3 ExportJobView (synchronous: DONE at once; download through /files/:fileId/presign-download).
  const exportView = (job: { id: string; kind: string; status: string; format: string; rowCount: number; createdAt: string }) => ({
    id: job.id,
    kind: job.kind,
    status: job.status,
    rowCount: job.rowCount,
    fileId: `export-${job.id}`,
    fileName: `${job.kind.toLowerCase()}-${dayOf(job.createdAt)}.${job.format.toLowerCase()}`,
    createdAt: job.createdAt,
    finishedAt: job.createdAt,
  });
  const exportJob = (c: Caller, kind: string, format: string, rowCount: number) => {
    const job = { id: uuid(), kind, status: 'DONE', format, rowCount, claimCount: 0, createdBy: c.userId, createdAt: nowIso() };
    c.t.exports.unshift(job);
    return exportView(job);
  };
  server.on('POST', '/admin/attendance/exports', (req) => {
    const c = need(req, 'attendance', 'attView');
    const b = body(req);
    if (!isDate(b.from)) throw invalid('from', 'Required');
    if (!isDate(b.to) || b.to < b.from) throw invalid('to', 'Required');
    // §11.3: CSV only (XLSX → GAPS), at most 62 days.
    const format = b.format === undefined ? 'CSV' : String(b.format);
    if (format !== 'CSV') throw invalid('format', 'CSV only', 'NOT_ALLOWED');
    if (datesOf(b.from as string, b.to as string).length > 62) throw invalid('to', 'At most 62 days', 'RANGE', { max: 62 });
    const ok = inScope(c, 'attView');
    const rows = c.t.days.filter((d) => ok(d.userId) && d.date >= (b.from as string) && d.date <= (b.to as string)).length;
    audit(c, 'attendance.export', 'attendance', null, null, { from: b.from, to: b.to, format: b.format });
    const job = exportJob(c, 'ATTENDANCE', format, rows);
    save();
    return job;
  });
  const corrDto = (c: Caller, x: MCorr) => ({
    id: x.id,
    userId: x.userId,
    userName: userName(c.tenantId, x.userId),
    date: x.date,
    dayId: c.t.days.find((d) => d.userId === x.userId && d.date === x.date)?.id ?? null,
    kind: x.kind,
    requested: { checkInAt: x.requestedIn, checkOutAt: x.requestedOut, workTypeCode: x.workTypeCode },
    original: x.original,
    reasonCode: x.reasonCode,
    reasonLabels: masterLabels(c.tenantId, 'attendance_correction_reason', x.reasonCode) ?? { en: x.reasonCode },
    remark: x.remark,
    evidenceFileIds: [],
    status: x.status,
    statusLabels: REQ_STATES[x.status] ?? { en: x.status },
    approvalRequestId: null,
    requestedBy: x.filedBy ?? x.userId,
    requestedByName: userName(c.tenantId, x.filedBy ?? x.userId),
    decidedBy: x.decidedBy,
    decidedByName: userName(c.tenantId, x.decidedBy),
    decidedAt: x.decidedAt,
    decisionComment: x.decisionComment,
    version: x.version,
    createdAt: x.createdAt,
  });
  server.on('GET', '/admin/attendance/corrections', (req) => {
    const c = need(req, 'attendance', 'corrList', 'corrRequest');
    // P11-B212: with att.correction.request alone only the own requests, and the id of anybody else is refused
    const other = qp(req, 'userId');
    if (!has(c, 'corrList') && other && other !== c.userId) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: PERMS9.corrList[0], anyOf: PERMS9.corrList });
    const ok = has(c, 'corrList') ? inScope(c, 'corrList') : (id: string) => id === c.userId;
    const f = (k: string) => qp(req, k);
    const rows = c.t.corrections
      .filter(
        (x) => ok(x.userId) && (!f('status') || x.status === f('status')) && (!f('userId') || x.userId === f('userId')) && (!f('from') || x.date >= f('from')!) && (!f('to') || x.date <= f('to')!),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((x) => corrDto(c, x));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('POST', '/admin/attendance/corrections', (req) => {
    const c = need(req, 'attendance', 'corrRequest', 'corrApprove');
    const b = body(req);
    // §11.12 (H5): on behalf of a person in my approve scope; without userId it is my own (needs the request key).
    const onBehalf = typeof b.userId === 'string' && b.userId !== c.userId ? b.userId : null;
    if (onBehalf && !sees(c, onBehalf, 'corrApprove')) throw notFound('Employee');
    if (!onBehalf && !has(c, 'corrRequest')) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: 'att.correction.request' });
    const subject = onBehalf ?? c.userId;
    const date = b.date;
    if (!isDate(date)) throw invalid('date', 'Required');
    if (date > today()) throw invalid('date', 'A future day cannot be corrected', 'FUTURE_DAY');
    if (date < addDays(today(), -POLICY.correctionWindowDays)) throw invalid('date', 'Too old', 'OUTSIDE_WINDOW', { days: POLICY.correctionWindowDays });
    const kind = String(b.kind);
    if (!['MISSED_CHECK_IN', 'MISSED_CHECK_OUT', 'WRONG_TIME', 'MARK_PRESENT', 'WORK_TYPE'].includes(kind)) throw invalid('kind', 'Unknown kind');
    const reasonCode = str(b.reasonCode);
    if (!reasonCode) throw invalid('reasonCode', 'Required');
    if (reasonCode === 'OTHER' && !nstr(b.remark)) throw invalid('remark', 'Required', 'REMARK_REQUIRED');
    if (pendingCorr(c.t, subject, date)) throw err('CONFLICT', 'A correction for this day is already waiting', 409, { reason: 'CORRECTION_PENDING' });
    const day = c.t.days.find((d) => d.userId === subject && d.date === date);
    const x: MCorr = {
      id: uuid(),
      userId: subject,
      filedBy: c.userId,
      date,
      kind,
      requestedIn: nstr(b.requestedCheckInAt),
      requestedOut: nstr(b.requestedCheckOutAt),
      workTypeCode: nstr(b.workTypeCode),
      reasonCode,
      remark: nstr(b.remark),
      status: 'PENDING',
      decidedBy: null,
      decidedAt: null,
      decisionComment: null,
      original: { checkInAt: day?.checkInAt ?? null, checkOutAt: day?.checkOutAt ?? null, workTypeCode: day?.workTypeCode ?? null, statusCode: day?.statusCode ?? null },
      version: 1,
      createdAt: nowIso(),
    };
    c.t.corrections.push(x);
    audit(c, 'attendance.correction.request', 'attendance_correction', x.id, x.remark, onBehalf ? { onBehalfOf: onBehalf } : undefined);
    const boss = managerOf(c.tenantId, subject);
    if (boss) notify(c.tenantId, c.t, boss, 'approval.requested', { title: `Attendance correction ${date}`, requester: c.name ?? '—' }, {});
    save();
    return corrDto(c, x);
  });
  server.on('POST', '/admin/attendance/corrections/:id/decision', (req) => {
    const c = need(req, 'attendance', 'corrApprove');
    const x = c.t.corrections.find((y) => y.id === req.params.id);
    if (!x || !sees(c, x.userId, 'corrApprove')) throw notFound('Correction');
    // §11.12: the filer of an on-behalf correction can never decide it either.
    if (x.userId === c.userId || x.filedBy === c.userId) throw selfForbidden();
    const b = body(req);
    checkVersion(b, x.version);
    if (x.status !== 'PENDING') throw err('CONFLICT', 'Already decided', 409, { reason: 'ALREADY_DECIDED' });
    const decision = String(b.decision);
    if (!['APPROVE', 'REJECT'].includes(decision)) throw invalid('decision', 'APPROVE or REJECT');
    if (decision === 'REJECT' && !nstr(b.comment)) throw invalid('comment', 'Required', 'REQUIRED');
    x.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    x.decidedBy = c.userId;
    x.decidedAt = nowIso();
    x.decisionComment = nstr(b.comment);
    x.version++;
    if (decision === 'APPROVE') {
      let d = c.t.days.find((y) => y.userId === x.userId && y.date === x.date);
      if (!d) {
        d = {
          id: uuid(),
          userId: x.userId,
          date: x.date,
          statusCode: 'PRESENT',
          statusCodes: [],
          workTypeCode: x.workTypeCode ?? 'FIELD',
          checkInAt: null,
          checkOutAt: null,
          lateMinutes: null,
          earlyExitMinutes: null,
          workedMinutes: null,
          flags: [],
          source: 'CORRECTION',
          leaveTypeCode: null,
          lat: BASE.lat,
          lng: BASE.lng,
          events: [],
        };
        c.t.days.push(d);
      }
      if (x.requestedIn) d.checkInAt = x.requestedIn;
      if (x.requestedOut) d.checkOutAt = x.requestedOut;
      if (x.workTypeCode) d.workTypeCode = x.workTypeCode;
      if (d.checkInAt && d.checkOutAt) d.workedMinutes = Math.round((Date.parse(d.checkOutAt) - Date.parse(d.checkInAt)) / 60_000);
      const late = d.checkInAt ? minutesOf(d.checkInAt) - POLICY.shiftStart : 0;
      d.lateMinutes = late > POLICY.lateGraceMin ? late : null;
      if (!d.flags.includes('CORRECTED')) d.flags.push('CORRECTED');
      computeStatus(d);
      d.events.push({ id: uuid(), kind: 'CORRECTION_APPLIED', at: nowIso(), clientAt: null, lat: null, lng: null, accuracyM: null, geofenceResult: null, source: 'CORRECTION', actorId: c.userId });
    }
    notify(c.tenantId, c.t, x.userId, 'attendance.correction_decided', { decision: x.status.toLowerCase(), date: x.date }, { date: x.date });
    audit(c, `attendance.correction.${decision.toLowerCase()}`, 'attendance_correction', x.id, x.decisionComment);
    save();
    return corrDto(c, x);
  });

  /* ---------- §4 leave ---------- */
  const balanceOf = (c: Caller, userId: string, typeCode: string, year: number) => {
    const rows = c.t.ledger.filter((l) => l.userId === userId && l.typeCode === typeCode && l.year === year);
    const sumOf = (k: string) => round2(rows.filter((l) => l.kind === k).reduce((s, l) => s + l.amount, 0));
    const accrued = sumOf('ACCRUAL');
    const used = -sumOf('USE') - sumOf('RESTORE');
    const pending = round2(sumOf('PENDING_HOLD') - sumOf('PENDING_RELEASE'));
    const adjusted = sumOf('ADJUST');
    const opening = sumOf('CARRY_FORWARD');
    return {
      userId,
      userName: userName(c.tenantId, userId),
      typeCode,
      typeLabels: masterLabels(c.tenantId, 'leave_type', typeCode),
      year,
      yearStartMonth: LEAVE_YEAR_START_MONTH,
      opening,
      accrued,
      used: round2(used),
      pending,
      adjusted,
      available: round2(opening + accrued + adjusted - used - pending),
      version: rows.length + 1,
    };
  };
  /**
   * §13.L1 (server leave-expected.ts, simplified to the first leave year of a request): for the next calendar leave
   * year, the monthly accrual up to the month of the first day (up to `maxPerYear`) and the carry-forward of what is
   * left now (up to `carryForwardMax`, only a carried type) count until posted. Nothing posts by itself → notOpened.
   */
  const expectedOf = (c: Caller, userId: string, typeCode: string, fromDate: string, requested: number) => {
    const year = Number(fromDate.slice(0, 4));
    const current = Number(today().slice(0, 4));
    const posted = balanceOf(c, userId, typeCode, year);
    const md = (mockMasterValues(c.tenantId, 'leave_type').find((v) => v.code === typeCode)?.metadata ?? {}) as Record<string, unknown>;
    let accrual = 0;
    let carryForward = 0;
    if (year === current + 1) {
      const perMonth = Number(md.accrualPerMonth ?? 0);
      const cap = typeof md.maxPerYear === 'number' ? md.maxPerYear : Infinity;
      if (perMonth > 0) accrual = round2(Math.max(0, Math.min(perMonth * Number(fromDate.slice(5, 7)), cap - posted.accrued)));
      if (md.carryForward === true) {
        const left = balanceOf(c, userId, typeCode, current).available;
        const max = typeof md.carryForwardMax === 'number' ? md.carryForwardMax : Infinity;
        carryForward = round2(Math.max(0, Math.min(left, max)));
      }
    }
    const expected = accrual + carryForward > 0;
    const part = { year, requested, posted: posted.available, accrual, carryForward, available: round2(posted.available + accrual + carryForward) };
    return { part, expected, notOpened: year > current && !expected };
  };
  /**
   * §13.L1 (server 29dd712 `expectedAnswer`): one part per leave year of the request (the sample's leave year is the
   * calendar year). `parts` when the request has days in more than one year, or when the first year counts days not
   * posted yet; `available` / `afterApproval` / `expected` are about the first year only. `short`: the first year whose
   * available is below its requested days.
   */
  const answerOf = (c: Caller, userId: string, typeCode: string, span: { fromDate: string; toDate: string; fromHalf: MLeave['fromHalf']; toHalf: MLeave['toHalf'] }) => {
    const byYear = new Map<number, { first: string; days: number }>();
    for (const d of leaveDayList(span)) {
      if (d.amount <= 0) continue;
      const y = Number(d.date.slice(0, 4));
      const e = byYear.get(y) ?? { first: d.date, days: 0 };
      e.days += d.amount;
      byYear.set(y, e);
    }
    const list = [...byYear.entries()].sort(([a], [b]) => a - b).map(([, e]) => expectedOf(c, userId, typeCode, e.first, round2(e.days)));
    if (!list.length) list.push(expectedOf(c, userId, typeCode, span.fromDate, 0));
    const first = list[0]!;
    const answer = first.expected || list.length > 1 ? { ...(first.expected ? { expected: true as const } : {}), parts: list.map((x) => x.part) } : {};
    return { first, list, answer, short: list.find((x) => x.part.available < x.part.requested) ?? null };
  };
  // Server leave-rules `leaveDays` (P11-W4): only an afternoon start (fromHalf SECOND) or a morning end (toHalf FIRST)
  // makes a day half; on a one-day request either does.
  const workingDays = (c: Caller, userId: string, from: string, to: string, fromHalf: string | null, toHalf: string | null) => {
    void c;
    void userId;
    return leaveDayList({ fromDate: from, toDate: to, fromHalf: fromHalf as MLeave['fromHalf'], toHalf: toHalf as MLeave['toHalf'] }).reduce((a, d) => a + d.amount, 0);
  };
  /** A pending request's balance (the hold already taken off), with the days of §13.L1 still to be posted. */
  const pendingBalance = (c: Caller, x: MLeave, posted: number) => {
    const ex = answerOf(c, x.userId, x.typeCode, x);
    const available = ex.first.expected ? ex.first.part.available : posted;
    return { available, afterApproval: round2(available), ...ex.answer };
  };
  const leaveDto = (c: Caller, x: MLeave) => {
    const bal = balanceOf(c, x.userId, x.typeCode, Number(x.fromDate.slice(0, 4)));
    const planned = c.t.visits.filter((v) => v.userId === x.userId && v.date >= x.fromDate && v.date <= x.toDate && v.status === 'OPEN').length;
    return {
      id: x.id,
      userId: x.userId,
      userName: userName(c.tenantId, x.userId),
      typeCode: x.typeCode,
      typeLabels: masterLabels(c.tenantId, 'leave_type', x.typeCode),
      fromDate: x.fromDate,
      toDate: x.toDate,
      fromHalf: x.fromHalf,
      toHalf: x.toHalf,
      days: x.days,
      status: x.status,
      statusLabels: REQ_STATES[x.status] ?? { en: x.status },
      reason: x.reason,
      documentFileId: null,
      approvalRequestId: null,
      decidedBy: x.decidedBy,
      decidedByName: userName(c.tenantId, x.decidedBy),
      decidedAt: x.decidedAt,
      decisionComment: x.decisionComment,
      balance: x.status === 'PENDING' ? pendingBalance(c, x, bal.available) : { available: bal.available, afterApproval: bal.available },
      impact: { plannedVisits: planned, replanningEventId: null },
      version: x.version,
      createdAt: x.createdAt,
      // §11.12 (UI M15): what the caller may do; the mock routes nothing to the inbox.
      actions:
        x.status === 'PENDING' && x.userId !== c.userId && has(c, 'leaveApprove') && inScope(c, 'leaveApprove')(x.userId)
          ? [
              { action: 'APPROVE', via: 'DIRECT', reasonRequired: false },
              { action: 'REJECT', via: 'DIRECT', reasonRequired: true },
            ]
          : [],
    };
  };
  server.on('GET', '/admin/leave/requests', (req) => {
    const c = need(req, 'attendance', 'leaveApprove', 'attView', 'leaveRequest');
    const mine = qbool(req, 'mine') || !(has(c, 'leaveApprove') || has(c, 'attView'));
    const ok = mine ? (id: string) => id === c.userId : inScope(c, 'leaveApprove', 'attView');
    const f = (k: string) => qp(req, k);
    const rows = c.t.leaves
      .filter(
        (x) =>
          ok(x.userId) &&
          (!f('status') || x.status === f('status')) &&
          (!f('userId') || x.userId === f('userId')) &&
          (!f('typeCode') || x.typeCode === f('typeCode')) &&
          (!f('from') || x.toDate >= f('from')!) &&
          (!f('to') || x.fromDate <= f('to')!),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((x) => leaveDto(c, x));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  /**
   * §13.B7a-3: my own leave on the web (server `MyLeaveController`): the balances of the current leave year (one row per
   * active type), my requests (12 months back plus every pending one), the active types and the leave policy.
   */
  server.on('GET', '/me/leave', (req) => {
    const c = need(req, 'attendance', 'leaveRequest', 'myAttendance');
    const year = Number(today().slice(0, 4));
    const types = mockMasterValues(c.tenantId, 'leave_type').filter((v) => v.active);
    const since = addDays(today(), -366);
    const requests = c.t.leaves
      .filter((x) => x.userId === c.userId && (x.toDate >= since || x.status === 'PENDING'))
      .sort((a, b) => b.fromDate.localeCompare(a.fromDate))
      .slice(0, 200)
      .map((x) => leaveDto(c, x));
    const meta = (v: (typeof types)[number]) => (v.metadata ?? {}) as Record<string, unknown>;
    return {
      year,
      balances: types.map((v) => balanceOf(c, c.userId, v.code, year)),
      requests,
      types: types.map((v) => ({
        code: v.code,
        labels: v.labels,
        halfDayAllowed: meta(v).halfDayAllowed !== false,
        documentAfterDays: typeof meta(v).documentAfterDays === 'number' ? (meta(v).documentAfterDays as number) : null,
        allowNegative: meta(v).allowNegative === true,
        paid: meta(v).paid !== false,
      })),
      policy: { allowNegative: false, backdateDays: POLICY.backdateDays, yearStartMonth: LEAVE_YEAR_START_MONTH },
    };
  });
  /** §11.12: what my request would cost (same rules as the request). */
  server.on('GET', '/admin/leave/preview', (req) => {
    const c = need(req, 'attendance', 'leaveRequest');
    const typeCode = qp(req, 'typeCode');
    const fromDate = qp(req, 'fromDate');
    const toDate = qp(req, 'toDate');
    if (!typeCode) throw invalid('typeCode', 'Required');
    if (!isDate(fromDate)) throw invalid('fromDate', 'Required');
    if (!isDate(toDate) || toDate < fromDate) throw invalid('toDate', 'Must be on or after the start', 'BEFORE_START');
    const fromHalf = qp(req, 'fromHalf') ?? null;
    const toHalf = qp(req, 'toHalf') ?? null;
    const days = workingDays(c, c.userId, fromDate, toDate, fromHalf, toHalf);
    const ex = answerOf(c, c.userId, typeCode, { fromDate, toDate, fromHalf: fromHalf as MLeave['fromHalf'], toHalf: toHalf as MLeave['toHalf'] });
    const bal = { available: ex.first.part.available };
    const overlap = c.t.leaves.find((x) => x.userId === c.userId && ['PENDING', 'APPROVED'].includes(x.status) && x.fromDate <= toDate && x.toDate >= fromDate);
    return {
      days,
      dayList: leaveDayList({ fromDate, toDate, fromHalf: fromHalf as MLeave['fromHalf'], toHalf: toHalf as MLeave['toHalf'] }),
      available: bal.available,
      afterApproval: round2(bal.available - ex.first.part.requested),
      plannedVisits: c.t.visits.filter((v) => v.userId === c.userId && v.date >= fromDate && v.date <= toDate && v.status === 'OPEN').length,
      documentRequired: false,
      overlapping: overlap?.id ?? null,
      ...ex.answer,
    };
  });
  server.on('POST', '/admin/leave/requests', (req) => {
    const c = need(req, 'attendance', 'leaveRequest');
    const b = body(req);
    const typeCode = str(b.typeCode);
    const types = mockMasterValues(c.tenantId, 'leave_type').filter((v) => v.active);
    const type = types.find((v) => v.code === typeCode);
    if (!type) throw invalid('typeCode', 'Unknown leave type');
    if (!isDate(b.fromDate)) throw invalid('fromDate', 'Required');
    if (!isDate(b.toDate)) throw invalid('toDate', 'Required');
    if (b.toDate < b.fromDate) throw invalid('toDate', 'Ends before it starts', 'BEFORE_START');
    // §11.4: at most 92 days in one request.
    if (datesOf(b.fromDate as string, b.toDate as string).length > 92) throw invalid('toDate', 'At most 92 days', 'OUT_OF_RANGE', { max: 92 });
    if (b.fromDate < addDays(today(), -POLICY.backdateDays)) throw invalid('fromDate', 'Too far back', 'OUTSIDE_WINDOW', { backdateDays: POLICY.backdateDays });
    const reason = str(b.reason);
    if (!reason) throw invalid('reason', 'Required');
    const fromHalf = (nstr(b.fromHalf) as MLeave['fromHalf']) ?? null;
    const toHalf = (nstr(b.toHalf) as MLeave['toHalf']) ?? null;
    if ((fromHalf || toHalf) && type.metadata.halfDayAllowed === false) throw invalid('fromHalf', 'Half days are not allowed for this type', 'HALF_DAY_NOT_ALLOWED');
    const days = workingDays(c, c.userId, b.fromDate as string, b.toDate as string, fromHalf, toHalf);
    if (!days) throw invalid('toDate', 'No working days in this range', 'NO_WORKING_DAYS');
    // Server (beatplan_back 3480b87): a day may hold a morning half and an afternoon half of two requests, never the same
    // half twice; the first clash (oldest request first) is named with its date and part.
    const span = { fromDate: b.fromDate as string, toDate: b.toDate as string, fromHalf, toHalf };
    const mine = new Map(leaveDayList(span).map((d) => [d.date, leaveHalvesOn(span, d.date, d.amount)]));
    let clash: { id: string; date: string; part: 'FULL' | 'MORNING' | 'AFTERNOON' } | null = null;
    for (const x of c.t.leaves
      .filter((o) => o.userId === c.userId && ['PENDING', 'APPROVED'].includes(o.status) && o.fromDate <= span.toDate && o.toDate >= span.fromDate)
      .sort((a, z) => a.createdAt.localeCompare(z.createdAt) || a.id.localeCompare(z.id))) {
      for (const o of leaveDayList(x)) {
        const m = mine.get(o.date);
        if (!m || o.amount <= 0) continue;
        const theirs = leaveHalvesOn(x, o.date, o.amount);
        const morning = m.morning && theirs.morning;
        const afternoon = m.afternoon && theirs.afternoon;
        if (morning || afternoon) {
          clash = { id: x.id, date: o.date, part: morning && afternoon ? 'FULL' : morning ? 'MORNING' : 'AFTERNOON' };
          break;
        }
      }
      if (clash) break;
    }
    if (clash)
      throw err(
        'CONFLICT',
        clash.part === 'FULL' ? 'You already have leave on these days' : `You already have leave for the ${clash.part === 'MORNING' ? 'morning' : 'afternoon'} of ${clash.date}`,
        409,
        { reason: 'OVERLAPPING_LEAVE', requestId: clash.id, date: clash.date, part: clash.part },
      );
    const year = Number((b.fromDate as string).slice(0, 4));
    const ex = answerOf(c, c.userId, typeCode, span);
    if (type.metadata.allowNegative !== true && typeCode !== 'UNPAID' && ex.short)
      throw err('INSUFFICIENT_BALANCE', 'Not enough leave balance', 409, {
        available: ex.short.part.available,
        requested: ex.short.part.requested,
        year: ex.short.part.year,
        yearStartMonth: LEAVE_YEAR_START_MONTH,
        typeCode,
        ...ex.answer,
        ...(ex.short.notOpened ? { reason: 'YEAR_NOT_OPENED' } : {}),
      });
    const x: MLeave = {
      id: uuid(),
      userId: c.userId,
      typeCode,
      fromDate: b.fromDate as string,
      toDate: b.toDate as string,
      fromHalf,
      toHalf,
      days,
      status: 'PENDING',
      reason,
      decidedBy: null,
      decidedAt: null,
      decisionComment: null,
      version: 1,
      createdAt: nowIso(),
    };
    c.t.leaves.push(x);
    ledger(c.t, c.userId, typeCode, year, 'PENDING_HOLD', days, null, c.userId, x.id);
    audit(c, 'leave.request.create', 'leave_request', x.id, reason);
    const boss = managerOf(c.tenantId, c.userId);
    if (boss) notify(c.tenantId, c.t, boss, 'leave.requested', { employeeName: c.name ?? '—', fromDate: x.fromDate, toDate: x.toDate, days: String(days) }, { id: x.id });
    save();
    return leaveDto(c, x);
  });
  server.on('POST', '/admin/leave/requests/:id/decision', (req) => {
    const c = need(req, 'attendance', 'leaveApprove');
    const x = c.t.leaves.find((y) => y.id === req.params.id);
    if (!x || !sees(c, x.userId, 'leaveApprove')) throw notFound('Leave request');
    if (x.userId === c.userId) throw selfForbidden();
    const b = body(req);
    checkVersion(b, x.version);
    if (x.status !== 'PENDING') throw err('CONFLICT', 'Already decided', 409, { reason: 'ALREADY_DECIDED' });
    const decision = String(b.decision);
    if (!['APPROVE', 'REJECT'].includes(decision)) throw invalid('decision', 'APPROVE or REJECT');
    if (decision === 'REJECT' && !nstr(b.comment)) throw invalid('comment', 'Required', 'REQUIRED');
    const year = Number(x.fromDate.slice(0, 4));
    ledger(c.t, x.userId, x.typeCode, year, 'PENDING_RELEASE', x.days, null, c.userId, x.id);
    if (decision === 'APPROVE') {
      ledger(c.t, x.userId, x.typeCode, year, 'USE', -x.days, null, c.userId, x.id);
      for (const d of datesOf(x.fromDate, x.toDate)) {
        if (isoDow(d) === 7) continue;
        const day = c.t.days.find((y) => y.userId === x.userId && y.date === d);
        if (day && !day.checkInAt) Object.assign(day, { statusCode: 'LEAVE', statusCodes: ['LEAVE'], leaveTypeCode: x.typeCode, source: 'LEAVE' });
        // Server (8251ad2, leave after the work): a worked day keeps its work; the leave is a second status code.
        else if (day) computeStatus(day, { kind: 'LEAVE', half: leaveAmountOn(x, d) < 1 });
        else if (d <= today())
          c.t.days.push({
            id: uuid(),
            userId: x.userId,
            date: d,
            statusCode: 'LEAVE',
            statusCodes: ['LEAVE'],
            workTypeCode: null,
            checkInAt: null,
            checkOutAt: null,
            lateMinutes: null,
            earlyExitMinutes: null,
            workedMinutes: null,
            flags: [],
            source: 'LEAVE',
            leaveTypeCode: x.typeCode,
            lat: BASE.lat,
            lng: BASE.lng,
            events: [],
          });
      }
    }
    x.status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    x.decidedBy = c.userId;
    x.decidedAt = nowIso();
    x.decisionComment = nstr(b.comment);
    x.version++;
    notify(
      c.tenantId,
      c.t,
      x.userId,
      'leave.decided',
      {
        leaveType: masterLabels(c.tenantId, 'leave_type', x.typeCode).en || x.typeCode,
        period: x.fromDate === x.toDate ? x.fromDate : `${x.fromDate} – ${x.toDate}`,
        from: x.fromDate,
        to: x.toDate,
        status: REQ_STATES[x.status]?.en ?? x.status,
        comment: x.decisionComment ?? '',
      },
      { id: x.id },
    );
    audit(c, `leave.request.${decision.toLowerCase()}`, 'leave_request', x.id, x.decisionComment);
    save();
    return leaveDto(c, x);
  });
  server.on('POST', '/admin/leave/requests/:id/cancel', (req) => {
    const c = need(req, 'attendance', 'leaveRequest', 'leaveApprove');
    const x = c.t.leaves.find((y) => y.id === req.params.id);
    if (!x || (x.userId !== c.userId && !sees(c, x.userId, 'leaveApprove'))) throw notFound('Leave request');
    const b = body(req);
    checkVersion(b, x.version);
    if (!['PENDING', 'APPROVED'].includes(x.status)) throw err('CONFLICT', 'This request cannot be cancelled', 409, { reason: 'NOT_CANCELLABLE' });
    if (x.status === 'APPROVED' && x.fromDate <= today() && !has(c, 'leaveApprove')) throw err('FORBIDDEN', 'Leave that has started is cancelled by an approver', 403, { reason: 'LEAVE_STARTED' });
    const year = Number(x.fromDate.slice(0, 4));
    if (x.status === 'PENDING') ledger(c.t, x.userId, x.typeCode, year, 'PENDING_RELEASE', x.days, null, c.userId, x.id);
    else ledger(c.t, x.userId, x.typeCode, year, 'RESTORE', x.days, null, c.userId, x.id);
    x.status = 'CANCELLED';
    x.decisionComment = nstr(b.comment);
    x.version++;
    audit(c, 'leave.request.cancel', 'leave_request', x.id, x.decisionComment);
    save();
    return leaveDto(c, x);
  });
  server.on('GET', '/admin/leave/balances', (req) => {
    const c = need(req, 'attendance', 'leaveBalanceView');
    const ok = inScope(c, 'leaveBalanceView');
    const year = Number(qp(req, 'year') ?? today().slice(0, 4));
    const types = masterCodes(c.tenantId, 'leave_type', ['CASUAL']).filter((x) => !qp(req, 'typeCode') || x === qp(req, 'typeCode'));
    const people = fieldUsers(c.tenantId).filter((u) => ok(u.id) && (!qp(req, 'userId') || u.id === qp(req, 'userId')));
    const rows = people.flatMap((u) => types.map((tc) => balanceOf(c, u.id, tc, year)));
    const { page, pageSize } = pageArgs(req, 500);
    return mockPage(rows, page, pageSize);
  });
  server.on('POST', '/admin/leave/balances/adjust', (req) => {
    const c = need(req, 'attendance', 'leaveBalanceManage');
    const b = body(req);
    const userId = str(b.userId);
    if (!userId || !sees(c, userId, 'leaveBalanceManage')) throw invalid('userId', 'Not in your scope');
    const typeCode = str(b.typeCode);
    if (!masterCodes(c.tenantId, 'leave_type', []).includes(typeCode)) throw invalid('typeCode', 'Unknown leave type');
    const delta = Number(b.delta);
    if (!Number.isFinite(delta) || delta === 0) throw invalid('delta', 'Give a number other than 0');
    const reason = str(b.reason);
    if (!reason) throw invalid('reason', 'Required');
    const year = Number(b.year);
    // §11.12 (UI M3): an adjustment never takes the balance below zero.
    const before = balanceOf(c, userId, typeCode, year).available;
    const meta = (mockMasterValues(c.tenantId, 'leave_type').find((v) => v.code === typeCode)?.metadata ?? {}) as Record<string, unknown>;
    if (before + delta < 0 && meta.allowNegative !== true) throw err('INSUFFICIENT_BALANCE', 'Not enough leave balance', 400, { available: before, requested: -delta });
    ledger(c.t, userId, typeCode, year, 'ADJUST', delta, reason, c.userId, null);
    audit(c, 'leave.balance.adjust', 'leave_balance', `${userId}/${typeCode}/${year}`, reason, { delta });
    save();
    return balanceOf(c, userId, typeCode, year);
  });
  server.on('GET', '/admin/leave/ledger', (req) => {
    const c = need(req, 'attendance', 'leaveBalanceView');
    const userId = qp(req, 'userId');
    if (!userId || !sees(c, userId, 'leaveBalanceView')) throw notFound('Employee');
    return (
      c.t.ledger
        .filter((l) => l.userId === userId && (!qp(req, 'typeCode') || l.typeCode === qp(req, 'typeCode')) && (!qp(req, 'year') || l.year === Number(qp(req, 'year'))))
        // §11.4 LeaveLedgerEntry, newest first (≤ 1000).
        .map((l) => ({
          id: l.id,
          userId: l.userId,
          typeCode: l.typeCode,
          year: l.year,
          kind: l.kind,
          amount: l.amount,
          periodKey: l.kind === 'ACCRUAL' ? l.at.slice(0, 7) : null,
          reason: l.reason,
          requestId: l.requestId,
          actorUserId: l.actorId,
          actorName: userName(c.tenantId, l.actorId),
          createdAt: l.at,
        }))
        .reverse()
        .slice(0, 1000)
    );
  });
  server.on('GET', '/admin/leave/calendar', (req) => {
    const c = need(req, 'attendance', 'leaveApprove', 'attView');
    const from = qp(req, 'from');
    const to = qp(req, 'to');
    if (!isDate(from) || !isDate(to) || to < from) throw invalid('from', 'Give a range');
    if (datesOf(from, to).length > 62) throw invalid('to', 'At most 62 days', 'RANGE', { max: 62 });
    const ok = inScope(c, 'leaveApprove', 'attView');
    const by = new Map<string, { date: string; typeCode: string; half: string | null; amount: number; status: string; requestId: string }[]>();
    for (const x of c.t.leaves) {
      if (!ok(x.userId) || !['PENDING', 'APPROVED'].includes(x.status) || x.toDate < from || x.fromDate > to) continue;
      for (const d of datesOf(x.fromDate, x.toDate))
        if (d >= from && d <= to && isoDow(d) !== 7) {
          // Server leave-admin calendar: a half day is SECOND (afternoon) when it is the afternoon start, else FIRST.
          const amount = leaveAmountOn(x, d);
          const half = amount < 1 ? (d === x.fromDate && x.fromHalf === 'SECOND' ? 'SECOND' : 'FIRST') : null;
          (by.get(x.userId) ?? by.set(x.userId, []).get(x.userId)!).push({ date: d, typeCode: x.typeCode, half, amount, status: x.status, requestId: x.id });
        }
    }
    return [...by.entries()].map(([userId, days]) => ({ userId, userName: userName(c.tenantId, userId) ?? '—', days }));
  });

  /* ---------- §5 tracking ---------- */
  /** A day's samples (derived: from check-in to check-out / now, every interval, through the day's visits). */
  const trackOf = (c: Caller, d: MDay) => {
    if (!d.checkInAt) return [];
    const end = d.checkOutAt ? Date.parse(d.checkOutAt) : Math.min(Date.parse(nowIso()), Date.parse(at(d.date, 23 * 60 + 59)));
    const stops = c.t.visits.filter((v) => v.userId === d.userId && v.date === d.date && v.checkInAt && v.lat !== null).sort((a, b) => a.sequence - b.sequence);
    const pts: { t: string; lat: number; lng: number; acc: number; mock: boolean }[] = [];
    const rng = createRng(hashString(d.id));
    let pos = { lat: d.lat, lng: d.lng };
    for (let ts = Date.parse(d.checkInAt); ts <= end; ts += POLICY.gpsIntervalMin * 60_000) {
      const target = stops.find((v) => Date.parse(v.checkInAt!) >= ts) ?? null;
      if (target) pos = { lat: pos.lat + (target.lat! - pos.lat) * 0.35, lng: pos.lng + (target.lng! - pos.lng) * 0.35 };
      pts.push({
        t: new Date(ts).toISOString(),
        lat: pos.lat + rng.float(-0.0003, 0.0003),
        lng: pos.lng + rng.float(-0.0003, 0.0003),
        acc: rng.int(5, 35),
        mock: d.flags.includes('MOCK_LOCATION') && rng.chance(0.05),
      });
    }
    return pts;
  };
  /** The accuracy limit (m) of the demo's ingest; the timeline names it like the server (139192a). */
  const TRACKING_ACCURACY_LIMIT_M = 50;
  const distanceOf = (pts: { lat: number; lng: number; acc: number; mock: boolean }[]) => {
    let m = 0;
    const good = pts.filter((p) => !p.mock && p.acc <= TRACKING_ACCURACY_LIMIT_M);
    for (let i = 1; i < good.length; i++) {
      const step = haversineM(good[i - 1], good[i]);
      if (step >= Math.max(good[i].acc, 10)) m += step;
    }
    return round1(m / 1000);
  };
  const statusOf = (_c: Caller, d: MDay | undefined): string => {
    if (!d?.checkInAt || d.checkOutAt) return 'NOT_TRACKING';
    if (d.flags.includes('GPS_OFF')) return 'GPS_OFF';
    const h = hashString(d.userId) % 10;
    return h === 0 ? 'OFFLINE' : h === 1 ? 'STALE' : 'LIVE';
  };
  server.on('GET', '/admin/tracking/live', (req) => {
    const c = need(req, 'gps_tracking', 'gpsLive');
    const ok = inScope(c, 'gpsLive');
    const d0 = today();
    const st = qp(req, 'status');
    const teamId = qp(req, 'teamId');
    const team = teamId ? new Set((mockOrgCoreTenant(c.tenantId)?.members ?? []).filter((m) => m.teamId === teamId && !m.effectiveTo).map((m) => m.userId)) : null;
    const rows = fieldUsers(c.tenantId)
      .filter((u) => ok(u.id) && c.t.days.some((d) => d.userId === u.id) && (!team || team.has(u.id)))
      .map((u) => {
        const d = c.t.days.find((x) => x.userId === u.id && x.date === d0);
        const pts = d ? trackOf(c, d) : [];
        const last = pts[pts.length - 1];
        const status = statusOf(c, d);
        const vs = c.t.visits.filter((v) => v.userId === u.id && v.date === d0);
        const cur = vs.find((v) => v.status === 'IN_PROGRESS');
        const lagMin = status === 'OFFLINE' ? 45 : status === 'STALE' ? 22 : 3;
        return {
          userId: u.id,
          userName: u.name,
          employeeCode: u.employeeCode,
          nodeName: nodeName(c.tenantId, u.id),
          lat: last?.lat ?? null,
          lng: last?.lng ?? null,
          accuracyM: last?.acc ?? null,
          recordedAt: last ? new Date(Math.min(Date.parse(last.t), Date.parse(nowIso()) - lagMin * 60_000)).toISOString() : null,
          status,
          // §11.12: the first reason that applies (null while LIVE / STALE).
          notTrackingReason:
            status === 'LIVE' || status === 'STALE' ? null : status === 'GPS_OFF' ? 'GPS_OFF' : !d?.checkInAt ? 'NOT_CHECKED_IN' : d.checkOutAt ? 'CHECKED_OUT' : status === 'OFFLINE' ? 'OFFLINE' : 'NO_CONSENT',
          attendanceState: !d?.checkInAt ? 'NOT_CHECKED_IN' : d.checkOutAt ? 'CHECKED_OUT' : d.onBreak ? 'ON_BREAK' : 'CHECKED_IN',
          batteryPct: last ? 100 - (hashString(u.id) % 70) : null,
          isMock: Boolean(last?.mock),
          currentVisit: cur && cur.customerId ? { visitId: cur.id, customerId: cur.customerId, customerName: customerOf(c.tenantId, cur.customerId)?.name ?? '—' } : null,
          visits: { done: vs.filter((v) => v.status === 'COMPLETED').length, planned: vs.filter((v) => v.source === 'PLANNED').length, ...doneSplit(vs) },
          speedKmh: status === 'LIVE' && !cur ? 18 : 0,
        };
      })
      .filter((r) => !st || r.status === st);
    access(c, 'LIVE_VIEW', rows.length === 1 ? rows[0].userId : null, d0, d0, rows.length);
    save();
    return rows;
  });
  server.on('GET', '/admin/maps/road-path', (req) => {
    const c = need(req, 'gps_tracking', 'gpsTimeline');
    if (!sees(c, qp(req, 'userId') ?? '', 'gpsTimeline')) throw notFound('Employee');
    return roadPath();
  });
  server.on('GET', '/admin/tracking/timeline', (req) => {
    const c = need(req, 'gps_tracking', 'gpsTimeline');
    const userId = qp(req, 'userId');
    const date = qp(req, 'date');
    if (!userId) throw invalid('userId', 'Required');
    if (!isDate(date)) throw invalid('date', 'Required');
    if (!sees(c, userId, 'gpsTimeline')) throw notFound('Employee');
    const d = c.t.days.find((x) => x.userId === userId && x.date === date);
    const pts = d ? trackOf(c, d) : [];
    const vs = c.t.visits.filter((v) => v.userId === userId && v.date === date && v.checkInAt).sort((a, b) => a.sequence - b.sequence);
    const gaps = pts.length > 8 && hashString(userId) % 3 === 0 ? [{ from: pts[5].t, to: pts[7].t, reason: 'NO_DATA' }] : [];
    access(c, 'TIMELINE_VIEW', userId, date, date);
    save();
    return {
      userId,
      userName: userName(c.tenantId, userId) ?? '—',
      date,
      attendance: d ? { checkInAt: d.checkInAt, checkOutAt: d.checkOutAt, statusCode: d.statusCode, fieldWorkStartedAt: fieldWorkOf(d) } : null,
      points: pts.map((p) => ({ t: p.t, lat: p.lat, lng: p.lng, acc: p.acc, mock: p.mock })),
      stops: vs.map((v) => ({
        from: v.checkInAt!,
        to: v.checkOutAt ?? v.checkInAt!,
        lat: v.lat!,
        lng: v.lng!,
        durationMin: v.checkOutAt ? Math.round((Date.parse(v.checkOutAt) - Date.parse(v.checkInAt!)) / 60_000) : 0,
        visitId: v.id,
        customerName: customerOf(c.tenantId, v.customerId)?.name ?? null,
      })),
      visits: vs.map((v) => ({
        visitId: v.id,
        customerName: customerOf(c.tenantId, v.customerId)?.name ?? null,
        checkInAt: v.checkInAt,
        checkOutAt: v.checkOutAt,
        lat: v.lat,
        lng: v.lng,
        distanceFromCustomerM: v.distanceM,
        statusCode: v.status,
      })),
      geofenceEvents: vs.flatMap((v) => {
        const name = customerOf(c.tenantId, v.customerId)?.name ?? '—';
        return [{ kind: 'ENTER', at: v.checkInAt!, name }, ...(v.checkOutAt ? [{ kind: 'EXIT', at: v.checkOutAt, name }] : [])];
      }),
      distanceKm: distanceOf(pts),
      // the server's split (139192a): every left-out position under one reason, rawCount = filteredCount + the sum
      ...(() => {
        const left = Math.round(pts.length * 0.08);
        const mock = Math.min(left, pts.filter((p) => p.mock).length);
        const jump = left > mock ? 1 : 0;
        return { rawCount: pts.length + left, filteredCount: pts.length, dropped: { lowAccuracy: left - mock - jump, mock, jump }, accuracyLimitM: pts.length + left ? TRACKING_ACCURACY_LIMIT_M : null };
      })(),
      gaps,
    };
  });
  server.on('GET', '/admin/tracking/distance', (req) => {
    const c = need(req, 'gps_tracking', 'gpsTimeline');
    const userId = qp(req, 'userId');
    const from = qp(req, 'from');
    const to = qp(req, 'to');
    if (!userId || !sees(c, userId, 'gpsTimeline')) throw notFound('Employee');
    if (!isDate(from) || !isDate(to) || to < from) throw invalid('from', 'Give a range');
    if (datesOf(from, to).length > 62) throw invalid('to', 'At most 62 days', 'RANGE', { max: 62 });
    access(c, 'DISTANCE_VIEW', userId, from, to);
    save();
    return datesOf(from, to).map((date) => {
      const d = c.t.days.find((x) => x.userId === userId && x.date === date);
      return { date, distanceKm: d ? distanceOf(trackOf(c, d)) : 0, source: date === today() ? 'LIVE' : 'SUMMARY' };
    });
  });
  server.on('GET', '/admin/tracking/geofence-events', (req) => {
    const c = need(req, 'gps_tracking', 'gpsTimeline');
    const ok = inScope(c, 'gpsTimeline');
    const from = qp(req, 'from') ?? addDays(today(), -6);
    const to = qp(req, 'to') ?? today();
    const rows = c.t.visits
      .filter(
        (v) =>
          ok(v.userId) &&
          v.checkInAt &&
          v.lat !== null &&
          v.lng !== null &&
          v.date >= from &&
          v.date <= to &&
          (!qp(req, 'userId') || v.userId === qp(req, 'userId')) &&
          (!qp(req, 'customerId') || v.customerId === qp(req, 'customerId')),
      )
      .flatMap((v) => {
        const name = customerOf(c.tenantId, v.customerId)?.name ?? '—';
        const base = { userId: v.userId, userName: userName(c.tenantId, v.userId), geofenceId: null, customerId: v.customerId, name, lat: v.lat!, lng: v.lng! };
        return [{ id: `${v.id}-in`, kind: 'ENTER', at: v.checkInAt!, ...base }, ...(v.checkOutAt ? [{ id: `${v.id}-out`, kind: 'EXIT', at: v.checkOutAt, ...base }] : [])];
      })
      .filter((r) => !qp(req, 'kind') || r.kind === qp(req, 'kind'))
      .sort((a, b) => b.at.localeCompare(a.at));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('GET', '/admin/tracking/alerts', (req) => {
    const c = need(req, 'gps_tracking', 'gpsAlerts');
    const ok = inScope(c, 'gpsAlerts');
    const from = qp(req, 'from') ?? addDays(today(), -6);
    const to = qp(req, 'to') ?? today();
    const rows = c.t.days
      .filter((d) => ok(d.userId) && d.date >= from && d.date <= to && d.checkInAt && (!qp(req, 'userId') || d.userId === qp(req, 'userId')))
      .flatMap((d) => {
        // §11.5 TrackingAlertRow: one episode per user + kind; OUTSIDE_TERRITORY is reserved (not raised yet).
        type Row = {
          id: string;
          userId: string;
          userName: string | null;
          employeeCode: string | null;
          kind: string;
          startedAt: string;
          endedAt: string | null;
          open: boolean;
          durationMinutes: number | null;
          lat: number | null;
          lng: number | null;
          details: Record<string, unknown>;
          notifiedAt: string | null;
        };
        const out: Row[] = [];
        const u = users(c.tenantId).find((x) => x.id === d.userId);
        const base = { userId: d.userId, userName: userName(c.tenantId, d.userId), employeeCode: u?.employeeCode ?? null, lat: d.lat, lng: d.lng };
        const ep = (id: string, kind: string, startedAt: string, endedAt: string | null, details: Record<string, unknown>): Row => ({
          id,
          kind,
          startedAt,
          endedAt,
          open: endedAt === null,
          durationMinutes: endedAt ? Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60_000) : null,
          details,
          notifiedAt: startedAt,
          ...base,
        });
        if (d.flags.includes('MOCK_LOCATION')) out.push(ep(`${d.id}-mock`, 'MOCK_LOCATION', d.checkInAt!, d.date === today() ? null : d.checkOutAt, { count: 3, lastAt: d.checkInAt, action: 'FLAG' }));
        if (d.date === today() && statusOf(c, d) === 'OFFLINE') out.push(ep(`${d.id}-off`, 'OFFLINE', new Date(Date.parse(nowIso()) - 45 * 60_000).toISOString(), null, { minutes: 45 }));
        if (d.date === today() && statusOf(c, d) === 'GPS_OFF') out.push(ep(`${d.id}-gps`, 'GPS_OFF', new Date(Date.parse(nowIso()) - 20 * 60_000).toISOString(), null, { permission: 'denied' }));
        return out;
      })
      .filter((r) => (!qp(req, 'kind') || r.kind === qp(req, 'kind')) && (qp(req, 'open') === undefined || qp(req, 'open') === null || String(r.open) === qp(req, 'open')))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('GET', '/admin/tracking/compliance', (req) => {
    const c = need(req, 'gps_tracking', 'gpsCompliance');
    const ok = inScope(c, 'gpsCompliance');
    const date = qp(req, 'date') ?? today();
    const rows = fieldUsers(c.tenantId)
      .filter((u) => ok(u.id) && c.t.days.some((d) => d.userId === u.id))
      .map((u) => {
        const d = c.t.days.find((x) => x.userId === u.id && x.date === date);
        const pts = d ? trackOf(c, d) : [];
        const expected = d?.checkInAt ? Math.round(((d.checkOutAt ? Date.parse(d.checkOutAt) : Date.parse(nowIso())) - Date.parse(d.checkInAt)) / 60_000) : 0;
        const h = hashString(u.id) % 12;
        const tracked = Math.min(expected, pts.length * POLICY.gpsIntervalMin - (h === 0 ? 60 : 0));
        const lastSeen = pts.length ? pts[pts.length - 1].t : null;
        return {
          userId: u.id,
          userName: u.name,
          employeeCode: u.employeeCode,
          consent: h === 11 ? 'NEVER' : h === 10 ? 'REQUIRED' : 'ACCEPTED',
          acceptedVersion: h === 11 ? null : '2',
          acceptedAt: h === 11 ? null : at(addDays(date, -30), 600),
          permission: h === 9 ? 'DENIED' : 'ALWAYS',
          lastSeenAt: lastSeen,
          trackedMinutes: Math.max(0, tracked),
          expectedMinutes: expected,
          coveragePct: expected ? Math.round((Math.max(0, tracked) / expected) * 100) : null,
          mockCount: pts.filter((p) => p.mock).length,
          // Phase 10 §11.4: one in twelve people had a full phone buffer that day (deterministic per person).
          droppedOnDevice: pts.length && h === 7 ? 120 : 0,
          providers: pts.length ? ['mock'] : [],
        };
      });
    access(c, 'DAY_DETAIL', rows.length === 1 ? rows[0].userId : null, date, date, rows.length);
    save();
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('GET', '/admin/tracking/access-audit', (req) => {
    const c = need(req, 'gps_tracking', 'auditView');
    const rows = c.t.access
      .filter((a) => (!qp(req, 'subjectUserId') || a.subjectId === qp(req, 'subjectUserId')) && (!qp(req, 'actorUserId') || a.actorId === qp(req, 'actorUserId')))
      .filter((a) => (!qp(req, 'kind') || a.kind === qp(req, 'kind')) && (!qp(req, 'from') || a.at.slice(0, 10) >= qp(req, 'from')!) && (!qp(req, 'to') || a.at.slice(0, 10) <= qp(req, 'to')!))
      .map((a) => ({
        id: a.id,
        actorUserId: a.actorId,
        actorName: userName(c.tenantId, a.actorId),
        subjectUserId: a.subjectId,
        subjectName: userName(c.tenantId, a.subjectId),
        subjects: a.subjects ?? 1,
        kind: a.kind,
        rangeFrom: a.from,
        rangeTo: a.to,
        ip: '127.0.0.1',
        channel: 'WEB',
        at: a.at,
      }));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });

  /* ---------- §6 visits ---------- */
  const planCarries = (tenantId: string) =>
    (mockPlanningState().tenants[tenantId] as unknown as
      | {
          carries?: { itemId: string; newItemId: string | null; originItemId: string }[];
          items?: {
            id: string;
            planId: string;
            source: string;
            carryCount: number;
            date: string;
            history: { date: string; userName: string | null; reason: string | null; decision: string | null }[];
          }[];
        }
      | undefined) ?? {};
  const visitRow = (c: Caller, v: MVisit) => {
    const cu = customerOf(c.tenantId, v.customerId);
    const st = VISIT_STATES[v.status] ?? OLDER_VISIT_STATES[v.status] ?? { labels: { en: v.status }, category: 'OPEN' };
    const plan = planCarries(c.tenantId);
    const item = v.planItemId ? plan.items?.find((i) => i.id === v.planItemId) : undefined;
    return {
      id: v.id,
      date: v.date,
      sequence: v.sequence,
      userId: v.userId,
      userName: userName(c.tenantId, v.userId),
      customerId: v.customerId ?? '',
      customerCode: cu?.code ?? null,
      customerName: cu?.name ?? null,
      purposeCode: v.purposeCode,
      status: v.status,
      statusLabels: st.labels,
      statusCategory: st.category,
      source: v.source,
      // P11-K75: the visit's plan item was moved to another day — listed, not counted
      moved: Boolean(v.planItemId && plan.carries?.some((r) => r.itemId === v.planItemId)),
      checkInAt: v.checkInAt,
      checkOutAt: v.checkOutAt,
      completedAt: v.status === 'COMPLETED' ? v.checkOutAt : null,
      durationMin: v.checkInAt && v.checkOutAt ? Math.round((Date.parse(v.checkOutAt) - Date.parse(v.checkInAt)) / 60_000) : null,
      outcomeCodes: v.outcomes.map((o) => o.code),
      productive: v.productive === true,
      radiusResult: v.radiusResult,
      noFixReason: v.noFixReason ?? null,
      checkInDistanceM: v.distanceM,
      flags: v.flags,
      participantCount: v.participants.length,
      planItemId: v.planItemId,
      carryForwardCount: item?.carryCount ?? 0,
      exceptionId: v.exceptionId,
      version: v.version,
    };
  };
  const visitsInScope = (c: Caller, req: MockRequest) => {
    const mine = qbool(req, 'mine');
    const ok = mine ? (id: string) => id === c.userId : inScope(c, 'visitView');
    return c.t.visits.filter((v) => ok(v.userId) || v.participants.some((p) => p.userId === c.userId && mine));
  };
  server.on('GET', '/admin/visits', (req) => {
    const c = need(req, 'visits', 'visitView');
    const date = qp(req, 'date');
    const from = date ?? qp(req, 'from') ?? today();
    const to = date ?? qp(req, 'to') ?? from;
    if (!isDate(from) || !isDate(to) || to < from) throw invalid('from', 'Give a date or a range');
    if (datesOf(from, to).length > 31) throw invalid('to', 'At most 31 days', 'TOO_LARGE', { max: 31 });
    const f = (k: string) => qp(req, k);
    const q = (f('q') ?? '').toLowerCase();
    const rows = visitsInScope(c, req)
      .filter((v) => v.date >= from && v.date <= to)
      .map((v) => visitRow(c, v))
      .filter(
        (r) =>
          (!f('userId') || r.userId === f('userId')) &&
          (!f('customerId') || r.customerId === f('customerId')) &&
          (!f('status') || r.status === f('status')) &&
          (!f('category') || r.statusCategory === f('category')) &&
          (!f('source') || r.source === f('source')) &&
          (!f('flag') || r.flags.includes(f('flag')!)) &&
          (f('productive') === undefined || String(Boolean(r.productive)) === f('productive')) &&
          (!q || `${r.customerName ?? ''} ${r.customerCode ?? ''} ${r.userName}`.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.date.localeCompare(a.date) || (a.userName ?? '').localeCompare(b.userName ?? '') || (a.sequence ?? 0) - (b.sequence ?? 0));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  /** §11.12: the published visit workflow's states (workflow order). */
  server.on('GET', '/admin/visits/states', (req) => {
    const c = need(req, 'visits', 'visitView');
    const view = (code: string, s: { labels: Labels; category: string }, initial: boolean) => ({
      code,
      category: s.category,
      labels: s.labels,
      color: null,
      initial,
      terminal: ['DONE', 'CANCELLED'].includes(s.category),
    });
    // P11-C78: then the states of older versions that visits still have; only the published one says where a visit begins
    const used = new Set(visitsInScope(c, req).map((v) => v.status));
    return [
      ...Object.entries(VISIT_STATES).map(([code, s], i) => view(code, s, i === 0)),
      ...Object.entries(OLDER_VISIT_STATES).flatMap(([code, s]) => (used.has(code) ? [view(code, s, false)] : [])),
    ];
  });
  server.on('GET', '/admin/visits/summary', (req) => {
    const c = need(req, 'visits', 'visitView');
    const date = qp(req, 'date');
    if (!isDate(date)) throw invalid('date', 'Required');
    const vs = visitsInScope(c, req).filter((v) => v.date === date);
    // P11-K75: a rejected unplanned visit is in `rejected`, by its state and in the notes on evidence, in no other count
    const isRejected = (v: MVisit) => v.source === 'UNPLANNED' && v.flags.includes('UNPLANNED_REJECTED');
    const counted = vs.filter((v) => !isRejected(v));
    const n = (p: (v: MVisit) => boolean) => counted.filter(p).length;
    const listed = (p: (v: MVisit) => boolean) => vs.filter(p).length;
    const byUser = new Map<string, MVisit[]>();
    for (const v of counted) (byUser.get(v.userId) ?? byUser.set(v.userId, []).get(v.userId)!).push(v);
    return {
      date,
      planned: n((v) => v.source === 'PLANNED'),
      completed: n((v) => v.status === 'COMPLETED'),
      ...doneSplit(counted),
      inProgress: n((v) => v.status === 'IN_PROGRESS'),
      missed: n((v) => v.status === 'MISSED'),
      pending: n((v) => v.status === 'OPEN'),
      unplanned: n((v) => v.source === 'UNPLANNED'),
      rejected: vs.length - counted.length,
      productive: n((v) => v.productive === true),
      outOfRadius: listed((v) => v.flags.includes('OUT_OF_RADIUS')),
      evidenceMissing: listed((v) => v.flags.includes('EVIDENCE_MISSING') || v.flags.includes('EVIDENCE_PENDING_UPLOAD')),
      byStatus: Object.entries(VISIT_STATES).map(([status, s]) => ({ status, labels: s.labels, category: s.category, count: listed((v) => v.status === status) })),
      byUser: [...byUser.entries()].map(([userId, list]) => ({
        userId,
        userName: userName(c.tenantId, userId),
        planned: list.filter((v) => v.source === 'PLANNED').length,
        completed: list.filter((v) => v.status === 'COMPLETED').length,
        ...doneSplit(list),
        missed: list.filter((v) => v.status === 'MISSED').length,
        productive: list.filter((v) => v.productive).length,
      })),
    };
  });
  server.on('GET', '/admin/visits/:id', (req) => {
    const c = need(req, 'visits', 'visitView');
    const v = c.t.visits.find((x) => x.id === req.params.id);
    if (!v || !(sees(c, v.userId, 'visitView') || v.participants.some((p) => p.userId === c.userId))) throw notFound('Visit');
    const cu = customerOf(c.tenantId, v.customerId);
    const pl = planCarries(c.tenantId);
    const item = v.planItemId ? pl.items?.find((i) => i.id === v.planItemId) : undefined;
    const origin =
      item && item.carryCount > 0
        ? {
            itemId: item.id,
            date: item.history[0]?.date ?? item.date,
            userId: null,
            userName: item.history[0]?.userName ?? null,
            planId: item.planId,
            reasonCode: item.history[0]?.reason ?? null,
            carryForwardCount: item.carryCount,
            moves: item.history.map((h) => ({
              action: h.decision ?? 'CARRY_FORWARD',
              fromDate: h.date,
              toDate: null,
              fromUserId: null,
              toUserId: null,
              reasonCode: h.reason,
              remark: null,
              at: `${h.date}T18:00:00.000Z`,
            })),
          }
        : null;
    // §11.6: every detail read is audited (kind VISIT_DETAIL).
    access(c, 'VISIT_DETAIL', v.userId, v.date, v.date);
    save();
    const inEv = v.events.find((e) => e.kind === 'CHECK_IN');
    const outEv = v.events.find((e) => e.kind === 'CHECK_OUT');
    return {
      ...visitRow(c, v),
      notes: v.notes,
      missedReason: v.status === 'MISSED' ? 'NOT_AVAILABLE' : null,
      checkInLat: v.checkInAt ? v.lat : null,
      checkInLng: v.checkInAt ? v.lng : null,
      checkInAccuracyM: inEv?.accuracyM ?? null,
      checkOutLat: v.checkOutAt ? v.lat : null,
      checkOutLng: v.checkOutAt ? v.lng : null,
      clientCheckInAt: inEv?.clientAt ?? null,
      clientCheckOutAt: outEv?.clientAt ?? null,
      customer: cu
        ? { id: cu.id, code: cu.code, name: cu.name, lat: cu.lat, lng: cu.lng, address: [cu.address, cu.city].filter(Boolean).join(', ') || null }
        : { id: v.customerId ?? '', code: null, name: '—', lat: null, lng: null, address: null },
      events: v.events.map((e) => ({
        id: e.id,
        kind: e.kind,
        at: e.at,
        clientAt: e.clientAt,
        lat: e.lat,
        lng: e.lng,
        accuracyM: e.accuracyM,
        fromState: e.fromState,
        toState: e.toState,
        actorUserId: e.actorId,
        actorName: userName(c.tenantId, e.actorId),
        source: e.source,
        data: e.data,
      })),
      outcomes: v.outcomes.map((o) => ({ code: o.code, labels: masterLabels(c.tenantId, 'visit_outcome', o.code), value: o.value, note: o.note })),
      form:
        v.status === 'COMPLETED'
          ? {
              formKey: MOCK_VISIT_FORM.key,
              formVersion: MOCK_VISIT_FORM.version,
              submissionId: visitFormSubmissionId(v.id),
              values: visitFormValues(v),
              schema: MOCK_VISIT_FORM.schema,
            }
          : null,
      evidence: v.evidence.map((e) => ({
        id: e.id,
        purpose: e.purpose,
        mime: e.mime,
        sizeBytes: e.sizeBytes,
        sha256: hashHex(e.id),
        fileName: e.fileName,
        status: e.status,
        ownerUserId: v.userId,
        parent: { type: 'visit', id: v.id },
        capturedAt: e.createdAt,
        exif: null,
        flags: [],
        createdAt: e.createdAt,
        completedAt: e.status === 'READY' ? e.createdAt : null,
      })),
      participants: v.participants.map((p) => ({
        userId: p.userId,
        name: userName(c.tenantId, p.userId),
        role: p.role,
        joinedAt: p.joinedAt ?? v.checkInAt ?? `${v.date}T00:00:00.000Z`,
        leftAt: p.leftAt,
      })),
      followUps: c.t.tasks.filter((x) => x.visitId === v.id).map((x) => ({ kind: 'TASK', id: x.id, date: dayOf(x.dueAt), status: x.status })),
      planItem: item ? { id: item.id, planId: item.planId, source: item.source, state: v.status === 'COMPLETED' ? 'EXECUTED' : v.status === 'MISSED' ? 'MISSED' : 'PLANNED', origin } : null,
      exception: null,
      unplannedApproval: v.source === 'UNPLANNED' ? { status: v.flags.includes('UNPLANNED_REJECTED') ? 'REJECTED' : 'PENDING', requestId: `req-${v.id}` } : null,
      customData: {},
    };
  });

  /* ---------- §7 tasks ---------- */
  const isCloser = (c: Caller, x: MTask) => has(c, 'taskClose') && x.assigneeId !== c.userId && sees(c, x.assigneeId, 'taskClose');
  const taskRow = (c: Caller, x: MTask) => {
    const st = TASK_STATES[x.status] ?? { labels: { en: x.status }, category: 'OPEN' };
    const cu = customerOf(c.tenantId, x.customerId);
    return {
      id: x.id,
      batchId: x.batchId,
      title: x.title,
      categoryCode: x.categoryCode,
      priorityCode: x.priorityCode,
      dueAt: x.dueAt,
      overdue: st.category !== 'DONE' && st.category !== 'CANCELLED' && x.dueAt < nowIso(),
      status: x.status,
      statusLabels: st.labels,
      statusCategory: st.category,
      assignee: ref(c.tenantId, x.assigneeId),
      assignedBy: ref(c.tenantId, x.createdBy),
      customer: cu ? { id: cu.id, name: cu.name } : null,
      visitId: x.visitId,
      planItemId: null,
      territoryNodeId: null,
      attachmentCount: 0,
      commentCount: x.comments,
      version: x.version,
      createdAt: x.createdAt,
      updatedAt: x.updatedAt,
    };
  };
  const taskDetail = (c: Caller, x: MTask) => {
    const meta = mockMasterValues(c.tenantId, 'task_category').find((v) => v.code === x.categoryCode)?.metadata ?? {};
    const ev = (meta.evidence as Record<string, unknown> | undefined) ?? null;
    const actions = TASK_MOVES.filter((m) => m.from.includes(x.status))
      .filter((m) =>
        m.who === 'ASSIGNEE'
          ? x.assigneeId === c.userId && has(c, 'taskExecute')
          : m.who === 'CLOSER'
            ? isCloser(c, x)
            : m.who === 'ESCALATOR'
              ? x.assigneeId === c.userId || (has(c, 'taskEscalate') && sees(c, x.assigneeId, 'taskEscalate'))
              : has(c, 'taskCreate') && (x.createdBy === c.userId || sees(c, x.assigneeId, 'taskCreate')),
      )
      .map((m) => ({ action: m.action, to: m.to || x.status, labels: m.labels, reasonRequired: Boolean(m.reasonRequired), evidence: m.action === 'submit' ? ev : null }));
    return {
      ...taskRow(c, x),
      description: x.description,
      actions,
      history: x.history.map((h) => {
        // §11.7 TaskHistoryEntry: kind from the stored action (older mock rows carry only the action).
        const kind = h.kind ?? (h.action === 'create' ? 'CREATED' : h.action === 'comment' ? 'COMMENT' : h.action === 'reassign' ? 'REASSIGNED' : h.action === 'update' ? 'UPDATED' : 'TRANSITION');
        return {
          id: h.id,
          kind,
          action: kind === 'TRANSITION' ? h.action : null,
          fromState: h.fromState,
          toState: h.toState,
          comment: h.comment,
          evidence: {},
          actorUserId: h.actorId,
          actorName: userName(c.tenantId, h.actorId),
          source: h.source,
          at: h.at,
          // §11.14: escalate rows name who it went to and the level.
          escalatedTo: typeof h.data?.escalatedTo === 'string' ? h.data.escalatedTo : null,
          escalatedToName: typeof h.data?.escalatedTo === 'string' ? userName(c.tenantId, h.data.escalatedTo) : null,
          level: typeof h.data?.level === 'number' ? h.data.level : null,
        };
      }),
      attachments: [],
      evidenceRule: { photo: Boolean(ev?.photo), gps: Boolean(ev?.gps), comment: Boolean(ev?.comment), minPhotos: (ev?.minPhotos as number | undefined) ?? 0 },
      customData: {},
    };
  };
  const taskOf = (c: Caller, id: string) => {
    const x = c.t.tasks.find((y) => y.id === id);
    if (!x || !(x.assigneeId === c.userId || x.createdBy === c.userId || sees(c, x.assigneeId, 'taskView', 'taskCreate', 'taskClose'))) throw notFound('Task');
    return x;
  };
  /** §11.7 / §11.8 WorkflowStateList of the published workflow (one entry per code and version in use). */
  server.on('GET', '/admin/tasks/states', (req) => {
    need(req, 'tasks', 'taskView', 'taskCreate', 'taskClose');
    const codes = Object.keys(TASK_STATES);
    return codes.map((code, i) => ({
      code,
      labels: TASK_STATES[code].labels,
      category: TASK_STATES[code].category,
      initial: i === 0,
      terminal: ['DONE', 'CANCELLED'].includes(TASK_STATES[code].category),
      version: 1,
    }));
  });
  server.on('GET', '/admin/tasks', (req) => {
    const c = need(req, 'tasks', 'taskView', 'taskCreate');
    const f = (k: string) => qp(req, k);
    const ok = qbool(req, 'mine') ? (id: string) => id === c.userId : inScope(c, 'taskView', 'taskCreate');
    const q = (f('q') ?? '').toLowerCase();
    const rows = c.t.tasks
      .filter((x) => ok(x.assigneeId) || (qbool(req, 'createdByMe') && x.createdBy === c.userId))
      .filter((x) => !qbool(req, 'createdByMe') || x.createdBy === c.userId)
      .map((x) => taskRow(c, x))
      .filter(
        (r) =>
          (!f('status') || r.status === f('status')) &&
          (!f('category') || r.categoryCode === f('category')) &&
          (!f('assigneeUserId') || r.assignee?.id === f('assigneeUserId')) &&
          (!qbool(req, 'overdue') || r.overdue) &&
          (!f('customerId') || r.customer?.id === f('customerId')) &&
          (!f('batchId') || r.batchId === f('batchId')) &&
          (!f('dueFrom') || dayOf(r.dueAt) >= f('dueFrom')!) &&
          (!f('dueTo') || dayOf(r.dueAt) <= f('dueTo')!) &&
          (!q || `${r.title} ${r.assignee?.name ?? ''} ${r.customer?.name ?? ''}`.toLowerCase().includes(q)),
      )
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('GET', '/admin/tasks/:id', (req) => {
    const c = need(req, 'tasks', 'taskView', 'taskCreate');
    return taskDetail(c, taskOf(c, req.params.id));
  });
  server.on('POST', '/admin/tasks', (req) => {
    const c = need(req, 'tasks', 'taskCreate');
    const b = body(req);
    const title = str(b.title);
    if (!title) throw invalid('title', 'Required');
    const categoryCode = str(b.categoryCode);
    if (!masterCodes(c.tenantId, 'task_category', []).includes(categoryCode)) throw invalid('categoryCode', 'Unknown category');
    const dueAt = str(b.dueAt);
    if (!dueAt || Number.isNaN(Date.parse(dueAt))) throw invalid('dueAt', 'Required');
    const a = (b.assignees ?? {}) as { userIds?: string[]; teamId?: string };
    let ids = [...new Set(a.userIds ?? [])];
    if (a.teamId) {
      const oc = mockOrgCoreTenant(c.tenantId) as unknown as { teams?: { id: string; active?: boolean }[]; members?: { teamId: string; userId: string; effectiveTo?: string | null }[] } | undefined;
      const team = oc?.teams?.find((x) => x.id === a.teamId && x.active !== false);
      if (!team) throw invalid('assignees.teamId', 'Unknown team');
      ids = [...new Set([...ids, ...(oc?.members ?? []).filter((m) => m.teamId === team.id && !m.effectiveTo).map((m) => m.userId)])];
    }
    if (!ids.length) throw invalid('assignees', 'Choose at least one person');
    if (ids.length > 500) throw invalid('assignees', 'At most 500', 'TOO_LARGE', { max: 500 });
    const ok = inScope(c, 'taskCreate');
    const active = new Set(users(c.tenantId).map((u) => u.id));
    const bad = ids.find((id) => !ok(id) || !active.has(id));
    if (bad) throw invalid('assignees.userIds', 'Not an active person in your scope', 'NOT_IN_SCOPE', { userId: bad });
    const customerId = nstr(b.customerId);
    if (customerId && !customerOf(c.tenantId, customerId)) throw invalid('customerId', 'Unknown customer');
    const batchId = uuid();
    const created = ids.map((uid) => {
      const x: MTask = {
        id: uuid(),
        batchId,
        title,
        description: nstr(b.description),
        categoryCode,
        priorityCode: nstr(b.priorityCode),
        dueAt: new Date(dueAt).toISOString(),
        assigneeId: uid,
        createdBy: c.userId,
        customerId,
        visitId: nstr(b.visitId),
        status: 'OPEN',
        history: [{ id: uuid(), action: 'create', fromState: null, toState: 'OPEN', comment: null, actorId: c.userId, at: nowIso(), source: 'WEB' }],
        comments: 0,
        version: 1,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      c.t.tasks.push(x);
      notify(c.tenantId, c.t, uid, 'task.assigned', { title, dueAt: dayOf(x.dueAt), assignedBy: c.name ?? '—' }, { id: x.id });
      return x;
    });
    audit(c, 'task.create', 'task', batchId, null, { title, count: created.length });
    save();
    return { batchId, tasks: created.map((x) => taskRow(c, x)) };
  });
  server.on('POST', '/admin/tasks/:id/transitions', (req) => {
    const c = need(req, 'tasks', 'taskView', 'taskCreate', 'taskClose', 'taskExecute');
    const x = taskOf(c, req.params.id);
    const b = body(req);
    checkVersion(b, x.version);
    const move = TASK_MOVES.find((m) => m.action === b.action && m.from.includes(x.status));
    if (!move) throw err('INVALID_TRANSITION', 'This step is not possible now', 409, { action: b.action, from: x.status });
    if (move.who === 'CLOSER' && x.assigneeId === c.userId) throw selfForbidden();
    if (!taskDetail(c, x).actions.some((a) => a.action === move.action))
      throw err('FORBIDDEN', 'You cannot do this step', 403, { permission: move.who === 'CLOSER' ? 'task.record.close' : move.who === 'ASSIGNEE' ? 'task.record.execute' : 'task.record.create' });
    const comment = nstr(b.comment);
    if (move.reasonRequired && !comment) throw invalid('comment', 'Required', 'REQUIRED');
    // §11.13: escalation goes one level above the assignee's manager chain; nobody above → 409 NO_ESCALATION_TARGET.
    // Server: the assignee's reporting chain; start past what was escalated and past the actor themself.
    let escalated: { escalatedTo: string; level: number } | null = null;
    if (move.who === 'ESCALATOR') {
      const chain: string[] = [];
      for (let u = managerOf(c.tenantId, x.assigneeId); u && chain.length < 15 && !chain.includes(u); u = managerOf(c.tenantId, u)) chain.push(u);
      const done = x.history.filter((h) => h.action === move.action).length;
      const target = chain[Math.max(done, chain.indexOf(c.userId) + 1)];
      if (!target) throw err('CONFLICT', 'There is no manager above to escalate to', 409, { reason: 'NO_ESCALATION_TARGET', level: done });
      escalated = { escalatedTo: target, level: done + 1 };
      notify(c.tenantId, c.t, target, 'task.escalated', { title: x.title, userName: userName(c.tenantId, c.userId) ?? '—', comment: comment ?? '' }, { taskId: x.id });
    }
    const toState = move.to || x.status;
    x.history.push({ id: uuid(), action: move.action, fromState: x.status, toState, comment, actorId: c.userId, at: nowIso(), source: 'WEB', ...(escalated ? { data: escalated } : {}) });
    x.status = toState;
    x.version++;
    x.updatedAt = nowIso();
    audit(c, `task.${move.action}`, 'task', x.id, comment);
    save();
    return taskDetail(c, x);
  });
  server.on('PATCH', '/admin/tasks/:id', (req) => {
    const c = need(req, 'tasks', 'taskCreate');
    const x = taskOf(c, req.params.id);
    const b = body(req);
    // §13.B0: an old stored due time may come back unchanged; a changed one must be in the year range.
    assertChangedYear([{ path: 'dueAt', next: b.dueAt, stored: x.dueAt }]);
    checkVersion(b, x.version);
    if (TASK_STATES[x.status]?.category !== 'OPEN') throw err('INVALID_TRANSITION', 'Only open tasks can be edited', 409, { from: x.status });
    if (b.title !== undefined) {
      if (!str(b.title)) throw invalid('title', 'Required');
      x.title = str(b.title);
    }
    if (b.description !== undefined) x.description = nstr(b.description);
    if (b.dueAt !== undefined) x.dueAt = new Date(String(b.dueAt)).toISOString();
    if (b.priorityCode !== undefined) x.priorityCode = nstr(b.priorityCode);
    x.history.push({ id: uuid(), kind: 'UPDATED', action: 'update', fromState: null, toState: null, comment: null, actorId: c.userId, at: nowIso(), source: 'WEB' });
    x.version++;
    x.updatedAt = nowIso();
    audit(c, 'task.update', 'task', x.id, null);
    save();
    return taskRow(c, x); // §11.7: PATCH / reassign / comments answer a TaskRow
  });
  server.on('POST', '/admin/tasks/:id/reassign', (req) => {
    const c = need(req, 'tasks', 'taskCreate');
    const x = taskOf(c, req.params.id);
    const b = body(req);
    checkVersion(b, x.version);
    const to = str(b.userId);
    if (!to || !sees(c, to, 'taskCreate') || !users(c.tenantId).some((u) => u.id === to)) throw invalid('userId', 'Not an active person in your scope');
    if (to === x.assigneeId) throw invalid('userId', 'Already assigned to this person');
    const reason = str(b.reason);
    if (!reason) throw invalid('reason', 'Required');
    if (['CLOSED', 'CANCELLED'].includes(x.status)) throw err('INVALID_TRANSITION', 'A finished task cannot be reassigned', 409, { from: x.status });
    x.history.push({
      id: uuid(),
      action: 'reassign',
      fromState: x.status,
      toState: 'OPEN',
      comment: `${userName(c.tenantId, x.assigneeId)} → ${userName(c.tenantId, to)}: ${reason}`,
      actorId: c.userId,
      at: nowIso(),
      source: 'WEB',
    });
    x.assigneeId = to;
    x.status = 'OPEN';
    x.version++;
    x.updatedAt = nowIso();
    notify(c.tenantId, c.t, to, 'task.assigned', { title: x.title, dueAt: dayOf(x.dueAt), assignedBy: c.name ?? '—' }, { id: x.id });
    audit(c, 'task.reassign', 'task', x.id, reason);
    save();
    return taskRow(c, x); // §11.7: PATCH / reassign / comments answer a TaskRow
  });
  server.on('POST', '/admin/tasks/:id/comments', (req) => {
    const c = need(req, 'tasks', 'taskView', 'taskCreate', 'taskExecute');
    ownPerson(req, c);
    const x = taskOf(c, req.params.id);
    const text = str(body(req).body);
    if (!text) throw invalid('body', 'Required');
    x.history.push({ id: uuid(), action: 'comment', fromState: null, toState: null, comment: text, actorId: c.userId, at: nowIso(), source: 'WEB' });
    x.comments++;
    x.updatedAt = nowIso();
    save();
    return taskRow(c, x); // §11.7: PATCH / reassign / comments answer a TaskRow
  });

  /* ---------- §8 expenses ---------- */
  const currency = (c: Caller) => (mockOrgCoreTenant(c.tenantId) as unknown as { settings?: { currency?: string } } | undefined)?.settings?.currency ?? 'INR';
  const violationsOf = (c: Caller, cl: MClaim, it: MItemX) => {
    const out: { code: string; policyId: string | null; params: Record<string, unknown>; message: string }[] = [];
    const p = c.t.policies.find((x) => x.active && x.typeCode === it.typeCode && x.effectiveFrom <= it.date && (!x.effectiveTo || x.effectiveTo >= it.date));
    if (!p) out.push({ code: 'POLICY_MISSING', policyId: null, params: {}, message: 'Policy check' });
    if (p?.capAmount !== null && p?.capAmount !== undefined && it.amount > p.capAmount)
      out.push({
        code: 'OVER_CAP',
        policyId: p.id,
        params: { cap: p.capAmount, excess: round2(it.amount - p.capAmount), period: p.period },
        message: `Over the ${p.period === 'PER_ITEM' ? 'per-item' : p.period === 'PER_DAY' ? 'daily' : 'monthly'} cap`,
      });
    if (p?.receiptRequiredAbove !== null && p?.receiptRequiredAbove !== undefined && it.amount > p.receiptRequiredAbove && !it.receipts)
      out.push({ code: 'NO_RECEIPT', policyId: p.id, params: {}, message: 'Policy check' });
    if (it.distanceKm !== null && it.autoDistanceKm !== null && it.distanceKm > it.autoDistanceKm * (1 + (p?.distanceTolerancePct ?? 10) / 100))
      out.push({ code: 'DISTANCE_MISMATCH', policyId: p?.id ?? null, params: { typed: it.distanceKm, gps: it.autoDistanceKm }, message: 'Typed distance is more than the GPS distance allows' });
    if (it.date < cl.periodFrom || it.date > cl.periodTo) out.push({ code: 'OUTSIDE_CLAIM_PERIOD', policyId: null, params: {}, message: 'Policy check' });
    return out;
  };
  /** Round 3 (server): the latest move into the current status by someone other than the claimant — reason and name. */
  const claimDecision = (c: Caller, cl: MClaim) => {
    const h = [...cl.history].reverse().find((x) => (x.kind ?? 'TRANSITION') === 'TRANSITION' && x.toState === cl.status && x.actorId && x.actorId !== cl.userId);
    return { decisionComment: h?.comment ?? null, decidedByName: h ? userName(c.tenantId, h.actorId) : null };
  };
  const claimRow = (c: Caller, cl: MClaim) => {
    const st = CLAIM_STATES[cl.status] ?? { labels: { en: cl.status }, category: 'OPEN' };
    const approved = cl.items.some((i) => i.approvedAmount !== null)
      ? round2(cl.items.reduce((s, i) => s + (i.approvedAmount ?? i.amount), 0))
      : ['APPROVED', 'PAID'].includes(cl.status)
        ? round2(cl.items.reduce((s, i) => s + i.amount, 0))
        : null;
    return {
      id: cl.id,
      number: cl.number,
      userId: cl.userId,
      userName: userName(c.tenantId, cl.userId),
      periodFrom: cl.periodFrom,
      periodTo: cl.periodTo,
      title: cl.title,
      status: cl.status,
      statusLabels: st.labels,
      statusCategory: st.category,
      currency: currency(c),
      totalAmount: round2(cl.items.reduce((s, i) => s + i.amount, 0)),
      approvedAmount: approved,
      itemCount: cl.items.length,
      violationCount: cl.items.reduce((s, i) => s + violationsOf(c, cl, i).length, 0),
      approvalRequestId: null,
      submittedAt: cl.submittedAt,
      decidedAt: cl.decidedAt,
      ...claimDecision(c, cl),
      paidAt: cl.paidAt,
      exportedAt: cl.exportedAt,
      version: cl.version,
      createdAt: cl.history[0]?.at ?? `${cl.periodFrom}T09:00:00.000Z`,
      updatedAt: cl.history[cl.history.length - 1]?.at ?? cl.submittedAt ?? `${cl.periodFrom}T09:00:00.000Z`,
    };
  };
  const claimDetail = (c: Caller, cl: MClaim) => ({
    ...claimRow(c, cl),
    items: cl.items.map((i) => ({
      id: i.id,
      typeCode: i.typeCode,
      date: i.date,
      amount: i.amount,
      description: i.description,
      distanceKm: i.distanceKm,
      autoDistanceKm: i.autoDistanceKm,
      ratePerKm: i.ratePerKm,
      receiptFileIds: Array.from({ length: i.receipts }, (_, k) => `${i.id}-r${k}`),
      customerId: null,
      visitId: null,
      violations: violationsOf(c, cl, i),
      approvedAmount: i.approvedAmount,
      comment: i.comment,
      customData: {},
    })),
    actions: CLAIM_MOVES.filter((m) => m.from.includes(cl.status) && has(c, m.perm) && cl.userId !== c.userId).map((m) => ({
      action: m.action,
      to: m.to,
      labels: m.labels,
      reasonRequired: Boolean(m.reasonRequired),
      // §11.12: the workflow marks the moves that take item adjustments (default: approve).
      allowsItemAdjustments: m.action === 'approve',
    })),
    customData: {},
    history: cl.history.map((h) => {
      // §11.8 ExpenseClaimHistoryEntry: kind from the stored action (older mock rows carry only the action).
      const kind = h.kind ?? (h.action === 'create' ? 'CREATED' : h.action === 'save' ? 'SAVED' : h.action === 'adjust' ? 'ADJUSTED' : h.action === 'export' ? 'EXPORTED' : 'TRANSITION');
      return {
        id: h.id,
        kind,
        action: kind === 'TRANSITION' ? h.action : null,
        fromState: h.fromState,
        toState: h.toState,
        comment: h.comment,
        data: h.data ?? {},
        actorUserId: h.actorId,
        actorName: userName(c.tenantId, h.actorId),
        source: h.source ?? 'WEB',
        at: h.at,
      };
    }),
  });
  /** §11.7 / §11.8 WorkflowStateList of the published workflow (one entry per code and version in use). */
  server.on('GET', '/admin/expense-claims/states', (req) => {
    need(req, 'expenses', 'claimView', 'claimSubmit');
    const codes = Object.keys(CLAIM_STATES);
    return codes.map((code, i) => ({
      code,
      labels: CLAIM_STATES[code].labels,
      category: CLAIM_STATES[code].category,
      initial: i === 0,
      terminal: ['DONE', 'CANCELLED'].includes(CLAIM_STATES[code].category),
      version: 1,
    }));
  });
  server.on('GET', '/admin/expense-claims', (req) => {
    const c = need(req, 'expenses', 'claimView', 'claimSubmit');
    const mine = qbool(req, 'mine') || !has(c, 'claimView');
    const ok = mine ? (id: string) => id === c.userId : inScope(c, 'claimView');
    const f = (k: string) => qp(req, k);
    const q = (f('q') ?? '').toLowerCase();
    const rows = c.t.claims
      .filter((x) => ok(x.userId))
      .map((x) => claimRow(c, x))
      .filter(
        (r) =>
          (!f('status') || r.status === f('status')) &&
          (!f('userId') || r.userId === f('userId')) &&
          (!f('from') || r.periodTo >= f('from')!) &&
          (!f('to') || r.periodFrom <= f('to')!) &&
          (!qbool(req, 'violation') || r.violationCount > 0) &&
          (f('exported') === undefined || String(Boolean(r.exportedAt)) === f('exported')) &&
          (!q || `${r.number} ${r.userName} ${r.title ?? ''}`.toLowerCase().includes(q)),
      )
      .sort((a, b) => (b.submittedAt ?? '').localeCompare(a.submittedAt ?? ''));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  const claimOf = (c: Caller, id: string) => {
    const x = c.t.claims.find((y) => y.id === id);
    if (!x || !(x.userId === c.userId || sees(c, x.userId, 'claimView'))) throw notFound('Claim');
    return x;
  };
  server.on('GET', '/admin/expense-claims/:id', (req) => {
    const c = need(req, 'expenses', 'claimView', 'claimSubmit');
    return claimDetail(c, claimOf(c, req.params.id));
  });
  server.on('POST', '/admin/expense-claims/:id/transitions', (req) => {
    const c = need(req, 'expenses', 'claimApprove', 'claimExport');
    const cl = claimOf(c, req.params.id);
    const b = body(req);
    checkVersion(b, cl.version);
    if (cl.userId === c.userId) throw selfForbidden();
    const move = CLAIM_MOVES.find((m) => m.action === b.action && m.from.includes(cl.status));
    if (!move) throw err('INVALID_TRANSITION', 'This step is not possible now', 409, { action: b.action, from: cl.status });
    if (!has(c, move.perm)) throw err('FORBIDDEN', 'You cannot do this step', 403, { permission: PERMS9[move.perm][0] });
    const comment = nstr(b.comment);
    if (move.reasonRequired && !comment) throw invalid('comment', 'Required', 'REQUIRED');
    const adj = Array.isArray(b.itemAdjustments) ? (b.itemAdjustments as { itemId: string; approvedAmount: number; comment?: string }[]) : [];
    if (adj.length && move.action !== 'approve') throw invalid('itemAdjustments', 'Only when approving', 'NOT_ALLOWED');
    for (const a of adj) {
      const it = cl.items.find((i) => i.id === a.itemId);
      if (!it) throw invalid('itemAdjustments', 'Unknown item');
      // §11.12: above the claimed amount only with policy expense.approveAboveClaimed (off in the mock) → MAX.
      if (!(a.approvedAmount >= 0)) throw invalid('itemAdjustments.approvedAmount', 'Not below 0', 'MIN', { min: 0 });
      if (a.approvedAmount > it.amount) throw invalid('itemAdjustments.approvedAmount', 'Not above the claimed amount', 'MAX', { max: it.amount });
    }
    for (const a of adj)
      Object.assign(
        cl.items.find((i) => i.id === a.itemId)!,
        { approvedAmount: a.approvedAmount, comment: a.comment ?? null },
      );
    cl.history.push({ id: uuid(), action: move.action, fromState: cl.status, toState: move.to, comment, actorId: c.userId, at: nowIso() });
    cl.status = move.to;
    if (['approve', 'reject'].includes(move.action)) cl.decidedAt = nowIso();
    if (move.action === 'mark_paid') cl.paidAt = nowIso();
    cl.version++;
    // round 3 (server notifyOwner): the claimant's one notice for this move, with the reason
    const template = move.action === 'return' ? 'expense.returned' : move.action === 'mark_paid' ? 'expense.paid' : ['approve', 'reject'].includes(move.action) ? 'expense.decided' : null;
    if (template)
      notify(
        c.tenantId,
        c.t,
        cl.userId,
        template,
        { number: cl.number, period: `${cl.periodFrom} – ${cl.periodTo}`, status: CLAIM_STATES[cl.status]?.labels.en ?? cl.status, comment: comment ?? '' },
        { id: cl.id },
      );
    audit(c, `expense.claim.${move.action}`, 'expense_claim', cl.id, comment, { itemAdjustments: adj });
    save();
    return claimDetail(c, cl);
  });
  const policyDto = (p: MPolicy) => ({ ...p, distanceTolerancePct: p.distanceTolerancePct ?? 10, updatedAt: p.updatedAt ?? nowIso() });
  const readPolicy = (c: Caller, b: Record<string, unknown>, current?: MPolicy) => {
    const name = b.name !== undefined ? str(b.name) : (current?.name ?? '');
    if (!name) throw invalid('name', 'Required');
    const code = current?.code ?? str(b.code).toUpperCase();
    if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) throw invalid('code', 'Capital letters, digits and _');
    if (!current && c.t.policies.some((p) => p.code === code)) throw err('DUPLICATE', 'A policy with this code exists', 409, { field: 'code' });
    const typeCode = b.typeCode !== undefined ? str(b.typeCode) : (current?.typeCode ?? '');
    if (!masterCodes(c.tenantId, 'expense_type', []).includes(typeCode)) throw invalid('typeCode', 'Unknown expense type');
    const period = (b.period as MPolicy['period'] | undefined) ?? current?.period ?? 'PER_ITEM';
    if (!['PER_ITEM', 'PER_DAY', 'PER_MONTH'].includes(period)) throw invalid('period', 'Unknown period');
    const num = (k: string, prev: number | null | undefined) => {
      if (b[k] === undefined) return prev ?? null;
      if (b[k] === null || b[k] === '') return null;
      const v = Number(b[k]);
      if (!Number.isFinite(v) || v < 0) throw invalid(k, 'A number of 0 or more');
      return v;
    };
    const effectiveFrom = b.effectiveFrom !== undefined ? String(b.effectiveFrom) : (current?.effectiveFrom ?? '');
    if (!isDate(effectiveFrom)) throw invalid('effectiveFrom', 'Required');
    const effectiveTo = b.effectiveTo !== undefined ? nstr(b.effectiveTo) : (current?.effectiveTo ?? null);
    if (effectiveTo && (!isDate(effectiveTo) || effectiveTo < effectiveFrom)) throw invalid('effectiveTo', 'After the start');
    const ap = (b.appliesTo as { roleIds?: string[]; gradeCodes?: string[] } | undefined) ?? current?.appliesTo ?? { roleIds: [], gradeCodes: [] };
    return {
      code,
      name,
      typeCode,
      period,
      capAmount: num('capAmount', current?.capAmount),
      ratePerKm: num('ratePerKm', current?.ratePerKm),
      receiptRequiredAbove: num('receiptRequiredAbove', current?.receiptRequiredAbove),
      distanceTolerancePct: num('distanceTolerancePct', current?.distanceTolerancePct),
      effectiveFrom,
      effectiveTo,
      appliesTo: { roleIds: ap.roleIds ?? [], gradeCodes: ap.gradeCodes ?? [] },
    };
  };
  server.on('GET', '/admin/expense-policies', (req) => {
    const c = need(req, 'expenses', 'policyManage', 'claimView');
    return c.t.policies.map(policyDto);
  });
  server.on('POST', '/admin/expense-policies', (req) => {
    const c = need(req, 'expenses', 'policyManage');
    const p: MPolicy = { id: uuid(), ...readPolicy(c, body(req)), active: true, version: 1, updatedAt: nowIso() };
    c.t.policies.push(p);
    audit(c, 'expense.policy.create', 'expense_policy', p.id, null, p);
    save();
    return policyDto(p);
  });
  server.on('PATCH', '/admin/expense-policies/:id', (req) => {
    const c = need(req, 'expenses', 'policyManage');
    const p = c.t.policies.find((x) => x.id === req.params.id);
    if (!p) throw notFound('Policy');
    const b = body(req);
    checkVersion(b, p.version);
    Object.assign(p, readPolicy(c, b, p), { version: p.version + 1, updatedAt: nowIso() });
    audit(c, 'expense.policy.update', 'expense_policy', p.id, null, p);
    save();
    return policyDto(p);
  });
  server.on('POST', '/admin/expense-policies/:id/deactivate', (req) => {
    const c = need(req, 'expenses', 'policyManage');
    const p = c.t.policies.find((x) => x.id === req.params.id);
    if (!p) throw notFound('Policy');
    checkVersion(body(req), p.version);
    p.active = false;
    p.version++;
    p.updatedAt = nowIso();
    audit(c, 'expense.policy.deactivate', 'expense_policy', p.id, null);
    save();
    return policyDto(p);
  });
  server.on('POST', '/admin/expense-policies/:id/activate', (req) => {
    const c = need(req, 'expenses', 'policyManage');
    const p = c.t.policies.find((x) => x.id === req.params.id);
    if (!p) throw notFound('Policy');
    checkVersion(body(req), p.version);
    p.active = true;
    p.version++;
    p.updatedAt = nowIso();
    audit(c, 'expense_policy.activated', 'expense_policy', p.id, null);
    save();
    return policyDto(p);
  });
  /** §11.8 ExpenseExportRow. */
  const expenseExportRow = (c: Caller, x: MExport) => ({
    id: x.id,
    exportJobId: x.id,
    status: x.status,
    profile: x.profile ?? 'PAYROLL',
    format: x.format,
    rowCount: x.rowCount,
    claimCount: x.claimCount,
    fileId: x.status === 'DONE' ? `export-${x.id}` : null,
    fileName: x.status === 'DONE' ? `expenses-${dayOf(x.createdAt)}.csv` : null,
    markExported: x.markExported ?? false,
    createdBy: x.createdBy ? { id: x.createdBy, name: userName(c.tenantId, x.createdBy) } : null,
    createdAt: x.createdAt,
  });
  server.on('GET', '/admin/expense-exports', (req) => {
    const c = need(req, 'expenses', 'claimExport');
    const rows = c.t.exports.filter((x) => x.kind === 'EXPENSE').map((x) => expenseExportRow(c, x));
    const { page, pageSize } = pageArgs(req);
    return mockPage(rows, page, pageSize);
  });
  server.on('POST', '/admin/expense-exports', (req) => {
    const c = need(req, 'expenses', 'claimExport');
    const b = body(req);
    if (!isDate(b.from)) throw invalid('from', 'Required');
    if (!isDate(b.to) || b.to < b.from) throw invalid('to', 'Required');
    // §11.8: CSV only; XLSX → 400 NOT_SUPPORTED.
    if (b.format === 'XLSX') throw invalid('format', 'Only CSV is supported', 'NOT_SUPPORTED', { supported: ['CSV'] });
    if (b.format !== 'CSV') throw invalid('format', 'CSV');
    const profile = str(b.profile);
    if (!profile) throw invalid('profile', 'Required');
    if (!mockMasterValues(c.tenantId, 'expense_export_profile').some((v) => v.code === profile)) throw invalid('profile', 'Unknown export profile', 'INVALID_VALUE', { profile });
    const status = nstr(b.status) ?? 'APPROVED';
    const ok = inScope(c, 'claimExport');
    const picked = c.t.claims.filter((x) => ok(x.userId) && x.status === status && x.periodTo >= (b.from as string) && x.periodFrom <= (b.to as string));
    if (b.markExported === true) for (const x of picked) x.exportedAt = nowIso();
    const job: MExport = {
      id: uuid(),
      kind: 'EXPENSE',
      status: 'DONE',
      format: 'CSV',
      rowCount: picked.reduce((s, x) => s + x.items.length, 0),
      claimCount: picked.length,
      createdBy: c.userId,
      createdAt: nowIso(),
      profile,
      markExported: b.markExported === true,
    };
    if (b.markExported === true)
      for (const x of picked)
        x.history.push({
          id: uuid(),
          kind: 'EXPORTED',
          action: 'export',
          fromState: x.status,
          toState: x.status,
          comment: null,
          actorId: c.userId,
          at: job.createdAt,
          source: 'WEB',
          data: { exportId: job.id, profile },
        });
    c.t.exports.unshift(job);
    audit(c, 'expense.export', 'expense_export', job.id, null, { claims: picked.length, profile });
    save();
    return expenseExportRow(c, job);
  });

  /* ---------- §10.1 team live ---------- */
  server.on('GET', '/admin/team/live', (req) => {
    const c = need(req, null, 'teamLive');
    const root = qp(req, 'rootUserId') ?? c.userId;
    const depthMax = Math.min(6, Math.max(1, Number(qp(req, 'depth') ?? 2)));
    const ok = inScope(c, 'teamLive');
    if (root !== c.userId && !ok(root)) throw notFound('Employee');
    const all = users(c.tenantId);
    const bossOf = new Map(all.map((u) => [u.id, managerOf(c.tenantId, u.id)]));
    const people: { userId: string; depth: number }[] = [];
    let frontier = [root];
    for (let depth = 1; depth <= depthMax && frontier.length; depth++) {
      const next = all.filter((u) => u.id !== root && frontier.includes(bossOf.get(u.id) ?? '') && ok(u.id) && !people.some((p) => p.userId === u.id)).map((u) => u.id);
      for (const id of next) people.push({ userId: id, depth });
      frontier = next;
    }
    const d0 = today();
    const show = { att: has(c, 'attView'), gps: has(c, 'gpsLive'), visits: has(c, 'visitView') };
    const rows = people.map(({ userId, depth }) => {
      const d = c.t.days.find((x) => x.userId === userId && x.date === d0);
      const vs = c.t.visits.filter((v) => v.userId === userId && v.date === d0);
      // §11.10 attendance state: NOT_CHECKED_IN | CHECKED_IN | ON_BREAK | CHECKED_OUT.
      const st = d?.checkOutAt ? 'CHECKED_OUT' : d?.checkInAt ? 'CHECKED_IN' : 'NOT_CHECKED_IN';
      const trk = show.gps ? statusOf(c, d) : null;
      const overdue = has(c, 'taskView') ? c.t.tasks.filter((x) => x.assigneeId === userId && !['CLOSED', 'CANCELLED'].includes(x.status) && x.dueAt < nowIso()).length : null;
      const flags: string[] = [];
      if (d?.lateMinutes) flags.push('LATE');
      if (st === 'NOT_CHECKED_IN') flags.push('NOT_CHECKED_IN');
      if (trk === 'OFFLINE') flags.push('OFFLINE');
      if (trk === 'GPS_OFF' || d?.flags.includes('GPS_OFF')) flags.push('GPS_OFF');
      if (d?.flags.includes('MOCK_LOCATION')) flags.push('MOCK_LOCATION');
      if (overdue) flags.push('TASKS_OVERDUE');
      return {
        userId,
        name: userName(c.tenantId, userId) ?? '—',
        employeeCode: userCode(c.tenantId, userId),
        levelName: mockReportingChain(c.tenantId, userId)[0]?.nodeName ?? null,
        managerUserId: bossOf.get(userId) ?? null,
        depth,
        directReports: all.filter((u) => bossOf.get(u.id) === userId).length,
        attendance: show.att ? { state: st, checkInAt: d?.checkInAt ?? null, lateMinutes: d?.lateMinutes ?? null } : null,
        tracking: trk
          ? {
              status: trk,
              lastSeenAt: d?.checkInAt && !d.checkOutAt ? new Date(Date.parse(nowIso()) - 4 * 60_000).toISOString() : (d?.checkOutAt ?? null),
              batteryPct: d?.checkInAt ? 100 - (hashString(userId) % 70) : null,
            }
          : null,
        visits: show.visits
          ? {
              planned: vs.filter((v) => v.source === 'PLANNED').length,
              done: vs.filter((v) => v.status === 'COMPLETED').length,
              ...doneSplit(vs),
              missed: vs.filter((v) => v.status === 'MISSED').length,
              inProgress: vs.filter((v) => v.status === 'IN_PROGRESS').length,
            }
          : null,
        tasks: overdue === null ? null : { overdue },
        exceptions: null,
        flags,
      };
    });
    if (show.gps) access(c, 'LIVE_VIEW', null, d0, d0);
    save();
    const { page, pageSize } = pageArgs(req, 200);
    return { generatedAt: nowIso(), root: { id: root, name: userName(c.tenantId, root) ?? '—' }, people: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize };
  });
}
