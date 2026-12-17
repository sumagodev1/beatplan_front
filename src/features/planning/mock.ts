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
 * State per organization lives in localStorage (`mockPlanning.v1`), seeded from the Phase 7 mock (customers, beats).
 */
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { uuid } from '@/lib/utils';
import { addDays, orgDayOf } from '@/lib/time';
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { addMockImpliedGrants, authzOf, mockAppendAudit, mockOrgPolicyValues, mockUsersWithRoleKey, mockVisibleUsers } from '@/features/rbac/mock';
import { mockHierarchyState, mockReportingChain, mockSubtreeNodeIds, mockTreeNodes } from '@/features/hierarchy/mock';
import { REPORTING_TREE } from '@/features/hierarchy/schemas';
import { mockMasterCodes, mockMasterValues, setMockExternalApprovals } from '@/features/studio/mock';
import { mockOrgCoreTenant } from '@/features/orgcore/mock';
import { PERMS8, P8_IMPLIED_GRANTS, type Perm8 } from './perms';
import { inPolygon } from './geo';

const KEY = 'mockPlanning.v2';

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
interface MItem {
  id: string;
  planId: string;
  itemType: 'VISIT' | 'COMMITMENT' | 'ACTIVITY';
  /** DAY plan items: the weekly item they were copied from (§11.2). */
  sourceItemId?: string | null;
  endDate: string | null;
  metricCode: string | null;
  value: number | null;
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
  kind: 'PLAN' | 'CHANGE';
  subjectId: string;
  approverIds: string[];
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  version: number;
  ops: Record<string, unknown>;
  requesterId: string;
  createdAt: string;
  comment?: string | null;
  decidedAt?: string | null;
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
  status: 'DRAFT' | 'PENDING_APPROVAL' | 'PUBLISHED';
  approvalId: string | null;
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
  kind: 'MISSED' | 'PENDING' | 'ABSENCE' | 'PRESENT_NO_VISIT';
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
}
interface MReplan {
  id: string;
  userId: string;
  fromDate: string;
  toDate: string;
  reason: string;
  trigger: string;
  status: 'OPEN' | 'RESOLVED';
  ownerUserId: string;
  items: { itemId: string; status: 'OPEN' | 'REASSIGNED' | 'RESCHEDULED' | 'CARRIED_FORWARD' | 'CANCELLED'; newUserId: string | null; newDate: string | null }[];
  notified: string[];
  createdAt: string;
}
interface MIssue {
  id: string;
  number: string;
  title: string;
  body: string;
  typeCode: string | null;
  priorityCode: string | null;
  status: string;
  raisedBy: string;
  assigneeId: string | null;
  customerId: string | null;
  escalationLevel: number;
  dueAt: string | null;
  comments: { id: string; authorId: string; body: string; at: string; kind: string }[];
  escalations: { at: string; fromId: string | null; toId: string | null; reason: string | null; auto: boolean }[];
  createdAt: string;
  updatedAt: string;
  version: number;
}
interface MClosure {
  periodId: string;
  snapshot: unknown;
  version: number;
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
const nowIso = () => nowFn().toISOString();
const today = () => orgDayOf(nowFn());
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
const orgPlanning = (tenantId: string) => core(tenantId)?.settings.planning ?? { daysAhead: 7, lockTime: '09:00', sameDayChange: 'APPROVAL' as const };
const users = (tenantId: string) => mockTenantUsers(tenantId).filter((u) => u.status === 'ACTIVE');
const userName = (tenantId: string, id: string | null | undefined) => (id ? (mockTenantUsers(tenantId).find((u) => u.id === id)?.name ?? null) : null);
const ref = (tenantId: string, id: string | null | undefined) => (id ? { id, name: userName(tenantId, id) ?? id } : null);
const customerOf = (tenantId: string, id: string | null) => (id ? (core(tenantId)?.customers.find((c) => c.id === id && !c.deleted) ?? null) : null);
const customerRef = (tenantId: string, id: string | null) => {
  const c = customerOf(tenantId, id);
  return c ? { id: c.id, name: c.name } : id ? { id, name: id } : null;
};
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
const absentOn = (t: TPlan, userId: string, d: string) => t.replans.some((r) => r.userId === userId && r.fromDate <= d && r.toDate >= d);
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
  const nextSeq = (t: TPlan, k: string) => (t.seq[k] = (t.seq[k] ?? 0) + 1);

