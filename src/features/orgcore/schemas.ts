/**
 * Response shapes of the Phase 7 API (PHASE7_CONTRACT §1–§5; §11 wins where it differs). Objects are `loose()` and
 * optional fields `nullish()` so additive server fields never break the screens; the in-browser mock (./mock) answers
 * with exactly these shapes.
 */
import { z } from 'zod';
import { systemReasonSchema } from '@/features/handover/systemReason';
import { deviceLimitSchema } from '@/auth/schemas';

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
/** Numbering settings (employee ID, customer code, beat code): pattern tokens {PREFIX} {YYYY} {YY} {MM} {DD} {SEQ:n}. */
const idSettingsSchema = z.object({ enabled: z.boolean(), pattern: s, prefix: opt(s), reset: z.enum(ID_RESETS) }).loose();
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
    employeeId: idSettingsSchema,
    customerCode: idSettingsSchema,
    /** §11.8.6 beat code numbering (`enabled:false` → a beat needs a code). */
    beatCode: idSettingsSchema,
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
    /** §11.8.2: who committed the import (the uploader stays `createdBy`). */
    committedBy: z.object({ id: s, name: s }).loose().nullable(),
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
  // clientId: the phone's operation id of the request (offline outbox); null from the web.
  .object({ clientId: opt(s), fields: z.array(s), note: opt(s), requestedAt: s, status: z.enum(['OPEN', 'RESOLVED']), resolvedAt: opt(s), resolvedBy: opt(s), resolution: opt(s) })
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
/** Internal history row of the in-browser mock (the server's history shapes are below, per module). */
export interface HistoryRow {
  id: string;
  at: string;
  action: string;
  fromValue: string | null;
  toValue: string | null;
  effectiveDate: string | null;
  reason: string | null;
  actorName: string | null;
  details?: Record<string, unknown> | null;
}
/** §11.2 EmployeeDetail (status / transfer history: GET /admin/employees/:id/history, §11.3). */
export const employeeDetailSchema = employeeRowSchema
  .extend({
    roles: z.array(z.object({ id: s, key: s, name: s, status: opt(s) }).loose()).nullish().transform((v) => v ?? []),
    channels: z.array(s).nullish().transform((v) => v ?? []),
    customData: z.record(s, z.unknown()).nullish().transform((v) => v ?? {}),
    profile: z.object({ version: n }).loose().nullish(),
    correctionRequest: opt(profileCorrectionSchema),
    territories: z.array(employeeTerritorySchema).nullish().transform((v) => v ?? []),
    teams: z.array(employeeTeamSchema).nullish().transform((v) => v ?? []),
    /** §13.B7a-3: the effective device limit and the active devices; null without `device.record.view` for this person. */
    deviceLimit: deviceLimitSchema.extend({ activeDevices: n }).nullish(),
    version: n,
  })
  .loose();
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>;

/* ---------------- §11.3 transfer / deactivate / exit ---------------- */
/** Modes a dependent group may take (`modes` of the group; AUTO groups are handled by the server and only shown). */
export const REASSIGN_MODES = ['KEEP', 'REASSIGN', 'UNASSIGN'] as const;
export type ReassignMode = (typeof REASSIGN_MODES)[number];
export const isReassignMode = (m: string): m is ReassignMode => (REASSIGN_MODES as readonly string[]).includes(m);
const sampleSchema = z.object({ id: s, label: s }).loose();
/** §11.3 EmployeeDependent: one kind of open work (`customers`, `visits`, `records`, `beats`, or an AUTO group). */
export const employeeDependentSchema = z
  .object({ group: s, count: n, modes: z.array(s), defaultTransferMode: s, defaultExitMode: s, sample: z.array(sampleSchema) })
  .loose();
