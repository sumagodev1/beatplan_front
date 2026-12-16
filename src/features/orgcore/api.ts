/**
 * Typed Phase 7 API adapter (PHASE7_CONTRACT §1–§5; §11 wins where it differs): organization settings, calendars and
 * holidays, the shared import framework, employees with transfer / exit, teams, territory boundaries and geofences,
 * customers (duplicates, verification, reassignment, Customer 360) and beats with impact previews. Every response is
 * validated with ./schemas; in VITE_API_MODE=mock the in-browser mock (./mock) answers with the same shapes.
 */
import { z, type ZodType } from 'zod';
import type { DownloadResult, QueryValue } from '@/api';
import { tenantAuth } from '@/auth';
import { toPage, type PageResult } from '@/features/platform/api';
import {
  boundaryCheckSchema,
  bulkResultSchema,
  calendarSchema,
  employeeCalendarSchema,
  importTemplateSchema,
  shiftSchema,
  customer360Schema,
  customerDetailSchema,
  customerRowSchema,
  dependentsPreviewSchema,
  duplicateReviewSchema,
  employeeDetailSchema,
  employeeRowSchema,
  employeeTerritoriesViewSchema,
  profileCorrectionSchema,
  geofenceSchema,
  holidaySchema,
  impactSchema,
  importJobSchema,
  importRowSchema,
  lifecycleResultSchema,
  orgSettingsSchema,
  teamMemberSchema,
  teamSchema,
  territoryNodeSchema,
  beatDetailSchema,
  beatRowSchema,
  type Address,
  type Contact,
  type Geometry,
  type Labels,
  type OrgSettings,
  type ReassignOption,
  type WeeklyOff,
  type Weekday,
} from './schemas';
import type { ImportKind } from './perms';

const enc = encodeURIComponent;
const tc = () => tenantAuth.client;
const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, QueryValue>;
const get = async <T>(path: string, schema: ZodType<T>, query?: object): Promise<T> => (await tc().get(path, { schema, query: query ? clean(query) : undefined })).data;
const post = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().post(path, body, { schema })).data;
const patch = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().patch(path, body, { schema })).data;
const put = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().put(path, body, { schema })).data;
const del = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().delete(path, { body, schema })).data;
async function paged<T>(path: string, row: ZodType<T>, q: object & { page?: number; pageSize?: number }): Promise<PageResult<T>> {
  const page = q.page ?? 1;
  const pageSize = q.pageSize ?? 25;
  const res = await tc().get(path, { schema: z.array(row), query: clean({ ...q, page, pageSize }) });
  return toPage(res.data, res.pagination, page, pageSize);
}
async function download(path: string, query?: object): Promise<DownloadResult> {
  return (await tc().get<DownloadResult>(path, { query: query ? clean(query) : undefined, responseType: 'blob', headers: { Accept: 'text/csv, application/json' } })).data;
}
const ok = z.object({ ok: z.boolean() }).loose();
const deleted = z.object({ id: z.string(), deleted: z.boolean() }).loose();
type Write = { version: number; reason: string };

/* ---------------- §1 / §11.1 organization setup ---------------- */
export interface OrgSettingsPatch {
  languages?: string[];
  defaultLanguage?: string;
  currency?: string;
  dateFormat?: string;
  timeFormat?: string;
  distanceUnit?: 'KM' | 'MI';
  weekStart?: number;
  workingDays?: number[];
  privacyText?: Labels;
  planning?: Partial<Pick<OrgSettings['planning'], 'daysAhead' | 'lockTime' | 'sameDayChange'>>;
  employeeId?: Partial<Pick<OrgSettings['employeeId'], 'enabled' | 'pattern' | 'prefix' | 'reset'>>;
  geo?: { maxVertices?: number };
}
export const orgSettingsApi = {
  get: () => get('/admin/org-settings', orgSettingsSchema),
  update: (body: OrgSettingsPatch & Write) => patch('/admin/org-settings', body, orgSettingsSchema),
};

