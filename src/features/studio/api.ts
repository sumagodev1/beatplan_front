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
  bulkResultSchema,
  customFieldSchemaSchema,
  deletedSchema,
  masterListDetailSchema,
  definitionVersionSchema,
  delegationSchema,
  entityDefSchema,
  entityRecordSchema,
  entityRuntimeSchema,
  formDefSchema,
  historyEntrySchema,
  importJobSchema,
  lookupOptionSchema,
  masterImportResultSchema,
  masterListSchema,
  masterValueSchema,
  publishPreviewSchema,
  publishedFormSchema,
  recordDetailSchema,
  relationRowSchema,
  ruleTestResultSchema,
  terminologySchema,
  transitionResultSchema,
  workflowDefSchema,
  type ApprovalRequest,
  type EntityBody,
  type EntityRecord,
  type Labels,
  type RelationDef,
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
type PublishBody = { reason: string; version: number };

export const entitiesApi = {
  list: () => get(`${S}/entities`, z.array(entityDefSchema)),
  get: (key: string) => get(`${S}/entities/${enc(key)}`, entityDefSchema),
  create: (body: { key: string; labels: { singular: Labels; plural: Labels }; description?: string | null; icon?: string | null; reason: string }) => post(`${S}/entities`, body, entityDefSchema),
  update: (key: string, body: { labels?: { singular: Labels; plural: Labels }; description?: string | null; icon?: string | null; draft?: EntityBody; reason?: string; version: number }) =>
    patch(`${S}/entities/${enc(key)}`, body, entityDefSchema),
  previewPublish: (key: string) => get(`${S}/entities/${enc(key)}/publish-preview`, publishPreviewSchema),
  publish: (key: string, body: PublishBody) => post(`${S}/entities/${enc(key)}/publish`, body, entityDefSchema),
  deactivate: (key: string, body: PublishBody) => post(`${S}/entities/${enc(key)}/deactivate`, body, entityDefSchema),
  activate: (key: string, body: PublishBody) => post(`${S}/entities/${enc(key)}/activate`, body, entityDefSchema),
  versions: (key: string) => get(`${S}/entities/${enc(key)}/versions`, z.array(definitionVersionSchema)),
};

export const formsApi = {
  list: (q: { entityKey?: string; purpose?: string } = {}) => get(`${S}/forms`, z.array(formDefSchema), q),
  get: (key: string) => get(`${S}/forms/${enc(key)}`, formDefSchema),
  create: (body: { key: string; labels: Labels; description?: string | null; purpose: string; entityKey?: string | null; reason: string }) => post(`${S}/forms`, body, formDefSchema),
  update: (key: string, body: { labels?: Labels; description?: string | null; purpose?: string; draft?: { schema: FormSchema }; version: number }) => patch(`${S}/forms/${enc(key)}`, body, formDefSchema),
  previewPublish: (key: string) => get(`${S}/forms/${enc(key)}/publish-preview`, publishPreviewSchema),
  publish: (key: string, body: PublishBody) => post(`${S}/forms/${enc(key)}/publish`, body, formDefSchema),
  versions: (key: string) => get(`${S}/forms/${enc(key)}/versions`, z.array(definitionVersionSchema)),
  published: (key: string) => get(`/forms/${enc(key)}/published`, publishedFormSchema),
};

export const workflowsApi = {
  list: (q: { entityKey?: string } = {}) => get(`${S}/workflows`, z.array(workflowDefSchema), q),
  get: (key: string) => get(`${S}/workflows/${enc(key)}`, workflowDefSchema),
  create: (body: { key: string; labels: Labels; description?: string | null; entityKey?: string | null; cloneFrom?: string | null; reason: string }) => post(`${S}/workflows`, body, workflowDefSchema),
  update: (key: string, body: { labels?: Labels; description?: string | null; draft?: WorkflowBody; version: number }) => patch(`${S}/workflows/${enc(key)}`, body, workflowDefSchema),
  previewPublish: (key: string) => get(`${S}/workflows/${enc(key)}/publish-preview`, publishPreviewSchema),
  publish: (key: string, body: PublishBody) => post(`${S}/workflows/${enc(key)}/publish`, body, workflowDefSchema),
  versions: (key: string) => get(`${S}/workflows/${enc(key)}/versions`, z.array(definitionVersionSchema)),
};