export type EmployeeDependent = z.infer<typeof employeeDependentSchema>;
export const employeeDependentsSchema = z.object({ userId: s, effectiveFrom: date, groups: z.array(employeeDependentSchema) }).loose();
export type EmployeeDependents = z.infer<typeof employeeDependentsSchema>;
const placedNodeSchema = nodeRefSchema.extend({ isPrimary: z.boolean() });
/** Snapshot of a person before / after a move. */
export const moveSnapshotSchema = z
  .object({ status: s, reporting: opt(nodeRefSchema), territories: z.array(placedNodeSchema), team: opt(refSchema), calendarId: opt(s) })
  .loose();
export type MoveSnapshot = z.infer<typeof moveSnapshotSchema>;
/** Warnings this web words; any other code is shown with a general sentence (`moveWarning`). */
export const MOVE_WARNINGS = ['WORK_LEFT_WITH_PERSON', 'DATED_END_KEPT', 'SAME_REPORTING_NODE', 'NO_PERMISSION_TO_MOVE', 'CAPACITY_EXCEEDED', 'DUPLICATE_VISIT', 'MOVES_WAITING_FOR_PERSON', 'UNSENT_WORK', 'NO_CONTACT_SINCE_WORKING_DAY'] as const;
const codedSchema = z.object({ code: s, params: z.record(s, z.unknown()).nullish().transform((v) => v ?? {}) }).loose();
export type Coded = z.infer<typeof codedSchema>;
/**
 * P11-C51 PhoneContact: the person's phones and what may still be on them, numbers only. `unsent: null` = not known (an
 * older app), never 0; drafts that were never queued are not counted, so 0 never means that nothing is left on the phone.
 */
const unsentSchema = z.object({ operations: n, files: n, oldestAt: opt(s), reportedAt: s }).loose();
export const phoneContactSchema = z
  .object({
    lastContactAt: opt(s),
    lastWorkReceivedAt: opt(s),
    lastWorkingDay: opt(date),
    devices: z.array(z.object({ id: s, platform: s, model: opt(s), status: s, lastSeenAt: opt(s), unsent: unsentSchema.nullish().transform((v) => v ?? null) }).loose()),
    unsentAfter: z.enum(['CANNOT_BE_SENT', 'STILL_ACCEPTED']).nullish().catch(null),
  })
  .loose();
export type PhoneContact = z.infer<typeof phoneContactSchema>;
/** §11.3 EmployeeMoveResult (preview and commit). */
export const employeeMoveResultSchema = z
  .object({
    userId: s,
    kind: z.enum(['TRANSFER', 'DEACTIVATE', 'EXIT']),
    preview: z.boolean(),
    effectiveFrom: date,
    before: moveSnapshotSchema,
    after: moveSnapshotSchema,
    reassignments: z.array(z.object({ group: s, mode: s, toUserId: opt(s), count: n }).loose()),
    approvalsRerouted: n,
    revokedSessions: n,
    revokedDevices: n,
    warnings: z.array(codedSchema),
    historyId: opt(s),
    /** P11-C51: as it was before the move; missing on older servers (then nothing is said about the phones) */
    contact: phoneContactSchema.optional().catch(undefined),
  })
  .loose();
export type EmployeeMoveResult = z.infer<typeof employeeMoveResultSchema>;
/** §11.3 EmployeeHistoryEntry (newest first). `before` / `after` are MoveSnapshots on TRANSFER / EXIT rows. */
export const employeeHistoryEntrySchema = z
  .object({
    id,
    type: z.enum(['STATUS', 'TRANSFER', 'EXIT']),
    at: s,
    effectiveOn: date,
    actor: opt(refSchema),
    reason: opt(s),
    fromStatus: opt(s),
    toStatus: opt(s),
    before: z.unknown().transform((v) => moveSnapshotSchema.safeParse(v).data ?? null),
    after: z.unknown().transform((v) => moveSnapshotSchema.safeParse(v).data ?? null),
    reassignments: z.unknown().transform((v) => (Array.isArray(v) ? (v as { group: string; mode: string; toUserId?: string | null; count?: number }[]) : [])),
  })
  .loose();
