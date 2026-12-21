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
  achievementResultSchema,
  bulkActionResultSchema,
  carryRecordSchema,
  candidateSchema,
  changeRequestSchema,
  dailyGenerateResultSchema,
  dailyPublishResultSchema,
  exceptionDetailSchema,
  exceptionRowSchema,
  issueDetailSchema,
  issueRowSchema,
  periodSchema,
  planDetailWebSchema,
  planImpactSchema,
  planItemsMoveResultSchema,
  planRowSchema,
  planVersionSchema,
  planBulkResultSchema,
  recurrenceSchema,
  replanDetailSchema,
  replanEventSchema,
  targetHistorySchema,
  targetDetailSchema,
  targetRowSchema,
  templateSchema,
  weekClosureRowSchema,
  weekSummarySchema,
  type ExceptionAction,
  type ExceptionKind,
  type PeriodKind,
  type PlanItemInput,
  type PlanItemsMoveInput,
  type PlanItemPatch,
  type PlanKind,
  type RecurrenceKind,
  type ReplanStatus,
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
async function paged<T>(path: string, row: ZodType<T>, q: Record<string, unknown> & { page?: number; pageSize?: number }): Promise<PageResult<T>> {
  const page = q.page ?? 1;
  const pageSize = q.pageSize ?? 25;
  const res = await tc().get(path, { schema: z.array(row), query: clean({ ...q, page, pageSize }) });
  return toPage(res.data, res.pagination, page, pageSize);
}
const putIdem = async <T>(path: string, body: unknown, schema: ZodType<T>, key: string = newIdempotencyKey()): Promise<T> =>
  (await tc().put(path, body, { schema, headers: { 'Idempotency-Key': key } })).data;
/** Soft delete with `?version=` (§11.2 templates / recurrences). */
const delVersion = async (path: string, version: number): Promise<void> => {
  await tc().delete(path, { query: { version } });
};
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
/** §11.2 candidates query; `polygon` is the map lasso ([lng, lat] points, 3–200), sent as `lng,lat;lng,lat;…`. */
export interface CandidateQuery extends Paging {
  date?: string;
  territoryNodeId?: string;
  category?: string;
  customerClass?: string;
  dueOnly?: boolean;
  beatId?: string;
  q?: string;
  bbox?: [number, number, number, number];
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
  /** §11.9 P8-B4: reassign / reschedule still-planned visits (exception.record.action). */
  moveItems: (id: string, body: PlanItemsMoveInput & Ver, key?: string) => postIdem(`/admin/plans/${enc(id)}/items/move`, body, planItemsMoveResultSchema, key),
  /** Every visit item of the day, in the new order. */
  sequence: (id: string, body: { date: string; itemIds: string[] } & Ver) => put(`/admin/plans/${enc(id)}/sequence`, body, planDetailWebSchema),
  transition: (id: string, body: { action: string; comment?: string | null } & Ver, key?: string) => postIdem(`/admin/plans/${enc(id)}/transitions`, body, planDetailWebSchema, key),
  versions: (id: string) => get(`/admin/plans/${enc(id)}/versions`, z.array(planVersionSchema)),
  requestChange: (id: string, body: { reason: string; add?: PlanItemInput[]; remove?: string[]; update?: { id: string; patch: PlanItemPatch }[] } & Ver, key?: string) =>
    postIdem(`/admin/plans/${enc(id)}/change-requests`, body, changeRequestSchema, key),
  /* §11.2 builder support */
  generate: (id: string, body: Ver, key?: string) => postIdem(`/admin/plans/${enc(id)}/generate`, body, planBulkResultSchema, key),
  impact: (id: string) => get(`/admin/plans/${enc(id)}/impact`, planImpactSchema),
  candidates: (id: string, q: CandidateQuery) =>
    paged(`/admin/plans/${enc(id)}/candidates`, candidateSchema, {
      ...q,
      bbox: q.bbox?.join(','),
      polygon: q.polygon?.map(([lng, lat]) => `${lng},${lat}`).join(';'),
    }),
  copyFrom: (id: string, body: { sourcePlanId: string; reason?: string } & Ver) => post(`/admin/plans/${enc(id)}/copy`, body, planBulkResultSchema),
  applyTemplate: (id: string, body: { templateId: string } & Ver) => post(`/admin/plans/${enc(id)}/apply-template`, body, planBulkResultSchema),
};