export const rulesApi = {
  list: (q: { entityKey?: string } = {}) => get(`${S}/approval-rules`, z.array(approvalRuleSchema), q),
  get: (key: string) => get(`${S}/approval-rules/${enc(key)}`, approvalRuleSchema),
  create: (body: { key: string; labels: Labels; description?: string | null; draft: RuleBody; reason: string }) => post(`${S}/approval-rules`, body, approvalRuleSchema),
  update: (key: string, body: { labels?: Labels; description?: string | null; draft?: RuleBody; version: number }) => patch(`${S}/approval-rules/${enc(key)}`, body, approvalRuleSchema),
  publish: (key: string, body: PublishBody) => post(`${S}/approval-rules/${enc(key)}/publish`, body, approvalRuleSchema),
  deactivate: (key: string, body: PublishBody) => post(`${S}/approval-rules/${enc(key)}/deactivate`, body, approvalRuleSchema),
  /** Rule tester: no side effects. `draft` tests unpublished rules too. */
  test: (body: { entityKey: string; transition: string; record: Record<string, unknown>; requesterUserId: string; useDrafts?: boolean }) =>
    post(`${S}/approval-rules/test`, body, ruleTestResultSchema),
};

export const customFieldsApi = {
  list: () => get(`${S}/custom-fields`, z.array(customFieldSchemaSchema)),
  get: (core: string) => get(`${S}/custom-fields/${enc(core)}`, customFieldSchemaSchema),
  update: (core: string, body: { draft: { schema: FormSchema }; version: number }) => patch(`${S}/custom-fields/${enc(core)}`, body, customFieldSchemaSchema),
  publish: (core: string, body: PublishBody) => post(`${S}/custom-fields/${enc(core)}/publish`, body, customFieldSchemaSchema),
  published: (core: string) => get(`/custom-fields/${enc(core)}`, publishedFormSchema),
};

/* ---------------- records (§2, §4 runtime) ---------------- */
export interface RecordQuery {
  state?: string;
  owner?: string;
  node?: string;
  search?: string;
  /** Field filters on indexed search fields: `{ field: value }` → `f.<field>=value`. */
  fields?: Record<string, string>;
}
const R = (k: string) => `/entities/${enc(k)}`;
export const recordsApi = {
  runtime: (key: string) => get(R(key), entityRuntimeSchema),
  list: (key: string, q: RecordQuery, cursor?: string | null, limit = 50): Promise<Page<EntityRecord>> => {
    const { fields, ...rest } = q;
    const query = clean({ ...rest, ...Object.fromEntries(Object.entries(fields ?? {}).map(([k, v]) => [`f.${k}`, v])) });
    return tc().getPage(`${R(key)}/records`, { schema: z.array(entityRecordSchema), query, cursor, limit });
  },
  get: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}`, recordDetailSchema),
  history: (key: string, id: string) => get(`${R(key)}/records/${enc(id)}/history`, z.array(historyEntrySchema)),
  create: (key: string, body: { data: Record<string, unknown>; nodeId?: string | null; operationId: string }) => post(`${R(key)}/records`, body, entityRecordSchema),
  update: (key: string, id: string, body: { data: Record<string, unknown>; version: number }) => patch(`${R(key)}/records/${enc(id)}`, body, entityRecordSchema),
  remove: (key: string, id: string, body: { reason: string; version: number }) => del(`${R(key)}/records/${enc(id)}`, body, ok),
  transition: (
    key: string,
    id: string,
    body: { transition: string; comment?: string; evidence?: { photo?: string; gps?: { lat: number; lng: number; accuracy?: number }; signature?: string }; formValues?: Record<string, unknown>; operationId: string; version: number },
  ) => post(`${R(key)}/records/${enc(id)}/transitions`, body, transitionResultSchema),
  addRelation: (key: string, id: string, body: { relationKey: string; toRecordId: string }) => post(`${R(key)}/records/${enc(id)}/relations`, body, relationRowSchema),
  removeRelation: (key: string, id: string, relId: string) => del(`${R(key)}/records/${enc(id)}/relations/${enc(relId)}`, {}, ok),
  exportCsv: (key: string, q: RecordQuery) => download(`${R(key)}/records/export`, { state: q.state, search: q.search }),
  importPreview: (key: string, body: { csv: string }) => post(`${R(key)}/records/import`, { ...body, dryRun: true }, importJobSchema),
  importRun: (key: string, jobId: string) => post(`${R(key)}/records/import/${enc(jobId)}/run`, {}, importJobSchema),
  /** Options of a lookup field: `master:<key>` or `entity:<key>` (records' titles), searchable. */
  options: (source: string, q: { search?: string } = {}) => get(`/lookups/${enc(source)}`, z.array(lookupOptionSchema), q),
};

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

export type { RelationDef };
