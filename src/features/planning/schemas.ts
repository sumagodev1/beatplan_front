/**
 * Response shapes of the Phase 8 API (PHASE8_CONTRACT §1–§6; §11 wins where it differs): planning periods, plans with
 * items / versions / change requests, builder support (candidates, templates, recurrences, impact), daily publish,
 * targets with allocations and achievement, exceptions with actions and carry-forward chains, absence replanning,
 * issues and the week closure. Objects are `loose()` and optional fields `nullish()` so additive server fields never
 * break the screens; the in-browser mock (./mock) answers with exactly these shapes.
 */
import { z } from 'zod';
import { systemReasonSchema } from '@/features/handover/systemReason';

const n = z.number();
const s = z.string();
const opt = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? null);
export const labelsSchema = z.object({ en: s.optional(), hi: s.optional(), mr: s.optional() }).loose();
export type Labels = z.infer<typeof labelsSchema>;
const labels = labelsSchema.nullish().transform((v) => v ?? {});
export const userRefSchema = z.object({ id: s, name: s }).loose();
export type UserRef = z.infer<typeof userRefSchema>;

/* ---------------- §11.1 planning periods ---------------- */
export const PERIOD_KINDS = ['MONTH', 'WEEK', 'DAY'] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];
export const periodSchema = z
  .object({
    id: s,
    kind: z.enum(PERIOD_KINDS),
    startDate: s,
    endDate: s,
    parentId: opt(s),
    status: z.enum(['OPEN', 'CLOSED']),
    label: s,
    closedAt: opt(s),
    /** User id of who closed it. */
    closedBy: opt(s),
    version: n,
  })
  .loose();
export type Period = z.infer<typeof periodSchema>;