export type EmployeeHistoryEntry = z.infer<typeof employeeHistoryEntrySchema>;
/** §11.3 EmployeeAsOf: where the person stood on a given day. */
export const employeeAsOfSchema = z
  .object({
    userId: s,
    asOf: date,
    reporting: opt(nodeRefSchema),
    territories: z.array(placedNodeSchema),
    team: opt(refSchema),
    managerUserId: opt(s),
    /** §11.9.1 roles held at any time that organization-local day. */
    roles: z.array(z.object({ roleId: s, key: s, name: s, validFrom: s, validTo: opt(s) }).loose()),
  })
  .loose();
export type EmployeeAsOf = z.infer<typeof employeeAsOfSchema>;
/** §11.9.1 one held period of a role (`GET /admin/employees/:id/role-history`, newest first). */
export const roleHistoryEntrySchema = z
  .object({
    id,
    roleId: s,
    key: s,
    name: s,
    validFrom: s,
    validTo: opt(s),
    source: s,
    reason: opt(s),
    actor: opt(refSchema),
    endedSource: opt(s),
    endedReason: opt(s),
    endedBy: opt(refSchema),
  })
  .loose();
export type RoleHistoryEntry = z.infer<typeof roleHistoryEntrySchema>;

/** §11.2 Team / TeamMember. */
export const teamSchema = z
  .object({ id, code: s, name: s, labels: z.record(s, s).nullish(), lead: opt(refSchema), territory: opt(nodeRefSchema), active: z.boolean(), memberCount: n, version: n })
  .loose();
export type Team = z.infer<typeof teamSchema>;
export const teamMemberSchema = z
  .object({ membershipId: s, userId: s, name: s, employeeCode: opt(s), isPrimary: z.boolean(), effectiveFrom: date, effectiveTo: opt(date) })
  .loose();
export type TeamMember = z.infer<typeof teamMemberSchema>;

/* ---------------- §11.4 territory boundaries, geofences, organization profile ---------------- */
/** GeoJSON geometry as stored (Polygon / MultiPolygon, [lng, lat] positions). */
export const geometrySchema = z
  .object({ type: z.enum(['Polygon', 'MultiPolygon']), coordinates: z.array(z.unknown()) })
  .loose();
export type Geometry = { type: 'Polygon'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] };
/** geometrySchema read as a typed Geometry (the shape checks are the geo module's). */
const areaSchema = geometrySchema.transform((v) => v as unknown as Geometry);
export const geoBBoxSchema = z.object({ minLat: n, minLng: n, maxLat: n, maxLng: n }).loose();
export type GeoBBox = z.infer<typeof geoBBoxSchema>;
export const BOUNDARY_SOURCES = ['GEOJSON', 'KML', 'DRAWN'] as const;
export const territoryBoundarySchema = z
  .object({
    nodeId: s,
    nodeCode: s,
    nodeName: s,
    geometry: areaSchema,
    source: z.enum(BOUNDARY_SOURCES),
    vertexCount: n,
    areaKm2: n,
    bbox: geoBBoxSchema,
    version: n,
    updatedAt: s,
  })
  .loose();
export type TerritoryBoundary = z.infer<typeof territoryBoundarySchema>;
/** §11.8.3 list item (`GET /admin/territories/boundaries`): `geometry` is null unless asked for (`geometry=full`, `bbox` or `rootNodeId`). */
export const territoryBoundaryListItemSchema = territoryBoundarySchema.extend({ geometry: areaSchema.nullable() });
export type TerritoryBoundaryListItem = z.infer<typeof territoryBoundaryListItemSchema>;
export const boundaryDeletedSchema = z.object({ nodeId: s, deleted: z.boolean() }).loose();
/** PUT boundary answer: the saved boundary + never-blocking warnings (OUTSIDE_PARENT, OVERLAPS_SIBLING). */
export const boundarySaveResultSchema = territoryBoundarySchema.extend({ warnings: z.array(codedSchema) });
export type BoundarySaveResult = z.infer<typeof boundarySaveResultSchema>;
export const boundaryHistoryEntrySchema = z
  .object({ id, version: n, action: z.enum(['SAVED', 'REMOVED']), vertexCount: opt(n), reason: opt(s), actorUserId: opt(s), at: s, geometry: opt(areaSchema) })
  .loose();
