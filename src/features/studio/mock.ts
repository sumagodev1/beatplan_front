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
import { mockEnabledModules, mockTenantUsers } from '@/features/platform/mock';
import { authzOf, mockAppendAudit, mockRolesOf, mockSetGeneratedPermissions, mockUsersWithRoleKey, mockVisibleUsers } from '@/features/rbac/mock';
import { mockReportingChain } from '@/features/hierarchy/mock';
import { SEED_PERMISSIONS } from '@/features/rbac/seed';
import type { SeedPermission } from '@/features/rbac/seed';
import { checkLogic, checkSchema, clean, testLogic, uniqueFields, validate, walkFields, type FieldError, type FormSchema } from '@/features/forms/engine';

type Values = Record<string, unknown>;
import { csvObjects, toCsv } from './csv';
import { CUSTOM_FIELD_CORES, MASTER_SEED, TERM_CATALOGUE, WORKFLOW_SEED, WS_TERM_KEYS } from './seed';
import { CODE_RE, DEF_KEY_RE, ENTITY_KEY_RE, entityPermission, GENERATED_ACTIONS, generatedChannel, recordTitle, schemaDiff, validateRule, validateWorkflow, type Problem } from './rules';
import { PERMS } from './perms';
import type { EntityBody, Labels, RuleBody, WorkflowBody } from './schemas';

const KEY = 'mockStudio';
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
  reason: string | null;
}
interface MDef<B> {
  key: string;
  labels: Labels;
  description: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE';
  draft: B | null;
  versions: MVersion<B>[];
  version: number;
  updatedAt: string;
}
interface MEntity extends Omit<MDef<EntityBody>, 'labels'> {
  labels: { singular: Labels; plural: Labels };
  icon: string | null;
}
interface MForm extends MDef<{ schema: FormSchema }> {
  purpose: string;
  entityKey: string | null;
}
interface MWorkflow extends MDef<WorkflowBody> {
  entityKey: string | null;
  isSystem: boolean;
}
type MRule = MDef<RuleBody>;
interface MCustom extends MDef<{ schema: FormSchema }> {
  coreEntityKey: string;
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
  ownerUserId: string;
  workflowKey: string | null;
  workflowVersion: number | null;
  stateKey: string | null;
  pendingApprovalId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  deleted?: boolean;
}
interface MRel {
  id: string;
  fromRecordId: string;
  toRecordId: string;
  relationKey: string;
}
interface MHist {
  id: string;
  recordId: string;
  transitionKey: string | null;
  fromState: string | null;
  toState: string | null;
  outcome: 'CREATED' | 'UPDATED' | 'MOVED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'RETURNED';
  actorId: string | null;
  comment: string | null;
  evidence: Record<string, unknown>;
  at: string;
}
interface MApprover {
  userId: string;
  why: string;
  decision: 'APPROVED' | 'REJECTED' | 'RETURNED' | null;
  viaDelegationFrom: string | null;
}
interface MStep {
  index: number;
  mode: 'ANY' | 'ALL';
  status: 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'SKIPPED';
  approvers: MApprover[];
  slaHours: number | null;
  startedAt: string | null;
  dueAt: string | null;
  escalated?: boolean;
}
interface MAction {
  id: string;
  type: 'APPROVE' | 'REJECT' | 'RETURN' | 'DELEGATE' | 'COMMENT' | 'ESCALATE' | 'REROUTE';
  actorId: string | null;
  comment: string | null;
  toUserId: string | null;
  at: string;
}
interface MRequest {
  id: string;
  entityKey: string;
  recordId: string;
  transitionKey: string;
  toState: string;
  ruleKey: string;
  ruleVersion: number;
  escalation: RuleBody['escalation'];
  allowDelegation: boolean;
  requesterId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'RETURNED' | 'CANCELLED';
  currentStep: number;
  steps: MStep[];
  actions: MAction[];
  summary: Values;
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
  active: boolean;
  createdAt: string;
}
interface MImport {
  id: string;
  entityKey: string;
  actorId: string;
  status: 'PREVIEW' | 'DONE';
  rows: { data: Values; errors: FieldError[] }[];
  created: number;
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
  imports: MImport[];
  /** operationId → response (idempotent replays). */
  ops: Record<string, unknown>;
  configVersion: number;
}
interface MockState {
  tenants: Record<string, TStudio>;
}

let state: MockState = { tenants: {} };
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
const todayIso = () => nowIso().slice(0, 10);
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
    customFields: [],
    imports: [],
    ops: {},
    configVersion: 1,
  };
  MASTER_SEED.forEach((l, li) => {
    t.lists.push({ id: uuid(), key: l.key, labels: l.labels, description: {}, isSystem: true, allowCustom: l.allowCustom ?? true, parentListKey: null, sortOrder: (li + 1) * 10, version: 1, updatedAt: at });
    l.values.forEach((v) =>
      t.values.push({ id: uuid(), listKey: l.key, code: v.code, labels: v.labels, color: v.color ?? null, metadata: v.metadata ?? {}, parentValueId: null, sortOrder: v.sort * 10, active: true, isSystem: true, version: 1, updatedAt: at }),
    );
  });
  for (const w of WORKFLOW_SEED)
    t.workflows.push({ key: w.key, labels: w.labels, description: null, entityKey: w.entityKey, isSystem: true, status: 'ACTIVE', draft: null, versions: [{ version: 1, body: w.body, publishedAt: at, publishedBy: null, reason: 'Default workflow' }], version: 1, updatedAt: at });
  for (const c of CUSTOM_FIELD_CORES) t.customFields.push({ coreEntityKey: c.key, key: c.key, labels: c.labels, description: null, status: 'DRAFT', draft: null, versions: [], version: 1, updatedAt: at });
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

