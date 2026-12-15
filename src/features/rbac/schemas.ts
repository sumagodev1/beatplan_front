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
const labels = z.object({ en: z.string(), hi: optLabel, mr: optLabel });
export type Labels = { en: string; hi?: string; mr?: string };

export const permissionChannelSchema = z.enum(['WEB', 'MOBILE', 'BOTH', 'PLATFORM']);
export const roleChannelSchema = z.enum(['WEB', 'MOBILE', 'BOTH', 'NONE']);
export const loginChannelSchema = z.enum(['WEB', 'MOBILE']);
export const roleStatusSchema = z.enum(['DRAFT', 'PENDING_CHANNEL_CONFIRMATION', 'ACTIVE', 'RECONFIRMATION_REQUIRED', 'INACTIVE']);
export const dataScopeSchema = z.enum(['OWN', 'REPORTING_SUBTREE', 'TERRITORY_SUBTREE', 'ORG']);

/* §1 catalogue */
export const catalogueItemSchema = z.object({
  key: z.string(),
  labels,
  descriptionLabels: labels.nullish(),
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
  channel: z.string().optional(),
  isSystem: z.boolean(),
  templateKey: z.string().nullish(),
  /** §6: with several roles the highest priority wins per policy path. */
  policyPriority: z.number().default(0),
  permissionCount: z.number(),
  userCount: z.number(),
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
  /** Contract §3 columns; shown when the server sends them (not in openapi.json yet — see contract test PENDING). */
  confirmedAt: z.string().nullish(),
  confirmedBy: z.string().nullish(),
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
  /** Display name of the actor when the server resolves it (contract: "actor"); otherwise the id is shown. */
  actor: z.object({ id: z.string().nullish(), name: z.string() }).nullish(),
  createdAt: z.string(),
  snapshot: z
    .object({
      name: z.string().optional(),
      status: roleStatusSchema.optional(),
      dataScope: dataScopeSchema.optional(),
      calculatedChannel: roleChannelSchema.optional(),
      confirmedChannel: roleChannelSchema.nullish(),
      permissionKeys: z.array(z.string()).optional(),
    })
    .passthrough()
    .nullish(),
});
export type RoleHistoryRow = z.infer<typeof roleHistoryRowSchema>;

export const roleTemplateSchema = z.object({
  key: z.string(),
  labels,
  descriptionLabels: labels.nullish(),
  dataScope: z.string(),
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
  locationDisclosureAcceptedAt: z.string().nullish(),
  version: z.number(),
  /** §5 reporting line (PATCH /admin/users/:id); not in openapi.json yet — see contract test PENDING. */
  reportsToUserId: z.string().nullish(),
  reportsTo: z.object({ id: z.string(), name: z.string() }).nullish(),
});
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>;

export const userRolesResponseSchema = adminUserDetailSchema.extend({
  permissions: z.array(z.string()),
  revokedSessions: z.number(),
});
export type UserRolesResponse = z.infer<typeof userRolesResponseSchema>;

/* §6 policies */
export const POLICY_SECTION_KEYS = ['gps', 'attendance', 'visit', 'device', 'notification'] as const;
export type PolicySection = (typeof POLICY_SECTION_KEYS)[number];

export const policyDocSchema = z.object({ policy: partialPolicySchema, version: z.number(), updatedAt: z.string().nullish() });
export type PolicyDoc = z.infer<typeof policyDocSchema>;

export const policySourceSchema = z.string().regex(/^(ORG|USER|DEFAULT|ROLE:.+)$/);
export const effectivePolicySchema = z.object({
  effective: partialPolicySchema,
  sources: z.record(z.string(), policySourceSchema),
});
export type EffectivePolicy = z.infer<typeof effectivePolicySchema>;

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
  children: NavNode[];
}
export const navNodeSchema: z.ZodType<NavNode> = z.lazy(() =>
  z.object({
    key: z.string(),
    labels,
    icon: z.string().nullable().default(null),
    route: z.string().nullable().default(null),
    order: z.number().default(0),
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
  reason: z.string().trim().min(REASON_MIN),
});
export type RoleCreateRequest = z.infer<typeof roleCreateSchema>;