export type BoundaryHistoryEntry = z.infer<typeof boundaryHistoryEntrySchema>;
export const boundaryImportResultSchema = z
  .object({
    dryRun: z.boolean(),
    features: n,
    saved: n,
    failed: n,
    items: z.array(
      z
        .object({ index: n, key: opt(s), nodeId: opt(s), status: z.enum(['SAVED', 'VALID', 'FAILED']), issues: z.array(codedSchema), warnings: z.array(codedSchema) })
        .loose(),
    ),
  })
  .loose();
export type BoundaryImportResult = z.infer<typeof boundaryImportResultSchema>;
export const locateResultSchema = z
  .object({
    lat: n,
    lng: n,
    nodes: z.array(z.object({ nodeId: s, code: s, name: s, depth: n }).loose()),
    geofences: z.array(z.object({ id: s, code: s, name: s, distanceM: opt(n) }).loose()),
  })
  .loose();
export type LocateResult = z.infer<typeof locateResultSchema>;
export const GEOFENCE_RADIUS = { min: 50, max: 5000 } as const;
export const geofenceSchema = z
  .object({
    id,
    code: s,
    name: s,
    shape: z.enum(['CIRCLE', 'POLYGON']),
    centerLat: opt(n),
    centerLng: opt(n),
    radiusM: opt(n),
    geometry: opt(areaSchema),
    bbox: geoBBoxSchema,
    customerId: opt(s),
    territoryNodeId: opt(s),
    active: z.boolean(),
    version: n,
    updatedAt: s,
  })
  .loose();
export type Geofence = z.infer<typeof geofenceSchema>;
/** §11.4 OrgProfile: industry, timezone, default language and branding are read-only here. */
export const orgProfileSchema = z
  .object({
    orgCode: s,
    name: s,
    legalName: opt(s),
    industry: opt(s),
    country: s,
    timezone: s,
    address: opt(s),
    contactName: opt(s),
    contactEmail: opt(s),
    contactPhone: opt(s),
    taxId: opt(s),
    website: opt(s),
    defaultLanguage: s,
    branding: z.object({ primaryColor: s, secondaryColor: opt(s), logoUrl: opt(s), appName: opt(s) }).loose(),
    status: s,
    version: n,
  })
  .loose();
export type OrgProfile = z.infer<typeof orgProfileSchema>;
export const ORG_TAX_ID_RE = /^[A-Z0-9/-]{4,30}$/;

/* ---------------- §11.5 customers ---------------- */
/** §11.8.4 one state of the published customer_verification workflow (`GET /admin/customers/verification-states`). */
export const customerVerificationStateSchema = z.object({ code: s, labels, category: s, sort: n }).loose();
export type CustomerVerificationState = z.infer<typeof customerVerificationStateSchema>;
export const customerRowSchema = z
  .object({
    id,
    code: opt(s),
    name: s,
    type: opt(s),
    category: opt(s),
    customerClass: opt(s),
    priority: opt(s),
    visitFrequency: opt(s),
    visitEveryDays: opt(n),
    parentCustomerId: opt(s),
    territoryNodeId: opt(s),
    territoryName: opt(s),
    assignedUserId: opt(s),
    assignedUserName: opt(s),
    status: s,
    statusLabels: labels,
    verificationStatus: opt(s),
    verificationLabels: labels,
    verificationCategory: opt(s),
    phone: opt(s),
    email: opt(s),
    taxId: opt(s),
    address: opt(s),
    addressLine2: opt(s),
    city: opt(s),
    district: opt(s),
    state: opt(s),
    pinCode: opt(s),
    pincode: opt(s),
    lat: opt(n),
    lng: opt(n),
    locationAccuracyM: opt(n),
    locationCapturedAt: opt(s),
    source: opt(s),
    version: n,
    createdAt: s,
    updatedAt: s,
    /** §11.8.4: the status counts as active (customer_status metadata.active), computed by the server. */
    active: z.boolean(),
  })
  .loose();
