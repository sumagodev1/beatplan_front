/**
 * Zod schemas of the Phase 4 API (PHASE4_CONTRACT.md): permission catalogue, roles (state machine, channel,
 * scope, versions), role templates, access matrix, user role assignments, policies with Organization → Role →
 * Employee overrides and the effective policy with sources, and the server navigation. Every response is validated.
 */
import { z } from 'zod';

const optLabel = z
  .string()
  .nullish()
  .transform((v) => v ?? undefined);
/** LanguageLabels: every language is optional on the server; `en` falls back to ''. */
const labels = z.object({
  en: z
    .string()
    .nullish()
    .transform((v) => v ?? ''),
  hi: optLabel,
  mr: optLabel,
});
export type Labels = { en: string; hi?: string; mr?: string };
/** Optional labels (descriptions): the server sends `{}` when there are none → null. */
const optLabels = labels.nullish().transform((v) => (v && (v.en || v.hi || v.mr) ? v : null));

export const permissionChannelSchema = z.enum(['WEB', 'MOBILE', 'BOTH', 'PLATFORM']);
export const roleChannelSchema = z.enum(['WEB', 'MOBILE', 'BOTH', 'NONE']);
export const loginChannelSchema = z.enum(['WEB', 'MOBILE']);
export const roleStatusSchema = z.enum(['DRAFT', 'PENDING_CHANNEL_CONFIRMATION', 'ACTIVE', 'RECONFIRMATION_REQUIRED', 'INACTIVE']);
export const dataScopeSchema = z.enum(['OWN', 'REPORTING_SUBTREE', 'TERRITORY_SUBTREE', 'ORG']);

/* §1 catalogue */
export const catalogueItemSchema = z.object({
  key: z.string(),
  labels,
  descriptionLabels: optLabels,
  channel: permissionChannelSchema,
  sensitive: z.boolean(),
  moduleKey: z.string().nullish(),
  selectable: z.boolean(),
  unavailableReason: z.enum(['MODULE_NOT_ENABLED']).nullish(),
});
export type CatalogueItem = z.infer<typeof catalogueItemSchema>;
export const catalogueGroupSchema = z.object({ key: z.string(), labels, sortOrder: z.number(), permissions: z.array(catalogueItemSchema) });
export const catalogueSchema = z.object({
  catalogueVersion: z.number(),
  groups: z.array(catalogueGroupSchema),
});
export type Catalogue = z.infer<typeof catalogueSchema>;

/** CR-006: per permission, the broadest scope among the granting roles that hold it (and its depth limit). */
export const scopesByPermissionSchema = z.record(z.string(), z.object({ dataScope: dataScopeSchema, maxDepth: z.number().nullable() }));
export type ScopesByPermission = z.infer<typeof scopesByPermissionSchema>;

/* §3 roles */
export const roleRowSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  status: roleStatusSchema,
  dataScope: dataScopeSchema,
  calculatedChannel: roleChannelSchema,
  confirmedChannel: roleChannelSchema.nullable(),
  /** = confirmedChannel ?? 'NONE' (kept for the Phase 3 role pickers). */
  channel: z.string().optional(),
  /** When and by whom (user id) the channel was last confirmed. */
  confirmedAt: z.string().nullish(),
  confirmedBy: z.string().nullish(),
  isSystem: z.boolean(),
  templateKey: z.string().nullish(),
  /** §6: with several roles the highest priority wins per policy path. */
  policyPriority: z.number().default(0),
  permissionCount: z.number(),
  userCount: z.number(),
  /** Number of policy paths the role overrides (0 = none). */
  overrideCount: z.number().optional(),
  /** Audit close-out (CR-002): depth limit of a subtree scope (1 = direct reports); null = whole subtree. */
  scopeMaxDepth: z.number().nullish(),
  version: z.number(),
  updatedAt: z.string(),
});
export type RoleRow = z.infer<typeof roleRowSchema>;

/** Partial policy: only the paths that are set (`{ gps: { mode: 'LIVE' } }`). */
export const partialPolicySchema = z.record(z.string(), z.record(z.string(), z.unknown()));
export type PartialPolicy = z.infer<typeof partialPolicySchema>;

export const roleDetailSchema = roleRowSchema.extend({
  permissionKeys: z.array(z.string()),
  policyOverrides: partialPolicySchema.nullish(),
});
export type RoleDetail = z.infer<typeof roleDetailSchema>;

export const roleWriteResponseSchema = roleDetailSchema.extend({ revokedSessions: z.number().optional() });
export type RoleWriteResponse = z.infer<typeof roleWriteResponseSchema>;

