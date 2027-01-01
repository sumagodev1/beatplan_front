/**
 * In-browser mock of the Phase 6 contract (PHASE6_CONTRACT.md §1–§5) for VITE_API_MODE=mock: masters and terminology,
 * studio definitions with draft → publish → immutable versions (entities, forms, workflows, approval rules, custom
 * fields), entity records with the form engine's validation, unique keys, scope, workflow transitions (permission,
 * guard, evidence, approval binding), relations, CSV import / export, and the approval engine (rule matching by
 * priority, routing by back traversal / role at ancestor / named users, ANY / ALL steps, SLA, delegation, fallback to
 * the Org Admin, self-approval policy, idempotent actions and bulk approve).
 *
 * Server rules mirrored here (a permissive mock hides bugs): every write needs its permission (RBAC mock grants, the
 * channel of the key) and the module; definition writes carry `version` (409 CONFLICT VERSION_CONFLICT) and publish
 * needs a reason; JSONLogic outside the subset is refused at save (400 UNSUPPORTED_OPERATOR with the path); in-flight
 * records keep the version they started on; publishing bumps the organization's config version.
 *
 * State per organization is kept in localStorage (`mockStudio`); defaults (D.2 masters, terminology, F.3.3 workflows)
 * are seeded on first use; a sample organization's terminology overrides come from its sample workspace.
 */
import { ApiError, mockCursorPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace } from '@/store/workspaces';
import { uuid } from '@/lib/utils';
import { orgDayOf } from '@/lib/time';
import { mockApprovalLevels, mockEnabledModules, mockLimit, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockAppendAudit, mockLiveRoles, mockRolesOf, mockSetGeneratedPermissions, setMockEntityNavSource, mockUsersWithRoleKey, mockVisibleUsers } from '@/features/rbac/mock';
import { mockReportingChain } from '@/features/hierarchy/mock';
import { SEED_PERMISSIONS } from '@/features/rbac/seed';
import type { SeedPermission } from '@/features/rbac/seed';
import { applyLogic, buildContextData, checkLogic, checkSchema, clean, defaults, evaluate, fieldIndex, migrate, optionSource, readOnlyViolations, referencedKeys, testLogic, uniqueFields, validate, walkFields, type FormSchema } from '@/features/forms/engine';

type Values = Record<string, unknown>;
import { csvObjects, toCsv } from './csv';
import { wordOf } from '@/lib/terminology';
import { MASTER_SEED, TERM_CATALOGUE, WORKFLOW_SEED, WS_TERM_KEYS } from './seed';
import { withP7Masters } from '@/features/orgcore/seed';
import { AUTO_NUMBER_PREFIX_RE, autoNumberPeriod, breakingChanges, CODE_RE, formatAutoNumber, CORE_TARGETS, definitionIssues, diffSchemas, ENTITY_KEY_RE, entityPermission, FORM_KEY_RE, fromCsvCell, GENERATED_ACTIONS, generatedChannel, recordTitle, SCALAR_TYPES, searchText, toCsvCell, uniqueNorm, workflowDiff, workflowIssues, initialStateOf, type Problem } from './rules';
import { PERMS } from './perms';
import { ACTION_RE, CUSTOM_FIELD_TARGETS, SIDE_EFFECT_TYPES, STATE_CODE_RE, WORKFLOW_KEY_RE, type CustomFieldTarget, type EntityDefinition, type Labels, APPROVAL_ACTIONS, APPROVAL_STATUSES, ESCALATIONS, RULE_KEY_RE, type RuleDefinition, type SideEffect, type StateCategory, type WfTransition, type WorkflowDefinition } from './schemas';

const KEY = 'mockStudio.v3';
const LIST_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
/** Export / import header of master values (beatplan_back MASTER_CSV_HEADER). */
export const MASTER_CSV_HEADER = ['code', 'label_en', 'label_hi', 'label_mr', 'color', 'active', 'sort_order', 'parent_code', 'metadata'];

/* ---------------- state ---------------- */
interface MVersion<B> {
  version: number;
  body: B;
  publishedAt: string;
  publishedBy: string | null;
  reason: string;
}
type Status = 'DRAFT' | 'ACTIVE' | 'INACTIVE';
interface MEntity {
  id: string;
  key: string;
  labels: Labels;
  pluralLabels: Labels;
  icon: string | null;
  status: Status;
  draft: EntityDefinition;
  draftDirty: boolean;
  versions: MVersion<EntityDefinition>[];
  version: number;
  updatedAt: string;
}
interface MForm {
  id: string;
  key: string;
  labels: Labels;
  description: Partial<Labels>;
  purpose: string;
  entityKey: string | null;
  status: Status;
  draft: FormSchema;
  draftDirty: boolean;
  versions: MVersion<FormSchema>[];
  version: number;
  updatedAt: string;
}
/** §11.5: a draft per key (null until the first save; `draftVersion` 0 = none) and immutable published versions. */
interface MWorkflow {
  id: string;
  key: string;
  labels: Labels;
  draft: WorkflowDefinition | null;
  draftDirty: boolean;
  draftVersion: number;
  versions: MVersion<WorkflowDefinition>[];
  updatedAt: string;
}
type MRule = {
  id: string;
  key: string;
  labels: Labels;
  entityKey: string;
  status: Status;
  draft: RuleDefinition;
  draftDirty: boolean;
  versions: MVersion<RuleDefinition>[];
  version: number;
  updatedAt: string;
};
interface MCustom {
  target: CustomFieldTarget;
  versions: { version: number; schema: FormSchema; publishedAt: string; reason: string }[];
}
interface MList {
  id: string;
  key: string;
  labels: Labels;
  description: Partial<Labels>;
  isSystem: boolean;
  allowCustom: boolean;
  parentListKey: string | null;
  sortOrder: number;
  version: number;
  updatedAt: string;
  deleted?: boolean;
}
interface MValue {
  id: string;
  listKey: string;
  code: string;
  labels: Labels;
  color: string | null;
  metadata: Record<string, unknown>;
  parentValueId: string | null;
  sortOrder: number;
  active: boolean;
  isSystem: boolean;
  version: number;
  updatedAt: string;
  deleted?: boolean;
}
interface MRecord {
  id: string;
  entityKey: string;
  entityVersion: number;
  data: Values;
  nodeId: string | null;
  ownerUserId: string | null;
  workflowKey: string | null;
  workflowVersion: number | null;
  stateKey: string | null;
  pendingApprovalId: string | null;
  /** §11.8.2 approval-locked fields (`'*'` = all). */
  lockedFields?: string[];
  version: number;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}
interface MRel {
  id: string;
  fromRecordId: string;
  toId: string;
  relationKey: string;
  target: string;
  createdAt: string;
}
/** workflow_transitions_log (§11.5, append-only). */
interface MHist {
  id: string;
  recordId: string;
  action: string;
  fromState: string | null;
  toState: string | null;
  outcome: 'APPLIED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'CANCELLED';
  actorId: string | null;
  comment: string | null;
  evidence: Record<string, unknown>;
  submissionId: string | null;
  approvalRequestId: string | null;
  workflowVersion: number;
  operationId: string | null;
  at: string;
}
interface MApprover {
  id: string;
  userId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'REMOVED' | 'SKIPPED';
  via: string;
  delegatedFrom: string | null;
  reason: { code: string; params: Record<string, unknown> };
  decidedAt: string | null;
}
interface MStep {
  index: number;
  mode: 'ANY' | 'ALL';
  status: 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'CANCELLED';
  startedAt: string | null;
  dueAt: string | null;
  escalationLevel: number;
  approvers: MApprover[];
}
/** approval_actions (append-only). */
interface MAction {
  id: string;
  action: string;
  stepIndex: number;
  actorId: string | null;
  onBehalfOf: string | null;
  comment: string | null;
  details: Record<string, unknown>;
  operationId: string | null;
  at: string;
}
interface MRequest {
  id: string;
  entityKey: string;
  recordId: string;
  /** §11.8.4 record values as submitted (shown to participants once they are no longer deciding). */
  snapshot?: Values;
  /** Record title at submit. */
  title: string;
  action: string;
  fromState: string | null;
  toState: string;
  workflowKey: string | null;
  workflowVersion: number | null;
  ruleKey: string;
  ruleVersion: number;
  requesterId: string;
  /** Scope target approvers must cover. */
  ownerUserId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'CANCELLED';
  currentStep: number;
  /** Bumped only when the step moves on or the request is decided. */
  version: number;
  comment: string | null;
  decidedAt: string | null;
  steps: MStep[];
  actions: MAction[];
  createdAt: string;
  updatedAt: string;
}
interface MDelegation {
  id: string;
  fromUserId: string;
  toUserId: string;
  startsOn: string;
  endsOn: string;
  entityKeys: string[];
  reason: string;
  revokedAt: string | null;
  createdAt: string;
}
interface MJob {
  id: string;
  entityKey: string;
  actorId: string;
  dryRun: boolean;
  status: 'DONE' | 'FAILED';
  result: { rows: number; created: number; errors: { row: number; path: string; code: string }[] };
  createdAt: string;
  finishedAt: string;
}
export interface MSubmission {
  id: string;
  formKey: string;
  formVersion: number;
  entityKey: string | null;
  recordId: string | null;
  customerId: string | null;
  data: Values;
  submittedBy: string;
  operationId: string;
  clientTime: string | null;
  createdAt: string;
}
export interface TStudio {
  lists: MList[];
  values: MValue[];
  terms: { version: number; overrides: Record<string, { en?: string; hi?: string; mr?: string }> };
  entities: MEntity[];
  records: MRecord[];
  relations: MRel[];
  history: MHist[];
  forms: MForm[];
  workflows: MWorkflow[];
  rules: MRule[];
  requests: MRequest[];
  delegations: MDelegation[];
  customFields: MCustom[];
  jobs: MJob[];
  submissions: MSubmission[];
  /** §11.8.4 approval settings (fallback / escalation approver roles). */
  approvalSettings?: { fallbackRoleKeys: string[]; version: number; updatedAt: string | null };
  /** operationId → response (idempotent replays). */
  ops: Record<string, unknown>;
  configVersion: number;
  /** §11.9.3 auto-number counters: `<entityKey>|<period>` → last value. */
  counters?: Record<string, number>;
  /** beatplan_back bef66f6: operationId → the content first sent with it (other content: 409 OPERATION_ID_REUSED). */
  opContent?: Record<string, string>;
}
interface MockState {
  tenants: Record<string, TStudio>;
}

let state: MockState = { tenants: {} };

/** beatplan_back bef66f6: an operation id sent again with other content is refused, never answered with the first result. */
const operationIdReused = () => err('CONFLICT', 'This operation id was already used', 409, { reason: 'OPERATION_ID_REUSED' });
const contentDiffers = (t: TStudio, operationId: string, sent: string) => t.opContent?.[operationId] !== undefined && t.opContent[operationId] !== sent;
function rememberContent(t: TStudio, operationId: string, sent: string) {
  (t.opContent ??= {})[operationId] = sent;
}
let persist = true;
const save = () => {
  if (persist) saveJSON(KEY, state);
};
/** Test hook: the clock of the mock. */
let now = () => new Date();
export function setMockStudioNow(fn: (() => Date) | null) {
  now = fn ?? (() => new Date());
}
const nowIso = () => now().toISOString();
/** The organization's calendar day (review H1 / M4): the server evaluates `today` in the tenant's time zone, not UTC. */
const todayIso = () => orgDayOf(now());
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const invalid = (path: string, message: string, code?: string) => err('VALIDATION_FAILED', 'Invalid request', 400, [{ path, message, ...(code ? { code } : {}) }]);
const notFound = (what: string) => err('NOT_FOUND', `${what} not found`, 404);
const body = (req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Test hook. */
export function mockStudioState(): MockState {
  return state;
}

/* ---------------- seeding ---------------- */
/** Adds the seeded master lists a tenant does not have yet (Phase 7 lists join tenants seeded before them). */
function seedLists(t: TStudio, lists: readonly { key: string; labels: Labels; allowCustom?: boolean; values: { code: string; sort: number; labels: Labels; color?: string; metadata?: Record<string, unknown> }[] }[], at: string) {
  lists.forEach((l, li) => {
    if (t.lists.some((x) => x.key === l.key)) return;
    t.lists.push({ id: uuid(), key: l.key, labels: l.labels, description: {}, isSystem: true, allowCustom: l.allowCustom ?? true, parentListKey: null, sortOrder: (li + 1) * 10, version: 1, updatedAt: at });
    l.values.forEach((v) =>
      t.values.push({ id: uuid(), listKey: l.key, code: v.code, labels: v.labels, color: v.color ?? null, metadata: v.metadata ?? {}, parentValueId: null, sortOrder: v.sort * 10, active: true, isSystem: true, version: 1, updatedAt: at }),
    );
  });
}

function seedTenant(tenantId: string): TStudio {
  const at = nowIso();
  const t: TStudio = {
    lists: [],
    values: [],
    terms: { version: 1, overrides: {} },
    entities: [],
    records: [],
    relations: [],
    history: [],
    forms: [],
    workflows: [],
    rules: [],
    requests: [],
    delegations: [],
    customFields: CUSTOM_FIELD_TARGETS.map((target) => ({ target, versions: [] })),
    jobs: [],
    submissions: [],
    ops: {},
    configVersion: 1,
  };
  seedLists(t, withP7Masters(MASTER_SEED), at);
  for (const w of WORKFLOW_SEED)
    t.workflows.push({ id: uuid(), key: w.key, labels: w.labels, draft: null, draftDirty: false, draftVersion: 0, versions: [{ version: 1, body: structuredClone(w.body), publishedAt: at, publishedBy: null, reason: 'Default workflow' }], updatedAt: at });
  // A sample organization's terminology (Doctor, Outlet, Site …) becomes its overrides.
  const sample = usePlatform.getState().tenants.find((x) => x.id === tenantId);
  if (sample?.workspaceProfile) {
    const ws = ensureWorkspace(tenantId);
    for (const [k, v] of Object.entries(ws.terminology ?? {})) {
      const key = WS_TERM_KEYS[k] ?? k;
      const def = TERM_CATALOGUE.find((x) => x.key === key);
      if (def && typeof v === 'string' && v && v !== def.labels.en) t.terms.overrides[key] = { en: v };
    }
  }
  return t;
}

const p7Checked = new Set<string>();
function tenant(tenantId: string): TStudio {
  if (!state.tenants[tenantId]) {
    state.tenants[tenantId] = seedTenant(tenantId);
    save();
  } else if (!p7Checked.has(tenantId)) {
    // Phase 7 master lists for organizations seeded before them.
    p7Checked.add(tenantId);
    const before = state.tenants[tenantId].lists.length;
    seedLists(state.tenants[tenantId], withP7Masters(MASTER_SEED), nowIso());
    if (state.tenants[tenantId].lists.length !== before) save();
  }
  const t = state.tenants[tenantId];
  for (const w of workForms?.forms() ?? []) {
    if (t.forms.some((f) => f.key === w.key)) continue;
    const at = nowIso();
    t.forms.push({ id: uuid(), key: w.key, labels: w.labels, description: {}, purpose: w.purpose, entityKey: null, status: 'ACTIVE', draft: structuredClone(w.schema), draftDirty: false, versions: [{ version: 1, body: structuredClone(w.schema), publishedAt: at, publishedBy: null, reason: 'Default form' }], version: 1, updatedAt: at });
    save();
  }
  return t;
}

/* ---------------- helpers ---------------- */
const published = <B>(d: { versions: MVersion<B>[] }) => d.versions[d.versions.length - 1] ?? null;
const versionAt = <B>(d: { versions: MVersion<B>[] }, v: number | null) => d.versions.find((x) => x.version === v) ?? null;

function userName(tenantId: string, id: string | null): string | null {
  if (!id) return null;
  return mockTenantUsers(tenantId).find((u) => u.id === id)?.name ?? null;
}
const userActive = (tenantId: string, id: string) => mockTenantUsers(tenantId).find((u) => u.id === id)?.status === 'ACTIVE';

const labelsBody = (v: unknown, path: string): Labels => {
  const o = (v ?? {}) as Record<string, unknown>;
  const en = str(o.en);
  if (!en) throw invalid(`${path}.en`, 'Required');
  if (en.length > 120) throw invalid(`${path}.en`, 'At most 120 characters');
  return { en, ...(str(o.hi) && { hi: str(o.hi) }), ...(str(o.mr) && { mr: str(o.mr) }) };
};
const reasonOf = (b: Record<string, unknown>) => {
  const r = str(b.reason);
  if (!r) throw invalid('reason', 'Required');
  if (r.length > 500) throw invalid('reason', 'At most 500 characters');
  return r;
};
const versionOf = (b: Record<string, unknown>): number => {
  if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
  return b.version;
};
const checkVersion = (b: Record<string, unknown>, current: number) => {
  if (versionOf(b) !== current) throw err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
};

/* ---------------- authorization ---------------- */
export interface StudioMockAuth {
  tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean };
}
const PERM = new Map(SEED_PERMISSIONS.map((p) => [p.key, p]));
const requestChannel = (req: MockRequest) => (['android', 'ios'].includes((req.headers.get('X-App-Platform') ?? 'web').toLowerCase()) ? 'MOBILE' : 'WEB');

interface Caller {
  tenantId: string;
  userId: string;
  t: TStudio;
  perms: Set<string>;
  name: string | null;
}

/* ---------------- approval engine (§11.6; beatplan_back src/approvals) ---------------- */
type Resolved = { userId: string; via: string; delegatedFrom?: string | null; reason: { code: string; params: Record<string, unknown> } };
const ACT = 'approval.request.act';
/** ACTIVE, holds approval.request.act, and its scope for that permission covers the record owner (CR-006). */
function canDecide(tenantId: string, userId: string, ownerUserId: string): boolean {
  if (!userActive(tenantId, userId)) return false;
  if (!authzOf(tenantId, userId).permissions.includes(ACT)) return false;
  const v = mockVisibleUsers(tenantId, userId, ACT);
  return v === 'ALL' || v.has(ownerUserId);
}
/** The requester's primary node in the reporting tree (the mock has the one tree). */
function primaryNode(tenantId: string, userId: string): { id: string; name: string } | null {
  const own = mockReportingChain(tenantId, userId)[0];
  return own ? { id: own.nodeId, name: own.nodeName } : null;
}
/** Back traversal: the nearest depth ≥ minDepth with at least one person who may decide. */
function nearestPeople(tenantId: string, requesterId: string, minDepth: number, exclude: string[], ownerUserId: string, roleKey?: string) {
  for (const c of mockReportingChain(tenantId, requesterId).filter((x) => x.depth >= minDepth)) {
    const ids = [...new Set(c.people.map((p) => p.userId))].sort();
    const ok = ids.filter((u) => !exclude.includes(u) && (!roleKey || mockRolesOf(tenantId, u).some((r) => r.key === roleKey)) && canDecide(tenantId, u, ownerUserId));
    if (ok.length) return ok.map((userId) => ({ userId, depth: c.depth, nodeId: c.nodeId, nodeName: c.nodeName }));
  }
  return [];
}
/** The organization's fallback approvers: people with the roles of the approval settings (default ORG_ADMIN). */
function orgAdmins(tenantId: string, exclude: string[], ownerUserId: string): Resolved[] {
  const roles = tenant(tenantId).approvalSettings?.fallbackRoleKeys ?? ['ORG_ADMIN'];
  return [...new Set(roles.flatMap((k) => mockUsersWithRoleKey(tenantId, k)))]
    .sort()
    .filter((u) => !exclude.includes(u) && canDecide(tenantId, u, ownerUserId))
    .map((userId) => ({ userId, via: 'FALLBACK', reason: { code: 'FALLBACK_ORG_ADMIN', params: {} } }));
}
/** Approvers of one step (route → nearest level; nobody → the Org Admins as FALLBACK). */
function resolveStep(tenantId: string, def: RuleDefinition, step: RuleDefinition['steps'][number], requesterId: string, ownerUserId: string, extraLevels = 0): Resolved[] {
  const exclude = def.selfApproval === 'FORBIDDEN' ? [requesterId] : [];
  const r = step.route;
  const placed = Boolean(primaryNode(tenantId, requesterId));
  let out: Resolved[] = [];
  if (r.type === 'LEVELS_UP' && placed) {
    const levels = r.levels + extraLevels;
    out = nearestPeople(tenantId, requesterId, levels, exclude, ownerUserId).map((p) => ({ userId: p.userId, via: 'ROUTE', reason: { code: 'LEVELS_UP', params: { levels, depth: p.depth, nodeId: p.nodeId, nodeName: p.nodeName } } }));
  } else if (r.type === 'ROLE_AT_ANCESTOR' && placed) {
    out = nearestPeople(tenantId, requesterId, 1 + extraLevels, exclude, ownerUserId, r.roleKey).map((p) => ({ userId: p.userId, via: 'ROUTE', reason: { code: 'ROLE_AT_ANCESTOR', params: { roleKey: r.roleKey, depth: p.depth, nodeId: p.nodeId, nodeName: p.nodeName } } }));
  } else if (r.type === 'USERS') {
    out = [...new Set(r.userIds)].filter((u) => !exclude.includes(u) && canDecide(tenantId, u, ownerUserId)).map((userId) => ({ userId, via: 'ROUTE', reason: { code: 'USERS', params: {} } }));
  }
  return out.length ? out : orgAdmins(tenantId, exclude, ownerUserId);
}
const delegationStatus = (d: MDelegation, today = todayIso()) => (d.revokedAt ? 'REVOKED' : today < d.startsOn ? 'SCHEDULED' : today > d.endsOn ? 'EXPIRED' : 'ACTIVE');
/** Active delegations (today, entity covered) of these approvers → delegate rows. */
function delegatesOf(tenantId: string, t: TStudio, approverIds: string[], entityKey: string, exclude: string[], ownerUserId: string): Resolved[] {
  const out: Resolved[] = [];
  for (const d of [...t.delegations].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!approverIds.includes(d.fromUserId) || delegationStatus(d) !== 'ACTIVE' || (d.entityKeys.length && !d.entityKeys.includes(entityKey))) continue;
    if (exclude.includes(d.toUserId) || approverIds.includes(d.toUserId)) continue;
    if (out.some((o) => o.userId === d.toUserId && o.delegatedFrom === d.fromUserId)) continue;
    if (!canDecide(tenantId, d.toUserId, ownerUserId)) continue;
    out.push({ userId: d.toUserId, via: 'DELEGATED', delegatedFrom: d.fromUserId, reason: { code: 'DELEGATED', params: { fromUserId: d.fromUserId } } });
  }
  return out;
}
type MatchInput = { entityKey: string; action: string; boundRule: string | null; data: Values; state: string | null; requesterId: string };
type Candidate = { rule: MRule; def: RuleDefinition; version: number | null };
/** Candidates (ACTIVE published rules of the entity, or one rule's draft): highest priority wins, then key. */
function evaluateRules(t: TStudio, m: MatchInput, draftOf?: string): { matched: Candidate | null; candidates: { ruleKey: string; matched: boolean; reason: string }[] } {
  const rules = draftOf ? t.rules.filter((r) => r.key === draftOf) : t.rules.filter((r) => r.entityKey === m.entityKey && r.status === 'ACTIVE' && published(r));
  const list: Candidate[] = rules
    .map((r) => (draftOf ? { rule: r, def: r.draft, version: null } : { rule: r, def: published(r)!.body, version: published(r)!.version }))
    .sort((a, b) => b.def.priority - a.def.priority || a.rule.key.localeCompare(b.rule.key));
  const today = todayIso();
  const data = { ...m.data, record: m.data, state: m.state, requester: { id: m.requesterId }, today };
  const candidates: { ruleKey: string; matched: boolean; reason: string }[] = [];
  let matched: Candidate | null = null;
  for (const c of list) {
    if (!(c.rule.entityKey === m.entityKey && (c.def.triggerActions.includes(m.action) || m.boundRule === c.rule.key))) {
      candidates.push({ ruleKey: c.rule.key, matched: false, reason: 'TRIGGER_MISMATCH' });
      continue;
    }
    let ok = true;
    let reason = 'MATCHED';
    if (c.def.condition !== undefined && c.def.condition !== null) {
      try {
        const v = applyLogic(c.def.condition, data, { today });
        ok = Boolean(v) && !(Array.isArray(v) && v.length === 0);
        if (!ok) reason = 'CONDITION_FALSE';
      } catch {
        ok = false;
        reason = 'CONDITION_ERROR';
      }
    }
    candidates.push({ ruleKey: c.rule.key, matched: ok && !matched, reason: ok && matched ? 'LOWER_PRIORITY' : reason });
    if (ok && !matched) matched = c;
  }
  return { matched, candidates };
}
const ruleDefOf = (t: TStudio, r: MRequest): RuleDefinition => {
  const rule = t.rules.find((x) => x.key === r.ruleKey);
  return versionAt(rule ?? { versions: [] }, r.ruleVersion)?.body ?? rule!.draft;
};
/** Adds approver rows (+ their delegates when the rule allows); skips people already pending on the step. */
function addApprovers(tenantId: string, t: TStudio, r: MRequest, def: RuleDefinition, step: MStep, people: Resolved[]) {
  const exclude = def.selfApproval === 'FORBIDDEN' ? [r.requesterId] : [];
  const have = new Set(step.approvers.filter((a) => a.status === 'PENDING').map((a) => `${a.userId}/${a.delegatedFrom ?? ''}`));
  const dels = def.delegationAllowed ? delegatesOf(tenantId, t, people.map((p) => p.userId), r.entityKey, exclude, r.ownerUserId) : [];
  for (const p of [...people, ...dels]) {
    const k = `${p.userId}/${p.delegatedFrom ?? ''}`;
    if (have.has(k) || exclude.includes(p.userId)) continue;
    have.add(k);
    step.approvers.push({ id: uuid(), userId: p.userId, status: 'PENDING', via: p.via, delegatedFrom: p.delegatedFrom ?? null, reason: p.reason, decidedAt: null });
  }
}
/** Starts a step; false when nobody may decide it (the caller cancels the request, §11.8.4). */
function startStep(tenantId: string, t: TStudio, r: MRequest, def: RuleDefinition, index: number, resolved?: Resolved[]): boolean {
  const s = def.steps[index];
  const step = r.steps[index];
  const people = resolved ?? resolveStep(tenantId, def, s, r.requesterId, r.ownerUserId);
  if (!people.length) return false;
  step.status = 'PENDING';
  step.startedAt = nowIso();
  step.dueAt = s.slaHours ? new Date(now().getTime() + s.slaHours * 3_600_000).toISOString() : null;
  addApprovers(tenantId, t, r, def, step, people);
  return true;
}
/** Escalation job (approvals.maintenance): a step past its SLA gets the next level up / the Org Admins once per period. */
function runMaintenance(tenantId: string, t: TStudio) {
  let changed = false;
  for (const r of t.requests) {
    if (r.status !== 'PENDING') continue;
    const step = r.steps[r.currentStep];
    if (!step || step.status !== 'PENDING' || !step.dueAt || step.dueAt > nowIso()) continue;
    const def = ruleDefOf(t, r);
    const s = def.steps[r.currentStep];
    if (s.escalation === 'NONE') continue;
    const exclude = def.selfApproval === 'FORBIDDEN' ? [r.requesterId] : [];
    step.escalationLevel++;
    let people: Resolved[] = [];
    if (s.escalation === 'NEXT_LEVEL') people = resolveStep(tenantId, def, s, r.requesterId, r.ownerUserId, step.escalationLevel).filter((p) => p.via !== 'FALLBACK').map((p) => ({ ...p, via: 'ESCALATED', reason: { code: 'ESCALATED', params: { to: 'NEXT_LEVEL', nodeId: p.reason.params.nodeId ?? null, nodeName: p.reason.params.nodeName ?? null } } }));
    if (!people.length) people = orgAdmins(tenantId, exclude, r.ownerUserId).map((p) => ({ ...p, via: 'ESCALATED', reason: { code: 'ESCALATED', params: { to: 'FALLBACK' } } }));
    addApprovers(tenantId, t, r, def, step, people);
    step.dueAt = s.slaHours ? new Date(now().getTime() + s.slaHours * 3_600_000).toISOString() : null;
    r.actions.push({ id: uuid(), action: 'ESCALATE', stepIndex: r.currentStep, actorId: null, onBehalfOf: null, comment: null, details: { level: step.escalationLevel }, operationId: null, at: nowIso() });
    changed = true;
  }
  if (changed) save();
}