export type ShiftInput = { name: string; labels?: Labels; startTime: string; endTime: string; graceMinutes?: number; breakMinutes?: number; isDefault?: boolean };
export const calendarsApi = {
  list: () => get('/admin/calendars', z.array(calendarSchema)),
  get: (id: string) => get(`/admin/calendars/${enc(id)}`, calendarSchema),
  create: (body: { code: string; name: string; labels?: Labels; isDefault?: boolean; weeklyOffs?: WeeklyOff[]; reason: string }) => post('/admin/calendars', body, calendarSchema),
  update: (id: string, body: { name?: string; labels?: Labels; isDefault?: true; active?: boolean } & Write) => patch(`/admin/calendars/${enc(id)}`, body, calendarSchema),
  remove: (id: string, body: Write) => del(`/admin/calendars/${enc(id)}`, body, deleted),
  setWeeklyOffs: (id: string, body: { items: WeeklyOff[] } & Write) => put(`/admin/calendars/${enc(id)}/weekly-offs`, body, calendarSchema),
  addShift: (id: string, body: ShiftInput & { code: string; reason: string }) => post(`/admin/calendars/${enc(id)}/shifts`, body, shiftSchema),
  updateShift: (id: string, shiftId: string, body: Partial<Omit<ShiftInput, 'isDefault'>> & { isDefault?: true; active?: boolean } & Write) => patch(`/admin/calendars/${enc(id)}/shifts/${enc(shiftId)}`, body, shiftSchema),
  removeShift: (id: string, shiftId: string, body: Write) => del(`/admin/calendars/${enc(id)}/shifts/${enc(shiftId)}`, body, deleted),
};

export type HolidayInput = { date: string; name: string; labels?: Labels; typeCode: string; optional?: boolean; calendarId?: string | null; territoryNodeId?: string | null };
export const holidaysApi = {
  list: (q: { from?: string; to?: string; calendarId?: string; territoryNodeId?: string; typeCode?: string } = {}) => get('/admin/holidays', z.array(holidaySchema), q),
  create: (body: HolidayInput & { reason: string }) => post('/admin/holidays', body, holidaySchema),
  update: (id: string, body: Partial<HolidayInput> & Write) => patch(`/admin/holidays/${enc(id)}`, body, holidaySchema),
  remove: (id: string, body: Write) => del(`/admin/holidays/${enc(id)}`, body, deleted),
};

export const employeeCalendarApi = {
  get: (userId: string) => get(`/admin/employees/${enc(userId)}/calendar`, employeeCalendarSchema),
  set: (userId: string, body: { calendarId: string | null; effectiveFrom: string; reason: string }) => put(`/admin/employees/${enc(userId)}/calendar`, body, employeeCalendarSchema),
};

/* ---------------- shared import framework (§11.1) ---------------- */
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const importsApi = {
  templates: () => get('/admin/imports/templates', z.array(importTemplateSchema)),
  template: (kind: ImportKind) => get(`/admin/imports/templates/${enc(kind)}`, importTemplateSchema),
  templateFile: (kind: ImportKind, format: 'csv' | 'xlsx' = 'csv') => download(`/admin/imports/templates/${enc(kind)}/file`, { format }),
  /** Raw body upload (CSV text or XLSX bytes) → 202 QUEUED job; poll `get` until PREVIEW_READY / DONE / FAILED. */
  upload: async (kind: ImportKind, file: Blob, q: { fileName: string; mode?: 'PREVIEW' | 'COMMIT'; partial: boolean }) =>
    (
      await tc().post(`/admin/imports/${enc(kind)}`, file, {
        schema: importJobSchema,
        query: clean({ fileName: q.fileName, mode: q.mode ?? 'PREVIEW', partial: String(q.partial) }),
        headers: { 'Content-Type': /\.xlsx$/i.test(q.fileName) ? XLSX_TYPE : 'text/csv' },
      })
    ).data,
  list: (q: { kind?: ImportKind; page?: number; pageSize?: number } = {}) => paged('/admin/imports', importJobSchema, q),
  get: (id: string) => get(`/admin/imports/${enc(id)}`, importJobSchema),
  /** Cursor rows: `cursor` = the last row number seen. */
  rows: async (id: string, q: { status?: string; cursor?: number; limit?: number } = {}) => {
    const res = await tc().get(`/admin/imports/${enc(id)}/rows`, { schema: z.array(importRowSchema), query: clean({ limit: 100, ...q }) });
    return { rows: res.data, nextCursor: res.pagination?.nextCursor ? Number(res.pagination.nextCursor) : null, hasMore: Boolean(res.pagination?.hasMore) };
  },
  commit: (id: string, body: { partial?: boolean } = {}) => post(`/admin/imports/${enc(id)}/commit`, body, importJobSchema),
  cancel: (id: string) => post(`/admin/imports/${enc(id)}/cancel`, {}, importJobSchema),
  errorReport: (id: string) => download(`/admin/imports/${enc(id)}/errors.csv`),
};

