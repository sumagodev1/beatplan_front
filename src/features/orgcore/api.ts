/**
 * Typed Phase 7 API adapter (PHASE7_CONTRACT §1–§5; §11 wins where it differs): organization settings, calendars and
 * holidays, the shared import framework, employees with transfer / exit, teams, territory boundaries and geofences,
 * customers (duplicates, verification, reassignment, Customer 360) and beats with impact previews. Every response is
 * validated with ./schemas; in VITE_API_MODE=mock the in-browser mock (./mock) answers with the same shapes.
 */
import { z, type ZodType } from 'zod';
import type { DownloadResult, QueryValue } from '@/api';
import { newIdempotencyKey } from '@/api/http';
import { tenantAuth } from '@/auth';
import { toPage, type PageResult } from '@/features/platform/api';
import {
  beatHistoryEntrySchema,
  beatImpactSchema,
  boundaryHistoryEntrySchema,
  boundaryImportResultSchema,
  boundarySaveResultSchema,
  bulkResultSchema,
  customerHistoryEntrySchema,
  duplicateCheckResultSchema,
  employeeAsOfSchema,
  employeeDependentsSchema,
  employeeHistoryEntrySchema,
  employeeMoveResultSchema,
  locateResultSchema,
  orgProfileSchema,
  reassignPreviewSchema,
  territoryBoundarySchema,
  territoryBoundaryListItemSchema,
  customerImpactSchema,
  customerStatusResultSchema,
  customerNoteSchema,
  roleHistoryEntrySchema,
  orgModulesSchema,
  orgModuleSchema,
  orgNextCodesSchema,
  customerVerificationStateSchema,
  boundaryDeletedSchema,
  calendarSchema,
  employeeCalendarSchema,
  importTemplateSchema,
  shiftSchema,
  customer360Schema,
  customerDetailSchema,
  customerRowSchema,
  duplicateReviewSchema,
  employeeDetailSchema,
  employeeRowSchema,
  employeeTerritoriesViewSchema,
  profileCorrectionSchema,
  geofenceSchema,
  holidaySchema,
  importJobSchema,
  importRowSchema,
  orgSettingsSchema,
  teamMemberSchema,
  teamSchema,
  beatDetailSchema,
  beatRowSchema,
  type ContactInput,
  type CustomerRow,
  type Geometry,
  type ReassignMode,
  type Labels,
  type Weekday,
  type OrgSettings,
  type WeeklyOff,
} from './schemas';
import type { ImportKind } from './perms';

const enc = encodeURIComponent;
const tc = () => tenantAuth.client;
const clean = (q: object) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Record<string, QueryValue>;
const get = async <T>(path: string, schema: ZodType<T>, query?: object): Promise<T> => (await tc().get(path, { schema, query: query ? clean(query) : undefined })).data;
const post = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().post(path, body, { schema })).data;
const patch = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().patch(path, body, { schema })).data;
const put = async <T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> => (await tc().put(path, body, { schema })).data;
/** A write the server de-duplicates by `Idempotency-Key` (one key per user attempt: `useAttemptKey`). */
const postIdem = async <T>(path: string, body: unknown, schema: ZodType<T>, key: string = newIdempotencyKey()): Promise<T> => (await tc().post(path, body, { schema, headers: { 'Idempotency-Key': key } })).data;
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
  customerCode?: Partial<Pick<OrgSettings['customerCode'], 'enabled' | 'pattern' | 'prefix' | 'reset'>>;
  beatCode?: Partial<Pick<OrgSettings['beatCode'], 'enabled' | 'pattern' | 'prefix' | 'reset'>>;
  geo?: { maxVertices?: number };
}
export const orgSettingsApi = {
  get: () => get('/admin/org-settings', orgSettingsSchema),
  update: (body: OrgSettingsPatch & Write) => patch('/admin/org-settings', body, orgSettingsSchema),
  /** §11.9.7 the codes the next employee / customer / beat would get (preview only; null when numbering is off). */
  nextCodes: () => get('/admin/org-settings/next-codes', orgNextCodesSchema),
};

