/**
 * Zod schemas of the Phase 6 API (PHASE6_CONTRACT §1–§5): masters and terminology, entity definitions and records,
 * forms, workflows, approval rules, the approvals inbox and custom fields. Every response is validated; unknown extra
 * keys from a newer server are ignored. Shapes follow §11 (backend notes) wherever it differs from the plan text.
 */
import { z } from 'zod';
import type { FormSchema, Logic as JsonLogic } from '@/features/forms/engine';

export type Labels = { en: string; hi?: string; mr?: string };
/** Tenant labels { en, hi?, mr? } (null / missing languages dropped). */
export const labelsSchema = z
  .object({ en: z.string().nullish(), hi: z.string().nullish(), mr: z.string().nullish() })
  .transform((l): Labels => ({ en: l.en ?? '', ...(l.hi ? { hi: l.hi } : {}), ...(l.mr ? { mr: l.mr } : {}) }));
const nstr = z
  .string()
  .nullish()
  .transform((v) => v ?? null);
const nnum = z
  .number()
  .nullish()
  .transform((v) => v ?? null);
const logic = z
  .unknown()
  .optional()
  .transform((v) => (v === undefined ? null : v) as JsonLogic | null);

/** A form-engine schema; the engine itself checks the details (checkSchema / validate). */
export const formSchemaSchema = z.custom<FormSchema>((v) => typeof v === 'object' && v !== null && Array.isArray((v as { fields?: unknown }).fields), 'form schema');

export const versionedStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'INACTIVE']);
export type DefinitionStatus = z.infer<typeof versionedStatusSchema>;

