/**
 * In-browser mock of the Phase 8 contract (PHASE8_CONTRACT §1–§6; ./api for the paths) for VITE_API_MODE=mock:
 * planning periods (idempotent generator), monthly / weekly plans with items, versions, the default plan workflow
 * (DRAFT → SUBMITTED → APPROVED → IN_PROGRESS → COMPLETED; SUBMITTED → REJECTED → DRAFT) with approvals one level up
 * the reporting tree (decided on POST /approvals/requests/:id/actions), locks and change requests with a diff, builder
 * support (candidates with filters + map lasso, templates, recurrences, copy, impact preview), daily publish creating
 * visits, targets cascading along the reporting tree (409 EXCEEDS_PARENT) with Target / Planned / Actual / Gap /
 * Achievement, exceptions (missed, pending sweep, absence) with reschedule / reassign / carry forward / cancel /
 * escalate and carry-forward chains (auto-escalation at the policy count), absence replanning, issues with SLA and
 * escalation, and the week closure (frozen summary, next week's input).
 *
 * Server rules mirrored here (a permissive mock hides bugs): every route needs its permission set (./perms) and module
 * (`beat_planning` / `targets`); data scope follows the caller's grant for the route's keys; writes carry `version`
 * (409 VERSION_CONFLICT) and `reason` where the contract says so. Workflow states, missed reasons, target types and
 * policy defaults are seed data of this mock (the server reads them from its workflow / masters / policy tables).
 * State per organization lives in localStorage (`mockPlanning.v3`), seeded from the Phase 7 mock (customers, beats).
 */
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { uuid } from '@/lib/utils';
import { addDays, orgDayOf } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { addMockImpliedGrants, authzOf, mockAppendAudit, mockOrgPolicyValues, mockUsersWithRoleKey, mockVisibleUsers } from '@/features/rbac/mock';
import { mockHierarchyState, mockReportingChain, mockSubtreeNodeIds, mockTreeNodes } from '@/features/hierarchy/mock';
import { REPORTING_TREE, TERRITORY_TREE } from '@/features/hierarchy/schemas';
import { mockMasterCodes, mockMasterValues, setMockExternalApprovals } from '@/features/studio/mock';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { PERMS8, P8_IMPLIED_GRANTS, type Perm8 } from './perms';
import { inPolygon } from './geo';

const KEY = 'mockPlanning.v3';

/* ---------------- seed data of this mock (server: workflow / masters / policy tables) ---------------- */
const L = (en: string, hi: string, mr: string) => ({ en, hi, mr });
/** Default `plan` workflow states (server: published workflow seed). */
const PLAN_STATES: Record<string, { labels: Record<string, string>; category: string }> = {
  DRAFT: { labels: L('Draft', 'ड्राफ़्ट', 'मसुदा'), category: 'OPEN' },
  SUBMITTED: { labels: L('Submitted', 'जमा', 'सादर'), category: 'OPEN' },
  APPROVED: { labels: L('Approved', 'स्वीकृत', 'मंजूर'), category: 'IN_PROGRESS' },
  IN_PROGRESS: { labels: L('In progress', 'प्रगति में', 'प्रगतीपथावर'), category: 'IN_PROGRESS' },
  COMPLETED: { labels: L('Completed', 'पूर्ण', 'पूर्ण'), category: 'DONE' },
  REJECTED: { labels: L('Rejected', 'अस्वीकृत', 'नाकारले'), category: 'CANCELLED' },
  CANCELLED: { labels: L('Cancelled', 'रद्द', 'रद्द'), category: 'CANCELLED' },
};
/** §11.1 default `plan` workflow (seed v1; organization data on the server). `perm` = any of these Phase 8 sets. */
const PLAN_MOVES: { action: string; from: string[]; to: string; labels: Record<string, string>; perm: Perm8[]; reasonRequired?: boolean; kinds?: string[] }[] = [
  { action: 'submit', from: ['DRAFT'], to: 'SUBMITTED', labels: L('Submit for approval', 'स्वीकृति हेतु भेजें', 'मंजुरीसाठी पाठवा'), perm: ['planSubmit'] },
  { action: 'withdraw', from: ['SUBMITTED'], to: 'DRAFT', labels: L('Withdraw', 'वापस लें', 'मागे घ्या'), perm: ['planSubmit'] },
  { action: 'approve', from: ['SUBMITTED'], to: 'APPROVED', labels: L('Approve', 'स्वीकृत करें', 'मंजूर करा'), perm: ['planApprove'] },
  { action: 'reject', from: ['SUBMITTED'], to: 'REJECTED', labels: L('Reject', 'अस्वीकार करें', 'नाकारा'), perm: ['planApprove'], reasonRequired: true },
  { action: 'reopen', from: ['REJECTED'], to: 'DRAFT', labels: L('Reopen for correction', 'सुधार हेतु खोलें', 'दुरुस्तीसाठी उघडा'), perm: ['planEdit', 'planSubmit'] },
  { action: 'publish', from: ['APPROVED'], to: 'IN_PROGRESS', labels: L('Publish', 'प्रकाशित करें', 'प्रकाशित करा'), perm: ['planPublish'] },
  { action: 'publish', from: ['DRAFT'], to: 'IN_PROGRESS', labels: L('Publish', 'प्रकाशित करें', 'प्रकाशित करा'), perm: ['planPublish'], kinds: ['DAY'] },
  { action: 'start', from: ['APPROVED'], to: 'IN_PROGRESS', labels: L('Start', 'शुरू करें', 'सुरू करा'), perm: ['planPublish'] },
  { action: 'complete', from: ['IN_PROGRESS'], to: 'COMPLETED', labels: L('Complete', 'पूर्ण करें', 'पूर्ण करा'), perm: ['periodClose'] },
  { action: 'cancel', from: ['DRAFT', 'SUBMITTED', 'APPROVED'], to: 'CANCELLED', labels: L('Cancel plan', 'योजना रद्द करें', 'योजना रद्द करा'), perm: ['planEdit'], reasonRequired: true },
];
const ISSUE_STATES: Record<string, { labels: Record<string, string>; category: string }> = {
  OPEN: { labels: L('Open', 'खुला', 'उघडे'), category: 'OPEN' },
  IN_PROGRESS: { labels: L('In progress', 'प्रगति में', 'प्रगतीपथावर'), category: 'IN_PROGRESS' },
  RESOLVED: { labels: L('Resolved', 'हल', 'सोडवले'), category: 'DONE' },
  CLOSED: { labels: L('Closed', 'बंद', 'बंद'), category: 'DONE' },
};
const ISSUE_MOVES: { action: string; from: string[]; to: string; labels: Record<string, string>; who: 'ASSIGNEE' | 'RAISER' | 'ANY'; commentRequired?: boolean }[] = [
  { action: 'start', from: ['OPEN'], to: 'IN_PROGRESS', labels: L('Start working', 'काम शुरू करें', 'काम सुरू करा'), who: 'ASSIGNEE' },
  { action: 'resolve', from: ['OPEN', 'IN_PROGRESS'], to: 'RESOLVED', labels: L('Resolve', 'हल करें', 'सोडवा'), who: 'ASSIGNEE', commentRequired: true },
  { action: 'reopen', from: ['RESOLVED'], to: 'OPEN', labels: L('Reopen', 'फिर से खोलें', 'पुन्हा उघडा'), who: 'RAISER', commentRequired: true },
  { action: 'close', from: ['RESOLVED'], to: 'CLOSED', labels: L('Close', 'बंद करें', 'बंद करा'), who: 'ANY' },
];
/** target_type metadata (server seed: master metadata unit / aggregation). */
const TARGET_META: Record<string, { unit: 'CURRENCY' | 'COUNT' | 'PERCENT'; aggregation: 'SUM' | 'AVG'; kpiKey: string | null }> = {
  SALES: { unit: 'CURRENCY', aggregation: 'SUM', kpiKey: 'sales_value' },
  VISIT: { unit: 'COUNT', aggregation: 'SUM', kpiKey: 'completed_visits' },
  COLLECTION: { unit: 'CURRENCY', aggregation: 'SUM', kpiKey: 'collection_value' },
  NEW_CUSTOMER: { unit: 'COUNT', aggregation: 'SUM', kpiKey: 'new_customers' },
  COVERAGE: { unit: 'PERCENT', aggregation: 'AVG', kpiKey: 'coverage_pct' },
  ACTIVITY: { unit: 'COUNT', aggregation: 'SUM', kpiKey: 'activities_done' },
};
/** Policy defaults (§2 / §5): `planning.*` (server: policy fields). */
const POLICY_DEFAULTS = { maxVisitsPerDay: 20, allowDuplicateVisits: false, carryForwardEscalateAfter: 3, issueSlaHours: 24 };

