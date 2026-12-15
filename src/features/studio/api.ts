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
import type { FormSchema } from '@/features/forms/engine';
import {
  approvalRequestDetailSchema,
  approvalRequestSchema,
  approvalRuleSchema,
  availableTransitionSchema,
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
  historyEntrySchema,
  masterImportResultSchema,
  masterListDetailSchema,
  masterListSchema,
  masterValueSchema,
  publishResultSchema,
  publishedEntitySchema,
  publishedFormSchema,
  publishedWorkflowSchema,
  ruleTestResultSchema,
  terminologySchema,
  transitionResultSchema,
  workflowDefSchema,
  type ApprovalRequest,
  type CustomFieldTarget,
  type EntityDefinition,
  type EntityRecord,
  type FormSubmission,
  type Labels,
  type RuleBody,
  type WorkflowBody,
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

export const terminologyApi = {
  get: () => get('/admin/terminology', terminologySchema),
  /** The complete override set: a key absent or null falls back to the default. */
  put: (body: { terms: Record<string, PartialLabels | null>; reason: string; version: number }) => put('/admin/terminology', body, terminologySchema),
};

/* ---------------- studio definitions ---------------- */
const S = '/admin/studio';

/** Definition writes: optimistic row version + audit reason. */
type Write = { version: number; reason: string };
type PublishBody = Write & { dryRun?: boolean };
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

/* Workflows and approval rules: pending §11.5 / §11.6 — same conventions as entities and forms. */
export const workflowsApi = {
  list: () => get(`${S}/workflows`, z.array(workflowDefSchema)),
  get: (key: string) => get(`${S}/workflows/${enc(key)}`, workflowDefSchema),
  create: (body: { key: string; labels: Labels; description?: string | null; entityKey?: string | null; cloneFrom?: string | null; reason: string }) => post(`${S}/workflows`, body, workflowDefSchema),
  update: (key: string, body: { labels?: Labels; description?: string | null; draft?: WorkflowBody } & Write) => patch(`${S}/workflows/${enc(key)}`, body, workflowDefSchema),
  publish: (key: string, body: PublishBody) => post(`${S}/workflows/${enc(key)}/publish`, body, publishResultSchema),
  /** Runtime: one published version (record screens). */
  published: (key: string, version?: number | null) => get(`/workflows/${enc(key)}/published`, publishedWorkflowSchema, { version: version ?? undefined }),
};

export const rulesApi = {
  list: () => get(`${S}/approval-rules`, z.array(approvalRuleSchema)),
  get: (key: string) => get(`${S}/approval-rules/${enc(key)}`, approvalRuleSchema),
  create: (body: { key: string; labels: Labels; description?: string | null; draft: RuleBody; reason: string }) => post(`${S}/approval-rules`, body, approvalRuleSchema),
  update: (key: string, body: { labels?: Labels; description?: string | null; draft?: RuleBody } & Write) => patch(`${S}/approval-rules/${enc(key)}`, body, approvalRuleSchema),
  publish: (key: string, body: PublishBody) => post(`${S}/approval-rules/${enc(key)}/publish`, body, publishResultSchema),
  deactivate: (key: string, body: Write) => post(`${S}/approval-rules/${enc(key)}/deactivate`, body, approvalRuleSchema),
  activate: (key: string, body: Write) => post(`${S}/approval-rules/${enc(key)}/activate`, body, approvalRuleSchema),
  /** Rule tester: which rule matches a sample record and who would approve. */
  test: (body: { entityKey: string; transition: string; record: Record<string, unknown>; requesterUserId: string; useDrafts?: boolean }) =>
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
}
const R = (k: string) => `/entities/${enc(k)}`;
const recordQuery = (q: RecordQuery) => {
  const { fields, ...rest } = q;
  return clean({ ...rest, ...Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [`f.${k}`, v])) });
};
export const recordsApi = {
  entities: () => get('/entities', z.array(publishedEntitySchema)),
  entity: (key: string) => get(R(key), publishedEntitySchema),
  list: (key: string, q: RecordQuery, cursor?: string | null, limit = 50): Promise<Page<EntityRecord>> =>
    tc().getPage(`${R(key)}/records`, { schema: z.array(entityRecordSchema), query: recordQuery(q), cursor, limit }),
  get: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}`, entityRecordSchema),
  create: (key: string, body: { data: Record<string, unknown>; nodeId?: string | null; ownerUserId?: string | null }) => post(`${R(key)}/records`, body, entityRecordSchema),
  update: (key: string, id: string, body: { data?: Record<string, unknown>; nodeId?: string | null; ownerUserId?: string | null; version: number }) => patch(`${R(key)}/records/${enc(id)}`, body, entityRecordSchema),
  remove: (key: string, id: string, body: { version: number; reason?: string }) => del(`${R(key)}/records/${enc(id)}`, body, deletedSchema),
  relations: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}/relations`, z.array(entityRelationSchema)),
  addRelation: (key: string, id: string, body: { relationKey: string; toId: string }) => post(`${R(key)}/records/${enc(id)}/relations`, body, entityRelationSchema),
  removeRelation: (key: string, id: string, relId: string) => del(`${R(key)}/records/${enc(id)}/relations/${enc(relId)}`, undefined, ok),
  exportCsv: (key: string, q: RecordQuery) => download(`${R(key)}/records/export.csv`, recordQuery(q)),
  import: (key: string, body: { csv: string; dryRun: boolean }) => post(`${R(key)}/imports`, body, dataJobSchema),
  importJob: (key: string, id: string) => get(`${R(key)}/imports/${enc(id)}`, dataJobSchema),
  /* Workflow runtime (pending §11.5). */
  transitions: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}/transitions`, z.array(availableTransitionSchema)),
  history: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}/history`, z.array(historyEntrySchema)),
  transition: (
    key: string,
    id: string,
    body: { transition: string; comment?: string; evidence?: { photo?: string; gps?: { lat: number; lng: number; accuracy?: number }; signature?: string }; formValues?: Record<string, unknown>; operationId: string; version: number },
  ) => post(`${R(key)}/records/${enc(id)}/transitions`, body, transitionResultSchema),
};

