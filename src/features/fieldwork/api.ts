/**
 * Typed Phase 9 web API adapter (PHASE9_CONTRACT §1–§10; §11 wins where it differs): notifications, attendance and
 * corrections, leave, GPS tracking, visits, tasks, expenses and the team live tree. Every response is validated with
 * ./schemas; in VITE_API_MODE=mock the in-browser mock (./mock) answers with the same shapes. Writes that create
 * something carry an Idempotency-Key (one per user attempt: `useAttemptKey`).
 */
import { z, type ZodType } from 'zod';
import type { QueryValue } from '@/api';
import { tenantAuth } from '@/auth';
import { toPage, type PageResult } from '@/features/platform/api';
import { carryRecordSchema } from '@/features/planning/schemas';
import * as S from './schemas';

const enc = encodeURIComponent;
const tc = () => tenantAuth.client;
const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)) as Record<string, QueryValue>;
const get = async <T>(path: string, schema: ZodType<T>, query?: object): Promise<T> => (await tc().get(path, { schema, query: query ? clean(query) : undefined })).data;
const post = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().post(path, body, { schema })).data;
const put = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().put(path, body, { schema })).data;
const patch = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().patch(path, body, { schema })).data;
const postIdem = async <T>(path: string, body: unknown, schema: ZodType<T>, key?: string): Promise<T> =>
  (await tc().post(path, body, { schema, ...(key ? { idempotencyKey: key } : {}) })).data;
async function paged<T>(path: string, row: ZodType<T>, q: Record<string, unknown> & { page?: number; pageSize?: number }): Promise<PageResult<T>> {
  const page = q.page ?? 1;
  const pageSize = q.pageSize ?? 25;
  const res = await tc().get(path, { schema: z.array(row), query: clean({ ...q, page, pageSize }) });
  return toPage(res.data, res.pagination, page, pageSize);
}
export type Paging = { page?: number; pageSize?: number };
type Ver = { version: number };

/* ---------------- §1 files ---------------- */
export const filesApi = {
  get: (id: string) => get(`/files/${enc(id)}`, S.fileMetaSchema),
  download: (id: string) => post(`/files/${enc(id)}/presign-download`, {}, S.downloadTicketSchema),
};

/* ---------------- §2 notifications ---------------- */
export type NotificationStatus = 'unread' | 'all';
export const notificationsApi = {
  /** Keyset pages (`cursor`), newest first. */
  list: async (q: { status?: NotificationStatus; cursor?: string | null; limit?: number }) => {
    const res = await tc().get('/me/notifications', { schema: z.array(S.notificationItemSchema), query: clean({ status: q.status ?? 'all', cursor: q.cursor ?? undefined, limit: q.limit ?? 30 }) });
    return { items: res.data, nextCursor: res.pagination?.nextCursor ?? null, hasMore: Boolean(res.pagination?.hasMore) };
  },
  count: () => get('/me/notifications/count', S.unreadCountSchema),
  /** Phase 10 §11.5: one of my notifications (deep-link open) — marks it read; another person's / unknown → 404. */
  open: (id: string) => get(`/me/notifications/${enc(id)}`, S.notificationItemSchema),
  read: (body: { ids?: string[]; all?: true }) => post('/me/notifications/read', body, S.updatedSchema),
  preferences: () => get('/me/notification-preferences', S.notificationPreferencesSchema),
  savePreferences: (body: { version: number; events: { eventCode: string; channel: string; enabled: boolean }[] }) => put('/me/notification-preferences', body, S.notificationPreferencesSchema),
};
/** PHASE9_CONTRACT §2: my language for the app and notifications (null = the organization's default). */
/** §13.B7a-3 `MePreferences`: my language (null = the organization default), the languages offered and the default. */
export const mePreferencesSchema = z.object({ language: z.string().nullable(), languages: z.array(z.string()), defaultLanguage: z.string() }).loose();
export const mePreferencesApi = {
  get: () => get('/me/preferences', mePreferencesSchema),
  set: (language: string | null) => patch('/me/preferences', { language }, mePreferencesSchema),
};
export const notifyAdminApi = {
  events: () => get('/admin/notifications/events', z.array(S.adminEventSchema)),
  updateEvent: (code: string, body: { version?: number; enabled?: boolean; urgent?: boolean; defaultChannels?: string[] }) =>
    patch(`/admin/notifications/events/${enc(code)}`, body, S.adminEventSchema),
  templates: (q: { templateKey?: string; eventCode?: string; channel?: string; locale?: string } = {}) => get('/admin/notifications/templates', z.array(S.adminTemplateSchema), q),
  saveTemplate: (key: string, channel: string, locale: string, body: { version?: number; subject?: string; body: string }) =>
    put(`/admin/notifications/templates/${enc(key)}/${enc(channel)}/${enc(locale)}`, body, S.adminTemplateSchema),
  resetTemplate: async (key: string, channel: string, locale: string) => {
    await tc().delete(`/admin/notifications/templates/${enc(key)}/${enc(channel)}/${enc(locale)}`);
  },
  /** §11.2 / §11.12: renders the saved template — or a draft `subject` / `body` — with the catalogue's sample data. */
  preview: (key: string, channel: string, locale: string, body: { data?: Record<string, string | number | boolean>; subject?: string; body?: string } = {}) =>
    post(`/admin/notifications/templates/${enc(key)}/${enc(channel)}/${enc(locale)}/preview`, body, S.templatePreviewSchema),
  channels: () => get('/admin/notifications/channels', z.array(S.channelConfigSchema)),
  updateChannel: (channel: string, body: { enabled: boolean; version?: number }) => patch(`/admin/notifications/channels/${enc(channel)}`, body, S.channelConfigSchema),
  deliveries: (q: { status?: string; channel?: string; eventCode?: string; userId?: string; from?: string; to?: string } & Paging) => paged('/admin/notifications/deliveries', S.deliverySchema, q),
  test: (body: { eventCode: string; channel: string }) => post('/admin/notifications/test', body, S.testSendSchema),
};

