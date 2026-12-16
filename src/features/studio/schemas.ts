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
  breaking: arr(z.object({ key: z.string(), reason: z.string() })),
  impact: z
    .object({
      records: z.number().int().optional(),
      recordsOnOlderVersions: z.number().int().optional(),
      submissions: z.number().int().optional(),
      pendingRequests: z.number().int().optional(),
      perState: arr(z.object({ stateKey: z.string(), count: z.number().int() })),
    })
    .loose(),
});
export type PublishResult = z.infer<typeof publishResultSchema>;

/* ---------------- §4 / §11.5 workflow ---------------- */
export const stateCategorySchema = z.enum(['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']);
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
  data: z.record(z.string(), z.unknown()),
  submittedBy: z.string(),
  submittedByName: nstr,
  operationId: z.string(),
  clientTime: nstr,
  createdAt: z.string(),
});
export type FormSubmission = z.infer<typeof formSubmissionSchema>;


/* ---------------- §5 approval rules ---------------- */
export const routeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('LEVELS_UP'), levels: z.number().int().min(1) }),
  z.object({ type: z.literal('ROLE_AT_ANCESTOR'), roleKey: z.string() }),
  z.object({ type: z.literal('USERS'), userIds: z.array(z.string()) }),
]);
export type Route = z.infer<typeof routeSchema>;
export const ruleStepSchema = z.object({
  route: routeSchema,
  mode: z.enum(['ANY', 'ALL']),
  slaHours: nnum,
});
export type RuleStep = z.infer<typeof ruleStepSchema>;

export const ruleBodySchema = z.object({
  entityKey: z.string(),
  /** Workflow transition key that triggers the rule (or an event key). */
  trigger: z.string(),
  condition: logic,
  priority: z.number().int(),
  steps: z.array(ruleStepSchema).min(1),
  reminderHours: z
    .array(z.number())
    .nullish()
    .transform((v) => v ?? []),
  escalation: z.enum(['NONE', 'NEXT_LEVEL', 'ORG_ADMIN']),
  allowDelegation: z.boolean(),
  fallback: z.enum(['ORG_ADMIN', 'NONE']),
  selfApproval: z.boolean(),
});
export type RuleBody = z.infer<typeof ruleBodySchema>;

export const approvalRuleSchema = z.object({
  key: z.string(),
  labels: labelsSchema,
  description: nstr,
  status: versionedStatusSchema,
  publishedVersion: nnum,
  hasDraftChanges: z.boolean(),
  draft: ruleBodySchema,
  published: ruleBodySchema.nullable(),
  versions: arr(versionRowSchema),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type ApprovalRule = z.infer<typeof approvalRuleSchema>;

export const ruleTestResultSchema = z.object({
  matched: z
    .object({ key: z.string(), labels: labelsSchema, version: z.number().int(), priority: z.number().int() })
    .nullable(),
  evaluated: z.array(z.object({ key: z.string(), matched: z.boolean(), reason: z.string() })),
  steps: z.array(
    z.object({
      index: z.number().int(),
      mode: z.enum(['ANY', 'ALL']),
      approvers: z.array(z.object({ userId: z.string(), name: z.string(), why: z.string() })),
      fallback: z.boolean(),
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
export const publishedEntitySchema = z.object({
  key: z.string(),
  labels: labelsSchema,
  pluralLabels: labelsSchema,
  icon: nstr,
  version: z.number().int(),
  definition: entityDefinitionSchema,
  can: entityCanSchema,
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

export const TRANSITION_OUTCOMES = ['APPLIED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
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
});
export type RecordWorkflowView = z.infer<typeof recordWorkflowViewSchema>;

export const transitionResultSchema = z.object({
  outcome: z.enum(['APPLIED', 'PENDING_APPROVAL']),
  replayed: z.boolean(),
  log: transitionLogSchema,
  record: entityRecordSchema,
});
export type TransitionResult = z.infer<typeof transitionResultSchema>;

/* ---------------- §5 approvals inbox ---------------- */
export const approverSchema = z.object({
  userId: z.string(),
  name: z.string(),
  why: nstr,
  decision: z
    .enum(['APPROVED', 'REJECTED', 'RETURNED'])
    .nullish()
    .transform((v) => v ?? null),
  viaDelegationFrom: nstr,
});
export const approvalStepSchema = z.object({
  index: z.number().int(),
  mode: z.enum(['ANY', 'ALL']),
  status: z.enum(['WAITING', 'PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'SKIPPED']),
  approvers: z.array(approverSchema),
  dueAt: nstr,
});
export type ApprovalStep = z.infer<typeof approvalStepSchema>;
export const approvalActionSchema = z.object({
  id: z.string(),
  type: z.enum(['APPROVE', 'REJECT', 'RETURN', 'DELEGATE', 'COMMENT', 'ESCALATE', 'REROUTE']),
  actorName: nstr,
  comment: nstr,
  toName: nstr,
  at: z.string(),
});
export const approvalRequestSchema = z.object({
  id: z.string(),
  entityKey: z.string(),
  entityLabels: labelsSchema,
  recordId: z.string(),
  recordTitle: z.string(),
  transitionKey: z.string(),
  transitionLabels: labelsSchema,
  ruleKey: z.string(),
  ruleVersion: z.number().int(),
  requesterId: z.string(),
  requesterName: z.string(),
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED']),
  currentStep: z.number().int(),
  stepCount: z.number().int(),
  dueAt: nstr,
  overdue: z.boolean(),
  /** Snapshot of the record's data when the request was raised. */
  summary: z
    .record(z.string(), z.unknown())
    .nullish()
    .transform((v) => v ?? {}),
  /** The caller may act now (pending step lists them, directly or by delegation). */
  canAct: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
export const approvalRequestDetailSchema = approvalRequestSchema.extend({
  steps: z.array(approvalStepSchema),
  actions: z.array(approvalActionSchema),
});
export type ApprovalRequestDetail = z.infer<typeof approvalRequestDetailSchema>;
export const bulkResultSchema = z.object({
  results: z.array(z.object({ requestId: z.string(), ok: z.boolean(), code: nstr, message: nstr })),
});
export type BulkResult = z.infer<typeof bulkResultSchema>;
export const delegationSchema = z.object({
  id: z.string(),
  fromUserId: z.string(),
  fromName: z.string(),
  toUserId: z.string(),
  toName: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  entityKeys: z.array(z.string()),
  active: z.boolean(),
  createdAt: z.string(),
});
export type Delegation = z.infer<typeof delegationSchema>;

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
