/**
 * Response shapes of the Phase 9 web API (PHASE9_CONTRACT §1–§10; §11 wins where it differs once the backend appends
 * it): files, notifications (inbox, preferences, administration), attendance (register, today, day detail,
 * corrections, exports), leave (requests, balances, ledger, calendar), GPS tracking (live, timeline, distance, geofence
 * events, alerts, compliance, access audit), visits (rows, summary, detail with the event trail and carry-forward
 * history), tasks, expense claims / policies / exports and the team live tree. Objects are `loose()` and optional
 * fields `nullish()` so additive server fields never break the screens; the in-browser mock (./mock) answers with
 * exactly these shapes.
 */
import { z } from 'zod';
import { openCode } from '@/api/codes';
import { exceptionRowSchema, labelsSchema, planItemOriginSchema, userRefSchema } from '@/features/planning/schemas';

const n = z.number();
const s = z.string();
const b = z.boolean();
const opt = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? null);
const arr = <T extends z.ZodType>(t: T) =>
  z
    .array(t)
    .nullish()
    .transform((v) => v ?? []);
const labels = labelsSchema.nullish().transform((v) => v ?? {});
/** Labels the server always sends (§11.2: notification events). */
const reqLabels = labelsSchema;
const strs = arr(s);
const record = z
  .record(z.string(), z.unknown())
  .nullish()
  .transform((v) => v ?? {});
export { labelsSchema, userRefSchema };
export type UserRef = z.infer<typeof userRefSchema>;

/* ---------------- §1 files ---------------- */
export const FILE_STATUSES = ['PENDING_UPLOAD', 'READY', 'QUARANTINED', 'REJECTED', 'MISSING', 'DELETED'] as const;
export const fileMetaSchema = z
  .object({
    id: s,
    purpose: s,
    mime: s,
    sizeBytes: n,
    sha256: s,
    fileName: opt(s),
    status: z.enum(FILE_STATUSES),
    ownerUserId: opt(s),
    parent: opt(z.object({ type: s, id: s }).loose()),
    capturedAt: opt(s),
    exif: opt(z.object({ takenAt: opt(s), lat: opt(n), lng: opt(n) }).loose()),
    flags: strs,
    createdAt: s,
    completedAt: opt(s),
  })
  .loose();
export type FileMeta = z.infer<typeof fileMetaSchema>;
export const downloadTicketSchema = z.object({ url: s, expiresAt: s, /** B6d: this copy of a photo is without the place it was taken. */ positionRemoved: z.literal(true).optional() }).loose();

/** §11.3 ExportJobView — the shared export job shape (attendance now; other exports with their modules). */
export const EXPORT_STATUSES = ['QUEUED', 'RUNNING', 'DONE', 'FAILED'] as const;
export const exportJobSchema = z
  .object({
    id: s,
    kind: s,
    status: s,
    rowCount: n,
    fileId: opt(s),
    fileName: opt(s),
    createdAt: s,
    finishedAt: opt(s),
  })
  .loose();
export type ExportJob = z.infer<typeof exportJobSchema>;

/* ---------------- §2 notifications ---------------- */
export const CHANNELS = ['IN_APP', 'PUSH', 'EMAIL', 'SMS', 'WHATSAPP'] as const;
export type Channel = (typeof CHANNELS)[number];
export const linkSchema = z.object({ route: s, params: record }).loose();
export const notificationItemSchema = z
  .object({
    id: s,
    eventCode: s,
    eventLabels: reqLabels,
    templateKey: s,
    title: s,
    body: s,
    /** §11.14: the texts in every organization language (`{}` on older rows); `title` / `body` = the recipient's. */
    titleLabels: z.record(z.string(), z.string()),
    bodyLabels: z.record(z.string(), z.string()),
    link: opt(linkSchema),
    urgent: b,
    mandatory: b,
    readAt: opt(s),
    createdAt: s,
  })
  .loose();
export type NotificationItem = z.infer<typeof notificationItemSchema>;
export const unreadCountSchema = z.object({ unread: n }).loose();
export const updatedSchema = z.object({ updated: n }).loose();
export const prefChannelSchema = z.object({ channel: z.enum(CHANNELS), available: b, enabled: b, locked: b }).loose();
export const prefEventSchema = z.object({ eventCode: s, labels: reqLabels, mandatory: b, channels: z.array(prefChannelSchema) }).loose();
export const notificationPreferencesSchema = z.object({ version: n, quietHours: z.object({ start: opt(s), end: opt(s), editable: b }).loose(), events: z.array(prefEventSchema) }).loose();
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export const adminEventSchema = z
  .object({
    eventCode: s,
    labels: reqLabels,
    enabled: b,
    urgent: b,
    mandatory: b,
    platformMandatory: b,
    defaultChannels: z.array(z.enum(CHANNELS)),
    templateKeys: z.array(s),
    version: n,
  })
  .loose();
export type AdminEvent = z.infer<typeof adminEventSchema>;
export const TEMPLATE_SOURCES = ['PLATFORM', 'TENANT'] as const;
export const adminTemplateSchema = z
  .object({
    templateKey: s,
    eventCode: s,
    channel: z.enum(CHANNELS),
    locale: s,
    subject: s,
    body: s,
    source: z.enum(TEMPLATE_SOURCES),
    variables: z.array(s),
    pushVariables: z.array(s),
    version: opt(n),
  })
  .loose();