/* ---------------- §3 attendance ---------------- */
export interface RegisterQuery extends Paging {
  from: string;
  to: string;
  userId?: string;
  nodeId?: string;
  teamId?: string;
  statusCode?: string;
  flag?: string;
  q?: string;
}
export interface CorrectionCreate {
  date: string;
  kind: S.CorrectionKind;
  requestedCheckInAt?: string;
  requestedCheckOutAt?: string;
  workTypeCode?: string;
  reasonCode: string;
  remark?: string;
  evidenceFileIds?: string[];
  /** §11.12 (UI H5): a correction on behalf of a person in my approve scope; I can never decide it myself. */
  userId?: string;
}
export const attendanceApi = {
  register: (q: RegisterQuery) => paged('/admin/attendance/register', S.registerRowSchema, { ...q }),
  today: (q: { nodeId?: string; teamId?: string; state?: string } & Paging = {}) => get('/admin/attendance/today', S.attendanceTodaySchema, q),
  day: (id: string) => get(`/admin/attendance/days/${enc(id)}`, S.attendanceDayDetailSchema),
  export: (body: { from: string; to: string; nodeId?: string; format: 'CSV'; profile?: string }, key?: string) => postIdem('/admin/attendance/exports', body, S.exportJobSchema, key),
  corrections: (q: { status?: string; userId?: string; from?: string; to?: string } & Paging) => paged('/admin/attendance/corrections', S.correctionRowSchema, q),
  requestCorrection: (body: CorrectionCreate, key?: string) => postIdem('/admin/attendance/corrections', body, S.correctionRowSchema, key),
  decideCorrection: (id: string, body: { decision: 'APPROVE' | 'REJECT'; comment?: string } & Ver) => post(`/admin/attendance/corrections/${enc(id)}/decision`, body, S.correctionRowSchema),
  /** §11.12: my own days (WEB; every date of the range, ≤ 31) and one of my days. */
  mine: (q: { from: string; to: string }) => get('/me/attendance', S.myAttendanceSchema, q),
  myDay: (id: string) => get(`/me/attendance/days/${enc(id)}`, S.attendanceDayDetailSchema),
};

