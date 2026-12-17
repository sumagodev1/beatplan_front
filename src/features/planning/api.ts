/**
 * Typed Phase 8 API adapter (PHASE8_CONTRACT §1–§6; §11 wins where it differs): planning periods, plans and their
 * builder support, change requests, daily publish, targets, exceptions, absence replanning, issues and the week
 * closure. Every response is validated with ./schemas; in VITE_API_MODE=mock the in-browser mock (./mock) answers
 * with the same shapes. Plan approvals are decided on the Phase 6 approval engine (`approvalsApi.act`).
 */
import { z, type ZodType } from 'zod';
import type { QueryValue } from '@/api';
import { newIdempotencyKey } from '@/api/http';
import { tenantAuth } from '@/auth';
import { toPage, type PageResult } from '@/features/platform/api';
import {
  actionImpactSchema,
  achievementRowSchema,
  bulkActionResultSchema,
  candidateSchema,
  changeRequestSchema,
  dailyLockSchema,
  dailyRowSchema,
  exceptionCountsSchema,
  exceptionDetailSchema,
  exceptionRowSchema,
  issueDetailSchema,
  issueRowSchema,
  periodSchema,
  planDetailWebSchema,
  planImpactSchema,
  planRowSchema,
  planVersionSchema,
  publishResultSchema,
  recurrenceSchema,
  replanDetailSchema,
  replanEventSchema,
  targetHistorySchema,
  targetTreeSchema,
  targetTypeSchema,
  templateSchema,
  weekClosureSchema,
  type ExceptionAction,
  type ExceptionKind,
  type PeriodKind,
  type PlanItemInput,
  type PlanItemPatch,
  type PlanKind,
  type RecurrenceKind,
} from './schemas';

const enc = encodeURIComponent;
const tc = () => tenantAuth.client;
const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, QueryValue>;
const get = async <T>(path: string, schema: ZodType<T>, query?: object): Promise<T> => (await tc().get(path, { schema, query: query ? clean(query) : undefined })).data;
const post = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().post(path, body, { schema })).data;
const put = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().put(path, body, { schema })).data;
const patch = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().patch(path, body, { schema })).data;
/** A write the server de-duplicates by `Idempotency-Key` (one key per user attempt: `useAttemptKey`). */
const postIdem = async <T>(path: string, body: unknown, schema: ZodType<T>, key: string = newIdempotencyKey()): Promise<T> =>
  (await tc().post(path, body, { schema, headers: { 'Idempotency-Key': key } })).data;
const del = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().delete(path, { body, schema })).data;
async function paged<T>(path: string, row: ZodType<T>, q: Record<string, unknown> & { page?: number; pageSize?: number }): Promise<PageResult<T>> {
  const page = q.page ?? 1;
  const pageSize = q.pageSize ?? 25;
  const res = await tc().get(path, { schema: z.array(row), query: clean({ ...q, page, pageSize }) });
  return toPage(res.data, res.pagination, page, pageSize);
}
async function pagedPost<T>(path: string, row: ZodType<T>, body: Record<string, unknown> & { page?: number; pageSize?: number }): Promise<PageResult<T>> {
  const page = body.page ?? 1;
  const pageSize = body.pageSize ?? 25;
  const res = await tc().post(path, { ...body, page, pageSize }, { schema: z.array(row) });
  return toPage(res.data, res.pagination, page, pageSize);
}
const deleted = z.object({ id: z.string(), deleted: z.boolean() }).loose();
type Write = { version: number; reason: string };
type Paging = { page?: number; pageSize?: number };

/* ---------------- §11.1 periods ---------------- */
export const periodsApi = {
  list: (q: { kind?: PeriodKind; from?: string; to?: string; status?: 'OPEN' | 'CLOSED'; containing?: string } & Paging) =>
    paged('/admin/planning/periods', periodSchema, { pageSize: 500, ...q }).then((r) => r.rows),
  generate: (body: { through?: string } = {}) => post('/admin/planning/periods/generate', body, z.object({}).loose()),
};