export interface TemplateItemInput {
  weekday: number;
  customerId: string;
  sequence?: number | null;
  purposeCode?: string | null;
  priorityCode?: string | null;
  timeFrom?: string | null;
  timeTo?: string | null;
  expectedOutcome?: string | null;
}
export const templatesApi = {
  list: (q: { ownerUserId?: string; q?: string } & Paging = {}) => paged('/admin/plan-templates', templateSchema, { pageSize: 100, ...q }),
  create: (body: { name: string; labels?: Record<string, string>; ownerUserId?: string | null; items?: TemplateItemInput[]; fromPlanId?: string }) =>
    post('/admin/plan-templates', body, templateSchema),
  update: (id: string, body: { name?: string; labels?: Record<string, string>; items?: TemplateItemInput[] } & Ver) => patch(`/admin/plan-templates/${enc(id)}`, body, templateSchema),
  remove: (id: string, version: number) => delVersion(`/admin/plan-templates/${enc(id)}`, version),
};

export interface RecurrenceInput {
  ownerUserId: string;
  customerId: string;
  pattern: RecurrenceKind;
  weekday?: number | null;
  intervalWeeks?: number | null;
  dayOfMonth?: number | null;
  startDate: string;
  endDate?: string | null;
  purposeCode?: string | null;
  priorityCode?: string | null;
  timeFrom?: string | null;
  timeTo?: string | null;
}
export const recurrencesApi = {
  list: (q: { ownerUserId?: string; customerId?: string; active?: boolean } & Paging = {}) => paged('/admin/plan-recurrences', recurrenceSchema, { pageSize: 100, ...q }),
  create: (body: RecurrenceInput) => post('/admin/plan-recurrences', body, recurrenceSchema),
  update: (id: string, body: Partial<Omit<RecurrenceInput, 'ownerUserId' | 'customerId'>> & { active?: boolean } & Ver) => patch(`/admin/plan-recurrences/${enc(id)}`, body, recurrenceSchema),
  remove: (id: string, version: number) => delVersion(`/admin/plan-recurrences/${enc(id)}`, version),
};

export const changeRequestsApi = {
  list: (q: { status?: string; planId?: string } & Paging) => paged('/admin/plan-change-requests', changeRequestSchema, q),
  decide: (id: string, body: { decision: 'APPROVE' | 'REJECT'; comment?: string } & Ver, key?: string) => postIdem(`/admin/plan-change-requests/${enc(id)}/decision`, body, changeRequestSchema, key),
  cancel: (id: string, body: { comment?: string } & Ver, key?: string) => postIdem(`/admin/plan-change-requests/${enc(id)}/cancel`, body, changeRequestSchema, key),
};

/* ---------------- §11.2 daily plans ---------------- */
export const dailyApi = {
  /** DAY plans of a date are ordinary plans: GET /admin/plans?kind=DAY&periodId=<day period>. */
  generate: (body: { date: string; ownerUserIds?: string[] }, key?: string) => postIdem('/admin/planning/daily/generate', body, dailyGenerateResultSchema, key),
  publish: (body: { date: string; planIds?: string[]; ownerUserIds?: string[] }, key?: string) => postIdem('/admin/planning/daily/publish', body, dailyPublishResultSchema, key),
};

/* ---------------- §11.3 targets ---------------- */
export type AllocationInput = { nodeId: string; value: number } | { userId: string; value: number };
export const targetsApi = {
  list: (q: { periodId?: string; periodKind?: 'MONTH' | 'WEEK'; date?: string; nodeId?: string; typeCode?: string; status?: string } & Paging) => paged('/admin/targets', targetRowSchema, q),
  get: (id: string) => get(`/admin/targets/${enc(id)}`, targetDetailSchema),
  create: (body: { periodKind: 'MONTH' | 'WEEK'; date?: string; periodId?: string; nodeId?: string; typeCode: string; value: number; notes?: string | null }, key?: string) =>
    postIdem('/admin/targets', body, targetDetailSchema, key),
  update: (id: string, body: { value?: number; notes?: string | null; reason: string } & Ver) => patch(`/admin/targets/${enc(id)}`, body, targetDetailSchema),
  /** Replaces the shares under `parentAllocationId` (null = the target itself). */
  allocate: (id: string, body: { parentAllocationId: string | null; allocations: AllocationInput[]; reason?: string } & Ver, key?: string) =>
    putIdem(`/admin/targets/${enc(id)}/allocations`, body, targetDetailSchema, key),
  transition: (id: string, body: { action: string; comment?: string } & Ver, key?: string) => postIdem(`/admin/targets/${enc(id)}/transitions`, body, targetDetailSchema, key),
  history: (id: string) => get(`/admin/targets/${enc(id)}/history`, z.array(targetHistorySchema)),
  achievement: (q: { periodId?: string; periodKind?: 'MONTH' | 'WEEK'; date?: string; nodeId?: string; userId?: string }) => get('/admin/targets/achievement', achievementResultSchema, q),
};