/** §11.5 guard data: `{ record, state, actor: { id }, today }`; a throwing guard fails. */
const guardPasses = (guard: unknown, r: { data: Values; stateKey: string | null }, actorId: string) => {
  if (guard === undefined || guard === null) return true;
  try {
    return testLogic(guard, { record: r.data, state: r.stateKey, actor: { id: actorId }, today: todayIso() }, { today: todayIso() });
  } catch {
    return false;
  }
};
/**
 * Phase 8 hook: approval requests of core objects kept by a later mock (plans, plan change requests — PHASE8_CONTRACT
 * §2). POST /approvals/requests/:id/actions hands such a request to its owner, which answers with the same
 * `ApprovalActionResult`.
 */
export interface MockExternalApprovals {
  owns(tenantId: string, requestId: string): boolean;
  act(req: MockRequest, requestId: string): unknown;
  /** Inbox rows (ApprovalInboxItem) of the caller for a box; merged with the engine's own. */
  inbox?(req: MockRequest, box: string): { id: string; createdAt: string; entityKey: string; status: string; step: { overdue: boolean }; mine?: { delegatedFrom: string | null } | null }[];
  /** ApprovalRequestDetail of an owned request. */
  detail?(req: MockRequest, requestId: string): unknown;
}
/**
 * Work forms another mock owns (the visit purpose form of the fieldwork mock): their definitions are published here
 * (key, labels, purpose, schema — version 1), their answers are the other mock's (a submission per completed visit,
 * with the visit's customer, as the server stores them, round 3), merged into the client reads; customer names too.
 */
export interface MockWorkForms {
  forms(): { key: string; labels: Labels; purpose: string; schema: FormSchema }[];
  submissions(tenantId: string, formKey: string): MSubmission[];
  customerName(tenantId: string, id: string): string | null;
}
let workForms: MockWorkForms | null = null;
export function setMockWorkForms(x: MockWorkForms | null) {
  workForms = x;
}
let externalApprovals: MockExternalApprovals | null = null;
export function setMockExternalApprovals(x: MockExternalApprovals | null) {
  externalApprovals = x;
}