/** §11.9.2 organization module switches and per-module settings (`org.module.manage`; settings also `org.policy.manage`). */
export type OrgModulePatch = { enabled?: boolean; settings?: Record<string, Record<string, unknown>>; version: number; policyVersion?: number; reason: string };
export const modulesApi = {
  list: () => get('/admin/modules', orgModulesSchema),
  update: (key: string, body: OrgModulePatch) => patch(`/admin/modules/${enc(key)}`, body, orgModuleSchema),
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
/** §11.3 one dependent group's hand-over (`toUserId` only with REASSIGN). */
export type Reassignment = { group: string; mode: ReassignMode; toUserId?: string | null };
/** §11.3 EmployeeTransferRequest. */
export type EmployeeTransfer = {
  effectiveFrom?: string;
  reporting?: { toNodeId: string; roleId?: string | null };
  territories?: { primaryNodeId: string | null; additionalNodeIds: string[] };
  teamId?: string | null;
  calendarId?: string | null;
  reassignments: Reassignment[];
  reason: string;
};
/** §11.3 EmployeeExitRequest. */
export type EmployeeExit = {
  kind: 'DEACTIVATE' | 'EXIT';
  lastWorkingDay?: string;
  reassignments: Reassignment[];
  revokeDevices?: boolean;
  wipe?: boolean;
  exitReasonCode?: string;
  reason: string;
};
export const employeesApi = {
  list: (q: EmployeeQuery = {}) => paged('/admin/employees', employeeRowSchema, q),
  nextCode: () => get('/admin/employees/next-code', z.object({ employeeCode: z.string().nullable() }).loose()),
  get: (id: string) => get(`/admin/employees/${enc(id)}`, employeeDetailSchema),
  create: (body: EmployeeCreate) => post('/admin/employees', body, employeeDetailSchema),
  update: (id: string, body: EmployeeUpdate) => patch(`/admin/employees/${enc(id)}`, body, employeeDetailSchema),
  territories: (id: string, history = true) => get(`/admin/employees/${enc(id)}/territories`, employeeTerritoriesViewSchema, { history: history ? 'true' : undefined }),
  setTerritories: (id: string, body: { primaryNodeId: string | null; additionalNodeIds: string[]; effectiveFrom?: string; reason: string }) => put(`/admin/employees/${enc(id)}/territories`, body, employeeTerritoriesViewSchema),
  resolveCorrection: (id: string, body: { resolution: string; reason: string }) => post(`/admin/employees/${enc(id)}/correction/resolve`, body, profileCorrectionSchema),
  // §11.3 transfer / deactivate / exit wizards, history, past-date reads.
  dependents: (id: string, effectiveFrom?: string) => get(`/admin/employees/${enc(id)}/dependents`, employeeDependentsSchema, { effectiveFrom }),
  /** Runs the commit in a rolled-back savepoint: nothing is saved, the errors are the commit's. */
  transferPreview: (id: string, body: EmployeeTransfer) => post(`/admin/employees/${enc(id)}/transfer/preview`, body, employeeMoveResultSchema),
  transfer: (id: string, body: EmployeeTransfer, idempotencyKey?: string) => postIdem(`/admin/employees/${enc(id)}/transfer`, body, employeeMoveResultSchema, idempotencyKey),
  exitPreview: (id: string, body: EmployeeExit) => post(`/admin/employees/${enc(id)}/exit/preview`, body, employeeMoveResultSchema),
  exit: (id: string, body: EmployeeExit, idempotencyKey?: string) => postIdem(`/admin/employees/${enc(id)}/exit`, body, employeeMoveResultSchema, idempotencyKey),
  history: (id: string) => get(`/admin/employees/${enc(id)}/history`, z.array(employeeHistoryEntrySchema)),
  asOf: (id: string, date: string) => get(`/admin/employees/${enc(id)}/as-of`, employeeAsOfSchema, { date }),
  /** §11.9.1 every held period of a role, newest first. */
  roleHistory: (id: string) => get(`/admin/employees/${enc(id)}/role-history`, z.array(roleHistoryEntrySchema)),
};

export const teamsApi = {
  list: (q: { search?: string; active?: 'true' | 'false' } = {}) => get('/admin/teams', z.array(teamSchema), q),
  get: (id: string) => get(`/admin/teams/${enc(id)}`, teamSchema),
  create: (body: { code: string; name: string; labels?: Record<string, string>; leadUserId?: string | null; territoryNodeId?: string | null; reason: string }) => post('/admin/teams', body, teamSchema),
  update: (id: string, body: { name?: string; labels?: Record<string, string>; leadUserId?: string | null; territoryNodeId?: string | null; active?: boolean } & Write) => patch(`/admin/teams/${enc(id)}`, body, teamSchema),
  members: (id: string, q: { history?: boolean } = {}) => get(`/admin/teams/${enc(id)}/members`, z.array(teamMemberSchema), { history: q.history ? 'true' : undefined }),
  changeMembers: (id: string, body: { add?: { userId: string; isPrimary?: boolean }[]; remove?: string[]; effectiveFrom?: string; reason: string }) => post(`/admin/teams/${enc(id)}/members`, body, z.object({ teamId: z.string(), added: z.number(), removed: z.number() }).loose()),
};

/* ---------------- §11.4 territory boundaries, geofences, organization profile ---------------- */
/** Boundary write: a geometry (GEOJSON / DRAWN) or KML text (one Placemark); `version` = the current one (omit when none). */
export type BoundaryPut = { format: 'GEOJSON' | 'KML' | 'DRAWN'; geometry?: Geometry; kml?: string; version?: number; reason: string };
export const territoryApi = {
  /** Boundaries of the TERRITORY tree in the caller's node scope (below `rootNodeId`, inside `bbox`), sorted by node code. */
  /**
   * §11.8.3 paged (max 500 a page); `geometry` is null unless asked for. Code review M5: follows `hasMore` up to
   * `maxPages` and keeps only `nodeIds` (the nodes actually drawn) so a deep subtree does not stay in memory; `capped`
   * = pages were left unread (the screen says some shapes may be missing). The API has no children-only filter yet
   * (GAPS: depth / nodeIds filter).
   */
  boundaries: async (q: { rootNodeId?: string; bbox?: [number, number, number, number]; geometry?: 'full' | 'none'; nodeIds?: ReadonlySet<string>; maxPages?: number } = {}) => {
    if (q.nodeIds && q.nodeIds.size === 0) return { rows: [], capped: false };
    const maxPages = q.maxPages ?? 4;
    const rows: z.infer<typeof territoryBoundaryListItemSchema>[] = [];
    for (let page = 1; ; page++) {
      const query = { rootNodeId: q.rootNodeId, bbox: q.bbox?.join(','), geometry: q.geometry ?? 'full', page, pageSize: 500 };
      const res = await paged('/admin/territories/boundaries', territoryBoundaryListItemSchema, query);
      rows.push(...(q.nodeIds ? res.rows.filter((r) => q.nodeIds!.has(r.nodeId)) : res.rows));
      if (!res.hasMore || (q.nodeIds && q.nodeIds.size > 0 && rows.length >= q.nodeIds.size)) return { rows, capped: false };
      if (page >= maxPages) return { rows, capped: true };
    }
  },
  boundary: (nodeId: string) => get(`/admin/territories/${enc(nodeId)}/boundary`, territoryBoundarySchema.nullable()),
  setBoundary: (nodeId: string, body: BoundaryPut) => put(`/admin/territories/${enc(nodeId)}/boundary`, body, boundarySaveResultSchema),
  removeBoundary: (nodeId: string, body: Write) => del(`/admin/territories/${enc(nodeId)}/boundary`, body, boundaryDeletedSchema),
  history: (nodeId: string) => get(`/admin/territories/${enc(nodeId)}/boundary/history`, z.array(boundaryHistoryEntrySchema)),
  /** Many boundaries from one file (≤ 500 features), matched to nodes by `code` (default) or name; `dryRun` validates only. */
  importBoundaries: (body: { format: 'GEOJSON' | 'KML'; content: string | object; matchBy?: 'code' | 'name'; dryRun: boolean; reason: string }) =>
    post('/admin/territories/boundaries/import', body, boundaryImportResultSchema),
  /** Territory nodes (deepest first) and active geofences containing a point. */
  locate: (lat: number, lng: number) => get('/admin/territories/locate', locateResultSchema, { lat, lng }),
};
export type GeofenceInput = {
  name: string;
  shape: 'CIRCLE' | 'POLYGON';
  centerLat?: number;
  centerLng?: number;
  radiusM?: number;
  geometry?: Geometry;
  customerId?: string | null;
  territoryNodeId?: string | null;
  active?: boolean;
};
export const geofencesApi = {
  list: (q: { search?: string; customerId?: string; territoryNodeId?: string; active?: 'true' | 'false'; page?: number; pageSize?: number } = {}) => paged('/admin/geofences', geofenceSchema, q),
  get: (id: string) => get(`/admin/geofences/${enc(id)}`, geofenceSchema),
  create: (body: GeofenceInput & { code: string; reason: string }) => post('/admin/geofences', body, geofenceSchema),
  update: (id: string, body: Partial<GeofenceInput> & Write) => patch(`/admin/geofences/${enc(id)}`, body, geofenceSchema),
  remove: (id: string, body: Write) => del(`/admin/geofences/${enc(id)}`, body, deleted),
};
/** §11.4 OrgProfileUpdateRequest (null clears; industry, timezone, default language and branding are not editable here). */
export type OrgProfilePatch = {
  name?: string;
  legalName?: string | null;
  address?: string | null;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  taxId?: string | null;
  website?: string | null;
};
export const orgProfileApi = {
  get: () => get('/admin/org-profile', orgProfileSchema),
  update: (body: OrgProfilePatch & Write) => patch('/admin/org-profile', body, orgProfileSchema),
};

/* ---------------- §11.5 customers ---------------- */
export interface CustomerQuery {
  q?: string;
  status?: string;
  /** A workflow state code, or `NONE` (verification not required). */
  verificationStatus?: string;
  type?: string;
  category?: string;
  customerClass?: string;
  priority?: string;
  territoryNodeId?: string;
  assignedUserId?: string;
  unassigned?: 'true';
  beatId?: string;
  sort?: 'name' | 'code' | 'updatedAt';
  page?: number;
  pageSize?: number;
}
/** §11.5 writeable customer fields (flat address; null clears on update). */
export type CustomerInput = {
  code?: string | null;
  name: string;
  type?: string | null;
  category?: string | null;
  customerClass?: string | null;
  priority?: string | null;
  visitFrequency?: string | null;
  visitEveryDays?: number | null;
  parentCustomerId?: string | null;
  territoryNodeId?: string | null;
  assignedUserId?: string | null;
  phone?: string | null;
  email?: string | null;
  taxId?: string | null;
  address?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  district?: string | null;
  state?: string | null;
  pinCode?: string | null;
  lat?: number | null;
  lng?: number | null;
  locationAccuracyM?: number | null;
  locationCapturedAt?: string | null;
  contacts?: ContactInput[];
  customData?: Record<string, unknown>;
  /** After a 409 DUPLICATE_SUSPECTED: save anyway with a `duplicate_override_reason` code (one review row per candidate). */
  duplicateOverride?: { reason: string; remark?: string | null; candidateIds?: string[] };
};
export type ReassignBody = { customerIds: string[]; assignedUserId?: string | null; territoryNodeId?: string | null };
export const customersApi = {
  list: (q: CustomerQuery = {}) => paged('/admin/customers', customerRowSchema, q),
  get: (id: string) => get(`/admin/customers/${enc(id)}`, customerDetailSchema),
  view360: (id: string) => get(`/admin/customers/${enc(id)}/360`, customer360Schema),
  history: (id: string) => get(`/admin/customers/${enc(id)}/history`, z.array(customerHistoryEntrySchema)),
  create: (body: CustomerInput & { reason?: string }, idempotencyKey?: string) => postIdem('/admin/customers', body, customerDetailSchema, idempotencyKey),
  update: (id: string, body: Partial<CustomerInput> & Write) => patch(`/admin/customers/${enc(id)}`, body, customerDetailSchema),
  deactivatePreview: (id: string) => post(`/admin/customers/${enc(id)}/deactivate/preview`, {}, customerImpactSchema),
  /** `status` = a customer_status code (default: the first inactive / active one). */
  /** §11.9.5: the answer carries `effects` (visits cancelled / kept, beats updated). */
  deactivate: (id: string, body: Write & { status?: string }) => post(`/admin/customers/${enc(id)}/deactivate`, body, customerStatusResultSchema),
  activate: (id: string, body: Write & { status?: string }) => post(`/admin/customers/${enc(id)}/activate`, body, customerStatusResultSchema),
  /** §11.9.6 append-only notes, newest first. */
  notes: (id: string) => get(`/admin/customers/${enc(id)}/notes`, z.array(customerNoteSchema)),
  addNote: (id: string, text: string) => post(`/admin/customers/${enc(id)}/notes`, { text }, customerNoteSchema),
  verify: (id: string, body: { decision: 'APPROVE' | 'REJECT'; reasonCode?: string | null; comment?: string | null; version?: number }) => post(`/admin/customers/${enc(id)}/verify`, body, customerDetailSchema),
  checkDuplicates: (body: { id?: string; name: string; phone?: string | null; taxId?: string | null; code?: string | null; lat?: number | null; lng?: number | null }) =>
    post('/admin/customers/duplicates/check', body, duplicateCheckResultSchema),
  duplicates: (q: { status?: 'OPEN' | 'NOT_DUPLICATE' | 'RESOLVED' | 'ALL'; customerId?: string; page?: number; pageSize?: number } = {}) => paged('/admin/customers/duplicates', duplicateReviewSchema, q),
  resolveDuplicate: (id: string, body: { resolution: 'NOT_DUPLICATE' | 'DEACTIVATE'; deactivateCustomerId?: string | null; reason: string }) => post(`/admin/customers/duplicates/${enc(id)}/resolve`, body, duplicateReviewSchema),
  reassignPreview: (body: ReassignBody) => post('/admin/customers/reassign/preview', body, reassignPreviewSchema),
  reassign: (body: ReassignBody & { reason: string }, idempotencyKey?: string) => postIdem('/admin/customers/reassign', body, bulkResultSchema, idempotencyKey),
  export: (q: Omit<CustomerQuery, 'page' | 'pageSize'>, format: 'csv' | 'xlsx' = 'csv') => download('/admin/customers/export', { ...q, format }),
  /** §11.8.4 states of the published customer_verification workflow (the verification filter; empty when none). */
  verificationStates: () => get('/admin/customers/verification-states', z.array(customerVerificationStateSchema)),
};

/* ---------------- §11.6 beats ---------------- */
export type BeatInput = {
  code?: string;
  name: string;
  labels?: Labels;
  description?: string | null;
  territoryNodeId?: string | null;
  preferredDays: Weekday[];
  frequencyCode?: string | null;
  priorityCode?: string | null;
  active?: boolean;
};
/** §11.6 BeatChange: the change described for its impact preview (the same shape as the write). */
export type BeatChange =
  | { op: 'UPDATE'; patch: Partial<BeatInput> }
  | { op: 'SEQUENCE'; customerIds: string[] }
  | { op: 'ASSIGN'; kind: 'USER' | 'TEAM'; targetId: string; effectiveFrom: string; effectiveTo?: string | null }
  | { op: 'UNASSIGN'; assignmentId: string; effectiveTo?: string }
  | { op: 'DEACTIVATE' };
export interface BeatQuery {
  q?: string;
  active?: string;
  territoryNodeId?: string;
  assigneeId?: string;
  customerId?: string;
  page?: number;
  pageSize?: number;
}
type Confirm = { confirmImpact?: boolean };
export const beatsApi = {
  list: (q: BeatQuery = {}) => paged('/admin/beats', beatRowSchema, q),
  get: (id: string) => get(`/admin/beats/${enc(id)}`, beatDetailSchema),
  history: (id: string) => get(`/admin/beats/${enc(id)}/history`, z.array(beatHistoryEntrySchema)),
  /** Empty code → generated (BEAT-0001…). */
  create: (body: BeatInput & { customerIds?: string[]; reason?: string }, idempotencyKey?: string) => postIdem('/admin/beats', body, beatDetailSchema, idempotencyKey),
  impact: (id: string, change: BeatChange) => post(`/admin/beats/${enc(id)}/impact`, change, beatImpactSchema),
  update: (id: string, body: Partial<BeatInput> & Write & Confirm) => patch(`/admin/beats/${enc(id)}`, body, beatDetailSchema),
  setCustomers: (id: string, body: { customerIds: string[] } & Write & Confirm) => put(`/admin/beats/${enc(id)}/customers`, body, beatDetailSchema),
  assign: (id: string, body: { kind: 'USER' | 'TEAM'; targetId: string; effectiveFrom: string; effectiveTo?: string | null } & Write & Confirm, idempotencyKey?: string) =>
    postIdem(`/admin/beats/${enc(id)}/assignments`, body, beatDetailSchema, idempotencyKey),
  /** Default `effectiveTo` = today; an assignment that has not started is cancelled. */
  unassign: (id: string, assignmentId: string, body: { effectiveTo?: string } & Write & Confirm) => post(`/admin/beats/${enc(id)}/assignments/${enc(assignmentId)}/end`, body, beatDetailSchema),
};

/** Up to `limit` customers matching `q` in any of the active status codes (one server-filtered request per code). */
export async function searchActiveCustomers(codes: readonly string[], q: { q: string; territoryNodeId?: string }, limit: number): Promise<CustomerRow[]> {
  const lists = await Promise.all((codes.length ? codes : [undefined]).map((status) => customersApi.list({ ...q, status, pageSize: limit })));
  const byId = new Map<string, CustomerRow>();
  for (const l of lists) for (const c of l.rows) byId.set(c.id, c);
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
}