  /* ---------- plans ---------- */
  const itemsOf = (t: TPlan, planId: string) => t.items.filter((i) => i.planId === planId && !i.removed).sort((a, b) => a.date.localeCompare(b.date) || a.sequence - b.sequence);
  const stateDto = (key: string, map = PLAN_STATES) => ({ key, labels: map[key]?.labels ?? { en: key }, category: map[key]?.category ?? 'OPEN' });
  const periodOf = (t: TPlan, id: string) => t.periods.find((p) => p.id === id);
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
      date: i.date,
      endDate: i.endDate,
      sequence: i.sequence,
      timeFrom: i.timeFrom,
      timeTo: i.timeTo,
      purposeCode: i.purposeCode,
      priorityCode: i.priorityCode,
      expectedOutcome: i.expectedOutcome,
      taskRef: null,
      targetRef: null,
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
      actions: PLAN_MOVES.filter((m) => m.from.includes(p.status) && (!m.kinds || m.kinds.includes(p.kind)) && m.perm.some((x) => has(c, x)) && !(pend && ['approve', 'reject'].includes(m.action)))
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
      // Web extras of the mock (not in §11.1): the daily limit and blocked days for the builder calendar.
      maxVisitsPerDay: policy(c.tenantId).maxVisitsPerDay,
      allowDuplicateVisits: policy(c.tenantId).allowDuplicateVisits,
      blockedDays: blockedDaysOf(c, p),
    };
  };
  const blockedDaysOf = (c: Caller, p: MPlan) => {
    const per = periodOf(c.t, p.periodId)!;
    return datesOf(per.startDate, per.endDate).flatMap((d) => {
      const b = blockedOf(c.tenantId, d);
      if (b) return [{ date: d, ...b }];
      if (p.ownerUserId && absentOn(c.t, p.ownerUserId, d)) return [{ date: d, kind: 'ABSENCE', label: null }];
      return [];
    });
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
      const date = o.date ? dateOf(o.date, `${at}.date`) : null;
      if (!date) throw invalid(`${at}.date`, 'Required', 'REQUIRED');
      if (date < per.startDate || date > per.endDate) throw invalid(`${at}.date`, 'Outside the plan period', 'OUTSIDE_PERIOD');
      const customerId = nstr(o.customerId);
      const title = nstr(o.title);
      if (itemType === 'VISIT' && !customerId) throw invalid(`${at}.customerId`, 'Required', 'REQUIRED');
      if (itemType !== 'VISIT' && !title && !customerId) throw invalid(`${at}.title`, 'Required', 'REQUIRED');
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
        endDate: o.endDate ? dateOf(o.endDate, `${at}.endDate`) : null,
        metricCode: nstr(o.metricCode),
        value: typeof o.value === 'number' ? o.value : null,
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
      date: it.date,
      endDate: it.endDate,
      sequence: it.sequence,
      timeFrom: it.timeFrom,
      timeTo: it.timeTo,
      purposeCode: it.purposeCode,
      priorityCode: it.priorityCode,
      expectedOutcome: it.expectedOutcome,
      metricCode: it.metricCode,
      value: it.value,
      title: it.title,
      ...patch,
    };
    const [x] = parseInputs(c, p, [merged], at.replace(/\.\d+$/, ''), []);
    return { ...it, ...x, id: it.id, source: it.source, originItemId: it.originItemId, carryCount: it.carryCount, history: it.history, visitId: it.visitId, version: it.version + 1 };
  };
  /** Plan-level checks (§11.1): daily capacity and duplicate visits (policy `planning.*`). */
  const impactOf = (c: Caller, p: MPlan, items: ItemDraft[]) => {
    const pol = policy(c.tenantId);
    const visits = items.filter((i) => i.itemType === 'VISIT');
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
  const refuseIfBlocking = (imp: ReturnType<typeof impactOf>) => {
    const dup = imp.duplicates[0];
    if (dup)
      throw err('VALIDATION_FAILED', 'The same customer is planned twice on one day', 400, {
        reason: 'DUPLICATE_VISIT',
        date: dup.date,
        customerId: dup.customerId,
        policy: 'planning.allowDuplicateVisits',
      });
    const over = imp.capacity.find((x) => x.over);
    if (over)
      throw err('VALIDATION_FAILED', 'More visits than the daily capacity', 400, {
        reason: 'CAPACITY_EXCEEDED',
        date: over.date,
        planned: over.planned,
        max: over.max,
        policy: 'planning.maxVisitsPerDay',
      });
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
  const openApproval = (c: Caller | { tenantId: string; userId: string; t: TPlan }, kind: 'PLAN' | 'CHANGE', subjectId: string, ownerUserId: string): MApproval | null => {
    const approverIds = managersOf(c.tenantId, ownerUserId).filter((u) => u !== ownerUserId);
    // No approver above: no request — a plan.record.approve holder decides directly (§11.1).
    if (!approverIds.length) return null;
    const a: MApproval = { id: uuid(), kind, subjectId, approverIds, status: 'PENDING', version: 1, ops: {}, requesterId: c.userId, createdAt: nowIso() };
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
  const inboxItemOf = (c: Caller, a: MApproval) => {
    const p = a.kind === 'PLAN' ? c.t.plans.find((x) => x.id === a.subjectId) : c.t.plans.find((x) => x.id === c.t.changes.find((y) => y.id === a.subjectId)?.planId);
    const per = p ? periodOf(c.t, p.periodId) : null;
    const mine = a.status === 'PENDING' && a.approverIds.includes(c.userId) && has(c, a.kind === 'PLAN' ? 'planApprove' : 'changeApprove');
    const title = `${a.kind === 'PLAN' ? 'Plan' : 'Plan change'} · ${userName(c.tenantId, p?.ownerUserId ?? null) ?? ''} · ${per?.startDate ?? ''}`;
    return {
      id: a.id,
      title,
      entityKey: a.kind === 'PLAN' ? 'plan' : 'plan_change',
      recordId: a.subjectId,
      action: a.kind === 'PLAN' ? 'submit' : 'request',
      fromState: a.kind === 'PLAN' ? 'DRAFT' : null,
      toState: a.kind === 'PLAN' ? 'SUBMITTED' : null,
      status: a.status,
      requester: ref(c.tenantId, a.requesterId),
      ruleKey: a.kind === 'PLAN' ? (p?.kind === 'MONTH' ? 'plan_monthly_manager' : 'plan_weekly_manager') : 'plan_change_manager',
      step: { index: 0, count: 1, mode: 'ANY' as const, dueAt: null, overdue: false },
      mine: mine ? { via: 'REPORTING_LINE', delegatedFrom: null } : null,
      version: a.version,
      createdAt: a.createdAt,
      updatedAt: a.createdAt,
      entityLabels: a.kind === 'PLAN' ? L('Plan', 'योजना', 'योजना') : L('Plan change', 'योजना बदलाव', 'योजना बदल'),
    };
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
      const data = p
        ? { kind: p.kind, periodStart: periodOf(c.t, p.periodId)?.startDate, periodEnd: periodOf(c.t, p.periodId)?.endDate, ownerUserId: p.ownerUserId, nodeId: p.nodeId }
        : ch
          ? { planId: ch.planId, added: ch.add.length, removed: ch.remove.length, updated: ch.update.length, reason: ch.reason }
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
          stateKey: p?.status ?? ch?.status ?? null,
          version: p?.version ?? ch?.version ?? 1,
          formKey: item.entityKey,
          formVersion: 1,
        },
        form: { key: item.entityKey, version: 1, schema: null },
        workflow: { key: 'plan', version: 1 },
        steps: [
          {
            index: 0,
            mode: 'ANY',
            status: a.status,
            startedAt: a.createdAt,
            dueAt: null,
            decidedAt: a.decidedAt ?? null,
            approvers: a.approverIds.map((u) => ({ user: ref(c.tenantId, u), via: 'REPORTING_LINE', delegatedFrom: null, decision: null, decidedAt: null })),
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
      if (!has(c, a.kind === 'PLAN' ? 'planApprove' : 'changeApprove') || !a.approverIds.includes(c.userId))
        throw err('FORBIDDEN', 'You are not an approver of this request', 403, { reason: 'NOT_APPROVER' });
      if (a.status !== 'PENDING') throw err('CONFLICT', 'This request was already decided', 409, { reason: 'REQUEST_CLOSED' });
      if (b.version !== a.version) throw err('CONFLICT', 'The request changed. Reload and try again.', 409, { reason: 'REQUEST_CHANGED', currentVersion: a.version });
      const comment = str(b.comment) || null;
      if (action === 'REJECT' && !comment) throw err('VALIDATION_FAILED', 'Add a reason', 400, [{ path: 'comment', code: 'REQUIRED' }]);
      a.status = action === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      a.version++;
      a.comment = comment;
      a.decidedAt = nowIso();
      a.decidedBy = c.userId;
      if (a.kind === 'PLAN')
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
    // An issue raised from the field.
    if (field[0]) {
      const assignee = managersOf(tenantId, field[0].id)[0] ?? null;
      t.issues.push({
        id: uuid(),
        number: `ISS-${String(nextSeq(t, 'issue')).padStart(4, '0')}`,
        title: 'Distributor stock-out on two items',
        body: 'Two fast-moving items were out of stock at the distributor all week.',
        typeCode: 'STOCK_ISSUE',
        priorityCode: 'HIGH',
        status: 'OPEN',
        raisedBy: field[0].id,
        assigneeId: assignee,
        customerId: null,
        escalationLevel: 0,
        dueAt: new Date(nowFn().getTime() + policy(tenantId).issueSlaHours * 3_600_000).toISOString(),
        comments: [],
        escalations: [],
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
      audit(c, 'plan.created', 'plan', p.id, null, { kind, periodId: per.id, ownerUserId, nodeId });
      save();
      return planDetail(c, p);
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
        if (it.visitId) throw err('CONFLICT', 'A visit exists for this item', 409, { reason: 'ITEM_HAS_VISIT', itemId: id });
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
      if (!move.perm.some((x) => has(c, x))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: PERMS8[move.perm[0]][0] });
      if (!move.perm.some((x) => has(c, x) && sees(c, x, p.ownerUserId))) throw notFound('Plan');
      checkVersion(b, p.version);
      const comment = str(b.comment) || null;
      if (move.reasonRequired && !comment) throw invalid('comment', 'A reason is required', 'REQUIRED');
      const pend = pendingApproval(c, p);
      if (pend && ['approve', 'reject'].includes(action)) throw err('CONFLICT', 'This plan is waiting in the approvals inbox', 409, { reason: 'APPROVAL_PENDING', approvalRequestId: pend.id });
      if (['approve', 'reject'].includes(action) && p.ownerUserId === c.userId) throw err('FORBIDDEN', 'You cannot approve your own plan', 403, { reason: 'SELF_APPROVAL_FORBIDDEN' });
      if (action === 'approve' || action === 'reject') {
        decidePlan(c, p, action === 'approve', comment);
        save();
        return planDetail(c, p);
      }
      if (action === 'submit') {
        if (!itemsOf(c.t, p.id).length) throw err('CONFLICT', 'An empty plan cannot be submitted', 409, { reason: 'PLAN_EMPTY' });
        refuseIfBlocking(impactOf(c, p, itemsOf(c.t, p.id)));
        p.approvalId = openApproval(c, 'PLAN', p.id, p.ownerUserId ?? c.userId)?.id ?? null;
        p.submittedAt = nowIso();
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
      const items = itemsOf(c.t, p.id);
      const cap = policy(c.tenantId).maxVisitsPerDay;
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
      return { planId: p.id, ok: !days.some((d) => d.overCapacity) && !duplicates.length && !inactiveCustomers.length, days, capacity, duplicates, nonWorkingConflicts, inactiveCustomers };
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
      strictKeys(b, ['version', 'reason', 'add', 'remove', 'update']);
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
        if (!sees(c, 'planPublish', p.ownerUserId) || pendingApproval(c, p)) continue;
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
        (x) => x.createdAt.slice(0, 10) >= per.startDate && x.createdAt.slice(0, 10) <= per.endDate && x.verificationStatus !== 'REJECTED' && x.verificationStatus !== 'PENDING_VERIFICATION',
      ).length;
    else if (typeCode === 'COVERAGE') {
      const n = assigned.length;
      planned = n ? round2((new Set(its.map((i) => i.customerId)).size / n) * 100) : 0;
      actual = n ? round2((new Set(done.map((v) => v.customerId)).size / n) * 100) : 0;
    }
    return {
      target,
      planned: planned === null ? null : round2(planned),
      actual: round2(actual),
      gap: target === null ? null : round2(target - actual),
      achievementPct: target ? round2((actual / target) * 100) : null,
    };
  };
  const achievementOf = (c: Caller, per: MPeriod, typeCode: string, people: Set<string>, target: number | null) => ({
    typeCode,
    type: typeOf(c.tenantId, typeCode)!,
    ...kpiOf(c, per, typeCode, people, target),
  });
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
  const targetRow = (c: Caller, x: MTarget) => {
    const per = periodOf(c.t, x.periodId)!;
    const first = liveAllocs(c, x.id).filter((a) => a.parentAllocationId === null);
    const allocated = round2(first.reduce((s, a) => s + a.value, 0));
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
      value: x.value,
      allocated,
      remaining: isSum(c.tenantId, x) ? round2(x.value - allocated) : null,
      status: x.status,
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
    return {
      ...targetRow(c, x),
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
      achievement: achievementOf(c, per, x.typeCode, usersInSubtree(c.tenantId, x.nodeId), x.value),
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
      if (q.get('periodId')) per = periodOf(c.t, q.get('periodId')!);
      else {
        const d = q.get('date') ?? today();
        ensurePeriods(c.tenantId, c.t, d);
        per = c.t.periods.find((p) => p.kind === (q.get('periodKind') ?? 'MONTH') && p.startDate <= d && p.endDate >= d);
      }
      if (!per) throw notFound('Period');
      const userId = q.get('userId');
      const nodeId = userId ? null : (q.get('nodeId') ?? rootNode(c.tenantId));
      if (userId && !sees(c, 'targetView', userId)) throw notFound('Person');
      const nodes = myNodes(c, 'targetView');
      if (nodeId && nodes !== 'ALL' && !nodes.has(nodeId)) throw notFound('Node');
      const people = userId ? new Set([userId]) : nodeId ? usersInSubtree(c.tenantId, nodeId) : new Set<string>();
      const items = c.t.targets
        .filter((x) => x.periodId === per!.id)
        .flatMap((x) => {
          if (nodeId && x.nodeId === nodeId) return [achievementOf(c, per!, x.typeCode, people, x.value)];
          const share = liveAllocs(c, x.id).find((a) => (userId ? a.userId === userId : a.nodeId === nodeId));
          return share ? [achievementOf(c, per!, x.typeCode, people, share.value)] : [];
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
      };
    })
    .on('GET', '/admin/kpi-definitions', (req) => {
      need(req, 'targets', 'targetView', 'targetEdit');
      return [];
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
      if (x.status === 'PENDING_APPROVAL') throw err('CONFLICT', 'Waiting for approval', 409, { reason: 'APPROVAL_PENDING' });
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
      const allowed = x.status === 'DRAFT' ? ['publish'] : x.status === 'PUBLISHED' ? ['unpublish'] : [];
      if (!allowed.includes(action)) throw err('CONFLICT', 'Not possible from this status', 409, { reason: 'INVALID_TRANSITION', from: x.status, action, allowed });
      if (action === 'publish') {
        x.status = 'PUBLISHED';
        x.publishedAt = nowIso();
        tHist(c, x, 'PUBLISHED', null, null, nstr(b.comment));
      } else {
        x.status = 'DRAFT';
        x.publishedAt = null;
        tHist(c, x, 'UNPUBLISHED', null, null, nstr(b.comment));
      }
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
    at: r.at,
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
      pendingAction: null,
      approvalRequestId: e.approvalRequestId ?? null,
      lastAction: last?.action ?? null,
      version: e.version,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt ?? e.createdAt,
    };
  };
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
  });
  /** In scope: the employee in my data scope, or the exception owned by me (404 otherwise). */
  const findEx = (c: Caller, id: string, s: Perm8 = 'exceptionView') => {
    const e = c.t.exceptions.find((x) => x.id === id);
    if (!e || (!sees(c, s, e.userId) && e.ownerUserId !== c.userId)) throw notFound('Exception');
    return e;
  };
  const MOVES = ['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD'];
  /** Checks an action's inputs and works out its effect (capacity / duplicate refused when applied). */
  const planAction = (c: Caller, e: MException, b: Record<string, unknown>) => {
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
      if (!u || !sees(c, 'exceptionAction', userId)) throw notFound('User');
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
      const plan = weeklyPlanFor(c, x.userId, x.date);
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
    if (x.willAutoEscalate) escalate(c, e, managersOf(c.tenantId, e.ownerUserId ?? e.userId)[0] ?? null, at, 'CARRY_FORWARD_LIMIT', { auto: true }, null);
    e.version++;
    e.updatedAt = at;
    return newItemId;
  };
  const EX_KINDS = ['MISSED', 'PENDING', 'ABSENCE', 'PRESENT_NO_VISIT'];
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
        .filter((r) => !q.get('from') || r.originalDate >= q.get('from')!)
        .filter((r) => !q.get('to') || r.originalDate <= q.get('to')!)
        .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    });

  /* ================= §5.4 absence replanning ================= */
  const replanItems = (c: Caller, userId: string, from: string, to: string) =>
    c.t.items.filter((i) => {
      if (i.removed || i.date < from || i.date > to || !i.customerId) return false;
      const p = c.t.plans.find((x) => x.id === i.planId);
      if (p?.ownerUserId !== userId || p.kind !== 'WEEK') return false;
      const v = visitOf(c.t, i.visitId);
      return !v || v.status === 'OPEN';
    });
  const teammates = (c: Caller, userId: string) => {
    const node = nodeOfUser(c.tenantId, userId);
    const parent = node ? mockTreeNodes(c.tenantId, REPORTING_TREE).find((n) => n.id === node)?.parentId : null;
    const team = parent ? usersInSubtree(c.tenantId, parent) : new Set<string>();
    const vis = visible(c, 'replanManage');
    const pool = fieldUsers(c.tenantId).filter((u) => u.id !== userId && (vis === 'ALL' || vis.has(u.id)));
    const close = pool.filter((u) => team.has(u.id));
    return (close.length ? close : pool).slice(0, 12);
  };
  const plannedOn = (c: Caller, userId: string, d: string) => {
    const week = weekOf(c.t, d);
    const plan = week ? c.t.plans.find((p) => p.kind === 'WEEK' && p.ownerUserId === userId && p.periodId === week.id) : undefined;
    return plan ? itemsOf(c.t, plan.id).filter((i) => i.date === d).length : 0;
  };
  const replanDto = (c: Caller, r: MReplan) => {
    const cap = policy(c.tenantId).maxVisitsPerDay;
    const mates = teammates(c, r.userId);
    const days = datesOf(r.fromDate, r.toDate);
    const c7 = core(c.tenantId);
    const items = r.items.map((x) => {
      const it = c.t.items.find((i) => i.id === x.itemId)!;
      return {
        itemId: x.itemId,
        customer: customerRef(c.tenantId, it.customerId),
        date: it.date,
        beatName: it.beatId ? (c7?.beats.find((b) => b.id === it.beatId)?.name ?? null) : null,
        priorityCode: it.priorityCode,
        status: x.status,
        newUser: ref(c.tenantId, x.newUserId),
        newDate: x.newDate,
      };
    });
    const load = new Map(mates.map((u) => [u.id, new Map(days.map((d) => [d, plannedOn(c, u.id, d)]))]));
    const suggestions = r.items
      .filter((x) => x.status === 'OPEN')
      .map((x) => {
        const it = c.t.items.find((i) => i.id === x.itemId)!;
        // Same beat first, then the teammate with the most room that day.
        const sameBeat = it.beatId ? mates.find((u) => (c7?.beatAssignments ?? []).some((a) => a.beatId === it.beatId && a.kind === 'USER' && a.targetId === u.id)) : undefined;
        const free = [...mates].filter((u) => !absentOn(c.t, u.id, it.date)).sort((a, b) => (load.get(a.id)?.get(it.date) ?? 0) - (load.get(b.id)?.get(it.date) ?? 0))[0];
        const pick =
          sameBeat && (load.get(sameBeat.id)?.get(it.date) ?? 0) < cap
            ? { u: sameBeat, why: 'SAME_BEAT' }
            : free && (load.get(free.id)?.get(it.date) ?? 0) < cap
              ? { u: free, why: 'MOST_CAPACITY' }
              : null;
        if (pick) {
          const m = load.get(pick.u.id);
          m?.set(it.date, (m.get(it.date) ?? 0) + 1);
          return { itemId: x.itemId, action: 'REASSIGN' as const, user: ref(c.tenantId, pick.u.id), date: it.date >= today() ? it.date : today(), why: pick.why };
        }
        return { itemId: x.itemId, action: 'CARRY_FORWARD' as const, user: ref(c.tenantId, r.userId), date: addDays(it.date, 7), why: 'NO_CAPACITY' };
      });
    return {
      id: r.id,
      user: ref(c.tenantId, r.userId)!,
      fromDate: r.fromDate,
      toDate: r.toDate,
      reason: r.reason,
      trigger: r.trigger,
      status: r.status,
      owner: ref(c.tenantId, r.ownerUserId),
      affectedCount: r.items.length,
      openCount: r.items.filter((x) => x.status === 'OPEN').length,
      createdAt: r.createdAt,
      items,
      availability: mates.map((u) => ({
        user: ref(c.tenantId, u.id)!,
        days: days.map((d) => ({ date: d, planned: plannedOn(c, u.id, d), capacity: cap, available: !absentOn(c.t, u.id, d) && !blockedOf(c.tenantId, d) })),
      })),
      suggestions,
      notified: r.notified.map((u) => ref(c.tenantId, u)!),
    };
  };
  const findReplan = (c: Caller, id: string) => {
    const r = c.t.replans.find((x) => x.id === id);
    if (!r || !sees(c, 'replanManage', r.userId)) throw notFound('Replanning event');
    return r;
  };
  server
    .on('GET', '/admin/replanning-events', (req) => {
      const c = need(req, 'beat_planning', 'replanManage');
      const status = req.query.get('status');
      const rows = c.t.replans
        .filter((r) => sees(c, 'replanManage', r.userId) && (!status || r.status === status))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => {
          const d = replanDto(c, r);
          return {
            id: d.id,
            user: d.user,
            fromDate: d.fromDate,
            toDate: d.toDate,
            reason: d.reason,
            trigger: d.trigger,
            status: d.status,
            owner: d.owner,
            affectedCount: d.affectedCount,
            openCount: d.openCount,
            createdAt: d.createdAt,
          };
        });
      return mockPage(rows, Math.max(1, Number(req.query.get('page')) || 1), Math.min(100, Math.max(1, Number(req.query.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/replanning-events', (req) => {
      const c = need(req, 'beat_planning', 'replanManage');
      const b = body(req);
      strictKeys(b, ['userId', 'fromDate', 'toDate', 'reason']);
      const userId = str(b.userId);
      if (!userId || !mockTenantUsers(c.tenantId).some((u) => u.id === userId)) throw invalid('userId', 'Unknown person');
      if (!sees(c, 'replanManage', userId)) throw err('FORBIDDEN', 'This person is outside your data scope', 403, { reason: 'OUT_OF_SCOPE' });
      const fromDate = dateOf(b.fromDate, 'fromDate');
      const toDate = dateOf(b.toDate, 'toDate');
      if (toDate < fromDate) throw invalid('toDate', 'On or after the first day');
      if (datesOf(fromDate, toDate).length > 31 || addDays(fromDate, 31) <= toDate) throw invalid('toDate', 'At most 31 days');
      if (toDate < today()) throw invalid('toDate', 'The absence has already ended', 'DATE_IN_PAST');
      if (c.t.replans.some((r) => r.userId === userId && r.fromDate <= toDate && r.toDate >= fromDate))
        throw err('CONFLICT', 'This person is already marked absent in these days', 409, { reason: 'OVERLAPPING_ABSENCE' });
      const reason = reasonOf(b);
      ensurePeriods(c.tenantId, c.t, toDate);
      const affected = replanItems(c, userId, fromDate, toDate);
      const r: MReplan = {
        id: uuid(),
        userId,
        fromDate,
        toDate,
        reason,
        trigger: 'MANAGER_MARKED_ABSENT',
        status: affected.length ? 'OPEN' : 'RESOLVED',
        ownerUserId: c.userId,
        items: affected.map((i) => ({ itemId: i.id, status: 'OPEN', newUserId: null, newDate: null })),
        notified: [userId],
        createdAt: nowIso(),
      };
      c.t.replans.push(r);
      for (const d of [...new Set(affected.map((i) => i.date))])
        c.t.exceptions.push({
          id: uuid(),
          kind: 'ABSENCE',
          status: 'ACTIONED',
          userId,
          customerId: null,
          date: d,
          reasonCode: null,
          remark: reason,
          ownerUserId: c.userId,
          itemId: null,
          visitId: null,
          createdAt: nowIso(),
          version: 1,
          source: 'USER',
          replanningEventId: r.id,
        });
      audit(c, 'replan.created', 'replanning_event', r.id, reason, { userId, fromDate, toDate, affected: affected.length });
      save();
      return replanDto(c, r);
    })
    .on('GET', '/admin/replanning-events/:id', (req) => {
      const c = need(req, 'beat_planning', 'replanManage');
      return replanDto(c, findReplan(c, req.params.id));
    })
    .on('POST', '/admin/replanning-events/:id/actions', (req) => {
      const c = need(req, 'beat_planning', 'replanManage');
      const r = findReplan(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['items', 'reason']);
      const reason = reasonOf(b);
      const list = Array.isArray(b.items) ? (b.items as Record<string, unknown>[]) : [];
      if (!list.length || list.length > 500) throw invalid('items', '1–500 items');
      // Validate everything first (all-or-nothing per request).
      const plans = list.map((x, i) => {
        const row = r.items.find((y) => y.itemId === str(x?.itemId));
        if (!row) throw invalid(`items.${i}.itemId`, 'Not an affected item');
        if (row.status !== 'OPEN') throw err('CONFLICT', 'This item was already replanned', 409, { reason: 'ALREADY_REPLANNED', itemId: row.itemId });
        const action = str(x?.action);
        if (!['REASSIGN', 'RESCHEDULE', 'CARRY_FORWARD', 'CANCEL'].includes(action)) throw invalid(`items.${i}.action`, 'Invalid option');
        const it = c.t.items.find((y) => y.id === row.itemId)!;
        let date = x?.date ? dateOf(x.date, `items.${i}.date`) : null;
        const userId = action === 'REASSIGN' ? nstr(x?.userId) : r.userId;
        if (action === 'REASSIGN') {
          if (!userId) throw invalid(`items.${i}.userId`, 'Required');
          if (userId === r.userId) throw invalid(`items.${i}.userId`, 'Pick someone else');
          if (!sees(c, 'replanManage', userId)) throw err('FORBIDDEN', 'This person is outside your data scope', 403, { reason: 'OUT_OF_SCOPE' });
          if (absentOn(c.t, userId, date ?? it.date)) throw err('CONFLICT', 'This person is absent that day', 409, { reason: 'ASSIGNEE_ABSENT', itemId: row.itemId });
          date ??= it.date >= today() ? it.date : today();
        }
        if ((action === 'RESCHEDULE' || action === 'CARRY_FORWARD') && !date) throw invalid(`items.${i}.date`, 'Required');
        if (date && date < today()) throw invalid(`items.${i}.date`, 'Today or later', 'DATE_IN_PAST');
        if (action === 'RESCHEDULE' && date && date >= r.fromDate && date <= r.toDate) throw invalid(`items.${i}.date`, 'A day outside the absence', 'DURING_ABSENCE');
        return { row, it, action, date, userId };
      });
      for (const x of plans) {
        // A pending exception on the item, actioned like the exceptions centre does (history + chain).
        let e = c.t.exceptions.find((y) => y.itemId === x.it.id && y.status === 'OPEN');
        if (!e) {
          e = {
            id: uuid(),
            kind: 'PENDING',
            status: 'OPEN',
            userId: r.userId,
            customerId: x.it.customerId,
            date: x.it.date,
            reasonCode: null,
            remark: r.reason,
            ownerUserId: c.userId,
            itemId: x.it.id,
            visitId: x.it.visitId,
            createdAt: nowIso(),
            version: 1,
            source: 'SYSTEM',
            replanningEventId: r.id,
          };
          c.t.exceptions.push(e);
        }
        const pa = planAction(c, e, { action: x.action, date: x.date, userId: x.action === 'REASSIGN' ? x.userId : null, reason: x.action === 'CANCEL' ? reason : null });
        applyAction(c, e, pa);
        // The absent person's own visit is no longer theirs to make.
        const v = visitOf(c.t, x.it.visitId);
        if (v && v.status === 'OPEN') v.status = 'CANCELLED';
        x.row.status = x.action === 'REASSIGN' ? 'REASSIGNED' : x.action === 'RESCHEDULE' ? 'RESCHEDULED' : x.action === 'CARRY_FORWARD' ? 'CARRIED_FORWARD' : 'CANCELLED';
        x.row.newUserId = pa.userId;
        x.row.newDate = pa.date;
        if (pa.userId && !r.notified.includes(pa.userId)) r.notified.push(pa.userId);
      }
      if (r.items.every((y) => y.status !== 'OPEN')) r.status = 'RESOLVED';
      audit(c, 'replan.actioned', 'replanning_event', r.id, reason, { items: plans.length });
      save();
      return replanDto(c, r);
    });

  /* ================= §5.5 issues ================= */
  const issueRow = (c: Caller, x: MIssue) => ({
    id: x.id,
    number: x.number,
    title: x.title,
    typeCode: x.typeCode,
    priorityCode: x.priorityCode,
    status: stateDto(x.status, ISSUE_STATES),
    raisedBy: ref(c.tenantId, x.raisedBy)!,
    assignee: ref(c.tenantId, x.assigneeId),
    customer: customerRef(c.tenantId, x.customerId),
    escalationLevel: x.escalationLevel,
    dueAt: x.dueAt,
    overdue: Boolean(x.dueAt && x.dueAt < nowIso() && ISSUE_STATES[x.status]?.category !== 'DONE'),
    commentCount: x.comments.length,
    createdAt: x.createdAt,
    updatedAt: x.updatedAt,
    version: x.version,
  });
  const issueDetail = (c: Caller, x: MIssue) => ({
    ...issueRow(c, x),
    body: x.body,
    comments: x.comments.map((m) => ({ id: m.id, author: ref(c.tenantId, m.authorId)!, body: m.body, at: m.at, kind: m.kind })),
    escalations: x.escalations.map((e) => ({ at: e.at, from: ref(c.tenantId, e.fromId), to: ref(c.tenantId, e.toId), reason: e.reason, auto: e.auto })),
    actions: ISSUE_MOVES.filter(
      (m) =>
        m.from.includes(x.status) &&
        (m.who === 'ANY' ? x.assigneeId === c.userId || x.raisedBy === c.userId : m.who === 'ASSIGNEE' ? x.assigneeId === c.userId && has(c, 'issueRespond') : x.raisedBy === c.userId),
    ).map((m) => ({ action: m.action, labels: m.labels, toState: m.to, commentRequired: Boolean(m.commentRequired) })),
  });
  const canSeeIssue = (c: Caller, x: MIssue) => x.raisedBy === c.userId || x.assigneeId === c.userId || (has(c, 'issueView') && sees(c, 'issueView', x.raisedBy));
  const findIssue = (c: Caller, id: string) => {
    const x = c.t.issues.find((y) => y.id === id);
    if (!x || !canSeeIssue(c, x)) throw notFound('Issue');
    return x;
  };
  server
    .on('GET', '/admin/issues', (req) => {
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate');
      const q = req.query;
      const box = q.get('box') ?? 'all';
      if (!['mine', 'raised', 'all'].includes(box)) throw invalid('box', 'Invalid option');
      const status = q.get('status');
      const text = (q.get('q') ?? '').toLowerCase();
      const rows = c.t.issues
        .filter((x) => canSeeIssue(c, x))
        .filter((x) => box === 'all' || (box === 'mine' ? x.assigneeId === c.userId : x.raisedBy === c.userId))
        .filter((x) => !status || x.status === status)
        .map((x) => issueRow(c, x))
        .filter((x) => q.get('overdue') !== 'true' || x.overdue)
        .filter((x) => !text || `${x.number} ${x.title}`.toLowerCase().includes(text))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return mockPage(rows, Math.max(1, Number(q.get('page')) || 1), Math.min(100, Math.max(1, Number(q.get('pageSize')) || 25)));
    })
    .on('POST', '/admin/issues', (req) => {
      const c = need(req, 'beat_planning', 'issueCreate');
      const b = body(req);
      strictKeys(b, ['title', 'body', 'typeCode', 'priorityCode', 'customerId', 'assigneeUserId']);
      const title = str(b.title);
      if (!title || title.length > 200) throw invalid('title', '1–200 characters');
      const text = str(b.body);
      if (!text || text.length > 4000) throw invalid('body', '1–4000 characters');
      const typeCode = nstr(b.typeCode);
      if (typeCode && !mockMasterCodes(c.tenantId, 'issue_type').has(typeCode)) throw invalid('typeCode', 'Unknown code', 'UNKNOWN_MASTER_CODE');
      const priorityCode = nstr(b.priorityCode);
      if (priorityCode && !mockMasterCodes(c.tenantId, 'priority').has(priorityCode)) throw invalid('priorityCode', 'Unknown code', 'UNKNOWN_MASTER_CODE');
      const customerId = nstr(b.customerId);
      if (customerId && !customerOf(c.tenantId, customerId)) throw invalid('customerId', 'Unknown customer');
      // Down the tree: someone in my scope; default: up one level (back traversal).
      const down = nstr(b.assigneeUserId);
      if (down && (down === c.userId || !sees(c, 'issueView', down) || !has(c, 'issueRespond')))
        throw err('FORBIDDEN', 'You can only send issues to people below you', 403, { reason: 'OUT_OF_SCOPE' });
      const assigneeId = down ?? managersOf(c.tenantId, c.userId)[0] ?? null;
      if (!assigneeId) throw err('CONFLICT', 'There is nobody to send this issue to', 409, { reason: 'NO_ASSIGNEE' });
      const at = nowIso();
      const x: MIssue = {
        id: uuid(),
        number: `ISS-${String(nextSeq(c.t, 'issue')).padStart(4, '0')}`,
        title,
        body: text,
        typeCode,
        priorityCode,
        status: 'OPEN',
        raisedBy: c.userId,
        assigneeId,
        customerId,
        escalationLevel: 0,
        dueAt: new Date(nowFn().getTime() + policy(c.tenantId).issueSlaHours * 3_600_000).toISOString(),
        comments: [],
        escalations: [],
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
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate');
      return issueDetail(c, findIssue(c, req.params.id));
    })
    .on('POST', '/admin/issues/:id/comments', (req) => {
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate', 'issueRespond');
      const x = findIssue(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['body']);
      const text = str(b.body);
      if (!text || text.length > 4000) throw invalid('body', '1–4000 characters');
      if (ISSUE_STATES[x.status]?.category === 'DONE' && x.status === 'CLOSED') throw err('CONFLICT', 'This issue is closed', 409, { reason: 'ISSUE_CLOSED' });
      if (x.raisedBy !== c.userId && x.assigneeId !== c.userId && !has(c, 'issueRespond')) throw err('FORBIDDEN', 'You may not reply to this issue', 403, { permission: PERMS8.issueRespond[0] });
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
      const d = issueDetail(c, x);
      const m = d.actions.find((a) => a.action === str(b.action));
      if (!m) throw err('INVALID_TRANSITION', 'This action is not available', 409, { reason: 'INVALID_TRANSITION', status: x.status });
      const comment = str(b.comment);
      if (m.commentRequired && !comment) throw invalid('comment', 'A comment is required');
      x.status = m.toState;
      if (comment) x.comments.push({ id: uuid(), authorId: c.userId, body: comment, at: nowIso(), kind: `STATUS:${m.toState}` });
      x.updatedAt = nowIso();
      x.version++;
      audit(c, `issue.${m.action}`, 'issue', x.id, comment || null, { status: x.status });
      save();
      return issueDetail(c, x);
    })
    .on('POST', '/admin/issues/:id/escalate', (req) => {
      const c = need(req, 'beat_planning', 'issueView', 'issueCreate', 'issueRespond');
      const x = findIssue(c, req.params.id);
      const b = body(req);
      strictKeys(b, ['reason', 'version']);
      checkVersion(b, x.version);
      const reason = reasonOf(b);
      if (ISSUE_STATES[x.status]?.category === 'DONE') throw err('CONFLICT', 'This issue is already resolved', 409, { reason: 'ISSUE_DONE' });
      if (x.assigneeId !== c.userId && x.raisedBy !== c.userId) throw err('FORBIDDEN', 'Only the person handling or raising it may escalate', 403, { reason: 'NOT_PARTICIPANT' });
      const to = managersOf(c.tenantId, x.assigneeId ?? c.userId)[0] ?? null;
      if (!to || to === x.assigneeId) throw err('CONFLICT', 'There is nobody above to escalate to', 409, { reason: 'NO_ESCALATION_TARGET' });
      x.escalations.push({ at: nowIso(), fromId: x.assigneeId, toId: to, reason, auto: false });
      x.assigneeId = to;
      x.escalationLevel++;
      x.dueAt = new Date(nowFn().getTime() + policy(c.tenantId).issueSlaHours * 3_600_000).toISOString();
      x.updatedAt = nowIso();
      x.version++;
      audit(c, 'issue.escalated', 'issue', x.id, reason, { to });
      save();
      return issueDetail(c, x);
    });

  /* ================= §6 week closure ================= */
  const closureOf = (c: Caller, per: MPeriod, nodeId: string | null) => {
    const vis = visible(c, 'planView');
    const nodeUsers = nodeId ? usersInSubtree(c.tenantId, nodeId) : null;
    const owners = [...new Set(c.t.plans.filter((p) => p.kind === 'WEEK' && p.periodId === per.id && p.ownerUserId).map((p) => p.ownerUserId!))].filter(
      (u) => (vis === 'ALL' || vis.has(u)) && (!nodeUsers || nodeUsers.has(u)),
    );
    const line = (userIds: string[], userId: string | null) => {
      const ids = new Set(userIds);
      const plans = c.t.plans.filter((p) => p.kind === 'WEEK' && p.periodId === per.id && p.ownerUserId && ids.has(p.ownerUserId));
      const its = plans.flatMap((p) => itemsOf(c.t, p.id)).filter((i) => i.customerId);
      const vs = c.t.visits.filter((v) => ids.has(v.userId) && v.date >= per.startDate && v.date <= per.endDate);
      const completed = vs.filter((v) => v.status === 'COMPLETED');
      const missed = vs.filter((v) => v.status === 'MISSED').length;
      const pending =
        c.t.exceptions.filter((e) => e.kind === 'PENDING' && ids.has(e.userId) && e.date >= per.startDate && e.date <= per.endDate).length +
        vs.filter((v) => v.status === 'OPEN' && v.date >= today()).length;
      const carried = c.t.carries.filter((r) => r.decision === 'CARRY_FORWARD' && ids.has(r.originalUserId) && r.originalDate >= per.startDate && r.originalDate <= per.endDate).length;
      const assigned = (core(c.tenantId)?.customers ?? []).filter((x) => !x.deleted && x.assignedUserId && ids.has(x.assignedUserId)).length;
      const visited = new Set(completed.map((v) => v.customerId)).size;
      const planned = its.length;
      const nodeName = userId ? (mockReportingChain(c.tenantId, userId)[0]?.nodeName ?? null) : null;
      return {
        user: ref(c.tenantId, userId),
        nodeId: userId ? nodeOfUser(c.tenantId, userId) : nodeId,
        nodeName,
        planned,
        completed: completed.length,
        missed,
        pending,
        carriedForward: carried,
        sales: completed.reduce((s, v) => s + v.orderValue, 0),
        collection: completed.reduce((s, v) => s + v.collection, 0),
        coveragePct: assigned ? round2((visited / assigned) * 100) : null,
        productivePct: completed.length ? round2((completed.filter((v) => v.productive).length / completed.length) * 100) : null,
        achievementPct: planned ? round2((completed.length / planned) * 100) : null,
        gap: Math.max(0, planned - completed.length),
      };
    };
    const rows = owners.map((u) => line([u], u)).sort((a, b) => (a.user?.name ?? '').localeCompare(b.user?.name ?? ''));
    const next = weekOf(c.t, addDays(per.endDate, 1));
    const nextItems = next
      ? c.t.items.filter((i) => !i.removed && i.date >= next.startDate && i.date <= next.endDate && owners.includes(c.t.plans.find((p) => p.id === i.planId)?.ownerUserId ?? ''))
      : [];
    return {
      rows,
      totals: line(owners, null),
      nextWeekInput: { carriedForward: nextItems.filter((i) => i.source === 'CARRY_FORWARD').length, pending: nextItems.filter((i) => i.source === 'PENDING' || i.source === 'RESCHEDULED').length },
    };
  };
  const weekPeriod = (c: Caller, id: string) => {
    const p = periodOf(c.t, id);
    if (!p || p.kind !== 'WEEK') throw notFound('Week');
    return p;
  };
  server
    .on('GET', '/admin/week-closures/:periodId', (req) => {
      const c = need(req, 'beat_planning', 'planView', 'periodClose');
      const per = weekPeriod(c, req.params.periodId);
      const frozen = c.t.closures.find((x) => x.periodId === per.id);
      const currency = core(c.tenantId)?.settings.currency ?? 'INR';
      const nodeId = req.query.get('nodeId');
      // A closed week answers its frozen snapshot (unfiltered by node; the snapshot is the whole scope at closure).
      if (frozen && !nodeId)
        return { period: periodDto(c.tenantId, per), frozen: true, closedByName: userName(c.tenantId, per.closedBy), currency, ...(frozen.snapshot as object), version: frozen.version };
      return { period: periodDto(c.tenantId, per), frozen: Boolean(frozen), closedByName: userName(c.tenantId, per.closedBy), currency, ...closureOf(c, per, nodeId), version: frozen?.version ?? 0 };
    })
    .on('POST', '/admin/week-closures/:periodId/close', (req) => {
      const c = need(req, 'beat_planning', 'periodClose');
      const per = weekPeriod(c, req.params.periodId);
      const b = body(req);
      strictKeys(b, ['version', 'reason']);
      checkVersion(b, 0);
      const reason = reasonOf(b);
      if (per.status === 'CLOSED') throw err('CONFLICT', 'This week is already closed', 409, { reason: 'ALREADY_CLOSED' });
      if (per.endDate >= today()) throw err('CONFLICT', 'The week has not ended yet', 409, { reason: 'PERIOD_NOT_ENDED', endDate: per.endDate });
      // Still-open visits become pending; next week's plans get the pending + carried items with their history (§6 / P.2 step 8).
      sweep(c.tenantId, c.t);
      const next = weekOf(c.t, addDays(per.endDate, 1)) ?? (ensurePeriods(c.tenantId, c.t, addDays(per.endDate, 1)), weekOf(c.t, addDays(per.endDate, 1)))!;
      const from = next.startDate >= today() ? next.startDate : today();
      for (const e of c.t.exceptions.filter((x) => x.kind === 'PENDING' && x.status === 'OPEN' && x.date >= per.startDate && x.date <= per.endDate)) {
        // The first working day from next week's start where the person does not already visit the customer.
        const day = datesOf(from, addDays(from, 13)).find((d) => !blockedOf(c.tenantId, d) && !absentOn(c.t, e.userId, d) && !planAction(c, e, { action: 'RESCHEDULE', date: d }).duplicate);
        if (!day) continue; // stays OPEN in the exceptions centre: pending work never disappears
        applyAction(c, e, planAction(c, e, { action: 'RESCHEDULE', date: day }));
      }
      for (const p of c.t.plans.filter((x) => x.kind === 'WEEK' && x.periodId === per.id && ['APPROVED', 'IN_PROGRESS'].includes(x.status))) {
        p.status = 'COMPLETED';
        p.version++;
        addVersion(c.t, p, 'COMPLETED', c.userId, reason);
      }
      per.status = 'CLOSED';
      per.closedAt = nowIso();
      per.closedBy = c.userId;
      const snap = closureOf(c, per, null);
      c.t.closures.push({ periodId: per.id, snapshot: snap, version: 1 });
      audit(c, 'period.closed', 'planning_period', per.id, reason, { totals: snap.totals });
      save();
      return { period: periodDto(c.tenantId, per), frozen: true, closedByName: userName(c.tenantId, per.closedBy), currency: core(c.tenantId)?.settings.currency ?? 'INR', ...snap, version: 1 };
    });
}