export type AdminTemplate = z.infer<typeof adminTemplateSchema>;
export const templatePreviewSchema = z.object({ subject: s, body: s }).loose();
export const channelConfigSchema = z.object({ channel: z.enum(CHANNELS), provider: s, enabled: b, configured: b, version: n }).loose();
export type ChannelConfig = z.infer<typeof channelConfigSchema>;
export const testSendSchema = z.object({ notificationId: s, deliveries: z.array(z.object({ channel: z.enum(CHANNELS), status: s }).loose()) }).loose();
export const DELIVERY_STATUSES = ['QUEUED', 'DEFERRED', 'SENT', 'DELIVERED', 'FAILED', 'SUPPRESSED', 'DEAD'] as const;
export const SUPPRESSED_REASONS = ['PREFERENCE', 'DEDUPE', 'EVENT_DISABLED', 'CHANNEL_DISABLED', 'NO_TOKEN', 'NO_ADDRESS', 'SKIPPED_STALE'] as const;
export const deliverySchema = z
  .object({
    id: s,
    notificationId: s,
    userId: s,
    userName: opt(s),
    templateKey: s,
    eventCode: s,
    channel: z.enum(CHANNELS),
    provider: opt(s),
    recipientMasked: opt(s),
    status: openCode(DELIVERY_STATUSES),
    suppressedReason: opt(openCode(SUPPRESSED_REASONS)),
    attempts: n,
    lastError: opt(s),
    nextAttemptAt: opt(s),
    createdAt: s,
    sentAt: opt(s),
  })
  .loose();
export type Delivery = z.infer<typeof deliverySchema>;

/* ---------------- §3 attendance (§11.3) ---------------- */
/** `checkInGeofence` / `checkOutGeofence` / event `geofence` — an open object on the server (§11.3). */
export const geofenceCheckSchema = z.object({ result: opt(s), anchor: opt(s), geofenceId: opt(s), customerId: opt(s), name: opt(s), distanceM: opt(n), radiusM: opt(n) }).loose();
export const LEAVE_PARTS = ['MORNING', 'AFTERNOON'] as const;
export const registerDaySchema = z
  .object({
    date: s,
    dayId: opt(s),
    statusCode: opt(s),
    statusCodes: z.array(s),
    checkInAt: opt(s),
    checkOutAt: opt(s),
    workedMinutes: opt(n),
    lateMinutes: opt(n),
    flags: z.array(s),
    correctionPending: b,
    leaveTypeCode: opt(s),
    /** B4b (P11-B94): the half of an approved half-day leave on this day; null for none or a whole day. */
    leavePart: opt(z.enum(LEAVE_PARTS)),
    /** Phase 10 §11.4: when the person tapped Start field work (policy attendance.startFieldWorkStep). */
    fieldWorkStartedAt: opt(s),
  })
  .loose();
export type RegisterDay = z.infer<typeof registerDaySchema>;
/**
 * Review H1 #2 (backend 1b2980a): each day with a status is in exactly one of attended / absent / leave / weeklyOff /
 * holiday; leave / weeklyOff / holiday are days WITHOUT work. `attended` is the number of days worked (use it for
 * "days present" and an attendance %); `present` counts only days whose status kind is PRESENT (a late day is not).
 * The three new numbers are required on the server; an older server omits them and the screens fall back
 * (attendanceTotals.ts), so they are optional here — a missing one never turns the register into an error.
 * Phase 11 §13.B0 adds `leaveDays` (leave in days, a half day without work 0.5) and `halfDayLeaveNotWorked`, optional
 * for the same reason (a phase-10 server omits them; the screens then show the day count). B4b adds `absentDays`
 * (absence in days, a multiple of 0.5), optional for the same reason.
 */
const newer = n.nullish().transform((v) => v ?? null);
export const registerTotalsSchema = z
  .object({ present: n, absent: n, late: n, earlyExit: n, halfDay: n, leave: n, weeklyOff: n, holiday: n, onDuty: n, workedMinutes: n, attended: newer, halfDayLeave: newer, workedOnOffDay: newer, leaveDays: newer, halfDayLeaveNotWorked: newer, absentDays: newer })
  .loose();
export const registerRowSchema = z.object({ userId: s, userName: s, employeeCode: opt(s), nodeName: opt(s), days: z.array(registerDaySchema), totals: registerTotalsSchema }).loose();
export type RegisterRow = z.infer<typeof registerRowSchema>;
/** §11.12 `GET /me/attendance` — every date of the range (oldest first), with the shift for correction defaults. */
export const NON_WORKING_KINDS = ['HOLIDAY', 'WEEKLY_OFF'] as const;
export const myAttendanceDaySchema = registerDaySchema
  .omit({ fieldWorkStartedAt: true }) // Phase 10: the register row has it, the own-attendance day does not (§11.4)
  .extend({
    nonWorking: opt(z.object({ kind: openCode(NON_WORKING_KINDS), label: opt(s) }).loose()),
    shift: opt(z.object({ code: s, start: s, end: s, graceMinutes: n }).loose()),
    expectedStart: s,
    expectedEnd: s,
  })
  .loose();
