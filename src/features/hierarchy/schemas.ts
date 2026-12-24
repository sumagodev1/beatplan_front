/**
 * Zod schemas of the Phase 5 API (PHASE5_CONTRACT.md, `/admin/hierarchy/*`): trees, levels with settings, nodes with
 * breadcrumbs, effective-dated assignments, unplaced people, quota usage, restructure preview / apply, history.
 * Every response is validated. The contract test (./contract.test.ts) keeps these exactly in line with the backend's
 * OpenAPI components (Hierarchy*).
 */
import { z } from 'zod';

const optLabel = z
  .string()
  .nullish()
  .transform((v) => v ?? undefined);
export const labelsSchema = z.object({
  en: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  hi: optLabel,
  mr: optLabel,
});
export type Labels = { en: string; hi?: string; mr?: string };

/** YYYY-MM-DD. */
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nstr = z.string().nullish().transform((v) => v ?? null);
const nint = z.number().int().nullish().transform((v) => v ?? null);

export const nodeStatusSchema = z.enum(['ACTIVE', 'INACTIVE']);
export type NodeStatus = z.infer<typeof nodeStatusSchema>;

/* §1 trees and levels */
export const treeSchema = z.object({
  key: z.string(),
  labels: labelsSchema,
  isSystem: z.boolean(),
  sort: z.number().int(),
  /** Bumped by every structural write; a restructure preview is bound to it. */
  version: z.number().int(),
  /** Entitlement `hierarchy.max_levels` (null = no limit). */
  maxLevels: nint,
  levelCount: z.number().int(),
  nodeCount: z.number().int(),
});
export type Tree = z.infer<typeof treeSchema>;
/**
 * Review L12: the two system trees every organization has (backend TREE_KEYS). The reporting line, the unplaced list
 * and the "placement" of a new person follow the reporting tree; the territory tree backs territory scopes. Kept in
 * one place — screens never compare literal tree keys.
 */
export const REPORTING_TREE = 'ORG_REPORTING';
export const TERRITORY_TREE = 'TERRITORY';

/** Level settings (data, §1). Unknown keys from newer servers are kept. */
export const levelSettingsSchema = z
  .object({
    planningResponsibility: z.boolean().optional(),
    approvalResponsibility: z.boolean().optional(),
    targetResponsibility: z.boolean().optional(),
    visibility: z.string().optional(),
    territoryScope: z.boolean().optional(),
    customerScope: z.boolean().optional(),
    directReportLimit: z.number().int().nullable().optional(),
    defaultRoleTemplateKeys: z.array(z.string()).optional(),
    effectiveFrom: z.string().nullable().optional(),
    allowSkipLevels: z.boolean().optional(),
  })
  .catchall(z.unknown());
export type LevelSettings = z.infer<typeof levelSettingsSchema>;

export const levelSchema = z.object({
  id: z.string(),
  treeKey: z.string(),
  key: z.string(),
  levelOrder: z.number().int(),
  /** 1-based position among the active levels (the quota's `level_order`); 0 for a retired level. */
  position: z.number().int(),
  labels: labelsSchema,
  active: z.boolean(),
  settings: levelSettingsSchema,
  /** Saved but unpublished settings (draft → preview → publish, §1). */
  draftSettings: levelSettingsSchema.nullish().transform((v) => v ?? null),
  version: z.number().int(),
  nodeCount: z.number().int(),
  userCount: z.number().int(),
});
export type Level = z.infer<typeof levelSchema>;
/**
 * Choices of the `visibility` level setting. The server keeps it as free text owned by the web (HierarchyLevelSettings,
 * max 64): these are the values this client offers (labels in i18n `h.levels.visibility.*`); a value it does not know is
 * kept and shown as is.
 */
export const LEVEL_VISIBILITY = ['SUBTREE', 'LEVEL', 'ORG'] as const;
/** PATCH level: the level plus, for drafted settings, the quota preview of what they would cause. */
export const levelUpdateResponseSchema = levelSchema.extend({
  preview: z
    .object({ violations: z.array(z.lazy(() => quotaViolationSchema)), nodesAffected: z.number().int(), usersAffected: z.number().int() })
    .nullish()
    .transform((v) => v ?? null),
});
export type LevelUpdateResponse = z.infer<typeof levelUpdateResponseSchema>;

/* §2 nodes */
export const nodeSchema = z.object({
  id: z.string(),
  treeKey: z.string(),
  levelId: z.string(),
  parentId: nstr,
  code: z.string(),
  name: z.string(),
  labels: labelsSchema,
  status: nodeStatusSchema,
  childCount: z.number().int(),
  assignmentCount: z.number().int(),
  version: z.number().int(),
  metadata: z.record(z.string(), z.unknown()),
  hasBoundary: z.boolean(),
  /** Descendant / ancestor traversal: distance from the start node. */
  depth: z.number().int().optional(),
});
export type HNode = z.infer<typeof nodeSchema>;