/* ---------------- §11.1 plans ---------------- */
/** Plan kinds are the period kinds (monthly / weekly / daily plan). */
export const PLAN_KINDS = PERIOD_KINDS;
export type PlanKind = PeriodKind;
/** Item origin (§11.1): how the item came into the plan; carried / pending / reassigned items keep their history. */
/** Plan item sources the web knows (labels `p8.source.<CODE>`); the server may add more — any other reads "Other source". */
export const ITEM_SOURCES = ['GENERATED', 'MANUAL', 'CARRY_FORWARD', 'PENDING', 'REASSIGNED', 'RESCHEDULED', 'RECURRENCE', 'TEMPLATE', 'COPY', 'DUE', 'TASK', 'ISSUE', 'FOLLOW_UP'] as const;
export type ItemSource = (typeof ITEM_SOURCES)[number];
export const ITEM_TYPES = ['VISIT', 'COMMITMENT', 'ACTIVITY'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export const ITEM_STATES = ['PLANNED', 'EXECUTED', 'MISSED', 'PENDING', 'CARRIED_FORWARD', 'REASSIGNED', 'RESCHEDULED', 'CANCELLED'] as const;
export type ItemState = (typeof ITEM_STATES)[number];
export const LOCK_REASONS = ['PENDING_APPROVAL', 'SUBMITTED', 'APPROVED', 'LOCK_TIME', 'PERIOD_ENDED', 'COMPLETED', 'CANCELLED'] as const;
/** A workflow state as the screens show it (plan / issue workflow): key + labels + category (tone). */
export const stateSchema = z.object({ key: s, labels, category: s }).loose();
export type WfState = z.infer<typeof stateSchema>;
/** A workflow move the caller may make now (§11.1 `actions`). */
export const planActionSchema = z.object({ action: s, to: s, labels: labelsSchema, reasonRequired: z.boolean() }).loose();
export type PlanAction = z.infer<typeof planActionSchema>;

const planRowShape = {
  id: s,
  kind: z.enum(PERIOD_KINDS),
  periodId: s,
  periodStart: s,
  periodEnd: s,
  nodeId: opt(s),
  nodeName: opt(s),
  ownerUserId: opt(s),
  ownerName: opt(s),
  parentPlanId: opt(s),
  title: s,
  status: s,
  statusLabels: labelsSchema,
  statusCategory: s,
  workflowVersion: n,
  /** Items change only through a change request (`lockedReason` says why). */
  locked: z.boolean(),
  lockedReason: opt(s),
  itemCount: n,
  visitCount: n,
  submittedAt: opt(s),
  approvedAt: opt(s),
  publishedAt: opt(s),
  /** The plan's request on the approvals engine; `pendingApproval` = decide it in the approvals inbox. */
  approvalRequestId: opt(s),
  pendingApproval: z.boolean(),
  version: n,
  createdAt: s,
  updatedAt: s,
  /** §11.9: the owner made this plan themself (owner = creator), e.g. an own daily plan from the phone. */
  /** My own plan (§11.9.7: made through the phone's own-plan route and I am its owner). */
  ownPlan: z.boolean().optional(),
  /** §11.9.7: may the caller approve / reject this plan now (approver of the waiting request's current step, or the plan's approve transition). */
  canDecide: z.boolean().optional(),
  /** `plans.origin` (§11.9.7): OWN = the owner made it through the phone's own-plan route; the same for every caller. */
  origin: z.string().nullable().optional(),
};
export const planRowSchema = z.object(planRowShape).loose();
export type PlanRow = z.infer<typeof planRowSchema>;
/** The plan's workflow state as a badge reads it. */
export const planState = (p: Pick<PlanRow, 'status' | 'statusLabels' | 'statusCategory'>): WfState => ({ key: p.status, labels: p.statusLabels, category: p.statusCategory });

export const originMoveSchema = z
  .object({ action: s, fromDate: opt(s), toDate: opt(s), fromUserId: opt(s), toUserId: opt(s), reasonCode: opt(s), remark: opt(s), systemReason: systemReasonSchema, at: s })
  .loose();
export type OriginMove = z.infer<typeof originMoveSchema>;
/** Where a carried / pending / reassigned item started, and every move since (§11.1). */
export const planItemOriginSchema = z
  .object({ itemId: s, date: opt(s), userId: opt(s), userName: opt(s), planId: s, reasonCode: opt(s), carryForwardCount: n, moves: z.array(originMoveSchema) })
  .loose();
export type PlanItemOrigin = z.infer<typeof planItemOriginSchema>;
export const planItemSchema = z
  .object({
    id: s,
    planId: s,
    itemType: z.enum(ITEM_TYPES),
    userId: opt(s),
    userName: opt(s),
    customerId: opt(s),
    customerCode: opt(s),
    customerName: opt(s),
    customerLat: opt(n),
    customerLng: opt(n),
    beatId: opt(s),
    beatCode: opt(s),
    date: opt(s),
    endDate: opt(s),
    sequence: opt(n),
    timeFrom: opt(s),
    timeTo: opt(s),
    purposeCode: opt(s),
    priorityCode: opt(s),
    expectedOutcome: opt(s),
    taskRef: opt(s),
    targetRef: opt(s),
    metricCode: opt(s),
    value: opt(n),
    /** Commitments / activities (monthly plans: campaigns, strategic activities). */
    title: opt(s),
    /** A known ITEM_SOURCES code, or a newer one (never refused: the row still shows, the badge says "Other source"). */
    source: s,
    originItemId: opt(s),
    sourceItemId: opt(s),
    /** Phase 10 §11.4: the plannable issue a generated visit came from (source ISSUE). */
    originIssueId: opt(s),
    state: z.enum(ITEM_STATES),
    visitId: opt(s),
    visitStatus: opt(s),
    origin: opt(planItemOriginSchema),
    version: n,
  })
  .loose();
export type PlanItem = z.infer<typeof planItemSchema>;

/**
 * P11-C50 PlanLoadWarning: a day of a submitted plan over the limit, or with a customer twice, only because of work
 * others put into it. `code` stays a string: a code added later is shown in general words, never dropped.
 */
export const planLoadWarningSchema = z
  .object({
    code: s,
    date: opt(s),
    planned: opt(n),
    max: opt(n),
    customers: z
      .array(z.object({ id: s, name: opt(s) }).loose())
      .nullish()
      .transform((v) => v ?? []),
  })
  .loose();
export type PlanLoadWarning = z.infer<typeof planLoadWarningSchema>;
export const planVersionSchema = z
  .object({
    version: n,
    action: s,
    status: s,
    reason: opt(s),
    actorUserId: opt(s),
    actorName: opt(s),
    at: s,
    itemCount: n,
    warnings: z
      .array(planLoadWarningSchema)
      .nullish()
      .transform((v) => v ?? []),
  })
  .loose();
export type PlanVersion = z.infer<typeof planVersionSchema>;

export const CHANGE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
/** §11.1 change diff: items to add (PlanItemInput), item ids to remove, patches of items. */
export const changeDiffSchema = z
  .object({
    add: z
      .array(z.record(z.string(), z.unknown()))
      .nullish()
      .transform((v) => v ?? []),
    remove: z
      .array(s)
      .nullish()
      .transform((v) => v ?? []),
    update: z
      .array(z.object({ id: s, patch: z.record(z.string(), z.unknown()) }).loose())
      .nullish()
      .transform((v) => v ?? []),
  })
  .loose();
export type ChangeDiff = z.infer<typeof changeDiffSchema>;
export const changeRequestSchema = z
  .object({
    id: s,
    planId: s,
    planKind: z.enum(PERIOD_KINDS),
    planTitle: s,
    ownerUserId: opt(s),
    ownerName: opt(s),
    status: z.enum(CHANGE_STATUSES),
    reason: s,
    diff: changeDiffSchema,
    requestedBy: s,
    requestedByName: opt(s),
    approvalRequestId: opt(s),
    decidedBy: opt(s),
    decidedAt: opt(s),
    decisionComment: opt(s),
    planVersion: n,
    appliedVersion: opt(n),
    version: n,
    createdAt: s,
  })
  .loose();
export type ChangeRequest = z.infer<typeof changeRequestSchema>;

/** §11.9 PlanPolicyView: the plan owner's effective planning policy (the server enforces it; the client only previews). */
export const planPolicySchema = z.object({ maxVisitsPerDay: n, allowDuplicateVisits: z.boolean(), carryForwardEscalateAfter: n, reapproveOnEdit: z.boolean() }).loose();
export type PlanPolicy = z.infer<typeof planPolicySchema>;

export const planDetailSchema = z
  .object({
    ...planRowShape,
    notes: opt(s),
    customData: z
      .record(z.string(), z.unknown())
      .nullish()
      .transform((v) => v ?? {}),
    items: z.array(planItemSchema),
    actions: z.array(planActionSchema),
    /** Items may be changed directly; otherwise a change request is needed. */
    editable: z.boolean(),
    changeRequests: z.array(changeRequestSchema),
    versions: z.array(planVersionSchema),
    /** §11.9: the owner's effective planning policy. */
    policy: planPolicySchema,
  })
  .loose();
export type PlanDetail = z.infer<typeof planDetailSchema>;
/** The builder's plan: §11.1 WorkPlanDetail (day capacity and non-working days come from the §11.2 impact). */
export const planDetailWebSchema = planDetailSchema;
export type PlanDetailWeb = z.infer<typeof planDetailWebSchema>;

/** Item fields the web sends (PlanItemInput / PlanItemPatch). */
export interface PlanItemInput {
  itemType?: ItemType;
  customerId?: string | null;
  beatId?: string | null;
  date?: string | null;
  endDate?: string | null;
  sequence?: number | null;
  timeFrom?: string | null;
  timeTo?: string | null;
  purposeCode?: string | null;
  priorityCode?: string | null;
  expectedOutcome?: string | null;
  targetRef?: string | null;
  metricCode?: string | null;
  value?: number | null;
  title?: string | null;
}
export type PlanItemPatch = Omit<PlanItemInput, 'itemType'>;

/* ---------------- §11.2 generation, impact, candidates, copy / templates, recurrences, daily ---------------- */
export const SKIP_REASONS = ['CAPACITY', 'DUPLICATE', 'NON_WORKING', 'NOT_DUE', 'INACTIVE', 'NOT_REACHABLE', 'OUTSIDE_PERIOD'] as const;
export const generationSkipSchema = z.object({ customerId: s, date: s, reason: z.enum(SKIP_REASONS) }).loose();
export type GenerationSkip = z.infer<typeof generationSkipSchema>;
/** PlanGenerateResult and PlanBulkResult (copy / apply template): skips are reported, never silent. */
export const planBulkResultSchema = z.object({ added: n, skipped: z.array(generationSkipSchema), plan: planDetailSchema }).loose();
export type PlanBulkResult = z.infer<typeof planBulkResultSchema>;

export const NON_WORKING_REASONS = ['WEEKLY_OFF', 'HOLIDAY', 'ABSENCE', 'LEAVE', 'NOT_WORKING_DAY'] as const;
/** §11.2 PlanImpact: checks on the saved plan (GET); the builder applies the day capacity to its draft too. */
export const planImpactSchema = z
  .object({
    planId: s,
    ok: z.boolean(),
    days: z.array(z.object({ date: s, working: z.boolean(), reason: opt(s), planned: n, capacity: opt(n), overCapacity: z.boolean() }).loose()),
    capacity: z.array(z.object({ date: s, planned: n, max: opt(n) }).loose()),
    /** WEEK plans: why the owner's beats fill nothing (NO_BEATS / NO_DAYS / NO_DAY_LEFT / NO_CUSTOMERS). */
    beatGaps: z
      .array(z.object({ code: s, beatId: opt(s), beatName: opt(s) }).loose())
      .nullish()
      .transform((v) => v ?? []),
    /** All reasons; `beatGaps` holds the first 20. */
    beatGapsTotal: n.nullish(),
    duplicates: z.array(z.object({ date: s, customerId: s, itemIds: z.array(s) }).loose()),
    nonWorkingConflicts: z.array(z.object({ itemId: s, date: s, reason: s }).loose()),
    inactiveCustomers: z.array(z.object({ itemId: s, customerId: opt(s) }).loose()),
    policy: planPolicySchema,
    /** Carried / pending inputs that found no working day in the window (they wait, never lost). */
    waitingCarryForwards: n,
    /** PHASE9 §11.4: leave still waiting for a decision inside the plan window. */
    leavePending: z
      .array(z.object({ requestId: s, fromDate: s, toDate: s, typeCode: s, days: n }).loose())
      .nullish()
      .transform((v) => v ?? []),
    /** §11.10 MONTH plans: commitments above the node's share of the target; `blocking` = policy BLOCK (submit / approve → 409). */
    targetWarnings: z.array(z.object({ metricCode: s, targetId: s, allocationId: opt(s), parentValue: n, allocated: n, remaining: n, blocking: z.boolean() }).loose()),
  })
  .loose();
export type PlanImpact = z.infer<typeof planImpactSchema>;

export const candidateSchema = z
  .object({
    customerId: s,
    code: opt(s),
    name: s,
    lat: opt(n),
    lng: opt(n),
    category: opt(s),
    customerClass: opt(s),
    territoryNodeId: opt(s),
    beatIds: z.array(s),
    everyNDays: opt(n),
    lastVisitDate: opt(s),
    nextDueDate: opt(s),
    due: z.boolean(),
    plannedDates: z.array(s),
  })
  .loose();
export type Candidate = z.infer<typeof candidateSchema>;

export const templateItemSchema = z
  .object({
    weekday: n,
    customerId: s,
    sequence: opt(n),
    purposeCode: opt(s),
    priorityCode: opt(s),
    timeFrom: opt(s),
    timeTo: opt(s),
    expectedOutcome: opt(s),
  })
  .loose();
export const templateSchema = z
  .object({
    id: s,
    name: s,
    labels: labelsSchema,
    kind: s,
    ownerUserId: opt(s),
    items: z.array(templateItemSchema),
    itemCount: n,
    createdBy: opt(s),
    version: n,
    createdAt: s,
    updatedAt: s,
  })
  .loose();
export type PlanTemplate = z.infer<typeof templateSchema>;

export const RECURRENCE_KINDS = ['WEEKLY', 'EVERY_N_WEEKS', 'MONTHLY_DAY'] as const;
export type RecurrenceKind = (typeof RECURRENCE_KINDS)[number];
export const recurrenceSchema = z
  .object({
    id: s,
    ownerUserId: s,
    ownerName: opt(s),
    customerId: s,
    customerName: opt(s),
    pattern: z.enum(RECURRENCE_KINDS),
    weekday: opt(n),
    intervalWeeks: opt(n),
    dayOfMonth: opt(n),
    startDate: s,
    endDate: opt(s),
    purposeCode: opt(s),
    priorityCode: opt(s),
    timeFrom: opt(s),
    timeTo: opt(s),
    active: z.boolean(),
    version: n,
  })
  .loose();
export type Recurrence = z.infer<typeof recurrenceSchema>;

/* daily plans: DAY plans are WorkPlanRows (GET /admin/plans?kind=DAY&periodId=…) */
export const dailyGenerateResultSchema = z.object({ plans: n, items: n, started: n }).loose();
export type DailyGenerateResult = z.infer<typeof dailyGenerateResultSchema>;
export const dailyPublishResultSchema = z.object({ plans: n, visits: n, planIds: z.array(s) }).loose();
export type DailyPublishResult = z.infer<typeof dailyPublishResultSchema>;

/* ---------------- §11.3 targets ---------------- */
/** Target type (master `target_type` + metadata): unit CURRENCY | COUNT | PERCENT, aggregation SUM | AVG. */
export const targetTypeSchema = z.object({ code: s, labels: labelsSchema, unit: s, aggregation: s, kpiKey: opt(s) }).loose();
export type TargetType = z.infer<typeof targetTypeSchema>;
/** Target / Planned / Actual / Gap / Achievement % (null = not measured yet). */
export const targetAchievementSchema = z
  .object({
    typeCode: s,
    type: targetTypeSchema,
    target: opt(n),
    planned: opt(n),
    actual: opt(n),
    gap: opt(n),
    achievementPct: opt(n),
    /** §2.8 / §2.8b (B4b): why actual, gap or achievement are empty (NO_BASE, RETENTION, BUILDING, SCOPE, PARTIAL); any reason is kept. */
    reason: z.string().optional().catch(undefined),
    /** P11-B98 (B4b): why `planned` is null — NO_BASE: part of a month and no planned KPI of its own. Any reason is kept. */
    plannedReason: z.string().optional().catch(undefined),
    /** §2.8b (B4b): the actual leaves out people the caller can't see here (GPS measures). */
    hiddenPeople: z.literal(true).optional().catch(undefined),
    /** §2.7 (B4b): a closed period without a closed value of this node: the actual is today's. */
    closedValueAvailable: z.literal(false).optional().catch(undefined),
  })
  .loose();
export type TargetAchievement = z.infer<typeof targetAchievementSchema>;
export type Kpi = Pick<TargetAchievement, 'target' | 'planned' | 'actual' | 'gap' | 'achievementPct' | 'plannedReason' | 'reason' | 'hiddenPeople' | 'closedValueAvailable'>;
const targetRowShape = {
  id: s,
  periodId: s,
  periodKind: s,
  periodStart: s,
  periodEnd: s,
  periodLabel: s,
  nodeId: s,
  nodeName: opt(s),
  typeCode: s,
  type: targetTypeSchema,
  value: n,
  /** First-level allocations; `remaining` only for SUM types. */
  allocated: n,
  remaining: opt(n),
  /** State code of the published `target` workflow. */
  status: s,
  statusLabels: labelsSchema,
  statusCategory: s,
  /** §11.9: TARGET = the whole target; SHARE = the caller's share (value / allocated / remaining are the share's). */
  viewerScope: z.enum(['TARGET', 'SHARE']),
  /** Workflow moves the caller may make now. */
  actions: z.array(z.object({ action: s, to: s, labels: labelsSchema }).loose()),
  notes: opt(s),
  approvalRequestId: opt(s),
  publishedAt: opt(s),
  version: n,
  createdAt: s,
  updatedAt: s,
};
export const targetRowSchema = z.object(targetRowShape).loose();
export type TargetRow = z.infer<typeof targetRowSchema>;
export const targetAllocationSchema = z
  .object({
    id: s,
    parentAllocationId: opt(s),
    nodeId: opt(s),
    nodeName: opt(s),
    levelKey: opt(s),
    userId: opt(s),
    userName: opt(s),
    value: n,
    remaining: opt(n),
    childCount: n,
    version: n,
    updatedAt: s,
  })
  .loose();
export type TargetAllocation = z.infer<typeof targetAllocationSchema>;
/** §11.9: the caller's share when placed below the target's node (null = whole target). */
export const targetShareSchema = z.object({ allocationId: opt(s), nodeId: s, nodeName: opt(s), value: n, allocated: n, remaining: n }).loose();
export type TargetShare = z.infer<typeof targetShareSchema>;
/** §11.9: who the anchor's value may be split to (child nodes / people in scope) with their current allocation. */
export const allocatableSchema = z.object({ kind: z.enum(['NODE', 'USER']), nodeId: opt(s), userId: opt(s), name: s, levelKey: opt(s), allocationId: opt(s), value: opt(n) }).loose();
export type Allocatable = z.infer<typeof allocatableSchema>;
export const targetDetailSchema = z
  .object({
    ...targetRowShape,
    allocations: z.array(targetAllocationSchema),
    achievement: targetAchievementSchema,
    myShare: targetShareSchema.nullable(),
    allocatable: z.array(allocatableSchema),
  })
  .loose();
export type TargetDetail = z.infer<typeof targetDetailSchema>;
export const targetHistorySchema = z.object({ id: s, action: s, allocationId: opt(s), before: z.unknown(), after: z.unknown(), reason: opt(s), actorUserId: opt(s), actorName: opt(s), at: s }).loose();
export type TargetHistoryEntry = z.infer<typeof targetHistorySchema>;
export const achievementResultSchema = z
  .object({
    /** null = no period for that date (empty result). */
    periodId: opt(s),
    periodKind: s,
    periodStart: s,
    periodEnd: s,
    periodLabel: s,
    subjectKind: z.enum(['NODE', 'USER']),
    subjectId: s,
    subjectName: opt(s),
    items: z.array(targetAchievementSchema),
    kpis: z.array(z.object({ code: s, labels: labelsSchema, unit: s, value: opt(n) }).loose()),
    asOf: s,
    /** Week-closure snapshot: never rewritten. */
    frozen: z.boolean(),
  })
  .loose();
export type AchievementResult = z.infer<typeof achievementResultSchema>;

/* ---------------- §11.4 exceptions ---------------- */
/** §11.9 P8-B4: PLANNED_MOVE = a planned item moved ahead of time (POST /admin/plans/:id/items/move). */
export const EXCEPTION_KINDS = ['MISSED', 'PENDING', 'ABSENCE', 'PRESENT_NO_VISIT', 'PLANNED_MOVE'] as const;
export type ExceptionKind = (typeof EXCEPTION_KINDS)[number];
export const EXCEPTION_STATUSES = ['OPEN', 'ACTIONED', 'CLOSED'] as const;
export const EXCEPTION_ACTIONS = ['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD', 'CANCEL', 'ESCALATE', 'CLOSE'] as const;
export type ExceptionAction = (typeof EXCEPTION_ACTIONS)[number];
/** §11.9 ExceptionActionOption (master `exception_action`). */
export const exceptionActionOptionSchema = z.object({ action: s, labels: labelsSchema, reasonRequired: z.boolean(), dateRequired: z.boolean(), userRequired: z.boolean() }).loose();
export type ExceptionActionOption = z.infer<typeof exceptionActionOptionSchema>;
/** PHASE9 §11.11 `PendingAction`: what an exception / carry-forward does once its pending approval is granted. */
export const PENDING_ACTIONS = ['RESCHEDULE', 'REASSIGN', 'CARRY_FORWARD'] as const;
export const pendingActionSchema = z.object({ action: z.enum(PENDING_ACTIONS), userId: s, date: opt(s), reason: opt(s), remark: opt(s) }).loose();
export type PendingAction = z.infer<typeof pendingActionSchema>;
const exceptionRowShape = {
  id: s,
  kind: z.enum(EXCEPTION_KINDS),
  status: z.enum(EXCEPTION_STATUSES),
  userId: s,
  userName: opt(s),
  customerId: opt(s),
  customerName: opt(s),
  visitId: opt(s),
  /** The weekly plan item (canonical). */
  planItemId: opt(s),
  date: s,
  reasonCode: opt(s),
  remark: opt(s),
  ownerUserId: opt(s),
  ownerName: opt(s),
  escalationLevel: n,
  source: s,
  replanningEventId: opt(s),
  /** CARRY_FORWARD moves of the chain so far. */
  carryForwardCount: n,
  /** A carry-forward waiting for approval (other actions → 409 APPROVAL_PENDING). */
  pendingAction: opt(pendingActionSchema),
  approvalRequestId: opt(s),
  lastAction: opt(s),
  version: n,
  createdAt: s,
  updatedAt: s,
  /** §11.9: what the caller may do now (empty when not OPEN or an approval is pending). */
  availableActions: z.array(exceptionActionOptionSchema),
};
export const exceptionRowSchema = z.object(exceptionRowShape).loose();
/** §11.9 P8-B4 POST /admin/plans/:id/items/move: one PLANNED_MOVE exception per moved item + the plan after it. */
export const PLANNED_MOVE_ACTIONS = ['REASSIGN', 'RESCHEDULE'] as const;
export type PlannedMoveAction = (typeof PLANNED_MOVE_ACTIONS)[number];
export interface PlanItemsMoveInput {
  action: PlannedMoveAction;
  /** absent = every PLANNED visit of the plan from today */
  itemIds?: string[];
  date?: string;
  userId?: string;
  reason: string;
  remark?: string;
}
export type ExceptionRow = z.infer<typeof exceptionRowSchema>;
export const exceptionActionEntrySchema = z
  .object({
    id: s,
    action: s,
    params: z.record(z.string(), z.unknown()),
    newPlanItemId: opt(s),
    newVisitId: opt(s),
    newUserId: opt(s),
    newDate: opt(s),
    reason: opt(s),
    remark: opt(s),
    actorUserId: opt(s),
    actorName: opt(s),
    at: s,
  })
  .loose();
/** One step of the carry-forward chain (append-only; `toItemId` null while the week has no plan yet). */
export const carryRecordSchema = z
  .object({
    id: s,
    originItemId: opt(s),
    fromItemId: opt(s),
    /** PHASE9 §11.6: FOLLOW_UP of an unplanned visit (no plan item). */
    fromVisitId: opt(s),
    toItemId: opt(s),
    exceptionId: opt(s),
    decision: s,
    customerId: opt(s),
    customerName: opt(s),
    originalUserId: s,
    originalUserName: opt(s),
    originalDate: s,
    originalWeek: opt(s),
    newUserId: s,
    newUserName: opt(s),
    newDate: s,
    newWeek: opt(s),
    reasonCode: opt(s),
    remark: opt(s),
    /** P11-C65: HANDED_OVER beside an empty remark */
    systemReason: systemReasonSchema,
    chainCount: n,
    actorUserId: opt(s),
    /** PHASE9 §11.11: a reassignment waiting in the approvals inbox, and what it will do once approved. */
    pendingRequestId: opt(s),
    pendingAction: opt(pendingActionSchema),
    /** §11.12: optimistic version for reassign (409 VERSION_CONFLICT when stale). */
    version: n,
    at: s,
  })
  .loose();
export type CarryRecord = z.infer<typeof carryRecordSchema>;
export const exceptionDetailSchema = z
  .object({ ...exceptionRowShape, actions: z.array(exceptionActionEntrySchema), chain: z.array(carryRecordSchema), policy: z.object({ carryForwardEscalateAfter: n }).loose() })
  .loose();
/** §11.9 ExceptionCounts: one call, in the caller's scope. */
export const exceptionCountsSchema = z.object({ status: opt(s), byKind: z.record(z.string(), n), escalated: n, mine: n, total: n }).loose();
export type ExceptionCounts = z.infer<typeof exceptionCountsSchema>;
export type ExceptionDetail = z.infer<typeof exceptionDetailSchema>;
export const bulkActionResultSchema = z.array(
  z.object({ id: s, ok: z.boolean(), exception: opt(exceptionRowSchema), error: opt(z.object({ code: s, message: s, details: z.unknown() }).loose()) }).loose(),
);

/* ---------------- §11.5 absence replanning ---------------- */
export const REPLAN_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const;
export type ReplanStatus = (typeof REPLAN_STATUSES)[number];
const replanRowShape = {
  id: s,
  userId: s,
  userName: opt(s),
  fromDate: s,
  toDate: s,
  trigger: s,
  /** PHASE9 §11.4: set when the trigger is LEAVE. */
  leaveRequestId: opt(s),
  reason: opt(s),
  remark: opt(s),
  status: z.enum(REPLAN_STATUSES),
  ownerUserId: opt(s),
  ownerName: opt(s),
  affectedCount: n,
  openCount: n,
  version: n,
  createdAt: s,
  updatedAt: s,
  closedAt: opt(s),
};
export const replanEventSchema = z.object(replanRowShape).loose();
export type ReplanEvent = z.infer<typeof replanEventSchema>;
export const availabilitySchema = z.object({ userId: s, userName: s, days: z.array(z.object({ date: s, planned: n, capacity: n, free: n, available: z.boolean() }).loose()) }).loose();
export type Availability = z.infer<typeof availabilitySchema>;
export const SUGGESTION_BASES = ['SAME_BEAT', 'NEAREST', 'CAPACITY'] as const;
/** §11.8 M5: `customerId` / `customerName` name the outlet of the exception (the web groups ideas under it already). */
export const suggestionSchema = z
  .object({ exceptionId: s, customerId: s.nullish(), customerName: s.nullish(), userId: s, userName: s, date: s, basis: z.enum(SUGGESTION_BASES), distanceKm: opt(n), free: n })
  .loose();
export type Suggestion = z.infer<typeof suggestionSchema>;
export const replanDetailSchema = z
  .object({
    ...replanRowShape,
    /** One page (`page` / `pageSize` query, max 500). */
    affected: z.array(exceptionRowSchema),
    affectedTotal: n,
    affectedHasMore: z.boolean(),
    availability: z.array(availabilitySchema),
    suggestions: z.array(suggestionSchema),
  })
  .loose();
export type ReplanDetail = z.infer<typeof replanDetailSchema>;

/* ---------------- §11.5 issues ---------------- */
const personSchema = z.object({ id: s, name: s }).loose();
const issueShape = {
  id: s,
  typeCode: opt(s),
  title: s,
  description: opt(s),
  /** Workflow state code of the published `issue` workflow. */
  status: s,
  statusLabels: opt(labelsSchema),
  statusCategory: opt(s),
  /** null = raised by the system (e.g. repeated carry-forward). */
  raisedBy: opt(personSchema),
  owner: opt(personSchema),
  customerId: opt(s),
  visitId: opt(s),
  exceptionId: opt(s),
  escalationLevel: n,
  slaDueAt: opt(s),
  overdue: z.boolean(),
  resolvedAt: opt(s),
  commentCount: n,
  version: n,
  createdAt: s,
  updatedAt: s,
};
export const issueRowSchema = z.object(issueShape).loose();
export type IssueRow = z.infer<typeof issueRowSchema>;
export const ISSUE_COMMENT_KINDS = ['COMMENT', 'TRANSITION', 'ESCALATION', 'REMINDER'] as const;
export const issueCommentSchema = z.object({ id: s, kind: s, author: opt(personSchema), body: s, metadata: z.record(z.string(), z.unknown()), createdAt: s }).loose();
/** A move of the published `issue` workflow I may make now (labels may be null). */
export const issueActionSchema = z.object({ action: s, to: s, labels: opt(labelsSchema), reasonRequired: z.boolean() }).loose();
export const issueDetailSchema = z.object({ ...issueShape, actions: z.array(issueActionSchema), comments: z.array(issueCommentSchema), canComment: z.boolean() }).loose();
export type IssueDetail = z.infer<typeof issueDetailSchema>;
/** The issue's state as a workflow state for StateBadge. */
export const issueState = (i: Pick<IssueRow, 'status' | 'statusLabels' | 'statusCategory'>): WfState => ({ key: i.status, labels: i.statusLabels ?? {}, category: i.statusCategory ?? 'OPEN' });

/* ---------------- §11.6 week closure + summary ---------------- */
const figuresShape = {
  employees: n,
  planned: n,
  /** B4b (§13.B4b): planned visits whose day is over — the base of adherence in a running week; an older server omits it. */
  plannedToDate: opt(n),
  completed: n,
  missed: n,
  pending: n,
  carriedForward: n,
  rescheduled: n,
  reassigned: n,
  unplanned: n,
  sales: n,
  collection: n,
  coveragePct: opt(n),
  productivePct: opt(n),
  adherencePct: opt(n),
  target: opt(n),
  achievementPct: opt(n),
  gap: opt(n),
};
export const weekFiguresSchema = z.object(figuresShape).loose();
export type WeekFigures = z.infer<typeof weekFiguresSchema>;
export const weekNodeFiguresSchema = z.object({ ...figuresShape, nodeId: s, nodeName: s }).loose();
export const weekEmployeeFiguresSchema = z.object({ ...figuresShape, userId: s, userName: s, nodeId: opt(s), nodeName: opt(s) }).loose();
export type WeekEmployeeFigures = z.infer<typeof weekEmployeeFiguresSchema>;
export const WEEK_CLOSURE_STATUSES = ['RUNNING', 'DONE'] as const;
export const weekClosureRowSchema = z
  .object({
    id: s,
    periodId: s,
    periodStart: s,
    periodEnd: s,
    periodLabel: s,
    status: z.enum(WEEK_CLOSURE_STATUSES),
    /** null = closed by the maintenance job. */
    closedBy: opt(s),
    closedByName: opt(s),
    startedAt: s,
    finishedAt: opt(s),
    durationMs: opt(n),
    employees: n,
    pendingFlagged: n,
    carriedForward: n,
    plansCompleted: n,
    totals: z.record(z.string(), n),
    /** Milliseconds per closure step (ops information). */
    timings: z.record(z.string(), n),
    /** Figures are the caller's scope, not the whole organization. */
    scoped: z.boolean().optional(),
  })
  .loose();
export type WeekClosureRow = z.infer<typeof weekClosureRowSchema>;
export const weekSummarySchema = z
  .object({
    periodId: s,
    periodStart: s,
    periodEnd: s,
    periodLabel: s,
    /** false = live preview of an open week (same definitions). */
    frozen: z.boolean(),
    closure: opt(weekClosureRowSchema),
    totals: weekFiguresSchema,
    nodes: z.array(weekNodeFiguresSchema),
    employees: z.array(weekEmployeeFiguresSchema),
    total: n,
    page: n,
    pageSize: n,
  })
  .loose();
export type WeekSummary = z.infer<typeof weekSummarySchema>;

export const planItemsMoveResultSchema = z.object({ moved: z.array(exceptionRowSchema), plan: planDetailSchema }).loose();
export type PlanItemsMoveResult = z.infer<typeof planItemsMoveResultSchema>;

/**
 * §11.9.5: a plan waits for a decision on the plan itself (no approval request, submitted, still OPEN) — the owner's
 * manager approves or rejects it here; with a request it waits in the approvals inbox (`pendingApproval`).
 */
export const waitsOnPlan = (r: Pick<PlanRow, 'pendingApproval' | 'lockedReason' | 'statusCategory'>) => !r.pendingApproval && r.statusCategory === 'OPEN' && r.lockedReason === 'SUBMITTED';

/** The person made this daily plan themself on the phone (origin OWN; `ownPlan` when it is mine). */
// §11.9.7: `ownPlan` means "mine" (the phone's view); `origin` is what a manager reads.
export const madeByOwner = (r: { origin?: string | null; ownPlan?: boolean; kind: string }) => r.kind === 'DAY' && (r.origin === 'OWN' || r.ownPlan === true);