export type MyAttendanceDay = z.infer<typeof myAttendanceDaySchema>;
export const myAttendanceSchema = z.object({ userId: s, from: s, to: s, days: z.array(myAttendanceDaySchema), totals: registerTotalsSchema }).loose();
export type MyAttendance = z.infer<typeof myAttendanceSchema>;
export const PERSON_STATES = ['NOT_STARTED', 'CHECKED_IN', 'ON_BREAK', 'CHECKED_OUT', 'ON_LEAVE', 'OFF_DAY', 'ABSENT'] as const;
/** §11.3 AttendanceTeamToday (people paged inside the object). */
export const attendanceTodaySchema = z
  .object({
    date: s,
    counts: z.object({ checkedIn: n, notCheckedIn: n, onBreak: n, checkedOut: n, onLeave: n, offDay: n, late: n, absent: n }).loose(),
    people: z.array(z.object({ userId: s, userName: s, state: openCode(PERSON_STATES), checkInAt: opt(s), lateMinutes: opt(n), flags: z.array(s), workTypeCode: opt(s) }).loose()),
    total: n,
    page: n,
    pageSize: n,
  })
  .loose();
export type AttendanceToday = z.infer<typeof attendanceTodaySchema>;
export const attendanceEventSchema = z
  .object({
    id: s,
    kind: s,
    at: s,
    serverAt: s,
    clientAt: opt(s),
    lat: opt(n),
    lng: opt(n),
    accuracyM: opt(n),
    geofence: opt(geofenceCheckSchema),
    source: s,
    actorUserId: opt(s),
    data: z.record(z.string(), z.unknown()),
  })
  .loose();
export type AttendanceEvent = z.infer<typeof attendanceEventSchema>;
/** §11.3 AttendanceRecord: the server-computed fields are optional on the wire (older phones' records). */
export const attendanceRecordSchema = z
  .object({
    id: s,
    date: s,
    checkInAt: opt(s),
    checkInLat: opt(n),
    checkInLng: opt(n),
    checkOutAt: opt(s),
    checkOutLat: opt(n),
    checkOutLng: opt(n),
    version: n,
    statusCode: opt(s),
    statusCodes: strs,
    statusLabels: labels,
    workTypeCode: opt(s),
    shiftCode: opt(s),
    expectedStart: opt(s),
    expectedEnd: opt(s),
    lateMinutes: opt(n),
    earlyExitMinutes: opt(n),
    workedMinutes: opt(n),
    breakMinutes: n.nullish().transform((v) => v ?? 0),
    onBreakSince: opt(s),
    checkInAccuracyM: opt(n),
    checkOutAccuracyM: opt(n),
    checkInGeofence: opt(geofenceCheckSchema),
    checkOutGeofence: opt(geofenceCheckSchema),
    /** B6d: the places of this day were left out, because I may not see where this person was. */
    positionsHidden: z.literal(true).optional(),
    selfieFileId: opt(s),
    flags: strs,
    autoCheckedOut: b.nullish().transform((v) => v ?? false),
    clientCheckInAt: opt(s),
    clientCheckOutAt: opt(s),
    source: opt(s),
    leaveTypeCode: opt(s),
    /** Phase 10 §11.4: Start field work time (null until tapped, or when the step is off). */
    fieldWorkStartedAt: opt(s),
  })
  .loose();
export type AttendanceRecord = z.infer<typeof attendanceRecordSchema>;
export const CORRECTION_KINDS = ['MISSED_CHECK_IN', 'MISSED_CHECK_OUT', 'WRONG_TIME', 'MARK_PRESENT', 'WORK_TYPE'] as const;
export type CorrectionKind = (typeof CORRECTION_KINDS)[number];
const timesSchema = z.object({ checkInAt: opt(s), checkOutAt: opt(s), workTypeCode: opt(s) }).loose();
export const correctionRowSchema = z
  .object({
    id: s,
    userId: s,
    userName: opt(s),
    date: s,
    dayId: opt(s),
    kind: z.enum(CORRECTION_KINDS),
    requested: timesSchema,
    original: timesSchema.extend({ statusCode: opt(s) }),
    reasonCode: s,
    reasonLabels: reqLabels,
    remark: opt(s),
    evidenceFileIds: z.array(s),
    status: s,
    statusLabels: reqLabels,
    approvalRequestId: opt(s),
    /** §11.12: who filed it — the person, or an approver on their behalf (who can never decide it). */
    requestedBy: s,
    requestedByName: opt(s),
    decidedBy: opt(s),
    decidedByName: opt(s),
    decidedAt: opt(s),
    decisionComment: opt(s),
    version: n,
    createdAt: s,
  })
  .loose();
export type CorrectionRow = z.infer<typeof correctionRowSchema>;
/** §11.3 AttendanceDayDetail: the day record plus the person, its events, corrections, selfie and visit counts. */
export const attendanceDayDetailSchema = z
  .object({
    day: attendanceRecordSchema,
    userId: s,
    userName: s,
    positionsHidden: z.literal(true).optional(),
    events: z.array(attendanceEventSchema),
    corrections: z.array(correctionRowSchema),
    selfie: opt(fileMetaSchema),
    /** Simulator part 2: plannedDone + unplannedDone = completed (null from older servers). */
    visits: z.object({ planned: n, completed: n, plannedDone: opt(n), unplannedDone: opt(n) }).loose(),
  })
  .loose();