export type CustomerRow = z.infer<typeof customerRowSchema>;
export const contactSchema = z.object({ id, name: s, designation: opt(s), phone: opt(s), email: opt(s), isPrimary: z.boolean() }).loose();
export type Contact = z.infer<typeof contactSchema>;
/** A contact being edited (new ones have no id yet). */
export type ContactInput = { id?: string; name: string; designation?: string | null; phone?: string | null; email?: string | null; isPrimary?: boolean };
export const customerDetailSchema = customerRowSchema
  .extend({
    parentName: opt(s),
    contacts: z.array(contactSchema),
    customData: z.record(s, z.unknown()),
    beats: z.array(z.object({ id: s, code: s, name: s, sequence: n }).loose()),
    openDuplicates: n,
  })
  .loose();
export type CustomerDetail = z.infer<typeof customerDetailSchema>;
/** `matchedOn` values (§11.5). */
export const MATCHED_ON = ['phone', 'taxId', 'code', 'name'] as const;
/**
 * §11.8.1: a candidate outside the caller's scope comes back redacted — `id`, `name`, `code`, `distanceM`, `score`
 * null and `outOfScope: true` (read through `isOutOfScope`, also when the flag is missing and the id is null).
 */
export const duplicateCandidateSchema = z
  .object({ id: s.nullable(), name: s.nullable(), code: opt(s), distanceM: opt(n), score: n.nullable(), matchedOn: z.array(s), outOfScope: z.boolean() })
  .loose();
export type DuplicateCandidate = z.infer<typeof duplicateCandidateSchema>;
export const isOutOfScope = (c: { id?: string | null; outOfScope?: boolean | null }) => c.outOfScope === true || !c.id;
export const duplicateCheckResultSchema = z
  .object({ candidates: z.array(duplicateCandidateSchema), hiddenMatches: n, rules: z.object({ radiusM: n, nameThreshold: n, fuzzyName: z.boolean() }).loose() })
  .loose();
export type DuplicateCheckResult = z.infer<typeof duplicateCheckResultSchema>;
export const DUPLICATE_STATUSES = ['OPEN', 'NOT_DUPLICATE', 'RESOLVED'] as const;
export const duplicateReviewSchema = z
  .object({
    id,
    customerId: s,
    customerName: s,
    customerCode: opt(s),
    candidateId: s.nullable(),
    candidateName: s.nullable(),
    candidateCode: opt(s),
    /** §11.8.1: the other customer is outside the caller's scope (id / name / code null). */
    candidateOutOfScope: z.boolean(),
    matchedOn: z.array(s),
    score: opt(n),
    distanceM: opt(n),
    overrideReasonCode: opt(s),
    remark: opt(s),
    source: s,
    status: s,
    resolution: opt(s),
    deactivatedId: opt(s),
    resolutionReason: opt(s),
    createdAt: s,
    createdByName: opt(s),
    resolvedAt: opt(s),
  })
  .loose();
export type DuplicateReview = z.infer<typeof duplicateReviewSchema>;
export const visitLiteSchema = z.object({ id, date, status: s, employeeId: s, employeeName: opt(s), outcome: opt(s) }).loose();
export type VisitLite = z.infer<typeof visitLiteSchema>;
export const customerAssignmentEntrySchema = z
  .object({ id, userId: opt(s), userName: opt(s), territoryNodeId: opt(s), territoryName: opt(s), validFrom: date, validTo: opt(date), reason: opt(s), systemReason: systemReasonSchema })
  .loose();