/* ---------------- §4 leave ---------------- */
export interface LeaveCreate {
  typeCode: string;
  fromDate: string;
  toDate: string;
  fromHalf?: 'FIRST' | 'SECOND';
  toHalf?: 'FIRST' | 'SECOND';
  reason: string;
  documentFileId?: string;
}
export const leaveApi = {
  requests: (q: { status?: string; userId?: string; typeCode?: string; from?: string; to?: string; mine?: boolean } & Paging) => paged('/admin/leave/requests', S.leaveRequestSchema, q),
  create: (body: LeaveCreate, key?: string) => postIdem('/admin/leave/requests', body, S.leaveRequestSchema, key),
  decide: (id: string, body: { decision: 'APPROVE' | 'REJECT'; comment?: string } & Ver) => post(`/admin/leave/requests/${enc(id)}/decision`, body, S.leaveRequestSchema),
  cancel: (id: string, body: { comment?: string } & Ver) => post(`/admin/leave/requests/${enc(id)}/cancel`, body, S.leaveRequestSchema),
  balances: (q: { userId?: string; year?: number; typeCode?: string; nodeId?: string } & Paging) => paged('/admin/leave/balances', S.leaveBalanceSchema, q),
  adjust: (body: { userId: string; typeCode: string; year: number; delta: number; reason: string }, key?: string) => postIdem('/admin/leave/balances/adjust', body, S.leaveBalanceSchema, key),
  ledger: (q: { userId: string; typeCode?: string; year?: number }) => get('/admin/leave/ledger', z.array(S.ledgerEntrySchema), q),
  calendar: (q: { from: string; to: string; nodeId?: string; teamId?: string }) => get('/admin/leave/calendar', z.array(S.leaveCalendarRowSchema), q),
  /** §13.B7a-3: my own leave (balances of the current leave year, requests, types, policy) — no manager rights needed. */
  mine: () => get('/me/leave', S.myLeaveSchema),
  /** §11.12: what my request would cost (working days, balance after, overlap, planned visits). */
  preview: (q: { typeCode: string; fromDate: string; toDate: string; fromHalf?: string; toHalf?: string }) => get('/admin/leave/preview', S.leavePreviewSchema, q),
};

/* ---------------- §5 tracking ---------------- */
export const trackingApi = {
  live: (q: { nodeId?: string; teamId?: string; status?: string; bbox?: string } = {}) => get('/admin/tracking/live', z.array(S.livePositionSchema), q),
  timeline: (q: { userId: string; date: string }) => get('/admin/tracking/timeline', S.timelineSchema, q),
  distance: (q: { userId: string; from: string; to: string }) => get('/admin/tracking/distance', z.array(S.distanceRowSchema), q),
  geofenceEvents: (q: { userId?: string; geofenceId?: string; customerId?: string; kind?: string; from?: string; to?: string } & Paging) =>
    paged('/admin/tracking/geofence-events', S.geofenceEventRowSchema, q),
  alerts: (q: { kind?: string; userId?: string; from?: string; to?: string } & Paging) => paged('/admin/tracking/alerts', S.trackingAlertSchema, q),
  compliance: (q: { date?: string; nodeId?: string } & Paging) => paged('/admin/tracking/compliance', S.complianceRowSchema, q),
  accessAudit: (q: { subjectUserId?: string; actorUserId?: string; from?: string; to?: string } & Paging) => paged('/admin/tracking/access-audit', S.accessAuditSchema, q),
};

/* ---------------- §6 visits ---------------- */
export interface VisitQuery extends Paging {
  date?: string;
  from?: string;
  to?: string;
  userId?: string;
  nodeId?: string;
  teamId?: string;
  customerId?: string;
  status?: string;
  category?: string;
  source?: string;
  flag?: string;
  productive?: boolean;
  mine?: boolean;
  q?: string;
}
export const visitsApi = {
  list: (q: VisitQuery) => paged('/admin/visits', S.visitRowSchema, { ...q }),
  summary: (q: { date: string; nodeId?: string; teamId?: string }) => get('/admin/visits/summary', S.visitSummarySchema, q),
  get: (id: string) => get(`/admin/visits/${enc(id)}`, S.visitDetailSchema),
  /** §11.12: the published visit workflow's states (labels for the trail). */
  states: () => get('/admin/visits/states', z.array(S.visitStateSchema)),
};