export type AttendanceDayDetail = z.infer<typeof attendanceDayDetailSchema>;

/* ---------------- §4 leave (§11.4) ---------------- */
export const HALVES = ['FIRST', 'SECOND'] as const;
export const LEAVE_ROW_ACTIONS = ['APPROVE', 'REJECT'] as const;
export const LEAVE_ACTION_VIAS = ['DIRECT', 'INBOX'] as const;
/**
 * §13.L1 `LeaveBalancePart`: one leave year of a request — days on the balance (`posted`, pending ones taken off; may be
 * below zero), the monthly accrual and the carry-forward the job still has to post; `available` = their sum.
 */
export const leaveBalancePartSchema = z.object({ year: n, requested: n, posted: n, accrual: n, carryForward: n, available: n }).loose();
export type LeaveBalancePart = z.infer<typeof leaveBalancePartSchema>;
export const leaveRequestSchema = z
  .object({
    id: s,
    userId: s,
    userName: opt(s),
    typeCode: s,
    typeLabels: reqLabels,
    fromDate: s,
    toDate: s,
    fromHalf: opt(z.enum(HALVES)),
    toHalf: opt(z.enum(HALVES)),
    days: n,
    status: s,
    statusLabels: reqLabels,
    reason: s,
    documentFileId: opt(s),
    approvalRequestId: opt(s),
    decidedBy: opt(s),
    decidedByName: opt(s),
    decidedAt: opt(s),
    decisionComment: opt(s),
    /** §13.L1: `expected` = the figures count days not posted yet, `parts` says which (one part: the first leave year). */
    balance: opt(z.object({ available: n, afterApproval: n, expected: z.boolean().optional(), parts: z.array(leaveBalancePartSchema).optional() }).loose()),
    impact: z.object({ plannedVisits: n, replanningEventId: opt(s) }).loose(),
    version: n,
    createdAt: s,
    /** §11.12 (UI M15): what the caller may do — decided here (DIRECT) or in the approvals inbox (INBOX). */
    actions: z.array(z.object({ action: z.enum(LEAVE_ROW_ACTIONS), via: z.enum(LEAVE_ACTION_VIAS), reasonRequired: b }).loose()),
  })
  .loose();
export type LeaveRequest = z.infer<typeof leaveRequestSchema>;
/** §11.12 LeavePreview (`GET /admin/leave/preview`, the caller's own). */
export const leavePreviewSchema = z
  .object({
    days: n,
    dayList: z.array(z.object({ date: s, amount: n }).loose()),
    available: n,
    afterApproval: n,
    plannedVisits: n,
    documentRequired: b,
    overlapping: opt(s),
    /** §13.L1: `available` / `afterApproval` count days not posted yet; one part per leave year of the request. */
    expected: z.boolean().optional(),
    parts: z.array(leaveBalancePartSchema).optional(),
  })
  .loose();
export type LeavePreview = z.infer<typeof leavePreviewSchema>;
/** §11.4 LeaveBalanceRow — one per employee × active type (`version` 0 = no row yet). */
export const leaveBalanceSchema = z
  .object({
    userId: s,
    userName: opt(s),
    typeCode: s,
    typeLabels: reqLabels,
    year: n,
    /** §13.L1 (server 82ebd02): the month the leave year begins in (4 and 2026 = April 2026 to March 2027). */
    yearStartMonth: z.number().int().nullish(),
    opening: n,
    accrued: n,
    used: n,
    pending: n,
    adjusted: n,
    available: n,
    version: n,
  })
  .loose();
export type LeaveBalance = z.infer<typeof leaveBalanceSchema>;
/** §13.B7a-3 `GET /me/leave` (schema `MobileLeave`): my balances of the current leave year, my requests, types, policy. */
export const myLeaveSchema = z
  .object({
    year: n,
    balances: z.array(leaveBalanceSchema),
    requests: z.array(leaveRequestSchema),
    types: z.array(z.object({ code: s, labels: reqLabels, halfDayAllowed: b, documentAfterDays: opt(n), allowNegative: b, paid: b }).loose()),
    policy: z.object({ allowNegative: b, backdateDays: n, yearStartMonth: n }).loose(),
  })
  .loose();
export type MyLeave = z.infer<typeof myLeaveSchema>;
export const LEDGER_KINDS = ['ACCRUAL', 'USE', 'RESTORE', 'ADJUST', 'CARRY_FORWARD', 'LAPSE', 'PENDING_HOLD', 'PENDING_RELEASE'] as const;
export const ledgerEntrySchema = z
  .object({
    id: s,
    userId: s,
    typeCode: s,
    year: n,
    kind: openCode(LEDGER_KINDS),
    amount: n,
    periodKey: opt(s),
    reason: opt(s),
    requestId: opt(s),
    actorUserId: opt(s),
    actorName: opt(s),
    createdAt: s,
  })
  .loose();
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export const leaveCalendarRowSchema = z
  .object({
    userId: s,
    userName: s,
    days: z.array(z.object({ date: s, typeCode: s, half: opt(z.enum(HALVES)), amount: n, status: s, requestId: s }).loose()),
  })
  .loose();
