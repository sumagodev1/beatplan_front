/**
 * Typed Phase 6 API (PHASE6_CONTRACT §1–§5) on the tenant realm: masters, terminology, studio definitions (entities,
 * forms, workflows, approval rules, custom fields), entity records with transitions, the approvals inbox.
 * Every response is validated with ./schemas. In VITE_API_MODE=mock the in-browser mock (./mock) answers with the
 * same shapes and errors as the server.
 */
import { z, type ZodType } from 'zod';
import type { DownloadResult, QueryValue } from '@/api';
import type { Page } from '@/api/envelope';
import { tenantAuth } from '@/auth';
import { uuid } from '@/lib/utils';
import { orgAdminApi } from '@/features/platform/api';
import { rbacApi } from '@/features/rbac/api';
import type { FormSchema } from '@/features/forms/engine';
import type { components } from '@/api/generated/schema';
import { CTX_ROLES_SOURCE } from '@/features/forms/ConditionEditor';
import {
  approvalActionResultSchema,
  approvalInboxItemSchema,
  approvalRequestDetailSchema,
  bulkResultSchema,
  customFieldsViewSchema,
  dataJobSchema,
  deletedSchema,
  delegationSchema,
  entityDetailSchema,
  entityRecordSchema,
  entityRelationSchema,
  entitySummarySchema,
  formDetailSchema,
  formSubmissionSchema,
  formSummarySchema,
  masterImportResultSchema,
  masterListDetailSchema,
  masterListSchema,
  masterOptionsSchema,
  masterValueSchema,
  meTerminologySchema,
  publishResultSchema,
  approvalSettingsSchema,
  publishedEntitySchema,
  publishedFormSchema,
  ruleDetailSchema,
  ruleSummarySchema,
  ruleTestResultSchema,
  terminologySchema,
  transitionResultSchema,
  workflowDetailSchema,
  workflowPublishResultSchema,
  workflowSummarySchema,
  recordWorkflowViewSchema,
  approvalInboxCountSchema,
  type ApprovalAction,
  type ApprovalInboxItem,
  type ApprovalStatus,
  type CustomFieldTarget,
  type EntityDefinition,
  type EntityRecord,
  type FormSubmission,
  type Labels,
  type RuleDefinition,
  type WorkflowDefinition,
} from './schemas';

const enc = encodeURIComponent;
const tc = () => tenantAuth.client;
const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, QueryValue>;

async function get<T>(path: string, schema: ZodType<T>, query?: object): Promise<T> {
  return (await tc().get(path, { schema, query: query ? clean(query) : undefined })).data;
}
async function post<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().post(path, body, { schema })).data;
}
async function patch<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().patch(path, body, { schema })).data;
}
async function put<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().put(path, body, { schema })).data;
}
async function del<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await tc().delete(path, { body, schema })).data;
}
/** A file download (CSV): blob + file name from Content-Disposition (errors are still envelopes). */
async function download(path: string, query?: object): Promise<DownloadResult> {
  return (await tc().get<DownloadResult>(path, { query: query ? clean(query) : undefined, responseType: 'blob', headers: { Accept: 'text/csv, application/json' } })).data;
}

const ok = z.object({ ok: z.boolean() }).loose();
export const newOperationId = () => uuid();

/* ---------------- §1 masters & terminology ---------------- */
const M = '/admin/masters';
type PartialLabels = { en?: string; hi?: string; mr?: string };
export const mastersApi = {
  lists: () => get(M, z.array(masterListSchema)),
  list: (key: string) => get(`${M}/${enc(key)}`, masterListDetailSchema),
  createList: (body: { key: string; labels: Labels; description?: PartialLabels; allowCustom?: boolean; parentListKey?: string | null; reason: string }) => post(M, body, masterListDetailSchema),
  updateList: (key: string, body: { labels?: Labels; description?: PartialLabels; allowCustom?: boolean; sortOrder?: number; reason: string; version: number }) =>
    patch(`${M}/${enc(key)}`, body, masterListDetailSchema),
  deleteList: (key: string, body: { reason: string; version: number }) => del(`${M}/${enc(key)}`, body, deletedSchema),
  values: (key: string, q: { includeInactive?: boolean; parentValueId?: string } = {}) =>
    get(`${M}/${enc(key)}/values`, z.array(masterValueSchema), { includeInactive: q.includeInactive === false ? 'false' : 'true', parentValueId: q.parentValueId }),
  createValue: (key: string, body: { code: string; labels: Labels; color?: string | null; metadata?: Record<string, unknown>; parentValueId?: string | null; active?: boolean; reason: string }) =>
    post(`${M}/${enc(key)}/values`, body, masterValueSchema),
  updateValue: (key: string, id: string, body: { labels?: Labels; color?: string | null; metadata?: Record<string, unknown>; parentValueId?: string | null; active?: boolean; reason: string; version: number }) =>
    patch(`${M}/${enc(key)}/values/${enc(id)}`, body, masterValueSchema),
  deleteValue: (key: string, id: string, body: { reason: string; version: number }) => del(`${M}/${enc(key)}/values/${enc(id)}`, body, deletedSchema),
  /** The given ids first in this order; the others keep theirs after them. */
  reorder: (key: string, body: { ids: string[]; reason: string }) => post(`${M}/${enc(key)}/values/reorder`, body, z.array(masterValueSchema)),
  exportCsv: (key: string) => download(`${M}/${enc(key)}/values/export.csv`),
  importCsv: (key: string, body: { csv: string; dryRun: boolean; reason: string }) => post(`${M}/${enc(key)}/values/import`, body, masterImportResultSchema),
};