/* ---------------- §11.1 plans ---------------- */
export interface PlanQuery extends Paging {
  kind?: PlanKind;
  periodId?: string;
  from?: string;
  to?: string;
  status?: string;
  ownerUserId?: string;
  nodeId?: string;
  q?: string;
}
export interface CandidateQuery extends Paging {
  territoryNodeId?: string;
  categoryCode?: string;
  classCode?: string;
  dueForVisit?: boolean;
  beatId?: string;
  q?: string;
  /** Map lasso: a closed ring of points ([lng, lat]). */
  polygon?: [number, number][];
}
type Ver = { version: number };
export const plansApi = {
  list: (q: PlanQuery) => paged('/admin/plans', planRowSchema, { ...q }),
  get: (id: string) => get(`/admin/plans/${enc(id)}`, planDetailWebSchema),
  create: (
    body: { kind: PlanKind; periodId?: string; date?: string; ownerUserId?: string; nodeId?: string; title?: string; notes?: string; items?: PlanItemInput[]; generate?: boolean },
    key?: string,
  ) => postIdem('/admin/plans', body, planDetailWebSchema, key),
  update: (id: string, body: { title?: string; notes?: string | null; reason?: string } & Ver) => patch(`/admin/plans/${enc(id)}`, body, planDetailWebSchema),
  addItems: (id: string, body: { items: PlanItemInput[]; reason?: string } & Ver) => post(`/admin/plans/${enc(id)}/items`, body, planDetailWebSchema),
  updateItems: (id: string, body: { items: { id: string; patch: PlanItemPatch }[] } & Ver) => patch(`/admin/plans/${enc(id)}/items`, body, planDetailWebSchema),
  removeItems: (id: string, body: { itemIds: string[] } & Ver) => post(`/admin/plans/${enc(id)}/items/remove`, body, planDetailWebSchema),
  /** Every visit item of the day, in the new order. */
  sequence: (id: string, body: { date: string; itemIds: string[] } & Ver) => put(`/admin/plans/${enc(id)}/sequence`, body, planDetailWebSchema),
  transition: (id: string, body: { action: string; comment?: string | null } & Ver, key?: string) => postIdem(`/admin/plans/${enc(id)}/transitions`, body, planDetailWebSchema, key),
  versions: (id: string) => get(`/admin/plans/${enc(id)}/versions`, z.array(planVersionSchema)),
  requestChange: (id: string, body: { reason: string; add?: PlanItemInput[]; remove?: string[]; update?: { id: string; patch: PlanItemPatch }[] } & Ver) =>
    post(`/admin/plans/${enc(id)}/change-requests`, body, changeRequestSchema),
  /* provisional builder support (not in §11.1 yet) */
  impact: (id: string, body: { add?: PlanItemInput[]; remove?: string[]; update?: { id: string; patch: PlanItemPatch }[] }) => post(`/admin/plans/${enc(id)}/impact`, body, planImpactSchema),
  candidates: (id: string, q: CandidateQuery) => pagedPost(`/admin/plans/${enc(id)}/candidates`, candidateSchema, { ...q }),
  copyFrom: (id: string, body: { sourcePlanId: string } & Write) => post(`/admin/plans/${enc(id)}/copy`, body, planDetailWebSchema),
  applyTemplate: (id: string, body: { templateId: string } & Write) => post(`/admin/plans/${enc(id)}/apply-template`, body, planDetailWebSchema),
};

export const templatesApi = {
  list: (q: { ownerUserId?: string } = {}) => get('/admin/plan-templates', z.array(templateSchema), q),
  create: (body: { name: string; fromPlanId: string; reason: string }) => post('/admin/plan-templates', body, templateSchema),
  remove: (id: string, body: Write) => del(`/admin/plan-templates/${enc(id)}`, body, deleted),
};

export interface RecurrenceInput {
  name: string;
  ownerUserId: string;
  kind: RecurrenceKind;
  weekdays: string[];
  interval: number;
  dayOfMonth: number | null;
  customerIds: string[];
  startDate: string;
  endDate: string | null;
}
export const recurrencesApi = {
  list: (q: { ownerUserId?: string } = {}) => get('/admin/plan-recurrences', z.array(recurrenceSchema), q),
  create: (body: RecurrenceInput & { reason: string }) => post('/admin/plan-recurrences', body, recurrenceSchema),
  update: (id: string, body: { active: boolean } & Write) => patch(`/admin/plan-recurrences/${enc(id)}`, body, recurrenceSchema),
};

export const changeRequestsApi = {
  list: (q: { status?: string; planId?: string } & Paging) => paged('/admin/plan-change-requests', changeRequestSchema, q),
  decide: (id: string, body: { decision: 'APPROVE' | 'REJECT'; comment?: string } & Ver) => post(`/admin/plan-change-requests/${enc(id)}/decision`, body, changeRequestSchema),
  cancel: (id: string, body: { comment?: string } & Ver) => post(`/admin/plan-change-requests/${enc(id)}/cancel`, body, changeRequestSchema),
};

/* ---------------- daily publish ---------------- */
export const dailyApi = {
  list: (q: { date: string; nodeId?: string; q?: string; status?: 'READY' | 'PUBLISHED' | 'BLOCKED' } & Paging) => paged('/admin/daily-plans', dailyRowSchema, q),
  lock: (date: string) => get('/admin/daily-plans/lock', dailyLockSchema, { date }),
  publish: (body: { date: string; userIds: string[]; reason: string }, key?: string) => postIdem('/admin/daily-plans/publish', body, publishResultSchema, key),
};