export type LeaveCalendarRow = z.infer<typeof leaveCalendarRowSchema>;

/* ---------------- §5 tracking (§11.5) ---------------- */
export const TRACK_STATUSES = ['LIVE', 'STALE', 'OFFLINE', 'NOT_TRACKING', 'GPS_OFF'] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];
export const NOT_TRACKING_REASONS = ['TRACKING_DISABLED', 'ON_LEAVE', 'NOT_CHECKED_IN', 'CHECKED_OUT', 'OUTSIDE_WORK_WINDOW', 'NO_CONSENT', 'GPS_OFF', 'OFFLINE'] as const;
export const LIVE_ATTENDANCE_STATES = ['NOT_CHECKED_IN', 'CHECKED_IN', 'ON_BREAK', 'CHECKED_OUT'] as const;
export const livePositionSchema = z
  .object({
    userId: s,
    userName: s,
    employeeCode: opt(s),
    nodeName: opt(s),
    lat: opt(n),
    lng: opt(n),
    accuracyM: opt(n),
    recordedAt: opt(s),
    status: openCode(TRACK_STATUSES),
    /** §11.12: why there is no live position (null while LIVE / STALE); fixed engine codes, translated here. */
    notTrackingReason: opt(openCode(NOT_TRACKING_REASONS)),
    attendanceState: openCode(LIVE_ATTENDANCE_STATES),
    batteryPct: opt(n),
    isMock: b,
    currentVisit: opt(z.object({ visitId: s, customerId: s, customerName: s }).loose()),
    visits: z.object({ done: n, planned: n, plannedDone: opt(n), unplannedDone: opt(n) }).loose(),
    speedKmh: opt(n),
  })
  .loose();
export type LivePosition = z.infer<typeof livePositionSchema>;
export const FENCE_KINDS = ['ENTER', 'EXIT'] as const;
export const GAP_REASONS = ['NO_DATA', 'OFFLINE', 'GPS_OFF'] as const;
export const timelineSchema = z
  .object({
    userId: s,
    userName: s,
    date: s,
    attendance: opt(z.object({ checkInAt: opt(s), checkOutAt: opt(s), statusCode: opt(s), fieldWorkStartedAt: s.nullish() }).loose()),
    points: z.array(z.object({ t: s, lat: n, lng: n, acc: opt(n), mock: b }).loose()),
    stops: z.array(z.object({ from: s, to: s, lat: n, lng: n, durationMin: n, visitId: opt(s), customerName: opt(s) }).loose()),
    visits: z.array(z.object({ visitId: s, customerName: opt(s), checkInAt: opt(s), checkOutAt: opt(s), lat: opt(n), lng: opt(n), distanceFromCustomerM: opt(n), statusCode: opt(s) }).loose()),
    geofenceEvents: z.array(z.object({ kind: openCode(FENCE_KINDS), at: s, name: s }).loose()),
    distanceKm: n,
    rawCount: n,
    filteredCount: n,
    /** Phase 11 (server 139192a): each left-out position once, first reason in the order mock, accuracy, jump. */
    dropped: z.object({ lowAccuracy: n, mock: n, jump: n }).loose(),
    /** The accuracy limit (m) applied when the day's positions arrived; null = not known or not one limit. */
    accuracyLimitM: n.nullable(),
    gaps: z.array(z.object({ from: s, to: s, reason: openCode(GAP_REASONS) }).loose()),
  })
  .loose();
export type Timeline = z.infer<typeof timelineSchema>;
export const distanceRowSchema = z.object({ date: s, distanceKm: n, source: openCode(['SUMMARY', 'LIVE']) }).loose();
export const geofenceEventRowSchema = z.object({ id: s, userId: s, userName: opt(s), geofenceId: opt(s), customerId: opt(s), name: s, kind: openCode(FENCE_KINDS), at: s, lat: n, lng: n }).loose();
export const ALERT_KINDS = ['MOCK_LOCATION', 'OFFLINE', 'GPS_OFF', 'OUTSIDE_TERRITORY'] as const;
/** §11.5 TrackingAlertRow — one episode per user + kind (`open` until it ends). */
export const trackingAlertSchema = z
  .object({
    id: s,
    userId: s,
    userName: opt(s),
    employeeCode: opt(s),
    kind: openCode(ALERT_KINDS),
    startedAt: s,
    endedAt: opt(s),
    open: b,
    durationMinutes: opt(n),
    lat: opt(n),
    lng: opt(n),
    details: z.record(z.string(), z.unknown()),
    notifiedAt: opt(s),
  })
  .loose();
export type TrackingAlert = z.infer<typeof trackingAlertSchema>;
export const CONSENT_STATES = ['ACCEPTED', 'REQUIRED', 'NEVER'] as const;
export const complianceRowSchema = z
  .object({
    userId: s,
    userName: s,
    employeeCode: opt(s),
    consent: openCode(CONSENT_STATES),
    acceptedVersion: opt(s),
    acceptedAt: opt(s),
    permission: opt(s),
    lastSeenAt: opt(s),
    trackedMinutes: n,
    expectedMinutes: n,
    coveragePct: opt(n),
    mockCount: n,
    /** Phase 10 §11.4 (D-9): samples the phone dropped from its full buffer that day (0 when none / older server). */
    droppedOnDevice: n.nullish().transform((v) => v ?? 0),
    /** Distinct location providers the day's batches came from (expo / licensed / mock). */
    providers: z.array(s).nullish().transform((v) => v ?? []),
  })
  .loose();