/**
 * §11.9.1 master values for filling forms — any signed-in user (no masters.list.* permission): active values only,
 * `parentCode` / `parentValueId` filter a dependent list. The `/admin/masters` endpoints above stay for the editor.
 */
export const masterOptionsApi = {
  values: (key: string, q: { parentCode?: string; parentValueId?: string } = {}) => get(`/masters/${enc(key)}/values`, masterOptionsSchema, q),
};

export const terminologyApi = {
  /** §11.9.2 effective terms of the signed-in person's organization in `lang` (any signed-in user). */
  mine: (lang: 'en' | 'hi' | 'mr' = 'en') => get('/me/terminology', meTerminologySchema, { lang }),
  get: () => get('/admin/terminology', terminologySchema),
  /** The complete override set: a key absent or null falls back to the default. */
  put: (body: { terms: Record<string, PartialLabels | null>; reason: string; version: number }) => put('/admin/terminology', body, terminologySchema),
};

/* ---------------- studio definitions ---------------- */
const S = '/admin/studio';

/** Definition writes: optimistic row version + audit reason. */
type Write = { version: number; reason: string };
type PublishBody = Write & { dryRun?: boolean; acceptBreaking?: boolean };
/** Entity definition as sent (server applies defaults). */
export type EntityDefinitionInput = Omit<EntityDefinition, 'titleTemplate'> & { titleTemplate?: string };

export const entitiesApi = {
  list: () => get(`${S}/entities`, z.array(entitySummarySchema)),
  get: (key: string) => get(`${S}/entities/${enc(key)}`, entityDetailSchema),
  create: (body: { key: string; labels: Labels; pluralLabels: Labels; icon?: string; definition?: EntityDefinitionInput; reason: string }) => post(`${S}/entities`, body, entityDetailSchema),
  update: (key: string, body: { labels?: Labels; pluralLabels?: Labels; icon?: string | null; definition?: EntityDefinitionInput } & Write) => patch(`${S}/entities/${enc(key)}`, body, entityDetailSchema),
  publish: (key: string, body: PublishBody & { acceptBreaking?: boolean }) => post(`${S}/entities/${enc(key)}/publish`, body, publishResultSchema),
  deactivate: (key: string, body: Write) => post(`${S}/entities/${enc(key)}/deactivate`, body, entityDetailSchema),
  activate: (key: string, body: Write) => post(`${S}/entities/${enc(key)}/activate`, body, entityDetailSchema),
};

