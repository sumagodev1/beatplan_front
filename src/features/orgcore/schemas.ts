/**
 * Response shapes of the Phase 7 API (PHASE7_CONTRACT §1–§5; §11 wins where it differs). Objects are `loose()` and
 * optional fields `nullish()` so additive server fields never break the screens; the in-browser mock (./mock) answers
 * with exactly these shapes.
 */
import { z } from 'zod';

const n = z.number();
const s = z.string();
const id = s;
const date = s; // YYYY-MM-DD
const opt = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? null);

export const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type Weekday = (typeof WEEKDAYS)[number];
/** ISO weekday numbers (1 = Monday … 7 = Sunday) — the §11.1 wire format for settings and calendars. */
export const ISO_DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const isoToWeekday = (d: number): Weekday => WEEKDAYS[(d - 1 + 7) % 7];
export const weekdayToIso = (d: Weekday): number => WEEKDAYS.indexOf(d) + 1;

export const labelsSchema = z.object({ en: s.optional(), hi: s.optional(), mr: s.optional() }).loose();
export type Labels = z.infer<typeof labelsSchema>;
const labels = labelsSchema.nullish().transform((v) => v ?? {});

/* ---------------- §1 / §11.1 organization setup ---------------- */
export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY', 'DD MMM YYYY'] as const;
export const TIME_FORMATS = ['HH:mm', 'hh:mm A'] as const;
export const SAME_DAY = ['ALLOWED', 'APPROVAL', 'BLOCKED'] as const;
export const ID_RESETS = ['NEVER', 'YEARLY', 'MONTHLY'] as const;
export const orgSettingsSchema = z
  .object({
    timezone: s,
    languages: z.array(s),
    defaultLanguage: s,
    currency: s,
    dateFormat: s,
    timeFormat: s,
    distanceUnit: z.enum(['KM', 'MI']),
    weekStart: n,
    workingDays: z.array(n),
    privacyText: labels,
    planning: z.object({ daysAhead: n, lockTime: s, sameDayChange: z.enum(SAME_DAY) }).loose(),
    employeeId: z.object({ enabled: z.boolean(), pattern: s, prefix: opt(s), reset: z.enum(ID_RESETS) }).loose(),
    geo: z.object({ maxVertices: n }).loose(),
    version: n,
    updatedAt: opt(s),
  })
  .loose();
export type OrgSettings = z.infer<typeof orgSettingsSchema>;

export const shiftSchema = z
  .object({
    id,
    calendarId: s,
    code: s,
    name: s,
    labels,
    startTime: s,
    endTime: s,
    graceMinutes: n,
    breakMinutes: n,
    isDefault: z.boolean(),
    active: z.boolean(),
    version: n,
  })
  .loose();
export type Shift = z.infer<typeof shiftSchema>;
/** `weeks` empty = every week; [2, 4] = the 2nd and 4th week of the month (alternate-week patterns). */
export const weeklyOffSchema = z.object({ weekday: n, weeks: z.array(n), halfDay: z.boolean() }).loose();
export type WeeklyOff = z.infer<typeof weeklyOffSchema>;
export const calendarSchema = z
  .object({
    id,
    code: s,
    name: s,
    labels,
    isDefault: z.boolean(),
    active: z.boolean(),
    version: n,
    shifts: z.array(shiftSchema),
    weeklyOffs: z.array(weeklyOffSchema),
    employeeOverrides: n.nullish().transform((v) => v ?? 0),
    updatedAt: opt(s),
  })
  .loose();
export type Calendar = z.infer<typeof calendarSchema>;

export const holidaySchema = z
  .object({
    id,
    calendarId: opt(s),
    territoryNodeId: opt(s),
    territoryNodeName: opt(s),
    date,
    name: s,
    labels,
    typeCode: s,
    optional: z.boolean(),
    version: n,
  })
  .loose();
export type Holiday = z.infer<typeof holidaySchema>;