export const roleHistoryRowSchema = z.object({
  id: z.string(),
  version: z.number(),
  action: z.string(),
  reason: z.string().nullish(),
  actorUserId: z.string().nullish(),
  /** Display name of the actor (null when the user no longer exists). */
  actorName: z.string().nullish(),
  createdAt: z.string(),
  snapshot: z
    .object({
      name: z.string().optional(),
      status: roleStatusSchema.optional(),
      dataScope: dataScopeSchema.optional(),
      calculatedChannel: roleChannelSchema.optional(),
      confirmedChannel: roleChannelSchema.nullish(),
      permissionKeys: z.array(z.string()).optional(),
      policyPriority: z.number().optional(),
    })
    .passthrough()
    .nullish(),
});
export type RoleHistoryRow = z.infer<typeof roleHistoryRowSchema>;

export const roleTemplateSchema = z.object({
  key: z.string(),
  labels,
  descriptionLabels: optLabels,
  dataScope: z.string(),
  scopeMaxDepth: z.number().nullish(),
  permissionKeys: z.array(z.string()),
  calculatedChannel: roleChannelSchema,
});
export type RoleTemplate = z.infer<typeof roleTemplateSchema>;

export const roleDeleteResponseSchema = z.object({ deleted: z.literal(true), id: z.string(), revokedSessions: z.number() });

export const roleMatrixSchema = z.object({
  permissions: z.array(z.string()),
  roles: z.array(z.object({ id: z.string(), key: z.string(), name: z.string(), status: roleStatusSchema, permissionKeys: z.array(z.string()) })),
});
export type RoleMatrix = z.infer<typeof roleMatrixSchema>;

/* §4 user role assignments */
export const userRoleRefSchema = z.object({ id: z.string(), key: z.string(), name: z.string(), status: roleStatusSchema, confirmedChannel: roleChannelSchema.nullish() });
export const adminUserDetailSchema = z.object({
  id: z.string(),
  employeeCode: z.string(),
  name: z.string(),
  mobile: z.string(),
  email: z.string().nullish(),
  status: z.string(),
  roleKeys: z.array(z.string()).default([]),
  level: z.object({ treeKey: z.string(), levelOrder: z.number() }).nullish(),
  lastLoginAt: z.string().nullish(),
  createdAt: z.string().optional(),
  roles: z.array(userRoleRefSchema),
  channels: z.array(loginChannelSchema),
  dataScope: dataScopeSchema,
  permissions: z.array(z.string()).optional(),
  /** Audit close-out (CR-006): the scope that applies to each effective permission. */
  scopesByPermission: z.lazy(() => scopesByPermissionSchema).optional(),
  locationDisclosureAcceptedAt: z.string().nullish(),
  /** Send it to PUT …/roles and PATCH (optimistic lock). */
  version: z.number(),
  /** §5 reporting line: read-only, derived from the person's primary position in the reporting tree (PHASE5_CONTRACT §3); moved with POST /admin/hierarchy/users/:id/transfer. */
  reportsToUserId: z.string().nullish(),
  reportsTo: z.object({ id: z.string(), name: z.string() }).nullish(),
  /** Phase 6 custom fields of users (PHASE6_CONTRACT §11.3; schema `custom-fields/user`). */
  customData: z.record(z.string(), z.unknown()).nullish(),
});
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>;

export const userRolesResponseSchema = adminUserDetailSchema.extend({
  permissions: z.array(z.string()),
  revokedSessions: z.number(),
});
export type UserRolesResponse = z.infer<typeof userRolesResponseSchema>;

/* §6 policies (field definitions are platform data: GET /admin/policies → fields) */
/** Fallback order of the sections; the screens follow the server's `fields` (a new section is seed data). */
export const POLICY_SECTION_KEYS = [
  'gps',
  'attendance',
  'visit',
  'beat',
  'device',
  'customer',
  'notification',
  'overrides',
  'planning',
  'files',
  'leave',
  'expense',
  'task',
  'tracking',
  'tasks',
  'targets',
  'insights',
] as const;
export type PolicySection = string;

const policyValueSchema = z.union([z.boolean(), z.number(), z.string()]);
export const policyFieldSchema = z.object({
  path: z.string(),
  section: z.string(),
  kind: z.enum(['bool', 'number', 'select', 'time']),
  options: z.array(z.string()),
  min: z.number().nullable(),
  max: z.number().nullable(),
  integer: z.boolean(),
  unit: z.string().nullable(),
  default: policyValueSchema,
  labels,
  /** Organization level only (audit close-out; the generated seed is the fallback when absent). */
  orgOnly: z.boolean().optional(),
  /** §11.14: A2.6 future flag (off, nothing reads it yet). */
  future: z.boolean().optional(),
});
export type PolicyField = z.infer<typeof policyFieldSchema>;