export const crumbSchema = z.object({ id: z.string(), code: z.string(), name: z.string(), levelId: z.string(), levelLabels: labelsSchema });
export type NodeCrumb = z.infer<typeof crumbSchema>;
/** GET /nodes/:id/ancestors: breadcrumb fields (code / level labels may be left out). */
export const ancestorSchema = crumbSchema.extend({ code: z.string().optional(), levelLabels: labelsSchema.optional() });
/** GET /nodes/:id: the node with its ancestors (root first, the node excluded). */
export const nodeDetailSchema = nodeSchema.extend({ breadcrumb: z.array(crumbSchema), levelLabels: labelsSchema });
export type NodeDetail = z.infer<typeof nodeDetailSchema>;

/** GET /trees/:tree/full (paged by level for big trees). */
export const fullTreeSchema = z.object({
  treeKey: z.string(),
  version: z.number().int(),
  asOf: nstr,
  levels: z.array(levelSchema),
  nodes: z.array(nodeSchema),
  nextCursor: nstr,
});
export type FullTree = z.infer<typeof fullTreeSchema>;

/* §3 assignments */
export const assignmentSchema = z.object({
  id: z.string(),
  treeKey: z.string(),
  nodeId: z.string(),
  nodeName: z.string(),
  nodeCode: z.string(),
  levelId: z.string(),
  userId: z.string(),
  userName: z.string(),
  employeeCode: nstr,
  roleId: nstr,
  roleName: nstr,
  isPrimary: z.boolean(),
  effectiveFrom: isoDate,
  effectiveTo: isoDate.nullish().transform((v) => v ?? null),
  version: z.number().int(),
});
export type Assignment = z.infer<typeof assignmentSchema>;

export const transferResultSchema = z.object({ closed: assignmentSchema.nullable(), opened: assignmentSchema });
export type TransferResult = z.infer<typeof transferResultSchema>;

export const unplacedSchema = z.object({
  userId: z.string(),
  name: z.string(),
  employeeCode: nstr,
  status: z.string(),
  roleNames: z.array(z.string()),
});
export type UnplacedUser = z.infer<typeof unplacedSchema>;

/* §5 quotas */
export const quotaKindSchema = z.enum(['maxUsersInLevel', 'maxUsersPerNode', 'maxChildNodes', 'directReportLimit', 'maxLevels']);
export type QuotaKind = z.infer<typeof quotaKindSchema>;
export const levelUsageSchema = z.object({
  levelId: z.string(),
  levelKey: z.string(),
  labels: labelsSchema,
  /** 1-based position among the active levels (the quota's `level_order`). */
  position: z.number().int(),
  nodes: z.number().int(),
  users: z.number().int(),
  maxUsersInLevel: nint,
  maxUsersPerNode: nint,
  maxChildNodes: nint,
  directReportLimit: nint,
  busiestNode: z.object({ id: z.string(), name: z.string(), users: z.number().int() }).nullish().transform((v) => v ?? null),
  widestNode: z.object({ id: z.string(), name: z.string(), children: z.number().int() }).nullish().transform((v) => v ?? null),
  /** Node of this level with the most direct reports (primary people on its child nodes): the directReportLimit meter. */
  mostDirectReports: z.object({ id: z.string(), name: z.string(), count: z.number().int() }).nullish().transform((v) => v ?? null),
});
export type LevelUsage = z.infer<typeof levelUsageSchema>;
export const quotaUsageSchema = z.object({
  trees: z.array(z.object({ treeKey: z.string(), maxLevels: nint, levelsUsed: z.number().int(), levels: z.array(levelUsageSchema) })),
});
export type QuotaUsage = z.infer<typeof quotaUsageSchema>;

export const quotaViolationSchema = z.object({
  quota: z.string(),
  limit: z.number().int(),
  current: z.number().int(),
  treeKey: z.string(),
  levelKey: nstr,
  nodeId: nstr,
  /** Stable level id (`levelKey` stays for display) and the day the limit would be broken (today, the write's start day or a later planned start day). */
  levelId: nstr,
  day: z.string(),
});
export type QuotaViolation = z.infer<typeof quotaViolationSchema>;

/* §6 restructure */
export const RESTRUCTURE_OPS = ['ADD_BOTTOM_LEVEL', 'INSERT_MIDDLE_LEVEL', 'COLLAPSE_MIDDLE_LEVEL', 'REMOVE_LEVEL'] as const;
export type RestructureOp = (typeof RESTRUCTURE_OPS)[number];