function tenant(tenantId: string): TStudio {
  if (!state.tenants[tenantId]) {
    state.tenants[tenantId] = seedTenant(tenantId);
    save();
  }
  return state.tenants[tenantId];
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
const problemsError = (problems: Problem[]) => {
  const op = problems.find((p) => p.code === 'UNSUPPORTED_OPERATOR' || p.code === 'LOGIC_TOO_DEEP' || p.code === 'LOGIC_TOO_LARGE');
  if (op) return err(op.code === 'UNSUPPORTED_OPERATOR' ? 'UNSUPPORTED_OPERATOR' : 'VALIDATION_FAILED', 'The condition uses something that is not supported', 400, [{ path: op.path, code: op.code, message: op.code, params: op.params }]);
  return err('VALIDATION_FAILED', 'The definition is not valid', 400, problems.map((p) => ({ path: p.path, code: p.code, message: p.code, params: p.params })));
};
/** 400 UNSUPPORTED_OPERATOR / VALIDATION_FAILED when a JSONLogic value is outside the subset. */
function assertLogic(logic: unknown, path: string) {
  if (logic === null || logic === undefined) return;
  const issues = checkLogic(logic, path);
  if (issues.length) throw problemsError(issues);
}
function assertSchema(schema: unknown, path = 'schema'): FormSchema {
  const s = schema as FormSchema;
  if (!s || typeof s !== 'object' || s.schemaVersion !== 1 || !Array.isArray(s.fields)) throw invalid(path, 'A form schema with schemaVersion 1 is required');
  const probs = checkSchema(s);
  if (probs.length) throw problemsError(probs.map((p) => ({ ...p, path: p.path ? `${path}.${p.path}` : path })));
  if (JSON.stringify(s).length > 200_000) throw invalid(path, 'The schema is too large');
  return s;
}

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

/* ---------------- approval engine ---------------- */
function activeDelegationsTo(t: TStudio, userId: string, entityKey: string) {
  const d = todayIso();
  return t.delegations.filter((x) => x.active && x.toUserId === userId && x.startsOn <= d && x.endsOn >= d && (!x.entityKeys.length || x.entityKeys.includes(entityKey)));
}

/** Approvers of one step for a requester (who and why), before policy filters. */
function routeStep(tenantId: string, step: RuleBody['steps'][number], requesterId: string): { userId: string; why: string }[] {
  const chain = mockReportingChain(tenantId, requesterId);
  if (step.route.type === 'USERS') return step.route.userIds.map((u) => ({ userId: u, why: 'USER' }));
  if (step.route.type === 'LEVELS_UP') {
    // Back traversal: the n-th ancestor node that has people (empty nodes are skipped).
    const withPeople = chain.filter((c) => c.depth > 0 && c.people.some((p) => p.isPrimary && p.userId !== requesterId));
    const hit = withPeople[step.route.levels - 1];
    return hit ? hit.people.filter((p) => p.isPrimary).map((p) => ({ userId: p.userId, why: `LEVELS_UP:${step.route.type === 'LEVELS_UP' ? step.route.levels : 0}:${hit.nodeName}` })) : [];
  }
  const roleKey = step.route.roleKey;
  for (const c of chain.filter((x) => x.depth > 0)) {
    const holders = c.people.filter((p) => mockRolesOf(tenantId, p.userId).some((r) => r.key === roleKey));
    if (holders.length) return holders.map((p) => ({ userId: p.userId, why: `ROLE_AT_ANCESTOR:${roleKey}:${c.nodeName}` }));
  }
  return [];
}

/** Resolve every step: active approvers with the request in scope; self-approval removed unless allowed; fallback Org Admin. */
function resolveSteps(tenantId: string, rule: RuleBody, requesterId: string): { index: number; mode: 'ANY' | 'ALL'; slaHours: number | null; approvers: { userId: string; why: string }[]; fallback: boolean }[] {
  return rule.steps.map((s, index) => {
    const seen = new Set<string>();
    let approvers = routeStep(tenantId, s, requesterId).filter((a) => {
      if (seen.has(a.userId)) return false;
      seen.add(a.userId);
      if (!userActive(tenantId, a.userId)) return false;
      if (!rule.selfApproval && a.userId === requesterId) return false;
      if (!authzOf(tenantId, a.userId).permissions.includes(PERMS.act[0])) return false;
      const vis = mockVisibleUsers(tenantId, a.userId, PERMS.act[0]);
      return vis === 'ALL' || vis.has(requesterId);
    });
    let fallback = false;
    if (!approvers.length && rule.fallback === 'ORG_ADMIN') {
      approvers = mockUsersWithRoleKey(tenantId, 'ORG_ADMIN')
        .filter((u) => userActive(tenantId, u) && (rule.selfApproval || u !== requesterId))
        .map((u) => ({ userId: u, why: 'FALLBACK_ORG_ADMIN' }));
      fallback = true;
    }
    return { index, mode: s.mode, slaHours: s.slaHours, approvers, fallback };
  });
}

/** Published, active rules of an entity + transition, by priority (lower first). The transition's bound rule is a candidate too. */
function candidateRules(t: TStudio, entityKey: string, transitionKey: string, boundKey: string | null, drafts = false): { rule: MRule; body: RuleBody; version: number }[] {
  const out: { rule: MRule; body: RuleBody; version: number }[] = [];
  for (const r of t.rules) {
    const body = drafts && r.draft ? r.draft : published(r)?.body;
    const version = drafts && r.draft ? published(r)?.version ?? 0 : published(r)?.version ?? 0;
    if (!body || (!drafts && r.status !== 'ACTIVE')) continue;
    if (body.entityKey !== entityKey) continue;
    if (body.trigger !== transitionKey && r.key !== boundKey) continue;
    out.push({ rule: r, body, version });
  }
  return out.sort((a, b) => a.body.priority - b.body.priority || a.rule.key.localeCompare(b.rule.key));
}

/** Data of guards and rule conditions: the record's values, plus `$ctx.actor` / `$ctx.context` (as the engine's `$ctx`). */
const ruleScope = (data: Values, actorId: string, ctx: Record<string, unknown> = {}) => ({ ...data, $ctx: { actor: { id: actorId }, context: ctx } });

function startStep(r: MRequest, i: number) {
  const s = r.steps[i];
  s.status = 'PENDING';
  s.startedAt = nowIso();
  s.dueAt = s.slaHours ? new Date(now().getTime() + s.slaHours * 3_600_000).toISOString() : null;
  r.currentStep = i;
}

/** The caller may act on the request's current step (directly or by delegation): returns the approver row. */
function actingRow(t: TStudio, r: MRequest, userId: string): MApprover | null {
  if (r.status !== 'PENDING') return null;
  const s = r.steps[r.currentStep];
  if (!s || s.status !== 'PENDING') return null;
  const direct = s.approvers.find((a) => a.userId === userId && !a.decision);
  if (direct) return direct;
  if (!r.allowDelegation) return null;
  for (const d of activeDelegationsTo(t, userId, r.entityKey)) {
    const a = s.approvers.find((x) => x.userId === d.fromUserId && !x.decision);
    if (a) return a;
  }
  return null;
}

/** SLA: overdue pending steps escalate once (next level → Org Admin; ORG_ADMIN → Org Admin), as the hourly job does. */
function runSla(tenantId: string, t: TStudio) {
  let changed = false;
  for (const r of t.requests) {
    if (r.status !== 'PENDING') continue;
    const s = r.steps[r.currentStep];
    if (!s?.dueAt || s.escalated || s.dueAt > nowIso() || r.escalation === 'NONE') continue;
    s.escalated = true;
    const admins = mockUsersWithRoleKey(tenantId, 'ORG_ADMIN').filter((u) => userActive(tenantId, u) && !s.approvers.some((a) => a.userId === u));
    for (const u of admins) s.approvers.push({ userId: u, why: 'ESCALATED', decision: null, viaDelegationFrom: null });
    r.actions.push({ id: uuid(), type: 'ESCALATE', actorId: null, comment: null, toUserId: admins[0] ?? null, at: nowIso() });
    changed = true;
  }
  if (changed) save();
}

export function installStudioMock(server: MockServer, auth: StudioMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  state = (persist && loadJSON<MockState>(KEY)) || { tenants: {} };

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
  /** Idempotent replays by operationId (per caller). */
  const once = <T>(c: Caller, opId: unknown, run: () => T): T => {
    const id = str(opId);
    if (!id) throw invalid('operationId', 'Required');
    const k = `${c.userId}:${id}`;
    if (k in c.t.ops) return c.t.ops[k] as T;
    const out = run();
    c.t.ops[k] = out;
    const keys = Object.keys(c.t.ops);
    if (keys.length > 2000) for (const x of keys.slice(0, keys.length - 2000)) delete c.t.ops[x];
    return out;
  };

  /* ---------- DTOs ---------- */
  const liveValues = (t: TStudio, key: string) => t.values.filter((v) => v.listKey === key && !v.deleted).sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
  const listDto = (t: TStudio, l: MList) => {
    const vals = liveValues(t, l.key);
    return { id: l.id, key: l.key, labels: l.labels, description: l.description, isSystem: l.isSystem, allowCustom: l.allowCustom, parentListKey: l.parentListKey, sortOrder: l.sortOrder, valueCount: vals.length, activeValueCount: vals.filter((v) => v.active).length, version: l.version, updatedAt: l.updatedAt };
  };
  const termView = (t: TStudio) => ({
    version: t.terms.version,
    terms: TERM_CATALOGUE.map((x) => {
      const o = t.terms.overrides[x.key] ?? null;
      return { key: x.key, group: x.group, defaultLabels: x.labels, labels: o, effective: { en: o?.en ?? x.labels.en, hi: o?.hi ?? x.labels.hi, mr: o?.mr ?? x.labels.mr } };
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
  const defDto = <B>(d: MDef<B>) => ({ key: d.key, labels: d.labels, description: d.description, status: d.status, publishedVersion: published(d)?.version ?? null, draft: d.draft, published: published(d)?.body ?? null, version: d.version, updatedAt: d.updatedAt });
  const entityDto = (t: TStudio, e: MEntity) => ({ ...defDto(e as unknown as MDef<EntityBody>), labels: e.labels, icon: e.icon, recordCount: t.records.filter((r) => r.entityKey === e.key && !r.deleted).length });
  const formDto = (f: MForm) => ({ ...defDto(f), purpose: f.purpose, entityKey: f.entityKey });
  const wfDto = (w: MWorkflow) => ({ ...defDto(w), entityKey: w.entityKey, isSystem: w.isSystem });
  const customDto = (x: MCustom) => {
    const d = defDto(x);
    return { coreEntityKey: x.coreEntityKey, labels: x.labels, publishedVersion: d.publishedVersion, draft: d.draft, published: d.published, version: d.version, updatedAt: d.updatedAt };
  };
  const versionsDto = <B>(d: MDef<B>) => [...d.versions].reverse().map((v) => ({ version: v.version, publishedAt: v.publishedAt, publishedBy: v.publishedBy, reason: v.reason }));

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
  const optionsFor = (t: TStudio) => (src: string) => {
    const [kind, key] = src.split(':');
    if (kind === 'master') return t.values.filter((v) => v.listKey === key && v.active && !v.deleted).map((v) => v.code);
    if (kind === 'entity') return t.records.filter((r) => r.entityKey === key && !r.deleted).map((r) => r.id);
    return undefined;
  };
  const permissionExists = (t: TStudio) => (k: string) => PERM.has(k) || t.entities.some((e) => GENERATED_ACTIONS.some((a) => entityPermission(e.key, a) === k));

  /* ---------- record helpers ---------- */
  const entityPerm = (key: string, a: (typeof GENERATED_ACTIONS)[number]) => entityPermission(key, a);
  const visibleOwners = (c: Caller, entityKey: string, action: (typeof GENERATED_ACTIONS)[number] = 'view') => mockVisibleUsers(c.tenantId, c.userId, entityPerm(entityKey, action));
  const inScope = (c: Caller, r: MRecord, action: (typeof GENERATED_ACTIONS)[number] = 'view') => {
    const v = visibleOwners(c, r.entityKey, action);
    return v === 'ALL' || v.has(r.ownerUserId);
  };
  const recordOr404 = (c: Caller, entityKey: string, id: string, action: (typeof GENERATED_ACTIONS)[number] = 'view') => {
    const r = c.t.records.find((x) => x.id === id && x.entityKey === entityKey && !x.deleted);
    // Out of scope looks exactly like missing (no existence leak).
    if (!r || !inScope(c, r, action)) throw notFound('Record');
    return r;
  };
  const wfVersionOf = (t: TStudio, r: MRecord) => (r.workflowKey ? versionAt(t.workflows.find((w) => w.key === r.workflowKey) ?? { versions: [] }, r.workflowVersion)?.body ?? null : null);
  const stateRef = (t: TStudio, r: MRecord) => {
    const s = wfVersionOf(t, r)?.states.find((x) => x.key === r.stateKey);
    return s ? { key: s.key, labels: s.labels, color: s.color, category: s.category } : null;
  };
  const entityVersionBody = (t: TStudio, r: MRecord) => versionAt(entityOr404(t, r.entityKey), r.entityVersion)?.body ?? null;
  const recordDto = (c: Caller, r: MRecord) => {
    const e = entityOr404(c.t, r.entityKey);
    const b = entityVersionBody(c.t, r);
    return {
      id: r.id,
      entityKey: r.entityKey,
      entityVersion: r.entityVersion,
      title: recordTitle(b?.titleTemplate ?? '', r.data, e.labels.singular.en),
      data: r.data,
      nodeId: r.nodeId,
      nodeName: null,
      ownerUserId: r.ownerUserId,
      ownerName: userName(c.tenantId, r.ownerUserId),
      workflowVersion: r.workflowVersion,
      state: stateRef(c.t, r),
      pendingApprovalId: r.pendingApprovalId,
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  };
  const hist = (t: TStudio, h: Omit<MHist, 'id' | 'at'>) => t.history.push({ id: uuid(), at: nowIso(), ...h });

  /** Engine validation (hidden stripped, calculated set) + unique keys → 400 VALIDATION_FAILED / 409 DUPLICATE. */
  const validateRecord = (c: Caller, entityKey: string, b: EntityBody, data: unknown, exceptId?: string): Values => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('data', 'Required');
    const ctx = { today: todayIso(), optionsFor: optionsFor(c.t), data: { actor: { id: c.userId } } };
    const errors = validate(b.schema, data as Values, ctx);
    if (errors.length) throw err('VALIDATION_FAILED', 'Some values are not valid', 400, errors.map((e) => ({ path: `data.${e.path}`, code: e.code, params: e.params ?? {}, message: e.code })));
    const cleaned = clean(b.schema, data as Values, ctx);
    const uniqueSets = [...b.uniqueKeys];
    for (const k of uniqueFields(b.schema)) if (!uniqueSets.some((s) => s.length === 1 && s[0] === k)) uniqueSets.push([k]);
    const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : JSON.stringify(v));
    for (const set of uniqueSets) {
      if (set.some((k) => cleaned[k] === undefined || cleaned[k] === null || cleaned[k] === '')) continue;
      const dup = c.t.records.find((r) => r.entityKey === entityKey && !r.deleted && r.id !== exceptId && set.every((k) => norm(r.data[k]) === norm(cleaned[k])));
      if (dup) throw err('DUPLICATE', 'A record with the same values already exists', 409, set.map((k) => ({ path: `data.${k}`, code: 'UNIQUE', params: { fields: set } })));
    }
    return cleaned;
  };

  /** Transitions of a record's workflow version available from its state, with guard result for the caller. */
  const availableTransitions = (c: Caller, r: MRecord) => {
    const wf = wfVersionOf(c.t, r);
    if (!wf || r.pendingApprovalId) return [];
    return wf.transitions
      .filter((x) => x.from.includes(r.stateKey ?? ''))
      .filter((x) => !x.permissions.length || x.permissions.some((p) => c.perms.has(p)))
      .map((x) => {
        const guardOk = x.guard === null || x.guard === undefined || testLogic(x.guard, ruleScope(r.data, c.userId), { today: todayIso() });
        const approval = Boolean(x.approvalRuleKey) || c.t.rules.some((rl) => rl.status === 'ACTIVE' && published(rl)?.body.entityKey === r.entityKey && published(rl)?.body.trigger === x.key);
        return { key: x.key, labels: x.labels, to: x.to, evidence: x.evidence, approval, allowed: guardOk, blockedReason: guardOk ? null : 'GUARD_FAILED' };
      });
  };

  const moveRecord = (r: MRecord, to: string) => {
    r.stateKey = to;
    r.version++;
    r.updatedAt = nowIso();
  };

  /* ---------- approval request DTOs ---------- */
  const requestDto = (c: Caller, r: MRequest) => {
    const e = c.t.entities.find((x) => x.key === r.entityKey);
    const rec = c.t.records.find((x) => x.id === r.recordId);
    const wf = rec ? wfVersionOf(c.t, rec) : null;
    const tr = wf?.transitions.find((x) => x.key === r.transitionKey);
    const s = r.steps[r.currentStep];
    return {
      id: r.id,
      entityKey: r.entityKey,
      entityLabels: e?.labels.singular ?? { en: r.entityKey },
      recordId: r.recordId,
      recordTitle: rec ? recordTitle(entityVersionBody(c.t, rec)?.titleTemplate ?? '', rec.data, e?.labels.singular.en ?? r.entityKey) : r.recordId,
      transitionKey: r.transitionKey,
      transitionLabels: tr?.labels ?? { en: r.transitionKey },
      ruleKey: r.ruleKey,
      ruleVersion: r.ruleVersion,
      requesterId: r.requesterId,
      requesterName: userName(c.tenantId, r.requesterId) ?? r.requesterId,
      status: r.status,
      currentStep: r.currentStep,
      stepCount: r.steps.length,
      dueAt: r.status === 'PENDING' ? (s?.dueAt ?? null) : null,
      overdue: r.status === 'PENDING' && Boolean(s?.dueAt && s.dueAt < nowIso()),
      summary: r.summary,
      canAct: Boolean(actingRow(c.t, r, c.userId)) && c.perms.has(PERMS.act[0]),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  };
  const requestDetailDto = (c: Caller, r: MRequest) => ({
    ...requestDto(c, r),
    steps: r.steps.map((s) => ({
      index: s.index,
      mode: s.mode,
      status: s.status,
      dueAt: s.dueAt,
      approvers: s.approvers.map((a) => ({ userId: a.userId, name: userName(c.tenantId, a.userId) ?? a.userId, why: a.why, decision: a.decision, viaDelegationFrom: a.viaDelegationFrom ? userName(c.tenantId, a.viaDelegationFrom) : null })),
    })),
    actions: r.actions.map((a) => ({ id: a.id, type: a.type, actorName: userName(c.tenantId, a.actorId), comment: a.comment, toName: userName(c.tenantId, a.toUserId), at: a.at })),
  });
  const requestVisible = (c: Caller, r: MRequest) => {
    if (r.requesterId === c.userId || actingRow(c.t, r, c.userId) || r.steps.some((s) => s.approvers.some((a) => a.userId === c.userId)) || r.actions.some((a) => a.actorId === c.userId)) return true;
    if (!c.perms.has(PERMS.inboxView[0])) return false;
    const v = mockVisibleUsers(c.tenantId, c.userId, PERMS.inboxView[0]);
    return v === 'ALL' || v.has(r.requesterId);
  };

  /** One decision on a request (shared by the single action and bulk). */
  const decide = (c: Caller, r: MRequest, action: 'APPROVE' | 'REJECT' | 'RETURN' | 'DELEGATE' | 'COMMENT', comment: string, toUserId: string | null) => {
    if (action === 'COMMENT') {
      if (!comment) throw invalid('comment', 'Required');
      r.actions.push({ id: uuid(), type: 'COMMENT', actorId: c.userId, comment, toUserId: null, at: nowIso() });
      r.updatedAt = nowIso();
      return;
    }
    if (r.status !== 'PENDING') throw err('CONFLICT', 'This request is already decided', 409, { reason: 'ALREADY_DECIDED', status: r.status });
    const row = actingRow(c.t, r, c.userId);
    if (!row) throw err('FORBIDDEN', 'You are not an approver of the current step', 403, { reason: 'NOT_APPROVER' });
    if (!userActive(c.tenantId, c.userId)) throw err('FORBIDDEN', 'Inactive users cannot approve', 403, { reason: 'APPROVER_INACTIVE' });
    if ((action === 'REJECT' || action === 'RETURN') && !comment) throw invalid('comment', 'A reason is required', 'REASON_REQUIRED');
    const step = r.steps[r.currentStep];
    const rec = c.t.records.find((x) => x.id === r.recordId)!;
    if (action === 'DELEGATE') {
      if (!r.allowDelegation) throw err('FORBIDDEN', 'Delegation is not allowed by the rule', 403, { reason: 'DELEGATION_NOT_ALLOWED' });
      if (!toUserId || !userActive(c.tenantId, toUserId)) throw invalid('toUserId', 'Choose an active person');
      if (toUserId === r.requesterId) throw invalid('toUserId', 'The requester cannot approve', 'SELF_APPROVAL');
      if (step.approvers.some((a) => a.userId === toUserId)) throw invalid('toUserId', 'Already an approver of this step');
      step.approvers = step.approvers.map((a) => (a === row ? { userId: toUserId, why: 'DELEGATED', decision: null, viaDelegationFrom: a.userId } : a));
      r.actions.push({ id: uuid(), type: 'DELEGATE', actorId: c.userId, comment: comment || null, toUserId, at: nowIso() });
      r.updatedAt = nowIso();
      return;
    }
    row.decision = action === 'APPROVE' ? 'APPROVED' : action === 'REJECT' ? 'REJECTED' : 'RETURNED';
    if (row.userId !== c.userId) row.viaDelegationFrom = row.userId;
    r.actions.push({ id: uuid(), type: action, actorId: c.userId, comment: comment || null, toUserId: null, at: nowIso() });
    r.updatedAt = nowIso();
    if (action !== 'APPROVE') {
      step.status = action === 'REJECT' ? 'REJECTED' : 'RETURNED';
      r.status = action === 'REJECT' ? 'REJECTED' : 'RETURNED';
      r.steps.slice(r.currentStep + 1).forEach((s) => (s.status = 'SKIPPED'));
      rec.pendingApprovalId = null;
      rec.version++;
      rec.updatedAt = nowIso();
      hist(c.t, { recordId: rec.id, transitionKey: r.transitionKey, fromState: rec.stateKey, toState: rec.stateKey, outcome: action === 'REJECT' ? 'REJECTED' : 'RETURNED', actorId: c.userId, comment, evidence: {} });
      return;
    }
    const done = step.mode === 'ANY' || step.approvers.every((a) => a.decision === 'APPROVED');
    if (!done) return;
    step.status = 'APPROVED';
    if (r.currentStep + 1 < r.steps.length) {
      startStep(r, r.currentStep + 1);
      return;
    }
    r.status = 'APPROVED';
    rec.pendingApprovalId = null;
    const from = rec.stateKey;
    moveRecord(rec, r.toState);
    hist(c.t, { recordId: rec.id, transitionKey: r.transitionKey, fromState: from, toState: r.toState, outcome: 'APPROVED', actorId: c.userId, comment: comment || null, evidence: {} });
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

  /* ================= studio: generic definition endpoints ================= */
  type Kind = 'forms' | 'workflows' | 'approval-rules';
  const defStore = (t: TStudio, kind: Kind) => (kind === 'forms' ? t.forms : kind === 'workflows' ? t.workflows : t.rules) as MDef<unknown>[];
  const defPerm = (kind: Kind | 'entities' | 'custom-fields') =>
    kind === 'entities' ? PERMS.entityManage : kind === 'forms' || kind === 'custom-fields' ? PERMS.formManage : kind === 'workflows' ? PERMS.workflowManage : PERMS.ruleManage;
  const defModule = (kind: Kind | 'entities' | 'custom-fields') => (kind === 'approval-rules' ? 'approvals' : 'dynamic_entities');
  const defOr404 = (t: TStudio, kind: Kind, key: string) => (kind === 'forms' ? formOr404(t, key) : kind === 'workflows' ? wfOr404(t, key) : ruleOr404(t, key)) as MDef<unknown>;
  const dtoOf = (kind: Kind, d: MDef<unknown>) => (kind === 'forms' ? formDto(d as MForm) : kind === 'workflows' ? wfDto(d as MWorkflow) : defDto(d));

  /** Validate a draft body per kind (400 with paths; JSONLogic subset). */
  const checkDraft = (c: Caller, kind: Kind | 'entities' | 'custom-fields', draft: unknown): unknown => {
    if (kind === 'forms' || kind === 'custom-fields') return { schema: assertSchema((draft as { schema?: unknown })?.schema, 'draft.schema') };
    if (kind === 'workflows') {
      const w = draft as WorkflowBody;
      if (!w || !Array.isArray(w.states) || !Array.isArray(w.transitions)) throw invalid('draft', 'states and transitions are required');
      w.transitions.forEach((t, i) => assertLogic(t.guard, `draft.transitions[${i}].guard`));
      return { states: w.states, transitions: w.transitions, layout: w.layout ?? {} };
    }
    if (kind === 'approval-rules') {
      const r = draft as RuleBody;
      if (!r || !Array.isArray(r.steps)) throw invalid('draft.steps', 'Required');
      assertLogic(r.condition, 'draft.condition');
      const probs = validateRule(r);
      if (probs.length) throw problemsError(probs.map((p) => ({ ...p, path: `draft.${p.path}` })));
      if (!c.t.entities.some((e) => e.key === r.entityKey) && !WORKFLOW_SEED.some((w) => w.entityKey === r.entityKey)) throw invalid('draft.entityKey', 'Unknown entity', 'UNKNOWN_ENTITY');
      return r;
    }
    // entities
    const e = draft as EntityBody;
    if (!e || typeof e !== 'object') throw invalid('draft', 'Required');
    const schema = assertSchema(e.schema, 'draft.schema');
    const fieldKeys = new Set<string>();
    walkFields(schema.fields, (f, p) => !p && fieldKeys.add(f.key));
    (e.uniqueKeys ?? []).forEach((set, i) => set.forEach((k) => !fieldKeys.has(k) && (() => { throw invalid(`draft.uniqueKeys[${i}]`, `Unknown field ${k}`, 'UNKNOWN_FIELD'); })()));
    (e.searchFields ?? []).forEach((k, i) => !fieldKeys.has(k) && (() => { throw invalid(`draft.searchFields[${i}]`, `Unknown field ${k}`, 'UNKNOWN_FIELD'); })());
    (e.relations ?? []).forEach((r, i) => {
      if (!DEF_KEY_RE.test(r.key)) throw invalid(`draft.relations[${i}].key`, 'Invalid key', 'KEY_INVALID');
      if (!c.t.entities.some((x) => x.key === r.targetEntityKey)) throw invalid(`draft.relations[${i}].targetEntityKey`, 'Unknown entity', 'UNKNOWN_ENTITY');
    });
    if (e.workflowKey && !c.t.workflows.some((w) => w.key === e.workflowKey)) throw invalid('draft.workflowKey', 'Unknown workflow', 'UNKNOWN_WORKFLOW');
    if (e.nodeTreeKey && !['ORG_REPORTING', 'TERRITORY'].includes(e.nodeTreeKey)) throw invalid('draft.nodeTreeKey', 'Unknown tree');
    return {
      schema,
      uniqueKeys: e.uniqueKeys ?? [],
      searchFields: e.searchFields ?? [],
      titleTemplate: e.titleTemplate ?? '',
      relations: e.relations ?? [],
      workflowKey: e.workflowKey ?? null,
      nodeTreeKey: e.nodeTreeKey ?? null,
      ownerSemantics: e.ownerSemantics ?? 'CREATOR',
    } satisfies EntityBody;
  };

  /** Publish preview per kind: diff, breaking changes, in-flight counts, records per state, problems. */
  const previewOf = (c: Caller, kind: Kind | 'entities' | 'custom-fields', d: MDef<unknown>) => {
    const pub = published(d);
    const draft = d.draft;
    const base = { toVersion: (pub?.version ?? 0) + 1, added: [] as string[], removed: [] as string[], changed: [] as string[], breaking: [] as Problem[], inFlight: 0, perState: [] as { stateKey: string; count: number }[], problems: [] as Problem[] };
    if (!draft) return { ...base, problems: [{ code: 'NO_DRAFT', path: 'draft' }] };
    if (kind === 'entities' || kind === 'forms' || kind === 'custom-fields') {
      const after = (draft as { schema: FormSchema }).schema;
      const diff = schemaDiff((pub?.body as { schema?: FormSchema } | undefined)?.schema, after);
      const probs: Problem[] = checkSchema(after).map((p) => ({ code: p.code, path: p.path, params: p.params }));
      if (kind === 'entities') {
        const e = draft as EntityBody;
        if (e.workflowKey && !c.t.workflows.some((w) => w.key === e.workflowKey && published(w))) probs.push({ code: 'UNKNOWN_WORKFLOW', path: 'workflowKey' });
        if (!after.fields.some((f) => f.type !== 'section')) probs.push({ code: 'NO_FIELDS', path: 'schema.fields' });
      }
      const inFlight = kind === 'entities' ? c.t.records.filter((r) => r.entityKey === d.key && !r.deleted).length : 0;
      return { ...base, ...diff, inFlight, problems: probs };
    }
    if (kind === 'workflows') {
      const w = draft as WorkflowBody;
      const problems = validateWorkflow(w, { permissionExists: permissionExists(c.t), formExists: (k) => c.t.forms.some((f) => f.key === k && published(f)), ruleExists: (k) => c.t.rules.some((r) => r.key === k) });
      const recs = c.t.records.filter((r) => r.workflowKey === d.key && !r.deleted);
      const perState = (pub?.body as WorkflowBody | undefined)?.states.map((s) => ({ stateKey: s.key, count: recs.filter((r) => r.stateKey === s.key && r.workflowVersion === pub!.version).length })) ?? [];
      const before = new Set((pub?.body as WorkflowBody | undefined)?.states.map((s) => s.key) ?? []);
      const after = new Set(w.states.map((s) => s.key));
      const removed = [...before].filter((k) => !after.has(k));
      const breaking = removed.filter((k) => perState.find((p) => p.stateKey === k)?.count).map((k) => ({ code: 'STATE_REMOVED_IN_USE', path: k }));
      return { ...base, added: [...after].filter((k) => !before.has(k)), removed, changed: [], breaking, inFlight: recs.length, perState, problems };
    }
    const r = draft as RuleBody;
    return { ...base, inFlight: c.t.requests.filter((x) => x.ruleKey === d.key && x.status === 'PENDING').length, problems: validateRule(r) };
  };

  const publishDef = (c: Caller, kind: Kind | 'entities' | 'custom-fields', d: MDef<unknown>, b: Record<string, unknown>) => {
    checkVersion(b, d.version);
    const reason = reasonOf(b);
    const p = previewOf(c, kind, d);
    if (p.problems.length) throw problemsError(p.problems);
    const v = (published(d)?.version ?? 0) + 1;
    d.versions.push({ version: v, body: structuredClone(d.draft), publishedAt: nowIso(), publishedBy: c.userId, reason });
    d.draft = null;
    if (d.status === 'DRAFT') d.status = 'ACTIVE';
    touch(d);
    bumpConfig(c);
    audit(c, `${kind === 'approval-rules' ? 'approval_rule' : kind.replace(/s$/, '').replace('-', '_')}.published`, kind, d.key, reason, { version: v });
    return v;
  };

  for (const kind of ['forms', 'workflows', 'approval-rules'] as const) {
    const base = `/admin/studio/${kind}`;
    server
      .on('GET', base, (req) => {
        const c = need(req, defPerm(kind), defModule(kind));
        const entityKey = req.query.get('entityKey');
        const purpose = req.query.get('purpose');
        return defStore(c.t, kind)
          .filter((d) => {
            const body = (d.draft ?? published(d)?.body) as { entityKey?: string } | null;
            const ek = kind === 'approval-rules' ? body?.entityKey : (d as unknown as { entityKey: string | null }).entityKey;
            return (!entityKey || ek === entityKey) && (!purpose || (d as unknown as MForm).purpose === purpose);
          })
          .map((d) => dtoOf(kind, d));
      })
      .on('GET', `${base}/:key`, (req) => {
        const c = need(req, defPerm(kind), defModule(kind));
        return dtoOf(kind, defOr404(c.t, kind, req.params.key));
      })
      .on('GET', `${base}/:key/versions`, (req) => {
        const c = need(req, defPerm(kind), defModule(kind));
        return versionsDto(defOr404(c.t, kind, req.params.key));
      })
      .on('GET', `${base}/:key/publish-preview`, (req) => {
        const c = need(req, defPerm(kind), defModule(kind));
        return previewOf(c, kind, defOr404(c.t, kind, req.params.key));
      })
      .on('PATCH', `${base}/:key`, (req) => {
        const c = need(req, defPerm(kind), defModule(kind));
        const d = defOr404(c.t, kind, req.params.key);
        const b = body(req);
        checkVersion(b, d.version);
        if (b.labels !== undefined) d.labels = labelsBody(b.labels, 'labels');
        if (b.description !== undefined) d.description = str(b.description) || null;
        if (kind === 'forms' && b.purpose !== undefined) {
          const purpose = str(b.purpose);
          if (!/^[a-z][a-z0-9_]{1,39}$/.test(purpose)) throw invalid('purpose', 'Unknown purpose', 'OPTION');
          (d as MForm).purpose = purpose;
        }
        if (b.draft !== undefined) d.draft = b.draft === null ? null : checkDraft(c, kind, b.draft);
        touch(d);
        audit(c, `${kind}.draft_saved`, kind, d.key, str(b.reason) || null);
        save();
        return dtoOf(kind, d);
      })
      .on('POST', `${base}/:key/publish`, (req) => {
        const c = need(req, defPerm(kind), defModule(kind));
        const d = defOr404(c.t, kind, req.params.key);
        publishDef(c, kind, d, body(req));
        save();
        return dtoOf(kind, d);
      });
  }

  server
    .on('POST', '/admin/studio/forms', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const b = body(req);
      const key = str(b.key);
      if (!DEF_KEY_RE.test(key)) throw invalid('key', 'Lowercase letters, digits and _ (2–40)', 'KEY_INVALID');
      if (c.t.forms.some((f) => f.key === key)) throw err('DUPLICATE', 'A form with this key exists', 409, [{ path: 'key', code: 'DUPLICATE' }]);
      const purpose = str(b.purpose);
      if (!/^[a-z][a-z0-9_]{1,39}$/.test(purpose)) throw invalid('purpose', 'Unknown purpose', 'OPTION');
      const entityKey = str(b.entityKey) || null;
      if (entityKey) entityOr404(c.t, entityKey);
      const reason = reasonOf(b);
      const f: MForm = { key, labels: labelsBody(b.labels, 'labels'), description: str(b.description) || null, purpose, entityKey, status: 'DRAFT', draft: { schema: { schemaVersion: 1, fields: [] } }, versions: [], version: 1, updatedAt: nowIso() };
      c.t.forms.push(f);
      audit(c, 'form.created', 'form', key, reason);
      save();
      return formDto(f);
    })
    .on('GET', '/forms/:key/published', (req) => {
      const c = auth.tenantCaller(req);
      const t = tenant(c.tenantId);
      const f = t.forms.find((x) => x.key === req.params.key && x.status === 'ACTIVE');
      const p = f && published(f);
      if (!f || !p) throw notFound('Form');
      return { key: f.key, version: p.version, labels: f.labels, schema: p.body.schema };
    })
    .on('POST', '/admin/studio/workflows', (req) => {
      const c = need(req, PERMS.workflowManage, 'dynamic_entities');
      const b = body(req);
      const key = str(b.key);
      if (!DEF_KEY_RE.test(key)) throw invalid('key', 'Lowercase letters, digits and _ (2–40)', 'KEY_INVALID');
      if (c.t.workflows.some((w) => w.key === key)) throw err('DUPLICATE', 'A workflow with this key exists', 409, [{ path: 'key', code: 'DUPLICATE' }]);
      const reason = reasonOf(b);
      const from = str(b.cloneFrom);
      const src = from ? wfOr404(c.t, from) : null;
      const draft: WorkflowBody = src
        ? structuredClone(src.draft ?? published(src)!.body)
        : {
            states: [{ key: 'NEW', labels: { en: 'New' } as Labels, color: '#64748b', category: 'OPEN', initial: true, terminal: false }],
            transitions: [],
            layout: { NEW: { x: 0, y: 0 } },
          };
      const w: MWorkflow = { key, labels: labelsBody(b.labels, 'labels'), description: str(b.description) || null, entityKey: str(b.entityKey) || null, isSystem: false, status: 'DRAFT', draft, versions: [], version: 1, updatedAt: nowIso() };
      c.t.workflows.push(w);
      audit(c, 'workflow.created', 'workflow', key, reason);
      save();
      return wfDto(w);
    })
    .on('POST', '/admin/studio/approval-rules/test', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const b = body(req);
      const entityKey = str(b.entityKey);
      const transition = str(b.transition);
      const requester = str(b.requesterUserId);
      if (!entityKey) throw invalid('entityKey', 'Required');
      if (!transition) throw invalid('transition', 'Required');
      if (!mockTenantUsers(c.tenantId).some((u) => u.id === requester)) throw invalid('requesterUserId', 'Unknown user');
      const record = (b.record && typeof b.record === 'object' ? b.record : {}) as Values;
      const cands = candidateRules(c.t, entityKey, transition, null, b.useDrafts === true);
      let matched: { rule: MRule; body: RuleBody; version: number } | null = null;
      const evaluated = cands.map((x) => {
        if (matched) return { key: x.rule.key, matched: false, reason: 'SHADOWED' };
        const ok = testLogic(x.body.condition, ruleScope(record, requester), { today: todayIso() });
        if (ok) matched = x;
        return { key: x.rule.key, matched: ok, reason: ok ? 'MATCHED' : 'CONDITION_FALSE' };
      });
      const m = matched as { rule: MRule; body: RuleBody; version: number } | null;
      return {
        matched: m ? { key: m.rule.key, labels: m.rule.labels, version: m.version, priority: m.body.priority } : null,
        evaluated,
        steps: m ? resolveSteps(c.tenantId, m.body, requester).map((s) => ({ index: s.index, mode: s.mode, fallback: s.fallback, approvers: s.approvers.map((a) => ({ userId: a.userId, name: userName(c.tenantId, a.userId) ?? a.userId, why: a.why })) })) : [],
      };
    })
    .on('POST', '/admin/studio/approval-rules', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const b = body(req);
      const key = str(b.key);
      if (!DEF_KEY_RE.test(key)) throw invalid('key', 'Lowercase letters, digits and _ (2–40)', 'KEY_INVALID');
      if (c.t.rules.some((r) => r.key === key)) throw err('DUPLICATE', 'A rule with this key exists', 409, [{ path: 'key', code: 'DUPLICATE' }]);
      const reason = reasonOf(b);
      const draft = checkDraft(c, 'approval-rules', b.draft) as RuleBody;
      const r: MRule = { key, labels: labelsBody(b.labels, 'labels'), description: str(b.description) || null, status: 'DRAFT', draft, versions: [], version: 1, updatedAt: nowIso() };
      c.t.rules.push(r);
      audit(c, 'approval_rule.created', 'approval_rule', key, reason);
      save();
      return defDto(r);
    })
    .on('POST', '/admin/studio/approval-rules/:key/deactivate', (req) => {
      const c = need(req, PERMS.ruleManage, 'approvals');
      const r = ruleOr404(c.t, req.params.key);
      const b = body(req);
      checkVersion(b, r.version);
      const reason = reasonOf(b);
      r.status = 'INACTIVE';
      touch(r);
      bumpConfig(c);
      audit(c, 'approval_rule.deactivated', 'approval_rule', r.key, reason);
      save();
      return defDto(r);
    })

    /* ================= §2 entities ================= */
    .on('GET', '/admin/studio/entities', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      return c.t.entities.map((e) => entityDto(c.t, e));
    })
    .on('POST', '/admin/studio/entities', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const b = body(req);
      const key = str(b.key);
      if (!ENTITY_KEY_RE.test(key)) throw invalid('key', 'Lowercase letters, digits and _ (2–40)', 'KEY_INVALID');
      const reserved = ['customer', 'visit', 'task', 'claim', 'plan', 'beat_plan', 'user', 'employee', 'work_order'];
      if (reserved.includes(key) || c.t.entities.some((e) => e.key === key)) throw err('DUPLICATE', 'This key is taken', 409, [{ path: 'key', code: 'DUPLICATE' }]);
      const l = (b.labels ?? {}) as { singular?: unknown; plural?: unknown };
      const reason = reasonOf(b);
      const e: MEntity = {
        key,
        labels: { singular: labelsBody(l.singular, 'labels.singular'), plural: labelsBody(l.plural, 'labels.plural') },
        description: str(b.description) || null,
        icon: str(b.icon) || null,
        status: 'DRAFT',
        draft: { schema: { schemaVersion: 1, fields: [] }, uniqueKeys: [], searchFields: [], titleTemplate: '', relations: [], workflowKey: null, nodeTreeKey: null, ownerSemantics: 'CREATOR' },
        versions: [],
        version: 1,
        updatedAt: nowIso(),
      };
      c.t.entities.push(e);
      audit(c, 'entity.created', 'entity', key, reason);
      save();
      return entityDto(c.t, e);
    })
    .on('GET', '/admin/studio/entities/:key', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      return entityDto(c.t, entityOr404(c.t, req.params.key));
    })
    .on('GET', '/admin/studio/entities/:key/versions', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      return versionsDto(entityOr404(c.t, req.params.key) as unknown as MDef<EntityBody>);
    })
    .on('GET', '/admin/studio/entities/:key/publish-preview', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      return previewOf(c, 'entities', entityOr404(c.t, req.params.key) as unknown as MDef<unknown>);
    })
    .on('PATCH', '/admin/studio/entities/:key', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const b = body(req);
      checkVersion(b, e.version);
      if (b.labels !== undefined) {
        const l = (b.labels ?? {}) as { singular?: unknown; plural?: unknown };
        e.labels = { singular: labelsBody(l.singular, 'labels.singular'), plural: labelsBody(l.plural, 'labels.plural') };
      }
      if (b.description !== undefined) e.description = str(b.description) || null;
      if (b.icon !== undefined) e.icon = str(b.icon) || null;
      if (b.draft !== undefined) e.draft = b.draft === null ? null : (checkDraft(c, 'entities', b.draft) as EntityBody);
      touch(e);
      audit(c, 'entity.draft_saved', 'entity', e.key, str(b.reason) || null);
      save();
      return entityDto(c.t, e);
    })
    .on('POST', '/admin/studio/entities/:key/publish', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const wasDraft = e.status === 'DRAFT';
      publishDef(c, 'entities', e as unknown as MDef<unknown>, body(req));
      if (wasDraft || e.status === 'ACTIVE') mockSetGeneratedPermissions(c.tenantId, e.key, generatedPerms(e));
      save();
      return entityDto(c.t, e);
    })
    .on('POST', '/admin/studio/entities/:key/deactivate', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const b = body(req);
      checkVersion(b, e.version);
      const reason = reasonOf(b);
      if (e.status !== 'ACTIVE') throw err('CONFLICT', 'Only an active entity can be deactivated', 409, { reason: 'NOT_ACTIVE' });
      e.status = 'INACTIVE';
      touch(e);
      bumpConfig(c);
      audit(c, 'entity.deactivated', 'entity', e.key, reason);
      save();
      return entityDto(c.t, e);
    })
    .on('POST', '/admin/studio/entities/:key/activate', (req) => {
      const c = need(req, PERMS.entityManage, 'dynamic_entities');
      const e = entityOr404(c.t, req.params.key);
      const b = body(req);
      checkVersion(b, e.version);
      const reason = reasonOf(b);
      if (e.status !== 'INACTIVE') throw err('CONFLICT', 'Only an inactive entity can be activated', 409, { reason: 'NOT_INACTIVE' });
      e.status = 'ACTIVE';
      touch(e);
      bumpConfig(c);
      audit(c, 'entity.activated', 'entity', e.key, reason);
      save();
      return entityDto(c.t, e);
    })

    /* ================= custom fields (§2) ================= */
    .on('GET', '/admin/studio/custom-fields', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      return c.t.customFields.map(customDto);
    })
    .on('GET', '/admin/studio/custom-fields/:core', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const x = c.t.customFields.find((y) => y.coreEntityKey === req.params.core);
      if (!x) throw notFound('Core object');
      return customDto(x);
    })
    .on('PATCH', '/admin/studio/custom-fields/:core', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const x = c.t.customFields.find((y) => y.coreEntityKey === req.params.core);
      if (!x) throw notFound('Core object');
      const b = body(req);
      checkVersion(b, x.version);
      x.draft = b.draft === null ? null : (checkDraft(c, 'custom-fields', b.draft) as { schema: FormSchema });
      touch(x);
      save();
      return customDto(x);
    })
    .on('POST', '/admin/studio/custom-fields/:core/publish', (req) => {
      const c = need(req, PERMS.formManage, 'dynamic_entities');
      const x = c.t.customFields.find((y) => y.coreEntityKey === req.params.core);
      if (!x) throw notFound('Core object');
      publishDef(c, 'custom-fields', x, body(req));
      save();
      return customDto(x);
    })
    .on('GET', '/custom-fields/:core', (req) => {
      const c = auth.tenantCaller(req);
      const x = tenant(c.tenantId).customFields.find((y) => y.coreEntityKey === req.params.core);
      const p = x && published(x);
      if (!x || !p) return { key: req.params.core, version: 0, labels: x?.labels ?? { en: req.params.core }, schema: { schemaVersion: 1, fields: [] } };
      return { key: x.coreEntityKey, version: p.version, labels: x.labels, schema: p.body.schema };
    })

    /* ================= lookups ================= */
    .on('GET', '/lookups/:source', (req) => {
      const [kind, key] = req.params.source.split(':');
      const search = (req.query.get('search') ?? '').toLowerCase();
      if (kind === 'master') {
        const c = auth.tenantCaller(req);
        const t = tenant(c.tenantId);
        listOr404(t, key);
        return t.values
          .filter((v) => v.listKey === key && v.active && !v.deleted && (!search || v.labels.en.toLowerCase().includes(search) || v.code.toLowerCase().includes(search)))
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((v) => ({ value: v.code, labels: v.labels, color: v.color, parent: v.parentValueId ? (t.values.find((p) => p.id === v.parentValueId)?.code ?? null) : null }));
      }
      if (kind === 'entity') {
        const c = need(req, [entityPerm(key, 'view')]);
        const e = entityOr404(c.t, key);
        return c.t.records
          .filter((r) => r.entityKey === key && !r.deleted && inScope(c, r))
          .map((r) => ({ value: r.id, labels: { en: recordTitle(entityVersionBody(c.t, r)?.titleTemplate ?? '', r.data, e.labels.singular.en) }, color: null, parent: null }))
          .filter((o) => !search || o.labels.en.toLowerCase().includes(search))
          .slice(0, 200);
      }
      throw invalid('source', 'master:<key> or entity:<key>');
    })

    /* ================= records (§2, §4 runtime) ================= */
    .on('GET', '/entities/:key', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')]);
      const e = entityOr404(c.t, req.params.key);
      const p = published(e);
      if (!p || e.status !== 'ACTIVE') throw notFound('Entity');
      const wf = p.body.workflowKey ? published(c.t.workflows.find((w) => w.key === p.body.workflowKey) ?? { versions: [] }) : null;
      const can = Object.fromEntries(GENERATED_ACTIONS.map((a) => [a, c.perms.has(entityPerm(e.key, a))])) as Record<(typeof GENERATED_ACTIONS)[number], boolean>;
      return { key: e.key, labels: e.labels, icon: e.icon, version: p.version, schema: p.body.schema, searchFields: p.body.searchFields, relations: p.body.relations, states: wf?.body.states ?? [], can };
    })
    .on('GET', '/entities/:key/records/export', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'export')]);
      const e = entityOr404(c.t, req.params.key);
      const p = published(e);
      if (!p) throw notFound('Entity');
      const keys: string[] = [];
      walkFields(p.body.schema.fields, (f, parent) => !parent && f.type !== 'section' && keys.push(f.key));
      const st = req.query.get('state');
      const rows = c.t.records.filter((r) => r.entityKey === e.key && !r.deleted && inScope(c, r, 'export') && (!st || r.stateKey === st));
      audit(c, 'entity_records.exported', 'entity', e.key, null, { rows: rows.length });
      const fmt = (v: unknown) => (Array.isArray(v) ? v.join(';') : v);
      const csv = toCsv(['id', ...keys, 'state', 'owner', 'updated_at'], rows.map((r) => [r.id, ...keys.map((k) => fmt(r.data[k])), r.stateKey ?? '', userName(c.tenantId, r.ownerUserId) ?? '', r.updatedAt]));
      return new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${e.key}-${todayIso()}.csv"` } });
    })
    .on('POST', '/entities/:key/records/import', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'import')]);
      const e = entityOr404(c.t, req.params.key);
      const p = published(e);
      if (!p || e.status !== 'ACTIVE') throw notFound('Entity');
      const { header, rows } = csvObjects(str(body(req).csv));
      if (!header.length) throw invalid('csv', 'The file needs a header row', 'CSV_HEADER');
      if (rows.length > 5000) throw invalid('csv', 'At most 5,000 rows', 'CSV_TOO_LARGE');
      const fields = new Map<string, FormSchema['fields'][number]>();
      walkFields(p.body.schema.fields, (f, parent) => !parent && fields.set(f.key, f));
      const ctx = { today: todayIso(), optionsFor: optionsFor(c.t) };
      const parsed = rows.map((r) => {
        const data: Values = {};
        for (const [k, raw] of Object.entries(r)) {
          const f = fields.get(k);
          if (!f || raw === '') continue;
          if (['number', 'decimal', 'currency', 'rating'].includes(f.type)) data[k] = Number(raw);
          else if (f.type === 'checkbox') data[k] = ['true', 'yes', '1'].includes(raw.toLowerCase());
          else if (f.type === 'multiselect' || (f.type === 'lookup' && f.lookup?.multiple)) data[k] = raw.split(';').map((x) => x.trim()).filter(Boolean);
          else data[k] = raw;
        }
        return { data, errors: validate(p.body.schema, data, ctx) };
      });
      const job: MImport = { id: uuid(), entityKey: e.key, actorId: c.userId, status: 'PREVIEW', rows: parsed, created: 0 };
      c.t.imports = [...c.t.imports.slice(-9), job];
      save();
      return importDto(job);
    })
    .on('POST', '/entities/:key/records/import/:jobId/run', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'import'), entityPerm(req.params.key, 'create')]);
      if (!c.perms.has(entityPerm(req.params.key, 'create'))) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: entityPerm(req.params.key, 'create') });
      const job = c.t.imports.find((j) => j.id === req.params.jobId && j.entityKey === req.params.key && j.actorId === c.userId);
      if (!job) throw notFound('Import');
      if (job.status === 'DONE') return importDto(job);
      const e = entityOr404(c.t, job.entityKey);
      const p = published(e)!;
      for (const r of job.rows.filter((x) => !x.errors.length)) {
        try {
          createRecord(c, e, p, r.data, null);
          job.created++;
        } catch (ex) {
          r.errors.push({ path: '', code: ex instanceof ApiError && ex.code === 'DUPLICATE' ? 'UNIQUE' : 'RULE' });
        }
      }
      job.status = 'DONE';
      audit(c, 'entity_records.imported', 'entity', e.key, null, { created: job.created });
      save();
      return importDto(job);
    })
    .on('GET', '/entities/:key/records', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')]);
      const e = entityOr404(c.t, req.params.key);
      const p = published(e);
      const q = req.query;
      const search = (q.get('search') ?? '').trim().toLowerCase();
      const fieldFilters = [...q.entries()].filter(([k]) => k.startsWith('f.')).map(([k, v]) => [k.slice(2), v] as const);
      for (const [k] of fieldFilters) if (!p?.body.searchFields.includes(k)) throw invalid(`f.${k}`, 'Only search fields can be filtered', 'NOT_A_SEARCH_FIELD');
      const limit = Math.min(Math.max(Number(q.get('limit')) || 50, 1), 200);
      const all = c.t.records
        .filter((r) => r.entityKey === e.key && !r.deleted && inScope(c, r))
        .filter((r) => !q.get('state') || r.stateKey === q.get('state'))
        .filter((r) => !q.get('owner') || r.ownerUserId === q.get('owner'))
        .filter((r) => !q.get('node') || r.nodeId === q.get('node'))
        .filter((r) => fieldFilters.every(([k, v]) => String(r.data[k] ?? '').toLowerCase() === v.toLowerCase()))
        .filter((r) => {
          if (!search) return true;
          const keys = p?.body.searchFields.length ? p.body.searchFields : Object.keys(r.data);
          return keys.some((k) => String(r.data[k] ?? '').toLowerCase().includes(search));
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
      // Keyset paging over (updatedAt desc, id desc).
      const cursor = q.get('cursor');
      let start = 0;
      if (cursor) {
        const [u, id] = atob(cursor).split('|');
        start = all.findIndex((r) => r.updatedAt < u || (r.updatedAt === u && r.id < id));
        if (start < 0) start = all.length;
      }
      const page = all.slice(start, start + limit);
      const last = page[page.length - 1];
      const next = start + limit < all.length && last ? btoa(`${last.updatedAt}|${last.id}`) : null;
      return mockCursorPage(page.map((r) => recordDto(c, r)), next);
    })
    .on('POST', '/entities/:key/records', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'create')]);
      const e = entityOr404(c.t, req.params.key);
      const p = published(e);
      if (!p || e.status !== 'ACTIVE') throw err('CONFLICT', 'This entity is not active', 409, { reason: 'ENTITY_INACTIVE' });
      const b = body(req);
      const out = once(c, b.operationId, () => recordDto(c, createRecord(c, e, p, b.data, str(b.nodeId) || null)));
      save();
      return out;
    })
    .on('GET', '/entities/:key/records/:id/history', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')]);
      const r = recordOr404(c, req.params.key, req.params.id);
      return c.t.history
        .filter((h) => h.recordId === r.id)
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((h) => ({ id: h.id, transitionKey: h.transitionKey, fromState: h.fromState, toState: h.toState, outcome: h.outcome, actorName: userName(c.tenantId, h.actorId), comment: h.comment, evidence: h.evidence, at: h.at }));
    })
    .on('GET', '/entities/:key/records/:id', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'view')]);
      const r = recordOr404(c, req.params.key, req.params.id);
      const title = (id: string) => {
        const x = c.t.records.find((y) => y.id === id);
        return x ? recordDto(c, x).title : id;
      };
      const relations = c.t.relations
        .filter((x) => x.fromRecordId === r.id || x.toRecordId === r.id)
        .map((x) => {
          const out = x.fromRecordId === r.id;
          const otherId = out ? x.toRecordId : x.fromRecordId;
          const other = c.t.records.find((y) => y.id === otherId && !y.deleted);
          return other && inScope(c, other) ? { id: x.id, relationKey: x.relationKey, toRecordId: otherId, toEntityKey: other.entityKey, toTitle: title(otherId), direction: out ? ('OUT' as const) : ('IN' as const) } : null;
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      return {
        ...recordDto(c, r),
        transitions: c.perms.has(entityPerm(r.entityKey, 'update')) && inScope(c, r, 'update') ? availableTransitions(c, r) : [],
        relations,
        can: { update: c.perms.has(entityPerm(r.entityKey, 'update')) && inScope(c, r, 'update') && !r.pendingApprovalId, delete: c.perms.has(entityPerm(r.entityKey, 'delete')) && inScope(c, r, 'delete') && !r.pendingApprovalId },
      };
    })
    .on('PATCH', '/entities/:key/records/:id', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'update')]);
      const r = recordOr404(c, req.params.key, req.params.id, 'update');
      const b = body(req);
      checkVersion(b, r.version);
      if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for approval', 409, { reason: 'PENDING_APPROVAL' });
      // In-flight records keep the version they started on (decision #34).
      const ver = entityVersionBody(c.t, r)!;
      r.data = validateRecord(c, r.entityKey, ver, b.data, r.id);
      r.version++;
      r.updatedAt = nowIso();
      hist(c.t, { recordId: r.id, transitionKey: null, fromState: r.stateKey, toState: r.stateKey, outcome: 'UPDATED', actorId: c.userId, comment: null, evidence: {} });
      audit(c, 'entity_record.updated', `entity.${r.entityKey}`, r.id, null);
      save();
      return recordDto(c, r);
    })
    .on('DELETE', '/entities/:key/records/:id', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'delete')]);
      const r = recordOr404(c, req.params.key, req.params.id, 'delete');
      const b = body(req);
      checkVersion(b, r.version);
      const reason = reasonOf(b);
      if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for approval', 409, { reason: 'PENDING_APPROVAL' });
      r.deleted = true;
      c.t.relations = c.t.relations.filter((x) => x.fromRecordId !== r.id && x.toRecordId !== r.id);
      audit(c, 'entity_record.deleted', `entity.${r.entityKey}`, r.id, reason);
      save();
      return { ok: true };
    })
    .on('POST', '/entities/:key/records/:id/relations', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'update')]);
      const r = recordOr404(c, req.params.key, req.params.id, 'update');
      const b = body(req);
      const def = entityVersionBody(c.t, r)?.relations.find((x) => x.key === str(b.relationKey));
      if (!def) throw invalid('relationKey', 'Unknown relation', 'UNKNOWN_RELATION');
      const to = c.t.records.find((x) => x.id === str(b.toRecordId) && x.entityKey === def.targetEntityKey && !x.deleted);
      if (!to || !inScope(c, to)) throw invalid('toRecordId', 'Choose a record you can see', 'NOT_FOUND');
      if (c.t.relations.some((x) => x.fromRecordId === r.id && x.relationKey === def.key && (def.cardinality === 'ONE' || x.toRecordId === to.id)))
        throw err('CONFLICT', 'This relation is already set', 409, { reason: def.cardinality === 'ONE' ? 'RELATION_TAKEN' : 'RELATION_EXISTS' });
      const rel: MRel = { id: uuid(), fromRecordId: r.id, toRecordId: to.id, relationKey: def.key };
      c.t.relations.push(rel);
      audit(c, 'entity_relation.created', `entity.${r.entityKey}`, r.id, null, rel);
      save();
      return { id: rel.id, relationKey: def.key, toRecordId: to.id, toEntityKey: to.entityKey, toTitle: recordDto(c, to).title, direction: 'OUT' };
    })
    .on('DELETE', '/entities/:key/records/:id/relations/:relId', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'update')]);
      const r = recordOr404(c, req.params.key, req.params.id, 'update');
      const i = c.t.relations.findIndex((x) => x.id === req.params.relId && x.fromRecordId === r.id);
      if (i < 0) throw notFound('Relation');
      c.t.relations.splice(i, 1);
      audit(c, 'entity_relation.deleted', `entity.${r.entityKey}`, r.id, null);
      save();
      return { ok: true };
    })
    .on('POST', '/entities/:key/records/:id/transitions', (req) => {
      const c = need(req, [entityPerm(req.params.key, 'update')]);
      const b = body(req);
      const out = once(c, b.operationId, () => {
        const r = recordOr404(c, req.params.key, req.params.id, 'update');
        checkVersion(b, r.version);
        if (r.pendingApprovalId) throw err('CONFLICT', 'The record is waiting for approval', 409, { reason: 'PENDING_APPROVAL' });
        const wf = wfVersionOf(c.t, r);
        const key = str(b.transition);
        const tr = wf?.transitions.find((x) => x.key === key && x.from.includes(r.stateKey ?? ''));
        if (!tr) throw err('INVALID_TRANSITION', 'This step is not possible from the current state', 409, { transition: key, state: r.stateKey });
        if (tr.permissions.length && !tr.permissions.some((p) => c.perms.has(p))) throw err('FORBIDDEN', 'You do not have access to this step', 403, { permission: tr.permissions[0] });
        if (tr.guard !== null && tr.guard !== undefined && !testLogic(tr.guard, ruleScope(r.data, c.userId), { today: todayIso() }))
          throw err('INVALID_TRANSITION', 'The conditions for this step are not met', 409, { reason: 'GUARD_FAILED', transition: key });
        const ev = (b.evidence ?? {}) as { photo?: unknown; gps?: { lat?: unknown; lng?: unknown }; signature?: unknown };
        const comment = str(b.comment);
        const missing: string[] = [];
        if (tr.evidence.comment && !comment) missing.push('comment');
        if (tr.evidence.photo && !str(ev.photo)) missing.push('photo');
        if (tr.evidence.signature && !str(ev.signature)) missing.push('signature');
        if (tr.evidence.gps && !(ev.gps && typeof ev.gps.lat === 'number' && typeof ev.gps.lng === 'number')) missing.push('gps');
        let formValues: Values | null = null;
        if (tr.evidence.formKey) {
          const f = c.t.forms.find((x) => x.key === tr.evidence.formKey);
          const fp = f && published(f);
          if (!fp) throw err('CONFLICT', 'The evidence form is not published', 409, { reason: 'FORM_NOT_PUBLISHED' });
          const values = (b.formValues ?? {}) as Values;
          const errors = validate(fp.body.schema, values, { today: todayIso(), optionsFor: optionsFor(c.t) });
          if (errors.length) throw err('VALIDATION_FAILED', 'Some values are not valid', 400, errors.map((e2) => ({ path: `formValues.${e2.path}`, code: e2.code, params: e2.params ?? {}, message: e2.code })));
          formValues = clean(fp.body.schema, values, { today: todayIso() });
        }
        if (missing.length) throw err('EVIDENCE_REQUIRED', 'Evidence is required for this step', 400, missing.map((m) => ({ path: m === 'comment' ? 'comment' : `evidence.${m}`, code: 'REQUIRED' })));
        const evidence = { ...(str(ev.photo) && { photo: str(ev.photo) }), ...(ev.gps && { gps: ev.gps }), ...(str(ev.signature) && { signature: str(ev.signature) }), ...(formValues && { formKey: tr.evidence.formKey, form: formValues }) };
        // Approval binding: the first matching rule (priority) turns the step into a request.
        const scope = ruleScope(r.data, c.userId);
        const match = candidateRules(c.t, r.entityKey, tr.key, tr.approvalRuleKey).find((x) => testLogic(x.body.condition, scope, { today: todayIso() }));
        if (match) {
          const steps = resolveSteps(c.tenantId, match.body, c.userId);
          const reqRow: MRequest = {
            id: uuid(),
            entityKey: r.entityKey,
            recordId: r.id,
            transitionKey: tr.key,
            toState: tr.to,
            ruleKey: match.rule.key,
            ruleVersion: match.version,
            escalation: match.body.escalation,
            allowDelegation: match.body.allowDelegation,
            requesterId: c.userId,
            status: 'PENDING',
            currentStep: 0,
            steps: steps.map((s) => ({ index: s.index, mode: s.mode, status: 'WAITING', approvers: s.approvers.map((a) => ({ ...a, decision: null, viaDelegationFrom: null })), slaHours: s.slaHours, startedAt: null, dueAt: null })),
            actions: comment ? [{ id: uuid(), type: 'COMMENT', actorId: c.userId, comment, toUserId: null, at: nowIso() }] : [],
            summary: structuredClone(r.data),
            createdAt: nowIso(),
            updatedAt: nowIso(),
          };
          startStep(reqRow, 0);
          c.t.requests.push(reqRow);
          r.pendingApprovalId = reqRow.id;
          r.version++;
          r.updatedAt = nowIso();
          hist(c.t, { recordId: r.id, transitionKey: tr.key, fromState: r.stateKey, toState: tr.to, outcome: 'PENDING_APPROVAL', actorId: c.userId, comment: comment || null, evidence });
          audit(c, 'approval_request.created', 'approval_request', reqRow.id, null, { ruleKey: match.rule.key, recordId: r.id });
          return { outcome: 'PENDING_APPROVAL' as const, approvalRequestId: reqRow.id, record: recordDto(c, r) };
        }
        const from = r.stateKey;
        moveRecord(r, tr.to);
        hist(c.t, { recordId: r.id, transitionKey: tr.key, fromState: from, toState: tr.to, outcome: 'MOVED', actorId: c.userId, comment: comment || null, evidence });
        audit(c, 'entity_record.transitioned', `entity.${r.entityKey}`, r.id, comment || null, { from, to: tr.to, transition: tr.key });
        return { outcome: 'MOVED' as const, approvalRequestId: null, record: recordDto(c, r) };
      });
      save();
      return out;
    })

    /* ================= §5 approvals inbox ================= */
    .on('GET', '/approvals/inbox', (req) => {
      const c = need(req, [...PERMS.inboxView, ...PERMS.act], 'approvals');
      runSla(c.tenantId, c.t);
      const tab = req.query.get('tab') ?? 'mine';
      const entityKey = req.query.get('entityKey');
      const search = (req.query.get('search') ?? '').toLowerCase();
      const overdueOnly = req.query.get('overdue') === 'true';
      if (tab === 'all' && !c.perms.has(PERMS.inboxView[0])) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: PERMS.inboxView[0] });
      const rows = c.t.requests
        .filter((r) => {
          if (tab === 'mine') return r.status === 'PENDING' && Boolean(r.steps[r.currentStep]?.approvers.some((a) => a.userId === c.userId && !a.decision));
          if (tab === 'delegated') return r.status === 'PENDING' && !r.steps[r.currentStep]?.approvers.some((a) => a.userId === c.userId && !a.decision) && Boolean(actingRow(c.t, r, c.userId));
          if (tab === 'raised') return r.requesterId === c.userId;
          if (tab === 'done') return r.actions.some((a) => a.actorId === c.userId && a.type !== 'COMMENT');
          return requestVisible(c, r);
        })
        .map((r) => requestDto(c, r))
        .filter((r) => (!entityKey || r.entityKey === entityKey) && (!overdueOnly || r.overdue) && (!search || r.recordTitle.toLowerCase().includes(search) || r.requesterName.toLowerCase().includes(search)))
        .sort((a, b) => (a.status === 'PENDING' ? 0 : 1) - (b.status === 'PENDING' ? 0 : 1) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const limit = Math.min(Math.max(Number(req.query.get('limit')) || 50, 1), 200);
      const cursor = req.query.get('cursor');
      const start = cursor ? Number(atob(cursor)) || 0 : 0;
      const page = rows.slice(start, start + limit);
      return mockCursorPage(page, start + limit < rows.length ? btoa(String(start + limit)) : null);
    })
    .on('GET', '/approvals/requests/:id', (req) => {
      const c = need(req, [...PERMS.inboxView, ...PERMS.act], 'approvals');
      const r = c.t.requests.find((x) => x.id === req.params.id);
      if (!r || !requestVisible(c, r)) throw notFound('Approval request');
      return requestDetailDto(c, r);
    })
    .on('POST', '/approvals/requests/:id/actions', (req) => {
      const b = body(req);
      const action = str(b.action) as 'APPROVE' | 'REJECT' | 'RETURN' | 'DELEGATE' | 'COMMENT';
      if (!['APPROVE', 'REJECT', 'RETURN', 'DELEGATE', 'COMMENT'].includes(action)) throw invalid('action', 'APPROVE, REJECT, RETURN, DELEGATE or COMMENT');
      const c = need(req, action === 'COMMENT' ? [...PERMS.inboxView, ...PERMS.act] : PERMS.act, 'approvals');
      const r = c.t.requests.find((x) => x.id === req.params.id);
      if (!r || !requestVisible(c, r)) throw notFound('Approval request');
      const out = once(c, b.operationId, () => {
        decide(c, r, action, str(b.comment), str(b.toUserId) || null);
        audit(c, `approval_request.${action.toLowerCase()}`, 'approval_request', r.id, str(b.comment) || null);
        return requestDetailDto(c, r);
      });
      save();
      return out;
    })
    .on('POST', '/approvals/bulk', (req) => {
      const c = need(req, PERMS.bulkAct, 'approvals');
      if (!c.perms.has(PERMS.act[0])) throw err('FORBIDDEN', 'You do not have access to this function', 403, { permission: PERMS.act[0] });
      const b = body(req);
      const action = str(b.action);
      if (action !== 'APPROVE' && action !== 'REJECT') throw invalid('action', 'APPROVE or REJECT');
      const ids = Array.isArray(b.requestIds) ? (b.requestIds as unknown[]).map(String) : [];
      if (!ids.length || ids.length > 100) throw invalid('requestIds', '1–100 requests');
      const out = once(c, b.operationId, () => ({
        results: ids.map((id) => {
          const r = c.t.requests.find((x) => x.id === id);
          try {
            if (!r || !requestVisible(c, r)) throw notFound('Approval request');
            decide(c, r, action as 'APPROVE' | 'REJECT', str(b.comment), null);
            audit(c, `approval_request.${action.toLowerCase()}`, 'approval_request', r.id, str(b.comment) || null, { bulk: true });
            return { requestId: id, ok: true, code: null, message: null };
          } catch (e) {
            const ae = e instanceof ApiError ? e : null;
            const reason = ae && ae.details && typeof ae.details === 'object' && !Array.isArray(ae.details) ? (ae.details as { reason?: string }).reason : undefined;
            return { requestId: id, ok: false, code: reason ?? ae?.code ?? 'UNKNOWN', message: ae?.message ?? 'Failed' };
          }
        }),
      }));
      save();
      return out;
    })
    .on('GET', '/approvals/delegations', (req) => {
      const c = need(req, PERMS.delegationManage, 'approvals');
      const all = c.perms.has(PERMS.inboxView[0]) && mockVisibleUsers(c.tenantId, c.userId, PERMS.delegationManage[0]) === 'ALL';
      return c.t.delegations
        .filter((d) => all || d.fromUserId === c.userId || d.toUserId === c.userId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((d) => ({ id: d.id, fromUserId: d.fromUserId, fromName: userName(c.tenantId, d.fromUserId) ?? d.fromUserId, toUserId: d.toUserId, toName: userName(c.tenantId, d.toUserId) ?? d.toUserId, startsOn: d.startsOn, endsOn: d.endsOn, entityKeys: d.entityKeys, active: d.active && d.endsOn >= todayIso(), createdAt: d.createdAt }));
    })
    .on('POST', '/approvals/delegations', (req) => {
      const c = need(req, PERMS.delegationManage, 'approvals');
      const b = body(req);
      const reason = reasonOf(b);
      const to = str(b.toUserId);
      if (!to || !userActive(c.tenantId, to)) throw invalid('toUserId', 'Choose an active person');
      if (to === c.userId) throw invalid('toUserId', 'Choose someone else', 'SELF_DELEGATION');
      if (!authzOf(c.tenantId, to).permissions.includes(PERMS.act[0])) throw invalid('toUserId', 'This person cannot approve requests', 'NOT_AN_APPROVER');
      const startsOn = str(b.startsOn);
      const endsOn = str(b.endsOn);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw invalid('startsOn', 'YYYY-MM-DD');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || endsOn < startsOn) throw invalid('endsOn', 'On or after the start');
      if (endsOn < todayIso()) throw invalid('endsOn', 'Must not be in the past');
      const entityKeys = Array.isArray(b.entityKeys) ? (b.entityKeys as unknown[]).map(String) : [];
      if (c.t.delegations.some((d) => d.active && d.fromUserId === c.userId && d.startsOn <= endsOn && d.endsOn >= startsOn)) throw err('CONFLICT', 'You already have a delegation in this period', 409, { reason: 'OVERLAPPING_DELEGATION' });
      const d: MDelegation = { id: uuid(), fromUserId: c.userId, toUserId: to, startsOn, endsOn, entityKeys, active: true, createdAt: nowIso() };
      c.t.delegations.push(d);
      audit(c, 'approval_delegation.created', 'approval_delegation', d.id, reason, d);
      save();
      return { id: d.id, fromUserId: d.fromUserId, fromName: userName(c.tenantId, d.fromUserId) ?? d.fromUserId, toUserId: to, toName: userName(c.tenantId, to) ?? to, startsOn, endsOn, entityKeys, active: true, createdAt: d.createdAt };
    })
    .on('DELETE', '/approvals/delegations/:id', (req) => {
      const c = need(req, PERMS.delegationManage, 'approvals');
      const d = c.t.delegations.find((x) => x.id === req.params.id);
      if (!d || (d.fromUserId !== c.userId && mockVisibleUsers(c.tenantId, c.userId, PERMS.delegationManage[0]) !== 'ALL')) throw notFound('Delegation');
      const reason = reasonOf(body(req));
      d.active = false;
      audit(c, 'approval_delegation.ended', 'approval_delegation', d.id, reason);
      save();
      return { ok: true };
    });

  function importDto(job: MImport) {
    return {
      id: job.id,
      status: job.status,
      total: job.rows.length,
      valid: job.rows.filter((r) => !r.errors.length).length,
      created: job.created,
      errors: job.rows.flatMap((r, i) => r.errors.map((e) => ({ row: i + 2, path: e.path, code: e.code }))).slice(0, 500),
      preview: job.rows.slice(0, 20).map((r) => r.data),
    };
  }

  function createRecord(c: Caller, e: MEntity, p: MVersion<EntityBody>, data: unknown, nodeId: string | null): MRecord {
    const clean = validateRecord(c, e.key, p.body, data);
    const wf = p.body.workflowKey ? c.t.workflows.find((w) => w.key === p.body.workflowKey) : null;
    const wfp = wf ? published(wf) : null;
    const initial = wfp?.body.states.find((s) => s.initial) ?? null;
    const r: MRecord = {
      id: uuid(),
      entityKey: e.key,
      entityVersion: p.version,
      data: clean,
      nodeId,
      ownerUserId: c.userId,
      workflowKey: wf?.key ?? null,
      workflowVersion: wfp?.version ?? null,
      stateKey: initial?.key ?? null,
      pendingApprovalId: null,
      version: 1,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    c.t.records.push(r);
    hist(c.t, { recordId: r.id, transitionKey: null, fromState: null, toState: r.stateKey, outcome: 'CREATED', actorId: c.userId, comment: null, evidence: {} });
    audit(c, 'entity_record.created', `entity.${e.key}`, r.id, null);
    return r;
  }
}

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
    labels: { en: `${verbs[a][0]} ${e.labels.plural.en}`, hi: `${e.labels.plural.hi ?? e.labels.plural.en} — ${verbs[a][1]}`, mr: `${e.labels.plural.mr ?? e.labels.plural.en} — ${verbs[a][2]}` },
    channel: generatedChannel(a),
    sensitive: a === 'delete' || a === 'export',
    sortOrder: 10_000 + i,
  }));
}