/** Options of a field source for the form renderer: `master:<list>` (active values) or `entity:<key>` (record titles). */
export async function loadSourceOptions(source: string, search?: string): Promise<{ value: string; labels: Labels; color: string | null; parentValueId: string | null }[]> {
  const [kind, key] = source.split(':');
  if (kind === 'master') return (await mastersApi.values(key)).filter((v) => v.active).map((v) => ({ value: v.code, labels: v.labels, color: v.color, parentValueId: v.parentValueId }));
  if (kind === 'entity') return (await recordsApi.list(key, { search: search?.trim() || undefined }, null, 200)).items.map((r) => ({ value: r.id, labels: { en: r.title || r.id }, color: null, parentValueId: null }));
  return [];
}

/* ---------------- §5 approvals inbox ---------------- */
export type InboxTab = 'mine' | 'delegated' | 'all' | 'raised' | 'done';
export const approvalsApi = {
  inbox: (q: { tab: InboxTab; entityKey?: string; search?: string; overdue?: boolean }, cursor?: string | null, limit = 50): Promise<Page<ApprovalRequest>> =>
    tc().getPage('/approvals/inbox', { schema: z.array(approvalRequestSchema), query: clean({ ...q, overdue: q.overdue ? 'true' : undefined }), cursor, limit }),
  request: (id: string) => get(`/approvals/requests/${enc(id)}`, approvalRequestDetailSchema),
  act: (id: string, body: { action: 'APPROVE' | 'REJECT' | 'RETURN' | 'DELEGATE' | 'COMMENT'; comment?: string; toUserId?: string; operationId: string }) =>
    post(`/approvals/requests/${enc(id)}/actions`, body, approvalRequestDetailSchema),
  bulk: (body: { requestIds: string[]; action: 'APPROVE' | 'REJECT'; comment?: string; operationId: string }) => post('/approvals/bulk', body, bulkResultSchema),
  delegations: () => get('/approvals/delegations', z.array(delegationSchema)),
  createDelegation: (body: { toUserId: string; startsOn: string; endsOn: string; entityKeys: string[]; reason: string }) => post('/approvals/delegations', body, delegationSchema),
  endDelegation: (id: string, body: { reason: string }) => del(`/approvals/delegations/${enc(id)}`, body, ok),
};