export type CustomerAssignmentEntry = z.infer<typeof customerAssignmentEntrySchema>;
/** §11.9.6 an append-only note on a customer. */
export const customerNoteSchema = z.object({ id, customerId: s, text: s, author: refSchema, createdAt: s }).loose();
export type CustomerNote = z.infer<typeof customerNoteSchema>;
export const customer360Schema = z
  .object({
    customer: customerDetailSchema,
    visits: z.object({ recent: z.array(visitLiteSchema), upcoming: z.array(visitLiteSchema), total: n }).loose(),
    records: z.array(z.object({ entityKey: s, id: s, title: s, state: opt(s) }).loose()),
    assignments: z.array(customerAssignmentEntrySchema),
    /** §11.9.6 latest 20 notes. */
    notes: z.array(customerNoteSchema),
    timeline: z.array(z.object({ id: s, at: s, kind: z.enum(['HISTORY', 'VISIT', 'NOTE']), title: s, actorName: opt(s), detail: opt(s), systemReason: systemReasonSchema }).loose()),
    modules: z.object({ orders: z.boolean(), collections: z.boolean() }).loose(),
    /** PHASE9 §11.7: open tasks about this customer (in the caller's task scope). */
    tasks: z.array(z.object({ id: s, title: s, status: s, categoryCode: s, dueAt: s, overdue: z.boolean(), assigneeId: s, assigneeName: opt(s) }).loose()),
  })
  .loose();
export type Customer360 = z.infer<typeof customer360Schema>;
export const customerHistoryEntrySchema = z
  .object({
    id,
    at: s,
    version: n,
    action: s,
    changes: z.array(z.object({ field: s, from: z.unknown(), to: z.unknown() }).loose()),
    reason: opt(s),
    systemReason: systemReasonSchema,
    source: s,
    actorUserId: opt(s),
    actorName: opt(s),
  })
  .loose();
export type CustomerHistoryEntry = z.infer<typeof customerHistoryEntrySchema>;
const affectedSchema = z.array(z.object({ kind: s, id: s, label: s }).loose());
/** §11.5 CustomerImpact (deactivation; the reassignment preview adds `changing` / `unchanged`). */
export const impactSchema = z.object({ futureVisits: n, planItems: n, beats: n, customers: n, affected: affectedSchema }).loose();
export type Impact = z.infer<typeof impactSchema> & { cancellableVisits?: number; keptVisits?: number } & Partial<Pick<BeatImpact, 'customersAdded' | 'customersRemoved' | 'assigneesAffected'>> & { changing?: number; unchanged?: number };
/**
 * §11.9.5 / §11.9.9 customer deactivation / reassignment impact: `cancellableVisits` = future visits the caller's
 * deactivation cancels; `keptVisits` = open planned visits it keeps (no cancel step, permission, guard or scope).
 */
export const customerImpactSchema = impactSchema.extend({ cancellableVisits: n, keptVisits: n });
export type CustomerImpact = z.infer<typeof customerImpactSchema>;
export const reassignPreviewSchema = customerImpactSchema.extend({ changing: n, unchanged: n });
/** §11.9.5 deactivate / activate answer: the customer + what happened to its future work. */
export const customerStatusResultSchema = customerDetailSchema.extend({ effects: z.object({ visitsCancelled: n, visitsKept: n, beatsUpdated: n }).loose() });
export type CustomerStatusResult = z.infer<typeof customerStatusResultSchema>;
export type ReassignPreview = z.infer<typeof reassignPreviewSchema>;
export const bulkResultSchema = z.object({ updated: n, skipped: n }).loose();

/* ---------------- §11.6 beats ---------------- */
export const beatAssigneeSchema = z
  .object({ id, kind: z.enum(['USER', 'TEAM']), targetId: s, name: opt(s), effectiveFrom: date, effectiveTo: opt(date), reason: opt(s), systemReason: systemReasonSchema })
  .loose();