export type ComplianceRow = z.infer<typeof complianceRowSchema>;
export const ACCESS_KINDS = ['LIVE_VIEW', 'TIMELINE_VIEW', 'DISTANCE_VIEW', 'DAY_DETAIL', 'EXPORT', 'VISIT_DETAIL', 'FORM_ANSWER'] as const;
/** §11.5 LocationAccessAuditRow (`subjects` = how many people the read covered). */
export const accessAuditSchema = z
  .object({
    id: s,
    actorUserId: s,
    actorName: opt(s),
    subjectUserId: opt(s),
    subjectName: opt(s),
    subjects: n,
    kind: openCode(ACCESS_KINDS),
    rangeFrom: opt(s),
    rangeTo: opt(s),
    ip: opt(s),
    channel: opt(s),
    at: s,
  })
  .loose();
export type AccessAudit = z.infer<typeof accessAuditSchema>;

/* ---------------- workflow states (§11.7 / §11.8: GET /admin/tasks/states, /admin/expense-claims/states) ---------------- */
/** `WorkflowStateList` entry (same shape as GET /admin/plans/states): one per code and workflow version in use. */
export const workflowStateSchema = z.object({ code: s, labels: reqLabels, category: s, initial: b, terminal: b, version: n }).loose();
/** §11.12 VisitStateView (`GET /admin/visits/states`, published visit workflow order). */
export const visitStateSchema = z.object({ code: s, category: s, labels: reqLabels, color: opt(s), initial: b, terminal: b }).loose();
export type VisitState = z.infer<typeof visitStateSchema>;
export type WorkflowStateEntry = z.infer<typeof workflowStateSchema>;
const personRef = z.object({ id: s, name: opt(s) }).loose();
const anyRecord = z.record(z.string(), z.unknown());

/* ---------------- §6 visits (§11.6) ---------------- */
export const VISIT_SOURCES = ['PLANNED', 'UNPLANNED'] as const;
const visitRowShape = {
  id: s,
  date: s,
  sequence: opt(n),
  userId: s,
  userName: opt(s),
  customerId: s,
  customerCode: opt(s),
  customerName: opt(s),
  purposeCode: opt(s),
  status: s,
  statusLabels: reqLabels,
  statusCategory: opt(s),
  source: openCode(VISIT_SOURCES),
  checkInAt: opt(s),
  checkOutAt: opt(s),
  completedAt: opt(s),
  durationMin: opt(n),
  outcomeCodes: z.array(s),
  productive: b,
  radiusResult: opt(s),
  /** Phase 10 §11.8 (H8): why the check-in had no position (null: an older build did not say). */
  noFixReason: s.nullish(),
  checkInDistanceM: opt(n),
  /** B6d (P11-B173): the distance of somebody whose places I may not see is rounded up to 100 m (`rounded`) or only "more than" (`over`). */
  checkInDistanceRounded: z.literal(true).optional(),
  checkInDistanceOver: z.literal(true).optional(),
  flags: z.array(s),
  participantCount: n,
  planItemId: opt(s),
  carryForwardCount: n,
  /** P11-K75 (B5): the visit was moved to another day — listed, not counted; an older server omits it. */
  moved: z.boolean().nullish().transform((v) => v ?? false),
  exceptionId: opt(s),
  version: n,
};
export const visitRowSchema = z.object(visitRowShape).loose();
export type VisitRow = z.infer<typeof visitRowSchema>;
export const visitSummarySchema = z
  .object({
    date: s,
    planned: n,
    completed: n,
    plannedDone: n,
    unplannedDone: n,
    inProgress: n,
    missed: n,
    pending: n,
    unplanned: n,
    /** P11-K75 (B5): rejected unplanned visits, in no other count; null from an older server. */
    rejected: opt(n),
    productive: n,
    outOfRadius: n,
    evidenceMissing: n,
    byStatus: z.array(z.object({ status: s, labels: reqLabels, category: opt(s), count: n }).loose()),
    byUser: z.array(z.object({ userId: s, userName: opt(s), planned: n, completed: n, plannedDone: opt(n), unplannedDone: opt(n), missed: n, productive: n }).loose()),
  })
  .loose();
export type VisitSummary = z.infer<typeof visitSummarySchema>;
export const visitEventSchema = z
  .object({
    id: s,
    kind: s,
    at: s,
    clientAt: opt(s),
    lat: opt(n),
    lng: opt(n),
    accuracyM: opt(n),
    fromState: opt(s),
    toState: opt(s),
    actorUserId: opt(s),
    actorName: opt(s),
    source: s,
    data: anyRecord,
  })
  .loose();