/** `DEFAULT | ORG | ROLE:<key> | USER` (PolicySources is a plain string map on the server; unknown values show as-is). */
export const policySourceSchema = z.string();
const sourcesSchema = z.record(z.string(), policySourceSchema);

/** GET/PUT /admin/policies: the organization's own values, the resulting values with sources, the field definitions. */
export const orgPolicySchema = z.object({
  policy: partialPolicySchema,
  effective: partialPolicySchema,
  sources: sourcesSchema,
  fields: z.array(policyFieldSchema),
  /** The organization's config version (send it back on PUT). */
  version: z.number(),
});
export type OrgPolicy = z.infer<typeof orgPolicySchema>;

/** GET/PUT /admin/roles/:id/policy-overrides and /admin/users/:id/policy-overrides (version 0 = no override yet). */
export const policyOverrideSchema = z.object({ policy: partialPolicySchema, version: z.number() });
export type PolicyDoc = z.infer<typeof policyOverrideSchema>;

export const effectivePolicySchema = z.object({ effective: partialPolicySchema, sources: sourcesSchema });
export type EffectivePolicy = z.infer<typeof effectivePolicySchema>;

/* audit close-out: tenant audit trail (GET /admin/audit-logs) */
export const auditRowSchema = z.object({
  id: z.string(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string().nullable(),
  actorUserId: z.string().nullable(),
  actorName: z.string().nullable(),
  channel: z.string().nullable(),
  reason: z.string().nullable(),
  ip: z.string().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  metadata: z.unknown().nullable(),
  createdAt: z.string(),
});
export type AuditRow = z.infer<typeof auditRowSchema>;
/** Filters of GET /admin/audit-logs (`action` = prefix; `from` inclusive / `to` exclusive ISO date-times). */
export interface AuditQuery {
  action?: string;
  entity?: string;
  entityId?: string;
  actorUserId?: string;
  from?: string;
  to?: string;
}

/* §8 me + navigation */
export const meAuthzSchema = z.object({
  permissions: z.array(z.string()),
  channels: z.array(loginChannelSchema),
  dataScope: dataScopeSchema,
  roles: z.array(z.object({ key: z.string(), name: z.string() })),
  authzVersion: z.number(),
});

export interface NavNode {
  key: string;
  labels: Labels;
  icon: string | null;
  route: string | null;
  order: number;
  /** Any-of permission keys of the item (informational: the server already filtered). */
  permissionKeys: string[];
  moduleKey: string | null;
  /** Phase 10 §11.1: pinned mobile tabs always keep a slot (present only when true). */
  pinned?: boolean;
  children: NavNode[];
}
export const navNodeSchema: z.ZodType<NavNode> = z.lazy(() =>
  z.object({
    key: z.string(),
    labels,
    icon: z.string().nullable().default(null),
    route: z.string().nullable().default(null),
    order: z.number().default(0),
    permissionKeys: z.array(z.string()).default([]),
    moduleKey: z.string().nullable().default(null),
    pinned: z.boolean().optional(),
    children: z.array(navNodeSchema).default([]),
  }),
) as unknown as z.ZodType<NavNode>;
export const navigationSchema = z.array(navNodeSchema);

/* request bodies (validated client-side before sending) */
export const ROLE_KEY_RE = /^[A-Z][A-Z0-9_]{1,39}$/;
export const REASON_MIN = 5;
export const roleCreateSchema = z.object({
  key: z.string().regex(ROLE_KEY_RE),
  name: z.string().trim().min(2).max(80),
  description: z.string().max(500).optional(),
  dataScope: dataScopeSchema,
  permissionKeys: z.array(z.string()),
  policyPriority: z.number().int().min(-1000).max(1000).optional(),
  reason: z.string().trim().min(REASON_MIN),
});
export type RoleCreateRequest = z.infer<typeof roleCreateSchema>;

/** PATCH /admin/users/:id (§5): profile and status; `version` (optimistic lock) is always sent. The reporting line is derived from the tree. */
export interface AdminUserUpdateRequest {
  name?: string;
  email?: string | null;
  status?: 'ACTIVE' | 'INACTIVE';
  reason: string;
  version: number;
}