/* ---------------- §1 masters & terminology ---------------- */
export const masterListSchema = z.object({
  id: z.string(),
  key: z.string(),
  labels: labelsSchema,
  description: labelsSchema.nullish().transform((v) => v ?? { en: '' }),
  isSystem: z.boolean(),
  allowCustom: z.boolean(),
  parentListKey: nstr,
  sortOrder: z.number().int(),
  valueCount: z.number().int(),
  activeValueCount: z.number().int(),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type MasterList = z.infer<typeof masterListSchema>;

export const masterValueSchema = z.object({
  id: z.string(),
  listKey: z.string(),
  code: z.string(),
  labels: labelsSchema,
  color: nstr,
  metadata: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((v) => v ?? {}),
  parentValueId: nstr,
  sortOrder: z.number().int(),
  active: z.boolean(),
  isSystem: z.boolean(),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type MasterValue = z.infer<typeof masterValueSchema>;
export const masterListDetailSchema = masterListSchema.extend({ values: z.array(masterValueSchema) });
export type MasterListDetail = z.infer<typeof masterListDetailSchema>;
export const deletedSchema = z.object({ id: z.string(), deleted: z.literal(true) }).loose();

export const masterImportResultSchema = z.object({
  dryRun: z.boolean(),
  rows: z.number().int(),
  created: z.number().int(),
  updated: z.number().int(),
  unchanged: z.number().int(),
  errors: z.array(z.object({ row: z.number().int(), field: z.string(), code: z.string(), message: z.string() })),
});
export type MasterImportResult = z.infer<typeof masterImportResultSchema>;

export const termSchema = z.object({
  key: z.string(),
  group: z.string(),
  /** Sumago default labels (terminology catalogue). */
  defaultLabels: labelsSchema,
  /** The organization's override (null = the default is in use). */
  labels: z
    .object({ en: z.string().nullish(), hi: z.string().nullish(), mr: z.string().nullish() })
    .nullish()
    .transform((v) => (v ? { en: v.en ?? undefined, hi: v.hi ?? undefined, mr: v.mr ?? undefined } : null)),
  /** What clients show: the override per language, else the default. */
  effective: labelsSchema,
});
export type Term = z.infer<typeof termSchema>;
export const terminologySchema = z.object({ version: z.number().int(), terms: z.array(termSchema) });
export type Terminology = z.infer<typeof terminologySchema>;

/** §11.9.1 `GET /masters/:key/values` (any signed-in user): active values for filling a form. */
export const masterOptionSchema = z.object({
  id: z.string(),
  code: z.string(),
  labels: labelsSchema,
  color: nstr,
  metadata: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((v) => v ?? {}),
  parentValueId: nstr,
  parentCode: nstr,
  sortOrder: z.number().int(),
});
export type MasterOption = z.infer<typeof masterOptionSchema>;
export const masterOptionsSchema = z.object({ listKey: z.string(), labels: labelsSchema, parentListKey: nstr, values: z.array(masterOptionSchema) });
export type MasterOptions = z.infer<typeof masterOptionsSchema>;

/** §11.9.2 `GET /me/terminology?lang=` (any signed-in user): effective term per key in `language` + every language. */
export const meTerminologySchema = z.object({
  language: z.enum(['en', 'hi', 'mr']),
  fallbackLanguage: z.string().optional(),
  version: z.number().int(),
  configVersion: z.number().int(),
  terms: z.record(z.string(), z.string()),
  labels: z.record(z.string(), z.object({ en: z.string().nullish(), hi: z.string().nullish(), mr: z.string().nullish() })).optional(),
});
export type MeTerminology = z.infer<typeof meTerminologySchema>;

/* ---------------- §2 entity engine (§11.3) ---------------- */
const arr = <T extends z.ZodType>(s: T) =>
  z
    .array(s)
    .nullish()
    .transform((v) => (v ?? []) as z.output<T>[]);
/** LanguageLabels where every language is optional (descriptions). */
export const partialLabelsSchema = z
  .object({ en: z.string().nullish(), hi: z.string().nullish(), mr: z.string().nullish() })
  .nullish()
  .transform((l) => ({ ...(l?.en ? { en: l.en } : {}), ...(l?.hi ? { hi: l.hi } : {}), ...(l?.mr ? { mr: l.mr } : {}) }) as { en?: string; hi?: string; mr?: string });

export const versionRowSchema = z.object({
  version: z.number().int(),
  publishedAt: z.string(),
  publishedBy: nstr,
  reason: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
});
export type VersionRow = z.infer<typeof versionRowSchema>;

export const relationDefSchema = z.object({
  key: z.string(),
  labels: labelsSchema,
  /** `<entityKey>`, `customer` or `user`. */
  target: z.string(),
  cardinality: z.enum(['ONE', 'MANY']),
});
export type RelationDef = z.infer<typeof relationDefSchema>;

export const AUTO_NUMBER_RESETS = ['NEVER', 'YEARLY', 'MONTHLY'] as const;
/** EntityAutoNumber (§11.9.3): `{ field, pattern, prefix?, reset }`. */
export const autoNumberSchema = z.object({
  field: z.string(),
  pattern: z.string(),
  prefix: z.string().optional(),
  reset: z.enum(AUTO_NUMBER_RESETS).default('NEVER'),
});
export type AutoNumber = z.infer<typeof autoNumberSchema>;

export const stateCategorySchema = z.enum(['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']);
/** EntityDefinition (draft and published versions). */
export const entityDefinitionSchema = z.object({
  schema: formSchemaSchema,
  titleTemplate: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  searchFields: arr(z.string()),
  listColumns: arr(z.string()),
  relations: arr(relationDefSchema),
  workflowKey: nstr,
  nodeTreeKey: nstr,
  ownerMode: z
    .enum(['CREATOR', 'ASSIGNED'])
    .nullish()
    .transform((v) => v ?? 'CREATOR'),
  /** §11.8.2: records in these state categories cannot be edited (server default DONE, CANCELLED). */
  editPolicy: z.object({ lockedCategories: z.array(stateCategorySchema) }).optional(),
  /** §11.9.3: the server numbers this field on create (null / absent = no numbering). */
  autoNumber: autoNumberSchema
    .nullish()
    .transform((v) => v ?? null),
  /** Phase 10 §11.2: the owner's / creator's records of this entity sync to the phone (stored only when true). */
  mobileOffline: z.boolean().optional(),
});
export type EntityDefinition = z.infer<typeof entityDefinitionSchema>;

export const entitySummarySchema = z.object({
  id: z.string(),
  key: z.string(),
  labels: labelsSchema,
  pluralLabels: labelsSchema,
  icon: nstr,
  status: versionedStatusSchema,
  publishedVersion: nnum,
  hasDraftChanges: z.boolean(),
  recordCount: z.number().int(),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type EntitySummary = z.infer<typeof entitySummarySchema>;
export const entityDetailSchema = entitySummarySchema.extend({
  draft: entityDefinitionSchema,
  published: entityDefinitionSchema.nullable(),
  versions: z.array(versionRowSchema),
  permissions: arr(z.object({ key: z.string(), channel: z.string() })),
});
export type EntityDetail = z.infer<typeof entityDetailSchema>;

export const definitionDiffSchema = z.object({
  added: z.array(z.string()),
  removed: z.array(z.string()),
  changed: z.array(z.object({ key: z.string(), changes: z.array(z.string()) })),
});
/** Publish result (dryRun = the impact preview): entity / form (§11.3–§11.4); workflow and rule use the same shape. */
export const publishResultSchema = z.object({
  dryRun: z.boolean(),
  fromVersion: nnum,
  toVersion: z.number().int(),
  diff: definitionDiffSchema,
  breaking: arr(z.object({ key: z.string(), reason: z.string(), params: z.record(z.string(), z.unknown()).optional() })),
  impact: z
    .object({
      records: z.number().int().optional(),
      recordsOnOlderVersions: z.number().int().optional(),
      /** §11.8.2: records per entity version, and repeated values of fields that become unique. */
      byVersion: arr(z.object({ version: z.number().int(), records: z.number().int() })),
      duplicates: arr(z.object({ field: z.string(), values: z.array(z.string()) })),
      submissions: z.number().int().optional(),
      pendingRequests: z.number().int().optional(),
      perState: arr(z.object({ stateKey: z.string(), count: z.number().int() })),
    })
    .loose(),
});
export type PublishResult = z.infer<typeof publishResultSchema>;

/* ---------------- §4 / §11.5 workflow ---------------- */
export type StateCategory = z.infer<typeof stateCategorySchema>;
export const STATE_CODE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const ACTION_RE = /^[a-z][a-z0-9_]{0,63}$/;
export const WORKFLOW_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
/** WorkflowState (§11.5): optional fields are omitted, never null (the server refuses null). */
export const wfStateSchema = z.object({
  code: z.string(),
  category: stateCategorySchema,
  labels: labelsSchema,
  color: z.string().optional(),
  initial: z.boolean().optional(),
  terminal: z.boolean().optional(),
  /** §11.9.6 side effects queued when a record really enters / leaves this state (≤ 10 each). */
  onEnter: z.array(z.lazy(() => sideEffectSchema)).optional(),
  onExit: z.array(z.lazy(() => sideEffectSchema)).optional(),
});
export type WfState = z.infer<typeof wfStateSchema>;

export const SIDE_EFFECT_TYPES = ['notify', 'createTask', 'startSla', 'webhook'] as const;
export const sideEffectSchema = z.object({
  type: z.enum(SIDE_EFFECT_TYPES),
  config: z.record(z.string(), z.unknown()).default({}),
});
export type SideEffect = z.infer<typeof sideEffectSchema>;

export const evidenceSchema = z.object({
  photo: z.boolean().optional(),
  gps: z.boolean().optional(),
  signature: z.boolean().optional(),
  comment: z.boolean().optional(),
  /** Published form key whose values must be sent (formValues). */
  form: z.string().optional(),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const wfTransitionSchema = z.object({
  from: z.string(),
  to: z.string(),
  action: z.string(),
  labels: labelsSchema.optional(),
  /** Any-of permission keys; none = entity.<key>.update. */
  permissions: z.array(z.string()).optional(),
  guard: z.unknown().optional(),
  evidence: evidenceSchema.optional(),
  reasonRequired: z.boolean().optional(),
  sideEffects: z.array(sideEffectSchema).optional(),
  approvalRule: z.string().optional(),
  rejectTo: z.string().optional(),
});
export type WfTransition = z.infer<typeof wfTransitionSchema>;

export const workflowDefinitionSchema = z.object({ states: z.array(wfStateSchema), transitions: z.array(wfTransitionSchema) });
export type WorkflowDefinition = z.infer<typeof workflowDefinitionSchema>;

export const workflowSummarySchema = z.object({
  key: z.string(),
  labels: labelsSchema,
  publishedVersion: nnum,
  hasDraftChanges: z.boolean(),
  /** Draft version for PATCH / publish (0 = no draft yet). */
  version: z.number().int(),
  stateCount: z.number().int(),
  usedBy: z.array(z.string()),
  updatedAt: z.string(),
});
export type WorkflowSummary = z.infer<typeof workflowSummarySchema>;
export const workflowDetailSchema = workflowSummarySchema.extend({
  draft: workflowDefinitionSchema.nullable(),
  published: workflowDefinitionSchema.nullable(),
  versions: z.array(z.object({ version: z.number().int(), publishedAt: z.string(), publishedBy: nstr, reason: nstr })),
});
export type WorkflowDetail = z.infer<typeof workflowDetailSchema>;
export const workflowPublishResultSchema = z.object({
  dryRun: z.boolean(),
  fromVersion: nnum,
  toVersion: z.number().int(),
  diff: z.object({ statesAdded: z.array(z.string()), statesRemoved: z.array(z.string()), transitionsAdded: z.array(z.string()), transitionsRemoved: z.array(z.string()) }),
  impact: z.object({ records: z.number().int(), byVersionState: z.array(z.object({ version: z.number().int(), state: nstr, records: z.number().int() })) }),
});
export type WorkflowPublishResult = z.infer<typeof workflowPublishResultSchema>;

/* ---------------- §3 forms (§11.4) ---------------- */
export const formSummarySchema = z.object({
  id: z.string(),
  key: z.string(),
  labels: labelsSchema,
  description: partialLabelsSchema,
  purpose: z.string(),
  entityKey: nstr,
  status: versionedStatusSchema,
  publishedVersion: nnum,
  hasDraftChanges: z.boolean(),
  submissionCount: z.number().int(),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type FormSummary = z.infer<typeof formSummarySchema>;
export const formDetailSchema = formSummarySchema.extend({
  draft: formSchemaSchema,
  published: formSchemaSchema.nullable(),
  versions: z.array(versionRowSchema),
});
export type FormDetail = z.infer<typeof formDetailSchema>;
export const publishedFormSchema = z.object({
  key: z.string(),
  labels: labelsSchema,
  description: partialLabelsSchema,
  purpose: z.string(),
  entityKey: nstr,
  version: z.number().int(),
  schema: formSchemaSchema,
  publishedAt: z.string(),
});
export type PublishedForm = z.infer<typeof publishedFormSchema>;
export const formSubmissionSchema = z.object({
  id: z.string(),
  formKey: z.string(),
  formVersion: z.number().int(),
  entityKey: nstr,
  recordId: nstr,
  customerId: nstr,
  /** Round 3: the customer's name (visit form answers keep the visit's customer). */
  customerName: nstr,
  data: z.record(z.string(), z.unknown()),
  positionsHidden: z.literal(true).optional(),
  submittedBy: z.string(),
  submittedByName: nstr,
  operationId: z.string(),
  clientTime: nstr,
  createdAt: z.string(),
});
export type FormSubmission = z.infer<typeof formSubmissionSchema>;


/* ---------------- §11.6 approval rules ---------------- */
export const RULE_KEY_RE = /^[a-z][a-z0-9_]{1,63}$/;
export const routeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('LEVELS_UP'), levels: z.number().int().min(1).max(15) }),
  z.object({ type: z.literal('ROLE_AT_ANCESTOR'), roleKey: z.string() }),
  z.object({ type: z.literal('USERS'), userIds: z.array(z.string()) }),
]);
export type Route = z.infer<typeof routeSchema>;
/** `ORG_ADMIN` = the organization's fallback approver roles (approval settings, default Org Admin). */
export const ESCALATIONS = ['NEXT_LEVEL', 'ORG_ADMIN', 'NONE'] as const;
export const ruleStepSchema = z.object({
  route: routeSchema,
  mode: z.enum(['ANY', 'ALL']).default('ANY'),
  slaHours: nnum,
  reminderHours: z
    .array(z.number())
    .nullish()
    .transform((v) => v ?? []),
  escalation: z.enum(ESCALATIONS).default('NEXT_LEVEL'),
});
export type RuleStep = z.infer<typeof ruleStepSchema>;
/** ApprovalRuleDefinition (§11.6). */
export const ruleDefinitionSchema = z.object({
  triggerActions: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
  condition: logic,
  priority: z.number().int().default(0),
  treeKey: z.string().default('ORG_REPORTING'),
  steps: z.array(ruleStepSchema).min(1).max(15),
  delegationAllowed: z.boolean().default(true),
  selfApproval: z.enum(['FORBIDDEN', 'ALLOWED']).default('FORBIDDEN'),
});
export type RuleDefinition = z.infer<typeof ruleDefinitionSchema>;
export const ruleSummarySchema = z.object({
  id: z.string(),
  key: z.string(),
  labels: labelsSchema,
  entityKey: z.string(),
  status: versionedStatusSchema,
  publishedVersion: nnum,
  hasDraftChanges: z.boolean(),
  priority: z.number().int(),
  triggerActions: z.array(z.string()),
  pendingRequests: z.number().int(),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type RuleSummary = z.infer<typeof ruleSummarySchema>;
export const ruleWarningSchema = z.object({ path: z.string(), code: z.string(), params: z.record(z.string(), z.unknown()).optional() });
export type RuleWarning = z.infer<typeof ruleWarningSchema>;
export const ruleDetailSchema = ruleSummarySchema.extend({
  /** §11.8.4: non-blocking (trigger actions / condition fields the entity's workflow / schema do not have). */
  warnings: arr(ruleWarningSchema),
  draft: ruleDefinitionSchema,
  published: ruleDefinitionSchema.nullable(),
  versions: z.array(z.object({ version: z.number().int(), publishedAt: z.string(), publishedBy: nstr, reason: nstr })),
});
export type RuleDetail = z.infer<typeof ruleDetailSchema>;
/** Why a person is an approver: code + params (the client writes the sentence). */
export const approverReasonSchema = z.object({ code: z.string(), params: z.record(z.string(), z.unknown()).default({}) });
export type ApproverReason = z.infer<typeof approverReasonSchema>;
export const RULE_TEST_REASONS = ['MATCHED', 'TRIGGER_MISMATCH', 'CONDITION_FALSE', 'CONDITION_ERROR', 'LOWER_PRIORITY'] as const;
export const ruleTestResultSchema = z.object({
  matched: z.object({ ruleKey: z.string(), version: nnum, priority: z.number().int() }).nullable(),
  candidates: z.array(z.object({ ruleKey: z.string(), matched: z.boolean(), reason: z.string() })),
  requester: z.object({ id: z.string(), name: z.string(), nodeId: nstr, nodeName: nstr }),
  steps: z.array(
    z.object({
      index: z.number().int(),
      mode: z.enum(['ANY', 'ALL']),
      slaHours: nnum,
      approvers: z.array(z.object({ userId: z.string(), name: z.string(), via: z.string(), reason: approverReasonSchema })),
    }),
  ),
});
export type RuleTestResult = z.infer<typeof ruleTestResultSchema>;

/* ---------------- records (§11.3) ---------------- */
export const entityRecordSchema = z.object({
  id: z.string(),
  entityKey: z.string(),
  entityVersion: z.number().int(),
  title: z.string(),
  data: z.record(z.string(), z.unknown()),
  nodeId: nstr,
  ownerUserId: nstr,
  workflowKey: nstr,
  workflowVersion: nnum,
  stateKey: nstr,
  pendingApprovalRequestId: nstr,
  /** §11.8.2: fields locked after an approval (`'*'` = every field). */
  lockedFields: arr(z.string()),
  /** §11.7.1: the definition's location field (`locationField`, else the first geo field), stored for near-me filters. */
  location: z.object({ lat: z.number(), lng: z.number(), accuracyM: z.number().nullish(), capturedAt: z.string().nullish() }).nullish(),
  version: z.number().int(),
  createdBy: nstr,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type EntityRecord = z.infer<typeof entityRecordSchema>;

export const entityRelationSchema = z.object({
  id: z.string(),
  relationKey: z.string(),
  target: z.string(),
  fromRecordId: z.string(),
  toId: z.string(),
  toTitle: nstr,
  createdAt: z.string(),
});
export type EntityRelation = z.infer<typeof entityRelationSchema>;

export const dataJobSchema = z.object({
  id: z.string(),
  kind: z.enum(['IMPORT', 'EXPORT']),
  entityKey: z.string(),
  status: z.enum(['QUEUED', 'RUNNING', 'DONE', 'FAILED']),
  dryRun: z.boolean(),
  result: z.object({
    rows: z.number().int(),
    created: z.number().int(),
    errors: z.array(z.object({ row: z.number().int(), path: z.string(), code: z.string() })),
  }),
  createdBy: nstr,
  createdAt: z.string(),
  finishedAt: nstr,
});
export type DataJob = z.infer<typeof dataJobSchema>;

export const entityCanSchema = z.object({ view: z.boolean(), create: z.boolean(), update: z.boolean(), delete: z.boolean(), export: z.boolean(), import: z.boolean() });
/** GET /entities — active entities the caller may view, with the current definition. */
export const publishedWorkflowStateSchema = z.object({
  code: z.string(),
  labels: labelsSchema,
  category: z.string(),
  color: nstr,
  initial: z.boolean(),
  terminal: z.boolean(),
  retired: z.boolean(),
});
export const publishedWorkflowSchema = z.object({
  key: z.string(),
  version: z.number().int(),
  states: z.array(publishedWorkflowStateSchema),
  transitions: z.array(z.object({ action: z.string(), from: z.string(), to: z.string(), labels: labelsSchema })),
});
export type PublishedWorkflow = z.infer<typeof publishedWorkflowSchema>;
export const publishedEntitySchema = z.object({
  key: z.string(),
  labels: labelsSchema,
  pluralLabels: labelsSchema,
  icon: nstr,
  version: z.number().int(),
  definition: entityDefinitionSchema,
  can: entityCanSchema,
  /** §11.10.1: the published workflow's states and transition labels for record users (null = no workflow). */
  workflow: publishedWorkflowSchema.nullish().transform((v) => v ?? null),
});
export type PublishedEntity = z.infer<typeof publishedEntitySchema>;

/* Workflow runtime on records (§11.5). */
export const availableTransitionSchema = z.object({
  action: z.string(),
  to: z.string(),
  labels: partialLabelsSchema,
  evidence: evidenceSchema.loose(),
  reasonRequired: z.boolean(),
  /** An approval rule applies: the record waits for approval instead of moving. */
  needsApproval: z.boolean(),
});
export type AvailableTransition = z.infer<typeof availableTransitionSchema>;

export const TRANSITION_OUTCOMES = ['APPLIED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED'] as const;
export const transitionLogSchema = z.object({
  id: z.string(),
  action: z.string(),
  fromState: nstr,
  toState: nstr,
  outcome: z.enum(TRANSITION_OUTCOMES),
  actorUserId: nstr,
  actorName: nstr,
  comment: nstr,
  evidence: z.record(z.string(), z.unknown()),
  submissionId: nstr,
  approvalRequestId: nstr,
  workflowVersion: z.number().int(),
  createdAt: z.string(),
});
export type TransitionLog = z.infer<typeof transitionLogSchema>;

export const recordWorkflowViewSchema = z.object({
  workflowKey: nstr,
  workflowVersion: nnum,
  state: z.object({ code: z.string(), labels: partialLabelsSchema, category: z.string(), color: nstr }).nullable(),
  pendingApprovalRequestId: nstr,
  available: z.array(availableTransitionSchema),
  history: z.array(transitionLogSchema),
  /** §4.2d (P11-B192): a place in the evidence of a step is left out, because I may not see where that person was. */
  positionsHidden: z.literal(true).optional(),
});
export type RecordWorkflowView = z.infer<typeof recordWorkflowViewSchema>;

export const transitionResultSchema = z.object({
  outcome: z.enum(['APPLIED', 'PENDING_APPROVAL']),
  replayed: z.boolean(),
  log: transitionLogSchema,
  record: entityRecordSchema,
});
export type TransitionResult = z.infer<typeof transitionResultSchema>;

/* ---------------- §11.6 approvals inbox ---------------- */
export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
const userRef = z.object({ id: z.string(), name: z.string() });
/**
 * Simulator run 2 (§11.11): the parts a request title is built from — the person, the customer, a number, how the
 * period reads (with `period`), and a title the person typed (`text`; null when the title is only derived parts).
 * `title` stays for older clients and is never shown raw.
 */
export const approvalTitlePartsSchema = z.object({
  personName: nstr,
  customerName: nstr,
  number: nstr,
  periodKind: z.enum(['DAY', 'WEEK', 'MONTH', 'RANGE']).nullish().transform((v) => v ?? null),
  text: nstr,
});
export type ApprovalTitleParts = z.infer<typeof approvalTitlePartsSchema>;
/** Simulator run 2 N4: the stops of a plan request, ordered by day then sequence (at most 500). */
export const approvalPlanStopSchema = z.object({
  itemId: z.string(),
  date: nstr,
  sequence: nnum,
  customerId: nstr,
  customerName: nstr,
  customerCode: nstr,
  city: nstr,
  areaName: nstr,
  purposeCode: nstr,
  timeFrom: nstr,
  timeTo: nstr,
});
export type ApprovalPlanStop = z.infer<typeof approvalPlanStopSchema>;
/** PHASE9 §11.13: structured facts of the record (master codes, ISO dates; all nullable) — the client words them. */
export const approvalFactsSchema = z
  .object({
    leaveTypeCode: nstr,
    from: nstr,
    to: nstr,
    date: nstr,
    days: nnum,
    kindCode: nstr,
    reasonCode: nstr,
    categoryCode: nstr,
    purposeCode: nstr,
    dueAt: nstr,
    number: nstr,
  })
  .partial()
  .loose();
export type ApprovalFacts = z.infer<typeof approvalFactsSchema>;
export const approvalInboxItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  entityKey: z.string(),
  recordId: z.string(),
  action: z.string(),
  fromState: nstr,
  toState: nstr,
  status: z.enum(APPROVAL_STATUSES),
  requester: userRef,
  ruleKey: z.string(),
  step: z.object({ index: z.number().int(), count: z.number().int(), mode: z.enum(['ANY', 'ALL']), dueAt: nstr, overdue: z.boolean() }),
  /** My pending part in the current step (null: not an approver now). */
  mine: z.object({ via: z.string(), delegatedFrom: userRef.nullable() }).nullable(),
  /** Request version: sent back with every action (409 REQUEST_CHANGED when it moved on). */
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** §11.7.3: names of the codes (`{}` when none — the client falls back to its own lookup / the key). */
  entityLabels: partialLabelsSchema.nullish(),
  actionLabels: partialLabelsSchema.nullish(),
  fromStateLabels: partialLabelsSchema.nullish(),
  toStateLabels: partialLabelsSchema.nullish(),
  ruleLabels: partialLabelsSchema.nullish(),
  /** PHASE9 §9: the period the request covers (plan, plan change, leave, claim, correction), its amount, whose request. */
  period: z.object({ start: z.string(), end: z.string(), label: z.string() }).nullish(),
  amount: z.object({ value: z.number(), currency: z.string() }).nullish(),
  subject: userRef.nullish(),
  facts: approvalFactsSchema.nullish(),
  titleParts: approvalTitlePartsSchema.nullish(),
});
export type ApprovalInboxItem = z.infer<typeof approvalInboxItemSchema>;
export const approvalStepViewSchema = z.object({
  index: z.number().int(),
  mode: z.enum(['ANY', 'ALL']),
  status: z.string(),
  startedAt: nstr,
  dueAt: nstr,
  escalationLevel: z.number().int().default(0),
  approvers: z.array(
    z.object({ userId: z.string(), name: z.string(), status: z.string(), via: z.string(), delegatedFrom: userRef.nullable(), reason: approverReasonSchema, decidedAt: nstr }),
  ),
});
export type ApprovalStepView = z.infer<typeof approvalStepViewSchema>;
export const approvalHistorySchema = z.object({
  id: z.string(),
  action: z.string(),
  stepIndex: nnum,
  actor: userRef.nullable(),
  onBehalfOf: userRef.nullable(),
  comment: nstr,
  details: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((v) => v ?? {}),
  createdAt: z.string(),
});
export type ApprovalHistory = z.infer<typeof approvalHistorySchema>;
export const approvalRequestDetailSchema = approvalInboxItemSchema.extend({
  ruleVersion: z.number().int(),
  comment: nstr,
  decidedAt: nstr,
  record: z.object({
    /** B6d (P11-B179): places in this record were left out (they are null), because I may not see where the person was. */
    positionsHidden: z.literal(true).optional(),
    id: z.string(),
    entityKey: z.string(),
    title: z.string(),
    /** §11.8.4: LIVE (current values), SNAPSHOT (as submitted), HIDDEN (no record data for you). */
    dataSource: z
      .enum(['LIVE', 'SNAPSHOT', 'HIDDEN'])
      .nullish()
      .transform((v) => v ?? 'LIVE'),
    data: z
      .record(z.string(), z.unknown())
      .nullish()
      .transform((v) => v ?? {}),
    stateKey: nstr,
    version: z.number().int(),
    formKey: z.string(),
    formVersion: z.number().int(),
  }),
  form: z.object({ key: z.string(), version: z.number().int(), schema: z.unknown().transform((v) => (v && typeof v === 'object' && Array.isArray((v as { fields?: unknown }).fields) ? (v as FormSchema) : null)) }),
  workflow: z.object({ key: nstr, version: nnum }),
  steps: z.array(approvalStepViewSchema),
  history: z.array(approvalHistorySchema),
  can: z.object({ approve: z.boolean(), reject: z.boolean(), return: z.boolean(), delegate: z.boolean(), comment: z.boolean(), cancel: z.boolean() }),
  planStops: z.array(approvalPlanStopSchema).nullish().transform((v) => v ?? null),
  planStopsTruncated: z.boolean().nullish().transform((v) => v ?? false),
});
export type ApprovalRequestDetail = z.infer<typeof approvalRequestDetailSchema>;
export const APPROVAL_ACTIONS = ['APPROVE', 'REJECT', 'RETURN', 'DELEGATE', 'COMMENT', 'CANCEL'] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];
export const approvalActionResultSchema = z.object({
  requestId: z.string(),
  action: z.enum(APPROVAL_ACTIONS),
  status: z.enum(APPROVAL_STATUSES),
  stepIndex: z.number().int(),
  replayed: z.boolean(),
  version: z.number().int(),
});
export type ApprovalActionResult = z.infer<typeof approvalActionResultSchema>;
/** §11.10.3 `ApprovalInboxCount`. */
export const approvalInboxCountSchema = z.object({ mine: z.number().int(), delegated: z.number().int(), overdue: z.number().int() });
export const bulkResultSchema = z.object({
  results: z.array(
    z.object({
      requestId: z.string(),
      ok: z.boolean(),
      status: z.enum(APPROVAL_STATUSES).nullable(),
      error: z.object({ code: z.string(), reason: nstr, message: z.string() }).nullable(),
    }),
  ),
});
export type BulkResult = z.infer<typeof bulkResultSchema>;
export const delegationSchema = z.object({
  id: z.string(),
  from: userRef,
  to: userRef,
  startsOn: z.string(),
  endsOn: z.string(),
  entityKeys: z.array(z.string()),
  reason: z.string(),
  status: z.enum(['ACTIVE', 'SCHEDULED', 'EXPIRED', 'REVOKED']),
  createdAt: z.string(),
});
export type Delegation = z.infer<typeof delegationSchema>;
/** §11.8.4 GET / PUT /approvals/settings. */
export const approvalSettingsSchema = z.object({ fallbackRoleKeys: z.array(z.string()), version: z.number().int(), updatedAt: nstr });
export type ApprovalSettings = z.infer<typeof approvalSettingsSchema>;

/* ---------------- custom fields of core objects (§11.3) ---------------- */
export const CUSTOM_FIELD_TARGETS = ['customer', 'user', 'visit', 'task', 'claim', 'plan'] as const;
export type CustomFieldTarget = (typeof CUSTOM_FIELD_TARGETS)[number];
const EMPTY_SCHEMA: FormSchema = { schemaVersion: 1, fields: [] };
export const customFieldsViewSchema = z.object({
  target: z.enum(CUSTOM_FIELD_TARGETS),
  /** 0 = no custom fields yet. */
  version: z.number().int(),
  schema: z.unknown().transform((v) => (v && typeof v === 'object' && Array.isArray((v as { fields?: unknown }).fields) ? (v as FormSchema) : EMPTY_SCHEMA)),
  publishedAt: nstr,
  /** Wired into the target's write APIs now (customer, user); others in Phases 7–9. */
  wired: z.boolean(),
});
export type CustomFieldsView = z.infer<typeof customFieldsViewSchema>;