export const warningSchema = z.object({ code: z.string(), message: z.string(), params: z.record(z.string(), z.unknown()).nullish() });
export type PreviewWarning = z.infer<typeof warningSchema>;
export const impactSchema = z.object({
  nodesCreated: z.number().int(),
  nodesRemoved: z.number().int(),
  nodesMoved: z.number().int(),
  assignmentsClosed: z.number().int(),
  assignmentsOpened: z.number().int(),
  usersAffected: z.number().int(),
  usersLosingScope: z.number().int(),
  pendingApprovalsEscalated: z.number().int(),
  quotaViolations: z.array(quotaViolationSchema),
  warnings: z.array(warningSchema),
});
export type Impact = z.infer<typeof impactSchema>;
export const diffChangeSchema = z.object({
  type: z.enum(['LEVEL_ADDED', 'LEVEL_REMOVED', 'NODE_CREATED', 'NODE_REMOVED', 'NODE_MOVED', 'ASSIGNMENT_CLOSED', 'ASSIGNMENT_OPENED']),
  id: nstr,
  name: z.string(),
  from: nstr,
  to: nstr,
  /** ASSIGNMENT_CLOSED / ASSIGNMENT_OPENED: the person (Phase 6 addendum). */
  userId: nstr,
});
export type DiffChange = z.infer<typeof diffChangeSchema>;
export const levelRefSchema = z.object({ id: nstr, key: z.string(), labels: labelsSchema });
export const previewSchema = z.object({
  previewToken: z.string(),
  expiresAt: z.string(),
  treeVersion: z.number().int(),
  impact: impactSchema,
  /** `changes` holds at most 500 rows; `truncated` says there were more. */
  diff: z.object({ levelsBefore: z.array(levelRefSchema), levelsAfter: z.array(levelRefSchema), changes: z.array(diffChangeSchema), truncated: z.boolean().optional().default(false) }),
});
export type RestructurePreview = z.infer<typeof previewSchema>;

export const restructureOperationSchema = z.object({
  id: z.string(),
  treeKey: z.string(),
  operation: z.enum(RESTRUCTURE_OPS),
  status: z.enum(['APPLIED', 'FAILED']),
  reason: z.string(),
  params: z.record(z.string(), z.unknown()),
  impact: impactSchema,
  actorUserId: nstr,
  actorName: nstr,
  treeVersion: z.number().int(),
  durationMs: nint,
  createdAt: z.string(),
});
export type RestructureOperation = z.infer<typeof restructureOperationSchema>;

export const historyRowSchema = z.object({
  id: z.string(),
  treeKey: z.string(),
  treeVersion: z.number().int(),
  action: z.string(),
  entityId: nstr,
  /** Structured parameters (ids, codes, names, dates) — the text is built with i18n by `action`; `summary` is the English fallback. */
  params: z.record(z.string(), z.unknown()),
  summary: z.string(),
  reason: nstr,
  actorUserId: nstr,
  actorName: nstr,
  restructureOperationId: nstr,
  createdAt: z.string(),
});
export type HistoryRow = z.infer<typeof historyRowSchema>;

export const integritySchema = z.object({
  treeKey: z.string(),
  ok: z.boolean(),
  nodes: z.number().int(),
  closureRows: z.number().int(),
  missingRows: z.number().int(),
  extraRows: z.number().int(),
  wrongDepth: z.number().int(),
  orphans: z.number().int(),
  repaired: z.boolean(),
});
export type IntegrityReport = z.infer<typeof integritySchema>;
export const nodeDeletedSchema = z.object({ deleted: z.literal(true), id: z.string() });

/* request bodies */
export interface LevelInput {
  key: string;
  labels: Labels;
  settings?: LevelSettings;
}
export interface InsertGrouping {
  newNode: { code: string; name: string };
  childNodeIds: string[];
}
export type RestructureBody =
  | { operation: 'ADD_BOTTOM_LEVEL'; level: LevelInput; reason: string }
  | { operation: 'INSERT_MIDDLE_LEVEL'; aboveLevelId: string; level: LevelInput; grouping: InsertGrouping[]; reason: string }
  | { operation: 'COLLAPSE_MIDDLE_LEVEL'; levelId: string; reassign?: { userId: string; toNodeId: string }[]; reason: string }
  | {
      operation: 'REMOVE_LEVEL';
      levelId: string;
      reassign: { users: { userId: string; toNodeId: string }[]; customers: string; openItems: 'PARENT' };
      reason: string;
    };

/** Reasons are 1–500 characters on the server; the screens ask for at least this many (same rule as Phase 4). */
export { REASON_MIN } from '@/features/rbac/schemas';