export type VisitEvent = z.infer<typeof visitEventSchema>;
export const visitOutcomeSchema = z.object({ code: s, labels: reqLabels, value: opt(n), note: opt(s) }).loose();
export const PARTICIPANT_ROLES = ['PRIMARY', 'JOINT'] as const;
export const visitParticipantSchema = z.object({ userId: s, name: opt(s), role: z.enum(PARTICIPANT_ROLES), joinedAt: s, leftAt: opt(s) }).loose();
export const FOLLOW_UP_KINDS = ['VISIT', 'TASK'] as const;
export const visitDetailSchema = z
  .object({
    ...visitRowShape,
    notes: opt(s),
    missedReason: opt(s),
    checkInLat: opt(n),
    checkInLng: opt(n),
    checkInAccuracyM: opt(n),
    checkOutLat: opt(n),
    checkOutLng: opt(n),
    clientCheckInAt: opt(s),
    clientCheckOutAt: opt(s),
    /** B6d: places of this visit were left out, because I may not see where this person was. */
    positionsHidden: z.literal(true).optional(),
    customer: z.object({ id: s, code: opt(s), name: s, lat: opt(n), lng: opt(n), address: opt(s) }).loose(),
    events: z.array(visitEventSchema),
    outcomes: z.array(visitOutcomeSchema),
    form: opt(z.object({ formKey: s, formVersion: n, submissionId: s, values: anyRecord, schema: z.unknown() }).loose()),
    evidence: z.array(fileMetaSchema),
    participants: z.array(visitParticipantSchema),
    followUps: z.array(z.object({ kind: openCode(FOLLOW_UP_KINDS), id: opt(s), date: s, status: opt(s) }).loose()),
    planItem: opt(z.object({ id: s, planId: s, source: s, state: s, origin: opt(planItemOriginSchema) }).loose()),
    exception: opt(exceptionRowSchema),
    unplannedApproval: opt(z.object({ status: s, requestId: s }).loose()),
    customData: anyRecord,
  })
  .loose();
export type VisitDetail = z.infer<typeof visitDetailSchema>;

/* ---------------- §7 tasks (§11.7) ---------------- */
const taskRowShape = {
  id: s,
  batchId: s,
  title: s,
  categoryCode: s,
  priorityCode: opt(s),
  dueAt: s,
  overdue: b,
  status: s,
  statusLabels: reqLabels,
  statusCategory: opt(s),
  assignee: opt(personRef),
  assignedBy: opt(personRef),
  customer: opt(z.object({ id: s, name: s }).loose()),
  visitId: opt(s),
  planItemId: opt(s),
  territoryNodeId: opt(s),
  attachmentCount: n,
  commentCount: n,
  version: n,
  createdAt: s,
  updatedAt: s,
};
export const taskRowSchema = z.object(taskRowShape).loose();
export type TaskRow = z.infer<typeof taskRowSchema>;
export const taskActionSchema = z.object({ action: s, to: s, labels: reqLabels, reasonRequired: b, evidence: opt(anyRecord) }).loose();
export type TaskAction = z.infer<typeof taskActionSchema>;
/** §11.7 TaskHistoryEntry (oldest first); kind CREATED | TRANSITION | COMMENT | REASSIGNED | UPDATED | PROGRESS | OVERDUE. */
export const taskHistorySchema = z
  .object({
    id: s,
    kind: s,
    action: opt(s),
    fromState: opt(s),
    toState: opt(s),
    comment: opt(s),
    evidence: anyRecord,
    actorUserId: opt(s),
    actorName: opt(s),
    source: s,
    at: s,
    /** §11.14: escalate rows — who it went to and the level reached (null on other rows). */
    escalatedTo: opt(s),
    escalatedToName: opt(s),
    level: opt(n),
    /** The phone's operation id when the step came from the app (offline outbox); null from the web. */
    clientId: opt(s),
  })
  .loose();
export type TaskHistory = z.infer<typeof taskHistorySchema>;
export const taskEvidenceRuleSchema = z.object({ photo: b, gps: b, comment: b, minPhotos: n }).loose();
export const taskDetailSchema = z
  .object({
    ...taskRowShape,
    description: opt(s),
    actions: z.array(taskActionSchema),
    history: z.array(taskHistorySchema),
    attachments: z.array(fileMetaSchema),
    evidenceRule: taskEvidenceRuleSchema,
    customData: anyRecord,
    positionsHidden: z.literal(true).optional(),
  })
  .loose();
export type TaskDetail = z.infer<typeof taskDetailSchema>;
export const taskCreateResultSchema = z.object({ batchId: s, tasks: z.array(taskRowSchema) }).loose();

/* ---------------- §8 expenses (§11.8) ---------------- */
export const VIOLATION_CODES = ['OVER_CAP', 'NO_RECEIPT', 'DISTANCE_MISMATCH', 'DUPLICATE_RECEIPT', 'OUTSIDE_CLAIM_PERIOD', 'FUTURE_DATE', 'LATE_SUBMISSION', 'POLICY_MISSING'] as const;
export const violationSchema = z.object({ code: openCode(VIOLATION_CODES), policyId: opt(s), params: anyRecord, message: s }).loose();
export const expenseItemSchema = z
  .object({
    id: s,
    typeCode: s,
    date: s,
    amount: n,
    description: opt(s),
    distanceKm: opt(n),
    autoDistanceKm: opt(n),
    ratePerKm: opt(n),
    receiptFileIds: z.array(s),
    customerId: opt(s),
    visitId: opt(s),
    violations: z.array(violationSchema),
    approvedAmount: opt(n),
    comment: opt(s),
    customData: anyRecord,
  })
  .loose();