export type BeatAssignee = z.infer<typeof beatAssigneeSchema>;
export const beatRowSchema = z
  .object({
    id,
    code: s,
    name: s,
    labels: labelsSchema,
    description: opt(s),
    territoryNodeId: opt(s),
    territoryName: opt(s),
    preferredDays: z.array(z.enum(WEEKDAYS)),
    frequencyCode: opt(s),
    frequency: opt(s),
    priorityCode: opt(s),
    priority: opt(s),
    active: z.boolean(),
    customerCount: n,
    assignees: z.array(beatAssigneeSchema),
    version: n,
    createdAt: s,
    updatedAt: s,
  })
  .loose();
export type BeatRow = z.infer<typeof beatRowSchema>;
export const beatCustomerSchema = z
  .object({ customerId: s, sequence: n, code: opt(s), name: s.nullable(), status: s.nullable(), lat: opt(n), lng: opt(n), assignedUserId: opt(s), outOfScope: z.boolean(), /** §11.9.5 false = an inactive customer (kept on the beat, left out of the phone); null when outOfScope. */ active: z.boolean().nullable() })
  .loose();
/** §11.8.6: a member outside the caller's scope is `{customerId, sequence, outOfScope: true}` with the rest null. */
export type BeatCustomer = z.infer<typeof beatCustomerSchema>;
export const beatHistoryEntrySchema = z
  .object({ id, at: s, version: n, action: s, changes: z.record(s, z.unknown()), reason: opt(s), systemReason: systemReasonSchema, actorUserId: opt(s), actorName: opt(s) })
  .loose();
export type BeatHistoryEntry = z.infer<typeof beatHistoryEntrySchema>;
export const beatDetailSchema = beatRowSchema
  .extend({
    customers: z.array(beatCustomerSchema),
    assignmentHistory: z.array(beatAssigneeSchema),
    history: z.array(beatHistoryEntrySchema),
    /** §11.8.6: members outside the caller's customer scope (sent as `outOfScope` entries). */
    hiddenCustomers: n,
  })
  .loose();
export type BeatDetail = z.infer<typeof beatDetailSchema>;
export const beatImpactSchema = impactSchema.extend({ customersAdded: n, customersRemoved: n, assigneesAffected: n });
export type BeatImpact = z.infer<typeof beatImpactSchema>;

/* ---------------- §11.9.2 organization modules, §11.9.7 next codes ---------------- */
export const moduleSettingFieldSchema = z
  .object({ path: s, section: s, kind: s, options: z.array(s), min: opt(n), max: opt(n), integer: z.boolean(), unit: opt(s), default: z.unknown(), labels: z.record(s, s) })
  .loose();
export type ModuleSettingField = z.infer<typeof moduleSettingFieldSchema>;
export const orgModuleSchema = z
  .object({
    key: s,
    labels: z.record(s, s),
    category: s,
    inSubscription: z.boolean(),
    orgEnabled: z.boolean(),
    enabled: z.boolean(),
    version: n,
    reason: opt(s),
    updatedAt: opt(s),
    updatedBy: opt(refSchema),
    settings: z.object({ sections: z.array(s), fields: z.array(moduleSettingFieldSchema), values: z.record(s, z.record(s, z.unknown())) }).loose(),
  })
  .loose();
export type OrgModule = z.infer<typeof orgModuleSchema>;
export const orgModulesSchema = z.object({ subscriptionActive: z.boolean(), policyVersion: n, modules: z.array(orgModuleSchema) }).loose();
export type OrgModules = z.infer<typeof orgModulesSchema>;
export const orgNextCodesSchema = z.object({ employeeCode: opt(s), customerCode: opt(s), beatCode: opt(s) }).loose();
export type OrgNextCodes = z.infer<typeof orgNextCodesSchema>;

/**
 * Circle geofence radius limits (code review L9): the contract constant of the backend (`GEOFENCE_RADIUS` in
 * territory-geo.service.ts, answered as `400 OUT_OF_RANGE {min, max}`); one place for the form, its hint and the mock.
 * contract.test.ts checks it against the backend source.
 */
export const GEOFENCE_RADIUS_M = { min: 50, max: 5000 } as const;