/* ---------------- §2 people ---------------- */
export interface EmployeeQuery {
  search?: string;
  status?: string;
  departmentCode?: string;
  designationCode?: string;
  gradeCode?: string;
  teamId?: string;
  territoryNodeId?: string;
  roleId?: string;
  correctionOpen?: 'true';
  page?: number;
  pageSize?: number;
}
/** §11.2 profile fields (master codes; null clears on update). */
export type EmployeeProfileInput = {
  departmentCode?: string | null;
  designationCode?: string | null;
  gradeCode?: string | null;
  employmentTypeCode?: string | null;
  joiningDate?: string | null;
};
/** §11.2 EmployeeCreateRequest. */
export type EmployeeCreate = {
  employeeCode?: string | null;
  name: string;
  mobile: string;
  email?: string | null;
  roleKeys: string[];
  profile?: EmployeeProfileInput;
  placement?: { nodeId: string; roleId?: string | null; effectiveFrom?: string };
  territories?: { primaryNodeId: string | null; additionalNodeIds: string[] };
  teamId?: string;
  calendarId?: string;
  customData?: Record<string, unknown>;
  reason?: string;
};
/** §11.2 EmployeeUpdateRequest (mobile, status and roles stay on the user endpoints). */
export type EmployeeUpdate = { name?: string; email?: string | null; profile?: EmployeeProfileInput | null; customData?: Record<string, unknown> } & Write;
export type Reassignment = Record<string, { option: ReassignOption; targetUserId?: string | null; targetNodeId?: string | null }>;
export const employeesApi = {
  list: (q: EmployeeQuery = {}) => paged('/admin/employees', employeeRowSchema, q),
  nextCode: () => get('/admin/employees/next-code', z.object({ employeeCode: z.string().nullable() }).loose()),
  get: (id: string) => get(`/admin/employees/${enc(id)}`, employeeDetailSchema),
  create: (body: EmployeeCreate) => post('/admin/employees', body, employeeDetailSchema),
  update: (id: string, body: EmployeeUpdate) => patch(`/admin/employees/${enc(id)}`, body, employeeDetailSchema),
  territories: (id: string, history = true) => get(`/admin/employees/${enc(id)}/territories`, employeeTerritoriesViewSchema, { history: history ? 'true' : undefined }),
  setTerritories: (id: string, body: { primaryNodeId: string | null; additionalNodeIds: string[]; effectiveFrom?: string; reason: string }) => put(`/admin/employees/${enc(id)}/territories`, body, employeeTerritoriesViewSchema),
  resolveCorrection: (id: string, body: { resolution: string; reason: string }) => post(`/admin/employees/${enc(id)}/correction/resolve`, body, profileCorrectionSchema),
  // Module 3 (transfer / exit wizards) — §11 not published yet; shapes from §0–§10.
  transferPreview: (id: string, body: { toNodeId: string; effectiveFrom: string }) => post(`/admin/employees/${enc(id)}/transfer/preview`, body, dependentsPreviewSchema),
  transfer: (id: string, body: { toNodeId: string; effectiveFrom: string; reassign: Reassignment; reason: string }) => post(`/admin/employees/${enc(id)}/transfer`, body, lifecycleResultSchema),
  exitPreview: (id: string, body: { effectiveDate: string }) => post(`/admin/employees/${enc(id)}/exit/preview`, body, dependentsPreviewSchema),
  exit: (id: string, body: { effectiveDate: string; exitReasonCode?: string | null; reassign: Reassignment; reason: string }) => post(`/admin/employees/${enc(id)}/exit`, body, lifecycleResultSchema),
};