export type ExpenseItem = z.infer<typeof expenseItemSchema>;
const claimRowShape = {
  id: s,
  number: s,
  userId: s,
  userName: opt(s),
  periodFrom: s,
  periodTo: s,
  title: opt(s),
  status: s,
  statusLabels: reqLabels,
  statusCategory: opt(s),
  currency: s,
  totalAmount: n,
  approvedAmount: opt(n),
  itemCount: n,
  violationCount: n,
  approvalRequestId: opt(s),
  submittedAt: opt(s),
  decidedAt: opt(s),
  /** Round 3: the latest move into the current status by someone other than the claimant — their reason and name. */
  decisionComment: opt(s),
  decidedByName: opt(s),
  paidAt: opt(s),
  exportedAt: opt(s),
  version: n,
  createdAt: s,
  updatedAt: s,
};
export const claimRowSchema = z.object(claimRowShape).loose();
export type ClaimRow = z.infer<typeof claimRowSchema>;
/** §11.8 ExpenseClaimHistoryEntry (oldest first); kind CREATED | SAVED | TRANSITION | ADJUSTED | EXPORTED. */
export const claimHistorySchema = z
  .object({ id: s, kind: s, action: opt(s), fromState: opt(s), toState: opt(s), comment: opt(s), data: anyRecord, actorUserId: opt(s), actorName: opt(s), source: s, at: s })
  .loose();
export type ClaimHistory = z.infer<typeof claimHistorySchema>;
const claimShape = {
  ...claimRowShape,
  items: z.array(expenseItemSchema),
  /** §11.12: `allowsItemAdjustments` marks the moves that take per-item approved amounts. */
  actions: z.array(z.object({ action: s, to: s, labels: reqLabels, reasonRequired: b, allowsItemAdjustments: b }).loose()),
  customData: anyRecord,
  positionsHidden: z.literal(true).optional(),
};
/** §11.8 ExpenseClaim (row + items + actions). */
export const claimSchema = z.object(claimShape).loose();
/** §11.8 ExpenseClaimDetail (claim + history). */
export const claimDetailSchema = z.object({ ...claimShape, history: z.array(claimHistorySchema) }).loose();
export type ClaimDetail = z.infer<typeof claimDetailSchema>;
export const POLICY_PERIODS = ['PER_ITEM', 'PER_DAY', 'PER_MONTH'] as const;
export const expensePolicySchema = z
  .object({
    id: s,
    code: s,
    name: s,
    typeCode: s,
    appliesTo: z.object({ roleIds: strs, gradeCodes: strs }).loose(),
    period: z.enum(POLICY_PERIODS),
    capAmount: opt(n),
    ratePerKm: opt(n),
    receiptRequiredAbove: opt(n),
    distanceTolerancePct: n,
    effectiveFrom: s,
    effectiveTo: opt(s),
    active: b,
    version: n,
    updatedAt: s,
  })
  .loose();
export type ExpensePolicy = z.infer<typeof expensePolicySchema>;
/** §11.8 ExpenseExportRow (download through /files/:fileId/presign-download). */
export const expenseExportRowSchema = z
  .object({
    id: s,
    exportJobId: s,
    status: s,
    profile: s,
    format: s,
    rowCount: n,
    claimCount: n,
    fileId: opt(s),
    fileName: opt(s),
    markExported: b,
    createdBy: opt(personRef),
    createdAt: s,
  })
  .loose();
export type ExpenseExportRow = z.infer<typeof expenseExportRowSchema>;

/* ---------------- §10.1 team live (§11.10) ---------------- */
export const TEAM_FLAGS = ['LATE', 'NOT_CHECKED_IN', 'OFFLINE', 'GPS_OFF', 'MOCK_LOCATION', 'TASKS_OVERDUE', 'EXCEPTIONS_OPEN'] as const;
export const teamPersonSchema = z
  .object({
    userId: s,
    name: s,
    employeeCode: opt(s),
    levelName: opt(s),
    managerUserId: opt(s),
    depth: n,
    directReports: n,
    attendance: opt(z.object({ state: openCode(LIVE_ATTENDANCE_STATES), checkInAt: opt(s), lateMinutes: opt(n) }).loose()),
    tracking: opt(z.object({ status: openCode(TRACK_STATUSES), lastSeenAt: opt(s), batteryPct: opt(n) }).loose()),
    visits: opt(z.object({ planned: n, done: n, plannedDone: opt(n), unplannedDone: opt(n), missed: n, inProgress: n }).loose()),
    tasks: opt(z.object({ overdue: n }).loose()),
    exceptions: opt(z.object({ open: n }).loose()),
    flags: z.array(openCode(TEAM_FLAGS)),
  })
  .loose();
export type TeamPerson = z.infer<typeof teamPersonSchema>;
export const teamLiveSchema = z.object({ generatedAt: s, root: z.object({ id: s, name: s }).loose(), people: z.array(teamPersonSchema), total: n, page: n, pageSize: n }).loose();
export type TeamLive = z.infer<typeof teamLiveSchema>;