/* ---------------- §4 targets ---------------- */
export const targetsApi = {
  types: () => get('/admin/target-types', z.array(targetTypeSchema)),
  tree: (q: { periodId: string; typeCode: string; nodeId?: string }) => get('/admin/targets/tree', targetTreeSchema, q),
  setValue: (body: { periodId: string; typeCode: string; nodeId: string; value: number; reason: string; version: number }) => put('/admin/targets', body, targetTreeSchema),
  allocate: (body: { periodId: string; typeCode: string; parentNodeId: string; items: { nodeId: string; value: number }[] } & Write) => put('/admin/targets/allocations', body, targetTreeSchema),
  publish: (body: { periodId: string; typeCode: string; reason: string }) => post('/admin/targets/publish', body, targetTreeSchema),
  history: (q: { periodId: string; typeCode: string; nodeId?: string } & Paging) => paged('/admin/targets/history', targetHistorySchema, q),
  achievement: (q: { periodId: string; nodeId?: string; userId?: string }) => get('/admin/targets/achievement', z.array(achievementRowSchema), q),
};

/* ---------------- §5 exceptions ---------------- */
export const EXCEPTION_SORTS = ['-date', 'date', 'user', 'carryCount'] as const;
export type ExceptionSort = (typeof EXCEPTION_SORTS)[number];
export interface ExceptionQuery extends Paging {
  kind?: ExceptionKind;
  status?: string;
  ownerUserId?: string;
  mine?: boolean;
  userId?: string;
  from?: string;
  to?: string;
  q?: string;
  sort?: ExceptionSort;
}
export interface ExceptionActionInput {
  action: ExceptionAction;
  newDate?: string | null;
  newUserId?: string | null;
  reasonCode?: string | null;
  remark?: string | null;
}
export const exceptionsApi = {
  list: (q: ExceptionQuery) => paged('/admin/exceptions', exceptionRowSchema, { ...q, mine: q.mine ? 'true' : undefined }),
  counts: () => get('/admin/exceptions/counts', exceptionCountsSchema),
  get: (id: string) => get(`/admin/exceptions/${enc(id)}`, exceptionDetailSchema),
  impact: (id: string, body: ExceptionActionInput) => post(`/admin/exceptions/${enc(id)}/impact`, body, actionImpactSchema),
  act: (id: string, body: ExceptionActionInput & { version: number }, key?: string) => postIdem(`/admin/exceptions/${enc(id)}/actions`, body, exceptionDetailSchema, key),
  bulk: (body: ExceptionActionInput & { ids: string[] }, key?: string) => postIdem('/admin/exceptions/bulk-actions', body, bulkActionResultSchema, key),
};

/* ---------------- §5.4 replanning ---------------- */
export interface ReplanActionInput {
  itemId: string;
  action: 'REASSIGN' | 'RESCHEDULE' | 'CARRY_FORWARD' | 'CANCEL';
  userId?: string | null;
  date?: string | null;
}
export const replanApi = {
  list: (q: { status?: 'OPEN' | 'RESOLVED' } & Paging) => paged('/admin/replanning-events', replanEventSchema, q),
  create: (body: { userId: string; fromDate: string; toDate: string; reason: string }, key?: string) => postIdem('/admin/replanning-events', body, replanDetailSchema, key),
  get: (id: string) => get(`/admin/replanning-events/${enc(id)}`, replanDetailSchema),
  act: (id: string, body: { items: ReplanActionInput[]; reason: string }, key?: string) => postIdem(`/admin/replanning-events/${enc(id)}/actions`, body, replanDetailSchema, key),
};

/* ---------------- §5.5 issues ---------------- */
export const issuesApi = {
  list: (q: { status?: string; box?: 'mine' | 'raised' | 'all'; overdue?: boolean; q?: string } & Paging) => paged('/admin/issues', issueRowSchema, { ...q, overdue: q.overdue ? 'true' : undefined }),
  create: (body: { title: string; body: string; typeCode: string | null; priorityCode: string | null; customerId?: string | null; assigneeUserId?: string | null }, key?: string) =>
    postIdem('/admin/issues', body, issueDetailSchema, key),
  get: (id: string) => get(`/admin/issues/${enc(id)}`, issueDetailSchema),
  comment: (id: string, body: { body: string }, key?: string) => postIdem(`/admin/issues/${enc(id)}/comments`, body, issueDetailSchema, key),
  transition: (id: string, body: { action: string; comment?: string | null; version: number }) => post(`/admin/issues/${enc(id)}/transitions`, body, issueDetailSchema),
  escalate: (id: string, body: Write) => post(`/admin/issues/${enc(id)}/escalate`, body, issueDetailSchema),
};

/* ---------------- §6 week closure ---------------- */
export const closureApi = {
  get: (periodId: string, q: { nodeId?: string } = {}) => get(`/admin/week-closures/${enc(periodId)}`, weekClosureSchema, q),
  close: (periodId: string, body: Write) => post(`/admin/week-closures/${enc(periodId)}/close`, body, weekClosureSchema),
};