export const formsApi = {
  list: () => get(`${S}/forms`, z.array(formSummarySchema)),
  get: (key: string) => get(`${S}/forms/${enc(key)}`, formDetailSchema),
  create: (body: { key: string; labels: Labels; description?: PartialLabels; purpose: string; entityKey?: string | null; schema?: FormSchema; reason: string }) => post(`${S}/forms`, body, formDetailSchema),
  update: (key: string, body: { labels?: Labels; description?: PartialLabels; schema?: FormSchema } & Write) => patch(`${S}/forms/${enc(key)}`, body, formDetailSchema),
  publish: (key: string, body: PublishBody) => post(`${S}/forms/${enc(key)}/publish`, body, publishResultSchema),
  deactivate: (key: string, body: Write) => post(`${S}/forms/${enc(key)}/deactivate`, body, formDetailSchema),
  activate: (key: string, body: Write) => post(`${S}/forms/${enc(key)}/activate`, body, formDetailSchema),
  /** Clients (form.submission.create). */
  publishedList: (purpose?: string) => get('/forms', z.array(publishedFormSchema), { purpose }),
  published: (key: string, version?: number) => get(`/forms/${enc(key)}/published`, publishedFormSchema, { version }),
  submit: (key: string, body: { operationId: string; formVersion?: number; values: Record<string, unknown>; recordId?: string | null; customerId?: string | null; clientTime?: string }) =>
    post(`/forms/${enc(key)}/submissions`, body, formSubmissionSchema),
  submissions: (key: string, q: { recordId?: string; customerId?: string; submittedBy?: string; formVersion?: number }, cursor?: string | null, limit = 50): Promise<Page<FormSubmission>> =>
    tc().getPage(`/forms/${enc(key)}/submissions`, { schema: z.array(formSubmissionSchema), query: clean(q), cursor, limit }),
  submission: (id: string) => get(`/forms/submissions/${enc(id)}`, formSubmissionSchema),
};

/* Workflows (§11.5): a draft per key (version 0 = none yet), immutable published versions. */
export const workflowsApi = {
  list: () => get(`${S}/workflows`, z.array(workflowSummarySchema)),
  get: (key: string) => get(`${S}/workflows/${enc(key)}`, workflowDetailSchema),
  create: (body: { key: string; labels: Labels; definition: WorkflowDefinition; reason: string }) => post(`${S}/workflows`, body, workflowDetailSchema),
  update: (key: string, body: { labels?: Labels; definition?: WorkflowDefinition } & Write) => patch(`${S}/workflows/${enc(key)}`, body, workflowDetailSchema),
  publish: (key: string, body: { version: number; reason: string; dryRun?: boolean }) => post(`${S}/workflows/${enc(key)}/publish`, body, workflowPublishResultSchema),
};

/* Approval rules: pending §11.6 — same conventions as entities and forms. */
export const rulesApi = {
  list: () => get(`${S}/approval-rules`, z.array(ruleSummarySchema)),
  get: (key: string) => get(`${S}/approval-rules/${enc(key)}`, ruleDetailSchema),
  create: (body: { key: string; labels: Labels; entityKey: string; definition: RuleDefinition; reason: string }) => post(`${S}/approval-rules`, body, ruleDetailSchema),
  update: (key: string, body: { labels?: Labels; definition?: RuleDefinition } & Write) => patch(`${S}/approval-rules/${enc(key)}`, body, ruleDetailSchema),
  /** Publishes the draft as version n+1 (the first publish activates the rule). */
  publish: (key: string, body: Write) => post(`${S}/approval-rules/${enc(key)}/publish`, body, ruleDetailSchema),
  deactivate: (key: string, body: Write) => post(`${S}/approval-rules/${enc(key)}/deactivate`, body, ruleDetailSchema),
  activate: (key: string, body: Write) => post(`${S}/approval-rules/${enc(key)}/activate`, body, ruleDetailSchema),
  /** Rule tester: which rule matches a sample record and who would approve each step now (writes nothing). */
  test: (body: { entityKey: string; transition: string; record: Record<string, unknown>; state?: string | null; requesterUserId: string; ownerUserId?: string; nodeId?: string; ruleKey?: string }) =>
    post(`${S}/approval-rules/test`, body, ruleTestResultSchema),
};

/* ---------------- custom fields of core objects (§11.3) ---------------- */
export const customFieldsApi = {
  list: () => get('/admin/custom-fields', z.array(customFieldsViewSchema)),
  put: (target: CustomFieldTarget, body: { schema: FormSchema; version: number; reason: string }) => put(`/admin/custom-fields/${enc(target)}`, body, customFieldsViewSchema),
  /** Clients render it (customer.record.view, employee.record.view, …). */
  get: (target: CustomFieldTarget) => get(`/custom-fields/${enc(target)}`, customFieldsViewSchema),
};