export function installStudioMock(server: MockServer, auth: StudioMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };
  setMockEntityNavSource((tenantId) => tenant(tenantId).entities.filter((e) => e.status === 'ACTIVE').map((e) => ({ key: e.key, pluralLabels: e.pluralLabels, icon: e.icon })));

  const permChannel = (k: string) => PERM.get(k)?.channel ?? (k.startsWith('entity.') ? generatedChannel(k.split('.')[2] as never) : 'WEB');
  /** Any of the keys (server: permission → channel), then the module. */
  const need = (req: MockRequest, anyOf: readonly string[], module?: string): Caller => {
    const c = auth.tenantCaller(req);
    const az = authzOf(c.tenantId, c.userId);
    const perms = new Set(az.permissions);
    const held = anyOf.filter((k) => perms.has(k));
    if (!held.length) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: anyOf[0] });
    const ch = requestChannel(req);
    if (!held.some((k) => ['BOTH', 'PLATFORM', ch].includes(permChannel(k)))) throw err('CHANNEL_NOT_ALLOWED', 'This function is not available on this channel', 403, { permission: held[0] });
    if (module) {
      const mods = mockEnabledModules(c.tenantId);
      if (mods && !mods.has(module)) throw err('MODULE_NOT_ENABLED', 'This module is not enabled for your organization', 403, { module });
    }
    return { tenantId: c.tenantId, userId: c.userId, t: tenant(c.tenantId), perms, name: userName(c.tenantId, c.userId) };
  };
  const audit = (c: Caller, action: string, entity: string, entityId: string | null, reason: string | null, after?: unknown, before?: unknown) =>
    mockAppendAudit(c.tenantId, { action, entity, entityId, actorUserId: c.userId, actorName: c.name, reason, after: after ?? null, before: before ?? null });
  const bumpConfig = (c: Caller) => {
    c.t.configVersion++;
  };

  /* ---------- DTOs ---------- */
  const liveValues = (t: TStudio, key: string) => t.values.filter((v) => v.listKey === key && !v.deleted).sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
  const listDto = (t: TStudio, l: MList) => {
    const vals = liveValues(t, l.key);
    return { id: l.id, key: l.key, labels: l.labels, description: l.description, isSystem: l.isSystem, allowCustom: l.allowCustom, parentListKey: l.parentListKey, sortOrder: l.sortOrder, valueCount: vals.length, activeValueCount: vals.filter((v) => v.active).length, version: l.version, updatedAt: l.updatedAt };
  };
  /** Every language in the server's order (`wordsOf` of the backend, P11-B225). */
  const wordsOf = (own: Partial<Labels> | null, platform: Partial<Labels>, key: string) => ({ en: wordOf(own, platform, 'en', key), hi: wordOf(own, platform, 'hi', key), mr: wordOf(own, platform, 'mr', key) });
  const termView = (t: TStudio) => ({
    version: t.terms.version,
    terms: TERM_CATALOGUE.map((x) => {
      const o = t.terms.overrides[x.key] ?? null;
      return { key: x.key, group: x.group, defaultLabels: x.labels, labels: o, effective: wordsOf(o, x.labels, x.key) };
    }),
  });
  const partialLabels = (v: unknown): Partial<Labels> => {
    const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    const out: Partial<Labels> = {};
    for (const k of ['en', 'hi', 'mr'] as const) if (str(o[k])) out[k] = str(o[k]);
    return out;
  };
  const colorOf = (v: unknown): string | null => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v !== 'string' || !COLOR_RE.test(v)) throw invalid('color', '#RRGGBB');
    return v;
  };
  const metadataOf = (v: unknown): Record<string, unknown> | undefined => {
    if (v === undefined) return undefined;
    if (!v || typeof v !== 'object' || Array.isArray(v) || JSON.stringify(v).length > 4000) throw invalid('metadata', 'metadata too large');
    return v as Record<string, unknown>;
  };
  /** Dependent lists: the parent value must be a live value of the parent list (undefined / null = none). */
  const checkParent = (t: TStudio, l: MList, v: unknown): string | null | undefined => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    if (!l.parentListKey) throw err('VALIDATION_FAILED', 'This list has no parent list', 400, [{ path: 'parentValueId', message: 'not a dependent list' }]);
    if (!t.values.some((x) => x.id === v && x.listKey === l.parentListKey && !x.deleted)) throw err('VALIDATION_FAILED', 'Unknown parent value', 400, [{ path: 'parentValueId', message: 'unknown' }]);
    return String(v);
  };
  const listDetail = (t: TStudio, l: MList) => ({ ...listDto(t, l), values: liveValues(t, l.key).map(valueDto) });
  /** Optimistic version (masters / terminology): 409 CONFLICT VERSION_CONFLICT with the current version. */
  const versionConflict = (b: Record<string, unknown>, current: number, what: string) => {
    if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
    if (b.version !== current) throw err('CONFLICT', `The ${what} was changed by someone else. Reload and try again.`, 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
  };
  const valueDto = (v: MValue) => ({ id: v.id, listKey: v.listKey, code: v.code, labels: v.labels, color: v.color, metadata: v.metadata, parentValueId: v.parentValueId, sortOrder: v.sortOrder, active: v.active, isSystem: v.isSystem, version: v.version, updatedAt: v.updatedAt });
  const versionsDto = (d: { versions: MVersion<unknown>[] }) => [...d.versions].reverse().map((v) => ({ version: v.version, publishedAt: v.publishedAt, publishedBy: v.publishedBy, reason: v.reason }));
  const liveRecords = (t: TStudio, key: string) => t.records.filter((r) => r.entityKey === key && !r.deleted);
  const entitySummary = (t: TStudio, e: MEntity) => ({ id: e.id, key: e.key, labels: e.labels, pluralLabels: e.pluralLabels, icon: e.icon, status: e.status, publishedVersion: published(e)?.version ?? null, hasDraftChanges: e.draftDirty, recordCount: liveRecords(t, e.key).length, version: e.version, updatedAt: e.updatedAt });
  const entityDetail = (t: TStudio, e: MEntity) => ({
    ...entitySummary(t, e),
    draft: e.draft,
    published: published(e)?.body ?? null,
    versions: versionsDto(e),
    permissions: e.status === 'ACTIVE' ? GENERATED_ACTIONS.map((a) => ({ key: entityPermission(e.key, a), channel: generatedChannel(a) })) : [],
  });
  const formSummary = (t: TStudio, f: MForm) => ({ id: f.id, key: f.key, labels: f.labels, description: f.description, purpose: f.purpose, entityKey: f.entityKey, status: f.status, publishedVersion: published(f)?.version ?? null, hasDraftChanges: f.draftDirty, submissionCount: t.submissions.filter((x) => x.formKey === f.key).length, version: f.version, updatedAt: f.updatedAt });
  const formDetail = (t: TStudio, f: MForm) => ({ ...formSummary(t, f), draft: f.draft, published: published(f)?.body ?? null, versions: versionsDto(f) });
  const wfSummary = (t: TStudio, w: MWorkflow) => ({
    key: w.key,
    labels: w.labels,
    publishedVersion: published(w)?.version ?? null,
    hasDraftChanges: w.draft ? w.draftDirty : false,
    version: w.draftVersion,
    stateCount: (w.draft ?? published(w)?.body)?.states.length ?? 0,
    usedBy: t.entities.filter((e) => e.draft.workflowKey === w.key).map((e) => e.key).sort(),
    updatedAt: w.updatedAt,
  });
  const wfDetail = (t: TStudio, w: MWorkflow) => ({ ...wfSummary(t, w), draft: w.draft, published: published(w)?.body ?? null, versions: [...w.versions].reverse().map((v) => ({ version: v.version, publishedAt: v.publishedAt, publishedBy: v.publishedBy, reason: v.reason || null })) });
  const EMPTY_SCHEMA: FormSchema = { schemaVersion: 1, fields: [] };
  const WIRED = new Set<CustomFieldTarget>(['customer', 'user']);
  const customView = (x: MCustom) => {
    const last = x.versions[x.versions.length - 1];
    return { target: x.target, version: last?.version ?? 0, schema: last?.schema ?? EMPTY_SCHEMA, publishedAt: last?.publishedAt ?? null, wired: WIRED.has(x.target) };
  };

  /* ---------- lookups ---------- */
  const listOr404 = (t: TStudio, key: string) => {
    const l = t.lists.find((x) => x.key === key && !x.deleted);
    if (!l) throw notFound('List');
    return l;
  };
  const entityOr404 = (t: TStudio, key: string) => {
    const e = t.entities.find((x) => x.key === key);
    if (!e) throw notFound('Entity');
    return e;
  };
  const formOr404 = (t: TStudio, key: string) => {
    const f = t.forms.find((x) => x.key === key);
    if (!f) throw notFound('Form');
    return f;
  };
  const wfOr404 = (t: TStudio, key: string) => {
    const w = t.workflows.find((x) => x.key === key);
    if (!w) throw notFound('Workflow');
    return w;
  };
  const ruleOr404 = (t: TStudio, key: string) => {
    const r = t.rules.find((x) => x.key === key);
    if (!r) throw notFound('Approval rule');
    return r;
  };
  const touch = (d: { version: number; updatedAt: string }) => {
    d.version++;
    d.updatedAt = nowIso();
  };
  /** Server context: master sources resolve to active codes; entity lookups are checked separately (OPTION + params.lookup). */
  const optionsFor = (t: TStudio) => (src: string) => {
    const [kind, key] = src.split(':');
    if (kind === 'master') return t.values.filter((v) => v.listKey === key && v.active && !v.deleted).map((v) => v.code);
    return undefined;
  };
  const permissionExists = (t: TStudio) => (k: string) => PERM.has(k) || t.entities.some((e) => GENERATED_ACTIONS.some((a) => entityPermission(e.key, a) === k));

  /* ---------- record helpers (§11.3) ---------- */
  type Action = (typeof GENERATED_ACTIONS)[number];
  const entityPerm = (key: string, a: Action) => entityPermission(key, a);
  /** Scope of the permission: OWN = owner, subtree = owner in the caller's subtree, ORG = all. */
  const inScope = (c: Caller, r: MRecord, action: Action = 'view') => {
    const v = mockVisibleUsers(c.tenantId, c.userId, entityPerm(r.entityKey, action));
    return v === 'ALL' || (r.ownerUserId !== null && v.has(r.ownerUserId));
  };
  const recordOr404 = (c: Caller, entityKey: string, id: string, action: Action = 'view') => {
    const r = c.t.records.find((x) => x.id === id && x.entityKey === entityKey && !x.deleted);
    // Out of scope looks exactly like missing (no existence leak).
    if (!r || !inScope(c, r, action)) throw notFound('Record');
    return r;
  };
  /** Published entity for the records API: unknown / draft / inactive → 404. */
  const liveEntity = (t: TStudio, key: string) => {
    const e = t.entities.find((x) => x.key === key);
    const p = e && published(e);
    if (!e || !p || e.status !== 'ACTIVE') throw notFound('Entity');
    return { e, p };
  };
  const wfVersionOf = (t: TStudio, r: MRecord) => (r.workflowKey ? versionAt(t.workflows.find((w) => w.key === r.workflowKey) ?? { versions: [] }, r.workflowVersion)?.body ?? null : null);
  const defOfRecord = (t: TStudio, r: MRecord) => versionAt(t.entities.find((x) => x.key === r.entityKey) ?? { versions: [] }, r.entityVersion)?.body ?? null;
  const titleOf = (t: TStudio, r: MRecord) => {
    const d = defOfRecord(t, r);
    return d ? recordTitle(d, r.data) : '';
  };
  const recordDto = (c: Caller, r: MRecord) => ({
    id: r.id,
    entityKey: r.entityKey,
    entityVersion: r.entityVersion,
    title: titleOf(c.t, r),
    data: r.data,
    nodeId: r.nodeId,
    ownerUserId: r.ownerUserId,
    workflowKey: r.workflowKey,
    workflowVersion: r.workflowVersion,
    stateKey: r.stateKey,
    pendingApprovalRequestId: r.pendingApprovalId,
    lockedFields: r.lockedFields ?? [],
    version: r.version,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  });
  /** §11.8.2 edit policy: a record whose state is in a locked category (default DONE / CANCELLED) → 409 RECORD_LOCKED. */
  const checkEditable = (t: TStudio, r: MRecord) => {
    const def = defOfRecord(t, r);
    const st = wfVersionOf(t, r)?.states.find((x) => x.code === r.stateKey);
    const cats: string[] = def?.editPolicy?.lockedCategories ?? ['DONE', 'CANCELLED'];
    if (st && cats.includes(st.category)) throw err('CONFLICT', 'This record can no longer be edited', 409, { reason: 'RECORD_LOCKED', state: st.code, category: st.category });
  };
  /** Fields a rule's condition reads (`'*'` when the rule has no condition). */
  const ruleFields = (def: RuleDefinition): string[] => (def.condition === undefined || def.condition === null ? ['*'] : [...referencedKeys(def.condition)].map((k) => k.replace(/^record\./, '').split('.')[0]));
  /** Released when the record enters a state whose outgoing transitions are watched by an approval rule again. */
  const releaseIfWatched = (t: TStudio, r: MRecord) => {
    if (!r.lockedFields?.length) return;
    const out = wfVersionOf(t, r)?.transitions.filter((x) => x.from === r.stateKey) ?? [];
    const watched = t.rules.some((rule) => rule.entityKey === r.entityKey && rule.status === 'ACTIVE' && published(rule) && out.some((x) => published(rule)!.body.triggerActions.includes(x.action) || x.approvalRule === rule.key));
    if (watched) r.lockedFields = [];
  };
  /**
   * §11.9.4 the one `$ctx` (engine buildContextData): the caller's role keys and the request channel come from the
   * session, never from the client; state / entity / record from the record.
   */
  const ctxOf = (c: Caller, req: MockRequest, extra: { state?: string | null; entityKey?: string | null; recordId?: string | null } = {}) =>
    buildContextData({ userId: c.userId, roles: authzOf(c.tenantId, c.userId).roles.map((r) => r.key), channel: requestChannel(req), ...extra }) as unknown as Record<string, unknown>;
  /** §11.8.1 READ_ONLY: client-set readOnly / readOnlyIf / approval-locked values → 400, never silently dropped. */
  const checkReadOnly = (schema: FormSchema, changes: Values, stored: Values, r: MRecord | null, ctxData: Record<string, unknown>, def?: EntityDefinition | null) => {
    const locked = new Map((r?.lockedFields ?? []).map((k) => [k, 'APPROVED']));
    // §11.9.3: the numbered field is the server's (a client value → READ_ONLY reason AUTO_NUMBER).
    if (def?.autoNumber && !locked.has('*')) locked.set(def.autoNumber.field, 'AUTO_NUMBER');
    const v = readOnlyViolations(schema, changes, stored, { today: todayIso(), data: ctxData }, locked);
    if (v.length) throw valueErrors(v);
  };
  const hist = (t: TStudio, h: Omit<MHist, 'id' | 'at' | 'submissionId' | 'approvalRequestId' | 'operationId' | 'evidence'> & Partial<Pick<MHist, 'submissionId' | 'approvalRequestId' | 'operationId' | 'evidence'>>): MHist => {
    const row: MHist = { id: uuid(), at: nowIso(), submissionId: null, approvalRequestId: null, operationId: null, evidence: {}, ...h };
    t.history.push(row);
    return row;
  };
  const valueErrors = (errors: { path: string; code: string; params?: unknown }[]) => err('VALIDATION_FAILED', 'Some values are not valid', 400, errors.map((e) => ({ path: e.path, code: e.code, params: e.params ?? {} })));

  /**
   * The server pipeline (§11.3): clean (hidden / unknown stripped, calculated recomputed) → validate → entity lookups
   * exist (OPTION + params.lookup) → 400 VALIDATION_FAILED `[{ path, code, params }]`.
   */
  const prepare = (c: Caller, schema: FormSchema, values: unknown, ctxData: Record<string, unknown>): Values => {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw invalid('data', 'Required');
    const ctx = { today: todayIso(), optionsFor: optionsFor(c.t), data: ctxData };
    const cleaned = clean(schema, values as Values, ctx);
    const errors: { path: string; code: string; params?: unknown }[] = validate(schema, cleaned, ctx);
    if (!errors.length) {
      walkFields(schema.fields, (f, parent) => {
        if (parent || f.type !== 'lookup' || !f.lookup?.entity) return;
        const target = f.lookup.entity;
        const v = cleaned[f.key];
        for (const id of Array.isArray(v) ? v : v === undefined ? [] : [v]) {
          const ok = target === 'user' ? mockTenantUsers(c.tenantId).some((u) => u.id === id) : target === 'customer' ? typeof id === 'string' : c.t.records.some((r) => r.id === id && r.entityKey === target && !r.deleted);
          if (!ok) errors.push({ path: f.key, code: 'OPTION', params: { lookup: target } });
        }
      });
    }
    if (errors.length) throw valueErrors(errors);
    return cleaned;
  };
  /** Unique fields (case / space-insensitive) → 400 VALIDATION_FAILED `[{ path: field, code: UNIQUE }]`. */
  const checkUnique = (t: TStudio, entityKey: string, schema: FormSchema, data: Values, exceptId?: string, extra: { field: string; norm: string }[] = []) => {
    const taken: string[] = [];
    for (const field of uniqueFields(schema)) {
      const norm = uniqueNorm(data[field]);
      if (!norm) continue;
      const clash = t.records.some((r) => r.entityKey === entityKey && !r.deleted && r.id !== exceptId && uniqueNorm(r.data[field]) === norm) || extra.some((x) => x.field === field && x.norm === norm);
      if (clash) taken.push(field);
    }
    if (taken.length) throw err('VALIDATION_FAILED', 'Some values are already used', 400, taken.map((f) => ({ path: f, code: 'UNIQUE', params: {} })));
  };

  /**
   * §11.8.3 (server `denial`): a passing permission of the transition (held + channel; none listed =
   * entity.<key>.update) whose scope, together with the view scope, covers the record. Else NO_PERMISSION /
   * OUT_OF_SCOPE.
   */
  const transitionDenial = (c: Caller, req: MockRequest, r: MRecord, t: WfTransition): 'NO_PERMISSION' | 'OUT_OF_SCOPE' | null => {
    const ch = requestChannel(req);
    const passing = t.permissions?.length ? t.permissions.filter((p) => c.perms.has(p) && ['BOTH', 'PLATFORM', ch].includes(permChannel(p))) : c.perms.has(entityPerm(r.entityKey, 'update')) ? [entityPerm(r.entityKey, 'update')] : [];
    if (!passing.length) return 'NO_PERMISSION';
    const covers = (key: string) => {
      const v = mockVisibleUsers(c.tenantId, c.userId, key);
      return v === 'ALL' || (r.ownerUserId !== null && v.has(r.ownerUserId));
    };
    return passing.some((p) => covers(entityPerm(r.entityKey, 'view')) && covers(p)) ? null : 'OUT_OF_SCOPE';
  };
  /** Any signed-in person of the organization (box=requested, request detail / actions check participation themselves). */
  const signedIn = (req: MockRequest, module: string): Caller => {
    const c = auth.tenantCaller(req);
    const mods = mockEnabledModules(c.tenantId);
    if (mods && !mods.has(module)) throw err('MODULE_NOT_ENABLED', 'This module is not enabled for your organization', 403, { module });
    return { tenantId: c.tenantId, userId: c.userId, t: tenant(c.tenantId), perms: new Set(authzOf(c.tenantId, c.userId).permissions), name: userName(c.tenantId, c.userId) };
  };
  /** Any signed-in person of the organization, no permission and no module (§11.9 AuthenticatedOnly endpoints). */
  const anyUser = (req: MockRequest): Caller => {
    const c = auth.tenantCaller(req);
    return { tenantId: c.tenantId, userId: c.userId, t: tenant(c.tenantId), perms: new Set(authzOf(c.tenantId, c.userId).permissions), name: userName(c.tenantId, c.userId) };
  };
  const delegationDto = (c: Caller, d: MDelegation) => ({ id: d.id, from: ref(c, d.fromUserId)!, to: ref(c, d.toUserId)!, startsOn: d.startsOn, endsOn: d.endsOn, entityKeys: d.entityKeys, reason: d.reason, status: delegationStatus(d), createdAt: d.createdAt });
  const ruleStatus = (req: MockRequest, active: boolean) => {
    const c = need(req, PERMS.ruleManage, 'approvals');
    const b = body(req);
    strictKeys(b, ['version', 'reason'], '');
    const r = ruleOr404(c.t, req.params.key);
    versionOf(b);
    const reason = reasonOf(b);
    checkVersion(b, r.version);
    if (active && !published(r)) throw err('CONFLICT', 'Publish the rule first', 409, { reason: 'NOT_PUBLISHED' });
    const status = active ? 'ACTIVE' : 'INACTIVE';
    if (r.status === status) throw err('CONFLICT', `The rule is already ${status}`, 409, { reason: 'NO_CHANGE' });
    r.status = status;
    touch(r);
    bumpConfig(c);
    audit(c, `approval_rule.${active ? 'activated' : 'deactivated'}`, 'approval_rule', r.id, reason);
    save();
    return ruleDetail(c.t, r);
  };
  /** The approval rule that would turn this transition into a request (§11.6 matching). */
  const approvalMatch = (c: Caller, r: MRecord, t: WfTransition) =>
    evaluateRules(c.t, { entityKey: r.entityKey, action: t.action, boundRule: t.approvalRule ?? null, data: r.data, state: r.stateKey, requesterId: c.userId }).matched;
  const logDto = (c: Caller, h: MHist) => ({
    id: h.id,
    action: h.action,
    fromState: h.fromState,
    toState: h.toState,
    outcome: h.outcome,
    actorUserId: h.actorId,
    actorName: userName(c.tenantId, h.actorId),
    comment: h.comment,
    evidence: h.evidence,
    submissionId: h.submissionId,
    approvalRequestId: h.approvalRequestId,
    workflowVersion: h.workflowVersion,
    createdAt: h.at,
  });

  const moveRecord = (r: MRecord, to: string) => {
    r.stateKey = to;
    r.pendingApprovalId = null;
    r.version++;
    r.updatedAt = nowIso();
  };

  /* ---------- approval DTOs (§11.6) ---------- */
  const ref = (c: Caller, id: string | null) => (id ? { id, name: userName(c.tenantId, id) ?? '' } : null);
  const ruleSummary = (t: TStudio, r: MRule) => ({
    id: r.id,
    key: r.key,
    labels: r.labels,
    entityKey: r.entityKey,
    status: r.status,
    publishedVersion: published(r)?.version ?? null,
    hasDraftChanges: r.draftDirty,
    priority: r.draft.priority,
    triggerActions: r.draft.triggerActions,
    pendingRequests: t.requests.filter((x) => x.ruleKey === r.key && x.status === 'PENDING').length,
    version: r.version,
    updatedAt: r.updatedAt,
  });
  /** §11.8.4 non-blocking warnings: trigger actions / condition fields the entity's current workflow / schema lack. */
  const ruleWarnings = (t: TStudio, r: MRule) => {
    const e = t.entities.find((x) => x.key === r.entityKey);
    const def = e ? (published(e)?.body ?? e.draft) : null;
    if (!def) return [];
    const wf = def.workflowKey ? t.workflows.find((w) => w.key === def.workflowKey) : null;
    const spec = wf ? (published(wf)?.body ?? wf.draft) : null;
    const out: { path: string; code: string; params: Record<string, unknown> }[] = [];
    if (spec) r.draft.triggerActions.forEach((a, i) => { if (!spec.transitions.some((x) => x.action === a)) out.push({ path: `definition.triggerActions.${i}`, code: 'UNKNOWN_ACTION', params: { action: a } }); });
    if (r.draft.condition !== undefined && r.draft.condition !== null) {
      const known = new Set(fieldIndex(def.schema).keys());
      for (const k of referencedKeys(r.draft.condition)) {
        const head = k.replace(/^record\./, '').split('.')[0];
        if (!['state', 'requester', 'today', 'record', '$ctx'].includes(head) && !k.startsWith('$ctx') && !known.has(head)) out.push({ path: 'definition.condition', code: 'UNKNOWN_FIELD', params: { field: head } });
      }
    }
    return out;
  };
  const ruleDetail = (t: TStudio, r: MRule) => ({ ...ruleSummary(t, r), warnings: ruleWarnings(t, r), draft: r.draft, published: published(r)?.body ?? null, versions: [...r.versions].reverse().map((v) => ({ version: v.version, publishedAt: v.publishedAt, publishedBy: v.publishedBy, reason: v.reason })) });
  const myPending = (r: MRequest, userId: string) => {
    const s = r.steps[r.currentStep];
    return s && s.status === 'PENDING' ? s.approvers.filter((a) => a.userId === userId && a.status === 'PENDING') : [];
  };
  const inboxItem = (c: Caller, r: MRequest) => {
    const s = r.steps[r.currentStep];
    const mine = myPending(r, c.userId)[0];
    return {
      id: r.id,
      title: r.title,
      entityKey: r.entityKey,
      recordId: r.recordId,
      action: r.action,
      fromState: r.fromState,
      toState: r.toState,
      status: r.status,
      requester: ref(c, r.requesterId)!,
      ruleKey: r.ruleKey,
      step: { index: r.currentStep, count: r.steps.length, mode: s?.mode ?? 'ANY', dueAt: s?.dueAt ?? null, overdue: r.status === 'PENDING' && Boolean(s?.dueAt && s.dueAt < nowIso()) },
      mine: mine ? { via: mine.via, delegatedFrom: ref(c, mine.delegatedFrom) } : null,
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      ...approvalLabels(c.t, r),
      ...approvalFacts(c, r),
    };
  };
  /**
   * PHASE9 §11.9: period / amount / subject from the request snapshot — periodStart/periodEnd, else periodFrom/periodTo,
   * fromDate/toDate, date; label = periodLabel, else "start – end" (or the day); amount = totalAmount + currency;
   * subject = the record owner, else the requester.
   */
  const approvalFacts = (c: Caller, r: MRequest) => {
    const v = (r.snapshot ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof v[k] === 'string' && v[k] ? (v[k] as string) : null);
    const start = str('periodStart') ?? str('periodFrom') ?? str('fromDate') ?? str('date') ?? str('fromDay');
    const end = str('periodEnd') ?? str('periodTo') ?? str('toDate') ?? str('date') ?? str('toDay') ?? start;
    const period = start && end ? { start, end, label: str('periodLabel') ?? (start === end ? start : `${start} – ${end}`) } : null;
    const amount = typeof v.totalAmount === 'number' && str('currency') ? { value: v.totalAmount, currency: str('currency')! } : null;
    const subjectId = r.ownerUserId || r.requesterId;
    // §11.13: structured facts (master codes, ISO dates) — the client words them.
    const facts = {
      leaveTypeCode: r.entityKey === 'leave_request' ? str('typeCode') : null,
      from: str('fromDate') ?? str('periodFrom') ?? str('periodStart'),
      to: str('toDate') ?? str('periodTo') ?? str('periodEnd'),
      date: str('date'),
      days: typeof v.days === 'number' ? v.days : null,
      kindCode: r.entityKey === 'attendance_correction' ? str('kind') : null,
      reasonCode: str('reasonCode'),
      categoryCode: str('categoryCode'),
      purposeCode: str('purposeCode'),
      dueAt: str('dueAt'),
      number: str('number'),
    };
    // Simulator part 2 (§11.11): the parts of the title; `text` only for titles the person typed (task, dynamic record).
    const kind = str('kind') ?? str('planKind') ?? str('periodKind');
    const titleParts = {
      personName: userName(c.tenantId, subjectId) || str('ownerName') || str('userName'),
      customerName: str('customerName') ?? (r.entityKey === 'customer_verification' ? str('name') : null),
      number: str('number'),
      periodKind: !start ? null : kind === 'DAY' || kind === 'WEEK' || kind === 'MONTH' ? kind : ('RANGE' as const),
      text: DERIVED_TITLE.has(r.entityKey) ? null : r.title || null,
    };
    return { period, amount, subject: { id: subjectId, name: userName(c.tenantId, subjectId) ?? '—' }, facts, titleParts };
  };
  /** Server DERIVED_TITLE: core objects whose request title is only derived parts (titleParts.text null). */
  const DERIVED_TITLE = new Set(['leave_request', 'attendance_correction', 'plan', 'plan_change', 'visit', 'carry_forward', 'target', 'customer_verification', 'expense_claim']);
  /** §11.13: names of the Phase 9 core entities (server: en / hi / mr for every core entity). */
  const CORE_ENTITY_LABELS: Record<string, { en: string; hi: string; mr: string }> = {
    leave_request: { en: 'Leave request', hi: 'छुट्टी अनुरोध', mr: 'रजा विनंती' },
    attendance_correction: { en: 'Attendance correction', hi: 'उपस्थिति सुधार', mr: 'हजेरी दुरुस्ती' },
    expense_claim: { en: 'Expense claim', hi: 'व्यय दावा', mr: 'खर्च दावा' },
    task: { en: 'Task', hi: 'कार्य', mr: 'काम' },
    visit: { en: 'Visit', hi: 'विज़िट', mr: 'भेट' },
    plan: { en: 'Plan', hi: 'योजना', mr: 'योजना' },
    plan_change: { en: 'Plan change', hi: 'योजना परिवर्तन', mr: 'योजना बदल' },
  };
  /** §11.7.3: display labels of the codes (`{}` when there is none — the client falls back to the key). */
  const approvalLabels = (t: TStudio, r: MRequest) => {
    const e = t.entities.find((x) => x.key === r.entityKey);
    const wKey = e ? (published(e)?.body as { workflowKey?: string | null } | undefined)?.workflowKey : null;
    const w = wKey ? t.workflows.find((x) => x.key === wKey) : undefined;
    const body = w ? published(w)?.body : undefined;
    const stateLabels = (code: string | null) => (code ? (body?.states.find((x) => x.code === code)?.labels ?? {}) : {});
    return {
      entityLabels: e?.labels ?? CORE_ENTITY_LABELS[r.entityKey] ?? {},
      actionLabels: body?.transitions.find((x) => x.action === r.action)?.labels ?? {},
      fromStateLabels: stateLabels(r.fromState),
      toStateLabels: stateLabels(r.toState),
      ruleLabels: t.rules.find((x) => x.key === r.ruleKey)?.labels ?? {},
    };
  };
  /** §11.8.4: REMOVED approver rows are not participants. */
  const isParticipant = (r: MRequest, userId: string) => r.steps.some((s) => s.approvers.some((a) => a.userId === userId && a.status !== 'REMOVED'));
  const requestDetail = (c: Caller, r: MRequest) => {
    const rec = c.t.records.find((x) => x.id === r.recordId);
    const def = ruleDefOf(c.t, r);
    const pending = r.status === 'PENDING';
    const participant = r.requesterId === c.userId || isParticipant(r, c.userId);
    const canDecide_ = pending && myPending(r, c.userId).length > 0 && !(r.requesterId === c.userId && def.selfApproval === 'FORBIDDEN') && c.perms.has(ACT) && canDecide(c.tenantId, c.userId, r.ownerUserId);
    const schema = rec ? (defOfRecord(c.t, rec)?.schema ?? null) : null;
    // §11.8.4: LIVE for the requester and current pending approvers while pending; SNAPSHOT for other participants;
    // HIDDEN for rule managers who are not participants.
    const dataSource: 'LIVE' | 'SNAPSHOT' | 'HIDDEN' = !participant ? 'HIDDEN' : pending && (r.requesterId === c.userId || myPending(r, c.userId).length > 0) ? 'LIVE' : 'SNAPSHOT';
    return {
      ...inboxItem(c, r),
      ruleVersion: r.ruleVersion,
      comment: r.comment,
      decidedAt: r.decidedAt,
      record: { id: r.recordId, entityKey: r.entityKey, title: (rec && titleOf(c.t, rec)) || r.title, dataSource, data: dataSource === 'LIVE' ? (rec?.data ?? {}) : dataSource === 'SNAPSHOT' ? (r.snapshot ?? rec?.data ?? {}) : {}, stateKey: rec?.stateKey ?? null, version: rec?.version ?? 0, formKey: r.entityKey, formVersion: rec?.entityVersion ?? 0 },
      form: { key: r.entityKey, version: rec?.entityVersion ?? 0, schema },
      workflow: { key: r.workflowKey, version: r.workflowVersion },
      steps: r.steps.map((s) => ({
        index: s.index,
        mode: s.mode,
        status: s.status,
        startedAt: s.startedAt,
        dueAt: s.dueAt,
        escalationLevel: s.escalationLevel,
        approvers: s.approvers.map((a) => ({ userId: a.userId, name: userName(c.tenantId, a.userId) ?? '', status: a.status, via: a.via, delegatedFrom: ref(c, a.delegatedFrom), reason: a.reason, decidedAt: a.decidedAt })),
      })),
      history: [...r.actions].reverse().map((a) => ({ id: a.id, action: a.action, stepIndex: a.stepIndex, actor: ref(c, a.actorId), onBehalfOf: ref(c, a.onBehalfOf), comment: a.comment, details: a.details, createdAt: a.at })),
      can: { approve: canDecide_, reject: canDecide_, return: canDecide_, delegate: canDecide_ && def.delegationAllowed, comment: pending && participant, cancel: pending && r.requesterId === c.userId },
      // Simulator part 2 N4: stops only for `plan` requests (answered by the planning mock); none here.
      planStops: null,
      planStopsTruncated: false,
    };
  };
  const forbiddenReason = (reason: string, message: string, extra: Record<string, unknown> = {}) => err('FORBIDDEN', message, 403, { reason, ...extra });
  const logAction = (r: MRequest, action: string, actorId: string | null, comment: string | null, operationId: string | null, details: Record<string, unknown> = {}, onBehalfOf: string | null = null) =>
    r.actions.push({ id: uuid(), action, stepIndex: r.currentStep, actorId, onBehalfOf, comment, details, operationId, at: nowIso() });
  const actionResult = (r: MRequest, action: string, replayed = false) => ({ requestId: r.id, action, status: r.status, stepIndex: r.currentStep, replayed, version: r.version });

  /** Final decision: open steps / approvers closed, request decided (version + 1), the record resolved (§11.5). */
  const finish = (c: Caller, r: MRequest, status: 'APPROVED' | 'REJECTED' | 'RETURNED' | 'CANCELLED', comment: string | null) => {
    for (const s of r.steps) if (s.status === 'PENDING' || s.status === 'WAITING') s.status = status === 'APPROVED' ? 'APPROVED' : 'CANCELLED';
    for (const s of r.steps) for (const a of s.approvers) if (a.status === 'PENDING') a.status = 'SKIPPED';
    r.status = status;
    r.decidedAt = nowIso();
    r.version++;
    r.updatedAt = nowIso();
    const rec = c.t.records.find((x) => x.pendingApprovalId === r.id);
    if (rec) {
      const spec = wfVersionOf(c.t, rec);
      const t = spec?.transitions.find((x) => x.from === r.fromState && x.action === r.action);
      const from = rec.stateKey;
      let to = rec.stateKey;
      if (t && status === 'APPROVED') to = t.to;
      if (t && status === 'REJECTED' && t.rejectTo) to = t.rejectTo;
      if (to !== from) moveRecord(rec, to!);
      else {
        rec.pendingApprovalId = null;
        rec.version++;
        rec.updatedAt = nowIso();
      }
      // §11.8.2: approved values stay approved — the fields the rule read are locked until the next approval.
      if (status === 'APPROVED') rec.lockedFields = [...new Set([...(rec.lockedFields ?? []), ...ruleFields(ruleDefOf(c.t, r))])];
      releaseIfWatched(c.t, rec);
      hist(c.t, { recordId: rec.id, action: r.action, fromState: from, toState: to, outcome: status, actorId: c.userId, comment, approvalRequestId: r.id, workflowVersion: rec.workflowVersion ?? r.workflowVersion ?? 0 });
    }
    audit(c, `approval.${status.toLowerCase()}`, 'approval_request', r.id, comment, { status, recordId: r.recordId, entityKey: r.entityKey, stepIndex: r.currentStep }, { status: 'PENDING' });
  };

  /** §11.8.4 no stuck requests: CANCEL with `details.reason: NO_APPROVER`, audit `approval.stuck`, the record is free. */
  const stuck = (c: Caller, r: MRequest) => {
    logAction(r, 'CANCEL', null, null, null, { reason: 'NO_APPROVER', stepIndex: r.currentStep });
    finish(c, r, 'CANCELLED', null);
    audit(c, 'approval.stuck', 'approval_request', r.id, null, { ruleKey: r.ruleKey, stepIndex: r.currentStep });
  };

  /** One action, checked in the server's order (§11.6). */
  const act = (c: Caller, id: string, b: Record<string, unknown>) => {
    const sent = JSON.stringify([id, str(b.action), typeof b.comment === 'string' ? b.comment.trim() || null : null, b.delegateToUserId ?? null]);
    const action = str(b.action);
    if (!(APPROVAL_ACTIONS as readonly string[]).includes(action)) throw invalid('action', 'Invalid option');
    const operationId = str(b.operationId);
    if (!UUID_RE.test(operationId)) throw invalid('operationId', 'Invalid UUID');
    if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
    const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
    const prior = c.t.requests.flatMap((r) => r.actions.map((a) => ({ r, a }))).find((x) => x.a.operationId === operationId);
    if (prior) {
      if (prior.r.id !== id || prior.a.actorId !== c.userId || contentDiffers(c.t, operationId, sent)) throw operationIdReused();
      return actionResult(prior.r, prior.a.action, true);
    }
    rememberContent(c.t, operationId, sent);
    const r = c.t.requests.find((x) => x.id === id);
    if (!r) throw notFound('Approval request');
    const isRequester = r.requesterId === c.userId;
    const participant = isRequester || isParticipant(r, c.userId);
    if (!participant && !c.perms.has(PERMS.ruleManage[0])) throw notFound('Approval request');
    if (r.status !== 'PENDING') throw err('CONFLICT', 'This request was already decided', 409, { reason: 'ALREADY_DECIDED', status: r.status, currentVersion: r.version });
    if (r.version !== b.version) throw err('CONFLICT', 'The request moved on since you opened it. Reload and try again.', 409, { reason: 'REQUEST_CHANGED', currentVersion: r.version });
    const def = ruleDefOf(c.t, r);
    if (['REJECT', 'RETURN', 'DELEGATE', 'COMMENT'].includes(action) && !comment) throw err('VALIDATION_FAILED', 'Add a reason', 400, [{ path: 'comment', code: 'REQUIRED' }]);
    if (action === 'CANCEL') {
      if (!isRequester) throw forbiddenReason('NOT_REQUESTER', 'Only the requester can cancel');
      logAction(r, 'CANCEL', c.userId, comment || null, operationId);
      finish(c, r, 'CANCELLED', comment || null);
      return actionResult(r, action);
    }
    if (action === 'COMMENT') {
      if (!participant) throw forbiddenReason('NOT_APPROVER', 'You are not part of this request');
      logAction(r, 'COMMENT', c.userId, comment, operationId);
      r.updatedAt = nowIso();
      return actionResult(r, action);
    }
    if (isRequester && def.selfApproval === 'FORBIDDEN') throw forbiddenReason('SELF_APPROVAL_FORBIDDEN', 'You cannot decide your own request');
    if (!c.perms.has(ACT)) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: ACT });
    const step = r.steps[r.currentStep];
    const rows = myPending(r, c.userId);
    if (!step || !rows.length) throw forbiddenReason('NOT_APPROVER', 'You are not an approver of this step');
    if (!canDecide(c.tenantId, c.userId, r.ownerUserId)) throw forbiddenReason('NOT_APPROVER', 'This record is outside your data scope', { scope: 'OUT_OF_SCOPE' });
    const onBehalf = rows.find((x) => x.delegatedFrom)?.delegatedFrom ?? null;
    if (action === 'DELEGATE') {
      if (!def.delegationAllowed) throw err('CONFLICT', 'This rule does not allow delegation', 409, { reason: 'DELEGATION_NOT_ALLOWED' });
      const to = str(b.delegateToUserId);
      if (!to) throw err('VALIDATION_FAILED', 'Choose the person', 400, [{ path: 'delegateToUserId', code: 'REQUIRED' }]);
      if (to === c.userId || (to === r.requesterId && def.selfApproval === 'FORBIDDEN') || !canDecide(c.tenantId, to, r.ownerUserId)) throw err('VALIDATION_FAILED', 'This person cannot approve this request', 400, [{ path: 'delegateToUserId', code: 'NOT_ELIGIBLE' }]);
      const principal = rows[0].delegatedFrom ?? c.userId;
      addApprovers(c.tenantId, c.t, r, { ...def, delegationAllowed: false }, step, [{ userId: to, via: 'DELEGATED', delegatedFrom: principal, reason: { code: 'DELEGATED', params: { fromUserId: c.userId } } }]);
      logAction(r, 'DELEGATE', c.userId, comment, operationId, { toUserId: to }, onBehalf);
      r.updatedAt = nowIso();
      return actionResult(r, action);
    }
    const status = action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : 'RETURNED';
    for (const a of rows) {
      a.status = status;
      a.decidedAt = nowIso();
    }
    logAction(r, action, c.userId, comment || null, operationId, {}, onBehalf);
    if (action !== 'APPROVE') {
      step.status = status;
      finish(c, r, status as 'REJECTED' | 'RETURNED', comment || null);
      return actionResult(r, action);
    }
    let done = step.mode === 'ANY';
    if (!done) {
      const live = step.approvers.filter((a) => a.status !== 'REMOVED' && a.status !== 'SKIPPED');
      const principals = new Set(live.filter((a) => !a.delegatedFrom).map((a) => a.userId));
      const satisfied = new Set(live.filter((a) => a.status === 'APPROVED').map((a) => a.delegatedFrom ?? a.userId));
      done = [...principals].every((p) => satisfied.has(p));
    }
    if (!done) {
      r.updatedAt = nowIso();
      return actionResult(r, action);
    }
    step.status = 'APPROVED';
    for (const a of step.approvers) if (a.status === 'PENDING') a.status = 'SKIPPED';
    if (r.currentStep + 1 < r.steps.length) {
      r.currentStep++;
      r.version++;
      r.updatedAt = nowIso();
      // §11.8.4: a later step that turns out empty when it starts → the request is CANCELLED (approval.stuck).
      if (!startStep(c.tenantId, c.t, r, def, r.currentStep)) stuck(c, r);
      return actionResult(r, action);
    }
    finish(c, r, 'APPROVED', comment || null);
    return actionResult(r, action);
  };

  server
    /* ================= §1 masters (§11.2: beatplan_back src/masters) ================= */
    .on('GET', '/admin/masters', (req) => {
      const c = need(req, PERMS.mastersView);
      return c.t.lists.filter((l) => !l.deleted).sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key)).map((l) => listDto(c.t, l));
    })
    .on('POST', '/admin/masters', (req) => {
      const c = need(req, PERMS.mastersManage);
      const b = body(req);
      const key = str(b.key);
      if (!LIST_KEY_RE.test(key)) throw invalid('key', 'lower_snake_case, 2–64 characters');
      const ex = c.t.lists.find((l) => l.key === key);
      if (ex && !ex.deleted) throw err('DUPLICATE', 'A list with this key already exists', 409, { key });
      if (ex) throw err('DUPLICATE', 'This key belonged to a deleted list and cannot be reused', 409, { key, reason: 'KEY_RETIRED' });
      const parent = str(b.parentListKey) || null;
      if (parent) listOr404(c.t, parent);
      const reason = reasonOf(b);
      const l: MList = { id: uuid(), key, labels: labelsBody(b.labels, 'labels'), description: partialLabels(b.description), isSystem: false, allowCustom: b.allowCustom === true, parentListKey: parent, sortOrder: typeof b.sortOrder === 'number' ? b.sortOrder : 0, version: 1, updatedAt: nowIso() };
      c.t.lists.push(l);
      bumpConfig(c);
      audit(c, 'masters.list_created', 'master_list', l.id, reason, { key });
      save();
      return listDetail(c.t, l);
    })
    .on('GET', '/admin/masters/:key', (req) => {
      const c = need(req, PERMS.mastersView);
      return listDetail(c.t, listOr404(c.t, req.params.key));
    })
    .on('PATCH', '/admin/masters/:key', (req) => {
      const c = need(req, PERMS.mastersManage);
      const l = listOr404(c.t, req.params.key);
      const b = body(req);
      const reason = reasonOf(b);
      versionConflict(b, l.version, 'list');
      const before = { labels: l.labels, allowCustom: l.allowCustom, sortOrder: l.sortOrder };
      if (b.labels !== undefined) l.labels = labelsBody(b.labels, 'labels');
      if (b.description !== undefined) l.description = partialLabels(b.description);
      if (typeof b.allowCustom === 'boolean') l.allowCustom = b.allowCustom;
      if (typeof b.sortOrder === 'number') l.sortOrder = b.sortOrder;
      touch(l);
      bumpConfig(c);
      audit(c, 'masters.list_updated', 'master_list', l.id, reason, { labels: l.labels, allowCustom: l.allowCustom, sortOrder: l.sortOrder }, before);
      save();
      return listDetail(c.t, l);
    })
    .on('DELETE', '/admin/masters/:key', (req) => {
      const c = need(req, PERMS.mastersManage);
      const l = listOr404(c.t, req.params.key);
      const b = body(req);
      const reason = reasonOf(b);
      if (l.isSystem) throw err('CONFLICT', 'A system list cannot be deleted; deactivate its values instead', 409, { reason: 'SYSTEM_LIST' });
      versionConflict(b, l.version, 'list');
      const children = c.t.lists.filter((x) => x.parentListKey === l.key && !x.deleted).length;
      if (children) throw err('CONFLICT', 'Other lists depend on this list', 409, { reason: 'LIST_IN_USE', dependentLists: children });
      // §11.8.5: a list used by a form / entity / custom-field schema cannot be deleted
      const uses = (sch: FormSchema | null | undefined) => {
        let hit = false;
        if (sch) walkFields(sch.fields, (f) => { if (optionSource(f) === `master:${l.key}`) hit = true; });
        return hit;
      };
      const usedBy = [
        ...c.t.forms.filter((f) => uses(f.draft) || f.versions.some((v) => uses(v.body))).map((f) => ({ kind: 'form', key: f.key })),
        ...c.t.entities.filter((e) => uses(e.draft.schema) || e.versions.some((v) => uses(v.body.schema))).map((e) => ({ kind: 'entity', key: e.key })),
        ...c.t.customFields.filter((x) => x.versions.some((v) => uses(v.schema))).map((x) => ({ kind: 'customFields', key: x.target })),
      ];
      if (usedBy.length) throw err('CONFLICT', 'Forms or entities use this list', 409, { reason: 'LIST_IN_USE', usedBy });
      l.deleted = true;
      touch(l);
      bumpConfig(c);
      audit(c, 'masters.list_deleted', 'master_list', l.id, reason, null, { key: l.key });
      save();
      return { id: l.id, key: l.key, deleted: true };
    })
    .on('GET', '/admin/masters/:key/values', (req) => {
      const c = need(req, PERMS.mastersView);
      listOr404(c.t, req.params.key);
      const inc = (req.query.get('includeInactive') ?? 'true') !== 'false';
      const parent = req.query.get('parentValueId');
      return liveValues(c.t, req.params.key)
        .filter((v) => (inc || v.active) && (!parent || v.parentValueId === parent))
        .map(valueDto);
    })
    .on('POST', '/admin/masters/:key/values', (req) => {
      const c = need(req, PERMS.mastersManage);
      const l = listOr404(c.t, req.params.key);
      const b = body(req);
      const reason = reasonOf(b);
      const code = str(b.code);
      if (!CODE_RE.test(code)) throw invalid('code', 'letters, digits, _ . -; up to 64 characters');
      const color = colorOf(b.color);
      const parentValueId = checkParent(c.t, l, b.parentValueId);
      const ex = c.t.values.find((v) => v.listKey === l.key && v.code === code);
      if (ex && !ex.deleted) throw err('DUPLICATE', 'A value with this code already exists', 409, { code });
      const data = {
        labels: labelsBody(b.labels, 'labels'),
        color,
        metadata: metadataOf(b.metadata) ?? {},
        parentValueId: parentValueId ?? null,
        sortOrder: typeof b.sortOrder === 'number' ? b.sortOrder : Math.max(0, ...liveValues(c.t, l.key).map((x) => x.sortOrder)) + 10,
        active: b.active !== false,
        updatedAt: nowIso(),
      };
      // A deleted code comes back with the same id (records that stored the code keep resolving it).
      const v: MValue = ex ? Object.assign(ex, data, { deleted: false, version: ex.version + 1 }) : { id: uuid(), listKey: l.key, code, isSystem: false, version: 1, ...data };
      if (!ex) c.t.values.push(v);
      bumpConfig(c);
      audit(c, 'masters.value_created', 'master_value', v.id, reason, { list: l.key, code });
      save();
      return valueDto(v);
    })
    .on('POST', '/admin/masters/:key/values/reorder', (req) => {
      const c = need(req, PERMS.mastersManage);
      const l = listOr404(c.t, req.params.key);
      const b = body(req);
      const reason = reasonOf(b);
      const ids = Array.isArray(b.ids) ? (b.ids as unknown[]).map(String) : [];
      if (!ids.length) throw invalid('ids', 'Required');
      const live = liveValues(c.t, l.key);
      const unknown = ids.filter((id) => !live.some((v) => v.id === id));
      if (unknown.length || new Set(ids).size !== ids.length) throw invalid('ids', unknown.length ? `unknown: ${unknown.slice(0, 5).join(', ')}` : 'repeated ids');
      const order = [...ids, ...live.map((v) => v.id).filter((id) => !ids.includes(id))];
      order.forEach((id, i) => {
        const v = live.find((x) => x.id === id)!;
        if (v.sortOrder !== (i + 1) * 10) {
          v.sortOrder = (i + 1) * 10;
          touch(v);
        }
      });
      bumpConfig(c);
      audit(c, 'masters.values_reordered', 'master_list', l.id, reason, { order });
      save();
      return liveValues(c.t, l.key).map(valueDto);
    })
    .on('GET', '/admin/masters/:key/values/export.csv', (req) => {
      const c = need(req, PERMS.mastersView);
      const l = listOr404(c.t, req.params.key);
      const parentCode = (id: string | null) => c.t.values.find((v) => v.id === id)?.code ?? '';
      const rows = liveValues(c.t, l.key).map((v) => [
        v.code,
        v.labels.en ?? '',
        v.labels.hi ?? '',
        v.labels.mr ?? '',
        v.color ?? '',
        v.active ? 'true' : 'false',
        v.sortOrder,
        v.parentValueId ? parentCode(v.parentValueId) : '',
        Object.keys(v.metadata).length ? JSON.stringify(v.metadata) : '',
      ]);
      return new Response(toCsv(MASTER_CSV_HEADER, rows), { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="master-${l.key}.csv"` } });
    })
    .on('POST', '/admin/masters/:key/values/import', (req) => {
      const c = need(req, PERMS.mastersManage);
      const b = body(req);
      const csv = typeof b.csv === 'string' ? b.csv : '';
      if (!csv) throw invalid('csv', 'Required');
      const dryRun = b.dryRun === true;
      const reason = reasonOf(b);
      const { header, rows } = csvObjects(csv);
      const missing = ['code', 'label_en'].filter((h) => !header.includes(h));
      if (missing.length) throw err('VALIDATION_FAILED', 'The header row is missing columns', 400, { reason: 'CSV_HEADER', missing, expected: MASTER_CSV_HEADER });
      if (rows.length > 2000) throw err('VALIDATION_FAILED', 'Too many rows', 400, { reason: 'TOO_MANY_ROWS' });
      const l = listOr404(c.t, req.params.key);
      const byCode = new Map(c.t.values.filter((v) => v.listKey === l.key).map((v) => [v.code, v]));
      const parentByCode = l.parentListKey ? new Map(liveValues(c.t, l.parentListKey).map((p) => [p.code, p.id])) : null;
      const errors: { row: number; field: string; code: string; message: string }[] = [];
      const seen = new Set<string>();
      const plans: { code: string; data: Partial<MValue>; existing: MValue | undefined }[] = [];
      rows.forEach((r, i) => {
        const row = i + 2;
        const bad = (field: string, code: string, message: string) => void errors.push({ row, field, code, message });
        const code = (r.code ?? '').trim();
        if (!CODE_RE.test(code)) return bad('code', 'INVALID', 'invalid code');
        if (seen.has(code)) return bad('code', 'DUPLICATE', 'code repeated in the file');
        seen.add(code);
        const en = (r.label_en ?? '').trim();
        if (!en) return bad('label_en', 'REQUIRED', 'English label is required');
        const color = (r.color ?? '').trim();
        if (color && !COLOR_RE.test(color)) return bad('color', 'INVALID', 'expected #RRGGBB');
        const activeRaw = (r.active ?? '').trim().toLowerCase();
        if (activeRaw && !['true', 'false', '1', '0', 'yes', 'no'].includes(activeRaw)) return bad('active', 'INVALID', 'expected true / false');
        const sortRaw = (r.sort_order ?? '').trim();
        if (sortRaw && !/^\d{1,6}$/.test(sortRaw)) return bad('sort_order', 'INVALID', 'expected a whole number');
        let metadata: Record<string, unknown> | undefined;
        const metaRaw = (r.metadata ?? '').trim();
        if (metaRaw) {
          try {
            const m: unknown = JSON.parse(metaRaw);
            if (!m || typeof m !== 'object' || Array.isArray(m) || metaRaw.length > 4000) throw new Error('bad');
            metadata = m as Record<string, unknown>;
          } catch {
            return bad('metadata', 'INVALID', 'expected a JSON object');
          }
        }
        let parentValueId: string | undefined;
        const pc = (r.parent_code ?? '').trim();
        if (pc) {
          if (!parentByCode) return bad('parent_code', 'INVALID', 'this list has no parent list');
          parentValueId = parentByCode.get(pc);
          if (!parentValueId) return bad('parent_code', 'UNKNOWN', 'unknown parent code');
        }
        const labels: Labels = { en, ...((r.label_hi ?? '').trim() ? { hi: r.label_hi.trim() } : {}), ...((r.label_mr ?? '').trim() ? { mr: r.label_mr.trim() } : {}) };
        const data: Partial<MValue> = { labels };
        if (color) data.color = color;
        if (activeRaw) data.active = ['true', '1', 'yes'].includes(activeRaw);
        if (sortRaw) data.sortOrder = Number(sortRaw);
        if (metadata) data.metadata = metadata;
        if (parentValueId !== undefined) data.parentValueId = parentValueId;
        plans.push({ code, data, existing: byCode.get(code) });
      });
      let created = 0;
      let updated = 0;
      let unchanged = 0;
      let nextSort = Math.max(0, ...liveValues(c.t, l.key).map((v) => v.sortOrder)) + 10;
      for (const p of plans) {
        const e = p.existing;
        const live = e && !e.deleted;
        if (live && Object.entries(p.data).every(([k, v]) => JSON.stringify(e[k as keyof MValue]) === JSON.stringify(v))) {
          unchanged++;
          continue;
        }
        if (live) updated++;
        else created++;
        if (dryRun || errors.length) continue;
        if (e) Object.assign(e, p.data, { deleted: false, version: e.version + 1, updatedAt: nowIso() });
        else
          c.t.values.push({ id: uuid(), listKey: l.key, code: p.code, labels: p.data.labels!, color: p.data.color ?? null, metadata: p.data.metadata ?? {}, parentValueId: p.data.parentValueId ?? null, sortOrder: p.data.sortOrder ?? (nextSort += 10), active: p.data.active ?? true, isSystem: false, version: 1, updatedAt: nowIso() });
      }
      if (!dryRun && !errors.length && created + updated > 0) {
        bumpConfig(c);
        audit(c, 'masters.values_imported', 'master_list', l.id, reason, { created, updated });
        save();
      }
      return { dryRun: dryRun || errors.length > 0, rows: rows.length, created, updated, unchanged, errors };
    })
    .on('PATCH', '/admin/masters/:key/values/:id', (req) => {
      const c = need(req, PERMS.mastersManage);
      const l = listOr404(c.t, req.params.key);
      const v = c.t.values.find((x) => x.id === req.params.id && x.listKey === l.key && !x.deleted);
      if (!v) throw notFound('Value');
      const b = body(req);
      const reason = reasonOf(b);
      versionConflict(b, v.version, 'value');
      const parent = b.parentValueId !== undefined ? checkParent(c.t, l, b.parentValueId) : undefined;
      const before = { labels: v.labels, color: v.color, active: v.active, sortOrder: v.sortOrder };
      if (b.labels !== undefined) v.labels = labelsBody(b.labels, 'labels');
      if (b.color !== undefined) v.color = colorOf(b.color);
      const meta = metadataOf(b.metadata);
      if (meta) v.metadata = meta;
      if (parent !== undefined) v.parentValueId = parent;
      if (typeof b.sortOrder === 'number') v.sortOrder = b.sortOrder;
      if (typeof b.active === 'boolean') v.active = b.active;
      touch(v);
      bumpConfig(c);
      audit(c, b.active === false && before.active ? 'masters.value_deactivated' : 'masters.value_updated', 'master_value', v.id, reason, { labels: v.labels, color: v.color, active: v.active, sortOrder: v.sortOrder }, before);
      save();
      return valueDto(v);
    })
    .on('DELETE', '/admin/masters/:key/values/:id', (req) => {
      const c = need(req, PERMS.mastersManage);
      const l = listOr404(c.t, req.params.key);
      const v = c.t.values.find((x) => x.id === req.params.id && x.listKey === l.key && !x.deleted);
      if (!v) throw notFound('Value');
      const b = body(req);
      const reason = reasonOf(b);
      if (v.isSystem) throw err('CONFLICT', 'A system value cannot be deleted; deactivate it instead', 409, { reason: 'SYSTEM_VALUE' });
      versionConflict(b, v.version, 'value');
      const dependents = c.t.values.filter((x) => x.parentValueId === v.id && !x.deleted).length;
      if (dependents) throw err('CONFLICT', 'Values of a dependent list point to this value', 409, { reason: 'VALUE_IN_USE', dependentValues: dependents });
      v.deleted = true;
      touch(v);
      bumpConfig(c);
      audit(c, 'masters.value_deleted', 'master_value', v.id, reason, null, { list: l.key, code: v.code });
      save();
      return { id: v.id, code: v.code, deleted: true };
    })

    /* ================= §11.9.1 master values for filling forms (any signed-in user) ================= */
    .on('GET', '/masters/:key/values', (req) => {
      const c = anyUser(req);
      const extra = [...req.query.keys()].filter((k) => k !== 'parentCode' && k !== 'parentValueId');
      if (extra.length) throw invalid(extra[0], `Unrecognized key: "${extra[0]}"`);
      if (!LIST_KEY_RE.test(req.params.key)) throw notFound('List');
      const l = listOr404(c.t, req.params.key);
      const parentCode = req.query.get('parentCode');
      const parentValueId = req.query.get('parentValueId');
      const notAllowed = [...(parentCode !== null ? ['parentCode'] : []), ...(parentValueId !== null ? ['parentValueId'] : [])];
      if (notAllowed.length && !l.parentListKey) throw err('VALIDATION_FAILED', 'This list has no parent list', 400, notAllowed.map((path) => ({ path, code: 'NOT_ALLOWED', message: 'not a dependent list' })));
      const parents = l.parentListKey ? liveValues(c.t, l.parentListKey) : [];
      const codeOf = (id: string | null) => (id ? (parents.find((x) => x.id === id)?.code ?? null) : null);
      const parentId = parentCode !== null ? (parents.find((x) => x.code === parentCode)?.id ?? '\u0000') : null;
      const values = liveValues(c.t, l.key)
        .filter((v) => v.active && (parentValueId === null || v.parentValueId === parentValueId) && (parentId === null || v.parentValueId === parentId))
        .map((v) => ({ id: v.id, code: v.code, labels: v.labels, color: v.color, metadata: v.metadata ?? {}, parentValueId: v.parentValueId, parentCode: codeOf(v.parentValueId), sortOrder: v.sortOrder }));
      return { listKey: l.key, labels: l.labels, parentListKey: l.parentListKey, values };
    })
    /* ================= §11.9.2 terminology of the signed-in person ================= */
    .on('GET', '/me/terminology', (req) => {
      const c = anyUser(req);
      const extra = [...req.query.keys()].filter((k) => k !== 'lang');
      if (extra.length) throw invalid(extra[0], `Unrecognized key: "${extra[0]}"`);
      const lang = req.query.get('lang') ?? 'en';
      if (lang !== 'en' && lang !== 'hi' && lang !== 'mr') throw invalid('lang', 'en, hi or mr');
      const view = termView(c.t);
      const terms: Record<string, string> = {};
      const labels: Record<string, Partial<Labels>> = {};
      for (const x of view.terms) {
        terms[x.key] = x.effective[lang];
        labels[x.key] = x.effective;
      }
      return { language: lang, fallbackLanguage: 'en', version: view.version, configVersion: c.t.configVersion, terms, labels };
    })

    /* ================= §1 terminology ================= */
    .on('GET', '/admin/terminology', (req) => {
      const c = need(req, PERMS.terminologyView);
      return termView(c.t);
    })
    .on('PUT', '/admin/terminology', (req) => {
      const c = need(req, PERMS.terminologyManage);
      const b = body(req);
      const reason = reasonOf(b);
      const terms = b.terms;
      if (!terms || typeof terms !== 'object' || Array.isArray(terms)) throw invalid('terms', 'Required');
      if (typeof b.version !== 'number') throw invalid('version', 'Required');
      if (b.version !== c.t.terms.version) throw err('CONFLICT', 'Terminology was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: c.t.terms.version });
      const unknown = Object.keys(terms).filter((k) => !TERM_CATALOGUE.some((x) => x.key === k));
      if (unknown.length) throw err('VALIDATION_FAILED', 'Unknown terminology keys', 400, unknown.map((k) => ({ path: `terms.${k}`, message: 'unknown term key' })));
      const next: TStudio['terms']['overrides'] = {};
      for (const [k, v] of Object.entries(terms as Record<string, unknown>)) {
        const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
        const row: { en?: string; hi?: string; mr?: string } = {};
        for (const lang of ['en', 'hi', 'mr'] as const) {
          const s2 = str(o[lang]).slice(0, 120);
          if (s2) row[lang] = s2;
        }
        if (Object.keys(row).length) next[k] = row;
      }
      const before = c.t.terms.overrides;
      if (JSON.stringify(before) !== JSON.stringify(next)) {
        c.t.terms = { version: c.t.terms.version + 1, overrides: next };
        bumpConfig(c);
        audit(c, 'terminology.updated', 'tenant', null, reason, next, before);
        save();
      }
      return termView(c.t);
    });

  /* ================= studio: shared checks ================= */
  const issuesError = (message: string, issues: Problem[]) => err('VALIDATION_FAILED', message, 400, issues.map((p) => ({ path: p.path, code: p.code, params: p.params ?? {} })));
  /** §11.1 / §11.3 save-time check: engine issues + referenced master lists / entities exist; paths `<prefix>.<issue>`. */
  const checkSchemaOr400 = (t: TStudio, input: unknown, prefix: string): FormSchema => {
    let schema: FormSchema;
    try {
      schema = migrate(input);
    } catch {
      throw issuesError('Unsupported form schema version', [{ path: `${prefix}.schemaVersion`, code: 'UNSUPPORTED_VERSION' }]);
    }
    const issues: Problem[] = checkSchema(schema);
    if (!issues.length) {
      const masters = new Set<string>();
      const entities = new Set<string>();
      walkFields(schema.fields, (f) => {
        if (typeof f.options === 'string' && f.options.startsWith('master:')) masters.add(f.options.slice(7));
        if (f.lookup?.master) masters.add(f.lookup.master);
        if (f.lookup?.entity && !CORE_TARGETS.has(f.lookup.entity)) entities.add(f.lookup.entity);
      });
      for (const m of masters) if (!t.lists.some((l) => l.key === m && !l.deleted)) issues.push({ path: 'fields', code: 'MASTER_NOT_FOUND', params: { list: m } });
      for (const e of entities) if (!t.entities.some((x) => x.key === e)) issues.push({ path: 'fields', code: 'ENTITY_NOT_FOUND', params: { entity: e } });
    }
    if (issues.length) throw issuesError('The form definition has errors', issues.map((i) => ({ ...i, path: i.path ? `${prefix}.${i.path}` : prefix })));
    return schema;
  };
  /** LanguageLabels (every language optional, as the server). */
  const looseLabels = (v: unknown, path: string): Labels => {
    if (v === undefined || v === null) return { en: '' };
    if (typeof v !== 'object' || Array.isArray(v)) throw invalid(path, 'Expected { en, hi, mr }');
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!['en', 'hi', 'mr'].includes(k)) throw invalid(`${path}.${k}`, 'Unrecognized key');
    return { en: str(o.en), ...(str(o.hi) && { hi: str(o.hi) }), ...(str(o.mr) && { mr: str(o.mr) }) };
  };
  const strictKeys = (b: Record<string, unknown>, allowed: string[], prefix = '') => {
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw invalid(prefix ? `${prefix}.${k}` : k, 'Unrecognized key');
  };
  const FIELD_KEY_RE = /^[a-z][a-zA-Z0-9_]{0,63}$/;
  const TREES = new Set(['ORG_REPORTING', 'TERRITORY']);
  const fieldKeys = (v: unknown, path: string, max: number): string[] => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > max) throw invalid(path, `At most ${max} field keys`);
    return v.map((k, i) => {
      if (typeof k !== 'string' || !FIELD_KEY_RE.test(k)) throw invalid(`${path}.${i}`, 'Invalid field key');
      return k;
    });
  };
  /** EntityDefinition (strict) → checked definition; 400 with `definition.*` paths. */
  const checkDefinition = (t: TStudio, key: string, input: unknown): EntityDefinition => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('definition', 'Required');
    const d = input as Record<string, unknown>;
    strictKeys(d, ['schema', 'titleTemplate', 'searchFields', 'listColumns', 'relations', 'workflowKey', 'nodeTreeKey', 'ownerMode', 'editPolicy', 'autoNumber', 'mobileOffline'], 'definition');
    const schema = checkSchemaOr400(t, d.schema, 'definition.schema');
    if (d.titleTemplate !== undefined && (typeof d.titleTemplate !== 'string' || d.titleTemplate.length > 200)) throw invalid('definition.titleTemplate', 'At most 200 characters');
    const relationsIn = d.relations ?? [];
    if (!Array.isArray(relationsIn) || relationsIn.length > 20) throw invalid('definition.relations', 'At most 20 relations');
    const relations = relationsIn.map((r, i) => {
      const o = (r ?? {}) as Record<string, unknown>;
      strictKeys(o, ['key', 'labels', 'target', 'cardinality'], `definition.relations.${i}`);
      if (typeof o.key !== 'string' || !FIELD_KEY_RE.test(o.key)) throw invalid(`definition.relations.${i}.key`, 'Invalid key');
      const target = str(o.target);
      if (target.length < 2 || target.length > 40) throw invalid(`definition.relations.${i}.target`, 'Required');
      const cardinality = o.cardinality === undefined ? 'MANY' : o.cardinality;
      if (cardinality !== 'ONE' && cardinality !== 'MANY') throw invalid(`definition.relations.${i}.cardinality`, 'ONE or MANY');
      return { key: o.key, labels: looseLabels(o.labels, `definition.relations.${i}.labels`), target, cardinality: cardinality as 'ONE' | 'MANY' };
    });
    // Phase 10 §11.2: offline on the phone — a boolean, stored only when true.
    if (d.mobileOffline !== undefined && typeof d.mobileOffline !== 'boolean') throw invalid('definition.mobileOffline', 'Expected a boolean');
    const ownerMode = d.ownerMode === undefined ? 'CREATOR' : d.ownerMode;
    if (ownerMode !== 'CREATOR' && ownerMode !== 'ASSIGNED') throw invalid('definition.ownerMode', 'CREATOR or ASSIGNED');
    // §11.9.3 EntityAutoNumber (strict): field, pattern 1–60, prefix?, reset NEVER | YEARLY | MONTHLY.
    let autoNumber: EntityDefinition['autoNumber'] = null;
    if (d.autoNumber !== undefined && d.autoNumber !== null) {
      const a = d.autoNumber as Record<string, unknown>;
      if (typeof a !== 'object' || Array.isArray(a)) throw invalid('definition.autoNumber', 'Expected an object');
      strictKeys(a, ['field', 'pattern', 'prefix', 'reset'], 'definition.autoNumber');
      if (typeof a.field !== 'string' || !FIELD_KEY_RE.test(a.field)) throw invalid('definition.autoNumber.field', 'Invalid field key');
      if (typeof a.pattern !== 'string' || a.pattern.length < 1 || a.pattern.length > 60) throw invalid('definition.autoNumber.pattern', '1–60 characters');
      if (a.prefix !== undefined && (typeof a.prefix !== 'string' || !AUTO_NUMBER_PREFIX_RE.test(a.prefix))) throw invalid('definition.autoNumber.prefix', 'Invalid');
      const reset = a.reset === undefined ? 'NEVER' : a.reset;
      if (reset !== 'NEVER' && reset !== 'YEARLY' && reset !== 'MONTHLY') throw invalid('definition.autoNumber.reset', 'Invalid option');
      autoNumber = { field: a.field, pattern: a.pattern, ...(a.prefix !== undefined ? { prefix: a.prefix as string } : {}), reset };
    }
    const def: EntityDefinition = {
      schema,
      titleTemplate: typeof d.titleTemplate === 'string' ? d.titleTemplate : '',
      searchFields: fieldKeys(d.searchFields, 'definition.searchFields', 10),
      listColumns: fieldKeys(d.listColumns, 'definition.listColumns', 12),
      relations,
      workflowKey: str(d.workflowKey) || null,
      nodeTreeKey: str(d.nodeTreeKey) || null,
      ownerMode,
      ...(d.editPolicy !== undefined ? { editPolicy: d.editPolicy as EntityDefinition['editPolicy'] } : {}),
      autoNumber,
      ...(d.mobileOffline === true ? { mobileOffline: true } : {}),
    };
    const issues = definitionIssues(def).map((i) => ({ ...i, path: `definition.${i.path}` }));
    def.relations.forEach((r, i) => {
      if (CORE_TARGETS.has(r.target) || r.target === key) return;
      if (!t.entities.some((e) => e.key === r.target)) issues.push({ path: `definition.relations.${i}.target`, code: 'ENTITY_NOT_FOUND', params: { entity: r.target } });
    });
    if (def.nodeTreeKey && !TREES.has(def.nodeTreeKey)) issues.push({ path: 'definition.nodeTreeKey', code: 'TREE_NOT_FOUND', params: { tree: def.nodeTreeKey } });
    if (def.workflowKey && !t.workflows.some((w) => w.key === def.workflowKey && published(w))) issues.push({ path: 'definition.workflowKey', code: 'WORKFLOW_NOT_FOUND', params: { workflow: def.workflowKey } });
    if (issues.length) throw issuesError('The entity definition has errors', issues);
    return def;
  };
  const EMPTY_DEFINITION = (): EntityDefinition => ({ schema: { schemaVersion: 1, fields: [] }, titleTemplate: '', searchFields: [], listColumns: [], relations: [], workflowKey: null, nodeTreeKey: null, ownerMode: 'CREATOR', autoNumber: null });
  const statusChange = (c: Caller, d: { status: Status; version: number; updatedAt: string; versions: unknown[] }, b: Record<string, unknown>, active: boolean) => {
    strictKeys(b, ['version', 'reason']);
    checkVersion(b, d.version);
    const reason = reasonOf(b);
    if (active && !d.versions.length) throw err('CONFLICT', 'Publish it first', 409, { reason: 'NOT_PUBLISHED' });
    const status: Status = active ? 'ACTIVE' : 'INACTIVE';
    if (d.status === status) throw err('CONFLICT', `It is already ${status}`, 409, { reason: 'NO_CHANGE' });
    d.status = status;
    touch(d);
    bumpConfig(c);
    return reason;
  };
  const publishBody = (b: Record<string, unknown>, extra: string[] = []) => {
    strictKeys(b, ['version', 'reason', 'dryRun', ...extra]);
    return { reason: reasonOf(b), dryRun: b.dryRun === true, acceptBreaking: b.acceptBreaking === true };
  };
  const newVersion = <B>(d: { versions: MVersion<B>[] }, body: B, c: Caller, reason: string) => {
    const v = (d.versions[d.versions.length - 1]?.version ?? 0) + 1;
    d.versions.push({ version: v, body: structuredClone(body), publishedAt: nowIso(), publishedBy: c.userId, reason });
    return v;
  };

  server
    /* ================= §11.3 entity studio ================= */
    .on('GET', '/admin/studio/entities', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      return [...c.t.entities].sort((a, b) => a.key.localeCompare(b.key)).map((e) => entitySummary(c.t, e));
    })
    .on('POST', '/admin/studio/entities', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const b = body(req);
      strictKeys(b, ['key', 'labels', 'pluralLabels', 'icon', 'definition', 'reason']);
      const key = str(b.key);
      if (!ENTITY_KEY_RE.test(key)) throw invalid('key', 'lower_snake_case, 2–40 characters');
      const reason = reasonOf(b);
      if (c.t.entities.some((e) => e.key === key)) throw err('DUPLICATE', 'An entity with this key already exists', 409, { key });
      if (CORE_TARGETS.has(key)) throw issuesError('This key is reserved', [{ path: 'key', code: 'RESERVED_KEY' }]);
      const def = b.definition === undefined ? EMPTY_DEFINITION() : checkDefinition(c.t, key, b.definition);
      const e: MEntity = { id: uuid(), key, labels: looseLabels(b.labels, 'labels'), pluralLabels: looseLabels(b.pluralLabels, 'pluralLabels'), icon: str(b.icon) || null, status: 'DRAFT', draft: def, draftDirty: b.definition !== undefined, versions: [], version: 1, updatedAt: nowIso() };
      c.t.entities.push(e);
      bumpConfig(c);
      audit(c, 'entity.created', 'dynamic_entity', e.id, reason, { key });
      save();
      return entityDetail(c.t, e);
    })
    .on('GET', '/admin/studio/entities/:key', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      return entityDetail(c.t, entityOr404(c.t, req.params.key));
    })
    .on('PATCH', '/admin/studio/entities/:key', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const b = body(req);
      strictKeys(b, ['labels', 'pluralLabels', 'icon', 'definition', 'version', 'reason']);
      checkVersion(b, e.version);
      const reason = reasonOf(b);
      if (b.labels !== undefined) e.labels = looseLabels(b.labels, 'labels');
      if (b.pluralLabels !== undefined) e.pluralLabels = looseLabels(b.pluralLabels, 'pluralLabels');
      if (b.icon !== undefined) e.icon = str(b.icon) || null;
      if (b.definition !== undefined) {
        e.draft = checkDefinition(c.t, e.key, b.definition);
        e.draftDirty = true;
      }
      touch(e);
      bumpConfig(c);
      audit(c, 'entity.draft_saved', 'dynamic_entity', e.id, reason);
      save();
      return entityDetail(c.t, e);
    })
    .on('POST', '/admin/studio/entities/:key/publish', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const b = body(req);
      const { reason, dryRun, acceptBreaking } = publishBody(b, ['acceptBreaking']);
      checkVersion(b, e.version);
      if (!e.draft.schema.fields.length) throw issuesError('Add at least one field before publishing', [{ path: 'definition.schema.fields', code: 'REQUIRED' }]);
      const draft = checkDefinition(c.t, e.key, e.draft);
      const prev = published(e);
      const records = liveRecords(c.t, e.key).length;
      const diff = diffSchemas(prev?.body.schema, draft.schema);
      const breaking = breakingChanges(diff, draft.schema, records > 0, prev?.body.schema);
      const live = liveRecords(c.t, e.key);
      const byVersion = [...new Set(live.map((r) => r.entityVersion))].sort((x, y) => x - y).map((v) => ({ version: v, records: live.filter((r) => r.entityVersion === v).length }));
      // §11.8.2: a field that becomes unique while records repeat a value → duplicates (publish refused, 409)
      const wasUnique = new Set(prev ? uniqueFields(prev.body.schema) : []);
      const duplicates = uniqueFields(draft.schema)
        .filter((f) => !wasUnique.has(f))
        .map((field) => {
          const seen = new Map<string, number>();
          for (const r of live) {
            const n = uniqueNorm(r.data[field]);
            if (n) seen.set(n, (seen.get(n) ?? 0) + 1);
          }
          return { field, values: [...seen].filter(([, n]) => n > 1).map(([v]) => v).slice(0, 20) };
        })
        .filter((d) => d.values.length);
      const older = prev ? live.filter((r) => r.entityVersion < prev.version).length : 0;
      const result = { dryRun, fromVersion: prev?.version ?? null, toVersion: (prev?.version ?? 0) + 1, diff, breaking, impact: { records, recordsOnOlderVersions: older, byVersion, duplicates } };
      if (dryRun) return result;
      if (duplicates.length) throw err('CONFLICT', 'Repeated values block the unique constraint', 409, { reason: 'UNIQUE_DUPLICATES', duplicates });
      if (breaking.length && !acceptBreaking) throw err('CONFLICT', 'The new version has breaking changes; confirm them to publish', 409, { reason: 'BREAKING_CHANGES', breaking });
      newVersion(e, draft, c, reason);
      const first = e.status === 'DRAFT';
      if (first) e.status = 'ACTIVE';
      e.draftDirty = false;
      touch(e);
      if (first) mockSetGeneratedPermissions(c.tenantId, e.key, generatedPerms(e));
      bumpConfig(c);
      audit(c, 'entity.published', 'dynamic_entity', e.id, reason, { version: result.toVersion, diff });
      save();
      return { ...result, entity: entitySummary(c.t, e) };
    })
    .on('POST', '/admin/studio/entities/:key/deactivate', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const reason = statusChange(c, e, body(req), false);
      mockSetGeneratedPermissions(c.tenantId, e.key, generatedPerms(e), false);
      audit(c, 'entity.deactivated', 'dynamic_entity', e.id, reason);
      save();
      return entityDetail(c.t, e);
    })
    .on('POST', '/admin/studio/entities/:key/activate', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const reason = statusChange(c, e, body(req), true);
      mockSetGeneratedPermissions(c.tenantId, e.key, generatedPerms(e));
      audit(c, 'entity.activated', 'dynamic_entity', e.id, reason);
      save();
      return entityDetail(c.t, e);
    })

    /* ================= §11.4 form studio ================= */
    .on('GET', '/admin/studio/forms', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      return [...c.t.forms].sort((a, b) => a.key.localeCompare(b.key)).map((f) => formSummary(c.t, f));
    })
    .on('POST', '/admin/studio/forms', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const b = body(req);
      strictKeys(b, ['key', 'labels', 'description', 'purpose', 'entityKey', 'schema', 'reason']);
      const key = str(b.key);
      if (!FORM_KEY_RE.test(key)) throw invalid('key', 'lower_snake_case, 2–64 characters');
      const purpose = b.purpose === undefined ? 'custom' : str(b.purpose);
      if (!FORM_PURPOSES.includes(purpose)) throw invalid('purpose', 'custom, visit, task, claim or entity');
      const reason = reasonOf(b);
      if (c.t.forms.some((f) => f.key === key)) throw err('DUPLICATE', 'A form with this key already exists', 409, { key });
      const entityKey = str(b.entityKey) || null;
      if (purpose === 'entity' && !entityKey) throw issuesError('Choose the entity the form is about', [{ path: 'entityKey', code: 'REQUIRED' }]);
      if (purpose !== 'entity' && entityKey) throw issuesError('Only entity forms are bound to an entity', [{ path: 'entityKey', code: 'NOT_ALLOWED' }]);
      if (entityKey && !c.t.entities.some((e) => e.key === entityKey)) throw issuesError('Unknown entity', [{ path: 'entityKey', code: 'ENTITY_NOT_FOUND', params: { entity: entityKey } }]);
      const schema = b.schema === undefined ? structuredClone(EMPTY_SCHEMA) : checkSchemaOr400(c.t, b.schema, 'schema');
      const f: MForm = { id: uuid(), key, labels: looseLabels(b.labels, 'labels'), description: partialLabels(b.description), purpose, entityKey, status: 'DRAFT', draft: schema, draftDirty: b.schema !== undefined, versions: [], version: 1, updatedAt: nowIso() };
      c.t.forms.push(f);
      bumpConfig(c);
      audit(c, 'form.created', 'form_definition', f.id, reason, { key, purpose });
      save();
      return formDetail(c.t, f);
    })
    .on('GET', '/admin/studio/forms/:key', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      return formDetail(c.t, formOr404(c.t, req.params.key));
    })
    .on('PATCH', '/admin/studio/forms/:key', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const f = formOr404(c.t, req.params.key);
      const b = body(req);
      strictKeys(b, ['labels', 'description', 'schema', 'version', 'reason']);
      checkVersion(b, f.version);
      const reason = reasonOf(b);
      if (b.labels !== undefined) f.labels = looseLabels(b.labels, 'labels');
      if (b.description !== undefined) f.description = partialLabels(b.description);
      if (b.schema !== undefined) {
        f.draft = checkSchemaOr400(c.t, b.schema, 'schema');
        f.draftDirty = true;
      }
      touch(f);
      bumpConfig(c);
      audit(c, 'form.draft_saved', 'form_definition', f.id, reason);
      save();
      return formDetail(c.t, f);
    })
    .on('POST', '/admin/studio/forms/:key/publish', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const f = formOr404(c.t, req.params.key);
      const b = body(req);
      const { reason, dryRun } = publishBody(b);
      checkVersion(b, f.version);
      if (!f.draft.fields.length) throw issuesError('Add at least one field before publishing', [{ path: 'schema.fields', code: 'REQUIRED' }]);
      const draft = checkSchemaOr400(c.t, f.draft, 'schema');
      const prev = published(f);
      const diff = diffSchemas(prev?.body, draft);
      const result = { dryRun, fromVersion: prev?.version ?? null, toVersion: (prev?.version ?? 0) + 1, diff, breaking: [], impact: { submissions: c.t.submissions.filter((x) => x.formKey === f.key).length } };
      if (dryRun) return result;
      newVersion(f, draft, c, reason);
      if (f.status === 'DRAFT') f.status = 'ACTIVE';
      f.draftDirty = false;
      touch(f);
      bumpConfig(c);
      audit(c, 'form.published', 'form_definition', f.id, reason, { version: result.toVersion, diff });
      save();
      return { ...result, form: formSummary(c.t, f) };
    })
    .on('POST', '/admin/studio/forms/:key/deactivate', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const f = formOr404(c.t, req.params.key);
      const reason = statusChange(c, f, body(req), false);
      audit(c, 'form.deactivated', 'form_definition', f.id, reason);
      save();
      return formDetail(c.t, f);
    })
    .on('POST', '/admin/studio/forms/:key/activate', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const f = formOr404(c.t, req.params.key);
      const reason = statusChange(c, f, body(req), true);
      audit(c, 'form.activated', 'form_definition', f.id, reason);
      save();
      return formDetail(c.t, f);
    })

    /* ================= §11.4 forms for clients ================= */
    .on('GET', '/forms', (req) => {
      // sim run 2 (backend 1b71746): fill in or read submissions
      const c = need(req, ['form.submission.create', 'form.submission.view'], 'dynamic_entities');
      const purpose = req.query.get('purpose');
      if (purpose && !FORM_PURPOSES.includes(purpose)) throw invalid('purpose', 'custom, visit, task, claim or entity');
      return c.t.forms.filter((f) => f.status === 'ACTIVE' && published(f) && (!purpose || f.purpose === purpose)).map((f) => publishedFormDto(f, published(f)!));
    })
    .on('GET', '/forms/submissions/:id', (req) => {
      const c = need(req, ['form.submission.view'], 'dynamic_entities');
      const s = allSubmissions(c).find((x) => x.id === req.params.id);
      if (!s || !submissionVisible(c, s)) throw notFound('Submission');
      return submissionDto(c, s);
    })
    .on('GET', '/forms/:key/published', (req) => {
      const c = need(req, ['form.submission.create', 'form.submission.view'], 'dynamic_entities');
      const want = req.query.get('version');
      const asked = want ? Number(want) : null;
      // server publishedIn / readsSubmissionOf: a submission of this version the caller may read — their own, or in
      // form.submission.view scope
      const readsSubmissionOf = (key: string, n: number) => {
        const scope = c.perms.has('form.submission.view') ? mockVisibleUsers(c.tenantId, c.userId, 'form.submission.view') : new Set<string>();
        return allSubmissions(c, key).some((x) => x.formKey === key && x.formVersion === n && (x.submittedBy === c.userId || scope === 'ALL' || scope.has(x.submittedBy)));
      };
      const withdrawn = () => err('NOT_FOUND', 'Form not found', 404, { reason: 'FORM_WITHDRAWN' });
      const active = c.t.forms.find((x) => x.key === req.params.key && x.status === 'ACTIVE');
      const current = active && published(active);
      if (!active || !current) {
        // round 3 W1: a deactivated / withdrawn form stays readable at a version a readable submission used
        const closed = c.t.forms.find((x) => x.key === req.params.key);
        const v = closed && asked !== null && readsSubmissionOf(closed.key, asked) ? versionAt(closed, asked) : null;
        if (!closed || !v) throw withdrawn();
        return publishedFormDto(closed, v);
      }
      const f = active;
      const version = asked ?? current.version;
      // a version that is missing — or, for a viewer without create, an older one none of its readable submissions
      // used — is FORM_VERSION_GONE
      const gone = () => err('NOT_FOUND', 'Form version not found', 404, { reason: 'FORM_VERSION_GONE', version });
      const viewerOnly = !c.perms.has('form.submission.create');
      if (version !== current.version && viewerOnly && !readsSubmissionOf(f.key, version)) throw gone();
      const v = versionAt(f, version);
      if (!v) throw gone();
      return publishedFormDto(f, v);
    })
    .on('POST', '/forms/:key/submissions', (req) => {
      const c = need(req, ['form.submission.create'], 'dynamic_entities');
      const b = body(req);
      strictKeys(b, ['operationId', 'formVersion', 'values', 'recordId', 'customerId', 'clientTime']);
      const operationId = str(b.operationId);
      if (!UUID_RE.test(operationId)) throw invalid('operationId', 'Invalid UUID');
      const f = c.t.forms.find((x) => x.key === req.params.key && x.status === 'ACTIVE');
      if (!f || !published(f)) throw notFound('Form');
      const first = c.t.submissions.find((x) => x.operationId === operationId);
      const sent = JSON.stringify([f.key, b.formVersion ?? null, b.values ?? null, str(b.recordId) || null, str(b.customerId) || null]);
      if (first) {
        if (first.submittedBy === c.userId && first.formKey === f.key && !contentDiffers(c.t, operationId, sent)) return submissionDto(c, first);
        throw operationIdReused();
      }
      rememberContent(c.t, operationId, sent);
      const v = b.formVersion === undefined ? published(f)! : versionAt(f, Number(b.formVersion));
      if (!v) throw notFound('Form version');
      let recordId: string | null = null;
      if (f.purpose === 'entity') {
        recordId = str(b.recordId);
        if (!recordId) throw issuesError('Choose the record', [{ path: 'recordId', code: 'REQUIRED' }]);
        if (!c.perms.has(entityPerm(f.entityKey ?? '', 'view'))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: entityPerm(f.entityKey ?? '', 'view') });
        recordOr404(c, f.entityKey ?? '', recordId);
      }
      const data = prepare(c, v.body, b.values, ctxOf(c, req));
      const s: MSubmission = { id: uuid(), formKey: f.key, formVersion: v.version, entityKey: f.entityKey, recordId, customerId: str(b.customerId) || null, data, submittedBy: c.userId, operationId, clientTime: str(b.clientTime) || null, createdAt: nowIso() };
      c.t.submissions.push(s);
      save();
      return submissionDto(c, s);
    })
    .on('GET', '/forms/:key/submissions', (req) => {
      const c = need(req, ['form.submission.view'], 'dynamic_entities');
      formOr404(c.t, req.params.key);
      const q = req.query;
      const rows = allSubmissions(c, req.params.key)
        .filter((s) => s.formKey === req.params.key && submissionVisible(c, s))
        .filter((s) => (!q.get('recordId') || s.recordId === q.get('recordId')) && (!q.get('customerId') || s.customerId === q.get('customerId')) && (!q.get('submittedBy') || s.submittedBy === q.get('submittedBy')) && (!q.get('formVersion') || s.formVersion === Number(q.get('formVersion'))))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      return keysetPage(rows, q, (s) => submissionDto(c, s), (s) => s.createdAt);
    })

    /* ================= §11.5 workflows ================= */
    .on('GET', '/admin/studio/workflows', (req) => {
      const c = need(req, PERMS.workflowManage, 'dynamic_entities');
      return [...c.t.workflows].sort((x, y) => x.key.localeCompare(y.key)).map((w) => wfSummary(c.t, w));
    })
    .on('GET', '/admin/studio/workflows/:key', (req) => {
      const c = need(req, PERMS.workflowManage, 'dynamic_entities');
      return wfDetail(c.t, wfOr404(c.t, req.params.key));
    })
    .on('POST', '/admin/studio/workflows', (req) => {
      const c = need(req, PERMS.workflowManage, 'dynamic_entities');
      const b = body(req);
      strictKeys(b, ['key', 'labels', 'definition', 'reason'], '');
      const key = str(b.key);
      if (!WORKFLOW_KEY_RE.test(key)) throw invalid('key', 'lower_snake_case, 2–64 characters');
      const labels = labelsBody(b.labels, 'labels');
      const definition = parseWorkflowDefinition(b.definition, 'definition');
      const reason = reasonOf(b);
      if (c.t.workflows.some((w) => w.key === key)) throw err('DUPLICATE', 'A workflow with this key exists', 409, { key });
      // §11.8.3 max_workflows: distinct workflow keys (draft or published) of the organization.
      const limit = mockLimit(c.tenantId, 'max_workflows');
      if (limit !== null && c.t.workflows.length + 1 > limit) throw err('QUOTA_EXCEEDED', 'Your plan does not allow more workflows', 409, { key: 'max_workflows', limit, used: c.t.workflows.length });
      checkWorkflowOr400(c.t, definition, key);
      const w: MWorkflow = { id: uuid(), key, labels, draft: definition, draftDirty: true, draftVersion: 1, versions: [], updatedAt: nowIso() };
      c.t.workflows.push(w);
      bumpConfig(c);
      audit(c, 'workflow.created', 'workflow', null, reason, { key });
      save();
      return wfDetail(c.t, w);
    })
    .on('PATCH', '/admin/studio/workflows/:key', (req) => {
      const c = need(req, PERMS.workflowManage, 'dynamic_entities');
      const b = body(req);
      strictKeys(b, ['labels', 'definition', 'version', 'reason'], '');
      const labels = b.labels !== undefined ? labelsBody(b.labels, 'labels') : undefined;
      const definition = b.definition !== undefined ? parseWorkflowDefinition(b.definition, 'definition') : undefined;
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 0) throw invalid('version', 'Required');
      const reason = reasonOf(b);
      const w = wfOr404(c.t, req.params.key);
      if (w.draftVersion !== b.version) throw err('CONFLICT', 'The workflow was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: w.draftVersion });
      if (definition) checkWorkflowOr400(c.t, definition, w.key);
      const base = w.draft ?? published(w)?.body ?? null;
      w.draftDirty = (w.draft ? w.draftDirty : false) || Boolean(definition);
      w.draft = structuredClone(definition ?? base);
      w.draftVersion = w.draftVersion + 1;
      if (labels) w.labels = labels;
      w.updatedAt = nowIso();
      bumpConfig(c);
      audit(c, 'workflow.draft_saved', 'workflow', null, reason, { key: w.key, labels, definition });
      save();
      return wfDetail(c.t, w);
    })
    .on('POST', '/admin/studio/workflows/:key/publish', (req) => {
      const c = need(req, PERMS.workflowManage, 'dynamic_entities');
      const b = body(req);
      strictKeys(b, ['version', 'reason', 'dryRun'], '');
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
      const reason = reasonOf(b);
      const dryRun = b.dryRun === true;
      const w = wfOr404(c.t, req.params.key);
      if (!w.draft) throw err('CONFLICT', 'Nothing to publish: save a draft first', 409, { reason: 'NO_DRAFT' });
      if (w.draftVersion !== b.version) throw err('CONFLICT', 'The workflow was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: w.draftVersion });
      checkWorkflowOr400(c.t, w.draft, w.key);
      const prev = published(w);
      const groups = new Map<string, { version: number; state: string | null; records: number }>();
      for (const r of c.t.records.filter((x) => x.workflowKey === w.key && !x.deleted)) {
        const k = `${r.workflowVersion ?? 0}/${r.stateKey}`;
        const g = groups.get(k) ?? { version: r.workflowVersion ?? 0, state: r.stateKey, records: 0 };
        g.records++;
        groups.set(k, g);
      }
      const byVersionState = [...groups.values()];
      const toVersion = (w.versions[w.versions.length - 1]?.version ?? 0) + 1;
      const result = { dryRun, fromVersion: prev?.version ?? null, toVersion, diff: workflowDiff(prev?.body ?? null, w.draft), impact: { records: byVersionState.reduce((n, g) => n + g.records, 0), byVersionState } };
      if (dryRun) return result;
      w.versions.push({ version: toVersion, body: structuredClone(w.draft), publishedAt: nowIso(), publishedBy: c.userId, reason });
      w.draftDirty = false;
      w.draftVersion++;
      w.updatedAt = nowIso();
      bumpConfig(c);
      audit(c, 'workflow.published', 'workflow', null, reason, { key: w.key, version: toVersion, diff: result.diff });
      save();
      return { ...result, workflow: wfSummary(c.t, w) };
    })
    .on('GET', '/admin/studio/approval-rules', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      return [...c.t.rules].sort((a, b) => a.entityKey.localeCompare(b.entityKey) || a.key.localeCompare(b.key)).map((r) => ruleSummary(c.t, r));
    })
    .on('POST', '/admin/studio/approval-rules/test', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const b = body(req);
      strictKeys(b, ['entityKey', 'transition', 'record', 'state', 'requesterUserId', 'ownerUserId', 'nodeId', 'ruleKey'], '');
      const entityKey = str(b.entityKey);
      const transition = str(b.transition);
      if (!ENTITY_KEY_RE.test(entityKey)) throw invalid('entityKey', 'Invalid key');
      if (!transition || transition.length > 64) throw invalid('transition', 'Required');
      const requester = str(b.requesterUserId);
      if (!UUID_RE.test(requester) && !mockTenantUsers(c.tenantId).some((u) => u.id === requester)) throw invalid('requesterUserId', 'Invalid UUID');
      if (!mockTenantUsers(c.tenantId).some((u) => u.id === requester)) throw err('VALIDATION_FAILED', 'Unknown requester', 400, [{ path: 'requesterUserId', code: 'NOT_FOUND' }]);
      const owner = str(b.ownerUserId) || requester;
      if (!mockTenantUsers(c.tenantId).some((u) => u.id === owner)) throw err('VALIDATION_FAILED', 'Unknown owner', 400, [{ path: 'ownerUserId', code: 'NOT_FOUND' }]);
      const ruleKey = str(b.ruleKey) || undefined;
      if (ruleKey) ruleOr404(c.t, ruleKey);
      const state = str(b.state) || null;
      const record = (b.record && typeof b.record === 'object' && !Array.isArray(b.record) ? b.record : {}) as Values;
      // the rule bound by the entity's published workflow transition (for the tester)
      const e = c.t.entities.find((x) => x.key === entityKey);
      const wfKey = e && published(e)?.body.workflowKey;
      const wf = wfKey ? c.t.workflows.find((w) => w.key === wfKey) : null;
      const spec = wf ? published(wf)?.body : null;
      const bound = spec?.transitions.find((x) => x.action === transition && (state === null || x.from === state))?.approvalRule ?? null;
      const { matched, candidates } = evaluateRules(c.t, { entityKey, action: transition, boundRule: bound, data: record, state, requesterId: requester }, ruleKey);
      const node = primaryNode(c.tenantId, requester);
      const steps = matched
        ? matched.def.steps.map((s, index) => {
            const resolved = resolveStep(c.tenantId, matched.def, s, requester, owner);
            const exclude = matched.def.selfApproval === 'FORBIDDEN' ? [requester] : [];
            const all = matched.def.delegationAllowed ? [...resolved, ...delegatesOf(c.tenantId, c.t, resolved.map((x) => x.userId), entityKey, exclude, owner)] : resolved;
            return { index, mode: s.mode, slaHours: s.slaHours ?? null, approvers: all.map((a) => ({ userId: a.userId, name: userName(c.tenantId, a.userId) ?? '', via: a.via, reason: a.reason })) };
          })
        : [];
      return {
        matched: matched ? { ruleKey: matched.rule.key, version: matched.version, priority: matched.def.priority } : null,
        candidates,
        requester: { id: requester, name: userName(c.tenantId, requester) ?? '', nodeId: node?.id ?? null, nodeName: node?.name ?? null },
        steps,
      };
    })
    .on('GET', '/admin/studio/approval-rules/:key', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      return ruleDetail(c.t, ruleOr404(c.t, req.params.key));
    })
    .on('POST', '/admin/studio/approval-rules', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const b = body(req);
      strictKeys(b, ['key', 'labels', 'entityKey', 'definition', 'reason'], '');
      const key = str(b.key);
      if (!RULE_KEY_RE.test(key)) throw invalid('key', 'lower_snake_case, 2–64 characters');
      const labels = labelsBody(b.labels, 'labels');
      const entityKey = str(b.entityKey);
      if (!ENTITY_KEY_RE.test(entityKey)) throw invalid('entityKey', 'Invalid key');
      const definition = parseRuleDefinition(b.definition, 'definition');
      const reason = reasonOf(b);
      if (c.t.rules.some((r) => r.key === key)) throw err('DUPLICATE', 'A rule with this key exists', 409, { key });
      checkRule(c, entityKey, definition);
      const r: MRule = { id: uuid(), key, labels, entityKey, status: 'DRAFT', draft: definition, draftDirty: true, versions: [], version: 1, updatedAt: nowIso() };
      c.t.rules.push(r);
      bumpConfig(c);
      audit(c, 'approval_rule.created', 'approval_rule', r.id, reason, { key, entityKey });
      save();
      return ruleDetail(c.t, r);
    })
    .on('PATCH', '/admin/studio/approval-rules/:key', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const b = body(req);
      strictKeys(b, ['labels', 'definition', 'version', 'reason'], '');
      const r = ruleOr404(c.t, req.params.key);
      const labels = b.labels !== undefined ? labelsBody(b.labels, 'labels') : null;
      const definition = b.definition !== undefined ? parseRuleDefinition(b.definition, 'definition') : null;
      versionOf(b);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      if (definition) checkRule(c, r.entityKey, definition);
      if (labels) r.labels = labels;
      if (definition) {
        r.draft = definition;
        r.draftDirty = true;
      }
      touch(r);
      bumpConfig(c);
      audit(c, 'approval_rule.draft_saved', 'approval_rule', r.id, reason, { draft: definition, labels });
      save();
      return ruleDetail(c.t, r);
    })
    .on('POST', '/admin/studio/approval-rules/:key/publish', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const b = body(req);
      strictKeys(b, ['version', 'reason'], '');
      const r = ruleOr404(c.t, req.params.key);
      versionOf(b);
      const reason = reasonOf(b);
      checkVersion(b, r.version);
      checkRule(c, r.entityKey, r.draft);
      newVersion(r, structuredClone(r.draft), c, reason);
      if (r.status === 'DRAFT') r.status = 'ACTIVE';
      r.draftDirty = false;
      touch(r);
      bumpConfig(c);
      audit(c, 'approval_rule.published', 'approval_rule', r.id, reason, { version: published(r)!.version });
      save();
      return ruleDetail(c.t, r);
    })
    .on('POST', '/admin/studio/approval-rules/:key/deactivate', (req) => ruleStatus(req, false))
    .on('POST', '/admin/studio/approval-rules/:key/activate', (req) => ruleStatus(req, true))

    /* ================= §11.3 custom fields of core objects ================= */
    .on('GET', '/admin/custom-fields', (req) => {
      const c = need(req, PERMS.customFieldManage);
      return c.t.customFields.map(customView);
    })
    .on('PUT', '/admin/custom-fields/:target', (req) => {
      const c = need(req, PERMS.customFieldManage);
      const x = c.t.customFields.find((y) => y.target === req.params.target);
      if (!x) throw notFound('Target');
      const b = body(req);
      strictKeys(b, ['schema', 'version', 'reason']);
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 0) throw invalid('version', 'Required');
      const current = x.versions[x.versions.length - 1]?.version ?? 0;
      if (b.version !== current) throw err('CONFLICT', 'Someone else changed this in the meantime. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: current });
      const reason = reasonOf(b);
      const schema = checkSchemaOr400(c.t, b.schema, 'schema');
      x.versions.push({ version: current + 1, schema, publishedAt: nowIso(), reason });
      bumpConfig(c);
      audit(c, 'custom_fields.published', 'custom_field_schema', x.target, reason, { version: current + 1 });
      save();
      return customView(x);
    })
    .on('GET', '/custom-fields/:target', (req) => {
      const c = need(req, ['org.custom_field.manage', 'customer.record.view', 'employee.record.view', 'portal.mobile.access']);
      const x = c.t.customFields.find((y) => y.target === req.params.target);
      if (!x) throw notFound('Target');
      return customView(x);
    })

    /* ================= §11.3 records ================= */
    .on('GET', '/entities', (req) => {
      const c = auth.tenantCaller(req);
      const t = tenant(c.tenantId);
      const perms = new Set(authzOf(c.tenantId, c.userId).permissions);
      const ch = requestChannel(req);
      const holds = (key: string, a: Action) => perms.has(entityPerm(key, a)) && ['BOTH', ch].includes(generatedChannel(a));
      return t.entities
        .filter((e) => e.status === 'ACTIVE' && published(e) && holds(e.key, 'view'))
        .map((e) => publishedEntityDto(t, e, Object.fromEntries(GENERATED_ACTIONS.map((a) => [a, holds(e.key, a)])) as Record<Action, boolean>));
    })
    .on('GET', '/entities/:key', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')], 'dynamic_entities');
      const { e } = liveEntity(c.t, req.params.key);
      const ch = requestChannel(req);
      return publishedEntityDto(c.t, e, Object.fromEntries(GENERATED_ACTIONS.map((a) => [a, c.perms.has(entityPerm(e.key, a)) && ['BOTH', ch].includes(generatedChannel(a))])) as Record<Action, boolean>);
    })
    .on('GET', '/entities/:key/records/export.csv', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'export')], 'dynamic_entities');
      if (!c.perms.has(entityPerm(req.params.key, 'view'))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: entityPerm(req.params.key, 'view') });
      const { e, p } = liveEntity(c.t, req.params.key);
      const keys = p.body.schema.fields.filter((f) => SCALAR_TYPES.has(f.type)).map((f) => f.key);
      // §11.8 (web ask): the list query applies; no sort → creation order, a sort → exactly the list's order
      const q = req.query;
      const found = filteredRecords(c, e.key, p.body, q, 'export');
      const asked = q.get('sort') !== null || q.get('order') !== null;
      const sortKey = q.get('sort') ?? 'updatedAt';
      const rows = asked ? sortRecords(found, p.body, sortKey, q.get('order') ?? 'desc') : [...found].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
      if (rows.length > EXPORT_MAX_ROWS) throw invalid('limit', `At most ${EXPORT_MAX_ROWS} rows`, 'TOO_MANY_ROWS');
      const filters = Object.fromEntries([...q.entries()].filter(([k]) => k.startsWith('f.')).map(([k, v]) => [k.slice(2), v]));
      const described = q.get('search') || q.get('state') || Object.keys(filters).length || asked;
      audit(c, 'entity_records.exported', `entity_record:${e.key}`, null, null, {
        rows: rows.length,
        ...(described ? { query: { search: q.get('search'), state: q.get('state'), filters, sort: asked ? sortKey : null } } : {}),
      });
      const csv = toCsv(['id', 'title', 'state', 'node_id', 'owner_user_id', ...keys, 'updated_at'], rows.map((r) => [r.id, titleOf(c.t, r), r.stateKey ?? '', r.nodeId ?? '', r.ownerUserId ?? '', ...keys.map((k) => toCsvCell(r.data[k])), r.updatedAt]));
      return new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${e.key}-${todayIso()}.csv"` } });
    })
    .on('POST', '/entities/:key/imports', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'import')], 'dynamic_entities');
      const { e, p } = liveEntity(c.t, req.params.key);
      const b = body(req);
      strictKeys(b, ['csv', 'dryRun']);
      const csv = typeof b.csv === 'string' ? b.csv : '';
      if (!csv) throw invalid('csv', 'Required');
      const dryRun = b.dryRun !== false;
      const { header, rows } = csvObjects(csv);
      const idx = fieldIndex(p.body.schema);
      const unknown = header.filter((h) => !idx.has(h) && h !== 'node_id' && h !== 'owner_user_id');
      if (unknown.length) throw err('VALIDATION_FAILED', 'Unknown columns', 400, { reason: 'CSV_HEADER', unknown, expected: [...idx.keys()] });
      if (rows.length > 2000) throw invalid('csv', 'At most 2,000 rows', 'TOO_MANY_ROWS');
      const errors: { row: number; path: string; code: string }[] = [];
      const seen: { field: string; norm: string }[] = [];
      const prepared: { data: Values; nodeId: string | null; ownerUserId: string | null }[] = [];
      rows.forEach((r, i) => {
        const row = i + 2;
        const data: Values = {};
        for (const [k, cell] of Object.entries(r)) {
          const f = idx.get(k);
          if (!f) continue;
          const v = fromCsvCell(f, cell);
          if (v !== undefined) data[k] = v;
        }
        try {
          const anField = p.body.autoNumber?.field;
          if (anField && data[anField] !== undefined && data[anField] !== '') throw err('VALIDATION_FAILED', 'Read-only', 400, [{ path: anField, code: 'READ_ONLY', params: { reason: 'AUTO_NUMBER' } }]);
          const cleaned = prepare(c, p.body.schema, data, ctxOf(c, req, { entityKey: e.key }));
          checkUnique(c.t, e.key, p.body.schema, cleaned, undefined, seen);
          for (const field of uniqueFields(p.body.schema)) {
            const norm = uniqueNorm(cleaned[field]);
            if (norm) seen.push({ field, norm });
          }
          prepared.push({ data: cleaned, nodeId: str(r.node_id) || null, ownerUserId: str(r.owner_user_id) || null });
        } catch (ex) {
          const details = ex instanceof ApiError && Array.isArray(ex.details) ? (ex.details as { path: string; code: string }[]) : [{ path: '', code: 'INVALID' }];
          for (const d of details) errors.push({ row, path: d.path, code: d.code });
        }
      });
      let created = 0;
      const write = !dryRun && !errors.length;
      if (write) {
        for (const x of prepared) {
          insertRecord(c, e, p, x.data, x.nodeId, x.ownerUserId);
          created++;
        }
        audit(c, 'entity_records.imported', `entity_record:${e.key}`, null, null, { created });
      }
      const job: MJob = { id: uuid(), entityKey: e.key, actorId: c.userId, dryRun: !write, status: errors.length ? 'FAILED' : 'DONE', result: { rows: rows.length, created, errors: errors.slice(0, 500) }, createdAt: nowIso(), finishedAt: nowIso() };
      c.t.jobs = [...c.t.jobs.slice(-19), job];
      save();
      return jobDto(job);
    })
    .on('GET', '/entities/:key/imports/:id', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'import')], 'dynamic_entities');
      const job = c.t.jobs.find((j) => j.id === req.params.id && j.entityKey === req.params.key && (j.actorId === c.userId || c.perms.has(entityPerm(req.params.key, 'export'))));
      if (!job) throw notFound('Job');
      return jobDto(job);
    })
    .on('GET', '/entities/:key/records', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')], 'dynamic_entities');
      const { e, p } = liveEntity(c.t, req.params.key);
      const rows = filteredRecords(c, e.key, p.body, req.query, 'view');
      const sort = req.query.get('sort') ?? 'updatedAt';
      const order = req.query.get('order') ?? 'desc';
      if (sort === 'updatedAt' && order === 'desc') {
        const cur = req.query.get('cursor');
        if (cur?.startsWith('s.')) throw invalid('cursor', 'This cursor belongs to another sort', 'INVALID');
        return keysetPage(rows, req.query, (r) => recordDto(c, r), (r) => r.updatedAt);
      }
      return sortedRecordPage(rows, p.body, sort, order, req.query, (r) => recordDto(c, r));
    })
    .on('POST', '/entities/:key/records', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'create')], 'dynamic_entities');
      const { e, p } = liveEntity(c.t, req.params.key);
      const b = body(req);
      strictKeys(b, ['data', 'nodeId', 'ownerUserId']);
      return idempotent(c, req, () => {
        const nodeId = checkNode(p.body, b.nodeId);
        const ownerUserId = checkOwner(c, p.body, e.key, b.ownerUserId);
        if (b.data && typeof b.data === 'object' && !Array.isArray(b.data)) checkReadOnly(p.body.schema, b.data as Values, defaults(p.body.schema), null, ctxOf(c, req, { entityKey: e.key }), p.body);
        const data = prepare(c, p.body.schema, b.data, ctxOf(c, req, { entityKey: e.key }));
        checkUnique(c.t, e.key, p.body.schema, data);
        const r = insertRecord(c, e, p, data, nodeId, ownerUserId);
        save();
        return recordDto(c, r);
      });
    })
    .on('GET', '/entities/:key/records/:id', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')], 'dynamic_entities');
      liveEntity(c.t, req.params.key);
      return recordDto(c, recordOr404(c, req.params.key, req.params.id));
    })
    .on('PATCH', '/entities/:key/records/:id', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'update')], 'dynamic_entities');
      const { e, p } = liveEntity(c.t, req.params.key);
      const r = recordOr404(c, req.params.key, req.params.id, 'update');
      const b = body(req);
      strictKeys(b, ['data', 'nodeId', 'ownerUserId', 'version']);
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
      if (b.version !== r.version) throw err('CONFLICT', 'The record was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: r.version });
      if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for an approval', 409, { reason: 'PENDING_APPROVAL', approvalRequestId: r.pendingApprovalId });
      checkEditable(c.t, r);
      if (p.body.ownerMode === 'CREATOR' && b.ownerUserId !== undefined && b.ownerUserId !== null && b.ownerUserId !== r.ownerUserId) throw invalid('ownerUserId', 'NOT_ALLOWED', 'NOT_ALLOWED');
      if (b.data && typeof b.data === 'object' && !Array.isArray(b.data)) checkReadOnly(p.body.schema, b.data as Values, r.data, r, ctxOf(c, req, { state: r.stateKey, entityKey: e.key, recordId: r.id }), p.body);
      const nodeId = b.nodeId === undefined ? undefined : checkNode(p.body, b.nodeId);
      const owner = b.ownerUserId === undefined || b.ownerUserId === null || b.ownerUserId === r.ownerUserId ? undefined : checkOwner(c, p.body, e.key, b.ownerUserId);
      const merged: Values = { ...r.data };
      for (const [k, v] of Object.entries((b.data ?? {}) as Values)) {
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      // §11.9.4: a top-level field hidden for the caller on the stored AND on the new values keeps its stored value.
      const uctx = ctxOf(c, req, { state: r.stateKey, entityKey: e.key, recordId: r.id });
      const evOld = evaluate(p.body.schema, r.data, { today: todayIso(), data: uctx });
      const evNew = evaluate(p.body.schema, merged, { today: todayIso(), data: uctx });
      const kept: Values = {};
      for (const f of p.body.schema.fields) if (r.data[f.key] !== undefined && evOld.visible[f.key] === false && evNew.visible[f.key] === false) kept[f.key] = r.data[f.key];
      // §11.9.3 the number stays (it is never recomputed on edit).
      const an = p.body.autoNumber?.field;
      if (an && r.data[an] !== undefined) kept[an] = r.data[an];
      // Edits follow the current published version (the record moves to it).
      const data = { ...prepare(c, p.body.schema, merged, uctx), ...kept };
      checkUnique(c.t, e.key, p.body.schema, data, r.id);
      r.data = data;
      r.entityVersion = p.version;
      if (nodeId !== undefined) r.nodeId = nodeId;
      if (owner) r.ownerUserId = owner;
      r.version++;
      r.updatedAt = nowIso();
      audit(c, 'entity_record.updated', `entity_record:${e.key}`, r.id, null);
      save();
      return recordDto(c, r);
    })
    .on('DELETE', '/entities/:key/records/:id', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'delete')], 'dynamic_entities');
      liveEntity(c.t, req.params.key);
      const r = recordOr404(c, req.params.key, req.params.id, 'delete');
      const b = body(req);
      strictKeys(b, ['version', 'reason']);
      if (typeof b.version !== 'number' || b.version !== r.version) throw err('CONFLICT', 'The record was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: r.version });
      if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for an approval', 409, { reason: 'PENDING_APPROVAL', approvalRequestId: r.pendingApprovalId });
      checkEditable(c.t, r);
      r.deleted = true;
      r.version++;
      c.t.relations = c.t.relations.filter((x) => x.fromRecordId !== r.id && x.toId !== r.id);
      audit(c, 'entity_record.deleted', `entity_record:${r.entityKey}`, r.id, str(b.reason) || null);
      save();
      return { id: r.id, deleted: true };
    })
    .on('GET', '/entities/:key/records/:id/relations', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')], 'dynamic_entities');
      liveEntity(c.t, req.params.key);
      const r = recordOr404(c, req.params.key, req.params.id);
      return c.t.relations.filter((x) => x.fromRecordId === r.id).map((x) => relationDto(c, x));
    })
    .on('POST', '/entities/:key/records/:id/relations', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'update')], 'dynamic_entities');
      const { p } = liveEntity(c.t, req.params.key);
      const r = recordOr404(c, req.params.key, req.params.id, 'update');
      if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for an approval', 409, { reason: 'PENDING_APPROVAL', approvalRequestId: r.pendingApprovalId });
      checkEditable(c.t, r);
      const b = body(req);
      strictKeys(b, ['relationKey', 'toId']);
      const def = p.body.relations.find((x) => x.key === str(b.relationKey));
      if (!def) throw invalid('relationKey', 'unknown');
      const toId = str(b.toId);
      const exists =
        def.target === 'user' ? mockTenantUsers(c.tenantId).some((u) => u.id === toId) : def.target === 'customer' ? UUID_RE.test(toId) : c.t.records.some((x) => x.id === toId && x.entityKey === def.target && !x.deleted);
      if (!exists) throw invalid('toId', 'unknown');
      if (c.t.relations.some((x) => x.fromRecordId === r.id && x.relationKey === def.key && x.toId === toId)) throw err('DUPLICATE', 'Already related', 409, { reason: 'RELATION_EXISTS' });
      if (def.cardinality === 'ONE' && c.t.relations.some((x) => x.fromRecordId === r.id && x.relationKey === def.key)) throw err('CONFLICT', 'This relation allows one target', 409, { reason: 'RELATION_EXISTS' });
      const rel: MRel = { id: uuid(), fromRecordId: r.id, toId, relationKey: def.key, target: def.target, createdAt: nowIso() };
      c.t.relations.push(rel);
      audit(c, 'entity_relation.created', `entity_record:${r.entityKey}`, r.id, null, { relationKey: def.key, toId });
      save();
      return relationDto(c, rel);
    })
    .on('DELETE', '/entities/:key/records/:id/relations/:relId', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'update')], 'dynamic_entities');
      liveEntity(c.t, req.params.key);
      const r = recordOr404(c, req.params.key, req.params.id, 'update');
      if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for an approval', 409, { reason: 'PENDING_APPROVAL', approvalRequestId: r.pendingApprovalId });
      checkEditable(c.t, r);
      const i = c.t.relations.findIndex((x) => x.id === req.params.relId && x.fromRecordId === r.id);
      if (i < 0) throw notFound('Relation');
      c.t.relations.splice(i, 1);
      audit(c, 'entity_relation.deleted', `entity_record:${r.entityKey}`, r.id, null);
      save();
      return { ok: true };
    })

    /* ================= §11.5 workflow runtime on records ================= */
    .on('GET', '/entities/:key/records/:id/workflow', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')], 'dynamic_entities');
      liveEntity(c.t, req.params.key);
      const r = recordOr404(c, req.params.key, req.params.id);
      const history = c.t.history
        .filter((h) => h.recordId === r.id)
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 200)
        .map((h) => logDto(c, h));
      const spec = wfVersionOf(c.t, r);
      if (!r.workflowKey || !r.workflowVersion || !spec) return { workflowKey: null, workflowVersion: null, state: null, pendingApprovalRequestId: r.pendingApprovalId, available: [], history };
      const st = spec.states.find((x) => x.code === r.stateKey);
      const available = r.pendingApprovalId
        ? []
        : spec.transitions
            .filter((t) => t.from === r.stateKey && transitionDenial(c, req, r, t) === null && guardPasses(t.guard, r, c.userId))
            .map((t) => ({ action: t.action, to: t.to, labels: t.labels ?? {}, evidence: t.evidence ?? {}, reasonRequired: Boolean(t.reasonRequired), needsApproval: Boolean(approvalMatch(c, r, t)) }));
      return {
        workflowKey: r.workflowKey,
        workflowVersion: r.workflowVersion,
        state: st ? { code: st.code, labels: st.labels, category: st.category, color: st.color ?? null } : null,
        pendingApprovalRequestId: r.pendingApprovalId,
        available,
        history,
      };
    })
    .on('POST', '/entities/:key/records/:id/transitions', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')], 'dynamic_entities');
      liveEntity(c.t, req.params.key);
      const b = body(req);
      strictKeys(b, ['transition', 'operationId', 'version', 'comment', 'evidence', 'formValues'], '');
      const action = str(b.transition);
      if (!action || action.length > 64) throw invalid('transition', 'Required');
      const operationId = str(b.operationId);
      if (!UUID_RE.test(operationId)) throw invalid('operationId', 'Invalid UUID');
      if (typeof b.version !== 'number' || !Number.isInteger(b.version) || b.version < 1) throw invalid('version', 'Required');
      const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
      if (comment.length > 2000) throw invalid('comment', 'At most 2000 characters');
      const ev = parseEvidence(b.evidence);
      if (b.formValues !== undefined && (!b.formValues || typeof b.formValues !== 'object' || Array.isArray(b.formValues))) throw invalid('formValues', 'Expected an object');
      // §11.5 order: 404 first (record not visible), then the same operationId → the first result (another record /
      // user → 409).
      const r = recordOr404(c, req.params.key, req.params.id);
      const prior = c.t.history.find((h) => h.operationId === operationId);
      const sent = JSON.stringify([r.id, str(b.transition), comment || null, b.evidence ?? null, b.formValues ?? null]);
      if (prior) {
        if (prior.recordId !== r.id || prior.actorId !== c.userId || contentDiffers(c.t, operationId, sent)) throw operationIdReused();
        return { outcome: prior.outcome, replayed: true, log: logDto(c, prior), record: recordDto(c, r) };
      }
      rememberContent(c.t, operationId, sent);
      const spec = wfVersionOf(c.t, r);
      if (!r.workflowKey || !r.workflowVersion || !spec) throw err('INVALID_TRANSITION', 'This record has no workflow', 409, { reason: 'NO_WORKFLOW' });
      if (r.version !== b.version) throw err('CONFLICT', 'The record was changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: r.version });
      if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for approval', 409, { reason: 'PENDING_APPROVAL', approvalRequestId: r.pendingApprovalId });
      const t = spec.transitions.find((x) => x.from === r.stateKey && x.action === action);
      if (!t) throw err('INVALID_TRANSITION', 'This action is not possible from the current state', 409, { reason: 'NOT_FROM_STATE', state: r.stateKey, action, available: spec.transitions.filter((x) => x.from === r.stateKey).map((x) => x.action) });
      // §11.8.3: a passing permission whose scope (with the view scope) covers the record.
      const denied = transitionDenial(c, req, r, t);
      if (denied === 'NO_PERMISSION') throw err('FORBIDDEN', 'You may not run this action', 403, { reason: 'NO_PERMISSION', permission: t.permissions?.[0] ?? entityPerm(r.entityKey, 'update') });
      if (denied === 'OUT_OF_SCOPE') throw err('FORBIDDEN', 'This record is outside your data scope', 403, { reason: 'OUT_OF_SCOPE', permission: t.permissions?.length ? t.permissions : entityPerm(r.entityKey, 'update') });
      if (!guardPasses(t.guard, r, c.userId)) throw err('INVALID_TRANSITION', 'The conditions for this action are not met', 409, { reason: 'GUARD_FAILED', action: t.action });
      const need_ = t.evidence ?? {};
      const missing: string[] = [];
      if (need_.photo && !ev.photos?.length) missing.push('photo');
      if (need_.gps && !ev.gps) missing.push('gps');
      if (need_.signature && !ev.signature) missing.push('signature');
      if ((need_.comment || t.reasonRequired) && !comment) missing.push('comment');
      if (need_.form && b.formValues === undefined) missing.push('form');
      if (missing.length) throw err('EVIDENCE_REQUIRED', 'Add the required evidence', 422, { missing, form: need_.form ?? null });
      let submissionId: string | null = null;
      if (need_.form) {
        const f = c.t.forms.find((x) => x.key === need_.form);
        const fp = f && published(f);
        if (!f || !fp) throw notFound('Form');
        const values = prepare(c, fp.body, b.formValues, ctxOf(c, req, { state: r.stateKey, entityKey: r.entityKey, recordId: r.id }));
        const sub: MSubmission = { id: uuid(), formKey: f.key, formVersion: fp.version, entityKey: r.entityKey, recordId: r.id, customerId: null, data: values, submittedBy: c.userId, operationId: uuid(), clientTime: null, createdAt: nowIso() };
        c.t.submissions.push(sub);
        submissionId = sub.id;
      }
      const base = { recordId: r.id, action: t.action, fromState: r.stateKey, actorId: c.userId, comment: comment || null, evidence: ev as Record<string, unknown>, submissionId, workflowVersion: r.workflowVersion, operationId };
      const match = approvalMatch(c, r, t);
      if (match) {
        const owner = r.ownerUserId ?? c.userId;
        // §11.8.4: every step is resolved at submit; a step nobody may decide → refuse instead of a request stuck forever.
        const resolved = match.def.steps.map((st) => resolveStep(c.tenantId, match.def, st, c.userId, owner));
        const emptyAt = resolved.findIndex((x) => !x.length);
        if (emptyAt >= 0) throw err('CONFLICT', 'Nobody can approve this request. Ask your administrator.', 409, { reason: 'NO_APPROVER', ruleKey: match.rule.key, stepIndex: emptyAt });
        const first = resolved[0];
        const reqRow: MRequest = {
          id: uuid(),
          entityKey: r.entityKey,
          recordId: r.id,
          title: titleOf(c.t, r) || r.id,
          action: t.action,
          fromState: r.stateKey,
          toState: t.to,
          workflowKey: r.workflowKey,
          workflowVersion: r.workflowVersion,
          ruleKey: match.rule.key,
          ruleVersion: match.version ?? 0,
          requesterId: c.userId,
          ownerUserId: owner,
          status: 'PENDING',
          currentStep: 0,
          version: 1,
          comment: comment || null,
          decidedAt: null,
          snapshot: structuredClone(r.data),
          steps: match.def.steps.map((s, index) => ({ index, mode: s.mode, status: 'WAITING', startedAt: null, dueAt: null, escalationLevel: 0, approvers: [] })),
          actions: [],
          createdAt: nowIso(),
          updatedAt: nowIso(),
        };
        c.t.requests.push(reqRow);
        logAction(reqRow, 'SUBMIT', c.userId, comment || null, null, { action: t.action });
        startStep(c.tenantId, c.t, reqRow, match.def, 0, first);
        r.pendingApprovalId = reqRow.id;
        r.version++;
        r.updatedAt = nowIso();
        const log = hist(c.t, { ...base, toState: t.to, outcome: 'PENDING_APPROVAL', approvalRequestId: reqRow.id });
        audit(c, 'approval.requested', 'approval_request', reqRow.id, null, { ruleKey: reqRow.ruleKey, ruleVersion: reqRow.ruleVersion, recordId: r.id, action: t.action });
        save();
        return { outcome: 'PENDING_APPROVAL' as const, replayed: false, log: logDto(c, log), record: recordDto(c, r) };
      }
      const from = r.stateKey;
      moveRecord(r, t.to);
      releaseIfWatched(c.t, r);
      const log = hist(c.t, { ...base, toState: t.to, outcome: 'APPLIED' });
      audit(c, 'entity.record.transitioned', 'entity_record', r.id, comment || null, { state: t.to, action: t.action }, { state: from });
      save();
      return { outcome: 'APPLIED' as const, replayed: false, log: logDto(c, log), record: recordDto(c, r) };
    })

    /* ================= §11.6 approvals inbox ================= */
    /** Review M8 (§11.10.3 ApprovalInboxCount): the number of requests waiting for me — for the nav badge. */
    .on('GET', '/approvals/inbox/count', (req) => {
      const c = need(req, PERMS.inboxView, 'approvals');
      runMaintenance(c.tenantId, c.t);
      const mine = c.t.requests.filter((r) => r.status === 'PENDING' && myPending(r, c.userId).length > 0);
      // the same requests as box "mine" lists: core-object approvals of other modules (plans, plan changes, moves) too
      const ext = (externalApprovals?.inbox?.(req, 'mine') ?? []).filter((r) => r.status === 'PENDING');
      return {
        mine: mine.length + ext.length,
        delegated: mine.filter((r) => myPending(r, c.userId).some((a) => a.delegatedFrom)).length + ext.filter((r) => r.mine?.delegatedFrom).length,
        overdue: mine.filter((r) => { const st = r.steps[r.currentStep]; return Boolean(st?.dueAt && st.dueAt < nowIso()); }).length + ext.filter((r) => r.step.overdue).length,
      };
    })
    .on('GET', '/approvals/inbox', (req) => {
      const box = req.query.get('box') ?? 'mine';
      if (!['mine', 'delegated', 'requested', 'decided'].includes(box)) throw invalid('box', 'Invalid option');
      const c = box === 'requested' ? signedIn(req, 'approvals') : need(req, PERMS.inboxView, 'approvals');
      runMaintenance(c.tenantId, c.t);
      const entityKey = req.query.get('entityKey');
      const status = req.query.get('status');
      if (status && !(APPROVAL_STATUSES as readonly string[]).includes(status)) throw invalid('status', 'Invalid option');
      const overdue = req.query.get('overdue');
      if (overdue && overdue !== 'true' && overdue !== 'false') throw invalid('overdue', 'Invalid option');
      const rows = c.t.requests
        .filter((r) => {
          if (box === 'mine' || box === 'delegated') return r.status === 'PENDING' && myPending(r, c.userId).some((a) => box === 'mine' || a.delegatedFrom);
          if (box === 'requested') return r.requesterId === c.userId;
          return r.actions.some((a) => a.actorId === c.userId && ['APPROVE', 'REJECT', 'RETURN'].includes(a.action));
        })
        .filter((r) => !entityKey || r.entityKey === entityKey)
        .filter((r) => !status || r.status === status)
        .map((r) => inboxItem(c, r) as { id: string; createdAt: string; entityKey: string; status: string; step: { overdue: boolean } })
        .concat((externalApprovals?.inbox?.(req, box) ?? []).filter((r) => (!entityKey || r.entityKey === entityKey) && (!status || r.status === status)))
        .filter((r) => !overdue || r.step.overdue === (overdue === 'true'))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const limit = Math.min(Math.max(Number(req.query.get('limit')) || 50, 1), 200);
      const cursor = req.query.get('cursor');
      const start = cursor ? Number(atob(cursor)) || 0 : 0;
      return mockCursorPage(rows.slice(start, start + limit), start + limit < rows.length ? btoa(String(start + limit)) : null);
    })
    .on('GET', '/approvals/requests/:id', (req) => {
      const ext = externalApprovals;
      if (ext?.detail && ext.owns(auth.tenantCaller(req).tenantId, req.params.id)) return ext.detail(req, req.params.id);
      const c = signedIn(req, 'approvals');
      const r = c.t.requests.find((x) => x.id === req.params.id);
      if (!r || !(r.requesterId === c.userId || isParticipant(r, c.userId) || c.perms.has(PERMS.ruleManage[0]))) throw notFound('Approval request');
      return requestDetail(c, r);
    })
    .on('POST', '/approvals/requests/:id/actions', (req) => {
      // Phase 8: plan / change-request approvals live in the planning mock (same endpoint, same body and result).
      const ext = externalApprovals;
      if (ext && ext.owns(auth.tenantCaller(req).tenantId, req.params.id)) return ext.act(req, req.params.id);
      const c = signedIn(req, 'approvals');
      const b = body(req);
      strictKeys(b, ['action', 'operationId', 'version', 'comment', 'delegateToUserId'], '');
      const out = act(c, req.params.id, b);
      if (!out.replayed && out.action !== 'COMMENT' && out.action !== 'DELEGATE') audit(c, `approval.${out.action.toLowerCase()}`, 'approval_request', out.requestId, str(b.comment) || null);
      save();
      return out;
    })
    .on('POST', '/approvals/bulk', (req) => {
      const c = need(req, PERMS.bulkAct, 'approvals');
      if (!c.perms.has(ACT)) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: ACT });
      const b = body(req);
      strictKeys(b, ['action', 'comment', 'items'], '');
      const action = str(b.action);
      if (action !== 'APPROVE' && action !== 'REJECT') throw invalid('action', 'Invalid option');
      const items = Array.isArray(b.items) ? (b.items as Record<string, unknown>[]) : [];
      if (!items.length || items.length > 100) throw invalid('items', '1–100 items');
      const comment = str(b.comment);
      if (action === 'REJECT' && !comment) throw err('VALIDATION_FAILED', 'Add a reason', 400, [{ path: 'comment', code: 'REQUIRED' }]);
      const results = items.map((it) => {
        const requestId = str(it?.requestId);
        try {
          const r = act(c, requestId, { action, operationId: it?.operationId, version: it?.version, ...(comment ? { comment } : {}) });
          return { requestId, ok: true, status: r.status, error: null };
        } catch (e) {
          const ae = e instanceof ApiError ? e : null;
          const d = ae?.details && typeof ae.details === 'object' && !Array.isArray(ae.details) ? (ae.details as { reason?: unknown }) : {};
          return { requestId, ok: false, status: null, error: { code: ae?.code ?? 'INTERNAL_ERROR', reason: typeof d.reason === 'string' ? d.reason : null, message: ae?.message ?? 'Unexpected error' } };
        }
      });
      save();
      return { results };
    })
    .on('GET', '/approvals/settings', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      return c.t.approvalSettings ?? { fallbackRoleKeys: ['ORG_ADMIN'], version: 0, updatedAt: null };
    })
    .on('PUT', '/approvals/settings', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const b = body(req);
      strictKeys(b, ['fallbackRoleKeys', 'version', 'reason'], '');
      const keys = b.fallbackRoleKeys;
      if (!Array.isArray(keys) || keys.length < 1 || keys.length > 10 || keys.some((k) => typeof k !== 'string')) throw invalid('fallbackRoleKeys', '1–10 role keys');
      const roles = new Set(mockLiveRoles(c.tenantId).map((r) => r.key));
      const unknown = (keys as string[]).findIndex((k) => !roles.has(k));
      if (unknown >= 0) throw err('VALIDATION_FAILED', 'Unknown role', 400, [{ path: `fallbackRoleKeys.${unknown}`, code: 'ROLE_NOT_FOUND' }]);
      const reason = reasonOf(b);
      const cur = c.t.approvalSettings ?? { fallbackRoleKeys: ['ORG_ADMIN'], version: 0, updatedAt: null };
      if (b.version !== cur.version) throw err('CONFLICT', 'The settings were changed by someone else. Reload and try again.', 409, { reason: 'VERSION_CONFLICT', currentVersion: cur.version });
      c.t.approvalSettings = { fallbackRoleKeys: [...new Set(keys as string[])], version: cur.version + 1, updatedAt: nowIso() };
      audit(c, 'approval.settings_changed', 'approval_settings', null, reason, { fallbackRoleKeys: c.t.approvalSettings.fallbackRoleKeys }, { fallbackRoleKeys: cur.fallbackRoleKeys });
      save();
      return c.t.approvalSettings;
    })
    .on('GET', '/approvals/delegations', (req) => {
      const c = need(req, PERMS.delegationManage, 'approvals');
      const who = req.query.get('who') ?? 'mine';
      if (who !== 'mine' && who !== 'all') throw invalid('who', 'Invalid option');
      if (who === 'all' && !c.perms.has(PERMS.ruleManage[0])) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: PERMS.ruleManage[0] });
      return c.t.delegations
        .filter((d) => who === 'all' || d.fromUserId === c.userId || d.toUserId === c.userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
        .slice(0, 500)
        .map((d) => delegationDto(c, d));
    })
    .on('POST', '/approvals/delegations', (req) => {
      const c = need(req, PERMS.delegationManage, 'approvals');
      const b = body(req);
      strictKeys(b, ['toUserId', 'fromUserId', 'startsOn', 'endsOn', 'entityKeys', 'reason'], '');
      const to = str(b.toUserId);
      const from = str(b.fromUserId) || c.userId;
      const startsOn = str(b.startsOn);
      const endsOn = str(b.endsOn);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw invalid('startsOn', 'YYYY-MM-DD');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) throw invalid('endsOn', 'YYYY-MM-DD');
      const entityKeys = Array.isArray(b.entityKeys) ? (b.entityKeys as unknown[]).map(String) : [];
      if (entityKeys.length > 50 || entityKeys.some((k) => !ENTITY_KEY_RE.test(k))) throw invalid('entityKeys', 'Invalid key');
      const reason = reasonOf(b);
      if (from !== c.userId && !c.perms.has(PERMS.ruleManage[0])) throw err('FORBIDDEN', 'Only rule managers delegate for someone else', 403, { permission: PERMS.ruleManage[0] });
      if (endsOn < startsOn) throw err('VALIDATION_FAILED', 'The end is before the start', 400, [{ path: 'endsOn', code: 'BEFORE_START' }]);
      if (to === from) throw err('VALIDATION_FAILED', 'Choose someone else', 400, [{ path: 'toUserId', code: 'SELF' }]);
      if (!mockTenantUsers(c.tenantId).some((u) => u.id === from)) throw err('VALIDATION_FAILED', 'Unknown person', 400, [{ path: 'fromUserId', code: 'NOT_FOUND' }]);
      if (!userActive(c.tenantId, to)) throw err('VALIDATION_FAILED', 'This person cannot approve', 400, [{ path: 'toUserId', code: 'NOT_ELIGIBLE' }]);
      if (endsOn < todayIso()) throw err('VALIDATION_FAILED', 'The period is over', 400, [{ path: 'endsOn', code: 'IN_PAST' }]);
      const overlap = c.t.delegations.find((d) => d.fromUserId === from && !d.revokedAt && d.startsOn <= endsOn && d.endsOn >= startsOn);
      if (overlap) throw err('CONFLICT', 'A delegation already covers part of this period', 409, { reason: 'OVERLAP', delegationId: overlap.id });
      const d: MDelegation = { id: uuid(), fromUserId: from, toUserId: to, startsOn, endsOn, entityKeys, reason, revokedAt: null, createdAt: nowIso() };
      c.t.delegations.push(d);
      audit(c, 'approval.delegation_created', 'approval_delegation', d.id, reason, { fromUserId: from, toUserId: to, startsOn, endsOn, entityKeys });
      // started today → pending steps of the delegator get the delegate now
      if (startsOn <= todayIso()) {
        for (const r of c.t.requests) {
          const step = r.steps[r.currentStep];
          if (r.status !== 'PENDING' || step?.status !== 'PENDING' || !step.approvers.some((a) => a.userId === from && a.status === 'PENDING' && !a.delegatedFrom)) continue;
          const def = ruleDefOf(c.t, r);
          if (!def.delegationAllowed) continue;
          const exclude = def.selfApproval === 'FORBIDDEN' ? [r.requesterId] : [];
          addApprovers(c.tenantId, c.t, r, { ...def, delegationAllowed: false }, step, delegatesOf(c.tenantId, c.t, [from], r.entityKey, exclude, r.ownerUserId));
        }
      }
      save();
      return delegationDto(c, d);
    })
    .on('POST', '/approvals/delegations/:id/revoke', (req) => {
      const c = need(req, PERMS.delegationManage, 'approvals');
      const b = body(req);
      strictKeys(b, ['reason'], '');
      const reason = reasonOf(b);
      const d = c.t.delegations.find((x) => x.id === req.params.id);
      if (!d || (d.fromUserId !== c.userId && !c.perms.has(PERMS.ruleManage[0]))) throw notFound('Delegation');
      if (d.revokedAt) throw err('CONFLICT', 'Already revoked', 409, { reason: 'NO_CHANGE' });
      d.revokedAt = nowIso();
      for (const r of c.t.requests) for (const s of r.steps) for (const a of s.approvers) if (a.userId === d.toUserId && a.delegatedFrom === d.fromUserId && a.status === 'PENDING' && a.via === 'DELEGATED') a.status = 'REMOVED';
      audit(c, 'approval.delegation_revoked', 'approval_delegation', d.id, reason, { revokedAt: d.revokedAt }, { revokedAt: null });
      save();
      return delegationDto(c, d);
    });

  function publishedFormDto(f: MForm, v: MVersion<FormSchema>) {
    return { key: f.key, labels: f.labels, description: f.description, purpose: f.purpose, entityKey: f.entityKey, version: v.version, schema: v.body, publishedAt: v.publishedAt };
  }
  function submissionDto(c: Caller, s: MSubmission) {
    return { id: s.id, formKey: s.formKey, formVersion: s.formVersion, entityKey: s.entityKey, recordId: s.recordId, customerId: s.customerId, customerName: s.customerId ? (workForms?.customerName(c.tenantId, s.customerId) ?? null) : null, data: s.data, submittedBy: s.submittedBy, submittedByName: userName(c.tenantId, s.submittedBy), operationId: s.operationId, clientTime: s.clientTime, createdAt: s.createdAt };
  }
  /** Submission scope = the submitter within the caller's scope of form.submission.view. */
  function submissionVisible(c: Caller, s: MSubmission) {
    // server (N2): answers of a visit form — the owner, or visit.record.view in scope of the owner
    const visit = c.t.forms.find((f) => f.key === s.formKey)?.purpose === 'visit';
    if (visit && s.submittedBy === c.userId) return true;
    const v = mockVisibleUsers(c.tenantId, c.userId, visit ? 'visit.record.view' : 'form.submission.view');
    return v === 'ALL' || v.has(s.submittedBy);
  }
  /** The tenant's own submissions plus the work-form answers of other mocks (never stored twice). */
  function allSubmissions(c: Caller, formKey?: string): MSubmission[] {
    const keys = formKey ? [formKey] : c.t.forms.filter((f) => f.purpose !== 'custom' && f.purpose !== 'entity').map((f) => f.key);
    return [...c.t.submissions, ...keys.flatMap((k) => workForms?.submissions(c.tenantId, k) ?? [])];
  }
  /** Keyset page over rows already sorted newest first by (sortKey desc, id desc). */
  function keysetPage<T extends { id: string }>(rows: T[], q: URLSearchParams, dto: (r: T) => unknown, sortKey: (r: T) => string) {
    const limitRaw = q.get('limit');
    const limit = limitRaw === null ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalid('limit', '1–200');
    const cursor = q.get('cursor');
    let start = 0;
    if (cursor) {
      let parts: string[];
      try {
        parts = atob(cursor).split('|');
      } catch {
        throw invalid('cursor', 'invalid');
      }
      if (parts.length !== 2) throw invalid('cursor', 'invalid');
      const [k, id] = parts;
      start = rows.findIndex((r) => sortKey(r) < k || (sortKey(r) === k && r.id < id));
      if (start < 0) start = rows.length;
    }
    const page = rows.slice(start, start + limit);
    const last = page[page.length - 1];
    return mockCursorPage(page.map(dto), start + limit < rows.length && last ? btoa(`${sortKey(last)}|${last.id}`) : null);
  }
  /**
   * Phase 10 §11.2 records sort: `sort` = updatedAt | createdAt | status | a top-level field of a sortable type, `order`
   * asc | desc; empty values last in both directions; ties by id. The cursor (`s.`-prefixed) belongs to one sort + order.
   */
  const SORTABLE_TYPES = new Set(['text', 'qr', 'dropdown', 'radio', 'number', 'decimal', 'currency', 'rating', 'date', 'datetime']);
  const NUMERIC_TYPES = new Set(['number', 'decimal', 'currency', 'rating']);
  /** Order of the list (and of the export when it names a sort, §11.8): empty values last, ties by id. */
  function sortRecords(rows: MRecord[], def: EntityDefinition, sort: string, order: string) {
    if (order !== 'asc' && order !== 'desc') throw invalid('order', 'asc or desc');
    const field = (def.schema as { fields?: { key: string; type: string }[] }).fields?.find((f) => f.key === sort);
    if (!['updatedAt', 'createdAt', 'status'].includes(sort) && !(field && SORTABLE_TYPES.has(field.type))) throw invalid('sort', 'This column cannot be sorted', 'NOT_SORTABLE');
    const numeric = field ? NUMERIC_TYPES.has(field.type) : false;
    const valueOf = (r: MRecord): string | number | null => {
      const v = sort === 'updatedAt' ? r.updatedAt : sort === 'createdAt' ? r.createdAt : sort === 'status' ? r.stateKey : r.data[sort];
      if (v === undefined || v === null || v === '') return null;
      if (numeric) return typeof v === 'number' && Number.isFinite(v) ? v : null;
      return typeof v === 'string' || typeof v === 'number' ? String(v) : null;
    };
    const dir = order === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = valueOf(a);
      const y = valueOf(b);
      if (x === null || y === null) return x === y ? a.id.localeCompare(b.id) : x === null ? 1 : -1;
      const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return cmp ? cmp * dir : a.id.localeCompare(b.id) * dir;
    });
  }
  function sortedRecordPage(rows: MRecord[], def: EntityDefinition, sort: string, order: string, q: URLSearchParams, dto: (r: MRecord) => unknown) {
    const sorted = sortRecords(rows, def, sort, order);
    const limitRaw = q.get('limit');
    const limit = limitRaw === null ? 50 : Number(limitRaw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalid('limit', '1–200');
    const cursor = q.get('cursor');
    let start = 0;
    if (cursor) {
      let parts: string[] = [];
      try {
        parts = cursor.startsWith('s.') ? atob(cursor.slice(2)).split('|') : [];
      } catch {
        parts = [];
      }
      if (parts.length !== 3 || parts[0] !== sort || parts[1] !== order || !Number.isInteger(Number(parts[2]))) throw invalid('cursor', 'This cursor belongs to another sort', 'INVALID');
      start = Number(parts[2]);
    }
    const page = sorted.slice(start, start + limit);
    return mockCursorPage(page.map(dto), start + limit < sorted.length ? `s.${btoa(`${sort}|${order}|${start + limit}`)}` : null);
  }
  /** Records in scope with the §11.3 filters (state, owner, node, full-text search, ≤ 5 `f.<searchField>`). */
  function filteredRecords(c: Caller, key: string, def: EntityDefinition, q: URLSearchParams, action: Action) {
    const filters = [...q.entries()].filter(([k]) => k.startsWith('f.')).map(([k, v]) => [k.slice(2), v] as const);
    for (const [k] of filters) if (!def.searchFields.includes(k)) throw invalid(`f.${k}`, 'not filterable');
    if (filters.length > 5) throw invalid('f', 'At most 5 field filters');
    const search = (q.get('search') ?? '').trim().toLowerCase();
    if (search.length > 200) throw invalid('search', 'At most 200 characters');
    const tokens = search.split(/\s+/).filter(Boolean);
    // §11.7.2: `ids=<uuid,…>` (≤ 100) — lookup titles by id; unknown / out-of-scope ids are dropped, a bad uuid is 400.
    const idList = (q.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (idList.length > 100) throw invalid('ids', 'At most 100 ids');
    if (idList.some((x) => !/^[0-9a-f-]{8,}$/i.test(x))) throw invalid('ids', 'Not a uuid');
    const idSet = idList.length ? new Set(idList) : null;
    return liveRecords(c.t, key)
      .filter((r) => !idSet || idSet.has(r.id))
      .filter((r) => inScope(c, r, action))
      .filter((r) => (!q.get('state') || r.stateKey === q.get('state')) && (!q.get('ownerUserId') || r.ownerUserId === q.get('ownerUserId')) && (!q.get('nodeId') || r.nodeId === q.get('nodeId')))
      .filter((r) => filters.every(([k, v]) => uniqueNorm(r.data[k]) === uniqueNorm(v)))
      .filter((r) => {
        if (!tokens.length) return true;
        const hay = searchText(def, titleOf(c.t, r), r.data);
        return tokens.every((tk) => hay.includes(tk));
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  }
  function publishedEntityDto(t: TStudio, e: MEntity, can: Record<Action, boolean>) {
    const p = published(e)!;
    return { key: e.key, labels: e.labels, pluralLabels: e.pluralLabels, icon: e.icon, version: p.version, definition: p.body, can, workflow: publishedWorkflowView(t, p.body.workflowKey ?? null) };
  }
  /** §11.10.1: published states in studio order, then states found only in older versions (retired); transition labels. */
  function publishedWorkflowView(t: TStudio, key: string | null) {
    const w = key ? t.workflows.find((x) => x.key === key) : undefined;
    const pub = w && published(w);
    if (!w || !pub) return null;
    const states = pub.body.states.map((s) => ({ code: s.code, labels: s.labels, category: s.category, color: s.color ?? null, initial: Boolean(s.initial), terminal: Boolean(s.terminal), retired: false }));
    for (const v of [...w.versions].sort((a, b) => b.version - a.version))
      for (const s of v.body.states) if (!states.some((x) => x.code === s.code)) states.push({ code: s.code, labels: s.labels, category: s.category, color: s.color ?? null, initial: Boolean(s.initial), terminal: Boolean(s.terminal), retired: true });
    return { key: w.key, version: pub.version, states, transitions: pub.body.transitions.map((x) => ({ action: x.action, from: x.from, to: x.to, labels: x.labels ?? {} })) };
  }
  function jobDto(j: MJob) {
    return { id: j.id, kind: 'IMPORT', entityKey: j.entityKey, status: j.status, dryRun: j.dryRun, result: j.result, createdBy: j.actorId, createdAt: j.createdAt, finishedAt: j.finishedAt };
  }
  function relationDto(c: Caller, x: MRel) {
    const toTitle =
      x.target === 'user'
        ? userName(c.tenantId, x.toId)
        : x.target === 'customer'
          ? null
          : (() => {
              const r = c.t.records.find((y) => y.id === x.toId && !y.deleted);
              return r ? titleOf(c.t, r) : null;
            })();
    return { id: x.id, relationKey: x.relationKey, target: x.target, fromRecordId: x.fromRecordId, toId: x.toId, toTitle, createdAt: x.createdAt };
  }
  /** nodeId: only for an entity linked to a hierarchy (nodeTreeKey). */
  function checkNode(def: EntityDefinition, v: unknown): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (!def.nodeTreeKey) throw invalid('nodeId', 'This entity is not linked to a hierarchy');
    if (typeof v !== 'string' || !UUID_RE.test(v)) throw invalid('nodeId', 'unknown node');
    return v;
  }
  /** ownerUserId: ASSIGNED only; an ACTIVE user in the caller's scope. */
  function checkOwner(c: Caller, def: EntityDefinition, key: string, v: unknown): string {
    if (v === undefined || v === null || v === '' || v === c.userId) return c.userId;
    if (def.ownerMode !== 'ASSIGNED') throw invalid('ownerUserId', 'The owner is the creator for this entity');
    const id = String(v);
    const vis = mockVisibleUsers(c.tenantId, c.userId, entityPerm(key, 'create'));
    if (!userActive(c.tenantId, id) || (vis !== 'ALL' && !vis.has(id))) throw invalid('ownerUserId', 'Unknown owner');
    return id;
  }
  /** Idempotency-Key replay (24 h on the server): same key + caller → the first response. */
  function idempotent<T>(c: Caller, req: MockRequest, run: () => T): T {
    const k = req.headers.get('Idempotency-Key');
    if (!k) return run();
    const id = `idem:${c.userId}:${req.method}:${req.path}:${k}`;
    if (id in c.t.ops) return c.t.ops[id] as T;
    const out = run();
    c.t.ops[id] = out;
    save();
    return out;
  }
  /** Next number of the period; a number already held by a live record is skipped. */
  function nextNumber(t: TStudio, entityKey: string, a: NonNullable<EntityDefinition['autoNumber']>): string {
    const day = todayIso();
    const k = `${entityKey}|${autoNumberPeriod(a.reset, day)}`;
    t.counters ??= {};
    let seq = t.counters[k] ?? 0;
    let value = '';
    for (let i = 0; i < 1000; i++) {
      seq++;
      value = formatAutoNumber(a, day, seq);
      if (!t.records.some((r) => r.entityKey === entityKey && !r.deleted && r.data[a.field] === value)) break;
    }
    t.counters[k] = seq;
    return value;
  }
  function insertRecord(c: Caller, e: MEntity, p: MVersion<EntityDefinition>, data: Values, nodeId: string | null, ownerUserId: string | null): MRecord {
    // §11.9.3: the server numbers the record after validation (counter per organization + entity + period).
    const an = p.body.autoNumber;
    if (an) data = { ...data, [an.field]: nextNumber(c.t, e.key, an) };
    const wf = p.body.workflowKey ? c.t.workflows.find((w) => w.key === p.body.workflowKey) : null;
    const wfp = wf ? published(wf) : null;
    const initial = wfp ? initialStateOf(wfp.body) : null;
    const r: MRecord = {
      id: uuid(),
      entityKey: e.key,
      entityVersion: p.version,
      data,
      nodeId,
      ownerUserId: ownerUserId ?? c.userId,
      workflowKey: wfp ? wf!.key : null,
      workflowVersion: wfp?.version ?? null,
      stateKey: initial,
      pendingApprovalId: null,
      version: 1,
      createdBy: c.userId,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    c.t.records.push(r);
    audit(c, 'entity_record.created', `entity_record:${e.key}`, r.id, null);
    return r;
  }
  /** §11.5 definition shape (zod in the server): codes, actions, categories, colours, evidence, side effects, sizes. */
  function parseWorkflowDefinition(v: unknown, path: string): WorkflowDefinition {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid(path, 'Required');
    const d = v as Record<string, unknown>;
    if (!Array.isArray(d.states) || !d.states.length) throw invalid(`${path}.states`, 'At least one state');
    if (d.states.length > 50) throw invalid(`${path}.states`, 'At most 50 states');
    if (!Array.isArray(d.transitions)) throw invalid(`${path}.transitions`, 'Required');
    if (d.transitions.length > 200) throw invalid(`${path}.transitions`, 'At most 200 transitions');
    const states = (d.states as Record<string, unknown>[]).map((s, i) => {
      const p = `${path}.states.${i}`;
      if (!s || typeof s !== 'object') throw invalid(p, 'Expected an object');
      if (typeof s.code !== 'string' || !STATE_CODE_RE.test(s.code)) throw invalid(`${p}.code`, 'UPPER_SNAKE_CASE');
      if (!['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'].includes(s.category as string)) throw invalid(`${p}.category`, 'Invalid option');
      if (s.color !== undefined && (typeof s.color !== 'string' || !COLOR_RE.test(s.color))) throw invalid(`${p}.color`, '#RRGGBB');
      for (const f of ['initial', 'terminal'] as const) if (s[f] !== undefined && typeof s[f] !== 'boolean') throw invalid(`${p}.${f}`, 'Expected a boolean');
      // §11.9.6 entry / exit actions: the strict side-effect types, ≤ 10 each.
      const acts: { onEnter?: SideEffect[]; onExit?: SideEffect[] } = {};
      for (const k of ['onEnter', 'onExit'] as const) {
        if (s[k] === undefined) continue;
        if (!Array.isArray(s[k]) || (s[k] as unknown[]).length > 10) throw invalid(`${p}.${k}`, 'Up to 10 actions');
        acts[k] = (s[k] as Record<string, unknown>[]).map((x, j) => parseSideEffect(x, `${p}.${k}.${j}`));
      }
      return { code: s.code, category: s.category as StateCategory, labels: labelsBody(s.labels, `${p}.labels`), ...(s.color ? { color: s.color as string } : {}), ...(s.initial !== undefined ? { initial: s.initial as boolean } : {}), ...(s.terminal !== undefined ? { terminal: s.terminal as boolean } : {}), ...acts };
    });
    const transitions = (d.transitions as Record<string, unknown>[]).map((t, i): WfTransition => {
      const p = `${path}.transitions.${i}`;
      if (!t || typeof t !== 'object') throw invalid(p, 'Expected an object');
      for (const f of ['from', 'to'] as const) if (typeof t[f] !== 'string' || !STATE_CODE_RE.test(t[f] as string)) throw invalid(`${p}.${f}`, 'UPPER_SNAKE_CASE');
      if (typeof t.action !== 'string' || !ACTION_RE.test(t.action)) throw invalid(`${p}.action`, 'lower_snake_case');
      if (t.rejectTo !== undefined && (typeof t.rejectTo !== 'string' || !STATE_CODE_RE.test(t.rejectTo))) throw invalid(`${p}.rejectTo`, 'UPPER_SNAKE_CASE');
      if (t.permissions !== undefined && (!Array.isArray(t.permissions) || t.permissions.length > 20 || t.permissions.some((x) => typeof x !== 'string' || x.length > 120))) throw invalid(`${p}.permissions`, 'Up to 20 permission keys');
      let evidence: WfTransition['evidence'];
      if (t.evidence !== undefined) {
        const e = t.evidence as Record<string, unknown>;
        if (!e || typeof e !== 'object' || Array.isArray(e)) throw invalid(`${p}.evidence`, 'Expected an object');
        const extra = Object.keys(e).filter((k) => !['photo', 'gps', 'signature', 'comment', 'form'].includes(k));
        if (extra.length) throw invalid(`${p}.evidence`, `Unrecognized key: "${extra[0]}"`);
        for (const k of ['photo', 'gps', 'signature', 'comment'] as const) if (e[k] !== undefined && typeof e[k] !== 'boolean') throw invalid(`${p}.evidence.${k}`, 'Expected a boolean');
        if (e.form !== undefined && (typeof e.form !== 'string' || e.form.length > 64)) throw invalid(`${p}.evidence.form`, 'Invalid');
        evidence = e as WfTransition['evidence'];
      }
      let sideEffects: WfTransition['sideEffects'];
      if (t.sideEffects !== undefined) {
        if (!Array.isArray(t.sideEffects) || t.sideEffects.length > 10) throw invalid(`${p}.sideEffects`, 'Up to 10 side effects');
        sideEffects = (t.sideEffects as Record<string, unknown>[]).map((x, j) => parseSideEffect(x, `${p}.sideEffects.${j}`));
      }
      if (t.approvalRule !== undefined && (typeof t.approvalRule !== 'string' || t.approvalRule.length > 64)) throw invalid(`${p}.approvalRule`, 'Invalid');
      if (t.reasonRequired !== undefined && typeof t.reasonRequired !== 'boolean') throw invalid(`${p}.reasonRequired`, 'Expected a boolean');
      return {
        from: t.from as string,
        to: t.to as string,
        action: t.action,
        ...(t.labels !== undefined ? { labels: labelsBody(t.labels, `${p}.labels`) } : {}),
        ...(t.permissions !== undefined ? { permissions: t.permissions as string[] } : {}),
        ...(t.guard !== undefined ? { guard: t.guard } : {}),
        ...(evidence ? { evidence } : {}),
        ...(t.reasonRequired !== undefined ? { reasonRequired: t.reasonRequired as boolean } : {}),
        ...(sideEffects ? { sideEffects } : {}),
        ...(t.approvalRule !== undefined ? { approvalRule: t.approvalRule as string } : {}),
        ...(t.rejectTo !== undefined ? { rejectTo: t.rejectTo as string } : {}),
      };
    });
    return { states, transitions };
  }
  /** §11.5 publish / save checks + references → 400 VALIDATION_FAILED `definition.<path>`. */
  function checkWorkflowOr400(t: TStudio, w: WorkflowDefinition, key?: string) {
    // §11.13: the visit workflow takes photo / signature / form evidence, state onEnter / onExit and transition side
    // effects; approval rules and rejectTo stay refused (NOT_SUPPORTED_FOR_VISIT, no untilPhase).
    if (key === 'visit') {
      const refused = ['approvalRule', 'rejectTo'] as const;
      const bad = w.transitions.flatMap((tr, i) => refused.filter((f) => tr[f] !== undefined).map((f) => ({ path: `definition.transitions.${i}.${f}`, code: 'NOT_SUPPORTED_FOR_VISIT' })));
      if (bad.length) throw err('VALIDATION_FAILED', 'Not supported on the visit workflow yet', 400, bad);
    }
    const issues = workflowIssues(w, {
      openEntryStates: key === 'visit',
      permissionExists: permissionExists(t),
      formExists: (k) => t.forms.some((f) => f.key === k && published(f)),
      ruleExists: (k) => t.rules.some((r) => r.key === k),
    });
    if (issues.length) throw err('VALIDATION_FAILED', 'The workflow has errors', 400, issues.map((x) => ({ ...x, path: `definition.${x.path}` })));
  }
  /**
   * §11.8.3 side effects, strict per type: notify { to, template }, createTask { title, assignTo, dueInHours? },
   * startSla { hours }, webhook { endpointId } — refused (WEBHOOK_NOT_AVAILABLE) until the Phase 12 endpoint registry.
   */
  function parseSideEffect(x: Record<string, unknown>, p: string): SideEffect {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw invalid(p, 'Expected an object');
    strictKeys(x, ['type', 'config'], p);
    if (!(SIDE_EFFECT_TYPES as readonly string[]).includes(x.type as string)) throw invalid(`${p}.type`, 'Invalid option');
    const type = x.type as SideEffect['type'];
    if (type === 'webhook') throw err('VALIDATION_FAILED', 'Webhooks are not available yet', 400, [{ path: p, code: 'WEBHOOK_NOT_AVAILABLE', params: { untilPhase: 12 } }]);
    const cfg = x.config;
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw invalid(`${p}.config`, 'Expected an object');
    const o = cfg as Record<string, unknown>;
    const AUD = ['OWNER', 'ACTOR', 'MANAGER'];
    const hours = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 8760;
    if (type === 'notify') {
      strictKeys(o, ['to', 'template'], `${p}.config`);
      if (!AUD.includes(o.to as string)) throw invalid(`${p}.config.to`, 'Invalid option');
      if (typeof o.template !== 'string' || !/^[a-z][a-z0-9_.]{1,79}$/.test(o.template)) throw invalid(`${p}.config.template`, 'Invalid');
    } else if (type === 'createTask') {
      strictKeys(o, ['title', 'assignTo', 'dueInHours'], `${p}.config`);
      if (typeof o.title !== 'string' || !o.title.trim() || o.title.length > 200) throw invalid(`${p}.config.title`, '1–200 characters');
      if (!AUD.includes(o.assignTo as string)) throw invalid(`${p}.config.assignTo`, 'Invalid option');
      if (o.dueInHours !== undefined && !hours(o.dueInHours)) throw invalid(`${p}.config.dueInHours`, '1–8760');
    } else {
      strictKeys(o, ['hours'], `${p}.config`);
      if (!hours(o.hours)) throw invalid(`${p}.config.hours`, '1–8760');
    }
    return { type, config: o };
  }
  /** TransitionEvidence (strict): photos ≤ 10 file ids, gps (accuracy, capturedAt), signature file id. */
  function parseEvidence(v: unknown): { photos?: string[]; gps?: { lat: number; lng: number; accuracy: number; capturedAt: string }; signature?: string } {
    if (v === undefined) return {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid('evidence', 'Expected an object');
    const e = v as Record<string, unknown>;
    const extra = Object.keys(e).filter((k) => !['photos', 'gps', 'signature'].includes(k));
    if (extra.length) throw invalid('evidence', `Unrecognized key: "${extra[0]}"`);
    // §11.8.3: photos / signature are file ids (uuid); gps needs accuracy and capturedAt (ISO with offset).
    if (e.photos !== undefined && (!Array.isArray(e.photos) || e.photos.length < 1 || e.photos.length > 10 || e.photos.some((x) => typeof x !== 'string' || !UUID_RE.test(x)))) throw invalid('evidence.photos', '1–10 file ids');
    if (e.gps !== undefined) {
      const g = e.gps as Record<string, unknown>;
      if (!g || typeof g !== 'object' || Object.keys(g).some((k) => !['lat', 'lng', 'accuracy', 'capturedAt'].includes(k))) throw invalid('evidence.gps', 'Invalid location');
      if (typeof g.lat !== 'number' || typeof g.lng !== 'number' || Math.abs(g.lat) > 90 || Math.abs(g.lng) > 180) throw invalid('evidence.gps', 'Invalid location');
      if (typeof g.accuracy !== 'number' || g.accuracy < 0) throw invalid('evidence.gps.accuracy', 'Required');
      if (typeof g.capturedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(g.capturedAt)) throw invalid('evidence.gps.capturedAt', 'ISO date-time with offset');
    }
    if (e.signature !== undefined && (typeof e.signature !== 'string' || !UUID_RE.test(e.signature))) throw invalid('evidence.signature', 'File id');
    return e as never;
  }
  /** Approval rule draft (pending §11.6): JSONLogic subset, steps, known entity. */
  /** ApprovalRuleDefinition (beatplan_back src/contracts/approvals.ts): strict keys, defaults applied. */
  function parseRuleDefinition(v: unknown, p: string): RuleDefinition {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw invalid(p, 'Expected an object');
    const o = v as Record<string, unknown>;
    strictKeys(o, ['triggerActions', 'condition', 'priority', 'treeKey', 'steps', 'delegationAllowed', 'selfApproval'], `${p}.`);
    const triggerActions = o.triggerActions === undefined ? [] : o.triggerActions;
    if (!Array.isArray(triggerActions) || triggerActions.length > 20) throw invalid(`${p}.triggerActions`, 'At most 20 actions');
    triggerActions.forEach((a, i) => {
      if (typeof a !== 'string' || !ACTION_RE.test(a)) throw invalid(`${p}.triggerActions.${i}`, 'Invalid action');
    });
    const priority = o.priority === undefined ? 0 : o.priority;
    if (typeof priority !== 'number' || !Number.isInteger(priority) || priority < -1000 || priority > 1000) throw invalid(`${p}.priority`, '-1000 to 1000');
    const treeKey = o.treeKey === undefined ? 'ORG_REPORTING' : o.treeKey;
    if (typeof treeKey !== 'string' || treeKey.length > 64) throw invalid(`${p}.treeKey`, 'Invalid');
    if (!Array.isArray(o.steps) || o.steps.length < 1 || o.steps.length > 15) throw invalid(`${p}.steps`, '1–15 steps');
    const steps = (o.steps as unknown[]).map((raw, i) => {
      const sp = `${p}.steps.${i}`;
      if (!raw || typeof raw !== 'object') throw invalid(sp, 'Expected an object');
      const s = raw as Record<string, unknown>;
      strictKeys(s, ['route', 'mode', 'slaHours', 'reminderHours', 'escalation'], `${sp}.`);
      const route = s.route as Record<string, unknown> | undefined;
      let r: RuleDefinition['steps'][number]['route'];
      if (route?.type === 'LEVELS_UP') {
        strictKeys(route, ['type', 'levels'], `${sp}.route.`);
        if (typeof route.levels !== 'number' || !Number.isInteger(route.levels) || route.levels < 1 || route.levels > 15) throw invalid(`${sp}.route.levels`, '1–15');
        r = { type: 'LEVELS_UP', levels: route.levels };
      } else if (route?.type === 'ROLE_AT_ANCESTOR') {
        strictKeys(route, ['type', 'roleKey'], `${sp}.route.`);
        if (typeof route.roleKey !== 'string' || !route.roleKey || route.roleKey.length > 64) throw invalid(`${sp}.route.roleKey`, 'Required');
        r = { type: 'ROLE_AT_ANCESTOR', roleKey: route.roleKey };
      } else if (route?.type === 'USERS') {
        strictKeys(route, ['type', 'userIds'], `${sp}.route.`);
        if (!Array.isArray(route.userIds) || route.userIds.length < 1 || route.userIds.length > 20 || route.userIds.some((u) => typeof u !== 'string' || !u)) throw invalid(`${sp}.route.userIds`, '1–20 people');
        r = { type: 'USERS', userIds: route.userIds as string[] };
      } else throw invalid(`${sp}.route.type`, 'Invalid option');
      const mode = s.mode === undefined ? 'ANY' : s.mode;
      if (mode !== 'ANY' && mode !== 'ALL') throw invalid(`${sp}.mode`, 'Invalid option');
      const sla = s.slaHours ?? null;
      if (sla !== null && (typeof sla !== 'number' || sla < 0.25 || sla > 1440)) throw invalid(`${sp}.slaHours`, '0.25–1440');
      const rem = s.reminderHours === undefined ? [] : s.reminderHours;
      if (!Array.isArray(rem) || rem.length > 5 || rem.some((h) => typeof h !== 'number' || h < 0.25 || h > 1440)) throw invalid(`${sp}.reminderHours`, 'Up to 5 numbers, 0.25–1440');
      const escalation = s.escalation === undefined ? 'NEXT_LEVEL' : s.escalation;
      if (!(ESCALATIONS as readonly unknown[]).includes(escalation)) throw invalid(`${sp}.escalation`, 'Invalid option');
      return { route: r, mode, slaHours: sla, reminderHours: rem as number[], escalation: escalation as (typeof ESCALATIONS)[number] };
    });
    const delegationAllowed = o.delegationAllowed === undefined ? true : o.delegationAllowed;
    if (typeof delegationAllowed !== 'boolean') throw invalid(`${p}.delegationAllowed`, 'Expected a boolean');
    const selfApproval = o.selfApproval === undefined ? 'FORBIDDEN' : o.selfApproval;
    if (selfApproval !== 'FORBIDDEN' && selfApproval !== 'ALLOWED') throw invalid(`${p}.selfApproval`, 'Invalid option');
    return { triggerActions: triggerActions as string[], ...(o.condition !== undefined && o.condition !== null ? { condition: o.condition } : {}), priority, treeKey, steps, delegationAllowed, selfApproval } as RuleDefinition;
  }
  /** Save / publish checks (§11.6): entity, condition subset, tree, named users / roles, ascending reminders. */
  function checkRule(c: Caller, entityKey: string, d: RuleDefinition) {
    // §11.9.5 plan limit max_approval_levels (contract ceiling 15 is the 400 of parseRuleDefinition).
    const limit = mockApprovalLevels(c.tenantId);
    if (d.steps.length > limit) throw err('QUOTA_EXCEEDED', `Your plan allows ${limit} approval levels per rule`, 409, { key: 'max_approval_levels', limit, used: d.steps.length, path: 'definition.steps', upgradeHint: true });
    const issues: { path: string; code: string; params?: Record<string, unknown> }[] = [];
    if (!c.t.entities.some((e) => e.key === entityKey)) issues.push({ path: 'entityKey', code: 'ENTITY_NOT_FOUND', params: { entity: entityKey } });
    if (d.condition !== undefined && d.condition !== null) issues.push(...checkLogic(d.condition, 'definition.condition').map((x) => ({ path: x.path, code: x.code, params: x.params })));
    if (d.treeKey !== 'ORG_REPORTING') issues.push({ path: 'definition.treeKey', code: 'TREE_NOT_FOUND', params: { tree: d.treeKey } });
    const users = new Set(mockTenantUsers(c.tenantId).map((u) => u.id));
    const roles = new Set(mockLiveRoles(c.tenantId).map((r) => r.key));
    d.steps.forEach((s, i) => {
      const p = `definition.steps.${i}`;
      if (s.route.type === 'USERS' && s.route.userIds.some((u) => !users.has(u))) issues.push({ path: `${p}.route.userIds`, code: 'USER_NOT_FOUND' });
      if (s.route.type === 'ROLE_AT_ANCESTOR' && !roles.has(s.route.roleKey)) issues.push({ path: `${p}.route.roleKey`, code: 'ROLE_NOT_FOUND', params: { role: s.route.roleKey } });
      if ([...s.reminderHours].sort((a, b) => a - b).join() !== s.reminderHours.join()) issues.push({ path: `${p}.reminderHours`, code: 'NOT_ASCENDING' });
    });
    if (issues.length) throw err('VALIDATION_FAILED', 'The rule has errors', 400, issues);
  }
}

const FORM_PURPOSES = ['custom', 'visit', 'task', 'claim', 'entity'];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPORT_MAX_ROWS = 10_000;

/** §2 generated permissions of an entity (labels from its plural name). */
function generatedPerms(e: MEntity): SeedPermission[] {
  const verbs: Record<(typeof GENERATED_ACTIONS)[number], [string, string, string]> = {
    view: ['View', 'देखें', 'पहा'],
    create: ['Create', 'बनाएँ', 'तयार करा'],
    update: ['Update', 'बदलें', 'बदला'],
    delete: ['Delete', 'हटाएँ', 'हटवा'],
    export: ['Export', 'निर्यात करें', 'निर्यात करा'],
    import: ['Import', 'आयात करें', 'आयात करा'],
  };
  return GENERATED_ACTIONS.map((a, i) => ({
    key: entityPermission(e.key, a),
    groupKey: 'records',
    moduleKey: 'dynamic_entities',
    labels: { en: `${verbs[a][0]} ${e.pluralLabels.en || e.key}`, hi: `${e.pluralLabels.hi ?? (e.pluralLabels.en || e.key)} — ${verbs[a][1]}`, mr: `${e.pluralLabels.mr ?? (e.pluralLabels.en || e.key)} — ${verbs[a][2]}` },
    channel: generatedChannel(a),
    sensitive: a === 'delete' || a === 'export',
    sortOrder: 10_000 + i,
  }));
}

/** Phase 7 hook: the published custom-field schema of a core object (null = none yet). */
/** Active codes of a master list of an organization (seeded on first use) — used by the Phase 7 mock. */
export function mockMasterCodes(tenantId: string, listKey: string): Set<string> {
  const st = tenant(tenantId);
  return new Set(st.values.filter((v) => v.listKey === listKey && v.active && !v.deleted).map((v) => v.code));
}

/** Phase 7 hook: live values of a master list (sort order) with labels and metadata (e.g. customer_status `active`). */
export function mockMasterValues(tenantId: string, listKey: string): { code: string; labels: Labels; active: boolean; metadata: Record<string, unknown> }[] {
  return tenant(tenantId)
    .values.filter((v) => v.listKey === listKey && !v.deleted)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
    .map((v) => ({ code: v.code, labels: v.labels, active: v.active, metadata: v.metadata }));
}

/**
 * Phase 11 §13.B3a: numeric top-level fields of the published visit forms (purpose or entity `visit`), first form by key
 * per field key — what the KPI measure catalogue offers as `field:<key>`.
 */
export function mockVisitFormNumericFields(tenantId: string): { key: string; labels: Partial<Labels> }[] {
  const numeric = new Set(['number', 'decimal', 'currency', 'rating', 'calculated']);
  const out = new Map<string, Partial<Labels>>();
  for (const f of [...tenant(tenantId).forms].sort((a, b) => a.key.localeCompare(b.key))) {
    if (f.purpose !== 'visit' && f.entityKey !== 'visit') continue;
    const body = published(f)?.body as { fields?: { key?: string; type?: string; labels?: Partial<Labels> }[] } | undefined;
    for (const x of body?.fields ?? []) if (x.key && x.type && numeric.has(x.type) && !out.has(x.key)) out.set(x.key, x.labels && Object.keys(x.labels).length ? x.labels : { en: x.key });
  }
  return [...out].sort(([a], [b]) => a.localeCompare(b)).map(([key, labels]) => ({ key, labels }));
}

export function mockCustomFieldSchema(tenantId: string, target: CustomFieldTarget): FormSchema | null {
  const x = tenant(tenantId).customFields.find((y) => y.target === target);
  return x?.versions[x.versions.length - 1]?.schema ?? null;
}