export const teamsApi = {
  list: (q: { search?: string; active?: 'true' | 'false' } = {}) => get('/admin/teams', z.array(teamSchema), q),
  get: (id: string) => get(`/admin/teams/${enc(id)}`, teamSchema),
  create: (body: { code: string; name: string; labels?: Record<string, string>; leadUserId?: string | null; territoryNodeId?: string | null; reason: string }) => post('/admin/teams', body, teamSchema),
  update: (id: string, body: { name?: string; labels?: Record<string, string>; leadUserId?: string | null; territoryNodeId?: string | null; active?: boolean } & Write) => patch(`/admin/teams/${enc(id)}`, body, teamSchema),
  members: (id: string, q: { history?: boolean } = {}) => get(`/admin/teams/${enc(id)}/members`, z.array(teamMemberSchema), { history: q.history ? 'true' : undefined }),
  changeMembers: (id: string, body: { add?: { userId: string; isPrimary?: boolean }[]; remove?: string[]; effectiveFrom?: string; reason: string }) => post(`/admin/teams/${enc(id)}/members`, body, z.object({ teamId: z.string(), added: z.number(), removed: z.number() }).loose()),
};

/* ---------------- §3 territory ---------------- */
export const territoryApi = {
  /** Children of `parentId` (roots when omitted) of the TERRITORY tree with their boundaries. */
  nodes: (q: { parentId?: string | null } = {}) => get('/admin/territories/nodes', z.array(territoryNodeSchema), { parentId: q.parentId ?? undefined }),
  setBoundary: (nodeId: string, body: { boundary: Geometry | null } & Write) => put(`/admin/territories/nodes/${enc(nodeId)}/boundary`, body, territoryNodeSchema),
  /** Server validation of a drawn / imported shape (closed rings, no self-intersection, vertex limit). */
  validate: (body: { format: 'GEOJSON' | 'KML'; content: string }) => post('/admin/territories/boundary/validate', body, boundaryCheckSchema),
};
export type GeofenceInput = { name: string; kind: 'CIRCLE' | 'POLYGON'; center?: { lat: number; lng: number } | null; radiusM?: number | null; polygon?: Geometry | null; nodeId?: string | null; customerId?: string | null; active?: boolean };
export const geofencesApi = {
  list: (q: { nodeId?: string; customerId?: string } = {}) => get('/admin/geofences', z.array(geofenceSchema), q),
  create: (body: GeofenceInput & { reason: string }) => post('/admin/geofences', body, geofenceSchema),
  update: (id: string, body: Partial<GeofenceInput> & Write) => patch(`/admin/geofences/${enc(id)}`, body, geofenceSchema),
  remove: (id: string, body: Write) => del(`/admin/geofences/${enc(id)}`, body, ok),
};