export const employeeCalendarSchema = z
  .object({
    userId: s,
    current: opt(z.object({ calendarId: s, code: s, name: s, source: z.enum(['OVERRIDE', 'DEFAULT']) }).loose()),
    history: z.array(z.object({ id, calendarId: s, calendarCode: s, calendarName: s, effectiveFrom: date, effectiveTo: opt(date) }).loose()),
  })
  .loose();
export type EmployeeCalendar = z.infer<typeof employeeCalendarSchema>;

/* ---------------- shared import framework (§11.1) ---------------- */
export const IMPORT_STATUSES = ['QUEUED', 'VALIDATING', 'PREVIEW_READY', 'IMPORTING', 'DONE', 'FAILED', 'CANCELLED'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
export const IMPORT_ROW_STATUSES = ['PENDING', 'VALID', 'INVALID', 'CREATED', 'UPDATED', 'UNCHANGED', 'FAILED'] as const;
export const importColumnSchema = z.object({ key: s, required: z.boolean(), labels, format: opt(s), example: s }).loose();
export type ImportColumn = z.infer<typeof importColumnSchema>;
export const importTemplateSchema = z.object({ kind: s, version: n, columns: z.array(importColumnSchema), keyColumn: s, maxRows: n, permission: s }).loose();
export type ImportTemplate = z.infer<typeof importTemplateSchema>;
export const importJobSchema = z
  .object({
    id,
    kind: s,
    templateVersion: n,
    fileName: s,
    fileHash: s,
    format: z.enum(['CSV', 'XLSX']),
    mode: z.enum(['PREVIEW', 'COMMIT']),
    status: z.enum(IMPORT_STATUSES),
    partial: z.boolean(),
    totalRows: n,
    validRows: n,
    invalidRows: n,
    createdCount: n,
    updatedCount: n,
    unchangedCount: n,
    failedCount: n,
    processedRows: n,
    error: opt(s),
    createdBy: z.object({ id: s, name: s }).loose(),
    createdAt: s,
    startedAt: opt(s),
    validatedAt: opt(s),
    finishedAt: opt(s),
  })
  .loose();
export type ImportJob = z.infer<typeof importJobSchema>;
export const importRowSchema = z
  .object({
    rowNo: n,
    status: z.enum(IMPORT_ROW_STATUSES),
    data: z.record(s, s),
    errors: z.array(z.object({ column: opt(s), code: s, message: s }).loose()),
    rowKey: opt(s),
    entityId: opt(s),
  })
  .loose();
export type ImportRow = z.infer<typeof importRowSchema>;

/* ---------------- §2 people ---------------- */
export const EMPLOYEE_STATUSES = ['ACTIVE', 'INACTIVE', 'LOCKED', 'SUSPENDED', 'EXITED'] as const;
/** §11.2 EmployeeTerritory: a TERRITORY-tree assignment (primary + additional, effective-dated). */
export const employeeTerritorySchema = z
  .object({ assignmentId: s, nodeId: s, code: s, name: s, isPrimary: z.boolean(), effectiveFrom: date, effectiveTo: opt(date), version: n.optional() })
  .loose();
export type EmployeeTerritory = z.infer<typeof employeeTerritorySchema>;
export const employeeTerritoriesViewSchema = z
  .object({ userId: s, current: z.array(employeeTerritorySchema), history: z.array(employeeTerritorySchema).nullish().transform((v) => v ?? []) })
  .loose();
export type EmployeeTerritoriesView = z.infer<typeof employeeTerritoriesViewSchema>;
export const employeeTeamSchema = z
  .object({ membershipId: s, teamId: s, code: s, name: s, isPrimary: z.boolean(), effectiveFrom: date, effectiveTo: opt(date) })
  .loose();
export type EmployeeTeam = z.infer<typeof employeeTeamSchema>;
const refSchema = z.object({ id: s, name: s }).loose();
const nodeRefSchema = z.object({ nodeId: s, code: s, name: s }).loose();
export const profileCorrectionSchema = z
  .object({ fields: z.array(s), note: opt(s), requestedAt: s, status: z.enum(['OPEN', 'RESOLVED']), resolvedAt: opt(s), resolvedBy: opt(s), resolution: opt(s) })
  .loose();
export type ProfileCorrection = z.infer<typeof profileCorrectionSchema>;
/** §11.2 EmployeeRow. */
export const employeeRowSchema = z
  .object({
    id,
    employeeCode: s,
    name: s,
    mobile: opt(s),
    email: opt(s),
    status: s,
    roleKeys: z.array(s).nullish().transform((v) => v ?? []),
    departmentCode: opt(s),
    designationCode: opt(s),
    gradeCode: opt(s),
    employmentTypeCode: opt(s),
    joiningDate: opt(date),
    team: opt(refSchema),
    territory: opt(nodeRefSchema),
    manager: opt(refSchema),
    profileConfirmedAt: opt(s),
    correctionOpen: z.boolean().nullish().transform((v) => v ?? false),
    createdAt: opt(s),
  })
  .loose();
export type EmployeeRow = z.infer<typeof employeeRowSchema>;
const historyRowSchema = z
  .object({ id, at: s, action: s, fromValue: opt(s), toValue: opt(s), effectiveDate: opt(date), reason: opt(s), actorName: opt(s), details: z.record(s, z.unknown()).nullish() })
  .loose();
export type HistoryRow = z.infer<typeof historyRowSchema>;
/** §11.2 EmployeeDetail (status / transfer history arrive with module 3 — empty until then). */
export const employeeDetailSchema = employeeRowSchema
  .extend({
    roles: z.array(z.object({ id: s, key: s, name: s, status: opt(s) }).loose()).nullish().transform((v) => v ?? []),
    channels: z.array(s).nullish().transform((v) => v ?? []),
    customData: z.record(s, z.unknown()).nullish().transform((v) => v ?? {}),
    profile: z.object({ version: n }).loose().nullish(),
    correctionRequest: opt(profileCorrectionSchema),
    territories: z.array(employeeTerritorySchema).nullish().transform((v) => v ?? []),
    teams: z.array(employeeTeamSchema).nullish().transform((v) => v ?? []),
    statusHistory: z.array(historyRowSchema).nullish().transform((v) => v ?? []),
    transferHistory: z.array(historyRowSchema).nullish().transform((v) => v ?? []),
    version: n,
  })
  .loose();
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>;

/** Transfer / exit preview: dependents per group with the reassignment options the server accepts. */
export const REASSIGN_OPTIONS = ['KEEP', 'MOVE_TO_USER', 'MOVE_TO_NODE', 'UNASSIGN', 'END', 'REROUTE'] as const;
export type ReassignOption = (typeof REASSIGN_OPTIONS)[number];
export const dependentsPreviewSchema = z
  .object({
    groups: z.array(
      z
        .object({
          key: s,
          count: n,
          sample: z.array(z.object({ id: s, label: s }).loose()).nullish().transform((v) => v ?? []),
          options: z.array(z.enum(REASSIGN_OPTIONS)),
          defaultOption: z.enum(REASSIGN_OPTIONS),
        })
        .loose(),
    ),
    effectiveDate: opt(date),
  })
  .loose();
export type DependentsPreview = z.infer<typeof dependentsPreviewSchema>;
export const lifecycleResultSchema = z.object({ employee: employeeDetailSchema, moved: z.record(s, n).nullish() }).loose();

/** §11.2 Team / TeamMember. */
export const teamSchema = z
  .object({ id, code: s, name: s, labels: z.record(s, s).nullish(), lead: opt(refSchema), territory: opt(nodeRefSchema), active: z.boolean(), memberCount: n, version: n })
  .loose();
export type Team = z.infer<typeof teamSchema>;
export const teamMemberSchema = z
  .object({ membershipId: s, userId: s, name: s, employeeCode: opt(s), isPrimary: z.boolean(), effectiveFrom: date, effectiveTo: opt(date) })
  .loose();
export type TeamMember = z.infer<typeof teamMemberSchema>;

/* ---------------- §3 territory ---------------- */
/** GeoJSON geometry as stored (Polygon / MultiPolygon, [lng, lat] positions). */
export const geometrySchema = z
  .object({ type: z.enum(['Polygon', 'MultiPolygon']), coordinates: z.array(z.unknown()) })
  .loose();
export type Geometry = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
export const territoryNodeSchema = z
  .object({
    id,
    name: s,
    code: opt(s),
    parentId: opt(s),
    levelName: opt(s),
    status: s,
    hasChildren: z.boolean().nullish().transform((v) => v ?? false),
    boundary: opt(geometrySchema),
    customerCount: n.nullish(),
    version: n,
  })
  .loose();
export type TerritoryNode = z.infer<typeof territoryNodeSchema>;
export const boundaryCheckSchema = z
  .object({
    valid: z.boolean(),
    geometry: opt(geometrySchema),
    vertexCount: n,
    maxVertices: n.nullish(),
    issues: z.array(z.object({ code: s, message: s, path: opt(s) }).loose()),
  })
  .loose();
export type BoundaryCheck = z.infer<typeof boundaryCheckSchema>;
export const geofenceSchema = z
  .object({
    id,
    name: s,
    kind: z.enum(['CIRCLE', 'POLYGON']),
    center: opt(z.object({ lat: n, lng: n })),
    radiusM: opt(n),
    polygon: opt(geometrySchema),
    nodeId: opt(s),
    customerId: opt(s),
    targetName: opt(s),
    active: z.boolean(),
    version: n,
  })
  .loose();
export type Geofence = z.infer<typeof geofenceSchema>;

/* ---------------- §4 customers ---------------- */
export const VERIFICATION_STATUSES = ['NOT_REQUIRED', 'PENDING', 'VERIFIED', 'REJECTED'] as const;
export const customerRowSchema = z
  .object({
    id,
    code: s,
    name: s,
    typeCode: opt(s),
    categoryCode: opt(s),
    customerClass: opt(s),
    priorityCode: opt(s),
    visitFrequency: opt(s),
    visitEveryDays: opt(n),
    territoryNodeId: opt(s),
    territoryName: opt(s),
    assignedUserId: opt(s),
    assignedUserName: opt(s),
    status: z.enum(['ACTIVE', 'INACTIVE']),
    verificationStatus: z.enum(VERIFICATION_STATUSES),
    phone: opt(s),
    email: opt(s),
    taxId: opt(s),
    city: opt(s),
    lat: opt(n),
    lng: opt(n),
    version: n,
    updatedAt: opt(s),
  })
  .loose();
export type CustomerRow = z.infer<typeof customerRowSchema>;
export const contactSchema = z.object({ id: opt(s), name: s, role: opt(s), phone: opt(s), email: opt(s), isPrimary: z.boolean() }).loose();
export type Contact = z.infer<typeof contactSchema>;
export const addressSchema = z
  .object({ line1: opt(s), line2: opt(s), city: opt(s), district: opt(s), state: opt(s), postalCode: opt(s), country: opt(s) })
  .loose();
export type Address = z.infer<typeof addressSchema>;
export const customerDetailSchema = customerRowSchema
  .extend({
    address: addressSchema.nullish().transform((v): Address => v ?? ({} as Address)),
    locationAccuracyM: opt(n),
    locationCapturedAt: opt(s),
    parentCustomerId: opt(s),
    parentName: opt(s),
    contacts: z.array(contactSchema).nullish().transform((v) => v ?? []),
    customData: z.record(s, z.unknown()).nullish().transform((v) => v ?? {}),
    beats: z.array(z.object({ id: s, name: s }).loose()).nullish().transform((v) => v ?? []),
    approvalRequestId: opt(s),
  })
  .loose();
export type CustomerDetail = z.infer<typeof customerDetailSchema>;
export const MATCHED_ON = ['PHONE', 'TAX_ID', 'CODE', 'NAME_NEAR'] as const;
export const duplicateCandidateSchema = z
  .object({ id: s, name: s, code: opt(s), distanceM: opt(n), score: opt(n), matchedOn: z.array(s) })
  .loose();
export type DuplicateCandidate = z.infer<typeof duplicateCandidateSchema>;
export const duplicateReviewSchema = z
  .object({
    id,
    customerId: s,
    customerName: s,
    candidateId: s,
    candidateName: s,
    matchedOn: z.array(s),
    score: opt(n),
    distanceM: opt(n),
    overrideReasonCode: opt(s),
    status: z.enum(['OPEN', 'NOT_DUPLICATE', 'RESOLVED']),
    createdAt: s,
    createdByName: opt(s),
  })
  .loose();
export type DuplicateReview = z.infer<typeof duplicateReviewSchema>;
export const visitLiteSchema = z
  .object({ id, date, status: s, employeeName: opt(s), outcome: opt(s), beatName: opt(s) })
  .loose();
export const customer360Schema = z
  .object({
    customer: customerDetailSchema,
    visits: z.object({ recent: z.array(visitLiteSchema), upcoming: z.array(visitLiteSchema) }).loose(),
    records: z
      .array(z.object({ entityKey: s, id: s, title: s, state: opt(s) }).loose())
      .nullish()
      .transform((v) => v ?? []),
    timeline: z.array(z.object({ id: s, at: s, kind: s, title: s, actorName: opt(s), detail: opt(s) }).loose()),
  })
  .loose();
export type Customer360 = z.infer<typeof customer360Schema>;
export const impactSchema = z
  .object({
    futureVisits: n,
    planItems: n.nullish().transform((v) => v ?? 0),
    beats: n.nullish().transform((v) => v ?? 0),
    customers: n.nullish().transform((v) => v ?? 0),
    affected: z
      .array(z.object({ kind: s, id: s, label: s }).loose())
      .nullish()
      .transform((v) => v ?? []),
  })
  .loose();
export type Impact = z.infer<typeof impactSchema>;
export const bulkResultSchema = z.object({ updated: n, skipped: n.nullish().transform((v) => v ?? 0) }).loose();

/* ---------------- §5 beats ---------------- */
export const beatAssigneeSchema = z
  .object({ id: opt(s), kind: z.enum(['USER', 'TEAM']), targetId: s, name: s, effectiveFrom: date, effectiveTo: opt(date) })
  .loose();
export type BeatAssignee = z.infer<typeof beatAssigneeSchema>;
export const beatRowSchema = z
  .object({
    id,
    code: s,
    name: s,
    territoryNodeId: opt(s),
    territoryName: opt(s),
    preferredDays: z.array(z.enum(WEEKDAYS)),
    frequencyCode: opt(s),
    priorityCode: opt(s),
    active: z.boolean(),
    customerCount: n,
    assignees: z.array(beatAssigneeSchema).nullish().transform((v) => v ?? []),
    version: n,
    updatedAt: opt(s),
  })
  .loose();
export type BeatRow = z.infer<typeof beatRowSchema>;
export const beatCustomerSchema = z
  .object({ customerId: s, sequence: n, name: s, code: opt(s), status: opt(s), lat: opt(n), lng: opt(n) })
  .loose();
export type BeatCustomer = z.infer<typeof beatCustomerSchema>;
export const beatDetailSchema = beatRowSchema
  .extend({
    customers: z.array(beatCustomerSchema),
    history: z.array(historyRowSchema).nullish().transform((v) => v ?? []),
  })
  .loose();
export type BeatDetail = z.infer<typeof beatDetailSchema>;