/* ---------------- records (§11.3) ---------------- */
export interface RecordQuery {
  state?: string;
  ownerUserId?: string;
  nodeId?: string;
  search?: string;
  /** Filters on search fields: `{ field: value }` → `f.<field>=value` (≤ 5). */
  fields?: Record<string, string>;
  /** Phase 10 §11.2: updatedAt (default) | createdAt | status | a top-level field of a sortable type. */
  sort?: string;
  order?: 'asc' | 'desc';
}
/** Field types the records list sorts by on the server (§11.2; other types answer 400 NOT_SORTABLE). */
export const RECORD_SORTABLE_TYPES: ReadonlySet<string> = new Set(['text', 'qr', 'dropdown', 'radio', 'number', 'decimal', 'currency', 'rating', 'date', 'datetime']);
const R = (k: string) => `/entities/${enc(k)}`;
const recordQuery = (q: RecordQuery) => {
  const { fields, ...rest } = q;
  return clean({ ...rest, ...Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [`f.${k}`, v])) });
};
/**
 * Request bodies typed from the generated contract (code review M6): `evidence.gps` needs `accuracy` and `capturedAt`
 * (§11.8.3), so a body the server would refuse does not compile.
 */
type Schemas = components['schemas'];
export type TransitionBody = Schemas['TransitionRequest'];
export type ApprovalActionBody = Schemas['ApprovalActionRequest'];
export type ApprovalBulkBody = Schemas['ApprovalBulkRequest'];
export const recordsApi = {
  entities: () => get('/entities', z.array(publishedEntitySchema)),
  entity: (key: string) => get(R(key), publishedEntitySchema),
  list: (key: string, q: RecordQuery, cursor?: string | null, limit = 50): Promise<Page<EntityRecord>> =>
    tc().getPage(`${R(key)}/records`, { schema: z.array(entityRecordSchema), query: recordQuery(q), cursor, limit }),
  get: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}`, entityRecordSchema),
  /** §11.7.2: records by id (≤ 100; unknown / out-of-scope ids are dropped) — lookup titles beyond the first page. */
  byIds: async (key: string, ids: string[]): Promise<EntityRecord[]> => {
    const out: EntityRecord[] = [];
    for (let i = 0; i < ids.length; i += 100) out.push(...(await tc().getPage(`${R(key)}/records`, { schema: z.array(entityRecordSchema), query: { ids: ids.slice(i, i + 100).join(',') }, limit: 100 })).items);
    return out;
  },
  /** `idempotencyKey`: one per create attempt, so a retried submit returns the first record. */
  create: async (key: string, body: { data: Record<string, unknown>; nodeId?: string | null; ownerUserId?: string | null }, idempotencyKey?: string) =>
    (await tc().post(`${R(key)}/records`, body, { schema: entityRecordSchema, idempotencyKey })).data,
  update: (key: string, id: string, body: { data?: Record<string, unknown>; nodeId?: string | null; ownerUserId?: string | null; version: number }) => patch(`${R(key)}/records/${enc(id)}`, body, entityRecordSchema),
  remove: (key: string, id: string, body: { version: number; reason?: string }) => del(`${R(key)}/records/${enc(id)}`, body, deletedSchema),
  relations: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}/relations`, z.array(entityRelationSchema)),
  addRelation: (key: string, id: string, body: { relationKey: string; toId: string }) => post(`${R(key)}/records/${enc(id)}/relations`, body, entityRelationSchema),
  removeRelation: (key: string, id: string, relId: string) => del(`${R(key)}/records/${enc(id)}/relations/${enc(relId)}`, undefined, ok),
  // the export keeps the server's order (no sort / order parameters on export.csv)
  /**
   * §11.8 (web ask): the export takes the list query (search, state, field filters, sort, order), so the file holds what
   * the list shows. The list's own default order (last changed first) is sent explicitly: without a sort the server
   * writes creation order.
   */
  exportCsv: (key: string, q: RecordQuery) => download(`${R(key)}/records/export.csv`, recordQuery({ ...q, sort: q.sort ?? 'updatedAt', order: q.order ?? 'desc' })),
  import: (key: string, body: { csv: string; dryRun: boolean }) => post(`${R(key)}/imports`, body, dataJobSchema),
  importJob: (key: string, id: string) => get(`${R(key)}/imports/${enc(id)}`, dataJobSchema),
  /* Workflow runtime (§11.5). */
  workflow: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}/workflow`, recordWorkflowViewSchema),
  transition: (key: string, id: string, body: TransitionBody) => post(`${R(key)}/records/${enc(id)}/transitions`, body, transitionResultSchema),
};

/** Option source of the organization's roles (condition builder `$ctx.roles`): value = role key. */
export const ROLES_SOURCE = CTX_ROLES_SOURCE;

/**
 * Options of a field source for the form renderer: `master:<list>` (active values through the any-user
 * `GET /masters/:key/values`, §11.9.1; `parent` = the parent value's code), `entity:<key>` (record titles) or the
 * organization's roles (ROLES_SOURCE, for conditions on `$ctx.roles`).
 */
export async function loadSourceOptions(source: string, search?: string): Promise<{ value: string; labels: Labels; color: string | null; parentValueId: string | null; parentCode?: string | null }[]> {
  const [kind, key] = source.split(':');
  if (kind === 'master') return (await masterOptionsApi.values(key)).values.map((v) => ({ value: v.code, labels: v.labels, color: v.color, parentValueId: v.parentValueId, parentCode: v.parentCode }));
  if (source === ROLES_SOURCE) return (await rbacApi.roles()).filter((r) => r.status !== 'INACTIVE').map((r) => ({ value: r.key, labels: { en: r.name }, color: null, parentValueId: null }));
  // Core targets: people come from the users list (employee.record.view); customers have no list API before Phase 7.
  if (kind === 'entity' && key === 'user') return (await orgAdminApi.users({ search: search?.trim() || undefined, status: 'ACTIVE', pageSize: 100 })).rows.map((u) => ({ value: u.id, labels: { en: u.employeeCode ? `${u.name} (${u.employeeCode})` : u.name }, color: null, parentValueId: null }));
  if (kind === 'entity' && key === 'customer') return [];
  if (kind === 'entity') return (await recordsApi.list(key, { search: search?.trim() || undefined }, null, 100)).items.map((r) => ({ value: r.id, labels: { en: r.title || r.id }, color: null, parentValueId: null }));
  return [];
}

/** §11.7.2: names of people by id (≤ 100 per call; only people inside the caller's employee.record.view scope). */
export const userNameSchema = z.object({ id: z.string(), name: z.string(), employeeCode: z.string().nullish(), status: z.string() }).loose();
export const userNamesApi = {
  names: async (ids: string[]) => {
    const out: z.infer<typeof userNameSchema>[] = [];
    for (let i = 0; i < ids.length; i += 100) out.push(...(await get('/admin/users/names', z.array(userNameSchema), { ids: ids.slice(i, i + 100).join(',') })));
    return out;
  },
};

/* ---------------- §11.6 approvals inbox ---------------- */
export type InboxBox = 'mine' | 'delegated' | 'requested' | 'decided';
export interface InboxQuery {
  box: InboxBox;
  entityKey?: string;
  status?: ApprovalStatus;
  overdue?: boolean;
}
export const approvalsApi = {
  inbox: (q: InboxQuery, cursor?: string | null, limit = 50): Promise<Page<ApprovalInboxItem>> =>
    tc().getPage('/approvals/inbox', { schema: z.array(approvalInboxItemSchema), query: clean({ ...q, overdue: q.overdue === undefined ? undefined : String(q.overdue) }), cursor, limit }),
  /** §11.10.3 (code review M8): `{ mine, delegated ⊆ mine, overdue ⊆ mine }` for the nav badge — one aggregate query. */
  inboxCount: () => get('/approvals/inbox/count', approvalInboxCountSchema),
  request: (id: string) => get(`/approvals/requests/${enc(id)}`, approvalRequestDetailSchema),
  /** One action on the request version the person looked at; the same operationId again is a replay. */
  act: (id: string, body: ApprovalActionBody & { action: ApprovalAction }) =>
    post(`/approvals/requests/${enc(id)}/actions`, body, approvalActionResultSchema),
  /** Per-item results (one transaction each, never all-or-nothing). */
  bulk: (body: ApprovalBulkBody) => post('/approvals/bulk', body, bulkResultSchema),
  delegations: (who: 'mine' | 'all' = 'mine') => get('/approvals/delegations', z.array(delegationSchema), { who }),
  createDelegation: (body: { toUserId: string; fromUserId?: string; startsOn: string; endsOn: string; entityKeys?: string[]; reason: string }) => post('/approvals/delegations', body, delegationSchema),
  revokeDelegation: (id: string, body: { reason: string }) => post(`/approvals/delegations/${enc(id)}/revoke`, body, delegationSchema),
  /** §11.8.4: fallback / escalation approver roles (approval.rule.manage). */
  settings: () => get('/approvals/settings', approvalSettingsSchema),
  updateSettings: (body: { fallbackRoleKeys: string[]; version: number; reason: string }) => put('/approvals/settings', body, approvalSettingsSchema),
};