/* ---------------- §11.4 exceptions ---------------- */
export interface ExceptionQuery extends Paging {
  kind?: ExceptionKind;
  status?: string;
  ownerUserId?: string;
  mine?: boolean;
  userId?: string;
  from?: string;
  to?: string;
  replanningEventId?: string;
}
export interface ExceptionActionInput {
  action: ExceptionAction;
  date?: string;
  userId?: string;
  /** missed_reason code or text (required for CANCEL / CLOSE). */
  reason?: string;
  remark?: string;
}
export const exceptionsApi = {
  list: (q: ExceptionQuery) => paged('/admin/exceptions', exceptionRowSchema, { ...q, mine: q.mine ? 'true' : undefined }),
  get: (id: string) => get(`/admin/exceptions/${enc(id)}`, exceptionDetailSchema),
  act: (id: string, body: ExceptionActionInput & Ver, key?: string) => postIdem(`/admin/exceptions/${enc(id)}/actions`, body, exceptionDetailSchema, key),
  bulk: (body: ExceptionActionInput & { items: { id: string; version: number }[] }, key?: string) => postIdem('/admin/exceptions/bulk-actions', body, bulkActionResultSchema, key),
  /** `waiting`: true = moved work still waiting for the receiver's weekly plan (`toItemId` null), false = placed (§11.10). */
  carryForwards: (q: { userId?: string; customerId?: string; originItemId?: string; waiting?: boolean; from?: string; to?: string } & Paging) =>
    paged('/admin/carry-forwards', carryRecordSchema, { ...q, waiting: q.waiting === undefined ? undefined : String(q.waiting) }),
};

/* ---------------- §11.5 absence replanning (acting = exception bulk actions) ---------------- */
export const replanApi = {
  list: (q: { status?: ReplanStatus; userId?: string; from?: string; to?: string } & Paging) => paged('/admin/replanning-events', replanEventSchema, q),
  create: (body: { userId: string; fromDate: string; toDate: string; reason?: string; remark?: string }, key?: string) => postIdem('/admin/replanning-events', body, replanDetailSchema, key),
  get: (id: string) => get(`/admin/replanning-events/${enc(id)}`, replanDetailSchema),
  transition: (id: string, body: { action: 'close' | 'cancel'; comment?: string } & Ver, key?: string) => postIdem(`/admin/replanning-events/${enc(id)}/transitions`, body, replanDetailSchema, key),
};

/* ---------------- §11.5 issues ---------------- */
export interface IssueQuery extends Paging {
  status?: string;
  typeCode?: string;
  ownerUserId?: string;
  raisedByUserId?: string;
  mine?: 'raised' | 'owned';
  open?: boolean;
  overdue?: boolean;
}
export const issuesApi = {
  list: (q: IssueQuery) => paged('/admin/issues', issueRowSchema, { ...q, open: q.open ? 'true' : undefined, overdue: q.overdue ? 'true' : undefined }),
  create: (body: { title: string; description?: string; typeCode?: string; toUserId?: string; customerId?: string; visitId?: string }, key?: string) =>
    postIdem('/admin/issues', body, issueDetailSchema, key),
  get: (id: string) => get(`/admin/issues/${enc(id)}`, issueDetailSchema),
  comment: (id: string, body: { body: string }, key?: string) => postIdem(`/admin/issues/${enc(id)}/comments`, body, issueDetailSchema, key),
  transition: (id: string, body: { action: string; comment?: string } & Ver, key?: string) => postIdem(`/admin/issues/${enc(id)}/transitions`, body, issueDetailSchema, key),
  escalate: (id: string, body: { comment?: string } & Ver, key?: string) => postIdem(`/admin/issues/${enc(id)}/escalate`, body, issueDetailSchema, key),
};

/* ---------------- §11.6 week closure + summary ---------------- */
export const closureApi = {
  summary: (q: { periodId?: string; date?: string; nodeId?: string; userId?: string } & Paging) => get('/admin/planning/weeks/summary', weekSummarySchema, q),
  list: (q: { from?: string; to?: string } & Paging) => paged('/admin/planning/week-closures', weekClosureRowSchema, q),
  close: (body: { periodId?: string; date?: string }, key?: string) => postIdem('/admin/planning/weeks/close', body, weekClosureRowSchema, key),
};