/* ---------------- §4 customers ---------------- */
export interface CustomerQuery {
  q?: string;
  status?: string;
  verificationStatus?: string;
  customerClass?: string;
  categoryCode?: string;
  territoryNodeId?: string;
  assignedUserId?: string;
  page?: number;
  pageSize?: number;
}
export type CustomerInput = {
  code?: string | null;
  name: string;
  typeCode?: string | null;
  categoryCode?: string | null;
  customerClass?: string | null;
  priorityCode?: string | null;
  visitFrequency?: string | null;
  visitEveryDays?: number | null;
  parentCustomerId?: string | null;
  territoryNodeId?: string | null;
  assignedUserId?: string | null;
  phone?: string | null;
  email?: string | null;
  taxId?: string | null;
  address?: Partial<Address>;
  lat?: number | null;
  lng?: number | null;
  locationAccuracyM?: number | null;
  contacts?: Contact[];
  customData?: Record<string, unknown>;
  /** After a 409 DUPLICATE_SUSPECTED: create anyway with a reason from the `duplicate_override_reason` master. */
  duplicateOverride?: { reason: string; remark?: string | null } | null;
};
export type ReassignBody = { customerIds: string[]; assignedUserId?: string | null; territoryNodeId?: string | null };
export const customersApi = {
  list: (q: CustomerQuery = {}) => paged('/admin/customers', customerRowSchema, q),
  get: (id: string) => get(`/admin/customers/${enc(id)}`, customerDetailSchema),
  view360: (id: string) => get(`/admin/customers/${enc(id)}/360`, customer360Schema),
  create: (body: CustomerInput & { operationId?: string }) => post('/admin/customers', body, customerDetailSchema),
  update: (id: string, body: Partial<CustomerInput> & Write) => patch(`/admin/customers/${enc(id)}`, body, customerDetailSchema),
  deactivatePreview: (id: string) => post(`/admin/customers/${enc(id)}/deactivate/preview`, {}, impactSchema),
  deactivate: (id: string, body: Write) => post(`/admin/customers/${enc(id)}/deactivate`, body, customerDetailSchema),
  activate: (id: string, body: Write) => post(`/admin/customers/${enc(id)}/activate`, body, customerDetailSchema),
  verify: (id: string, body: { decision: 'APPROVE' | 'REJECT'; comment?: string | null; reasonCode?: string | null }) => post(`/admin/customers/${enc(id)}/verify`, body, customerDetailSchema),
  duplicates: (q: { status?: string; page?: number; pageSize?: number } = {}) => paged('/admin/customers/duplicates', duplicateReviewSchema, q),
  resolveDuplicate: (id: string, body: { resolution: 'NOT_DUPLICATE' | 'DEACTIVATE'; deactivateCustomerId?: string | null; reason: string }) => post(`/admin/customers/duplicates/${enc(id)}/resolve`, body, duplicateReviewSchema),
  reassignPreview: (body: ReassignBody) => post('/admin/customers/reassign/preview', body, impactSchema),
  reassign: (body: ReassignBody & { reason: string }) => post('/admin/customers/reassign', body, bulkResultSchema),
  exportCsv: (q: Omit<CustomerQuery, 'page' | 'pageSize'>) => download('/admin/customers/export.csv', q),
};

/* ---------------- §5 beats ---------------- */
export type BeatInput = { code: string; name: string; territoryNodeId?: string | null; preferredDays: Weekday[]; frequencyCode?: string | null; priorityCode?: string | null; active?: boolean };
/** A beat change described for its impact preview (the same body as the write). */
export type BeatChange =
  | { op: 'UPDATE'; patch: Partial<BeatInput> }
  | { op: 'SEQUENCE'; customerIds: string[] }
  | { op: 'ASSIGN'; kind: 'USER' | 'TEAM'; targetId: string; effectiveFrom: string }
  | { op: 'UNASSIGN'; assignmentId: string; effectiveTo: string };
export interface BeatQuery {
  q?: string;
  active?: string;
  territoryNodeId?: string;
  assigneeId?: string;
  page?: number;
  pageSize?: number;
}
export const beatsApi = {
  list: (q: BeatQuery = {}) => paged('/admin/beats', beatRowSchema, q),
  get: (id: string) => get(`/admin/beats/${enc(id)}`, beatDetailSchema),
  create: (body: BeatInput & { customerIds?: string[]; reason: string }) => post('/admin/beats', body, beatDetailSchema),
  impact: (id: string, change: BeatChange) => post(`/admin/beats/${enc(id)}/impact`, change, impactSchema),
  update: (id: string, body: Partial<BeatInput> & Write & { confirmImpact: boolean }) => patch(`/admin/beats/${enc(id)}`, body, beatDetailSchema),
  setCustomers: (id: string, body: { customerIds: string[]; confirmImpact: boolean } & Write) => put(`/admin/beats/${enc(id)}/customers`, body, beatDetailSchema),
  assign: (id: string, body: { kind: 'USER' | 'TEAM'; targetId: string; effectiveFrom: string; confirmImpact: boolean } & Write) => post(`/admin/beats/${enc(id)}/assignments`, body, beatDetailSchema),
  unassign: (id: string, assignmentId: string, body: { effectiveTo: string; confirmImpact: boolean } & Write) => post(`/admin/beats/${enc(id)}/assignments/${enc(assignmentId)}/end`, body, beatDetailSchema),
};