/* ---------------- §7 tasks ---------------- */
export interface TaskQuery extends Paging {
  status?: string;
  category?: string;
  assigneeUserId?: string;
  mine?: boolean;
  createdByMe?: boolean;
  overdue?: boolean;
  customerId?: string;
  batchId?: string;
  dueFrom?: string;
  dueTo?: string;
  q?: string;
}
export interface TaskCreate {
  title: string;
  description?: string;
  categoryCode: string;
  priorityCode?: string;
  dueAt: string;
  assignees: { userIds?: string[]; teamId?: string };
  customerId?: string;
  visitId?: string;
  planItemId?: string;
  territoryNodeId?: string;
  attachmentFileIds?: string[];
}
export const tasksApi = {
  list: (q: TaskQuery) => paged('/admin/tasks', S.taskRowSchema, { ...q }),
  get: (id: string) => get(`/admin/tasks/${enc(id)}`, S.taskDetailSchema),
  create: (body: TaskCreate, key?: string) => postIdem('/admin/tasks', body, S.taskCreateResultSchema, key),
  transition: (id: string, body: { action: string; comment?: string; evidence?: { fileIds?: string[] } } & Ver) => post(`/admin/tasks/${enc(id)}/transitions`, body, S.taskDetailSchema),
  /** §11.7: PATCH / reassign / comments answer a TaskRow — the detail is read again for the drawer. */
  update: async (id: string, body: { title?: string; description?: string; dueAt?: string; priorityCode?: string } & Ver) => {
    await patch(`/admin/tasks/${enc(id)}`, body, S.taskRowSchema);
    return get(`/admin/tasks/${enc(id)}`, S.taskDetailSchema);
  },
  reassign: async (id: string, body: { userId: string; reason: string } & Ver) => {
    await post(`/admin/tasks/${enc(id)}/reassign`, body, S.taskRowSchema);
    return get(`/admin/tasks/${enc(id)}`, S.taskDetailSchema);
  },
  /** `forUserId` (P11-C82): who wrote it; somebody else signed in meanwhile → 409 PERSON_MISMATCH, nothing stored. */
  comment: async (id: string, body: { body: string; forUserId?: string }) => {
    await post(`/admin/tasks/${enc(id)}/comments`, body, S.taskRowSchema);
    return get(`/admin/tasks/${enc(id)}`, S.taskDetailSchema);
  },
  states: () => get('/admin/tasks/states', z.array(S.workflowStateSchema)),
};

/* ---------------- §8 expenses ---------------- */
export interface ClaimQuery extends Paging {
  status?: string;
  userId?: string;
  nodeId?: string;
  from?: string;
  to?: string;
  violation?: boolean;
  exported?: boolean;
  mine?: boolean;
  q?: string;
}
export interface PolicyInput {
  code: string;
  name: string;
  typeCode: string;
  appliesTo: { roleIds?: string[]; gradeCodes?: string[] };
  period: (typeof S.POLICY_PERIODS)[number];
  capAmount?: number | null;
  ratePerKm?: number | null;
  receiptRequiredAbove?: number | null;
  distanceTolerancePct?: number | null;
  effectiveFrom: string;
  effectiveTo?: string | null;
}
export const expensesApi = {
  states: () => get('/admin/expense-claims/states', z.array(S.workflowStateSchema)),
  claims: (q: ClaimQuery) => paged('/admin/expense-claims', S.claimRowSchema, { ...q }),
  claim: (id: string) => get(`/admin/expense-claims/${enc(id)}`, S.claimDetailSchema),
  transition: (id: string, body: { action: string; comment?: string; itemAdjustments?: { itemId: string; approvedAmount: number; comment?: string }[] } & Ver) =>
    post(`/admin/expense-claims/${enc(id)}/transitions`, body, S.claimDetailSchema),
  policies: () => get('/admin/expense-policies', z.array(S.expensePolicySchema)),
  createPolicy: (body: PolicyInput) => post('/admin/expense-policies', body, S.expensePolicySchema),
  updatePolicy: (id: string, body: Partial<PolicyInput> & Ver) => patch(`/admin/expense-policies/${enc(id)}`, body, S.expensePolicySchema),
  deactivatePolicy: (id: string, body: Ver & { reason?: string }) => post(`/admin/expense-policies/${enc(id)}/deactivate`, body, S.expensePolicySchema),
  activatePolicy: (id: string, body: Ver & { reason?: string }) => post(`/admin/expense-policies/${enc(id)}/activate`, body, S.expensePolicySchema),
  exports: (q: Paging = {}) => paged('/admin/expense-exports', S.expenseExportRowSchema, q),
  /** §11.8: CSV only (XLSX → 400 NOT_SUPPORTED); answers the ExpenseExportRow. */
  export: (body: { from: string; to: string; status?: string; format: 'CSV'; profile: string; markExported: boolean }, key?: string) =>
    postIdem('/admin/expense-exports', body, S.expenseExportRowSchema, key),
};

/* ---------------- §9 approvals completion ---------------- */
export const carryForwardApi = {
  /** Reassign a waiting carry-forward directly (`toItemId: null` only; 409 NOT_WAITING). */
  reassign: (id: string, body: { version?: number; userId: string; date?: string; reason: string; remark?: string }, key?: string) =>
    postIdem(`/admin/carry-forwards/${enc(id)}/reassign`, body, carryRecordSchema, key),
};

/* ---------------- §10.1 team live ---------------- */
export const teamApi = {
  live: (q: { rootUserId?: string; depth?: number } & Paging = {}) => get('/admin/team/live', S.teamLiveSchema, q),
};