/* ---------------- state ---------------- */
interface MPeriod {
  id: string;
  kind: 'MONTH' | 'WEEK' | 'DAY';
  startDate: string;
  endDate: string;
  parentId: string | null;
  status: 'OPEN' | 'CLOSED';
  closedAt: string | null;
  closedBy: string | null;
}
/** §11.1 period label. */
const periodLabel = (p: MPeriod) => (p.kind === 'MONTH' ? p.startDate.slice(0, 7) : p.kind === 'WEEK' ? `${p.startDate} – ${p.endDate}` : p.startDate);
/** Server LIVE_ITEM_STATES (plans.service.ts) and the plan-stops cap of an approval detail. */
const LIVE_ITEM_STATES = ['PLANNED', 'EXECUTED', 'MISSED', 'PENDING'];
const PLAN_STOPS_MAX = 500;
/** §11.13: an approval item's facts with nothing known. */
const NO_FACTS = { leaveTypeCode: null, from: null, to: null, date: null, days: null, kindCode: null, reasonCode: null, categoryCode: null, purposeCode: null, dueAt: null, number: null };
interface MItem {
  id: string;
  planId: string;
  itemType: 'VISIT' | 'COMMITMENT' | 'ACTIVITY';
  /** DAY plan items: the weekly item they were copied from (§11.2). */
  sourceItemId?: string | null;
  endDate: string | null;
  metricCode: string | null;
  value: number | null;
  /** COMMITMENT: the target / target share it is for (§11.1 `targetRef`). */
  targetRef?: string | null;
  /** A monthly commitment for the whole period (no day): `date` holds the period start, the API answers null. */
  noDate?: boolean;
  version: number;
  customerId: string | null;
  title: string | null;
  beatId: string | null;
  date: string;
  sequence: number;
  timeFrom: string | null;
  timeTo: string | null;
  purposeCode: string | null;
  priorityCode: string | null;
  expectedOutcome: string | null;
  source: string;
  originItemId: string | null;
  carryCount: number;
  history: { date: string; userName: string | null; reason: string | null; decision: string | null }[];
  visitId: string | null;
  removed?: boolean;
}
interface MApproval {
  id: string;
  /** MOVE: a planned move (entity `carry_forward`, subject = the PLANNED_MOVE exception). */
  kind: 'PLAN' | 'CHANGE' | 'MOVE';
  subjectId: string;
  /** MOVE: the engine action (`reassign` same week, `carry_forward` into a later week). */
  action?: string;
  approverIds: string[];
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  version: number;
  ops: Record<string, unknown>;
  requesterId: string;
  createdAt: string;
  comment?: string | null;
  decidedAt?: string | null;
  /** P11-C50: a plan's load warnings at submission (`record.data.warnings`). */
  warnings?: unknown[];
  decidedBy?: string | null;
}
interface MPlan {
  id: string;
  kind: 'MONTH' | 'WEEK' | 'DAY';
  title: string;
  notes: string | null;
  publishedAt: string | null;
  parentPlanId: string | null;
  periodId: string;
  nodeId: string | null;
  ownerUserId: string | null;
  status: string;
  version: number;
  lockedAt: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  updatedAt: string;
  createdBy: string;
  /** §11.9.7 `plans.origin`: OWN only for a plan made through the phone's own-plan route (`POST /mobile/plans/day`). */
  origin?: 'OWN' | null;
  approvalId: string | null;
  rejectionComment: string | null;
}
interface MVersion {
  planId: string;
  status?: string;
  version: number;
  at: string;
  action: string;
  actorId: string | null;
  itemCount: number;
  comment: string | null;
  /** P11-C50: SUBMIT versions carry the submission's load warnings. */
  warnings?: unknown[];
}
interface MTemplate {
  id: string;
  name: string;
  labels: Record<string, string>;
  ownerUserId: string | null;
  /** §11.2 PlanTemplateItem. */
  items: {
    weekday: number;
    customerId: string;
    sequence: number | null;
    purposeCode: string | null;
    priorityCode: string | null;
    timeFrom: string | null;
    timeTo: string | null;
    expectedOutcome: string | null;
  }[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  version: number;
  deleted?: boolean;
}
/** §11.2 PlanRecurrence: one customer, one pattern. */
interface MRecurrence {
  id: string;
  ownerUserId: string;
  customerId: string;
  pattern: 'WEEKLY' | 'EVERY_N_WEEKS' | 'MONTHLY_DAY';
  weekday: number | null;
  intervalWeeks: number | null;
  dayOfMonth: number | null;
  startDate: string;
  endDate: string | null;
  purposeCode: string | null;
  priorityCode: string | null;
  timeFrom: string | null;
  timeTo: string | null;
  active: boolean;
  version: number;
  deleted?: boolean;
}
interface MChange {
  id: string;
  planId: string;
  requestedBy: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  /** §11.1 `diff { add, remove, update }` (add rows also name the customer for the reader). */
  add: Record<string, unknown>[];
  remove: string[];
  update: { id: string; patch: Record<string, unknown> }[];
  approvalId: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionComment: string | null;
  planVersion: number;
  appliedVersion: number | null;
  version: number;
  createdAt: string;
}
interface MVisit {
  id: string;
  itemId: string;
  userId: string;
  customerId: string | null;
  date: string;
  sequence: number;
  status: 'OPEN' | 'COMPLETED' | 'MISSED' | 'CANCELLED';
  productive: boolean;
  orderValue: number;
  collection: number;
}
interface MTarget {
  id: string;
  periodId: string;
  typeCode: string;
  nodeId: string;
  value: number;
  notes: string | null;
  /** State of the `target` workflow (§11.9). */
  status: string;
  approvalId: string | null;
  /** Who sent it for approval (cannot decide it, SEC8-M1). */
  submittedBy?: string | null;
  publishedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
/** §11.3 share of a target: a child node or a person placed at the parent's node. */
interface MAlloc {
  id: string;
  targetId: string;
  parentAllocationId: string | null;
  nodeId: string | null;
  userId: string | null;
  value: number;
  version: number;
  deleted?: boolean;
  updatedAt: string;
}
interface MTargetHist {
  id: string;
  targetId: string;
  action: string;
  allocationId: string | null;
  before: unknown;
  after: unknown;
  reason: string | null;
  actorId: string | null;
  at: string;
}
interface MException {
  id: string;
  kind: 'MISSED' | 'PENDING' | 'ABSENCE' | 'PRESENT_NO_VISIT' | 'PLANNED_MOVE';
  status: 'OPEN' | 'ACTIONED' | 'CLOSED';
  userId: string;
  customerId: string | null;
  date: string;
  reasonCode: string | null;
  remark: string | null;
  ownerUserId: string | null;
  itemId: string | null;
  visitId: string | null;
  createdAt: string;
  version: number;
  /** §11.4 (defaults: 0, SYNC / JOB / USER by kind, none, createdAt). */
  escalationLevel?: number;
  source?: string;
  approvalRequestId?: string | null;
  /** The move waiting for approval (applied when approved). */
  pendingAction?: Record<string, unknown> | null;
  replanningEventId?: string | null;
  updatedAt?: string;
}
interface MExAction {
  id: string;
  exceptionId: string;
  action: string;
  at: string;
  actorId: string | null;
  newDate: string | null;
  newUserId: string | null;
  remark: string | null;
  reason?: string | null;
  params?: Record<string, unknown>;
  newItemId?: string | null;
}
interface MCarry {
  id: string;
  exceptionId?: string | null;
  originItemId: string;
  itemId: string;
  newItemId: string | null;
  originalDate: string;
  originalUserId: string;
  customerId: string | null;
  reasonCode: string | null;
  decision: string;
  newDate: string | null;
  newUserId: string | null;
  remark: string | null;
  actorId: string | null;
  at: string;
  /** Phase 9 §9: a waiting record reassigned directly is closed by the next record of the chain. */
  supersededBy?: string | null;
}
interface MReplan {
  id: string;
  userId: string;
  fromDate: string;
  toDate: string;
  reason: string | null;
  remark: string | null;
  trigger: string;
  status: 'OPEN' | 'DONE' | 'CANCELLED';
  ownerUserId: string;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  version: number;
}
interface MIssue {
  id: string;
  title: string;
  /** Description ('' = none). */
  body: string;
  typeCode: string | null;
  status: string;
  /** null = raised by the system. */
  raisedBy: string | null;
  assigneeId: string | null;
  customerId: string | null;
  visitId?: string | null;
  exceptionId?: string | null;
  escalationLevel: number;
  dueAt: string | null;
  resolvedAt?: string | null;
  comments: { id: string; authorId: string | null; body: string; at: string; kind: string; metadata?: Record<string, unknown> }[];
  createdAt: string;
  updatedAt: string;
  version: number;
}
interface MClosure {
  id: string;
  periodId: string;
  status: 'RUNNING' | 'DONE';
  /** null = the maintenance job. */
  closedBy: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  employees: number;
  pendingFlagged: number;
  carriedForward: number;
  plansCompleted: number;
  totals: Record<string, number>;
  /** Milliseconds per closure step (§11.6 WeekClosureRow.timings). */
  timings?: Record<string, number>;
  /** Frozen per-employee figures (append-only). */
  summaries: ({ userId: string; userName: string; nodeId: string | null; nodeName: string | null } & Record<string, unknown> & {
      employees: number;
      planned: number;
      /** B4b: absent in a summary frozen before it (the server reads NULL as `planned`). */
      plannedToDate?: number;
      completed: number;
      missed: number;
      pending: number;
      carriedForward: number;
      rescheduled: number;
      reassigned: number;
      unplanned: number;
      sales: number;
      collection: number;
      coveragePct: number | null;
      productivePct: number | null;
      adherencePct: number | null;
      target: number | null;
      achievementPct: number | null;
      gap: number | null;
    })[];
}
interface TPlan {
  periods: MPeriod[];
  plans: MPlan[];
  items: MItem[];
  versions: MVersion[];
  approvals: MApproval[];
  templates: MTemplate[];
  recurrences: MRecurrence[];
  changes: MChange[];
  published: Record<string, { at: string; by: string | null }>;
  visits: MVisit[];
  targets: MTarget[];
  targetHistory: MTargetHist[];
  allocations: MAlloc[];
  exceptions: MException[];
  exActions: MExAction[];
  carries: MCarry[];
  replans: MReplan[];
  issues: MIssue[];
  closures: MClosure[];
  seq: Record<string, number>;
  seeded: boolean;
  /**
   * Stand-in for an organization approval rule on entity `carry_forward` (actions `reassign` / `carry_forward`): when
   * on, a planned move that reassigns or crosses into a later week waits for approval (e2e: __bp.moveApprovalRule).
   */
  moveApprovalRule?: boolean;
  /**
   * Stand-in for the seeded approval rule `plan_daily_own` (§11.9.6): on unless switched off, a submitted own daily plan
   * opens an approval request for the person's manager; off = an organization without that rule (the plan waits on the
   * plan itself; e2e: __bp.ownDayRule).
   */
  ownDayRule?: boolean;
}
interface MockState {
  tenants: Record<string, TPlan>;
}
let state: MockState = { tenants: {} };
let persist = true;
const save = () => {
  if (persist) saveJSON(KEY, state);
};
let nowFn: () => Date = () => new Date();
/** Test hook: the mock's clock. */
export function setMockPlanningNow(fn: (() => Date) | null) {
  nowFn = fn ?? (() => new Date());
}
export function mockPlanningState(): MockState {
  return state;
}
/** Test hook: turns the mock's planned-move approval rule on / off for a tenant. */
export function mockSetMoveApprovalRule(tenantId: string, on: boolean) {
  tenantState(tenantId).moveApprovalRule = on;
  save();
}
/** E2E hook (dev only, __bp.weekBeingClosed): the next closing meets another one of the same week that is still running. */
let weekBeingClosed = false;
export function mockWeekBeingClosed() {
  weekBeingClosed = true;
}
export function mockSetOwnDayRule(tenantId: string, on: boolean) {
  tenantState(tenantId).ownDayRule = on;
  save();
}
const nowIso = () => nowFn().toISOString();
const today = () => orgDayOf(nowFn());
/** The organization's day of an instant (filters, due days, file names), like the server — never its UTC date. */
const dayOf = (iso: string) => orgDayOf(new Date(iso));
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (path: string, message: string, code?: string) => err('VALIDATION_FAILED', 'Invalid request', 400, [{ path, message, ...(code ? { code } : {}) }]);
const notFound = (what: string) => err('NOT_FOUND', `${what} not found`, 404);
const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const nstr = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const isRealDate = (d: string) => DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const dateOf = (v: unknown, path: string) => {
  const d = str(v);
  if (!isRealDate(d)) throw invalid(path, 'A date (YYYY-MM-DD) is required');
  return d;
};
const reasonOf = (b: Record<string, unknown>, key = 'reason') => {
  const r = str(b[key]);
  if (!r) throw invalid(key, 'A reason is required');
  if (r.length > 500) throw invalid(key, 'At most 500 characters');
  return r;
};
const checkVersion = (b: Record<string, unknown>, current: number) => {
  if (typeof b.version !== 'number') throw invalid('version', 'Required');
  if (b.version !== current) throw err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
};
const strictKeys = (b: Record<string, unknown>, allowed: string[]) => {
  for (const k of Object.keys(b)) if (!allowed.includes(k)) throw invalid(k, 'Unrecognized key');
};
/** ISO weekday 1–7 of a date. */
const isoDow = (d: string) => ((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
const WD = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const monthStart = (d: string) => `${d.slice(0, 8)}01`;
const monthEnd = (d: string) => {
  const [y, m] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const datesOf = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 62; d = addDays(d, 1)) out.push(d);
  return out;
};
const round2 = (v: number) => Math.round(v * 100) / 100;

/* ---------------- tenant helpers ---------------- */
function tenantState(tenantId: string): TPlan {
  if (!state.tenants[tenantId]) {
    state.tenants[tenantId] = {
      periods: [],
      plans: [],
      items: [],
      versions: [],
      approvals: [],
      templates: [],
      recurrences: [],
      changes: [],
      published: {},
      visits: [],
      targets: [],
      targetHistory: [],
      allocations: [],
      exceptions: [],
      exActions: [],
      carries: [],
      replans: [],
      issues: [],
      closures: [],
      seq: {},
      seeded: false,
    };
  }
  return state.tenants[tenantId];
}
const core = (tenantId: string): ReturnType<typeof mockOrgCoreTenant> | undefined => mockOrgCoreTenant(tenantId);
const weekStartIso = (tenantId: string) => core(tenantId)?.settings.weekStart ?? 1;
const weekStartOf = (tenantId: string, d: string) => {
  const ws = weekStartIso(tenantId);
  return addDays(d, -((isoDow(d) - ws + 7) % 7));
};
const policy = (tenantId: string) => {
  const v = mockOrgPolicyValues(tenantId);
  const num = (k: string, d: number) => (typeof v[k] === 'number' ? (v[k] as number) : d);
  return {
    maxVisitsPerDay: num('planning.maxVisitsPerDay', POLICY_DEFAULTS.maxVisitsPerDay),
    allowDuplicateVisits: typeof v['planning.allowDuplicateVisits'] === 'boolean' ? (v['planning.allowDuplicateVisits'] as boolean) : POLICY_DEFAULTS.allowDuplicateVisits,
    carryForwardEscalateAfter: num('planning.carryForwardEscalateAfter', POLICY_DEFAULTS.carryForwardEscalateAfter),
    issueSlaHours: num('planning.issueSlaHours', POLICY_DEFAULTS.issueSlaHours),
  };
};
/** §11.9 PlanPolicyView. */
const policyView = (tenantId: string) => {
  const p = policy(tenantId);
  const v = mockOrgPolicyValues(tenantId);
  return {
    maxVisitsPerDay: p.maxVisitsPerDay,
    allowDuplicateVisits: p.allowDuplicateVisits,
    carryForwardEscalateAfter: p.carryForwardEscalateAfter,
    reapproveOnEdit: typeof v['planning.reapproveOnEdit'] === 'boolean' ? (v['planning.reapproveOnEdit'] as boolean) : true,
  };
};
/** §11.10 planning.commitmentOverTarget: WARN (default) or BLOCK. */
const commitmentPolicy = (tenantId: string): 'WARN' | 'BLOCK' => (mockOrgPolicyValues(tenantId)['planning.commitmentOverTarget'] === 'BLOCK' ? 'BLOCK' : 'WARN');
const orgPlanning = (tenantId: string) => core(tenantId)?.settings.planning ?? { daysAhead: 7, lockTime: '09:00', sameDayChange: 'APPROVAL' as const };
const users = (tenantId: string) => mockTenantUsers(tenantId).filter((u) => u.status === 'ACTIVE');
const userName = (tenantId: string, id: string | null | undefined) => (id ? (mockTenantUsers(tenantId).find((u) => u.id === id)?.name ?? null) : null);
const ref = (tenantId: string, id: string | null | undefined) => (id ? { id, name: userName(tenantId, id) ?? id } : null);
const customerOf = (tenantId: string, id: string | null) => (id ? (core(tenantId)?.customers.find((c) => c.id === id && !c.deleted) ?? null) : null);
const isActiveCustomer = (tenantId: string, id: string | null) => {
  const c = customerOf(tenantId, id);
  if (!c) return false;
  const meta = mockMasterValues(tenantId, 'customer_status').find((v) => v.code === c.status)?.metadata;
  return meta?.active !== false;
};
/** Weekly offs (org working days) and holidays (org-wide) of a date (§2 generation, calendar shading). */
const blockedOf = (tenantId: string, d: string): { kind: string; label: string | null } | null => {
  const c = core(tenantId);
  const working = c?.settings.workingDays ?? [1, 2, 3, 4, 5, 6];
  if (!working.includes(isoDow(d))) return { kind: 'WEEKLY_OFF', label: null };
  const h = c?.holidays.find((x) => !x.deleted && x.date === d && !x.calendarId && !x.territoryNodeId);
  if (h) return { kind: 'HOLIDAY', label: h.name };
  return null;
};
const absentOn = (t: TPlan, userId: string, d: string) => t.replans.some((r) => r.status !== 'CANCELLED' && r.userId === userId && r.fromDate <= d && r.toDate >= d);
/** Next manager up (back traversal on the reporting tree); fallback approver role holders when nobody is found. */
const managersOf = (tenantId: string, userId: string, levels = 1): string[] => {
  const chain = mockReportingChain(tenantId, userId);
  const at = chain[levels];
  const people = (at?.people ?? []).map((p) => p.userId).filter((u) => u !== userId);
  return people.length ? [...new Set(people)] : mockUsersWithRoleKey(tenantId, 'ORG_ADMIN').filter((u) => u !== userId);
};
const nodeOfUser = (tenantId: string, userId: string) => mockReportingChain(tenantId, userId)[0]?.nodeId ?? null;
const peopleAt = (tenantId: string, nodeId: string): string[] => {
  const h = mockHierarchyState().tenants[tenantId];
  const d = today();
  return [
    ...new Set(
      (h?.assignments ?? []).filter((a) => a.treeKey === REPORTING_TREE && a.nodeId === nodeId && a.effectiveFrom <= d && (a.effectiveTo === null || a.effectiveTo >= d)).map((a) => a.userId),
    ),
  ];
};
const usersInSubtree = (tenantId: string, nodeId: string): Set<string> => {
  const ids = mockSubtreeNodeIds(tenantId, nodeId);
  const out = new Set<string>();
  for (const n of ids) for (const u of peopleAt(tenantId, n)) out.add(u);
  return out;
};
/** People who do field work (FIELD / TEAM LEADER templates; everyone else when there are none). */
const fieldUsers = (tenantId: string) => {
  const all = users(tenantId);
  const field = all.filter((u) => u.roleKeys.some((k) => /FIELD|SALES_EXEC|MERCHANDISER|TEAM_LEADER/.test(k)));
  return field.length ? field : all.filter((u) => !u.roleKeys.includes('ORG_ADMIN'));
};

/* ---------------- periods (§1: idempotent generator) ---------------- */
function ensurePeriods(tenantId: string, t: TPlan, around: string) {
  const from = monthStart(addDays(monthStart(around), -40));
  let changed = false;
  for (let m = from, i = 0; i < 5; i++, m = monthStart(addDays(monthEnd(m), 1))) {
    let month = t.periods.find((p) => p.kind === 'MONTH' && p.startDate === m);
    if (!month) {
      month = { id: uuid(), kind: 'MONTH', startDate: m, endDate: monthEnd(m), parentId: null, status: 'OPEN', closedAt: null, closedBy: null };
      t.periods.push(month);
      changed = true;
    }
    for (let w = weekStartOf(tenantId, m); w <= month.endDate; w = addDays(w, 7)) {
      if (t.periods.some((p) => p.kind === 'WEEK' && p.startDate === w)) continue;
      // A week belongs to the month holding its first day.
      const parent = t.periods.find((p) => p.kind === 'MONTH' && p.startDate <= w && p.endDate >= w);
      t.periods.push({ id: uuid(), kind: 'WEEK', startDate: w, endDate: addDays(w, 6), parentId: parent?.id ?? month.id, status: 'OPEN', closedAt: null, closedBy: null });
      changed = true;
    }
  }
  if (changed) save();
}
/** §11.1 PlanningPeriod (closedBy is a user id; label is display text built from the dates). */
const periodDto = (_tenantId: string, p: MPeriod) => ({
  id: p.id,
  kind: p.kind,
  startDate: p.startDate,
  endDate: p.endDate,
  parentId: p.parentId,
  status: p.status,
  label: periodLabel(p),
  closedAt: p.closedAt,
  closedBy: p.closedBy,
  version: p.closedAt ? 2 : 1,
});
/** The DAY period of a date (created on demand under its week). */
function dayPeriod(t: TPlan, d: string): MPeriod {
  let p = t.periods.find((x) => x.kind === 'DAY' && x.startDate === d);
  if (!p) {
    const w = weekOf(t, d);
    p = { id: uuid(), kind: 'DAY', startDate: d, endDate: d, parentId: w?.id ?? null, status: w?.status ?? 'OPEN', closedAt: null, closedBy: null };
    t.periods.push(p);
  }
  return p;
}
/** Locale-neutral period code of a plan request title (ISO week / month / day). */
function periodCode(kind: string, start: string): string {
  if (kind === 'DAY') return start;
  if (kind === 'MONTH') return start.slice(0, 7);
  const d = new Date(`${start}T00:00:00Z`);
  const thu = new Date(d);
  thu.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
  const year = thu.getUTCFullYear();
  const week = Math.ceil(((thu.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}
const weekOf = (t: TPlan, d: string) => t.periods.find((p) => p.kind === 'WEEK' && p.startDate <= d && p.endDate >= d) ?? null;

/* ---------------- authorization ---------------- */
export interface PlanningMockAuth {
  tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean };
}
interface Caller {
  tenantId: string;
  userId: string;
  t: TPlan;
  perms: Set<string>;
  name: string | null;
}

/* ---------------- install ---------------- */
/** Labels of the exception actions as the server's master list `exception_action` seeds them (§11.9). */
const EX_ACTION_LABELS: Record<string, Record<string, string>> = {
  RESCHEDULE: L('Reschedule', 'पुनर्निर्धारित करें', 'पुन्हा ठरवा'),
  REASSIGN: L('Reassign', 'दूसरे को सौंपें', 'दुसऱ्याला सोपवा'),
  CARRY_FORWARD: L('Carry forward', 'आगे बढ़ाएँ', 'पुढे न्या'),
  CANCEL: L('Cancel the work', 'काम रद्द करें', 'काम रद्द करा'),
  CLOSE: L('Close', 'बंद करें', 'बंद करा'),
  ESCALATE: L('Escalate', 'ऊपर भेजें', 'वर पाठवा'),
};

export function installPlanningMock(server: MockServer, auth: PlanningMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };
  addMockImpliedGrants(P8_IMPLIED_GRANTS);

  const need = (req: MockRequest, module: 'beat_planning' | 'targets', ...sets: Perm8[]): Caller => {
    const c = auth.tenantCaller(req);
    const mods = mockEnabledModules(c.tenantId);
    if (mods && !mods.has(module)) throw err('MODULE_NOT_ENABLED', 'This module is not enabled for your organization', 403, { module });
    const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
    const keys = sets.flatMap((s) => PERMS8[s]);
    if (!keys.some((k) => perms.has(k))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: keys[0] });
    const t = tenantState(c.tenantId);
    ensurePeriods(c.tenantId, t, today());
    seed(c.tenantId, t);
    sweep(c.tenantId, t);
    expireOwnPlans(c.tenantId, t);
    return { tenantId: c.tenantId, userId: c.userId, t, perms, name: userName(c.tenantId, c.userId) };
  };
  const has = (c: Caller, s: Perm8) => PERMS8[s].some((k) => c.perms.has(k));
  /** People the caller may see for a permission set (data scope of the grant). */
  const visible = (c: Caller, s: Perm8) =>
    mockVisibleUsers(
      c.tenantId,
      c.userId,
      PERMS8[s].filter((k) => c.perms.has(k)),
    );
  const sees = (c: Caller, s: Perm8, userId: string | null) => {
    if (!userId) return true;
    const v = visible(c, s);
    return v === 'ALL' || v.has(userId);
  };
  const audit = (c: Caller, action: string, entity: string, entityId: string | null, reason: string | null, after?: unknown, before?: unknown) =>
    mockAppendAudit(c.tenantId, { action, entity, entityId, actorUserId: c.userId, actorName: c.name, reason, after: after ?? null, before: before ?? null });

  /* ---------- plans ---------- */
  const itemsOf = (t: TPlan, planId: string) => t.items.filter((i) => i.planId === planId && !i.removed).sort((a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence);
  const stateDto = (key: string, map = PLAN_STATES) => ({ key, labels: map[key]?.labels ?? { en: key }, category: map[key]?.category ?? 'OPEN' });
  const periodOf = (t: TPlan, id: string) => t.periods.find((p) => p.id === id);
  /** §11.9.7: an own plan = made through the own-plan route (origin OWN) and owned; never a plan made on the web. */
  const isOwnPlan = (p: MPlan) => p.ownerUserId !== null && p.origin === 'OWN';
  /** §11.9.7 M1: an own plan never goes into force (publish / start) before its approval. */
  const needsApprovalFirst = (p: MPlan, action: string) => isOwnPlan(p) && !p.approvedAt && ['publish', 'start'].includes(action);
  /**
   * §11.9.7 `canDecide`: with a waiting request, a pending approver of it (not the owner); without one, the approve
   * transition's permission in scope, not my own plan.
   */
  const canDecideOf = (c: Caller, p: MPlan): boolean => {
    if (p.ownerUserId === c.userId) return false;
    const pend = pendingApproval(c, p);
    if (pend) return pend.approverIds.includes(c.userId) && has(c, approvePerm(pend));
    return PLAN_MOVES.some((m) => m.action === 'approve' && m.from.includes(p.status)) && has(c, 'planApprove') && sees(c, 'planApprove', p.ownerUserId);
  };
  const pendingApproval = (c: Caller, p: MPlan) => c.t.approvals.find((a) => a.id === p.approvalId && a.status === 'PENDING') ?? null;
  /** §11.1 lock state: editable in an OPEN state with a submit / publish move, no pending request, before the time lock. */
  const lockedReasonOf = (c: Caller, p: MPlan): string | null => {
    if (pendingApproval(c, p)) return 'PENDING_APPROVAL';
    if (p.status === 'SUBMITTED') return 'SUBMITTED';
    if (['APPROVED', 'IN_PROGRESS'].includes(p.status)) return 'APPROVED';
    if (p.status === 'COMPLETED') return 'COMPLETED';
    if (p.status === 'CANCELLED') return 'CANCELLED';
    const per = periodOf(c.t, p.periodId);
    if (per && per.endDate < today()) return 'PERIOD_ENDED';
    if (p.status === 'REJECTED') return 'SUBMITTED';
    return null;
  };
  const editable = (p: MPlan) => p.status === 'DRAFT';
  const planRow = (c: Caller, p: MPlan) => {
    const per = periodOf(c.t, p.periodId)!;
    const items = itemsOf(c.t, p.id);
    const st = stateDto(p.status);
    const reason = lockedReasonOf(c, p);
    const pend = pendingApproval(c, p);
    return {
      id: p.id,
      kind: p.kind,
      periodId: p.periodId,
      periodStart: per.startDate,
      periodEnd: per.endDate,
      nodeId: p.nodeId,
      nodeName: p.nodeId ? (mockTreeNodes(c.tenantId, REPORTING_TREE).find((n) => n.id === p.nodeId)?.name ?? null) : null,
      ownerUserId: p.ownerUserId,
      ownerName: userName(c.tenantId, p.ownerUserId),
      parentPlanId: p.parentPlanId,
      title: p.title,
      status: p.status,
      statusLabels: st.labels,
      statusCategory: st.category,
      workflowVersion: 1,
      locked: reason !== null,
      lockedReason: reason,
      itemCount: items.length,
      visitCount: items.filter((i) => i.visitId).length,
      submittedAt: p.submittedAt,
      approvedAt: p.approvedAt,
      publishedAt: p.publishedAt,
      approvalRequestId: pend?.id ?? (p.approvalId && c.t.approvals.some((a) => a.id === p.approvalId) ? p.approvalId : null),
      pendingApproval: Boolean(pend),
      version: p.version,
      createdAt: c.t.versions.find((v) => v.planId === p.id)?.at ?? p.updatedAt,
      updatedAt: p.updatedAt,
      // §11.9.7: `ownPlan` = my own plan (the server's isOwnMade); `origin` tells a manager the person made it themself
      ownPlan: isOwnPlan(p) && p.ownerUserId === c.userId,
      origin: p.origin ?? null,
      canDecide: canDecideOf(c, p),
    };
  };
  const visitOf = (t: TPlan, id: string | null) => (id ? (t.visits.find((v) => v.id === id) ?? null) : null);
  /** PlanItem.state from the item's visit / exception history (§11.1). */
  const itemState = (t: TPlan, i: MItem): string => {
    const moved = t.carries.find((r) => r.itemId === i.id);
    if (moved) return moved.decision === 'REASSIGN' ? 'REASSIGNED' : moved.decision === 'RESCHEDULE' ? 'RESCHEDULED' : 'CARRIED_FORWARD';
    if (t.exceptions.some((x) => x.itemId === i.id && t.exActions.some((a) => a.exceptionId === x.id && a.action === 'CANCEL'))) return 'CANCELLED';
    const v = visitOf(t, i.visitId);
    if (v?.status === 'COMPLETED') return 'EXECUTED';
    if (v?.status === 'MISSED') return 'MISSED';
    if (v?.status === 'CANCELLED') return 'CANCELLED';
    const e = t.exceptions.find((x) => x.itemId === i.id && x.kind === 'PENDING');
    if (e) return 'PENDING';
    return 'PLANNED';
  };
  const itemDto = (c: Caller, i: MItem) => {
    const cu = customerOf(c.tenantId, i.customerId);
    const beat = i.beatId ? core(c.tenantId)?.beats.find((b) => b.id === i.beatId) : null;
    const v = visitOf(c.t, i.visitId);
    const p = c.t.plans.find((x) => x.id === i.planId);
    return {
      id: i.id,
      planId: i.planId,
      itemType: i.itemType,
      userId: p?.ownerUserId ?? null,
      userName: userName(c.tenantId, p?.ownerUserId ?? null),
      customerId: i.customerId,
      customerCode: cu?.code ?? null,
      customerName: cu?.name ?? null,
      customerLat: cu?.lat ?? null,
      customerLng: cu?.lng ?? null,
      beatId: i.beatId,
      beatCode: beat?.code ?? null,
      date: i.noDate ? null : i.date,
      endDate: i.endDate,
      sequence: i.sequence,
      timeFrom: i.timeFrom,
      timeTo: i.timeTo,
      purposeCode: i.purposeCode,
      priorityCode: i.priorityCode,
      expectedOutcome: i.expectedOutcome,
      taskRef: null,
      targetRef: i.targetRef ?? null,
      metricCode: i.metricCode,
      value: i.value,
      title: i.title,
      source: i.source,
      originItemId: rootItemId(c.t, i.originItemId),
      sourceItemId: i.sourceItemId ?? null,
      state: itemState(c.t, i),
      visitId: i.visitId,
      visitStatus: v?.status ?? null,
      origin: (() => {
        if (!i.originItemId) return null;
        const recs = chainRecs(c.t, i.id);
        const first = c.t.items.find((x) => x.id === rootItemId(c.t, i.id));
        const firstPlan = first ? c.t.plans.find((x) => x.id === first.planId) : undefined;
        // The moves that led to this item (up to the record that created it).
        const upto = recs.findIndex((r) => r.newItemId === i.id);
        const moves = upto >= 0 ? recs.slice(0, upto + 1) : recs;
        return {
          itemId: first?.id ?? i.originItemId,
          date: first?.date ?? null,
          userId: firstPlan?.ownerUserId ?? null,
          userName: userName(c.tenantId, firstPlan?.ownerUserId ?? null),
          planId: first?.planId ?? i.planId,
          reasonCode: moves[0]?.reasonCode ?? null,
          carryForwardCount: moves.filter((r) => r.decision === 'CARRY_FORWARD').length,
          moves: moves.map((r) => ({
            action: r.decision,
            fromDate: r.originalDate,
            toDate: r.newDate,
            fromUserId: r.originalUserId,
            toUserId: r.newUserId,
            reasonCode: r.reasonCode,
            remark: r.remark,
            at: r.at,
          })),
        };
      })(),
      version: i.version,
    };
  };
  const versionDto = (c: Caller, v: MVersion) => {
    const p = c.t.plans.find((x) => x.id === v.planId);
    return {
      version: v.version,
      action: v.action,
      status: v.status ?? p?.status ?? 'DRAFT',
      reason: v.comment,
      actorUserId: v.actorId,
      actorName: userName(c.tenantId, v.actorId),
      at: v.at,
      itemCount: v.itemCount,
      warnings: v.warnings ?? [],
    };
  };
  const planDetail = (c: Caller, p: MPlan) => {
    const row = planRow(c, p);
    const pend = pendingApproval(c, p);
    return {
      ...row,
      notes: p.notes,
      customData: {},
      items: itemsOf(c.t, p.id).map((i) => itemDto(c, i)),
      // The caller's moves now (state + permission); approve / reject wait while the engine holds a request.
      actions: PLAN_MOVES.filter((m) => m.from.includes(p.status) && (!m.kinds || m.kinds.includes(p.kind)) && m.perm.some((x) => has(c, x)) && !(pend && ['approve', 'reject'].includes(m.action)) && !needsApprovalFirst(p, m.action))
        .filter((m, i, l) => l.findIndex((x) => x.action === m.action) === i)
        .map((m) => ({ action: m.action, to: m.to, labels: m.labels, reasonRequired: Boolean(m.reasonRequired) })),
      editable: row.lockedReason === null && editable(p) && (has(c, 'planEdit') || has(c, 'planCreate')),
      changeRequests: c.t.changes
        .filter((x) => x.planId === p.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((x) => changeDto(c, x)),
      versions: c.t.versions
        .filter((v) => v.planId === p.id)
        .sort((a, b) => b.version - a.version || b.at.localeCompare(a.at))
        .map((v) => versionDto(c, v)),
      // §11.9: the owner's effective planning policy.
      policy: policyView(c.tenantId),
    };
  };

  const addVersion = (t: TPlan, p: MPlan, action: string, actorId: string | null, comment: string | null) =>
    t.versions.push({ planId: p.id, status: p.status, version: p.version, at: nowIso(), action, actorId, itemCount: itemsOf(t, p.id).length, comment });

  /** Weekly generation (§2): beats (assignment windows, preferred day), frequency due, calendar, absence, capacity, recurrences. */
  type Skip = { customerId: string; date: string; reason: 'CAPACITY' | 'DUPLICATE' | 'NON_WORKING' | 'NOT_DUE' | 'INACTIVE' | 'NOT_REACHABLE' | 'OUTSIDE_PERIOD' };
  /** §11.2 weekly generation: owner's beats on each day + active recurrences; skips are reported, never silent. */
  function generateWeekly(tenantId: string, t: TPlan, p: MPlan, opts: { fromToday?: boolean } = {}): { added: number; skipped: Skip[] } {
    const per = periodOf(t, p.periodId)!;
    const owner = p.ownerUserId;
    const skipped: Skip[] = [];
    let added = 0;
    if (!owner) return { added, skipped };
    const c7 = core(tenantId);
    const cap = policy(tenantId).maxVisitsPerDay;
    const teamIds = new Set((c7?.members ?? []).filter((m) => m.userId === owner && m.effectiveTo === null).map((m) => m.teamId));
    const has = (d: string, cid: string) => t.items.some((i) => i.planId === p.id && !i.removed && i.date === d && i.customerId === cid);
    const place = (d: string, cid: string, x: Partial<MItem>, source: string) => {
      if (has(d, cid)) return;
      const seq = itemsOf(t, p.id).filter((i) => i.date === d).length;
      if (!isActiveCustomer(tenantId, cid)) return void skipped.push({ customerId: cid, date: d, reason: 'INACTIVE' });
      if (seq >= cap) return void skipped.push({ customerId: cid, date: d, reason: 'CAPACITY' });
      t.items.push(newItem(p.id, { ...x, customerId: cid, date: d, sequence: seq + 1, source }));
      added++;
    };
    const days = datesOf(per.startDate, per.endDate).filter((d) => !opts.fromToday || d >= today());
    // Recurrences rank before beats.
    for (const r of t.recurrences.filter((x) => x.active && !x.deleted && x.ownerUserId === owner)) {
      for (const d of recurrenceDates(r, days[0] ?? per.startDate, per.endDate).filter((d) => days.includes(d))) {
        if (blockedOf(tenantId, d) || absentOn(t, owner, d)) {
          skipped.push({ customerId: r.customerId, date: d, reason: 'NON_WORKING' });
          continue;
        }
        place(d, r.customerId, { purposeCode: r.purposeCode, priorityCode: r.priorityCode, timeFrom: r.timeFrom, timeTo: r.timeTo }, 'RECURRENCE');
      }
    }
    for (const d of days) {
      const wd = WD[isoDow(d) - 1];
      const beats = (c7?.beats ?? []).filter(
        (b) =>
          b.active &&
          b.preferredDays.includes(wd as never) &&
          (c7?.beatAssignments ?? []).some(
            (a) =>
              a.beatId === b.id &&
              ((a.kind === 'USER' && a.targetId === owner) || (a.kind === 'TEAM' && teamIds.has(a.targetId))) &&
              a.effectiveFrom <= d &&
              (a.effectiveTo === null || a.effectiveTo >= d),
          ),
      );
      const off = blockedOf(tenantId, d) || absentOn(t, owner, d);
      for (const b of beats) {
        const members = (c7?.beatCustomers ?? []).filter((x) => x.beatId === b.id).sort((x, y) => x.sequence - y.sequence);
        for (const m of members) {
          if (off) {
            skipped.push({ customerId: m.customerId, date: d, reason: 'NON_WORKING' });
            continue;
          }
          place(d, m.customerId, { beatId: b.id, priorityCode: b.priorityCode }, 'GENERATED');
        }
      }
    }
    return { added, skipped };
  }
  const newItem = (planId: string, x: Partial<MItem> & { date: string; sequence: number; source: string }): MItem => ({
    id: uuid(),
    planId,
    itemType: 'VISIT',
    endDate: null,
    metricCode: null,
    value: null,
    version: 1,
    customerId: null,
    title: null,
    beatId: null,
    timeFrom: null,
    timeTo: null,
    purposeCode: null,
    priorityCode: null,
    expectedOutcome: null,
    originItemId: null,
    carryCount: 0,
    history: [],
    visitId: null,
    ...x,
  });
  function recurrenceDates(r: MRecurrence, from: string, to: string): string[] {
    return datesOf(from, to).filter((d) => {
      if (d < r.startDate || (r.endDate && d > r.endDate)) return false;
      if (r.pattern === 'MONTHLY_DAY') {
        const last = Number(monthEnd(d).slice(8));
        return Number(d.slice(8)) === Math.min(r.dayOfMonth ?? 1, last);
      }
      if (isoDow(d) !== r.weekday) return false;
      if (r.pattern === 'EVERY_N_WEEKS') {
        const weeks = Math.floor((Date.parse(d) - Date.parse(r.startDate)) / (7 * 86_400_000));
        return weeks % Math.max(1, r.intervalWeeks ?? 1) === 0;
      }
      return true;
    });
  }
  /** The weekly plan of a person for the week holding `d` (created as a draft when missing — follow-up items need one). */
  /** The employee's live weekly plan of that day's week (not cancelled / done), if any. */
  function livePlanFor(t: TPlan, userId: string, d: string): MPlan | undefined {
    const week = weekOf(t, d);
    return week ? t.plans.find((x) => x.kind === 'WEEK' && x.ownerUserId === userId && x.periodId === week.id && !['CANCELLED', 'DONE'].includes(PLAN_STATES[x.status]?.category ?? '')) : undefined;
  }
  /** Moved work still waiting for the receiver's weekly plan, due up to `end`. */
  function waitingFor(t: TPlan, userId: string, end: string): MCarry[] {
    return t.carries.filter((r) => !r.newItemId && !r.supersededBy && (r.newUserId ?? r.originalUserId) === userId && (r.newDate ?? r.originalDate) <= end);
  }
  /** A new weekly plan takes in its owner's waiting work (dates before the week / today roll forward). */
  function absorbWaiting(c: Caller, p: MPlan) {
    const per = periodOf(c.t, p.periodId);
    if (!per || p.kind !== 'WEEK' || !p.ownerUserId) return 0;
    const from = per.startDate > today() ? per.startDate : today();
    const waiting = waitingFor(c.t, p.ownerUserId, per.endDate);
    for (const r of waiting) {
      const due = r.newDate ?? r.originalDate;
      const date = due < from ? from : due;
      const origin = c.t.items.find((i) => i.id === r.itemId);
      const it = newItem(p.id, {
        customerId: r.customerId,
        beatId: origin?.beatId ?? null,
        date,
        sequence: itemsOf(c.t, p.id).filter((i) => i.date === date).length + 1,
        purposeCode: origin?.purposeCode ?? null,
        priorityCode: origin?.priorityCode ?? null,
        source: r.decision === 'REASSIGN' ? 'REASSIGNED' : r.decision === 'CARRY_FORWARD' ? 'CARRY_FORWARD' : 'RESCHEDULED',
        originItemId: r.itemId,
        carryCount: carryCountOf(c.t, r.itemId),
        history: origin?.history ?? [],
      });
      c.t.items.push(it);
      r.newItemId = it.id;
    }
    return waiting.length;
  }
  function weeklyPlanFor(c: Caller | { tenantId: string; userId: string; t: TPlan }, userId: string, d: string): MPlan {
    ensurePeriods(c.tenantId, c.t, d);
    const week = weekOf(c.t, d)!;
    let p = c.t.plans.find((x) => x.kind === 'WEEK' && x.ownerUserId === userId && x.periodId === week.id);
    if (!p) {
      p = {
        id: uuid(),
        kind: 'WEEK',
        title: `${userName(c.tenantId, userId) ?? ''} · ${week.startDate}`,
        notes: null,
        publishedAt: null,
        parentPlanId: null,
        periodId: week.id,
        nodeId: nodeOfUser(c.tenantId, userId),
        ownerUserId: userId,
        status: 'DRAFT',
        version: 1,
        lockedAt: null,
        submittedAt: null,
        approvedAt: null,
        updatedAt: nowIso(),
        createdBy: c.userId,
        approvalId: null,
        rejectionComment: null,
      };
      c.t.plans.push(p);
      addVersion(c.t, p, 'CREATED', c.userId, null);
    }
    return p;
  }

  /** §11.1 PlanItemInput → item (dates in the period, item type per plan kind, customers reachable and active, codes). */
  type ItemDraft = Omit<MItem, 'planId'>;
  const parseInputs = (c: Caller, p: MPlan, raw: unknown, path = 'items', base: ItemDraft[] = itemsOf(c.t, p.id)): ItemDraft[] => {
    if (!Array.isArray(raw)) throw invalid(path, 'A list is required');
    if (raw.length > 500) throw invalid(path, 'At most 500 items');
    const per = periodOf(c.t, p.periodId)!;
    const purposes = mockMasterCodes(c.tenantId, 'visit_purpose');
    const priorities = mockMasterCodes(c.tenantId, 'priority');
    const out: ItemDraft[] = [];
    raw.forEach((x, i) => {
      const o = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
      const at = `${path}.${i}`;
      const itemType = (str(o.itemType) || (p.kind === 'MONTH' ? 'COMMITMENT' : 'VISIT')) as MItem['itemType'];
      if (!['VISIT', 'COMMITMENT', 'ACTIVITY'].includes(itemType)) throw invalid(`${at}.itemType`, 'Invalid option');
      if ((p.kind === 'MONTH') === (itemType === 'VISIT'))
        throw invalid(`${at}.itemType`, p.kind === 'MONTH' ? 'A monthly plan takes commitments / activities' : 'Visits or activities only', 'NOT_ALLOWED');
      // Server parity (§11.1 itemShapeIssues): a VISIT needs a day; a COMMITMENT a target_type + value; an ACTIVITY a title.
      const given = o.date ? dateOf(o.date, `${at}.date`) : null;
      if (!given && itemType === 'VISIT') throw invalid(`${at}.date`, 'Required', 'REQUIRED');
      const date = given ?? per.startDate;
      if (date < per.startDate || date > per.endDate) throw invalid(`${at}.date`, 'Outside the plan period', 'OUTSIDE_PERIOD');
      const endDate = o.endDate ? dateOf(o.endDate, `${at}.endDate`) : null;
      if (endDate && (endDate < date || endDate > per.endDate)) throw invalid(`${at}.endDate`, 'Outside the plan period', 'OUTSIDE_PERIOD');
      const customerId = nstr(o.customerId);
      const title = nstr(o.title);
      const metricCode = nstr(o.metricCode);
      const value = typeof o.value === 'number' ? o.value : null;
      if (itemType === 'VISIT' && !customerId) throw invalid(`${at}.customerId`, 'Required', 'REQUIRED');
      if (itemType === 'COMMITMENT' && !metricCode) throw invalid(`${at}.metricCode`, 'Required', 'REQUIRED');
      if (itemType === 'COMMITMENT' && value === null) throw invalid(`${at}.value`, 'Required', 'REQUIRED');
      if (value !== null && (value < 0 || value > 1e15)) throw invalid(`${at}.value`, 'Out of range', 'OUT_OF_RANGE');
      if (metricCode && !mockMasterCodes(c.tenantId, 'target_type').has(metricCode)) throw invalid(`${at}.metricCode`, 'Not in the list', 'NOT_IN_LIST');
      if (itemType === 'ACTIVITY' && !title) throw invalid(`${at}.title`, 'Required', 'REQUIRED');
      const targetRef = nstr(o.targetRef);
      if (targetRef && p.kind === 'MONTH') {
        const issue = targetRefIssue(c, p, targetRef, metricCode);
        if (issue) throw invalid(`${at}.targetRef`, issue, issue);
      }
      if (customerId) {
        const cu = customerOf(c.tenantId, customerId);
        const vis = visible(c, 'planView');
        if (!cu || (vis !== 'ALL' && cu.assignedUserId && !vis.has(cu.assignedUserId))) throw invalid(`${at}.customerId`, 'Not found', 'NOT_FOUND');
        if (!isActiveCustomer(c.tenantId, customerId)) throw invalid(`${at}.customerId`, 'Inactive', 'INACTIVE');
      }
      const tf = nstr(o.timeFrom);
      const tt = nstr(o.timeTo);
      if (tf && !TIME_RE.test(tf)) throw invalid(`${at}.timeFrom`, 'HH:MM');
      if (tt && !TIME_RE.test(tt)) throw invalid(`${at}.timeTo`, 'HH:MM');
      if (tf && tt && tt <= tf) throw invalid(`${at}.timeTo`, 'After the start time', 'BEFORE_START');
      const purposeCode = nstr(o.purposeCode);
      if (purposeCode && !purposes.has(purposeCode)) throw invalid(`${at}.purposeCode`, 'Not in the list', 'NOT_IN_LIST');
      const priorityCode = nstr(o.priorityCode);
      if (priorityCode && !priorities.has(priorityCode)) throw invalid(`${at}.priorityCode`, 'Not in the list', 'NOT_IN_LIST');
      const seqRaw = o.sequence;
      const sameDay = [...base, ...out].filter((y) => y.date === date).length;
      const sequence = seqRaw === undefined || seqRaw === null ? sameDay + 1 : Number(seqRaw);
      if (!Number.isInteger(sequence) || sequence < 1) throw invalid(`${at}.sequence`, 'A positive whole number');
      out.push({
        id: uuid(),
        itemType,
        endDate,
        metricCode,
        value,
        targetRef,
        noDate: !given,
        version: 1,
        customerId,
        title,
        beatId: nstr(o.beatId),
        date,
        sequence,
        timeFrom: tf,
        timeTo: tt,
        purposeCode,
        priorityCode,
        expectedOutcome: nstr(o.expectedOutcome),
        source: 'MANUAL',
        originItemId: null,
        carryCount: 0,
        history: [],
        visitId: null,
      });
    });
    return out;
  };
  const PATCH_KEYS = [
    'customerId',
    'beatId',
    'date',
    'endDate',
    'sequence',
    'timeFrom',
    'timeTo',
    'purposeCode',
    'priorityCode',
    'expectedOutcome',
    'taskRef',
    'targetRef',
    'metricCode',
    'value',
    'title',
  ] as const;
  /** Applies a PlanItemPatch to a copy of an item (validated like an input). */
  const patched = (c: Caller, p: MPlan, it: MItem, patch: Record<string, unknown>, at: string): ItemDraft => {
    for (const k of Object.keys(patch)) if (!(PATCH_KEYS as readonly string[]).includes(k)) throw invalid(`${at}.${k}`, 'Unrecognized key');
    const merged = {
      itemType: it.itemType,
      customerId: it.customerId,
      beatId: it.beatId,
      date: it.noDate ? null : it.date,
      endDate: it.endDate,
      sequence: it.sequence,
      timeFrom: it.timeFrom,
      timeTo: it.timeTo,
      purposeCode: it.purposeCode,
      priorityCode: it.priorityCode,
      expectedOutcome: it.expectedOutcome,
      metricCode: it.metricCode,
      value: it.value,
      targetRef: it.targetRef ?? null,
      title: it.title,
      ...patch,
    };
    const [x] = parseInputs(c, p, [merged], at.replace(/\.\d+$/, ''), []);
    return { ...it, ...x, id: it.id, source: it.source, originItemId: it.originItemId, carryCount: it.carryCount, history: it.history, visitId: it.visitId, version: it.version + 1 };
  };
  /** Plan-level checks (§11.1): daily capacity and duplicate visits (policy `planning.*`). */
  const impactOf = (c: Caller, p: MPlan, items: ItemDraft[]) => {
    const pol = policy(c.tenantId);
    // Server LIVE_ITEM_STATES: work moved away or cancelled is history, not load.
    const visits = items.filter((i) => i.itemType === 'VISIT' && isLoad(c, i));
    const byDate = new Map<string, ItemDraft[]>();
    for (const i of visits) byDate.set(i.date, [...(byDate.get(i.date) ?? []), i]);
    const capacity = [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, list]) => ({ date, planned: list.length, max: pol.maxVisitsPerDay, over: list.length > pol.maxVisitsPerDay }));
    const duplicates: { date: string; customerId: string; customerName: string | null; count: number }[] = [];
    for (const [date, list] of byDate) {
      const counts = new Map<string, number>();
      for (const i of list) if (i.customerId) counts.set(i.customerId, (counts.get(i.customerId) ?? 0) + 1);
      for (const [cid, n] of counts) if (n > 1) duplicates.push({ date, customerId: cid, customerName: customerOf(c.tenantId, cid)?.name ?? null, count: n });
    }
    const conflicts = [...byDate.entries()].flatMap(([date, list]) => {
      const b = blockedOf(c.tenantId, date) ?? (p.ownerUserId && absentOn(c.t, p.ownerUserId, date) ? { kind: 'ABSENCE', label: null } : null);
      return b ? [{ date, kind: b.kind, label: b.label, items: list.length }] : [];
    });
    const inactiveCustomers = [...new Set(items.map((i) => i.customerId).filter((x): x is string => Boolean(x) && !isActiveCustomer(c.tenantId, x)))].map((id) => ({
      customerId: id,
      customerName: customerOf(c.tenantId, id)?.name ?? null,
    }));
    const before = itemsOf(c.t, p.id);
    const beforeIds = new Map(before.map((i) => [i.id, i]));
    const afterIds = new Set(items.map((i) => i.id));
    const added = items.filter((i) => !beforeIds.has(i.id)).length;
    const removed = before.filter((i) => !afterIds.has(i.id)).length;
    const moved = items.filter((i) => {
      const o = beforeIds.get(i.id);
      return o && (o.date !== i.date || o.sequence !== i.sequence);
    }).length;
    const blocking = capacity.some((x) => x.over) || (!pol.allowDuplicateVisits && duplicates.length > 0) || inactiveCustomers.length > 0;
    return { blocking, capacity, duplicates: pol.allowDuplicateVisits ? [] : duplicates, conflicts, inactiveCustomers, exceedsParent: null, added, removed, moved };
  };
  const isLoad = (c: Caller, i: ItemDraft) => {
    const cur = c.t.items.find((x) => x.id === i.id);
    return !cur || ['PLANNED', 'EXECUTED', 'MISSED', 'PENDING'].includes(itemState(c.t, cur));
  };
  /** Server PlansService.refuseLoad (P11-C50): every day over the limit and every customer twice, as field issues on `items`. */
  const refuseIfBlocking = (imp: ReturnType<typeof impactOf>) => {
    const issues = [
      ...imp.capacity.filter((x) => x.over).map((x) => ({ path: 'items', code: 'CAPACITY_EXCEEDED', params: { date: x.date, planned: x.planned, max: x.max, policy: 'planning.maxVisitsPerDay' } })),
      ...imp.duplicates.map((x) => ({ path: 'items', code: 'DUPLICATE_VISIT', params: { date: x.date, customerId: x.customerId, customerName: x.customerName, policy: 'planning.allowDuplicateVisits' } })),
    ];
    if (issues.length) throw err('VALIDATION_FAILED', 'The plan breaks the planning rules', 400, issues);
  };
  /**
   * Server checkLoadAtSubmit (P11-C50): the owner's own work is refused as before; what goes beyond the rules only because
   * of work others put in is a warning. Mock: "others" = reassigned items (the mock's reassignments are a manager's).
   */
  const submitLoadWarnings = (c: Caller, p: MPlan) => {
    const all = itemsOf(c.t, p.id);
    const own = all.filter((i) => i.source !== 'REASSIGNED');
    refuseIfBlocking(impactOf(c, p, own));
    const imp = impactOf(c, p, all);
    const others = all.filter((i) => i.source === 'REASSIGNED' && i.itemType === 'VISIT' && isLoad(c, i));
    const named = (ids: (string | null)[]) => [...new Set(ids.filter((x): x is string => !!x))].map((id) => ({ id, name: customerOf(c.tenantId, id)?.name ?? null }));
    const byDay = new Map<string, string[]>();
    for (const d of imp.duplicates) byDay.set(d.date, [...(byDay.get(d.date) ?? []), d.customerId]);
    return [
      ...imp.capacity.filter((x) => x.over).map((x) => ({ code: 'CAPACITY_EXCEEDED', date: x.date, planned: x.planned, max: x.max, customers: named(others.filter((o) => o.date === x.date).map((o) => o.customerId)) })),
      ...[...byDay].map(([date, ids]) => ({ code: 'DUPLICATE_VISIT', date, planned: null, max: null, customers: named(ids) })),
    ].sort((a, b) => a.date.localeCompare(b.date));
  };
  /** The items after a change (add / remove / update), validated; used by edits and change requests alike. */
  const afterChange = (c: Caller, p: MPlan, add: unknown, remove: unknown, update: unknown) => {
    const cur = itemsOf(c.t, p.id);
    const removeIds = Array.isArray(remove) ? remove.map(String) : [];
    for (const [i, id] of removeIds.entries()) if (!cur.some((x) => x.id === id)) throw invalid(`remove.${i}`, 'Not an item of this plan', 'NOT_FOUND');
    const updates = Array.isArray(update) ? (update as Record<string, unknown>[]) : [];
    const next: ItemDraft[] = cur.filter((x) => !removeIds.includes(x.id)).map((x) => ({ ...x }));
    updates.forEach((u, i) => {
      const it = cur.find((x) => x.id === str(u?.id));
      if (!it) throw invalid(`update.${i}.id`, 'Not an item of this plan', 'NOT_FOUND');
      if (itemState(c.t, it) === 'EXECUTED') throw invalid(`update.${i}.id`, 'Already executed', 'ITEM_EXECUTED');
      const k = next.findIndex((x) => x.id === it.id);
      if (k >= 0) next[k] = patched(c, p, it, (u.patch ?? {}) as Record<string, unknown>, `update.${i}`);
    });
    const added = add === undefined ? [] : parseInputs(c, p, add, 'add', next);
    return { next: [...next, ...added], removeIds, updates, added };
  };
  const replaceItems = (t: TPlan, p: MPlan, items: ItemDraft[]) => {
    const keep = new Set(items.map((i) => i.id));
    for (const i of t.items.filter((x) => x.planId === p.id && !x.removed)) if (!keep.has(i.id)) i.removed = true;
    for (const i of items) {
      const cur = t.items.find((x) => x.id === i.id);
      if (cur) Object.assign(cur, i, { removed: false });
      else t.items.push({ ...i, planId: p.id });
    }
  };
  const bump = (c: Caller, p: MPlan, action: string, reason: string | null) => {
    p.version++;
    p.updatedAt = nowIso();
    addVersion(c.t, p, action, c.userId, reason);
    audit(c, `plan.${action.toLowerCase()}`, 'plan', p.id, reason, { version: p.version });
  };

  /* ---------- approvals (§11.0 core-object approvals: one level up; decided on the Phase 6 endpoint) ---------- */
  /** Which seeded rule matches a submitted plan: weekly / monthly always, daily only when it is the person's own (§11.9.6). */
  const needsRequest = (t: TPlan, p: MPlan) => p.kind !== 'DAY' || (isOwnPlan(p) && t.ownDayRule !== false);
  const openApproval = (c: Caller | { tenantId: string; userId: string; t: TPlan }, kind: MApproval['kind'], subjectId: string, ownerUserId: string, action?: string): MApproval | null => {
    // Self-approval forbidden: never the owner, and for a move never the requester either.
    const approverIds = managersOf(c.tenantId, ownerUserId).filter((u) => u !== ownerUserId && (kind !== 'MOVE' || u !== c.userId));
    // No approver above: no request — a plan.record.approve holder decides directly (§11.1).
    if (!approverIds.length) return null;
    const a: MApproval = { id: uuid(), kind, subjectId, approverIds, status: 'PENDING', version: 1, ops: {}, requesterId: c.userId, createdAt: nowIso(), ...(action ? { action } : {}) };
    c.t.approvals.push(a);
    return a;
  };
  /** Approving a plan / applying an approved change (shared by the engine hook and the direct routes). */
  const decidePlan = (c: Caller, p: MPlan, approve: boolean, comment: string | null) => {
    p.status = approve ? 'APPROVED' : 'REJECTED';
    if (approve) {
      p.approvedAt = nowIso();
      p.lockedAt = nowIso();
      p.rejectionComment = null;
    } else p.rejectionComment = comment;
    bump(c, p, approve ? 'APPROVE' : 'REJECT', comment);
    if (approve && p.kind === 'WEEK') cancelCoveredOwnPlans(c.tenantId, c.t, p);
    // §11.9.5 auto-publish: an approved OWN daily plan dated today or later is published by the system at once
    // (visits created); a daily plan a manager made keeps the manager's publish step.
    const day = periodOf(c.t, p.periodId)?.startDate ?? '';
    if (approve && p.kind === 'DAY' && isOwnPlan(p) && day >= today()) {
      p.status = 'IN_PROGRESS';
      p.publishedAt = nowIso();
      publishDay(c, p);
      // the system publishes (no actor), as on the server
      p.version++;
      addVersion(c.t, p, 'PUBLISH', null, null);
      mockAppendAudit(c.tenantId, { action: 'plan.publish', entity: 'plan', entityId: p.id, actorUserId: null, actorName: null, reason: null, after: { version: p.version, auto: true }, before: null });
    }
  };
  const decideChange = (c: Caller, ch: MChange, approve: boolean, comment: string | null) => {
    ch.status = approve ? 'APPROVED' : 'REJECTED';
    ch.decidedBy = c.userId;
    ch.decidedAt = nowIso();
    ch.decisionComment = comment;
    ch.version++;
    const p = c.t.plans.find((x) => x.id === ch.planId)!;
    if (approve) {
      let res;
      try {
        res = afterChange(
          c,
          p,
          ch.add.map(({ customerName: _n, ...rest }) => rest),
          ch.remove,
          ch.update,
        );
      } catch {
        throw err('CONFLICT', 'The plan changed; this request no longer fits', 409, { reason: 'PLAN_CHANGED' });
      }
      replaceItems(c.t, p, res.next);
      bump(c, p, 'CHANGE_APPLIED', ch.reason);
      ch.appliedVersion = p.version;
    } else addVersion(c.t, p, 'CHANGE_REJECTED', c.userId, comment);
    audit(c, `plan.change_${ch.status.toLowerCase()}`, 'plan_change_request', ch.id, comment);
  };
  const callerOf = (req: MockRequest): Caller => {
    const caller = auth.tenantCaller(req);
    const t = tenantState(caller.tenantId);
    return { tenantId: caller.tenantId, userId: caller.userId, t, perms: new Set(authzOf(caller.tenantId, caller.userId).permissions), name: userName(caller.tenantId, caller.userId) };
  };
  /** The permission that decides a request of this kind. */
  const approvePerm = (a: MApproval) => (a.kind === 'PLAN' ? 'planApprove' : a.kind === 'CHANGE' ? 'changeApprove' : 'exceptionAction');
  const inboxItemOf = (c: Caller, a: MApproval) => {
    if (a.kind === 'MOVE') return moveInboxItemOf(c, a);
    const p = a.kind === 'PLAN' ? c.t.plans.find((x) => x.id === a.subjectId) : c.t.plans.find((x) => x.id === c.t.changes.find((y) => y.id === a.subjectId)?.planId);
    const per = p ? periodOf(c.t, p.periodId) : null;
    const mine = a.status === 'PENDING' && a.approverIds.includes(c.userId) && has(c, a.kind === 'PLAN' ? 'planApprove' : 'changeApprove');
    // §11.10 (B5): "<owner> · <period label>" (locale-neutral ISO code; the snapshot carries the structured period).
    const owner = userName(c.tenantId, p?.ownerUserId ?? null);
    const code = p && per ? periodCode(p.kind, per.startDate) : '';
    const title = owner ? `${owner} · ${code}` : code;
    return {
      id: a.id,
      title,
      entityKey: a.kind === 'PLAN' ? 'plan' : 'plan_change',
      recordId: a.subjectId,
      action: a.kind === 'PLAN' ? 'submit' : 'request',
      fromState: a.kind === 'PLAN' ? 'SUBMITTED' : 'PENDING',
      toState: 'APPROVED',
      status: a.status,
      requester: ref(c.tenantId, a.requesterId),
      ruleKey: a.kind === 'PLAN' ? (p?.kind === 'MONTH' ? 'plan_monthly_manager' : p?.kind === 'DAY' ? 'plan_daily_own' : 'plan_weekly_manager') : 'plan_change_manager',
      step: { index: 0, count: 1, mode: 'ANY' as const, dueAt: null, overdue: false },
      mine: mine ? { via: 'REPORTING_LINE', delegatedFrom: null } : null,
      version: a.version,
      createdAt: a.createdAt,
      updatedAt: a.createdAt,
      entityLabels: a.kind === 'PLAN' ? L('Plan', 'योजना', 'योजना') : L('Plan change', 'योजना बदलाव', 'योजना बदल'),
      // PHASE9 §11.9 / §11.13 / simulator part 2: period, subject, facts and the title's parts from the snapshot
      // (periodStart/periodEnd + kind / planKind) — a plan title is only derived parts (`text` null).
      period: per ? { start: per.startDate, end: per.endDate, label: code } : null,
      amount: null,
      subject: p ? ref(c.tenantId, p.ownerUserId) : null,
      facts: { ...NO_FACTS, from: per?.startDate ?? null, to: per?.endDate ?? null },
      titleParts: { personName: owner, customerName: null, number: null, periodKind: p && per ? p.kind : null, text: null },
    };
  };
  /**
   * Simulator part 2 N4 (server PlansService.stopsOf): the live VISIT items of a plan by day, sequence, time — customer,
   * city, territory node, purpose, time; at most `limit`.
   */
  const planStopsOf = (c: Caller, planId: string, limit: number) => {
    const terr = new Map(mockTreeNodes(c.tenantId, TERRITORY_TREE).map((n) => [n.id, n.name]));
    return c.t.items
      .filter((i) => i.planId === planId && !i.removed && i.itemType === 'VISIT' && LIVE_ITEM_STATES.includes(itemState(c.t, i)))
      .sort((a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence || (a.timeFrom ?? '~').localeCompare(b.timeFrom ?? '~') || a.id.localeCompare(b.id))
      .slice(0, limit)
      .map((i) => {
        const cu = customerOf(c.tenantId, i.customerId);
        return {
          itemId: i.id,
          date: i.noDate ? null : i.date,
          sequence: i.sequence,
          customerId: i.customerId,
          customerName: cu?.name ?? null,
          customerCode: cu?.code ?? null,
          city: cu?.city ?? null,
          areaName: cu?.territoryNodeId ? (terr.get(cu.territoryNodeId) ?? null) : null,
          purposeCode: i.purposeCode,
          timeFrom: i.timeFrom,
          timeTo: i.timeTo,
        };
      });
  };
  const moveInboxItemOf = (c: Caller, a: MApproval) => {
    const e = c.t.exceptions.find((x) => x.id === a.subjectId);
    const p = (e?.pendingAction ?? {}) as { date?: string };
    const mine = a.status === 'PENDING' && a.approverIds.includes(c.userId) && has(c, approvePerm(a));
    return {
      id: a.id,
      title: `Carry forward ${e?.date ?? ''} → ${p.date ?? ''}`,
      entityKey: 'carry_forward',
      recordId: a.subjectId,
      action: a.action ?? 'reassign',
      fromState: 'OPEN',
      toState: 'ACTIONED',
      status: a.status,
      requester: ref(c.tenantId, a.requesterId),
      ruleKey: 'carry_forward_rule',
      step: { index: 0, count: 1, mode: 'ANY' as const, dueAt: null, overdue: false },
      mine: mine ? { via: 'REPORTING_LINE', delegatedFrom: null } : null,
      version: a.version,
      createdAt: a.createdAt,
      updatedAt: a.createdAt,
      entityLabels: L('Carry forward', 'आगे बढ़ाना', 'पुढे नेणे'),
      period: e ? { start: e.date, end: e.date, label: e.date } : null,
      amount: null,
      subject: e ? ref(c.tenantId, e.userId) : null,
      facts: { ...NO_FACTS, from: e?.date ?? null, date: p.date ?? null },
      titleParts: { personName: e ? userName(c.tenantId, e.userId) : null, customerName: e ? (customerOf(c.tenantId, e.customerId)?.name ?? null) : null, number: null, periodKind: e ? ('RANGE' as const) : null, text: null },
    };
  };
  /** A decided move: approved → applied as requested (from today when its day has passed); otherwise the item stays. */
  const decideMove = (c: Caller, e: MException, approve: boolean) => {
    const pending = e.pendingAction ?? {};
    e.approvalRequestId = null;
    e.pendingAction = null;
    e.version++;
    e.updatedAt = nowIso();
    if (!approve) return;
    const date = str(pending.date);
    // Applied as the system (the approver need not see the receiver; the requester's scope was checked at the move).
    const x = planAction(c, e, { ...pending, date: date && date < today() ? today() : date || undefined }, true);
    try {
      applyAction(c, e, x);
    } catch {
      throw err('CONFLICT', 'The plan changed; this move no longer fits', 409, { reason: 'PLAN_CHANGED' });
    }
  };
  setMockExternalApprovals({
    owns: (tenantId, id) => Boolean(state.tenants[tenantId]?.approvals.some((a) => a.id === id)),
    inbox: (req, box) => {
      const c = callerOf(req);
      return c.t.approvals
        .filter((a) =>
          box === 'mine' ? a.status === 'PENDING' && a.approverIds.includes(c.userId) : box === 'requested' ? a.requesterId === c.userId : box === 'decided' ? a.decidedBy === c.userId : false,
        )
        .map((a) => inboxItemOf(c, a));
    },
    detail: (req, id) => {
      const c = callerOf(req);
      const a = c.t.approvals.find((x) => x.id === id)!;
      if (!(a.requesterId === c.userId || a.approverIds.includes(c.userId) || has(c, 'planView'))) throw notFound('Approval request');
      const item = inboxItemOf(c, a);
      const p = a.kind === 'PLAN' ? c.t.plans.find((x) => x.id === a.subjectId) : null;
      const ch = a.kind === 'CHANGE' ? c.t.changes.find((x) => x.id === a.subjectId) : null;
      const ex = a.kind === 'MOVE' ? c.t.exceptions.find((x) => x.id === a.subjectId) : null;
      const chPlan = ch ? c.t.plans.find((x) => x.id === ch.planId) : null;
      const span = (x: MPlan | null | undefined) => {
        const per = x ? periodOf(c.t, x.periodId) : undefined;
        return per && x ? { periodStart: per.startDate, periodEnd: per.endDate, periodLabel: periodCode(x.kind, per.startDate) } : {};
      };
      const data = p
        ? { kind: p.kind, ...span(p), ownerUserId: p.ownerUserId, nodeId: p.nodeId, ...(a.kind === 'PLAN' && a.warnings?.length ? { warnings: a.warnings } : {}) }
        : ch
          ? { planId: ch.planId, planKind: chPlan?.kind, ...span(chPlan), added: ch.add.length, removed: ch.remove.length, updated: ch.update.length, reason: ch.reason }
          : ex
            ? { ...(ex.pendingAction ?? {}), fromDate: ex.date, fromUserId: ex.userId, customerId: ex.customerId, kind: ex.kind }
            : {};
      return {
        ...item,
        ruleVersion: 1,
        comment: a.comment ?? null,
        decidedAt: a.decidedAt ?? null,
        record: {
          id: a.subjectId,
          entityKey: item.entityKey,
          title: item.title,
          dataSource: 'SNAPSHOT',
          data,
          stateKey: p?.status ?? ch?.status ?? ex?.status ?? null,
          version: p?.version ?? ch?.version ?? 1,
          formKey: item.entityKey,
          formVersion: 1,
        },
        form: { key: item.entityKey, version: 1, schema: null },
        workflow: { key: a.kind === 'MOVE' ? 'carry_forward' : 'plan', version: 1 },
        ...(() => {
          if (!p) return { planStops: null, planStopsTruncated: false };
          const rows = planStopsOf(c, p.id, PLAN_STOPS_MAX + 1);
          return { planStops: rows.slice(0, PLAN_STOPS_MAX), planStopsTruncated: rows.length > PLAN_STOPS_MAX };
        })(),
        steps: [
          {
            index: 0,
            mode: 'ANY',
            status: a.status,
            startedAt: a.createdAt,
            dueAt: null,
            decidedAt: a.decidedAt ?? null,
            approvers: a.approverIds.map((u) => ({
              userId: u,
              name: userName(c.tenantId, u) ?? u,
              status: a.status === 'PENDING' ? 'PENDING' : a.decidedBy === u ? a.status : 'SKIPPED',
              via: 'ROUTE',
              delegatedFrom: null,
              reason: { code: 'LEVELS_UP', params: { levels: 1 } },
              decidedAt: a.decidedBy === u ? (a.decidedAt ?? null) : null,
            })),
          },
        ],
        history: [],
        can: { approve: Boolean(item.mine), reject: Boolean(item.mine), return: false, delegate: false, comment: false, cancel: false },
      };
    },
    act: (req, id) => {
      const c = callerOf(req);
      const a = c.t.approvals.find((x) => x.id === id)!;
      const b = body(req);
      strictKeys(b, ['action', 'operationId', 'version', 'comment', 'delegateToUserId']);
      const action = str(b.action);
      const opId = str(b.operationId);
      if (!opId) throw invalid('operationId', 'Required');
      if (a.ops[opId]) return { ...(a.ops[opId] as object), replayed: true };
      if (!['APPROVE', 'REJECT'].includes(action)) throw err('CONFLICT', 'This action is not available here', 409, { reason: 'ACTION_NOT_AVAILABLE' });
      if (!has(c, approvePerm(a)) || !a.approverIds.includes(c.userId)) throw err('FORBIDDEN', 'You are not an approver of this request', 403, { reason: 'NOT_APPROVER' });
      if (a.status !== 'PENDING') throw err('CONFLICT', 'This request was already decided', 409, { reason: 'REQUEST_CLOSED' });
      if (b.version !== a.version) throw err('CONFLICT', 'The request changed. Reload and try again.', 409, { reason: 'REQUEST_CHANGED', currentVersion: a.version });
      const comment = str(b.comment) || null;
      if (action === 'REJECT' && !comment) throw err('VALIDATION_FAILED', 'Add a reason', 400, [{ path: 'comment', code: 'REQUIRED' }]);
      // P11-C65: the receiver of a waiting move is checked again; refused, nothing changes and the request stays open
      if (action === 'APPROVE' && a.kind === 'MOVE') {
        const e = c.t.exceptions.find((x) => x.id === a.subjectId);
        const to = str((e?.pendingAction ?? {}).userId);
        const refuse = (why: 'INACTIVE' | 'OUT_OF_SCOPE') =>
          err('CONFLICT', 'This person cannot take over the work any more. Reject the request and choose again.', 409, { reason: 'RECEIVER_NOT_AVAILABLE', userId: to, why });
        if (e && to && to !== e.userId) {
          if (!users(c.tenantId).some((u) => u.id === to)) throw refuse('INACTIVE');
          // still in the range of who asked for it (who may not move work any more: only the person counts)
          const asker: Caller = { ...c, userId: a.requesterId, perms: new Set(authzOf(c.tenantId, a.requesterId).permissions) };
          if (has(asker, 'exceptionAction') && !sees(asker, 'exceptionAction', to)) throw refuse('OUT_OF_SCOPE');
        }
      }
      a.status = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      a.version++;
      a.comment = comment;
      a.decidedAt = nowIso();
      a.decidedBy = c.userId;
      if (a.kind === 'MOVE') {
        const e = c.t.exceptions.find((x) => x.id === a.subjectId);
        if (e && e.approvalRequestId === a.id) decideMove(c, e, a.status === 'APPROVED');
      } else if (a.kind === 'PLAN')
        decidePlan(
          c,
          c.t.plans.find((x) => x.id === a.subjectId)!,
          a.status === 'APPROVED',
          comment,
        );
      else
        decideChange(
          c,
          c.t.changes.find((x) => x.id === a.subjectId)!,
          a.status === 'APPROVED',
          comment,
        );
      const out = { requestId: a.id, action, status: a.status, stepIndex: 0, replayed: false, version: a.version };
      a.ops[opId] = out;
      save();
      return out;
    },
  });

  /** A weekly plan of the own plan's owner (any live state) whose week holds the own plan's day. */
  function weekCovering(t: TPlan, p: MPlan): MPlan | undefined {
    const day = periodOf(t, p.periodId)?.startDate;
    if (!day) return undefined;
    return t.plans.find((w) => {
      if (w.kind !== 'WEEK' || w.ownerUserId !== p.ownerUserId || PLAN_STATES[w.status]?.category === 'CANCELLED') return false;
      const per = periodOf(t, w.periodId);
      return !!per && per.startDate <= day && per.endDate >= day;
    });
  }
  /** Close an own daily plan by the system (no actor): `cancel`, a waiting request cancelled with the same comment. */
  function systemCancel(tenantId: string, t: TPlan, p: MPlan, reason: string) {
    const a = p.approvalId ? t.approvals.find((x) => x.id === p.approvalId && x.status === 'PENDING') : undefined;
    if (a) {
      a.status = 'CANCELLED';
      a.comment = reason;
      a.version++;
    }
    p.approvalId = null;
    p.status = 'CANCELLED';
    p.version++;
    p.updatedAt = nowIso();
    addVersion(t, p, 'CANCEL', null, reason);
    mockAppendAudit(tenantId, { action: 'plan.cancel', entity: 'plan', entityId: p.id, actorUserId: null, actorName: null, reason, after: { version: p.version, auto: true }, before: null });
  }
  /** §11.9.7 H1: approving a weekly plan closes its owner's own daily plans of that week that are not in force yet. */
  function cancelCoveredOwnPlans(tenantId: string, t: TPlan, week: MPlan) {
    const per = periodOf(t, week.periodId);
    if (!per) return;
    for (const p of t.plans) {
      if (p.kind !== 'DAY' || !isOwnPlan(p) || p.ownerUserId !== week.ownerUserId || p.publishedAt || !['DRAFT', 'SUBMITTED', 'APPROVED'].includes(p.status)) continue;
      const day = periodOf(t, p.periodId)?.startDate;
      if (day && day >= per.startDate && day <= per.endDate) systemCancel(tenantId, t, p, 'WEEK_PLAN_COVERS');
    }
  }
  /**
   * §11.9.6 planning job step `ownPlanExpiry`: an own daily plan whose day is before today and that was never
   * published is cancelled by the system (reason DAY_PASSED, no actor) through the workflow's `cancel`; a waiting
   * request is cancelled with it (items of a cancelled plan read CANCELLED). Published and manager-made plans are untouched.
   */
  function expireOwnPlans(tenantId: string, t: TPlan) {
    const d = today();
    let changed = false;
    for (const p of t.plans) {
      if (p.kind !== 'DAY' || !isOwnPlan(p) || p.publishedAt || !['DRAFT', 'SUBMITTED', 'APPROVED'].includes(p.status)) continue;
      const day = periodOf(t, p.periodId)?.startDate;
      if (!day || day >= d) continue;
      systemCancel(tenantId, t, p, 'DAY_PASSED');
      changed = true;
    }
    if (changed) save();
  }

  /* ---------- exceptions: end-of-day sweep (PENDING) ---------- */
  function sweep(tenantId: string, t: TPlan) {
    const d = today();
    let changed = false;
    for (const v of t.visits.filter((x) => x.status === 'OPEN' && x.date < d)) {
      if (t.exceptions.some((e) => e.visitId === v.id)) continue;
      t.exceptions.push({
        id: uuid(),
        kind: 'PENDING',
        status: 'OPEN',
        userId: v.userId,
        customerId: v.customerId,
        date: v.date,
        reasonCode: null,
        remark: null,
        ownerUserId: managersOf(tenantId, v.userId)[0] ?? null,
        itemId: v.itemId,
        visitId: v.id,
        createdAt: nowIso(),
        version: 1,
      });
      changed = true;
    }
    if (changed) save();
  }

  /* ---------- seed: plans, executed visits, exceptions, targets, issues (from the Phase 7 mock) ---------- */
  function seed(tenantId: string, t: TPlan) {
    if (t.seeded) return;
    t.seeded = true;
    const c7 = core(tenantId);
    const withBeat = new Set((c7?.beatAssignments ?? []).filter((a) => a.kind === 'USER').map((a) => a.targetId));
    // People with beats first (their plans come from the beats), then those owning customers.
    const field = [...fieldUsers(tenantId)].sort((a, b) => Number(withBeat.has(b.id)) - Number(withBeat.has(a.id)) || a.name.localeCompare(b.name)).slice(0, 6);
    const d = today();
    const thisWeek = weekOf(t, d)!;
    const lastWeek = weekOf(t, addDays(thisWeek.startDate, -1))!;
    const sys = { tenantId, userId: mockUsersWithRoleKey(tenantId, 'ORG_ADMIN')[0] ?? field[0]?.id ?? 'system', t };
    const custs = (core(tenantId)?.customers ?? []).filter((x) => !x.deleted && isActiveCustomer(tenantId, x.id));
    const reasons = ['SHOP_CLOSED', 'OWNER_ABSENT', 'OTHER'];
    field.forEach((u, ui) => {
      // Last week: approved and executed (completed / missed / pending) — the exceptions centre's queue.
      const lw = weeklyPlanFor(sys, u.id, lastWeek.startDate);
      const fill = (p: MPlan, per: MPeriod) => {
        generateWeekly(tenantId, t, p);
        if (itemsOf(t, p.id).length) return;
        // No beats: the person's own customers (else unassigned ones), two a day.
        const mine = custs
          .filter((x) => x.assignedUserId === u.id)
          .concat(custs.filter((x) => !x.assignedUserId).slice(ui * 8))
          .slice(0, 10);
        datesOf(per.startDate, per.endDate)
          .filter((x) => !blockedOf(tenantId, x))
          .slice(0, 5)
          .forEach((day, di) => mine.slice(di * 2, di * 2 + 2).forEach((cu, k) => t.items.push(newItem(p.id, { customerId: cu.id, date: day, sequence: k + 1, source: 'GENERATED' }))));
      };
      fill(lw, lastWeek);
      lw.status = 'IN_PROGRESS';
      lw.approvedAt = nowIso();
      lw.lockedAt = nowIso();
      addVersion(t, lw, 'APPROVED', null, null);
      itemsOf(t, lw.id).forEach((it, k) => {
        if (it.date >= d) return;
        const v: MVisit = {
          id: uuid(),
          itemId: it.id,
          userId: u.id,
          customerId: it.customerId,
          date: it.date,
          sequence: it.sequence,
          status: 'COMPLETED',
          productive: k % 3 !== 2,
          orderValue: k % 3 !== 2 ? 1500 + ((k * 731) % 4000) : 0,
          collection: k % 4 === 0 ? 1000 : 0,
        };
        if (k % 5 === 3) {
          v.status = 'MISSED';
          v.productive = false;
          v.orderValue = 0;
          v.collection = 0;
          const reason = reasons[(k + ui) % reasons.length];
          t.exceptions.push({
            id: uuid(),
            kind: 'MISSED',
            status: 'OPEN',
            userId: u.id,
            customerId: it.customerId,
            date: it.date,
            reasonCode: reason,
            remark: reason === 'OTHER' ? 'Road closed for repairs' : null,
            ownerUserId: managersOf(tenantId, u.id)[0] ?? null,
            itemId: it.id,
            visitId: v.id,
            createdAt: nowIso(),
            version: 1,
          });
        } else if (k % 5 === 4) v.status = 'OPEN'; // becomes PENDING in the sweep
        it.visitId = v.id;
        t.visits.push(v);
        t.published[`${u.id}:${it.date}`] = { at: nowIso(), by: null };
      });
      // This week: one draft, one submitted, the rest approved.
      const tw = weeklyPlanFor(sys, u.id, thisWeek.startDate);
      fill(tw, thisWeek);
      if (ui === 1) {
        tw.status = 'SUBMITTED';
        tw.submittedAt = nowIso();
        tw.approvalId = openApproval({ ...sys, userId: u.id }, 'PLAN', tw.id, u.id)?.id ?? null;
        addVersion(t, tw, 'SUBMIT', u.id, null);
      } else if (ui >= 2) {
        tw.status = 'APPROVED';
        tw.approvedAt = nowIso();
        tw.lockedAt = nowIso();
        addVersion(t, tw, 'APPROVED', null, null);
      }
    });
    // Next week: one approved plan (the third field person), so planning always has work ahead — also on the last day
    // of a week (the night run's Sunday clock, GAPS P10-W45). The people with own daily plans below (4th to 6th) keep
    // next week free, and nobody has a plan for the week after (moved work then waits, §11.10).
    const nextWeekStart = addDays(thisWeek.endDate, 1);
    field.slice(2, 3).forEach((u) => {
      const nw = weeklyPlanFor(sys, u.id, nextWeekStart);
      const per = weekOf(t, nextWeekStart)!;
      generateWeekly(tenantId, t, nw);
      if (!itemsOf(t, nw.id).length) {
        const mine = custs.filter((x) => x.assignedUserId === u.id).concat(custs.filter((x) => !x.assignedUserId).slice(16)).slice(0, 10);
        datesOf(per.startDate, per.endDate)
          .filter((x) => !blockedOf(tenantId, x))
          .slice(0, 5)
          .forEach((day, di) => mine.slice(di * 2, di * 2 + 2).forEach((cu, k) => t.items.push(newItem(nw.id, { customerId: cu.id, date: day, sequence: k + 1, source: 'GENERATED' }))));
      }
      nw.status = 'APPROVED';
      nw.approvedAt = nowIso();
      nw.lockedAt = nowIso();
      addVersion(t, nw, 'APPROVED', null, null);
    });
    // §11.9 own daily plans: three people sent a plan from the phone for the first working day of next week (a day
    // no weekly plan covers yet); it waits in their manager's approvals inbox (§11.9.6).
    const nextDay = datesOf(addDays(thisWeek.endDate, 1), addDays(thisWeek.endDate, 7)).find((x) => !blockedOf(tenantId, x));
    const ownPurposes = [...mockMasterCodes(tenantId, 'visit_purpose')];
    if (nextDay)
      field.slice(3, 6).forEach((u, k) => {
        ensurePeriods(tenantId, t, nextDay);
        const per = dayPeriod(t, nextDay);
        const own: MPlan = {
          id: uuid(),
          kind: 'DAY',
          title: `${userName(tenantId, u.id) ?? ''} · ${nextDay}`,
          notes: null,
          publishedAt: null,
          parentPlanId: null,
          periodId: per.id,
          nodeId: null,
          ownerUserId: u.id,
          status: 'SUBMITTED',
          version: 2,
          lockedAt: null,
          submittedAt: nowIso(),
          approvedAt: null,
          updatedAt: nowIso(),
          createdBy: u.id,
          origin: 'OWN',
          approvalId: null,
          rejectionComment: null,
        };
        t.plans.push(own);
        custs
          .filter((x) => x.assignedUserId === u.id)
          .concat(custs.slice(10 + k * 3))
          .slice(0, 3)
          .forEach((cu, i) =>
            // the phone sends a purpose and a time slot with each stop (simulator part 2 N4: the approver sees them)
            t.items.push(
              newItem(own.id, {
                customerId: cu.id,
                date: nextDay,
                sequence: i + 1,
                source: 'MANUAL',
                purposeCode: ownPurposes[i % Math.max(ownPurposes.length, 1)] ?? null,
                timeFrom: `${String(10 + i * 2).padStart(2, '0')}:00`,
                timeTo: i === 2 ? null : `${String(11 + i * 2).padStart(2, '0')}:00`,
              }),
            ),
          );
        own.version = 1;
        addVersion(t, own, 'CREATE', u.id, null);
        own.version = 2;
        addVersion(t, own, 'SUBMIT', u.id, null);
        // §11.9.6: the seeded rule `plan_daily_own` sends it to the person's manager (approvals inbox)
        if (t.ownDayRule !== false) own.approvalId = openApproval({ ...sys, userId: u.id }, 'PLAN', own.id, u.id)?.id ?? null;
      });
    // §11.9.6 expiry: one own daily plan sent for a day that has passed without a decision; the planning job closes it
    // (DAY_PASSED) on the next request.
    const pastDay = datesOf(addDays(d, -7), addDays(d, -1)).reverse().find((x) => !blockedOf(tenantId, x));
    const late = field[0];
    if (pastDay && late) {
      ensurePeriods(tenantId, t, pastDay);
      const per = dayPeriod(t, pastDay);
      const own: MPlan = {
        id: uuid(),
        kind: 'DAY',
        title: `${userName(tenantId, late.id) ?? ''} · ${pastDay}`,
        notes: null,
        publishedAt: null,
        parentPlanId: null,
        periodId: per.id,
        nodeId: null,
        ownerUserId: late.id,
        status: 'SUBMITTED',
        version: 2,
        lockedAt: null,
        submittedAt: nowIso(),
        approvedAt: null,
        updatedAt: nowIso(),
        createdBy: late.id,
        origin: 'OWN',
        approvalId: null,
        rejectionComment: null,
      };
      t.plans.push(own);
      custs
        .filter((x) => x.assignedUserId === late.id)
        .slice(0, 2)
        .forEach((cu, i) => t.items.push(newItem(own.id, { customerId: cu.id, date: pastDay, sequence: i + 1, source: 'MANUAL' })));
      own.version = 1;
      addVersion(t, own, 'CREATE', late.id, null);
      own.version = 2;
      addVersion(t, own, 'SUBMIT', late.id, null);
      if (t.ownDayRule !== false) own.approvalId = openApproval({ ...sys, userId: late.id }, 'PLAN', own.id, late.id)?.id ?? null;
    }
    // Targets: the month at the top of the reporting tree.
    const month = t.periods.find((p) => p.kind === 'MONTH' && p.startDate <= d && p.endDate >= d);
    const roots = mockTreeNodes(tenantId, REPORTING_TREE).filter((n) => n.parentId === null);
    if (month && roots[0]) {
      const types = mockMasterCodes(tenantId, 'target_type');
      for (const [code, value] of [
        ['SALES', 1_000_000],
        ['COVERAGE', 90],
        ['COLLECTION', 600_000],
        ['NEW_CUSTOMER', 20],
      ] as const) {
        if (!types.has(code)) continue;
        const id = uuid();
        t.targets.push({
          id,
          periodId: month.id,
          typeCode: code,
          nodeId: roots[0].id,
          value,
          notes: null,
          status: 'PUBLISHED',
          approvalId: null,
          publishedAt: nowIso(),
          version: 1,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
        t.targetHistory.push({ id: uuid(), targetId: id, action: 'CREATED', allocationId: null, before: null, after: { value }, reason: 'Monthly target', actorId: null, at: nowIso() });
      }
    }
    // Week targets (GAPS "week targets in the web mock"): completed visits this week, one share per field person, so
    // week closure shows Target / Achievement / Gap in mock mode too.
    const week = weekOf(t, d);
    if (week && roots[0] && mockMasterCodes(tenantId, 'target_type').has('VISIT') && field.length) {
      const perPerson = 20;
      const id = uuid();
      t.targets.push({
        id,
        periodId: week.id,
        typeCode: 'VISIT',
        nodeId: roots[0].id,
        value: perPerson * field.length,
        notes: null,
        status: 'PUBLISHED',
        approvalId: null,
        publishedAt: nowIso(),
        version: 1,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      });
      for (const u of field) t.allocations.push({ id: uuid(), targetId: id, parentAllocationId: null, nodeId: null, userId: u.id, value: perPerson, version: 1, updatedAt: nowIso() });
      t.targetHistory.push({
        id: uuid(),
        targetId: id,
        action: 'CREATED',
        allocationId: null,
        before: null,
        after: { value: perPerson * field.length },
        reason: 'Week target',
        actorId: null,
        at: nowIso(),
      });
    }
    // An issue raised from the field.
    if (field[0]) {
      const assignee = managersOf(tenantId, field[0].id)[0] ?? null;
      t.issues.push({
        id: uuid(),
        title: 'Distributor stock-out on two items',
        body: 'Two fast-moving items were out of stock at the distributor all week.',
        typeCode: 'STOCK_ISSUE',
        status: 'OPEN',
        raisedBy: field[0].id,
        assigneeId: assignee,
        customerId: null,
        escalationLevel: 0,
        dueAt: new Date(nowFn().getTime() + policy(tenantId).issueSlaHours * 3_600_000).toISOString(),
        comments: [],
        createdAt: nowIso(),
        updatedAt: nowIso(),
        version: 1,
      });
    }
    save();
  }

  /* ================= §11.1 periods ================= */
  server
    .on('GET', '/admin/planning/periods', (req) => {
      const c = need(req, 'beat_planning', 'planView', 'targetView', 'periodClose');
      const q = req.query;
      const kind = q.get('kind');
      if (kind && !['MONTH', 'WEEK', 'DAY'].includes(kind)) throw invalid('kind', 'Invalid option');
      const status = q.get('status');
      if (status && !['OPEN', 'CLOSED'].includes(status)) throw invalid('status', 'Invalid option');
      const from = q.get('from');
      const to = q.get('to');
      const containing = q.get('containing');
      for (const d of [from, to, containing]) if (d) ensurePeriods(c.tenantId, c.t, d);
      const all: MPeriod[] =
        kind === 'DAY'
          ? datesOf(from ?? containing ?? today(), to ?? addDays(from ?? containing ?? today(), 6)).map((d) => dayPeriod(c.t, d))
          : c.t.periods.filter((p) => (kind ? p.kind === kind : p.kind !== 'DAY'));
      const rows = all
        .filter((p) => (!from || p.endDate >= from) && (!to || p.startDate <= to) && (!containing || (p.startDate <= containing && p.endDate >= containing)) && (!status || p.status === status))
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.kind.localeCompare(b.kind))
        .map((p) => periodDto(c.tenantId, p));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(500, Math.max(1, Number(q.get('pageSize')) || 100)));
    })
    .on('POST', '/admin/planning/periods/generate', (req) => {
      const c = need(req, 'beat_planning', 'planCreate', 'periodClose');
      const b = body(req);
      strictKeys(b, ['through']);
      const through = b.through ? dateOf(b.through, 'through') : addDays(today(), orgPlanning(c.tenantId).daysAhead + 7);
      const before = c.t.periods.length;
      ensurePeriods(c.tenantId, c.t, through);
      save();
      return { created: c.t.periods.length - before, from: today(), through };
    });

  /* ================= §11.1 plans ================= */
  const reachable = (c: Caller, p: MPlan) => p.createdBy === c.userId || sees(c, 'planView', p.ownerUserId);
  /** §11.10: the plan node's share of each target of the plan's period (target node = plan node, else its allocation). */
  const targetSharesOf = (c: Caller, p: MPlan) => {
    const out = new Map<string, { targetId: string; allocationId: string | null; value: number }>();
    if (p.kind !== 'MONTH' || !p.nodeId) return out;
    for (const tg of c.t.targets.filter((x) => x.periodId === p.periodId)) {
      if (tg.nodeId === p.nodeId) out.set(tg.typeCode, { targetId: tg.id, allocationId: null, value: tg.value });
      else {
        const a = c.t.allocations.find((x) => x.targetId === tg.id && !x.deleted && x.nodeId === p.nodeId);
        if (a) out.set(tg.typeCode, { targetId: tg.id, allocationId: a.id, value: a.value });
      }
    }
    return out;
  };
  /** §11.10 PlanImpact.targetWarnings: monthly commitments above the node's share of the target. */
  const targetWarningsOf = (c: Caller, p: MPlan) => {
    const shares = targetSharesOf(c, p);
    const sums = new Map<string, number>();
    for (const i of itemsOf(c.t, p.id)) if (i.itemType === 'COMMITMENT' && i.metricCode) sums.set(i.metricCode, (sums.get(i.metricCode) ?? 0) + (i.value ?? 0));
    const blocking = commitmentPolicy(c.tenantId) === 'BLOCK';
    return [...sums]
      .flatMap(([metricCode, v]) => {
        const sh = shares.get(metricCode);
        return sh && v > sh.value ? [{ metricCode, targetId: sh.targetId, allocationId: sh.allocationId, parentValue: sh.value, allocated: round2(v), remaining: round2(sh.value - v), blocking }] : [];
      })
      .sort((a, b) => a.metricCode.localeCompare(b.metricCode));
  };
  /** §11.10 targetRef of monthly items: the target (node's whole share), the node's allocation, or one directly below it. */
  const targetRefIssue = (c: Caller, p: MPlan, ref: string, metricCode: string | null): string | null => {
    const a = c.t.allocations.find((x) => x.id === ref && !x.deleted);
    const tg = c.t.targets.find((x) => x.id === (a ? a.targetId : ref));
    if (!tg) return 'NOT_FOUND';
    if (tg.periodId !== p.periodId || tg.typeCode !== (metricCode ?? tg.typeCode)) return 'TARGET_MISMATCH';
    const sh = targetSharesOf(c, p).get(tg.typeCode);
    const ok = !!sh && sh.targetId === tg.id && (!a || a.id === sh.allocationId || a.parentAllocationId === sh.allocationId);
    return ok ? null : 'NOT_IN_SCOPE';
  };
  const findPlan = (c: Caller, id: string) => {
    const p = c.t.plans.find((x) => x.id === id);
    if (!p || !reachable(c, p)) throw notFound('Plan');
    return p;
  };
  const mustEdit = (c: Caller, p: MPlan) => {
    if (!sees(c, 'planEdit', p.ownerUserId) && !sees(c, 'planCreate', p.ownerUserId)) throw notFound('Plan');
    const r = lockedReasonOf(c, p);
    if (r || !editable(p)) throw err('CONFLICT', 'This plan is locked. Ask for a change instead.', 409, { reason: 'PLAN_LOCKED', lockedReason: r ?? 'SUBMITTED' });
  };
  server
    .on('GET', '/admin/plans', (req) => {
      const c = need(req, 'beat_planning', 'planView');
      const q = req.query;
      const kind = q.get('kind');
      if (kind && !['MONTH', 'WEEK', 'DAY'].includes(kind)) throw invalid('kind', 'Invalid option');
      const text = (q.get('q') ?? '').toLowerCase();
      const nodeIds = q.get('nodeId') ? mockSubtreeNodeIds(c.tenantId, q.get('nodeId')!) : null;
      const from = q.get('from');
      const to = q.get('to');
      const rows = c.t.plans
        .filter((p) => reachable(c, p))
        .filter((p) => !q.get('periodId') || p.periodId === q.get('periodId'))
        .filter((p) => !kind || p.kind === kind)
        .filter((p) => !q.get('ownerUserId') || p.ownerUserId === q.get('ownerUserId'))
        .filter((p) => !q.get('status') || p.status === q.get('status'))
        .filter((p) => !nodeIds || (p.nodeId !== null && nodeIds.has(p.nodeId)))
        .map((p) => planRow(c, p))
        .filter((r) => (!from || r.periodEnd >= from) && (!to || r.periodStart <= to))
        .filter((r) => !text || `${r.ownerName ?? ''} ${r.nodeName ?? ''} ${r.title}`.toLowerCase().includes(text))
        .sort((a, b) => b.periodStart.localeCompare(a.periodStart) || (a.ownerName ?? a.nodeName ?? '').localeCompare(b.ownerName ?? b.nodeName ?? '') || a.id.localeCompare(b.id));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(200, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/plans', (req) => {
      const c = need(req, 'beat_planning', 'planCreate');
      const b = body(req);
      strictKeys(b, ['kind', 'periodId', 'date', 'ownerUserId', 'nodeId', 'title', 'notes', 'customData', 'items', 'generate']);
      const kind = str(b.kind) as MPlan['kind'];
      if (!['MONTH', 'WEEK', 'DAY'].includes(kind)) throw invalid('kind', 'Invalid option');
      let per = b.periodId ? periodOf(c.t, str(b.periodId)) : undefined;
      if (!per && b.date) {
        const d = dateOf(b.date, 'date');
        ensurePeriods(c.tenantId, c.t, d);
        per = kind === 'MONTH' ? c.t.periods.find((x) => x.kind === 'MONTH' && x.startDate <= d && x.endDate >= d) : kind === 'WEEK' ? (weekOf(c.t, d) ?? undefined) : dayPeriod(c.t, d);
      }
      if (!per) throw invalid(b.periodId ? 'periodId' : 'date', 'Unknown period', 'REQUIRED');
      if (per.kind !== kind) throw invalid('periodId', 'The period does not match the plan kind', 'NOT_ALLOWED');
      if (per.status === 'CLOSED') throw err('CONFLICT', 'This period is closed', 409, { reason: 'PERIOD_CLOSED' });
      if (per.endDate < today()) throw invalid('periodId', 'The period has ended', 'PAST_PERIOD');
      const ownerUserId = nstr(b.ownerUserId);
      const nodeId = nstr(b.nodeId);
      if (kind !== 'MONTH' && !ownerUserId) throw invalid('ownerUserId', 'Required', 'REQUIRED');
      if (kind === 'MONTH' && !nodeId) throw invalid('nodeId', 'Required', 'REQUIRED');
      if (ownerUserId && (!mockTenantUsers(c.tenantId).some((u) => u.id === ownerUserId) || !sees(c, 'planCreate', ownerUserId))) throw invalid('ownerUserId', 'Not found', 'NOT_FOUND');
      if (ownerUserId === c.userId && kind === 'WEEK' && visible(c, 'planCreate') !== 'ALL' && !(visible(c, 'planCreate') as Set<string>).size)
        throw err('FORBIDDEN', 'Your organization does not let people create their own weekly plans', 403, { reason: 'POLICY_EMPLOYEE_PLAN_OFF' });
      if (nodeId && !mockTreeNodes(c.tenantId, REPORTING_TREE).some((n) => n.id === nodeId)) throw invalid('nodeId', 'Not found', 'NOT_FOUND');
      const existing = c.t.plans.find((p) => p.kind === kind && p.periodId === per!.id && p.status !== 'CANCELLED' && (kind === 'MONTH' ? p.nodeId === nodeId : p.ownerUserId === ownerUserId));
      if (existing) throw err('DUPLICATE', 'A plan already exists for this period', 409, { existingId: existing.id, reason: 'PLAN_EXISTS' });
      const parent = kind === 'DAY' && ownerUserId ? c.t.plans.find((p) => p.kind === 'WEEK' && p.ownerUserId === ownerUserId && p.periodId === per!.parentId && p.status !== 'CANCELLED') : undefined;
      const p: MPlan = {
        id: uuid(),
        kind,
        title:
          str(b.title) || `${kind === 'MONTH' ? (mockTreeNodes(c.tenantId, REPORTING_TREE).find((n) => n.id === nodeId)?.name ?? '') : (userName(c.tenantId, ownerUserId) ?? '')} · ${per.startDate}`,
        notes: nstr(b.notes),
        publishedAt: null,
        parentPlanId: parent?.id ?? null,
        periodId: per.id,
        nodeId: nodeId ?? (ownerUserId ? nodeOfUser(c.tenantId, ownerUserId) : null),
        ownerUserId,
        status: 'DRAFT',
        version: 1,
        lockedAt: null,
        submittedAt: null,
        approvedAt: null,
        updatedAt: nowIso(),
        createdBy: c.userId,
        approvalId: null,
        rejectionComment: null,
      };
      const items = b.items === undefined ? [] : parseInputs(c, p, b.items, 'items', []);
      refuseIfBlocking(impactOf(c, p, items));
      c.t.plans.push(p);
      for (const i of items) c.t.items.push({ ...i, planId: p.id });
      if (b.generate === true && kind === 'WEEK') generateWeekly(c.tenantId, c.t, p);
      addVersion(c.t, p, 'CREATED', c.userId, null);
      if (kind === 'WEEK' && absorbWaiting(c, p)) addVersion(c.t, p, 'CARRY_FORWARD_IN', c.userId, null);
      audit(c, 'plan.created', 'plan', p.id, null, { kind, periodId: per.id, ownerUserId, nodeId });
      save();
      return planDetail(c, p);
    })
    /* §11.9 (review H3): the published plan workflow's states, readable with plan.record.view (filters, tones). */
    .on('GET', '/admin/plans/states', (req) => {
      need(req, 'beat_planning', 'planView');
      const targets = new Set(PLAN_MOVES.map((m) => m.to));
      const sources = new Set(PLAN_MOVES.flatMap((m) => m.from));
      return Object.entries(PLAN_STATES).map(([code, x]) => ({
        code,
        labels: x.labels,
        category: x.category,
        initial: code === 'DRAFT',
        terminal: targets.has(code) && !sources.has(code),
        version: 1,
      }));
    })
    .on('GET', '/admin/plans/:id', (req) => {
      const c = need(req, 'beat_planning', 'planView');
      return planDetail(c, findPlan(c, req.params.id));
    })
    .on('PATCH', '/admin/plans/:id', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'title', 'notes', 'customData', 'reason']);
      checkVersion(b, p.version);
      if (b.title !== undefined) p.title = str(b.title) || p.title;
      if (b.notes !== undefined) p.notes = nstr(b.notes);
      bump(c, p, 'EDITED', nstr(b.reason));
      save();
      return planDetail(c, p);
    })
    .on('POST', '/admin/plans/:id/items', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'items', 'reason']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      const add = parseInputs(c, p, b.items);
      if (!add.length) throw invalid('items', 'At least one item', 'REQUIRED');
      refuseIfBlocking(impactOf(c, p, [...itemsOf(c.t, p.id), ...add]));
      for (const i of add) c.t.items.push({ ...i, planId: p.id });
      bump(c, p, 'ITEMS_ADDED', nstr(b.reason));
      save();
      return planDetail(c, p);
    })
    .on('PATCH', '/admin/plans/:id/items', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'items']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      const res = afterChange(c, p, undefined, [], (Array.isArray(b.items) ? b.items : []) as unknown[]);
      if (!res.updates.length) throw invalid('items', 'At least one item', 'REQUIRED');
      refuseIfBlocking(impactOf(c, p, res.next));
      replaceItems(c.t, p, res.next);
      bump(c, p, 'ITEMS_UPDATED', null);
      save();
      return planDetail(c, p);
    })
    .on('POST', '/admin/plans/:id/items/remove', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'itemIds']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      const ids = Array.isArray(b.itemIds) ? b.itemIds.map(String) : [];
      if (!ids.length) throw invalid('itemIds', 'At least one item', 'REQUIRED');
      for (const id of ids) {
        const it = itemsOf(c.t, p.id).find((x) => x.id === id);
        if (!it) throw invalid('itemIds', 'Not an item of this plan', 'NOT_FOUND');
        if (it.visitId) throw err('CONFLICT', 'Items with a visit cannot be removed; act on the visit instead', 409, { reason: 'ITEM_HAS_VISIT', itemIds: [id] });
      }
      for (const it of c.t.items.filter((x) => ids.includes(x.id))) it.removed = true;
      // Close the gaps in each day's order.
      for (const d of new Set(c.t.items.filter((x) => ids.includes(x.id)).map((x) => x.date)))
        itemsOf(c.t, p.id)
          .filter((x) => x.date === d)
          .forEach((x, k) => (x.sequence = k + 1));
      bump(c, p, 'ITEMS_REMOVED', null);
      save();
      return planDetail(c, p);
    })
    .on('PUT', '/admin/plans/:id/sequence', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'date', 'itemIds']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      const date = dateOf(b.date, 'date');
      const ids = Array.isArray(b.itemIds) ? b.itemIds.map(String) : [];
      const day = itemsOf(c.t, p.id).filter((x) => x.date === date && x.itemType === 'VISIT');
      if (ids.length !== day.length || new Set(ids).size !== ids.length || day.some((x) => !ids.includes(x.id))) throw invalid('itemIds', 'Every visit item of the day, once', 'INCOMPLETE');
      ids.forEach((id, k) => {
        const it = day.find((x) => x.id === id)!;
        it.sequence = k + 1;
        const v = visitOf(c.t, it.visitId);
        if (v) v.sequence = k + 1;
      });
      bump(c, p, 'SEQUENCED', null);
      save();
      return planDetail(c, p);
    })
    .on('POST', '/admin/plans/:id/transitions', (req) => {
      const c = need(req, 'beat_planning', 'planSubmit', 'planApprove', 'planPublish', 'planEdit', 'periodClose');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['action', 'comment', 'version']);
      const action = str(b.action);
      const move = PLAN_MOVES.find((m) => m.action === action && m.from.includes(p.status) && (!m.kinds || m.kinds.includes(p.kind)));
      if (!move)
        throw err('INVALID_TRANSITION', 'This action is not available in the current state', 409, {
          from: p.status,
          action,
          allowed: PLAN_MOVES.filter((m) => m.from.includes(p.status)).map((m) => m.action),
        });
      // §11.9.7 M1 (checked before the permission, as on the server)
      if (needsApprovalFirst(p, action))
        throw err('INVALID_TRANSITION', 'This plan needs approval first', 409, {
          from: p.status,
          action,
          reason: 'APPROVAL_REQUIRED',
          allowed: PLAN_MOVES.filter((m) => m.from.includes(p.status) && !needsApprovalFirst(p, m.action)).map((m) => m.action),
        });
      if (!move.perm.some((x) => has(c, x))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: PERMS8[move.perm[0]][0] });
      if (!move.perm.some((x) => has(c, x) && sees(c, x, p.ownerUserId))) throw notFound('Plan');
      checkVersion(b, p.version);
      const comment = str(b.comment) || null;
      if (move.reasonRequired && !comment) throw invalid('comment', 'A reason is required', 'REQUIRED');
      const pend = pendingApproval(c, p);
      if (pend && ['approve', 'reject'].includes(action)) throw err('CONFLICT', 'This plan is waiting in the approvals inbox', 409, { reason: 'APPROVAL_PENDING', approvalRequestId: pend.id });
      if (['approve', 'reject'].includes(action) && p.ownerUserId === c.userId) throw err('FORBIDDEN', 'You cannot approve your own plan', 403, { reason: 'SELF_APPROVAL_FORBIDDEN' });
      // §11.10: commitments above the node's share of the target refuse submit / approve when the policy says BLOCK.
      if ((action === 'submit' || action === 'approve') && p.kind === 'MONTH') {
        const over = targetWarningsOf(c, p).find((w) => w.blocking);
        if (over)
          throw err('EXCEEDS_PARENT', 'The commitments go beyond the target', 409, {
            metricCode: over.metricCode,
            nodeId: p.nodeId,
            parentValue: over.parentValue,
            allocated: over.allocated,
            remaining: over.remaining,
          });
      }
      if (action === 'approve' || action === 'reject') {
        decidePlan(c, p, action === 'approve', comment);
        save();
        return planDetail(c, p);
      }
      if (action === 'submit') {
        if (!itemsOf(c.t, p.id).length) throw err('CONFLICT', 'An empty plan cannot be submitted', 409, { reason: 'PLAN_EMPTY' });
        const warnings = submitLoadWarnings(c, p);
        // §11.9.7 H1: an own daily plan is refused while a weekly plan of the owner (any live state) covers its day
        if (isOwnPlan(p) && p.kind === 'DAY') {
          const wk = weekCovering(c.t, p);
          if (wk) throw err('CONFLICT', 'A weekly plan covers this day', 409, { reason: 'WEEK_PLAN_COVERS', weekPlanId: wk.id });
        }
        // §11.9.6: the seeded rules cover weekly, monthly and OWN daily plans (`plan_daily_own`); a daily plan a manager
        // made (or an own one where the organization has no such rule) waits on the plan
        const req = needsRequest(c.t, p) ? openApproval(c, 'PLAN', p.id, p.ownerUserId ?? c.userId) : null;
        if (req) req.warnings = warnings;
        p.approvalId = req?.id ?? null;
        p.submittedAt = nowIso();
        p.version++;
        p.updatedAt = nowIso();
        c.t.versions.push({ planId: p.id, status: move.to, version: p.version, at: nowIso(), action: 'SUBMIT', actorId: c.userId, itemCount: itemsOf(c.t, p.id).length, comment, warnings });
        audit(c, 'plan.submit', 'plan', p.id, comment, { version: p.version });
        p.status = move.to;
        save();
        return planDetail(c, p);
      }
      if (action === 'withdraw') {
        const a = pendingApproval(c, p);
        if (a) a.status = 'CANCELLED';
        p.approvalId = null;
      }
      if (action === 'publish') {
        p.publishedAt = nowIso();
        if (p.kind === 'DAY') publishDay(c, p);
      }
      p.status = move.to;
      if (action === 'reopen') p.rejectionComment = null;
      bump(c, p, action.toUpperCase(), comment);
      save();
      return planDetail(c, p);
    })
    /* §11.9 (review H4): one transactional edit — remove, patch (day / order included), add — with the reason. */
    .on('POST', '/admin/plans/:id/edit', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'reason', 'add', 'remove', 'update', 'sequences']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      const reason = str(b.reason) || null;
      const remove = Array.isArray(b.remove) ? b.remove.map(String) : [];
      for (const id of remove) {
        const it = itemsOf(c.t, p.id).find((x) => x.id === id);
        if (it?.visitId) throw err('CONFLICT', 'Items with a visit cannot be removed; act on the visit instead', 409, { reason: 'ITEM_HAS_VISIT', itemIds: [id] });
      }
      const add = Array.isArray(b.add) ? b.add : [];
      const update = Array.isArray(b.update) ? b.update : [];
      const sequences = Array.isArray(b.sequences) ? (b.sequences as Record<string, unknown>[]) : [];
      if (!reason) throw invalid('reason', 'Required', 'REQUIRED');
      if (!add.length && !remove.length && !update.length && !sequences.length) throw invalid('add', 'Nothing to change', 'EMPTY_CHANGE');
      const before = new Set(itemsOf(c.t, p.id).map((x) => x.id));
      const res = afterChange(c, p, add.length ? add : undefined, remove, update);
      // `sequences`: the full visit order of a day — kept ids and "add:<index>" for the new items.
      const fresh = res.next.filter((x) => !before.has(x.id));
      sequences.forEach((sq, k) => {
        const date = dateOf(sq.date, `sequences.${k}.date`);
        const ids = (Array.isArray(sq.itemIds) ? sq.itemIds : []).map((x, j) => {
          const v = String(x);
          const m = /^add:(\d{1,4})$/.exec(v);
          const id = m ? fresh[Number(m[1])]?.id : v;
          if (!id) throw invalid(`sequences.${k}.itemIds.${j}`, 'Not an added item', 'NOT_FOUND');
          return id;
        });
        const day = res.next.filter((x) => x.date === date && x.itemType === 'VISIT');
        if (ids.length !== day.length || new Set(ids).size !== ids.length || day.some((x) => !ids.includes(x.id)))
          throw invalid(`sequences.${k}.itemIds`, 'Give every visit of the day once', 'INCOMPLETE_ORDER');
        ids.forEach((id, j) => {
          const it = res.next.find((x) => x.id === id)!;
          it.sequence = j + 1;
        });
      });
      refuseIfBlocking(impactOf(c, p, res.next));
      replaceItems(c.t, p, res.next);
      // Keep each day's order dense (1..n).
      for (const d of new Set(res.next.map((x) => x.date)))
        itemsOf(c.t, p.id)
          .filter((x) => x.date === d)
          .sort((a, b2) => a.sequence - b2.sequence)
          .forEach((x, k) => {
            x.sequence = k + 1;
            const v = visitOf(c.t, x.visitId);
            if (v) v.sequence = k + 1;
          });
      bump(c, p, 'EDITED_ITEMS', reason);
      save();
      return planDetail(c, p);
    })
    .on('GET', '/admin/plans/:id/versions', (req) => {
      const c = need(req, 'beat_planning', 'planView');
      const p = findPlan(c, req.params.id);
      return c.t.versions
        .filter((v) => v.planId === p.id)
        .sort((a, b) => b.version - a.version || b.at.localeCompare(a.at))
        .map((v) => versionDto(c, v));
    })
    /* ----- §11.2 builder support ----- */
    .on('GET', '/admin/plans/:id/impact', (req) => {
      const c = need(req, 'beat_planning', 'planView');
      const p = findPlan(c, req.params.id);
      const per = periodOf(c.t, p.periodId)!;
      const items = itemsOf(c.t, p.id).filter((i) => i.itemType !== 'VISIT' || isLoad(c, i));
      const pol = policy(c.tenantId);
      const cap = pol.maxVisitsPerDay;
      const reasonOn = (d: string) => {
        const b = blockedOf(c.tenantId, d);
        if (b) return b.kind === 'HOLIDAY' ? 'HOLIDAY' : 'WEEKLY_OFF';
        if (p.ownerUserId && absentOn(c.t, p.ownerUserId, d)) return 'ABSENCE';
        return null;
      };
      const days = datesOf(per.startDate, per.endDate).map((d) => {
        const planned = items.filter((i) => i.date === d && i.itemType === 'VISIT').length;
        const reason = reasonOn(d);
        return { date: d, working: reason === null, reason, planned, capacity: cap, overCapacity: planned > cap };
      });
      const duplicates: { date: string; customerId: string; itemIds: string[] }[] = [];
      for (const d of days) {
        const byCustomer = new Map<string, string[]>();
        for (const i of items.filter((x) => x.date === d.date && x.customerId)) byCustomer.set(i.customerId!, [...(byCustomer.get(i.customerId!) ?? []), i.id]);
        for (const [customerId, itemIds] of byCustomer) if (itemIds.length > 1) duplicates.push({ date: d.date, customerId, itemIds });
      }
      const nonWorkingConflicts = items.flatMap((i) => {
        const r = reasonOn(i.date);
        return r ? [{ itemId: i.id, date: i.date, reason: r }] : [];
      });
      const inactiveCustomers = items.filter((i) => i.customerId && !isActiveCustomer(c.tenantId, i.customerId)).map((i) => ({ itemId: i.id, customerId: i.customerId! }));
      const capacity = days.filter((d) => d.planned > 0).map((d) => ({ date: d.date, planned: d.planned, max: cap }));
      return {
        planId: p.id,
        ok: !days.some((d) => d.overCapacity) && (pol.allowDuplicateVisits || !duplicates.length) && !inactiveCustomers.length,
        days,
        capacity,
        duplicates: pol.allowDuplicateVisits ? [] : duplicates,
        nonWorkingConflicts,
        inactiveCustomers,
        // §11.9: the planning policy the checks used, and carried / pending work still waiting for a working day.
        policy: policyView(c.tenantId),
        waitingCarryForwards: p.kind === 'WEEK' && p.ownerUserId ? waitingFor(c.t, p.ownerUserId, periodOf(c.t, p.periodId)?.endDate ?? '').length : 0,
        targetWarnings: targetWarningsOf(c, p),
      };
    })
    .on('POST', '/admin/plans/:id/generate', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      if (p.kind !== 'WEEK') throw invalid('kind', 'Weekly plans only', 'NOT_ALLOWED');
      const res = generateWeekly(c.tenantId, c.t, p, { fromToday: true });
      bump(c, p, 'GENERATED', null);
      save();
      return { added: res.added, skipped: res.skipped, plan: planDetail(c, p) };
    })
    .on('GET', '/admin/plans/:id/candidates', (req) => {
      const c = need(req, 'beat_planning', 'planEdit', 'planCreate', 'planView');
      const p = findPlan(c, req.params.id);
      const q = req.query;
      const per = periodOf(c.t, p.periodId)!;
      const planned = new Map<string, string[]>();
      for (const i of itemsOf(c.t, p.id)) if (i.customerId) planned.set(i.customerId, [...(planned.get(i.customerId) ?? []), i.date]);
      const territory = q.get('territoryNodeId');
      const terrIds = territory ? mockSubtreeNodeIds(c.tenantId, territory) : null;
      const beat = q.get('beatId');
      const c7 = core(c.tenantId);
      const beatMembers = beat ? new Set((c7?.beatCustomers ?? []).filter((x) => x.beatId === beat).map((x) => x.customerId)) : null;
      const text = (q.get('q') ?? '').trim().toLowerCase();
      const polyRaw = q.get('polygon');
      const poly = polyRaw ? polyRaw.split(';').map((pt) => pt.split(',').map(Number) as [number, number]) : null;
      if (poly && (poly.length < 3 || poly.length > 200 || poly.some((x) => x.length !== 2 || x.some((n) => !Number.isFinite(n))))) throw invalid('polygon', '3–200 points lng,lat;…');
      const ring = poly ? [...poly, poly[0]] : null;
      const bbox = q.get('bbox')?.split(',').map(Number) ?? null;
      const vis = visible(c, 'planView');
      const classes = new Map(mockMasterValues(c.tenantId, 'customer_class').map((v) => [v.code, v.metadata]));
      const rows = (c7?.customers ?? [])
        .filter((x) => !x.deleted && isActiveCustomer(c.tenantId, x.id))
        .filter((x) => vis === 'ALL' || !x.assignedUserId || vis.has(x.assignedUserId))
        .filter((x) => !terrIds || (x.territoryNodeId !== null && terrIds.has(x.territoryNodeId)))
        .filter((x) => !q.get('category') || x.category === q.get('category'))
        .filter((x) => !q.get('customerClass') || x.customerClass === q.get('customerClass'))
        .filter((x) => !beatMembers || beatMembers.has(x.id))
        .filter((x) => !text || `${x.name} ${x.code} ${x.city ?? ''}`.toLowerCase().includes(text))
        .filter((x) => !ring || (x.lat !== null && x.lng !== null && inPolygon({ lat: x.lat, lng: x.lng }, ring)))
        .filter((x) => !bbox || bbox.length !== 4 || (x.lat !== null && x.lng !== null && x.lng >= bbox[0] && x.lat >= bbox[1] && x.lng <= bbox[2] && x.lat <= bbox[3]))
        .map((x) => {
          const last =
            c.t.visits
              .filter((v) => v.customerId === x.id && v.status === 'COMPLETED')
              .map((v) => v.date)
              .sort()
              .pop() ?? null;
          const perMonth = Number(classes.get(x.customerClass ?? '')?.visitsPerMonth) || 0;
          const every = x.visitEveryDays ?? (perMonth ? Math.floor(30 / perMonth) : null);
          const nextDue = last && every ? addDays(last, every) : null;
          return {
            customerId: x.id,
            code: x.code,
            name: x.name,
            lat: x.lat,
            lng: x.lng,
            category: x.category,
            customerClass: x.customerClass,
            territoryNodeId: x.territoryNodeId,
            beatIds: (c7?.beatCustomers ?? []).filter((m) => m.customerId === x.id).map((m) => m.beatId),
            everyNDays: every,
            lastVisitDate: last,
            nextDueDate: nextDue,
            due: every !== null && (!last || (nextDue !== null && nextDue <= per.endDate)),
            plannedDates: [...new Set(planned.get(x.id) ?? [])].sort(),
          };
        })
        .filter((x) => q.get('dueOnly') !== 'true' || x.due)
        .sort((a, z) => Number(z.due) - Number(a.due) || a.name.localeCompare(z.name));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(500, Math.max(1, Number(q.get('pageSize')) || 50)));
    })
    .on('POST', '/admin/plans/:id/copy', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['sourcePlanId', 'version', 'reason']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      if (p.kind === 'MONTH') throw invalid('kind', 'Weekly or daily plans only', 'NOT_ALLOWED');
      const src = findPlan(c, str(b.sourcePlanId));
      if (src.id === p.id) throw invalid('sourcePlanId', 'Pick another plan', 'SAME_PLAN');
      if (src.kind !== p.kind) throw invalid('sourcePlanId', 'A plan of the same kind', 'KIND_MISMATCH');
      const per = periodOf(c.t, p.periodId)!;
      const days = datesOf(per.startDate, per.endDate);
      const res = bulkAdd(
        c,
        p,
        itemsOf(c.t, src.id)
          .filter((i) => i.itemType === 'VISIT' && i.customerId)
          .flatMap((i) => {
            const d = days.find((x) => isoDow(x) === isoDow(i.date));
            return d
              ? [
                  {
                    date: d,
                    customerId: i.customerId!,
                    x: { beatId: i.beatId, timeFrom: i.timeFrom, timeTo: i.timeTo, purposeCode: i.purposeCode, priorityCode: i.priorityCode, expectedOutcome: i.expectedOutcome },
                  },
                ]
              : [];
          }),
        'COPY',
      );
      bump(c, p, 'COPIED', nstr(b.reason));
      save();
      return { added: res.added, skipped: res.skipped, plan: planDetail(c, p) };
    })
    .on('POST', '/admin/plans/:id/apply-template', (req) => {
      const c = need(req, 'beat_planning', 'planEdit');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['templateId', 'version']);
      checkVersion(b, p.version);
      mustEdit(c, p);
      if (p.kind === 'MONTH') throw invalid('kind', 'Weekly or daily plans only', 'NOT_ALLOWED');
      const tpl = c.t.templates.find((x) => x.id === str(b.templateId) && !x.deleted);
      if (!tpl) throw notFound('Template');
      const per = periodOf(c.t, p.periodId)!;
      const res = bulkAdd(
        c,
        p,
        datesOf(per.startDate, per.endDate).flatMap((d) =>
          tpl.items
            .filter((x) => x.weekday === isoDow(d))
            .sort((x, y) => (x.sequence ?? 99) - (y.sequence ?? 99))
            .map((ti) => ({
              date: d,
              customerId: ti.customerId,
              x: { purposeCode: ti.purposeCode, priorityCode: ti.priorityCode, timeFrom: ti.timeFrom, timeTo: ti.timeTo, expectedOutcome: ti.expectedOutcome },
            })),
        ),
        'TEMPLATE',
      );
      bump(c, p, 'TEMPLATE_APPLIED', null);
      save();
      return { added: res.added, skipped: res.skipped, plan: planDetail(c, p) };
    });

  /* ================= §11.1 change requests ================= */
  const changeDto = (c: Caller, ch: MChange) => {
    const p = c.t.plans.find((x) => x.id === ch.planId)!;
    return {
      id: ch.id,
      planId: ch.planId,
      planKind: p.kind,
      planTitle: p.title,
      ownerUserId: p.ownerUserId,
      ownerName: userName(c.tenantId, p.ownerUserId),
      status: ch.status,
      reason: ch.reason,
      diff: { add: ch.add, remove: ch.remove, update: ch.update },
      requestedBy: ch.requestedBy,
      requestedByName: userName(c.tenantId, ch.requestedBy),
      approvalRequestId: ch.approvalId,
      decidedBy: ch.decidedBy,
      decidedAt: ch.decidedAt,
      decisionComment: ch.decisionComment,
      planVersion: ch.planVersion,
      appliedVersion: ch.appliedVersion,
      version: ch.version,
      createdAt: ch.createdAt,
    };
  };
  server
    .on('POST', '/admin/plans/:id/change-requests', (req) => {
      const c = need(req, 'beat_planning', 'changeRequest');
      const p = findPlan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'reason', 'add', 'remove', 'update', 'sequences']);
      checkVersion(b, p.version);
      if (editable(p) && !lockedReasonOf(c, p)) throw err('CONFLICT', 'This plan can be edited directly', 409, { reason: 'PLAN_EDITABLE' });
      if (['COMPLETED', 'CANCELLED'].includes(p.status)) throw err('CONFLICT', 'This plan is closed', 409, { reason: 'PLAN_CLOSED' });
      const pending = c.t.changes.find((x) => x.planId === p.id && x.status === 'PENDING');
      if (pending) throw err('CONFLICT', 'A change request is already waiting for this plan', 409, { reason: 'CHANGE_PENDING', changeRequestId: pending.id });
      const reason = reasonOf(b);
      const add = Array.isArray(b.add) ? (b.add as Record<string, unknown>[]) : [];
      const remove = Array.isArray(b.remove) ? b.remove.map(String) : [];
      const update = Array.isArray(b.update) ? (b.update as { id: string; patch: Record<string, unknown> }[]) : [];
      if (!add.length && !remove.length && !update.length) throw invalid('add', 'Nothing to change', 'EMPTY_CHANGE');
      const res = afterChange(c, p, add, remove, update);
      for (const x of [...res.added, ...res.next.filter((n) => update.some((u) => u.id === n.id))]) if (x.date < today()) throw invalid('add', 'A day that has passed', 'PAST_DAY');
      refuseIfBlocking(impactOf(c, p, res.next));
      const ch: MChange = {
        id: uuid(),
        planId: p.id,
        requestedBy: c.userId,
        reason,
        status: 'PENDING',
        add: add.map((x) => ({ ...x, customerName: customerOf(c.tenantId, nstr(x.customerId))?.name ?? null })),
        remove,
        update: update.map((u) => ({ id: str(u.id), patch: u.patch ?? {} })),
        approvalId: null,
        decidedBy: null,
        decidedAt: null,
        decisionComment: null,
        planVersion: p.version,
        appliedVersion: null,
        version: 1,
        createdAt: nowIso(),
      };
      c.t.changes.push(ch);
      const sameDay = res.next.some((x) => x.date === today());
      const rule = orgPlanning(c.tenantId).sameDayChange;
      if (sameDay && rule === 'BLOCKED') throw err('CONFLICT', 'Same-day changes are not allowed', 409, { reason: 'SAME_DAY_CHANGE_BLOCKED' });
      if (sameDay && rule === 'ALLOWED') decideChange(c, ch, true, null);
      else ch.approvalId = openApproval(c, 'CHANGE', ch.id, p.ownerUserId ?? c.userId)?.id ?? null;
      addVersion(c.t, p, 'CHANGE_REQUESTED', c.userId, reason);
      audit(c, 'plan.change_requested', 'plan', p.id, reason, { changeRequestId: ch.id });
      save();
      return changeDto(c, ch);
    })
    .on('GET', '/admin/plan-change-requests', (req) => {
      const c = need(req, 'beat_planning', 'planView', 'changeApprove', 'changeRequest');
      const q = req.query;
      const status = q.get('status');
      if (status && !['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(status)) throw invalid('status', 'Invalid option');
      const rows = c.t.changes
        .filter((ch) => {
          const p = c.t.plans.find((x) => x.id === ch.planId);
          return p && (reachable(c, p) || ch.requestedBy === c.userId);
        })
        .filter((ch) => !status || ch.status === status)
        .filter((ch) => !q.get('planId') || ch.planId === q.get('planId'))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((ch) => changeDto(c, ch));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/plan-change-requests/:id/decision', (req) => {
      const c = need(req, 'beat_planning', 'changeApprove');
      const ch = c.t.changes.find((x) => x.id === req.params.id);
      const p = ch ? c.t.plans.find((x) => x.id === ch.planId) : undefined;
      if (!ch || !p || !reachable(c, p)) throw notFound('Change request');
      const b = body(req);
      strictKeys(b, ['decision', 'version', 'comment']);
      const decision = str(b.decision);
      if (!['APPROVE', 'REJECT'].includes(decision)) throw invalid('decision', 'Invalid option');
      checkVersion(b, ch.version);
      if (ch.status !== 'PENDING') throw err('CONFLICT', 'Already decided', 409, { reason: 'REQUEST_CLOSED' });
      if (ch.approvalId && c.t.approvals.some((a) => a.id === ch.approvalId && a.status === 'PENDING'))
        throw err('CONFLICT', 'This change is waiting in the approvals inbox', 409, { reason: 'APPROVAL_PENDING', approvalRequestId: ch.approvalId });
      if (ch.requestedBy === c.userId || p.ownerUserId === c.userId) throw err('FORBIDDEN', 'You cannot approve your own change', 403, { reason: 'SELF_APPROVAL_FORBIDDEN' });
      const comment = str(b.comment) || null;
      if (decision === 'REJECT' && !comment) throw invalid('comment', 'A reason is required', 'REQUIRED');
      decideChange(c, ch, decision === 'APPROVE', comment);
      save();
      return changeDto(c, ch);
    })
    .on('POST', '/admin/plan-change-requests/:id/cancel', (req) => {
      const c = need(req, 'beat_planning', 'planView', 'changeRequest');
      const ch = c.t.changes.find((x) => x.id === req.params.id);
      if (!ch) throw notFound('Change request');
      const b = body(req);
      strictKeys(b, ['version', 'comment']);
      if (ch.requestedBy !== c.userId) throw err('FORBIDDEN', 'Only the requester can cancel', 403, { reason: 'NOT_REQUESTER' });
      checkVersion(b, ch.version);
      if (ch.status !== 'PENDING') throw err('CONFLICT', 'Already decided', 409, { reason: 'REQUEST_CLOSED' });
      ch.status = 'CANCELLED';
      ch.version++;
      const a = c.t.approvals.find((x) => x.id === ch.approvalId && x.status === 'PENDING');
      if (a) a.status = 'CANCELLED';
      const p = c.t.plans.find((x) => x.id === ch.planId)!;
      addVersion(c.t, p, 'CHANGE_CANCELLED', c.userId, str(b.comment) || null);
      save();
      return changeDto(c, ch);
    });

  /* ---------- templates + recurrences ---------- */
  /* ================= §11.2 templates + recurrences ================= */
  /** Copy / template rows into a plan: skips (capacity, duplicate, non-working, inactive, outside) are reported. */
  function bulkAdd(c: Caller, p: MPlan, rows: { date: string; customerId: string; x: Partial<MItem> }[], source: string) {
    const per = periodOf(c.t, p.periodId)!;
    const cap = policy(c.tenantId).maxVisitsPerDay;
    const skipped: Skip[] = [];
    let added = 0;
    for (const r of rows) {
      const skip = (reason: Skip['reason']) => skipped.push({ customerId: r.customerId, date: r.date, reason });
      if (r.date < per.startDate || r.date > per.endDate) {
        skip('OUTSIDE_PERIOD');
        continue;
      }
      if (blockedOf(c.tenantId, r.date) || (p.ownerUserId && absentOn(c.t, p.ownerUserId, r.date))) {
        skip('NON_WORKING');
        continue;
      }
      if (!isActiveCustomer(c.tenantId, r.customerId)) {
        skip('INACTIVE');
        continue;
      }
      const same = itemsOf(c.t, p.id).filter((x) => x.date === r.date);
      if (!policy(c.tenantId).allowDuplicateVisits && same.some((x) => x.customerId === r.customerId)) {
        skip('DUPLICATE');
        continue;
      }
      if (same.length >= cap) {
        skip('CAPACITY');
        continue;
      }
      c.t.items.push(newItem(p.id, { ...r.x, customerId: r.customerId, date: r.date, sequence: same.length + 1, source }));
      added++;
    }
    return { added, skipped };
  }
  const templateDto = (x: MTemplate) => ({
    id: x.id,
    name: x.name,
    labels: x.labels,
    kind: 'WEEK',
    ownerUserId: x.ownerUserId,
    items: x.items,
    itemCount: x.items.length,
    createdBy: x.createdBy,
    version: x.version,
    createdAt: x.createdAt,
    updatedAt: x.updatedAt,
  });
  const recurrenceDto = (c: Caller, r: MRecurrence) => ({
    id: r.id,
    ownerUserId: r.ownerUserId,
    ownerName: userName(c.tenantId, r.ownerUserId),
    customerId: r.customerId,
    customerName: customerOf(c.tenantId, r.customerId)?.name ?? null,
    pattern: r.pattern,
    weekday: r.weekday,
    intervalWeeks: r.intervalWeeks,
    dayOfMonth: r.dayOfMonth,
    startDate: r.startDate,
    endDate: r.endDate,
    purposeCode: r.purposeCode,
    priorityCode: r.priorityCode,
    timeFrom: r.timeFrom,
    timeTo: r.timeTo,
    active: r.active,
    version: r.version,
  });
  const templateItems = (raw: unknown): MTemplate['items'] => {
    if (!Array.isArray(raw)) throw invalid('items', 'A list is required', 'REQUIRED');
    return raw.map((x, i) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const weekday = Number(o.weekday);
      if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw invalid(`items.${i}.weekday`, '1–7');
      const customerId = str(o.customerId);
      if (!customerId) throw invalid(`items.${i}.customerId`, 'Required', 'REQUIRED');
      return {
        weekday,
        customerId,
        sequence: typeof o.sequence === 'number' ? o.sequence : null,
        purposeCode: nstr(o.purposeCode),
        priorityCode: nstr(o.priorityCode),
        timeFrom: nstr(o.timeFrom),
        timeTo: nstr(o.timeTo),
        expectedOutcome: nstr(o.expectedOutcome),
      };
    });
  };
  const findTemplate = (c: Caller, id: string) => {
    const x = c.t.templates.find((y) => y.id === id && !y.deleted);
    if (!x || (x.ownerUserId && !sees(c, 'planView', x.ownerUserId) && x.createdBy !== c.userId)) throw notFound('Template');
    return x;
  };
  server
    .on('GET', '/admin/plan-templates', (req) => {
      const c = need(req, 'beat_planning', 'templateManage', 'planEdit', 'planCreate');
      const q = req.query;
      const owner = q.get('ownerUserId');
      const text = (q.get('q') ?? '').toLowerCase();
      const rows = c.t.templates
        .filter((x) => !x.deleted && (x.createdBy === c.userId || !x.ownerUserId || sees(c, 'planView', x.ownerUserId)))
        .filter((x) => !owner || x.ownerUserId === owner || x.ownerUserId === null)
        .filter((x) => !text || x.name.toLowerCase().includes(text))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(templateDto);
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(200, Math.max(1, Number(q.get('pageSize')) || 50)));
    })
    .on('POST', '/admin/plan-templates', (req) => {
      const c = need(req, 'beat_planning', 'templateManage');
      const b = body(req);
      strictKeys(b, ['name', 'labels', 'ownerUserId', 'items', 'fromPlanId']);
      const name = str(b.name);
      if (!name || name.length > 120) throw invalid('name', '1–120 characters');
      let items: MTemplate['items'];
      let ownerUserId = nstr(b.ownerUserId);
      if (b.fromPlanId) {
        const p = findPlan(c, str(b.fromPlanId));
        ownerUserId = ownerUserId ?? p.ownerUserId;
        items = itemsOf(c.t, p.id)
          .filter((i) => i.itemType === 'VISIT' && i.customerId)
          .map((i) => ({
            weekday: isoDow(i.date),
            customerId: i.customerId!,
            sequence: i.sequence,
            purposeCode: i.purposeCode,
            priorityCode: i.priorityCode,
            timeFrom: i.timeFrom,
            timeTo: i.timeTo,
            expectedOutcome: i.expectedOutcome,
          }));
      } else if (b.items !== undefined) items = templateItems(b.items);
      else throw invalid('items', 'Items or a plan to copy', 'REQUIRED');
      const x: MTemplate = { id: uuid(), name, labels: { en: name }, ownerUserId, items, createdAt: nowIso(), updatedAt: nowIso(), createdBy: c.userId, version: 1 };
      c.t.templates.push(x);
      audit(c, 'plan.template_created', 'plan_template', x.id, null, { name });
      save();
      return templateDto(x);
    })
    .on('PATCH', '/admin/plan-templates/:id', (req) => {
      const c = need(req, 'beat_planning', 'templateManage');
      const x = findTemplate(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'name', 'labels', 'items']);
      checkVersion(b, x.version);
      if (b.name !== undefined) x.name = str(b.name) || x.name;
      if (b.items !== undefined) x.items = templateItems(b.items);
      x.version++;
      x.updatedAt = nowIso();
      save();
      return templateDto(x);
    })
    .on('DELETE', '/admin/plan-templates/:id', (req) => {
      const c = need(req, 'beat_planning', 'templateManage');
      const x = findTemplate(c, req.params.id);
      if (Number(req.query.get('version')) !== x.version)
        throw err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: x.version });
      x.deleted = true;
      audit(c, 'plan.template_deleted', 'plan_template', x.id, null);
      save();
      return { id: x.id, deleted: true };
    })
    .on('GET', '/admin/plan-recurrences', (req) => {
      const c = need(req, 'beat_planning', 'templateManage', 'planEdit', 'planView');
      const q = req.query;
      const rows = c.t.recurrences
        .filter((r) => !r.deleted && sees(c, 'planView', r.ownerUserId))
        .filter((r) => !q.get('ownerUserId') || r.ownerUserId === q.get('ownerUserId'))
        .filter((r) => !q.get('customerId') || r.customerId === q.get('customerId'))
        .filter((r) => !q.get('active') || String(r.active) === q.get('active'))
        .map((r) => recurrenceDto(c, r));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(200, Math.max(1, Number(q.get('pageSize')) || 50)));
    })
    .on('POST', '/admin/plan-recurrences', (req) => {
      const c = need(req, 'beat_planning', 'templateManage');
      const b = body(req);
      strictKeys(b, ['ownerUserId', 'customerId', 'pattern', 'weekday', 'intervalWeeks', 'dayOfMonth', 'startDate', 'endDate', 'purposeCode', 'priorityCode', 'timeFrom', 'timeTo']);
      const r = recurrenceFrom(c, b, null);
      c.t.recurrences.push(r);
      audit(c, 'plan.recurrence_created', 'plan_recurrence', r.id, null, { pattern: r.pattern });
      save();
      return recurrenceDto(c, r);
    })
    .on('PATCH', '/admin/plan-recurrences/:id', (req) => {
      const c = need(req, 'beat_planning', 'templateManage');
      const r = c.t.recurrences.find((x) => x.id === req.params.id && !x.deleted);
      if (!r || !sees(c, 'planView', r.ownerUserId)) throw notFound('Recurrence');
      const b = body(req);
      strictKeys(b, ['pattern', 'weekday', 'intervalWeeks', 'dayOfMonth', 'startDate', 'endDate', 'purposeCode', 'priorityCode', 'timeFrom', 'timeTo', 'version', 'active']);
      checkVersion(b, r.version);
      const next = recurrenceFrom(c, { ...recurrenceDto(c, r), ...b }, r);
      Object.assign(r, next, { id: r.id, version: r.version + 1, active: typeof b.active === 'boolean' ? b.active : r.active });
      audit(c, 'plan.recurrence_updated', 'plan_recurrence', r.id, null, { active: r.active });
      save();
      return recurrenceDto(c, r);
    })
    .on('DELETE', '/admin/plan-recurrences/:id', (req) => {
      const c = need(req, 'beat_planning', 'templateManage');
      const r = c.t.recurrences.find((x) => x.id === req.params.id && !x.deleted);
      if (!r || !sees(c, 'planView', r.ownerUserId)) throw notFound('Recurrence');
      if (Number(req.query.get('version')) !== r.version)
        throw err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: r.version });
      r.deleted = true;
      save();
      return { id: r.id, deleted: true };
    });
  function recurrenceFrom(c: Caller, b: Record<string, unknown>, cur: MRecurrence | null): MRecurrence {
    const ownerUserId = str(b.ownerUserId);
    if (!ownerUserId || !sees(c, 'planView', ownerUserId)) throw invalid('ownerUserId', 'A person in your scope', 'NOT_FOUND');
    const customerId = str(b.customerId);
    if (!customerOf(c.tenantId, customerId)) throw invalid('customerId', 'Not found', 'NOT_FOUND');
    if (!isActiveCustomer(c.tenantId, customerId)) throw invalid('customerId', 'Inactive', 'INACTIVE');
    const pattern = str(b.pattern) as MRecurrence['pattern'];
    if (!['WEEKLY', 'EVERY_N_WEEKS', 'MONTHLY_DAY'].includes(pattern)) throw invalid('pattern', 'Invalid option');
    const weekday = b.weekday === null || b.weekday === undefined ? null : Number(b.weekday);
    if (pattern !== 'MONTHLY_DAY' && !(weekday && weekday >= 1 && weekday <= 7)) throw invalid('weekday', 'Required', 'REQUIRED');
    const intervalWeeks = b.intervalWeeks === null || b.intervalWeeks === undefined ? null : Number(b.intervalWeeks);
    if (pattern === 'EVERY_N_WEEKS' && !(intervalWeeks && intervalWeeks >= 2 && intervalWeeks <= 8)) throw invalid('intervalWeeks', 'Required', 'REQUIRED');
    const dayOfMonth = b.dayOfMonth === null || b.dayOfMonth === undefined ? null : Number(b.dayOfMonth);
    if (pattern === 'MONTHLY_DAY' && !(dayOfMonth && dayOfMonth >= 1 && dayOfMonth <= 31)) throw invalid('dayOfMonth', 'Required', 'REQUIRED');
    const startDate = dateOf(b.startDate, 'startDate');
    const endDate = b.endDate ? dateOf(b.endDate, 'endDate') : null;
    if (endDate && endDate < startDate) throw invalid('endDate', 'On or after the start', 'BEFORE_START');
    return {
      id: cur?.id ?? uuid(),
      ownerUserId,
      customerId,
      pattern,
      weekday: pattern === 'MONTHLY_DAY' ? null : weekday,
      intervalWeeks: pattern === 'EVERY_N_WEEKS' ? intervalWeeks : null,
      dayOfMonth: pattern === 'MONTHLY_DAY' ? dayOfMonth : null,
      startDate,
      endDate,
      purposeCode: nstr(b.purposeCode),
      priorityCode: nstr(b.priorityCode),
      timeFrom: nstr(b.timeFrom),
      timeTo: nstr(b.timeTo),
      active: cur?.active ?? true,
      version: cur?.version ?? 1,
    };
  }

  /* ================= §11.2 daily plans ================= */
  /** DAY plans of a date: one per owner with an approved / running weekly plan that has PLANNED items that day. */
  const generateDaily = (c: Caller, date: string, owners: string[] | null) => {
    ensurePeriods(c.tenantId, c.t, date);
    const week = weekOf(c.t, date);
    const day = dayPeriod(c.t, date);
    let plans = 0;
    let items = 0;
    let started = 0;
    if (!week) return { plans, items, started };
    for (const w of c.t.plans.filter((p) => p.kind === 'WEEK' && p.periodId === week.id && ['APPROVED', 'IN_PROGRESS'].includes(p.status) && p.ownerUserId)) {
      if (owners && !owners.includes(w.ownerUserId!)) continue;
      if (!sees(c, 'planView', w.ownerUserId)) continue;
      const src = itemsOf(c.t, w.id).filter((i) => i.date === date && i.itemType !== 'COMMITMENT' && itemState(c.t, i) === 'PLANNED' && (!i.customerId || isActiveCustomer(c.tenantId, i.customerId)));
      if (!src.length) continue;
      if (c.t.plans.some((p) => p.kind === 'DAY' && p.periodId === day.id && p.ownerUserId === w.ownerUserId && p.status !== 'CANCELLED')) continue;
      const p: MPlan = {
        id: uuid(),
        kind: 'DAY',
        title: `${userName(c.tenantId, w.ownerUserId) ?? ''} · ${date}`,
        notes: null,
        publishedAt: null,
        parentPlanId: w.id,
        periodId: day.id,
        nodeId: w.nodeId,
        ownerUserId: w.ownerUserId,
        status: 'DRAFT',
        version: 1,
        lockedAt: null,
        submittedAt: null,
        approvedAt: null,
        updatedAt: nowIso(),
        createdBy: c.userId,
        approvalId: null,
        rejectionComment: null,
      };
      c.t.plans.push(p);
      for (const i of src) c.t.items.push({ ...i, id: uuid(), planId: p.id, sourceItemId: i.id, version: 1 });
      addVersion(c.t, p, 'GENERATED', c.userId, null);
      plans++;
      items += src.length;
      if (w.status === 'APPROVED' && week.startDate <= today()) {
        w.status = 'IN_PROGRESS';
        bump(c, w, 'START', null);
        started++;
      }
    }
    return { plans, items, started };
  };
  /** Publishing a DAY plan: a visit per PLANNED visit item (linked to the weekly item too). */
  const publishDay = (c: Caller, p: MPlan) => {
    let visits = 0;
    for (const it of itemsOf(c.t, p.id).filter((i) => i.itemType === 'VISIT' && i.customerId && !i.visitId)) {
      const weekly = it.sourceItemId ? c.t.items.find((x) => x.id === it.sourceItemId) : undefined;
      const existing = weekly?.visitId ? c.t.visits.find((v) => v.id === weekly.visitId) : undefined;
      const v: MVisit = existing ?? {
        id: uuid(),
        itemId: weekly?.id ?? it.id,
        userId: p.ownerUserId!,
        customerId: it.customerId,
        date: it.date,
        sequence: it.sequence,
        status: 'OPEN',
        productive: false,
        orderValue: 0,
        collection: 0,
      };
      if (!existing) {
        c.t.visits.push(v);
        visits++;
      }
      it.visitId = v.id;
      if (weekly) weekly.visitId = v.id;
    }
    c.t.published[`${p.ownerUserId}:${periodOf(c.t, p.periodId)!.startDate}`] = { at: nowIso(), by: c.userId };
    return visits;
  };
  server
    .on('POST', '/admin/planning/daily/generate', (req) => {
      const c = need(req, 'beat_planning', 'planCreate');
      const b = body(req);
      strictKeys(b, ['date', 'ownerUserIds']);
      const date = dateOf(b.date, 'date');
      const owners = Array.isArray(b.ownerUserIds) ? b.ownerUserIds.map(String) : null;
      for (const o of owners ?? []) if (!sees(c, 'planView', o)) throw notFound('User');
      const res = generateDaily(c, date, owners);
      save();
      return res;
    })
    .on('POST', '/admin/planning/daily/publish', (req) => {
      const c = need(req, 'beat_planning', 'planPublish');
      const b = body(req);
      strictKeys(b, ['date', 'planIds', 'ownerUserIds']);
      const date = dateOf(b.date, 'date');
      if (date < today()) throw invalid('date', 'A day that has passed', 'PAST_DAY');
      const day = dayPeriod(c.t, date);
      const planIds = Array.isArray(b.planIds) ? b.planIds.map(String) : null;
      const owners = Array.isArray(b.ownerUserIds) ? b.ownerUserIds.map(String) : null;
      const out: string[] = [];
      let visits = 0;
      for (const p of c.t.plans.filter((x) => x.kind === 'DAY' && x.periodId === day.id && x.status === 'DRAFT')) {
        if (planIds && !planIds.includes(p.id)) continue;
        if (owners && !owners.includes(p.ownerUserId ?? '')) continue;
        if (!sees(c, 'planPublish', p.ownerUserId) || pendingApproval(c, p) || needsApprovalFirst(p, 'publish')) continue;
        visits += publishDay(c, p);
        p.status = 'IN_PROGRESS';
        p.publishedAt = nowIso();
        p.lockedAt = nowIso();
        bump(c, p, 'PUBLISH', null);
        out.push(p.id);
      }
      save();
      return { plans: out.length, visits, planIds: out };
    });

  /* ================= §11.3 targets ================= */
  const typeOf = (tenantId: string, code: string) => {
    const v = mockMasterValues(tenantId, 'target_type').find((x) => x.code === code && x.active);
    if (!v) return null;
    const m = v.metadata as { unit?: string; aggregation?: string; kpiKey?: string };
    const d = TARGET_META[code] ?? { unit: 'COUNT', aggregation: 'SUM', kpiKey: null };
    return { code, labels: v.labels, unit: m.unit ?? d.unit, aggregation: m.aggregation ?? d.aggregation, kpiKey: m.kpiKey ?? d.kpiKey };
  };
  /** KPI engine (§11.3, mock): Target, Planned, Actual, Gap, Achievement % for people in the period. */
  const kpiOf = (c: Caller, per: MPeriod, typeCode: string, people: Set<string>, target: number | null) => {
    const its = c.t.items
      .filter((i) => !i.removed && i.date >= per.startDate && i.date <= per.endDate && i.customerId)
      .filter((i) => {
        const p = c.t.plans.find((x) => x.id === i.planId);
        return p?.kind === 'WEEK' && p.ownerUserId && people.has(p.ownerUserId) && ['APPROVED', 'IN_PROGRESS', 'COMPLETED'].includes(p.status);
      });
    const vs = c.t.visits.filter((v) => v.date >= per.startDate && v.date <= per.endDate && people.has(v.userId));
    const done = vs.filter((v) => v.status === 'COMPLETED');
    const assigned = (core(c.tenantId)?.customers ?? []).filter((x) => !x.deleted && x.assignedUserId && people.has(x.assignedUserId));
    let planned: number | null = null;
    let actual = 0;
    if (typeCode === 'VISIT' || typeCode === 'ACTIVITY') {
      planned = its.length;
      actual = done.length;
    } else if (typeCode === 'SALES') actual = done.reduce((s, v) => s + v.orderValue, 0);
    else if (typeCode === 'COLLECTION') actual = done.reduce((s, v) => s + v.collection, 0);
    else if (typeCode === 'NEW_CUSTOMER')
      actual = assigned.filter(
        (x) => dayOf(x.createdAt) >= per.startDate && dayOf(x.createdAt) <= per.endDate && x.verificationStatus !== 'REJECTED' && x.verificationStatus !== 'PENDING_VERIFICATION',
      ).length;
    else if (typeCode === 'COVERAGE') {
      const n = assigned.length;
      // §3.3: no customer to cover is no base — empty with NO_BASE, never 0 %
      if (!n) return { target, planned: null, actual: null, gap: null, achievementPct: null, reason: 'NO_BASE' as const };
      planned = round2((new Set(its.map((i) => i.customerId)).size / n) * 100);
      actual = round2((new Set(done.map((v) => v.customerId)).size / n) * 100);
    }
    return {
      target,
      planned: planned === null ? null : round2(planned),
      actual: round2(actual),
      gap: target === null ? null : round2(target - actual),
      achievementPct: target ? round2((actual / target) * 100) : null,
    };
  };
  /**
   * §11.3: "planned" of a type the visits do not measure = the subject node's monthly COMMITMENT items of that metric, in
   * the months the period touches; as the server (P11-B98, targets.service commitsMany): their sum when the period covers
   * each of those months whole, else NO_BASE — a monthly commitment is never split into weeks.
   */
  const committedOf = (c: Caller, per: MPeriod, typeCode: string, nodeId: string): { planned: number | null; plannedReason?: 'NO_BASE' } => {
    const months = new Map(c.t.periods.filter((p) => p.kind === 'MONTH' && p.startDate <= per.endDate && p.endDate >= per.startDate).map((p) => [p.id, p]));
    // P11-C81: every monthly plan counts but one whose state is of the category CANCELLED (by category, never by code);
    // an item cancelled on its own never counts
    const plans = c.t.plans.filter((p) => p.kind === 'MONTH' && p.nodeId === nodeId && months.has(p.periodId) && PLAN_STATES[p.status]?.category !== 'CANCELLED');
    const its = c.t.items.filter(
      (i) => !i.removed && i.itemType === 'COMMITMENT' && i.metricCode === typeCode && plans.some((p) => p.id === i.planId) && itemState(c.t, i) !== 'CANCELLED',
    );
    if (!its.length) return { planned: null };
    const whole = its.every((i) => {
      const m = months.get(plans.find((p) => p.id === i.planId)!.periodId)!;
      return m.startDate >= per.startDate && m.endDate <= per.endDate;
    });
    return whole ? { planned: round2(its.reduce((acc, i) => acc + (i.value ?? 0), 0)) } : { planned: null, plannedReason: 'NO_BASE' };
  };
  const achievementOf = (c: Caller, per: MPeriod, typeCode: string, people: Set<string>, target: number | null, nodeId?: string | null) => {
    const k = kpiOf(c, per, typeCode, people, target);
    // a figure with a reason of its own (COVERAGE without customers: NO_BASE) never falls back to a commitment (server)
    return { typeCode, type: typeOf(c.tenantId, typeCode)!, ...k, ...(k.planned === null && !('reason' in k) && nodeId ? committedOf(c, per, typeCode, nodeId) : {}) };
  };
  const rootNode = (tenantId: string) => mockTreeNodes(tenantId, REPORTING_TREE).find((n) => n.parentId === null && n.status === 'ACTIVE')?.id ?? null;
  const nodeName = (tenantId: string, id: string | null) => (id ? (mockTreeNodes(tenantId, REPORTING_TREE).find((n) => n.id === id)?.name ?? null) : null);
  /** My part of the reporting tree: everything (ORG scope) or my node's subtree. */
  const myNodes = (c: Caller, perm: Perm8): Set<string> | 'ALL' => {
    if (visible(c, perm) === 'ALL') return 'ALL';
    const own = nodeOfUser(c.tenantId, c.userId);
    return own ? mockSubtreeNodeIds(c.tenantId, own) : new Set();
  };
  const liveAllocs = (c: Caller, targetId: string) => c.t.allocations.filter((a) => a.targetId === targetId && !a.deleted);
  const allocInScope = (c: Caller, a: MAlloc, nodes: Set<string> | 'ALL') => nodes === 'ALL' || (a.nodeId ? nodes.has(a.nodeId) : sees(c, 'targetView', a.userId));
  const targetVisible = (c: Caller, x: MTarget) => {
    const nodes = myNodes(c, 'targetView');
    return nodes === 'ALL' || nodes.has(x.nodeId) || liveAllocs(c, x.id).some((a) => allocInScope(c, a, nodes));
  };
  const findTarget = (c: Caller, id: string) => {
    const x = c.t.targets.find((y) => y.id === id);
    if (!x || !targetVisible(c, x)) throw notFound('Target');
    return x;
  };
  const isSum = (tenantId: string, x: MTarget) => typeOf(tenantId, x.typeCode)?.aggregation === 'SUM';
  /** §11.9 published `target` workflow (seed: DRAFT → PENDING_APPROVAL → PUBLISHED). */
  const TARGET_STATES: Record<string, { labels: Record<string, string>; category: string }> = {
    DRAFT: { labels: L('Draft', 'ड्राफ़्ट', 'मसुदा'), category: 'OPEN' },
    PENDING_APPROVAL: { labels: L('Waiting for approval', 'अनुमोदन की प्रतीक्षा', 'मंजुरीच्या प्रतीक्षेत'), category: 'OPEN' },
    PUBLISHED: { labels: L('Published', 'प्रकाशित', 'प्रकाशित'), category: 'IN_PROGRESS' },
  };
  const TARGET_MOVES: { from: string; action: string; to: string; labels: Record<string, string>; decide?: boolean }[] = [
    { from: 'DRAFT', action: 'publish', to: 'PUBLISHED', labels: L('Publish', 'प्रकाशित करें', 'प्रकाशित करा') },
    { from: 'DRAFT', action: 'submit', to: 'PENDING_APPROVAL', labels: L('Send for approval', 'अनुमोदन के लिए भेजें', 'मंजुरीसाठी पाठवा') },
    { from: 'PENDING_APPROVAL', action: 'approve', to: 'PUBLISHED', labels: L('Approve', 'स्वीकृत करें', 'मंजूर करा'), decide: true },
    { from: 'PENDING_APPROVAL', action: 'reject', to: 'DRAFT', labels: L('Reject', 'अस्वीकार करें', 'नाकारा'), decide: true },
    { from: 'PUBLISHED', action: 'unpublish', to: 'DRAFT', labels: L('Unpublish', 'अप्रकाशित करें', 'अप्रकाशित करा') },
  ];
  const targetMoves = (c: Caller, x: MTarget) =>
    has(c, 'targetPublish') && periodOf(c.t, x.periodId)?.status !== 'CLOSED'
      ? TARGET_MOVES.filter((m) => m.from === x.status && (!m.decide || x.submittedBy !== c.userId)).map((m) => ({ action: m.action, to: m.to, labels: m.labels }))
      : [];
  const inForce = (x: MTarget) => TARGET_STATES[x.status]?.category !== 'OPEN';
  /**
   * §11.9 manager view: a caller placed below the target's node sees their own share and below (never the parent value).
   * null = the whole target (organization scope, or placed at / above the target's node).
   */
  const shareOf = (c: Caller, x: MTarget) => {
    const nodes = myNodes(c, 'targetView');
    if (nodes === 'ALL' || nodes.has(x.nodeId)) return null;
    const own = nodeOfUser(c.tenantId, c.userId);
    if (!own) return null;
    const all = liveAllocs(c, x.id);
    const a = all.find((y) => y.nodeId === own) ?? null;
    const value = a?.value ?? 0;
    const allocated = round2(all.filter((k) => a && k.parentAllocationId === a.id).reduce((acc, k) => acc + k.value, 0));
    return { allocationId: a?.id ?? null, nodeId: own, nodeName: nodeName(c.tenantId, own), value, allocated, remaining: round2(value - allocated) };
  };
  const targetRow = (c: Caller, x: MTarget) => {
    const per = periodOf(c.t, x.periodId)!;
    const first = liveAllocs(c, x.id).filter((a) => a.parentAllocationId === null);
    const share = shareOf(c, x);
    const allocated = share ? share.allocated : round2(first.reduce((s, a) => s + a.value, 0));
    const value = share ? share.value : x.value;
    const st = TARGET_STATES[x.status] ?? { labels: { en: x.status }, category: 'OPEN' };
    return {
      id: x.id,
      periodId: per.id,
      periodKind: per.kind,
      periodStart: per.startDate,
      periodEnd: per.endDate,
      periodLabel: periodLabel(per),
      nodeId: x.nodeId,
      nodeName: nodeName(c.tenantId, x.nodeId),
      typeCode: x.typeCode,
      type: typeOf(c.tenantId, x.typeCode)!,
      value,
      allocated,
      remaining: isSum(c.tenantId, x) ? round2(value - allocated) : null,
      status: x.status,
      statusLabels: st.labels,
      statusCategory: st.category,
      actions: targetMoves(c, x),
      viewerScope: share ? ('SHARE' as const) : ('TARGET' as const),
      notes: x.notes,
      approvalRequestId: x.approvalId,
      publishedAt: x.publishedAt,
      version: x.version,
      createdAt: x.createdAt,
      updatedAt: x.updatedAt,
    };
  };
  const targetDetail = (c: Caller, x: MTarget) => {
    const nodes = myNodes(c, 'targetView');
    const all = liveAllocs(c, x.id);
    const per = periodOf(c.t, x.periodId)!;
    const share = shareOf(c, x);
    // Who may hold a share of the anchor (the caller's share node, else the target's node): child nodes and people there.
    const anchorNode = share ? share.nodeId : x.nodeId;
    const anchorAlloc = share ? share.allocationId : null;
    const under = all.filter((a) => a.parentAllocationId === anchorAlloc);
    const allocatable =
      share && !share.allocationId
        ? []
        : [
            ...mockTreeNodes(c.tenantId, REPORTING_TREE)
              .filter((n) => n.parentId === anchorNode && n.status === 'ACTIVE')
              .map((n) => {
                const a = under.find((y) => y.nodeId === n.id);
                return { kind: 'NODE' as const, nodeId: n.id, userId: null, name: n.name, levelKey: n.levelName ?? null, allocationId: a?.id ?? null, value: a?.value ?? null };
              }),
            ...peopleAt(c.tenantId, anchorNode).map((u) => {
              const a = under.find((y) => y.userId === u);
              return { kind: 'USER' as const, nodeId: null, userId: u, name: userName(c.tenantId, u) ?? '—', levelKey: null, allocationId: a?.id ?? null, value: a?.value ?? null };
            }),
          ];
    return {
      ...targetRow(c, x),
      myShare: share,
      allocatable,
      allocations: all
        .filter((a) => allocInScope(c, a, nodes))
        .map((a) => {
          const kids = all.filter((k) => k.parentAllocationId === a.id);
          return {
            id: a.id,
            parentAllocationId: a.parentAllocationId,
            nodeId: a.nodeId,
            nodeName: nodeName(c.tenantId, a.nodeId),
            levelKey: a.nodeId ? (mockTreeNodes(c.tenantId, REPORTING_TREE).find((n) => n.id === a.nodeId)?.levelName ?? null) : null,
            userId: a.userId,
            userName: a.userId ? userName(c.tenantId, a.userId) : null,
            value: a.value,
            remaining: a.nodeId && isSum(c.tenantId, x) ? round2(a.value - kids.reduce((s, k) => s + k.value, 0)) : null,
            childCount: kids.length,
            version: a.version,
            updatedAt: a.updatedAt,
          };
        }),
      // the node, so that planned comes from its monthly commitments (or NO_BASE) as in the list (server: commits of the subject)
      achievement: achievementOf(c, per, x.typeCode, usersInSubtree(c.tenantId, share ? share.nodeId : x.nodeId), share ? share.value : x.value, share ? share.nodeId : x.nodeId),
    };
  };
  const tHist = (c: Caller, x: MTarget, action: string, before: unknown, after: unknown, reason: string | null, allocationId: string | null = null) =>
    c.t.targetHistory.push({ id: uuid(), targetId: x.id, action, allocationId, before, after, reason, actorId: c.userId, at: nowIso() });
  const touch = (x: MTarget) => {
    x.version++;
    x.updatedAt = nowIso();
  };
  server
    .on('GET', '/admin/targets', (req) => {
      const c = need(req, 'targets', 'targetView');
      const q = req.query;
      const date = q.get('date');
      const kind = q.get('periodKind');
      const rows = c.t.targets
        .filter((x) => targetVisible(c, x))
        .filter((x) => {
          const per = periodOf(c.t, x.periodId)!;
          return (
            (!q.get('periodId') || x.periodId === q.get('periodId')) &&
            (!kind || per.kind === kind) &&
            (!date || (per.startDate <= date && per.endDate >= date)) &&
            (!q.get('nodeId') || x.nodeId === q.get('nodeId')) &&
            (!q.get('typeCode') || x.typeCode === q.get('typeCode')) &&
            (!q.get('status') || x.status === q.get('status'))
          );
        })
        .map((x) => targetRow(c, x))
        .sort((a, b) => b.periodStart.localeCompare(a.periodStart) || (a.nodeName ?? '').localeCompare(b.nodeName ?? '') || a.typeCode.localeCompare(b.typeCode));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(200, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/targets', (req) => {
      const c = need(req, 'targets', 'targetEdit');
      const b = body(req);
      strictKeys(b, ['periodKind', 'date', 'periodId', 'nodeId', 'typeCode', 'value', 'notes']);
      const kind = str(b.periodKind);
      if (kind !== 'MONTH' && kind !== 'WEEK') throw invalid('periodKind', 'MONTH or WEEK');
      let per: MPeriod | undefined;
      if (b.periodId) per = periodOf(c.t, str(b.periodId));
      else {
        const d = b.date ? dateOf(b.date, 'date') : today();
        ensurePeriods(c.tenantId, c.t, d);
        per = c.t.periods.find((p) => p.kind === kind && p.startDate <= d && p.endDate >= d);
      }
      if (!per || per.kind !== kind) throw invalid('periodId', 'A period of that kind', 'NOT_FOUND');
      if (per.status === 'CLOSED') throw err('CONFLICT', 'This period is closed', 409, { reason: 'PERIOD_CLOSED' });
      const type = typeOf(c.tenantId, str(b.typeCode));
      if (!type) throw invalid('typeCode', 'Not in the list', 'NOT_IN_LIST');
      const nodeId = nstr(b.nodeId) ?? rootNode(c.tenantId);
      const nodes = myNodes(c, 'targetEdit');
      if (!nodeId || (nodes !== 'ALL' && !nodes.has(nodeId))) throw notFound('Node');
      const value = Number(b.value);
      if (!Number.isFinite(value) || value < 0 || (type.unit === 'PERCENT' && value > 100)) throw invalid('value', type.unit === 'PERCENT' ? '0–100' : 'Zero or more', 'OUT_OF_RANGE');
      const dup = c.t.targets.find((x) => x.periodId === per!.id && x.typeCode === type.code && x.nodeId === nodeId);
      if (dup) throw err('CONFLICT', 'This target exists already', 409, { reason: 'DUPLICATE', existingId: dup.id });
      const x: MTarget = {
        id: uuid(),
        periodId: per.id,
        typeCode: type.code,
        nodeId,
        value,
        notes: nstr(b.notes),
        status: 'DRAFT',
        approvalId: null,
        publishedAt: null,
        version: 1,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      c.t.targets.push(x);
      tHist(c, x, 'CREATED', null, { value }, null);
      audit(c, 'target.created', 'target', x.id, null, { value });
      save();
      return targetDetail(c, x);
    })
    .on('GET', '/admin/targets/achievement', (req) => {
      const c = need(req, 'targets', 'targetView');
      const q = req.query;
      let per: MPeriod | undefined;
      const userId = q.get('userId');
      const nodeId = userId ? null : (q.get('nodeId') ?? rootNode(c.tenantId));
      if (userId && !sees(c, 'targetView', userId)) throw notFound('Person');
      const nodes = myNodes(c, 'targetView');
      if (nodeId && nodes !== 'ALL' && !nodes.has(nodeId)) throw notFound('Node');
      if (q.get('periodId')) {
        per = periodOf(c.t, q.get('periodId')!);
        if (!per) throw notFound('Period');
      } else {
        // §11.9: reads never write — no period for the date is an empty result (periodId null), nothing created.
        const d = q.get('date') ?? today();
        const kind = q.get('periodKind') ?? 'MONTH';
        per = c.t.periods.find((p) => p.kind === kind && p.startDate <= d && p.endDate >= d);
        if (!per) {
          const start = kind === 'MONTH' ? `${d.slice(0, 7)}-01` : kind === 'WEEK' ? weekStartOf(c.tenantId, d) : d;
          const end = kind === 'MONTH' ? monthEnd(d) : kind === 'WEEK' ? addDays(start, 6) : d;
          return {
            periodId: null,
            periodKind: kind,
            periodStart: start,
            periodEnd: end,
            periodLabel: kind === 'MONTH' ? start.slice(0, 7) : kind === 'WEEK' ? `${start} – ${end}` : start,
            subjectKind: userId ? 'USER' : 'NODE',
            subjectId: userId ?? nodeId ?? '',
            subjectName: userId ? userName(c.tenantId, userId) : nodeName(c.tenantId, nodeId),
            items: [],
            kpis: [],
            asOf: nowIso(),
            frozen: false,
          };
        }
      }
      const people = userId ? new Set([userId]) : nodeId ? usersInSubtree(c.tenantId, nodeId) : new Set<string>();
      const items = c.t.targets
        .filter((x) => x.periodId === per!.id)
        .flatMap((x) => {
          if (nodeId && x.nodeId === nodeId) return [achievementOf(c, per!, x.typeCode, people, x.value, nodeId)];
          const share = liveAllocs(c, x.id).find((a) => (userId ? a.userId === userId : a.nodeId === nodeId));
          return share ? [achievementOf(c, per!, x.typeCode, people, share.value, nodeId)] : [];
        });
      const k = (code: string, en: string, unit: string, typeCode: string) => ({ code, labels: { en }, unit, value: kpiOf(c, per!, typeCode, people, null).actual });
      return {
        periodId: per.id,
        periodKind: per.kind,
        periodStart: per.startDate,
        periodEnd: per.endDate,
        periodLabel: periodLabel(per),
        subjectKind: userId ? 'USER' : 'NODE',
        subjectId: userId ?? nodeId ?? '',
        subjectName: userId ? userName(c.tenantId, userId) : nodeName(c.tenantId, nodeId),
        items,
        kpis: [
          { code: 'planned_visits', labels: { en: 'Planned visits' }, unit: 'COUNT', value: kpiOf(c, per, 'VISIT', people, null).planned ?? 0 },
          k('completed_visits', 'Completed visits', 'COUNT', 'VISIT'),
          k('coverage_pct', 'Coverage', 'PERCENT', 'COVERAGE'),
          k('sales_value', 'Sales', 'CURRENCY', 'SALES'),
          k('collection_value', 'Collections', 'CURRENCY', 'COLLECTION'),
        ],
        asOf: nowIso(),
        frozen: false,
      };
    })
    .on('GET', '/admin/targets/:id', (req) => {
      const c = need(req, 'targets', 'targetView');
      return targetDetail(c, findTarget(c, req.params.id));
    })
    .on('PATCH', '/admin/targets/:id', (req) => {
      const c = need(req, 'targets', 'targetEdit');
      const x = findTarget(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'value', 'notes', 'reason']);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      if (x.approvalId) throw err('CONFLICT', 'The target is waiting for approval', 409, { reason: 'APPROVAL_PENDING', approvalRequestId: x.approvalId });
      // SEC8-M5: a target in force changes its value only through unpublish → edit → publish.
      if (b.value !== undefined && Number(b.value) !== x.value && inForce(x))
        throw err('CONFLICT', 'A published target cannot change its value; unpublish it first', 409, { reason: 'TARGET_PUBLISHED' });
      const before = { value: x.value, notes: x.notes };
      if (b.value !== undefined) {
        const type = typeOf(c.tenantId, x.typeCode)!;
        const value = Number(b.value);
        if (!Number.isFinite(value) || value < 0 || (type.unit === 'PERCENT' && value > 100)) throw invalid('value', 'Out of range', 'OUT_OF_RANGE');
        const allocated = round2(
          liveAllocs(c, x.id)
            .filter((a) => a.parentAllocationId === null)
            .reduce((s, a) => s + a.value, 0),
        );
        if (isSum(c.tenantId, x) && value < allocated)
          throw err('EXCEEDS_PARENT', 'Lower than what is already allocated', 409, { reason: 'BELOW_ALLOCATED', parentValue: value, allocated, remaining: round2(value - allocated) });
        x.value = value;
      }
      if (b.notes !== undefined) x.notes = nstr(b.notes);
      touch(x);
      tHist(c, x, 'VALUE_CHANGED', before, { value: x.value, notes: x.notes }, reason);
      audit(c, 'target.updated', 'target', x.id, reason, { value: x.value }, before);
      save();
      return targetDetail(c, x);
    })
    .on('PUT', '/admin/targets/:id/allocations', (req) => {
      const c = need(req, 'targets', 'targetAllocate');
      const x = findTarget(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'parentAllocationId', 'allocations', 'reason']);
      checkVersion(b, x.version);
      const per = periodOf(c.t, x.periodId)!;
      if (per.status === 'CLOSED') throw err('CONFLICT', 'This period is closed', 409, { reason: 'PERIOD_CLOSED' });
      const type = typeOf(c.tenantId, x.typeCode)!;
      const all = liveAllocs(c, x.id);
      const parentId = nstr(b.parentAllocationId);
      const parent = parentId ? all.find((a) => a.id === parentId) : null;
      if (parentId && !parent) throw notFound('Allocation');
      if (parent?.userId) throw invalid('parentAllocationId', 'A person’s share has no children', 'LEAF');
      const parentNode = parent ? parent.nodeId! : x.nodeId;
      const parentValue = parent ? parent.value : x.value;
      const nodes = myNodes(c, 'targetAllocate');
      if (nodes !== 'ALL' && !nodes.has(parentNode)) throw notFound('Target');
      const childNodes = new Set(
        mockTreeNodes(c.tenantId, REPORTING_TREE)
          .filter((n) => n.parentId === parentNode && n.status === 'ACTIVE')
          .map((n) => n.id),
      );
      const placed = new Set(peopleAt(c.tenantId, parentNode));
      if (!Array.isArray(b.allocations)) throw invalid('allocations', 'Required', 'REQUIRED');
      const seen = new Set<string>();
      const wanted = (b.allocations as Record<string, unknown>[]).map((r, i) => {
        const nodeId = nstr(r?.nodeId);
        const userId = nstr(r?.userId);
        if (!nodeId === !userId) throw invalid(`allocations.${i}`, 'A node or a person', 'REQUIRED');
        if (nodeId && !childNodes.has(nodeId)) throw invalid(`allocations.${i}.nodeId`, 'A child of the parent node', 'NOT_CHILD');
        if (userId && !placed.has(userId)) throw invalid(`allocations.${i}.userId`, 'A person placed at the parent node', 'NOT_PLACED');
        const k = nodeId ?? userId!;
        if (seen.has(k)) throw invalid(`allocations.${i}`, 'Listed twice', 'DUPLICATE');
        seen.add(k);
        const value = Number(r?.value);
        if (!Number.isFinite(value) || value < 0 || (type.unit === 'PERCENT' && value > 100)) throw invalid(`allocations.${i}.value`, 'Out of range', 'OUT_OF_RANGE');
        const cur = all.find((a) => a.parentAllocationId === (parent?.id ?? null) && (nodeId ? a.nodeId === nodeId : a.userId === userId));
        if (cur) {
          const below = all.filter((k2) => k2.parentAllocationId === cur.id).reduce((s, k2) => s + k2.value, 0);
          if (type.aggregation === 'SUM' && value < below) throw invalid(`allocations.${i}.value`, 'Below what is allocated under it', 'BELOW_ALLOCATED');
        }
        return { nodeId, userId, value, cur };
      });
      const total = round2(wanted.reduce((s, w) => s + w.value, 0));
      if (type.aggregation === 'SUM' && total > parentValue)
        throw err('EXCEEDS_PARENT', 'More than the parent allows', 409, {
          parentValue,
          allocated: total,
          remaining: round2(parentValue - total),
          parentAllocationId: parent?.id ?? null,
          nodeId: parentNode,
        });
      const siblings = all.filter((a) => a.parentAllocationId === (parent?.id ?? null));
      const dropped = siblings.filter((s) => !wanted.some((w) => w.cur?.id === s.id));
      const blocked = dropped.filter((d) => all.some((k2) => k2.parentAllocationId === d.id));
      if (blocked.length) throw err('CONFLICT', 'Remove the shares below first', 409, { reason: 'HAS_ALLOCATIONS', allocationIds: blocked.map((d) => d.id) });
      const reason = nstr(b.reason);
      for (const d of dropped) {
        d.deleted = true;
        tHist(c, x, 'ALLOCATION_REMOVED', { value: d.value }, null, reason, d.id);
      }
      for (const w of wanted) {
        if (w.cur) {
          if (w.cur.value !== w.value) {
            tHist(c, x, 'ALLOCATION_CHANGED', { value: w.cur.value }, { value: w.value }, reason, w.cur.id);
            w.cur.value = w.value;
            w.cur.version++;
            w.cur.updatedAt = nowIso();
          }
        } else {
          const a: MAlloc = { id: uuid(), targetId: x.id, parentAllocationId: parent?.id ?? null, nodeId: w.nodeId, userId: w.userId, value: w.value, version: 1, updatedAt: nowIso() };
          c.t.allocations.push(a);
          tHist(c, x, 'ALLOCATED', null, { value: w.value }, reason, a.id);
        }
      }
      touch(x);
      audit(c, 'target.allocated', 'target', x.id, reason, { parentAllocationId: parent?.id ?? null, total });
      save();
      return targetDetail(c, x);
    })
    .on('POST', '/admin/targets/:id/transitions', (req) => {
      const c = need(req, 'targets', 'targetPublish');
      const x = findTarget(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['action', 'version', 'comment']);
      checkVersion(b, x.version);
      const action = str(b.action);
      const move = TARGET_MOVES.find((m) => m.from === x.status && m.action === action);
      if (!move)
        throw err('CONFLICT', 'Not possible from this status', 409, {
          reason: 'INVALID_TRANSITION',
          from: x.status,
          action,
          allowed: TARGET_MOVES.filter((m) => m.from === x.status).map((m) => m.action),
        });
      if (move.decide && x.submittedBy === c.userId) throw err('FORBIDDEN', 'You cannot decide your own request', 403, { reason: 'SELF_APPROVAL' });
      x.status = move.to;
      if (action === 'submit') {
        x.approvalId = uuid();
        x.submittedBy = c.userId;
      } else if (move.decide) {
        x.approvalId = null;
        x.submittedBy = null;
      }
      x.publishedAt = move.to === 'PUBLISHED' ? nowIso() : null;
      tHist(c, x, action === 'publish' || action === 'approve' ? 'PUBLISHED' : action === 'unpublish' ? 'UNPUBLISHED' : action.toUpperCase(), null, null, nstr(b.comment));
      touch(x);
      audit(c, `target.${action}`, 'target', x.id, nstr(b.comment));
      save();
      return targetDetail(c, x);
    })
    .on('GET', '/admin/targets/:id/history', (req) => {
      const c = need(req, 'targets', 'targetView');
      const x = findTarget(c, req.params.id);
      return c.t.targetHistory
        .filter((h) => h.targetId === x.id)
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((h) => ({
          id: h.id,
          action: h.action,
          allocationId: h.allocationId,
          before: h.before,
          after: h.after,
          reason: h.reason,
          actorUserId: h.actorId,
          actorName: h.actorId ? userName(c.tenantId, h.actorId) : null,
          at: h.at,
        }));
    });

  /* ================= §11.4 exceptions, actions, carry-forward ================= */
  /** Set by the §11.5 issues section below. */
  let raiseSystemIssue: (c: Caller, e: MException, to: string) => void = () => undefined;
  /** The first item of the work's chain (items link to the item they came from). */
  const rootItemId = (t: TPlan, itemId: string | null) => {
    if (!itemId) return null;
    let id = itemId;
    for (let k = 0; k < 100; k++) {
      const it = t.items.find((i) => i.id === id);
      if (!it?.originItemId) break;
      id = it.originItemId;
    }
    return id;
  };
  const chainRecs = (t: TPlan, itemId: string | null) => {
    const root = rootItemId(t, itemId);
    return root ? t.carries.filter((r) => r.originItemId === root).sort((a, b) => a.at.localeCompare(b.at)) : [];
  };
  const carryCountOf = (t: TPlan, itemId: string | null) => chainRecs(t, itemId).filter((r) => r.decision === 'CARRY_FORWARD').length;
  const carryRow = (c: Caller, r: MCarry, i: number) => ({
    id: r.id,
    originItemId: r.originItemId,
    fromItemId: r.itemId,
    toItemId: r.newItemId,
    exceptionId: r.exceptionId ?? null,
    decision: r.decision,
    customerId: r.customerId,
    customerName: customerOf(c.tenantId, r.customerId)?.name ?? null,
    originalUserId: r.originalUserId,
    originalUserName: userName(c.tenantId, r.originalUserId),
    originalDate: r.originalDate,
    originalWeek: weekOf(c.t, r.originalDate)?.id ?? null,
    newUserId: r.newUserId ?? r.originalUserId,
    newUserName: userName(c.tenantId, r.newUserId ?? r.originalUserId),
    newDate: r.newDate ?? r.originalDate,
    newWeek: r.newDate ? (weekOf(c.t, r.newDate)?.id ?? null) : null,
    reasonCode: r.reasonCode,
    remark: r.remark,
    chainCount: i + 1,
    actorUserId: r.actorId,
    // §11.11: the mock routes no carry-forward reassignment for approval.
    pendingRequestId: null,
    pendingAction: null,
    // §11.12: a waiting record is version 1; superseding it (reassign) bumps it.
    version: r.supersededBy ? 2 : 1,
    at: r.at,
    /** Mock-internal (not sent to the screens' schema checks): closed by a direct reassign. */
    closed: Boolean(r.supersededBy),
  });
  const exRow = (c: Caller, e: MException) => {
    const last = c.t.exActions.filter((a) => a.exceptionId === e.id).sort((a, b) => b.at.localeCompare(a.at))[0];
    return {
      id: e.id,
      kind: e.kind,
      status: e.status,
      userId: e.userId,
      userName: userName(c.tenantId, e.userId),
      customerId: e.customerId,
      customerName: customerOf(c.tenantId, e.customerId)?.name ?? null,
      visitId: e.visitId,
      planItemId: e.itemId,
      date: e.date,
      reasonCode: e.reasonCode,
      remark: e.remark,
      ownerUserId: e.ownerUserId,
      ownerName: userName(c.tenantId, e.ownerUserId),
      escalationLevel: e.escalationLevel ?? 0,
      source: e.source ?? (e.kind === 'MISSED' ? 'SYNC' : e.kind === 'PENDING' ? 'JOB' : 'USER'),
      replanningEventId: e.replanningEventId ?? null,
      carryForwardCount: carryCountOf(c.t, e.itemId),
      pendingAction: e.pendingAction ?? null,
      approvalRequestId: e.approvalRequestId ?? null,
      lastAction: last?.action ?? null,
      version: e.version,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt ?? e.createdAt,
      // §11.9: what the caller may do now (master `exception_action`; empty when not OPEN or an approval is pending).
      availableActions: exOptions(c, e),
    };
  };
  const exOptions = (c: Caller, e: MException) =>
    (e.status !== 'OPEN' || e.approvalRequestId || !has(c, 'exceptionAction')
      ? []
      : (e.itemId ? ['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD', 'CANCEL', 'CLOSE', 'ESCALATE'] : ['CLOSE', 'ESCALATE']).filter(
          (a) => a !== 'ESCALATE' || managersOf(c.tenantId, e.ownerUserId ?? e.userId).length > 0,
        )
    ).map((action) => ({
      action,
      labels: EX_ACTION_LABELS[action] ?? { en: action },
      reasonRequired: action === 'CANCEL' || action === 'CLOSE',
      dateRequired: action === 'RESCHEDULE' || action === 'CARRY_FORWARD',
      userRequired: action === 'REASSIGN',
    }));
  const exDetail = (c: Caller, e: MException) => ({
    ...exRow(c, e),
    actions: c.t.exActions
      .filter((a) => a.exceptionId === e.id)
      .sort((a, b) => a.at.localeCompare(b.at))
      .map((a) => ({
        id: a.id,
        action: a.action,
        params: a.params ?? {},
        newPlanItemId: a.newItemId ?? null,
        newVisitId: null,
        newUserId: a.newUserId,
        newDate: a.newDate,
        reason: a.reason ?? null,
        remark: a.remark,
        actorUserId: a.actorId,
        actorName: userName(c.tenantId, a.actorId),
        at: a.at,
      })),
    chain: chainRecs(c.t, e.itemId).map((r, i) => carryRow(c, r, i)),
    // §11.9: the escalation threshold of the previews.
    policy: { carryForwardEscalateAfter: policy(c.tenantId).carryForwardEscalateAfter },
  });
  /** In scope: the employee in my data scope, or the exception owned by me (404 otherwise). */
  const findEx = (c: Caller, id: string, s: Perm8 = 'exceptionView') => {
    const e = c.t.exceptions.find((x) => x.id === id);
    if (!e || (!sees(c, s, e.userId) && e.ownerUserId !== c.userId)) throw notFound('Exception');
    return e;
  };
  const MOVES = ['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD'];
  /** Checks an action's inputs and works out its effect (capacity / duplicate refused when applied). */
  const planAction = (c: Caller, e: MException, b: Record<string, unknown>, system = false) => {
    const action = str(b.action);
    if (![...MOVES, 'CANCEL', 'ESCALATE', 'CLOSE'].includes(action)) throw invalid('action', 'Invalid option');
    if (e.status !== 'OPEN') throw err('INVALID_TRANSITION', 'The exception is not open', 409, { from: e.status, action });
    if (e.approvalRequestId) throw err('CONFLICT', 'A decision is waiting for approval', 409, { reason: 'APPROVAL_PENDING', approvalRequestId: e.approvalRequestId });
    const remark = nstr(b.remark);
    const reason = nstr(b.reason);
    let date = b.date ? dateOf(b.date, 'date') : null;
    let userId = nstr(b.userId);
    if ((MOVES.includes(action) || action === 'CANCEL') && !e.itemId) throw invalid('action', 'Nothing planned to move', 'NO_PLAN_ITEM');
    if (['RESCHEDULE', 'CARRY_FORWARD'].includes(action) && !date) throw invalid('date', 'Give the new day', 'REQUIRED');
    if (action === 'RESCHEDULE' && userId && userId !== e.userId) throw invalid('userId', 'Reschedule keeps the employee; use reassign', 'NOT_ALLOWED');
    if (action === 'REASSIGN') {
      if (!userId) throw invalid('userId', 'Choose the employee', 'REQUIRED');
      if (userId === e.userId) throw invalid('userId', 'Choose another employee', 'SAME_USER');
      date ??= e.date >= today() ? e.date : today();
    }
    if (date && date < today()) throw invalid('date', 'The new day is in the past', 'PAST_DAY');
    if (userId && MOVES.includes(action) && action !== 'RESCHEDULE' && userId !== e.userId) {
      const u = mockTenantUsers(c.tenantId).find((x) => x.id === userId);
      if (!u || (!system && !sees(c, 'exceptionAction', userId))) throw notFound('User');
      if (u.status !== 'ACTIVE') throw invalid('userId', 'The employee is not active', 'INACTIVE');
    }
    if (action === 'CARRY_FORWARD') userId ??= e.userId;
    if (action === 'RESCHEDULE') userId = e.userId;
    if ((action === 'CANCEL' || action === 'CLOSE') && !reason) throw invalid('reason', 'Give a reason', 'REQUIRED');
    const item = c.t.items.find((i) => i.id === e.itemId);
    const pol = policy(c.tenantId);
    let over: { planned: number; max: number } | null = null;
    let duplicate = false;
    if (date && userId && MOVES.includes(action)) {
      const week = weekOf(c.t, date);
      const plan = week ? c.t.plans.find((p) => p.kind === 'WEEK' && p.ownerUserId === userId && p.periodId === week.id && p.status !== 'CANCELLED') : undefined;
      const same = plan ? itemsOf(c.t, plan.id).filter((i) => i.date === date && itemState(c.t, i) === 'PLANNED') : [];
      if (same.length + 1 > pol.maxVisitsPerDay) over = { planned: same.length + 1, max: pol.maxVisitsPerDay };
      duplicate = !pol.allowDuplicateVisits && Boolean(e.customerId && same.some((i) => i.customerId === e.customerId));
    }
    const escalateTo = action === 'ESCALATE' ? (managersOf(c.tenantId, e.ownerUserId ?? e.userId)[0] ?? null) : null;
    if (action === 'ESCALATE' && !escalateTo) throw err('CONFLICT', 'There is nobody above to escalate to', 409, { reason: 'NO_HIGHER_MANAGER' });
    const limit = pol.carryForwardEscalateAfter;
    const willAutoEscalate = action === 'CARRY_FORWARD' && limit > 0 && carryCountOf(c.t, e.itemId) + 1 >= limit;
    return { action, date, userId, reason, remark, item, over, duplicate, escalateTo, willAutoEscalate };
  };
  const escalate = (c: Caller, e: MException, to: string | null, at: string, reason: string | null, params: Record<string, unknown>, actorId: string | null) => {
    c.t.exActions.push({ id: uuid(), exceptionId: e.id, action: 'ESCALATE', at, actorId, newDate: null, newUserId: to, remark: null, reason, params });
    if (to) {
      e.ownerUserId = to;
      e.escalationLevel = (e.escalationLevel ?? 0) + 1;
    }
  };
  /** Applies an action: follow-up item (and visit when that day is published), carry-forward record, history. */
  const applyAction = (c: Caller, e: MException, x: ReturnType<typeof planAction>) => {
    if (x.duplicate) throw invalid('items', 'The customer is already planned that day', 'DUPLICATE_VISIT');
    if (x.over) throw invalid('items', 'More visits than the daily capacity', 'CAPACITY_EXCEEDED');
    const at = nowIso();
    let newItemId: string | null = null;
    const moves = MOVES.includes(x.action);
    if (moves && x.date && x.userId) {
      ensurePeriods(c.tenantId, c.t, x.date);
      const plan = livePlanFor(c.t, x.userId, x.date);
      // No live weekly plan of the receiver for that week: the work waits (carry-forward record without a follow-up)
      // and is taken in when their weekly plan is created (§11.10 — moved work never disappears).
      if (plan) {
        const seq = itemsOf(c.t, plan.id).filter((i) => i.date === x.date).length + 1;
        const origin = x.item;
        const step = { date: e.date, userName: userName(c.tenantId, e.userId), reason: e.reasonCode, decision: x.action };
        const it = newItem(plan.id, {
          customerId: e.customerId,
          beatId: origin?.beatId ?? null,
          date: x.date,
          sequence: seq,
          purposeCode: origin?.purposeCode ?? null,
          priorityCode: origin?.priorityCode ?? null,
          source: x.action === 'REASSIGN' ? 'REASSIGNED' : x.action === 'CARRY_FORWARD' ? 'CARRY_FORWARD' : 'RESCHEDULED',
          originItemId: origin?.id ?? null,
          carryCount: carryCountOf(c.t, origin?.id ?? null) + (x.action === 'CARRY_FORWARD' ? 1 : 0),
          history: [...(origin?.history ?? []), step],
        });
        c.t.items.push(it);
        newItemId = it.id;
        if (c.t.published[`${x.userId}:${x.date}`] && it.customerId) {
          const v: MVisit = { id: uuid(), itemId: it.id, userId: x.userId, customerId: it.customerId, date: x.date, sequence: seq, status: 'OPEN', productive: false, orderValue: 0, collection: 0 };
          c.t.visits.push(v);
          it.visitId = v.id;
        }
        plan.version++;
        plan.updatedAt = at;
      }
      if (x.item)
        c.t.carries.push({
          id: uuid(),
          exceptionId: e.id,
          originItemId: rootItemId(c.t, x.item.id) ?? x.item.id,
          itemId: x.item.id,
          newItemId,
          originalDate: e.date,
          originalUserId: e.userId,
          customerId: e.customerId,
          reasonCode: x.reason ?? e.reasonCode,
          decision: x.action,
          newDate: x.date,
          newUserId: x.userId,
          remark: x.remark,
          actorId: c.userId,
          at,
        });
    }
    // The open visit (not checked in) is cancelled through the visit workflow.
    if ((moves || x.action === 'CANCEL') && e.visitId) {
      const v = visitOf(c.t, e.visitId);
      if (v && v.status === 'OPEN') v.status = 'CANCELLED';
    }
    if (x.action === 'ESCALATE') escalate(c, e, x.escalateTo, at, x.reason, {}, c.userId);
    else {
      c.t.exActions.push({
        id: uuid(),
        exceptionId: e.id,
        action: x.action,
        at,
        actorId: c.userId,
        newDate: x.date,
        newUserId: moves ? x.userId : null,
        remark: x.remark,
        reason: x.reason,
        params: {},
        newItemId,
      });
      e.status = x.action === 'CLOSE' ? 'CLOSED' : 'ACTIONED';
    }
    // §11.4: repeated carry-forward escalates automatically (policy planning.carryForwardEscalateAfter).
    if (x.willAutoEscalate) {
      const to = managersOf(c.tenantId, e.ownerUserId ?? e.userId)[0] ?? null;
      escalate(c, e, to, at, 'CARRY_FORWARD_LIMIT', { auto: true }, null);
      if (to) raiseSystemIssue(c, e, to);
    }
    e.version++;
    e.updatedAt = at;
    return newItemId;
  };
  const EX_KINDS = ['MISSED', 'PENDING', 'ABSENCE', 'PRESENT_NO_VISIT', 'PLANNED_MOVE'];
  const EX_STATUSES = ['OPEN', 'ACTIONED', 'CLOSED'];
  server
    .on('GET', '/admin/exceptions', (req) => {
      const c = need(req, 'beat_planning', 'exceptionView', 'exceptionAction');
      const q = req.query;
      const kind = q.get('kind');
      if (kind && !EX_KINDS.includes(kind)) throw invalid('kind', 'Invalid option');
      const status = q.get('status');
      if (status && !EX_STATUSES.includes(status)) throw invalid('status', 'Invalid option');
      const vis = visible(c, 'exceptionView');
      const rows = c.t.exceptions
        .filter((e) => vis === 'ALL' || vis.has(e.userId) || e.ownerUserId === c.userId)
        .filter((e) => !kind || e.kind === kind)
        .filter((e) => !status || e.status === status)
        .filter((e) => !q.get('ownerUserId') || e.ownerUserId === q.get('ownerUserId'))
        .filter((e) => q.get('mine') !== 'true' || e.ownerUserId === c.userId)
        .filter((e) => !q.get('userId') || e.userId === q.get('userId'))
        .filter((e) => !q.get('from') || e.date >= q.get('from')!)
        .filter((e) => !q.get('to') || e.date <= q.get('to')!)
        .filter((e) => !q.get('replanningEventId') || e.replanningEventId === q.get('replanningEventId'))
        .sort((a, b) => Number(b.status === 'OPEN') - Number(a.status === 'OPEN') || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
        .map((e) => exRow(c, e));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    /* §11.9: counts per kind, escalated and mine, in my scope (status defaults to OPEN). */
    .on('GET', '/admin/exceptions/counts', (req) => {
      const c = need(req, 'beat_planning', 'exceptionView', 'exceptionAction');
      const status = req.query.get('status') || 'OPEN';
      if (!EX_STATUSES.includes(status)) throw invalid('status', 'Invalid option');
      const vis = visible(c, 'exceptionView');
      const rows = c.t.exceptions.filter((e) => (vis === 'ALL' || vis.has(e.userId) || e.ownerUserId === c.userId) && e.status === status);
      return {
        status,
        byKind: Object.fromEntries(EX_KINDS.map((k) => [k, rows.filter((e) => e.kind === k).length])),
        escalated: rows.filter((e) => (e.escalationLevel ?? 0) > 0).length,
        mine: rows.filter((e) => e.ownerUserId === c.userId).length,
        total: rows.length,
      };
    })
    .on('GET', '/admin/exceptions/:id', (req) => {
      const c = need(req, 'beat_planning', 'exceptionView', 'exceptionAction');
      return exDetail(c, findEx(c, req.params.id));
    })
    .on('POST', '/admin/exceptions/:id/actions', (req) => {
      const c = need(req, 'beat_planning', 'exceptionAction');
      const e = findEx(c, req.params.id, 'exceptionAction');
      const b = body(req);
      strictKeys(b, ['version', 'action', 'date', 'userId', 'reason', 'remark']);
      checkVersion(b, e.version);
      const x = planAction(c, e, b);
      applyAction(c, e, x);
      audit(c, `exception.${x.action.toLowerCase()}`, 'exception_event', e.id, x.reason ?? x.remark, { date: x.date, userId: x.userId });
      save();
      return exDetail(c, e);
    })
    .on('POST', '/admin/exceptions/bulk-actions', (req) => {
      const c = need(req, 'beat_planning', 'exceptionAction');
      const b = body(req);
      strictKeys(b, ['items', 'action', 'date', 'userId', 'reason', 'remark']);
      const items = Array.isArray(b.items) ? (b.items as { id?: unknown; version?: unknown }[]) : [];
      if (!items.length || items.length > 500) throw invalid('items', '1–500 exceptions');
      const { items: _drop, ...rest } = b;
      void _drop;
      const results = items.map((row) => {
        const id = String(row?.id ?? '');
        try {
          const e = findEx(c, id, 'exceptionAction');
          checkVersion({ version: row?.version }, e.version);
          const x = planAction(c, e, rest);
          applyAction(c, e, x);
          audit(c, `exception.${x.action.toLowerCase()}`, 'exception_event', e.id, x.reason ?? x.remark, { bulk: true });
          return { id, ok: true, exception: exRow(c, e), error: null };
        } catch (er) {
          const ae = er instanceof ApiError ? er : null;
          return { id, ok: false, exception: null, error: { code: ae?.code ?? 'INTERNAL_ERROR', message: ae?.message ?? 'Unexpected error', details: ae?.details ?? null } };
        }
      });
      save();
      return results;
    })
    /* §11.9 P8-B4: reassign / reschedule still-PLANNED visits (listed, or the plan's remaining from today); each move
       is a PLANNED_MOVE exception actioned through the exception move path (the mock has no approval rule for it). */
    .on('POST', '/admin/plans/:id/items/move', (req) => {
      const c = need(req, 'beat_planning', 'exceptionAction');
      const p = c.t.plans.find((x) => x.id === req.params.id);
      if (!p || !reachable(c, p) || !sees(c, 'exceptionAction', p.ownerUserId)) throw notFound('Plan');
      const b = body(req);
      strictKeys(b, ['version', 'action', 'itemIds', 'date', 'userId', 'reason', 'remark']);
      checkVersion(b, p.version);
      const action = str(b.action);
      if (!['REASSIGN', 'RESCHEDULE'].includes(action)) throw invalid('action', 'Invalid option');
      if (!nstr(b.reason)) throw invalid('reason', 'Give a reason', 'REQUIRED');
      if (p.kind === 'MONTH') throw invalid('planId', 'Weekly or daily plans only', 'NOT_ALLOWED');
      const ids = Array.isArray(b.itemIds) ? (b.itemIds as unknown[]).map(String) : null;
      const day0 = today();
      const movable = (i: MItem) => i.itemType === 'VISIT' && i.date >= day0 && itemState(c.t, i) === 'PLANNED';
      const own = itemsOf(c.t, p.id);
      const picked = ids
        ? ids.map((id, n) => {
            const i = own.find((x) => x.id === id);
            if (!i || !movable(i)) throw invalid(`itemIds.${n}`, 'Not movable', 'NOT_MOVABLE');
            return i;
          })
        : own.filter(movable);
      if (!picked.length) throw invalid('itemIds', 'Nothing to move', 'NOTHING_TO_MOVE');
      const at = nowIso();
      const moved = picked
        .map((i0) => {
          // A daily item moves its weekly item.
          const i = (i0.sourceItemId ? c.t.items.find((x) => x.id === i0.sourceItemId) : null) ?? i0;
          if (c.t.exceptions.some((x) => x.kind === 'PLANNED_MOVE' && x.status === 'OPEN' && x.itemId === i.id && x.approvalRequestId))
            throw err('CONFLICT', 'A move of this visit is already waiting for approval', 409, { reason: 'APPROVAL_PENDING', itemId: i0.id });
          const e: MException = {
            id: uuid(),
            kind: 'PLANNED_MOVE',
            status: 'OPEN',
            userId: p.ownerUserId ?? c.userId,
            customerId: i.customerId,
            date: i.date,
            reasonCode: nstr(b.reason),
            remark: nstr(b.remark),
            ownerUserId: c.userId,
            itemId: i.id,
            visitId: i0.visitId ?? i.visitId,
            createdAt: at,
            updatedAt: at,
            version: 1,
            source: 'USER',
          };
          // All checked before anything changes (one transaction on the server).
          const x = planAction(c, e, { action, date: b.date, userId: b.userId, reason: b.reason, remark: b.remark });
          if (x.duplicate) throw invalid('items', 'The customer is already planned that day', 'DUPLICATE_VISIT');
          if (x.over) throw invalid('items', 'More visits than the daily capacity', 'CAPACITY_EXCEEDED');
          return { e, x };
        })
        .map(({ e, x }) => {
          c.t.exceptions.push(e);
          // The engine is asked for a reassignment (`reassign`) or a move into a later week (`carry_forward`); only an
          // organization rule makes it wait (here: the tenant's mock rule flag).
          const later = Boolean(x.date && weekOf(c.t, x.date)?.id !== weekOf(c.t, e.date)?.id);
          if (c.t.moveApprovalRule && (later || action === 'REASSIGN')) {
            const a = openApproval(c, 'MOVE', e.id, e.userId, later ? 'carry_forward' : 'reassign');
            if (a) {
              e.approvalRequestId = a.id;
              e.pendingAction = { action, date: x.date, userId: x.userId ?? e.userId, reason: x.reason, remark: x.remark };
              return e;
            }
          }
          applyAction(c, e, x);
          return e;
        });
      p.version++;
      p.updatedAt = at;
      addVersion(c.t, p, 'ITEMS_MOVED', c.userId, nstr(b.reason));
      audit(c, 'plan.items_moved', 'plan', p.id, nstr(b.reason), { action, n: moved.length });
      save();
      return { moved: moved.map((e) => exRow(c, e)), plan: planDetail(c, p) };
    })
    /* §9 (PHASE9_CONTRACT): reassign a carry-forward still waiting for a plan, directly (new record in the chain). */
    .on('POST', '/admin/carry-forwards/:id/reassign', (req) => {
      const c = need(req, 'beat_planning', 'exceptionAction');
      const r = c.t.carries.find((x) => x.id === req.params.id);
      if (!r || !sees(c, 'exceptionAction', r.newUserId ?? r.originalUserId)) throw notFound('Carry-forward');
      const b = body(req);
      const current = r.supersededBy ? 2 : 1;
      if (b.version !== undefined && b.version !== current)
        throw err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
      if (r.newItemId || r.supersededBy) throw err('CONFLICT', 'This work is no longer waiting', 409, { reason: 'NOT_WAITING' });
      const userId = str(b.userId);
      // PHASE9 §11.9 order: SAME_USER, then scope, then INACTIVE, then PAST_DAY.
      if (userId && userId === (r.newUserId ?? r.originalUserId)) throw invalid('userId', 'Choose another employee', 'SAME_USER');
      if (!userId || !sees(c, 'exceptionAction', userId)) throw notFound('Employee');
      if (!users(c.tenantId).some((u) => u.id === userId)) throw invalid('userId', 'The employee is not active', 'INACTIVE');
      const reason = nstr(b.reason);
      if (!reason) throw invalid('reason', 'Give a reason', 'REQUIRED');
      const date = b.date === undefined || b.date === null || b.date === '' ? (r.newDate ?? r.originalDate) : dateOf(b.date, 'date');
      if (date < today()) throw invalid('date', 'The new day is in the past', 'PAST_DAY');
      const next: MCarry = {
        id: uuid(),
        exceptionId: r.exceptionId ?? null,
        originItemId: r.originItemId,
        itemId: r.itemId,
        newItemId: null,
        originalDate: r.newDate ?? r.originalDate,
        originalUserId: r.newUserId ?? r.originalUserId,
        customerId: r.customerId,
        reasonCode: reason,
        decision: 'REASSIGN',
        newDate: date,
        newUserId: userId,
        remark: nstr(b.remark),
        actorId: c.userId,
        at: nowIso(),
      };
      r.supersededBy = next.id;
      c.t.carries.push(next);
      const plan = livePlanFor(c.t, userId, date);
      if (plan && plan.status === 'DRAFT') absorbWaiting(c, plan);
      audit(c, 'carry_forward.reassign', 'carry_forward', next.id, reason, { from: r.id, userId, date });
      save();
      const chain = chainRecs(c.t, next.itemId);
      return carryRow(
        c,
        next,
        Math.max(
          0,
          chain.findIndex((x) => x.id === next.id),
        ),
      );
    })
    .on('GET', '/admin/carry-forwards', (req) => {
      const c = need(req, 'beat_planning', 'exceptionView', 'exceptionAction', 'planView');
      const q = req.query;
      const vis = visible(c, has(c, 'exceptionView') ? 'exceptionView' : has(c, 'exceptionAction') ? 'exceptionAction' : 'planView');
      const inScope = (u: string | null) => vis === 'ALL' || (u !== null && vis.has(u));
      const byOrigin = new Map<string, MCarry[]>();
      for (const r of [...c.t.carries].sort((a, b) => a.at.localeCompare(b.at))) byOrigin.set(r.originItemId, [...(byOrigin.get(r.originItemId) ?? []), r]);
      const rows = [...byOrigin.values()]
        .flatMap((list) => list.map((r, i) => carryRow(c, r, i)))
        .filter((r) => inScope(r.originalUserId) || inScope(r.newUserId))
        .filter((r) => !q.get('userId') || r.originalUserId === q.get('userId') || r.newUserId === q.get('userId'))
        .filter((r) => !q.get('customerId') || r.customerId === q.get('customerId'))
        .filter((r) => !q.get('originItemId') || r.originItemId === q.get('originItemId'))
        .filter((r) => !q.get('waiting') || (q.get('waiting') === 'true') === (r.toItemId === null && !r.closed))
        .filter((r) => !q.get('from') || r.originalDate >= q.get('from')!)
        .filter((r) => !q.get('to') || r.originalDate <= q.get('to')!)
        .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    });

  /* ================= §11.5 absence replanning ================= */
  /** Live PLANNED weekly VISIT items of the employee in the range, today onwards. */
  const replanAffectedItems = (c: Caller, userId: string, from: string, to: string) =>
    c.t.items.filter((i) => {
      if (i.removed || i.itemType !== 'VISIT' || !i.customerId || i.date < from || i.date > to || i.date < today()) return false;
      const p = c.t.plans.find((x) => x.id === i.planId);
      return p?.ownerUserId === userId && p.kind === 'WEEK' && p.status !== 'CANCELLED' && itemState(c.t, i) === 'PLANNED';
    });
  /** Teammates: same reporting manager, active, in my scope. */
  const teammates = (c: Caller, userId: string) => {
    const node = nodeOfUser(c.tenantId, userId);
    const parent = node ? mockTreeNodes(c.tenantId, REPORTING_TREE).find((n) => n.id === node)?.parentId : null;
    const team = parent ? usersInSubtree(c.tenantId, parent) : new Set<string>();
    const vis = visible(c, 'replanManage');
    const pool = fieldUsers(c.tenantId).filter((u) => u.id !== userId && (vis === 'ALL' || vis.has(u.id)));
    const close = pool.filter((u) => team.has(u.id));
    return (close.length ? close : pool).slice(0, 12);
  };
  const plannedItemsOn = (c: Caller, userId: string, d: string) => {
    const week = weekOf(c.t, d);
    const plan = week ? c.t.plans.find((p) => p.kind === 'WEEK' && p.ownerUserId === userId && p.periodId === week.id && p.status !== 'CANCELLED') : undefined;
    return plan ? itemsOf(c.t, plan.id).filter((i) => i.date === d && i.itemType === 'VISIT' && itemState(c.t, i) === 'PLANNED') : [];
  };
  const km = (a: { lat: number | null; lng: number | null } | null, b: { lat: number | null; lng: number | null } | null) => {
    if (!a || !b || a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
    const r = Math.PI / 180;
    const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
    return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 10) / 10;
  };
  const replanExceptions = (c: Caller, r: MReplan) => c.t.exceptions.filter((e) => e.replanningEventId === r.id && e.kind === 'ABSENCE').sort((a, b) => a.date.localeCompare(b.date));
  const replanRow = (c: Caller, r: MReplan) => {
    const ex = replanExceptions(c, r);
    return {
      id: r.id,
      userId: r.userId,
      userName: userName(c.tenantId, r.userId),
      fromDate: r.fromDate,
      toDate: r.toDate,
      trigger: r.trigger,
      reason: r.reason,
      remark: r.remark,
      status: r.status,
      ownerUserId: r.ownerUserId,
      ownerName: userName(c.tenantId, r.ownerUserId),
      affectedCount: ex.length,
      openCount: ex.filter((e) => e.status === 'OPEN').length,
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      closedAt: r.closedAt,
    };
  };
  const replanDetail = (c: Caller, r: MReplan, page = 1, pageSize = 100) => {
    const cap = policy(c.tenantId).maxVisitsPerDay;
    const allEx = replanExceptions(c, r);
    // §11.9: `affected` is one page.
    const ex = allEx.slice((page - 1) * pageSize, page * pageSize);
    const mates = teammates(c, r.userId);
    const first = ex[0]?.date ?? r.fromDate;
    const days = datesOf(first < r.fromDate ? first : r.fromDate, addDays(r.toDate, 7));
    const c7 = core(c.tenantId);
    const load = (uid: string, d: string) => plannedItemsOn(c, uid, d).length;
    const suggestions = ex
      .filter((e) => e.status === 'OPEN')
      .flatMap((e) => {
        const it = c.t.items.find((i) => i.id === e.itemId);
        const date = e.date >= today() ? e.date : today();
        const ok = mates.filter((u) => !absentOn(c.t, u.id, date) && !blockedOf(c.tenantId, date) && load(u.id, date) < cap);
        const out: { exceptionId: string; customerId: string | null; customerName: string | null; userId: string; userName: string; date: string; basis: 'SAME_BEAT' | 'NEAREST' | 'CAPACITY'; distanceKm: number | null; free: number }[] = [];
        const outlet = customerOf(c.tenantId, e.customerId);
        const add = (uid: string, basis: 'SAME_BEAT' | 'NEAREST' | 'CAPACITY', distanceKm: number | null) => {
          if (out.length < 3 && !out.some((x) => x.userId === uid))
            out.push({ exceptionId: e.id, customerId: e.customerId ?? null, customerName: outlet?.name ?? null, userId: uid, userName: userName(c.tenantId, uid) ?? '', date, basis, distanceKm, free: cap - load(uid, date) });
        };
        // Same beat that day → nearest by km to the teammate's planned customers that day → most free capacity.
        if (it?.beatId)
          for (const u of ok)
            if (plannedItemsOn(c, u.id, date).some((x) => x.beatId === it.beatId) || (c7?.beatAssignments ?? []).some((a) => a.beatId === it.beatId && a.kind === 'USER' && a.targetId === u.id))
              add(u.id, 'SAME_BEAT', null);
        const here = customerOf(c.tenantId, e.customerId);
        ok.map((u) => ({ u, d: Math.min(...plannedItemsOn(c, u.id, date).map((x) => km(here, customerOf(c.tenantId, x.customerId)) ?? Infinity)) }))
          .filter((x) => Number.isFinite(x.d))
          .sort((a, b) => a.d - b.d)
          .forEach((x) => add(x.u.id, 'NEAREST', x.d));
        [...ok].sort((a, b) => load(a.id, date) - load(b.id, date)).forEach((u) => add(u.id, 'CAPACITY', null));
        return out;
      });
    return {
      ...replanRow(c, r),
      affected: ex.map((e) => exRow(c, e)),
      affectedTotal: allEx.length,
      affectedHasMore: page * pageSize < allEx.length,
      availability: mates.map((u) => ({
        userId: u.id,
        userName: userName(c.tenantId, u.id) ?? '',
        days: days.map((d) => {
          const planned = load(u.id, d);
          return { date: d, planned, capacity: cap, free: Math.max(0, cap - planned), available: !absentOn(c.t, u.id, d) && !blockedOf(c.tenantId, d) };
        }),
      })),
      suggestions,
    };
  };
  const findReplan = (c: Caller, id: string, s: Perm8 = 'replanManage') => {
    const r = c.t.replans.find((x) => x.id === id);
    if (!r || (!sees(c, s, r.userId) && !sees(c, 'exceptionView', r.userId))) throw notFound('Replanning event');
    return r;
  };
  server
    .on('GET', '/admin/replanning-events', (req) => {
      const c = need(req, 'beat_planning', 'replanManage', 'exceptionView');
      const q = req.query;
      const status = q.get('status');
      if (status && !['OPEN', 'DONE', 'CANCELLED'].includes(status)) throw invalid('status', 'Invalid option');
      const rows = c.t.replans
        .filter((r) => sees(c, 'replanManage', r.userId) || sees(c, 'exceptionView', r.userId))
        .filter((r) => !status || r.status === status)
        .filter((r) => !q.get('userId') || r.userId === q.get('userId'))
        .filter((r) => !q.get('from') || r.toDate >= q.get('from')!)
        .filter((r) => !q.get('to') || r.fromDate <= q.get('to')!)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => replanRow(c, r));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/replanning-events', (req) => {
      const c = need(req, 'beat_planning', 'replanManage');
      const b = body(req);
      strictKeys(b, ['userId', 'fromDate', 'toDate', 'reason', 'remark']);
      const userId = str(b.userId);
      if (!userId || !mockTenantUsers(c.tenantId).some((u) => u.id === userId) || !sees(c, 'replanManage', userId)) throw notFound('User');
      if (userId === c.userId) throw invalid('userId', 'Choose another employee', 'SAME_USER');
      const fromDate = dateOf(b.fromDate, 'fromDate');
      const toDate = dateOf(b.toDate, 'toDate');
      if (toDate < fromDate) throw invalid('toDate', 'The last day is before the first', 'BEFORE_START');
      if (toDate < today()) throw invalid('toDate', 'The days are in the past', 'PAST_DAY');
      if (datesOf(fromDate, toDate).length > 31) throw invalid('toDate', 'At most 31 days', 'OUT_OF_RANGE');
      const clash = c.t.replans.find((r) => r.status === 'OPEN' && r.userId === userId && r.fromDate <= toDate && r.toDate >= fromDate);
      if (clash) throw err('DUPLICATE', 'This person already has an open absence on these days', 409, { existingId: clash.id });
      const at = nowIso();
      const r: MReplan = {
        id: uuid(),
        userId,
        fromDate,
        toDate,
        reason: nstr(b.reason),
        remark: nstr(b.remark),
        trigger: 'MANUAL',
        status: 'OPEN',
        ownerUserId: c.userId,
        createdAt: at,
        updatedAt: at,
        closedAt: null,
        version: 1,
      };
      const affected = replanAffectedItems(c, userId, fromDate, toDate);
      c.t.replans.push(r);
      for (const it of affected)
        c.t.exceptions.push({
          id: uuid(),
          kind: 'ABSENCE',
          status: 'OPEN',
          userId,
          customerId: it.customerId,
          date: it.date,
          reasonCode: null,
          remark: r.reason,
          ownerUserId: c.userId,
          itemId: it.id,
          visitId: it.visitId,
          createdAt: at,
          version: 1,
          source: 'USER',
          replanningEventId: r.id,
        });
      audit(c, 'replan.created', 'replanning_event', r.id, r.reason, { userId, fromDate, toDate, affected: affected.length });
      save();
      return replanDetail(c, r);
    })
    .on('GET', '/admin/replanning-events/:id', (req) => {
      const c = need(req, 'beat_planning', 'replanManage', 'exceptionView');
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      const pageSize = Math.min(500, Math.max(1, Number(req.query.get('pageSize')) || 100));
      return replanDetail(c, findReplan(c, req.params.id), page, pageSize);
    })
    .on('POST', '/admin/replanning-events/:id/transitions', (req) => {
      const c = need(req, 'beat_planning', 'replanManage');
      const r = findReplan(c, req.params.id);
      if (!sees(c, 'replanManage', r.userId)) throw notFound('Replanning event');
      const b = body(req);
      strictKeys(b, ['action', 'version', 'comment']);
      const action = str(b.action);
      if (!['close', 'cancel'].includes(action)) throw invalid('action', 'Invalid option');
      checkVersion(b, r.version);
      if (r.status !== 'OPEN') throw err('INVALID_TRANSITION', 'The event is not open', 409, { from: r.status, action });
      const at = nowIso();
      if (action === 'cancel')
        for (const e of replanExceptions(c, r).filter((x) => x.status === 'OPEN')) {
          c.t.exActions.push({
            id: uuid(),
            exceptionId: e.id,
            action: 'CLOSE',
            at,
            actorId: c.userId,
            newDate: null,
            newUserId: null,
            remark: nstr(b.comment),
            reason: 'ABSENCE_CANCELLED',
            params: {},
          });
          e.status = 'CLOSED';
          e.version++;
          e.updatedAt = at;
        }
      r.status = action === 'close' ? 'DONE' : 'CANCELLED';
      r.closedAt = at;
      r.updatedAt = at;
      r.version++;
      audit(c, `replan.${action}`, 'replanning_event', r.id, nstr(b.comment));
      save();
      return replanDetail(c, r);
    });

  /* ================= §11.5 issues ================= */
  const person = (c: Caller, id: string | null | undefined) => (id ? { id, name: userName(c.tenantId, id) ?? '' } : null);
  const issueDone = (x: MIssue) => ISSUE_STATES[x.status]?.category === 'DONE';
  const issueRow = (c: Caller, x: MIssue) => ({
    id: x.id,
    typeCode: x.typeCode,
    title: x.title,
    description: x.body || null,
    status: x.status,
    statusLabels: ISSUE_STATES[x.status]?.labels ?? { en: x.status },
    statusCategory: ISSUE_STATES[x.status]?.category ?? 'OPEN',
    raisedBy: person(c, x.raisedBy),
    owner: person(c, x.assigneeId),
    customerId: x.customerId,
    visitId: x.visitId ?? null,
    exceptionId: x.exceptionId ?? null,
    escalationLevel: x.escalationLevel,
    slaDueAt: x.dueAt,
    overdue: Boolean(x.dueAt && x.dueAt < nowIso() && !issueDone(x)),
    resolvedAt: x.resolvedAt ?? null,
    commentCount: x.comments.length,
    version: x.version,
    createdAt: x.createdAt,
    updatedAt: x.updatedAt,
  });
  /** Workflow moves from the current state the caller may make (seed: start / resolve need respond; the raiser reopens / closes). */
  const issueMoves = (c: Caller, x: MIssue) =>
    ISSUE_MOVES.filter(
      (m) =>
        m.from.includes(x.status) &&
        (m.who === 'ANY'
          ? x.assigneeId === c.userId || x.raisedBy === c.userId
          : m.who === 'ASSIGNEE'
            ? has(c, 'issueRespond') && (x.assigneeId === c.userId || sees(c, 'issueView', x.assigneeId))
            : x.raisedBy === c.userId),
    );
  const issueDetail = (c: Caller, x: MIssue) => ({
    ...issueRow(c, x),
    actions: issueMoves(c, x).map((m) => ({ action: m.action, to: m.to, labels: m.labels, reasonRequired: Boolean(m.commentRequired) })),
    comments: x.comments.map((m) => ({
      id: m.id,
      kind: m.kind.startsWith('STATUS') ? 'TRANSITION' : m.kind,
      author: person(c, m.authorId),
      body: m.body,
      metadata: m.metadata ?? {},
      createdAt: m.at,
    })),
    // §11.9: the raiser, the owner, or a responder.
    canComment: x.raisedBy === c.userId || x.assigneeId === c.userId || has(c, 'issueRespond'),
  });
  const canSeeIssue = (c: Caller, x: MIssue) =>
    x.raisedBy === c.userId ||
    x.assigneeId === c.userId ||
    (x.raisedBy !== null && sees(c, 'issueView', x.raisedBy) && has(c, 'issueView')) ||
    (has(c, 'issueView') && sees(c, 'issueView', x.assigneeId));
  const findIssue = (c: Caller, id: string) => {
    const x = c.t.issues.find((y) => y.id === id);
    if (!x || !canSeeIssue(c, x)) throw notFound('Issue');
    return x;
  };
  const slaFrom = (c: Caller) => {
    const h = policy(c.tenantId).issueSlaHours;
    return h > 0 ? new Date(nowFn().getTime() + h * 3_600_000).toISOString() : null;
  };
  /** §11.5: repeated carry-forward raises a system issue to the new owner. */
  raiseSystemIssue = (c: Caller, e: MException, to: string) => {
    const at = nowIso();
    const cname = customerOf(c.tenantId, e.customerId)?.name ?? '';
    c.t.issues.push({
      id: uuid(),
      title: `Carried forward repeatedly: ${cname}`,
      body: `The visit to ${cname} reached the carry-forward limit.`,
      typeCode: 'ESCALATION',
      status: 'OPEN',
      raisedBy: null,
      assigneeId: to,
      customerId: e.customerId,
      exceptionId: e.id,
      escalationLevel: 0,
      dueAt: slaFrom(c),
      comments: [],
      createdAt: at,
      updatedAt: at,
      version: 1,
    });
  };
  server
    .on('GET', '/admin/issues', (req) => {
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate', 'issueRespond');
      const q = req.query;
      const mine = q.get('mine');
      if (mine && !['raised', 'owned'].includes(mine)) throw invalid('mine', 'Invalid option');
      const rows = c.t.issues
        .filter((x) => canSeeIssue(c, x))
        .filter((x) => !mine || (mine === 'owned' ? x.assigneeId === c.userId : x.raisedBy === c.userId))
        .filter((x) => !q.get('status') || x.status === q.get('status'))
        .filter((x) => !q.get('typeCode') || x.typeCode === q.get('typeCode'))
        .filter((x) => !q.get('ownerUserId') || x.assigneeId === q.get('ownerUserId'))
        .filter((x) => !q.get('raisedByUserId') || x.raisedBy === q.get('raisedByUserId'))
        .filter((x) => q.get('open') !== 'true' || !issueDone(x))
        .map((x) => issueRow(c, x))
        .filter((x) => q.get('overdue') !== 'true' || x.overdue)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/issues', (req) => {
      const c = need(req, 'beat_planning', 'issueCreate');
      const b = body(req);
      strictKeys(b, ['title', 'description', 'typeCode', 'toUserId', 'customerId', 'visitId', 'operationId']);
      const title = str(b.title);
      if (!title || title.length > 200) throw invalid('title', '1–200 characters');
      const text = str(b.description);
      if (text.length > 4000) throw invalid('description', 'At most 4000 characters');
      const typeCode = nstr(b.typeCode);
      if (typeCode && !mockMasterCodes(c.tenantId, 'issue_type').has(typeCode)) throw invalid('typeCode', 'Not in the list', 'NOT_IN_LIST');
      const customerId = nstr(b.customerId);
      if (customerId && !customerOf(c.tenantId, customerId)) throw notFound('Customer');
      // Up my reporting line, or (with respond) anyone in my scope; default: my reporting manager.
      const to = nstr(b.toUserId);
      if (to === c.userId) throw invalid('toUserId', 'Choose someone else', 'SAME_USER');
      if (to && !managersOf(c.tenantId, c.userId, 20).includes(to) && !(has(c, 'issueRespond') && sees(c, 'issueView', to))) throw notFound('User');
      const assigneeId = to ?? managersOf(c.tenantId, c.userId)[0] ?? null;
      if (!assigneeId) throw err('CONFLICT', 'You have no reporting manager to send this to', 409, { reason: 'NO_MANAGER' });
      const at = nowIso();
      const x: MIssue = {
        id: uuid(),
        title,
        body: text,
        typeCode,
        status: 'OPEN',
        raisedBy: c.userId,
        assigneeId,
        customerId,
        visitId: nstr(b.visitId),
        escalationLevel: 0,
        dueAt: slaFrom(c),
        comments: [],
        createdAt: at,
        updatedAt: at,
        version: 1,
      };
      c.t.issues.push(x);
      audit(c, 'issue.created', 'issue', x.id, null, { title, assigneeId });
      save();
      return issueDetail(c, x);
    })
    .on('GET', '/admin/issues/:id', (req) => {
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate', 'issueRespond');
      return issueDetail(c, findIssue(c, req.params.id));
    })
    .on('POST', '/admin/issues/:id/comments', (req) => {
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate', 'issueRespond');
      const x = findIssue(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['body', 'operationId']);
      const text = str(b.body);
      if (!text || text.length > 4000) throw invalid('body', '1–4000 characters');
      x.comments.push({ id: uuid(), authorId: c.userId, body: text, at: nowIso(), kind: 'COMMENT' });
      x.updatedAt = nowIso();
      x.version++;
      save();
      return issueDetail(c, x);
    })
    .on('POST', '/admin/issues/:id/transitions', (req) => {
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate', 'issueRespond');
      const x = findIssue(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['action', 'comment', 'version']);
      checkVersion(b, x.version);
      const moves = issueMoves(c, x);
      const m = moves.find((a) => a.action === str(b.action));
      if (!m) throw err('INVALID_TRANSITION', 'This action is not available', 409, { from: x.status, action: str(b.action), allowed: moves.map((a) => a.action) });
      const comment = str(b.comment);
      if (m.commentRequired && !comment) throw invalid('comment', 'A comment is required', 'REQUIRED');
      const from = x.status;
      x.status = m.to;
      if (issueDone(x)) x.resolvedAt ??= nowIso();
      else {
        x.resolvedAt = null;
        if (from !== 'OPEN' || m.action === 'reopen') x.dueAt = slaFrom(c);
      }
      x.comments.push({ id: uuid(), authorId: c.userId, body: comment, at: nowIso(), kind: 'TRANSITION', metadata: { from, to: m.to, action: m.action } });
      x.updatedAt = nowIso();
      x.version++;
      audit(c, `issue.${m.action}`, 'issue', x.id, comment || null, { status: x.status });
      save();
      return issueDetail(c, x);
    })
    .on('POST', '/admin/issues/:id/escalate', (req) => {
      const c = need(req, 'beat_planning', 'issueRespond');
      const x = findIssue(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['version', 'comment']);
      checkVersion(b, x.version);
      const comment = str(b.comment);
      const to = managersOf(c.tenantId, x.assigneeId ?? c.userId)[0] ?? null;
      if (!to || to === x.assigneeId) throw err('CONFLICT', 'There is nobody above to escalate to', 409, { reason: 'NO_HIGHER_MANAGER' });
      x.comments.push({ id: uuid(), authorId: c.userId, body: comment, at: nowIso(), kind: 'ESCALATION', metadata: { from: x.assigneeId, to, auto: false } });
      x.assigneeId = to;
      x.escalationLevel++;
      x.dueAt = slaFrom(c);
      x.updatedAt = nowIso();
      x.version++;
      audit(c, 'issue.escalated', 'issue', x.id, comment || null, { to });
      save();
      return issueDetail(c, x);
    });

  /* ================= §11.6 week closure + summary ================= */
  type Figures = {
    employees: number;
    planned: number;
    /** B4b (§2.2 `planned_to_date`): the planned visits whose day is over (today's once done or missed); a closure counts all. */
    plannedToDate: number;
    completed: number;
    missed: number;
    pending: number;
    carriedForward: number;
    rescheduled: number;
    reassigned: number;
    unplanned: number;
    sales: number;
    collection: number;
    coveragePct: number | null;
    productivePct: number | null;
    adherencePct: number | null;
    target: number | null;
    achievementPct: number | null;
    gap: number | null;
    /** Helpers for aggregation (not on the wire). */
    _assigned?: number;
    _visited?: number;
    _productive?: number;
  };
  const pctOf = (a: number, b: number) => (b ? round2((a / b) * 100) : null);
  /** One employee's week (Planned = the week's VISIT work once; Missed / Pending = item states; moves from the chain). */
  const figuresOf = (c: Caller, per: MPeriod, userId: string, closing = false): Figures => {
    const plans = c.t.plans.filter((p) => p.kind === 'WEEK' && p.periodId === per.id && p.ownerUserId === userId && p.status !== 'CANCELLED');
    const its = plans.flatMap((p) => itemsOf(c.t, p.id)).filter((i) => i.itemType === 'VISIT' && i.customerId);
    const ids = new Set(its.map((i) => i.id));
    const counted = its.filter((i) => !(i.originItemId && ids.has(i.originItemId)));
    const planned = counted.length;
    const day = today();
    const plannedToDate = closing ? planned : counted.filter((i) => i.date < day || (i.date === day && !['PLANNED', 'PENDING'].includes(itemState(c.t, i)))).length;
    const vs = c.t.visits.filter((v) => v.userId === userId && v.date >= per.startDate && v.date <= per.endDate);
    const completed = vs.filter((v) => v.status === 'COMPLETED');
    const unplanned = completed.filter((v) => !v.itemId).length;
    const moves = c.t.carries.filter((r) => r.originalUserId === userId && r.originalDate >= per.startDate && r.originalDate <= per.endDate);
    const assigned = (core(c.tenantId)?.customers ?? []).filter((x) => !x.deleted && x.assignedUserId === userId).length;
    const visited = new Set(completed.map((v) => v.customerId)).size;
    const productive = completed.filter((v) => v.productive).length;
    return {
      employees: 1,
      planned,
      plannedToDate,
      completed: completed.length,
      missed: its.filter((i) => itemState(c.t, i) === 'MISSED').length,
      pending: its.filter((i) => itemState(c.t, i) === 'PENDING').length,
      carriedForward: moves.filter((r) => r.decision === 'CARRY_FORWARD').length,
      rescheduled: moves.filter((r) => r.decision === 'RESCHEDULE').length,
      reassigned: moves.filter((r) => r.decision === 'REASSIGN').length,
      unplanned,
      sales: completed.reduce((s, v) => s + v.orderValue, 0),
      collection: completed.reduce((s, v) => s + v.collection, 0),
      coveragePct: pctOf(visited, assigned),
      productivePct: pctOf(productive, completed.length),
      // §2.3 visit_adherence_pct: planned to date in the denominator, so a running week does not start at 0 % each morning
      adherencePct: pctOf(completed.length - unplanned, plannedToDate),
      // Week targets of a type whose kpiKey is completed_visits: this person's share.
      ...(() => {
        const shares = c.t.targets
          .filter((x) => x.periodId === per.id && typeOf(c.tenantId, x.typeCode)?.kpiKey === 'completed_visits')
          .flatMap((x) => liveAllocs(c, x.id).filter((a) => a.userId === userId));
        const target = shares.length ? shares.reduce((s, a) => s + a.value, 0) : null;
        return { target, achievementPct: target ? pctOf(completed.length, target) : null, gap: target === null ? null : target - completed.length };
      })(),
      _assigned: assigned,
      _visited: visited,
      _productive: productive,
    };
  };
  const sumFigures = (rows: Figures[]): Figures => {
    const add = (k: keyof Figures) => rows.reduce((s, r) => s + ((r[k] as number | null | undefined) ?? 0), 0);
    const completed = add('completed');
    const targets = rows.filter((r) => r.target !== null);
    const target = targets.length ? targets.reduce((s, r) => s + (r.target ?? 0), 0) : null;
    return {
      employees: add('employees'),
      planned: add('planned'),
      plannedToDate: add('plannedToDate'),
      completed,
      missed: add('missed'),
      pending: add('pending'),
      carriedForward: add('carriedForward'),
      rescheduled: add('rescheduled'),
      reassigned: add('reassigned'),
      unplanned: add('unplanned'),
      sales: add('sales'),
      collection: add('collection'),
      coveragePct: pctOf(add('_visited'), add('_assigned')),
      productivePct: pctOf(add('_productive'), completed),
      adherencePct: pctOf(completed - add('unplanned'), add('plannedToDate')),
      target,
      achievementPct: target !== null ? pctOf(completed, target) : null,
      gap: target !== null ? Math.max(0, target - completed) : null,
      _assigned: add('_assigned'),
      _visited: add('_visited'),
      _productive: add('_productive'),
    };
  };
  const wire = ({ _assigned, _visited, _productive, ...f }: Figures) => (void _assigned, void _visited, void _productive, f);
  const closureRow = (c: Caller, x: MClosure) => {
    const per = periodOf(c.t, x.periodId)!;
    return {
      id: x.id,
      periodId: x.periodId,
      periodStart: per.startDate,
      periodEnd: per.endDate,
      periodLabel: periodLabel(per),
      status: x.status,
      closedBy: x.closedBy,
      closedByName: userName(c.tenantId, x.closedBy),
      startedAt: x.startedAt,
      finishedAt: x.finishedAt,
      durationMs: x.durationMs,
      employees: x.employees,
      pendingFlagged: x.pendingFlagged,
      carriedForward: x.carriedForward,
      plansCompleted: x.plansCompleted,
      timings: x.timings ?? { flag: 0, freeze: 0, carry: 0, plans: 0 },
      totals: x.totals,
    };
  };
  const weekOwners = (c: Caller, per: MPeriod) => [...new Set(c.t.plans.filter((p) => p.kind === 'WEEK' && p.periodId === per.id && p.ownerUserId).map((p) => p.ownerUserId!))];
  const pickWeek = (c: Caller, periodId: string | null, date: string | null, fallback: string) => {
    if (periodId) {
      const p = periodOf(c.t, periodId);
      if (!p || p.kind !== 'WEEK') throw notFound('Week');
      return p;
    }
    const d = date ? dateOf(date, 'date') : fallback;
    ensurePeriods(c.tenantId, c.t, d);
    const w = weekOf(c.t, d);
    if (!w) throw notFound('Week');
    return w;
  };
  server
    .on('GET', '/admin/planning/weeks/summary', (req) => {
      const c = need(req, 'beat_planning', 'planView', 'periodClose', 'exceptionView');
      const q = req.query;
      const per = pickWeek(c, q.get('periodId'), q.get('date'), today());
      const sets: Perm8[] = (['planView', 'periodClose', 'exceptionView'] as Perm8[]).filter((s) => has(c, s));
      const inScope = (u: string) => sets.some((s) => sees(c, s, u));
      const nodes = mockTreeNodes(c.tenantId, REPORTING_TREE);
      const nodeId = q.get('nodeId');
      const node = nodeId ? nodes.find((n) => n.id === nodeId) : nodes.find((n) => n.parentId === null);
      if (nodeId && !node) throw notFound('Node');
      const under = nodeId ? usersInSubtree(c.tenantId, nodeId) : null;
      const closure = c.t.closures.find((x) => x.periodId === per.id) ?? null;
      const all: (Figures & { userId: string; userName: string; nodeId: string | null; nodeName: string | null })[] = closure
        ? closure.summaries.map((r) => ({ ...r, plannedToDate: r.plannedToDate ?? r.planned }))
        : weekOwners(c, per).map((u) => ({
            ...figuresOf(c, per, u),
            userId: u,
            userName: userName(c.tenantId, u) ?? '',
            nodeId: nodeOfUser(c.tenantId, u),
            nodeName: mockReportingChain(c.tenantId, u)[0]?.nodeName ?? null,
          }));
      const rows = all.filter((r) => inScope(r.userId) && (!under || under.has(r.userId)) && (!q.get('userId') || r.userId === q.get('userId'))).sort((a, b) => a.userName.localeCompare(b.userName));
      const page = Math.max(1, Number(q.get('page')) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25));
      const kids = node ? nodes.filter((n) => n.parentId === node.id) : [];
      return {
        periodId: per.id,
        periodStart: per.startDate,
        periodEnd: per.endDate,
        periodLabel: periodLabel(per),
        frozen: Boolean(closure),
        closure: closure ? closureRow(c, closure) : null,
        totals: wire(sumFigures(rows)),
        nodes: kids.map((k) => {
          const us = usersInSubtree(c.tenantId, k.id);
          return { ...wire(sumFigures(rows.filter((r) => us.has(r.userId)))), nodeId: k.id, nodeName: k.name };
        }),
        employees: rows.slice((page - 1) * pageSize, page * pageSize).map((r) => wire(r)),
        total: rows.length,
        page,
        pageSize,
      };
    })
    .on('GET', '/admin/planning/week-closures', (req) => {
      const c = need(req, 'beat_planning', 'periodClose', 'planView');
      const q = req.query;
      // §11.9 (SEC8-L1): outside organization scope the figures are the caller's scope.
      const scoped = visible(c, 'periodClose') !== 'ALL' && visible(c, 'planView') !== 'ALL';
      const rows = c.t.closures
        .map((x) => ({ ...closureRow(c, x), ...(scoped ? { scoped: true } : {}) }))
        .filter((r) => (!q.get('from') || r.periodEnd >= q.get('from')!) && (!q.get('to') || r.periodStart <= q.get('to')!))
        .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/planning/weeks/close', (req) => {
      const c = need(req, 'beat_planning', 'periodClose');
      const b = body(req);
      strictKeys(b, ['periodId', 'date']);
      const per = pickWeek(c, nstr(b.periodId), nstr(b.date), addDays(today(), -7));
      if (per.endDate > today()) throw invalid('date', 'The week has not ended', 'NOT_ENDED');
      const done = c.t.closures.find((x) => x.periodId === per.id);
      if (done) throw err('CONFLICT', 'This week is already closed', 409, { reason: 'ALREADY_CLOSED', closureId: done.id });
      // the server's words and details (week-closure.service.ts, c884a66): another request holds the lock of this week
      if (weekBeingClosed) {
        weekBeingClosed = false;
        throw err('CONFLICT', 'The week is being closed', 409, { reason: 'IN_PROGRESS' });
      }
      const started = nowFn().getTime();
      const at = nowIso();
      const owners = weekOwners(c, per);
      // 1. Still-PLANNED VISIT items of the week → PENDING exceptions.
      let pendingFlagged = 0;
      for (const p of c.t.plans.filter((x) => x.kind === 'WEEK' && x.periodId === per.id && x.status !== 'CANCELLED' && x.ownerUserId))
        for (const i of itemsOf(c.t, p.id).filter((x) => x.itemType === 'VISIT' && x.customerId && x.date <= per.endDate && itemState(c.t, x) === 'PLANNED')) {
          if (c.t.exceptions.some((e) => e.itemId === i.id && e.status === 'OPEN')) continue;
          c.t.exceptions.push({
            id: uuid(),
            kind: 'PENDING',
            status: 'OPEN',
            userId: p.ownerUserId!,
            customerId: i.customerId,
            date: i.date,
            reasonCode: null,
            remark: null,
            ownerUserId: managersOf(c.tenantId, p.ownerUserId!)[0] ?? null,
            itemId: i.id,
            visitId: i.visitId,
            createdAt: at,
            version: 1,
            source: 'SYSTEM',
          });
          pendingFlagged++;
        }
      // 2. Frozen per-employee summary (week-end state).
      const summaries = owners.map((u) => ({
        ...figuresOf(c, per, u, true),
        userId: u,
        userName: userName(c.tenantId, u) ?? '',
        nodeId: nodeOfUser(c.tenantId, u),
        nodeName: mockReportingChain(c.tenantId, u)[0]?.nodeName ?? null,
      }));
      // 3. Open MISSED / PENDING / ABSENCE work of the week is carried to the same weekday + 7 days (not before today).
      let carriedForward = 0;
      for (const e of c.t.exceptions.filter(
        (x) => ['MISSED', 'PENDING', 'ABSENCE'].includes(x.kind) && x.status === 'OPEN' && !x.approvalRequestId && x.itemId && x.date >= per.startDate && x.date <= per.endDate,
      )) {
        const next = addDays(e.date, 7);
        try {
          applyAction(c, e, planAction(c, e, { action: 'CARRY_FORWARD', date: next >= today() ? next : today(), remark: 'Week closure' }));
          const last = c.t.exActions.filter((a) => a.exceptionId === e.id && a.action === 'CARRY_FORWARD').at(-1);
          if (last) last.params = { auto: true, weekClosure: true };
          carriedForward++;
        } catch {
          // stays OPEN in the exceptions centre: pending work never disappears
        }
      }
      // 4. Running weekly plans of the week → their DONE state.
      let plansCompleted = 0;
      for (const p of c.t.plans.filter((x) => x.kind === 'WEEK' && x.periodId === per.id && ['APPROVED', 'IN_PROGRESS'].includes(x.status))) {
        p.status = 'COMPLETED';
        p.version++;
        addVersion(c.t, p, 'WEEK_CLOSED', c.userId, null);
        plansCompleted++;
      }
      // 5. Period → CLOSED.
      per.status = 'CLOSED';
      per.closedAt = at;
      per.closedBy = c.userId;
      const tot = wire(sumFigures(summaries));
      const x: MClosure = {
        id: uuid(),
        periodId: per.id,
        status: 'DONE',
        closedBy: c.userId,
        startedAt: at,
        finishedAt: nowIso(),
        durationMs: Math.max(0, nowFn().getTime() - started),
        timings: { flag: 0, freeze: Math.max(0, nowFn().getTime() - started), carry: 0, plans: 0 },
        employees: owners.length,
        pendingFlagged,
        carriedForward,
        plansCompleted,
        totals: {
          planned: tot.planned,
          completed: tot.completed,
          missed: tot.missed,
          pending: tot.pending,
          carried_forward: tot.carriedForward,
          sales: tot.sales,
          collection: tot.collection,
          // §11.9 additions.
          unapprovedPlans: c.t.plans.filter((x) => x.kind === 'WEEK' && x.periodId === per.id && ['DRAFT', 'SUBMITTED', 'REJECTED'].includes(x.status)).length,
          carryKept: pendingFlagged - carriedForward > 0 ? pendingFlagged - carriedForward : 0,
          carryOverCapacity: 0,
          carryDuplicates: 0,
          visitsCancelled: 0,
        },
        summaries,
      };
      c.t.closures.push(x);
      audit(c, 'planning.week_closed', 'planning_period', per.id, null, { totals: x.totals });
      save();
      return closureRow(c, x);
    });
}
