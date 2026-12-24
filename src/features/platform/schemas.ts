/**
 * Phase 3 response / request schemas (docs/generated/PHASE3_CONTRACT.md). The backend contracts
 * (beatplan_back/src/contracts/*.ts → docs/openapi.json) are the source of truth: src/features/platform/contract.test.ts
 * checks that every schema below has exactly the server's fields and accepts server-shaped rows.
 * Response schemas validate shape and enums, not formats (the server already validated them).
 */
import { z } from 'zod';
import { orgDayOf } from '@/lib/time';

const str = z.string();
const nstr = z.string().nullable();
const int = z.number().int();
const nint = z.number().int().nullable();

export const TENANT_STATUSES = ['TRIAL', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'ARCHIVED'] as const;
export const BILLING_CYCLES = ['MONTHLY', 'QUARTERLY', 'ANNUAL'] as const;
export const PAYMENT_STATUSES = ['NOT_REQUIRED', 'PENDING', 'PAID', 'OVERDUE', 'WAIVED'] as const;
export const SETTABLE_PAYMENT_STATUSES = ['PENDING', 'PAID', 'OVERDUE', 'WAIVED'] as const;
export const SUBSCRIPTION_STATUSES = ['TRIAL', 'ACTIVE', 'EXPIRED', 'CANCELLED'] as const;
export const FEATURE_KINDS = ['MODULE', 'LIMIT', 'FEATURE'] as const;
export const PAYMENT_METHODS = ['BANK_TRANSFER', 'CHEQUE', 'UPI', 'CASH', 'CARD', 'OTHER'] as const;
export const TREE_KEYS = ['ORG_REPORTING', 'TERRITORY'] as const;
export const APP_PLATFORMS = ['android', 'ios'] as const;
export const MAINTENANCE_PLATFORMS = ['android', 'ios', 'web'] as const;

export const tenantStatusSchema = z.enum(TENANT_STATUSES);
export const billingCycleSchema = z.enum(BILLING_CYCLES);
export const featureKindSchema = z.enum(FEATURE_KINDS);

export type TenantStatus = z.infer<typeof tenantStatusSchema>;
export type BillingCycle = z.infer<typeof billingCycleSchema>;
export type FeatureKind = z.infer<typeof featureKindSchema>;

export const languageLabelsSchema = z.object({ en: str.optional(), hi: str.optional(), mr: str.optional() });
export type LanguageLabels = z.infer<typeof languageLabelsSchema>;

/* ---------------- dashboard ---------------- */
export const platformDashboardSchema = z.object({
  tenantsByStatus: z.record(str, int),
  subscriptionsByPlan: z.array(z.object({ planKey: str, status: str, count: int })),
  expiringIn30Days: z.array(z.object({ tenantId: str, code: str, name: str, planKey: str, status: str, endDate: str, autoRenew: z.boolean(), paymentStatus: str })),
  paymentsOverdue: int,
  usage: z.object({ date: nstr, billableActiveUsers: int, activeUsersDay: int, activeDevices: int, deviceBuilds: z.record(str, z.record(str, int)) }),
  openMaintenanceWindows: int,
  generatedAt: str,
  /* E4 (close-out): optional until every backend serves them — the dashboard hides a section whose field is absent. */
  users: z.object({ total: int, active: int }).optional(),
  activeSessions: int.optional(),
  utilization: z.object({ usersPct: z.number().nullable(), hierarchyPct: z.number().nullable(), storagePct: z.number().nullable() }).optional(),
  moduleAdoption: z.array(z.object({ moduleKey: str, organizations: int })).optional(),
  recentActivity: z.array(z.lazy(() => dashboardActivityRowSchema)).optional(),
  securityAlerts: z.array(z.lazy(() => dashboardSecurityRowSchema)).optional(),
  forceUpdateCompliance: z.object({ devices: int, onSupportedBuild: int, pct: z.number().nullable() }).optional(),
});
export type PlatformDashboard = z.infer<typeof platformDashboardSchema>;

/* ---------------- subscriptions ---------------- */
export const subscriptionSummarySchema = z.object({
  id: str,
  planId: str,
  planKey: str,
  planName: str,
  status: z.enum(SUBSCRIPTION_STATUSES),
  billingCycle: billingCycleSchema,
  startDate: str,
  endDate: str,
  trialEndsOn: nstr,
  priceAmount: nstr,
  currency: str,
  levelsBand: int,
  paymentStatus: z.enum(PAYMENT_STATUSES),
  autoRenew: z.boolean(),
  scheduledChange: z.object({ planId: str, planKey: str, billingCycle: billingCycleSchema, effectiveDate: str }).nullable(),
  daysToExpiry: int,
  version: int,
});
export type SubscriptionSummary = z.infer<typeof subscriptionSummarySchema>;

/* ---------------- tenants ---------------- */
export const tenantListRowSchema = z.object({
  id: str,
  code: str,
  name: str,
  legalName: nstr,
  industry: nstr,
  country: str,
  status: tenantStatusSchema,
  configVersion: int,
  maxHierarchyLevels: int,
  activatedAt: nstr,
  createdAt: str,
  subscription: z.object({ planKey: str, planName: str, status: str, billingCycle: billingCycleSchema, endDate: str, paymentStatus: str }).nullable(),
});
export type TenantListRow = z.infer<typeof tenantListRowSchema>;

export const brandingSchema = z.object({ primaryColor: str, secondaryColor: nstr, logoUrl: nstr, appName: nstr });
export type Branding = z.infer<typeof brandingSchema>;

export const transitionOptionSchema = z.object({
  toStatus: tenantStatusSchema,
  action: str,
  revokesSessions: z.boolean(),
  requiresReason: z.boolean(),
  /** Data flag: the move (e.g. reactivation) needs a current subscription; the server answers 409 otherwise. */
  requiresActiveSubscription: z.boolean(),
  labels: languageLabelsSchema,
});
export type TransitionOption = z.infer<typeof transitionOptionSchema>;
export const transitionRowSchema = transitionOptionSchema.extend({ fromStatus: tenantStatusSchema });
export type TransitionRow = z.infer<typeof transitionRowSchema>;

export const tenantDetailSchema = z.object({
  id: str,
  code: str,
  name: str,
  legalName: nstr,
  industry: nstr,
  country: str,
  timezone: str,
  status: tenantStatusSchema,
  configVersion: int,
  entitlementVersion: int,
  maxHierarchyLevels: int,
  contactName: nstr,
  contactEmail: nstr,
  contactPhone: nstr,
  address: nstr,
  templateKey: nstr,
  branding: brandingSchema,
  codeEditable: z.boolean(),
  activatedAt: nstr,
  createdAt: str,
  updatedAt: str,
  subscription: subscriptionSummarySchema.nullable(),
  allowedTransitions: z.array(transitionOptionSchema),
});
export type TenantDetail = z.infer<typeof tenantDetailSchema>;

export const onboardTenantResponseSchema = z.object({
  tenant: tenantDetailSchema,
  admin: z.object({ id: str, name: str, email: str, mobile: str, employeeCode: str, roleKey: str }),
  invitation: z.object({ status: z.enum(['SENT', 'FAILED']), channel: z.enum(['EMAIL']) }),
});
export type OnboardTenantResponse = z.infer<typeof onboardTenantResponseSchema>;

export const statusChangeResponseSchema = z.object({ id: str, fromStatus: str, status: str, action: str, revokedSessions: int });
export type StatusChangeResponse = z.infer<typeof statusChangeResponseSchema>;

export const statusHistoryRowSchema = z.object({
  id: str,
  fromStatus: tenantStatusSchema.nullable(),
  toStatus: tenantStatusSchema,
  action: str,
  reason: nstr,
  actorType: z.enum(['PLATFORM_USER', 'SYSTEM']),
  actorPlatformUserId: nstr,
  createdAt: str,
});
export type StatusHistoryRow = z.infer<typeof statusHistoryRowSchema>;

export const resendInviteResponseSchema = z.object({ status: z.enum(['SENT', 'FAILED']), userId: str });

export const templateRowSchema = z.object({
  id: str,
  key: str,
  name: str,
  description: nstr,
  industry: nstr,
  isActive: z.boolean(),
  version: int,
  summary: z.object({ terminology: int, masters: int, workflows: int, roles: int }),
  bundle: z.unknown().optional(),
  createdAt: str,
  updatedAt: str,
});
export type TemplateRow = z.infer<typeof templateRowSchema>;

/* ---------------- catalogue ---------------- */
export const featureRowSchema = z.object({ key: str, kind: featureKindSchema, category: str, labels: languageLabelsSchema, description: nstr, unit: nstr, sortOrder: int, isActive: z.boolean() });
export type FeatureRow = z.infer<typeof featureRowSchema>;

export const planRowSchema = z.object({
  id: str,
  key: str,
  name: str,
  description: nstr,
  tierOrder: int,
  trialDays: int,
  isActive: z.boolean(),
  version: int,
  entitlements: z.array(z.object({ featureKey: str, kind: str, enabled: z.boolean(), limitValue: nint })),
  prices: z.array(z.object({ id: str, billingCycle: billingCycleSchema, minLevels: int, maxLevels: nint, currency: str, amount: str, isActive: z.boolean() })),
  activeSubscriptions: int,
  createdAt: str,
  updatedAt: str,
});
export type PlanRow = z.infer<typeof planRowSchema>;

export const addonRowSchema = z.object({
  id: str,
  key: str,
  name: str,
  description: nstr,
  featureKey: str,
  kind: featureKindSchema,
  limitIncrement: nint,
  prices: z.record(str, str),
  currency: str,
  isActive: z.boolean(),
});
export type AddonRow = z.infer<typeof addonRowSchema>;

export const tenantAddonRowSchema = z.object({ id: str, addonId: str, addonKey: str, name: str, featureKey: str, quantity: int, status: z.enum(['ACTIVE', 'REMOVED']), startDate: str, endDate: nstr });
export type TenantAddonRow = z.infer<typeof tenantAddonRowSchema>;

export const tenantSubscriptionViewSchema = z.object({ current: subscriptionSummarySchema.nullable(), addons: z.array(tenantAddonRowSchema), reminderDays: z.array(int), nextReminderOn: nstr });
export type TenantSubscriptionView = z.infer<typeof tenantSubscriptionViewSchema>;

export const preflightViolationSchema = z.object({ featureKey: str, kind: featureKindSchema, used: int, currentLimit: nint, newLimit: nint, affected: str });
export type PreflightViolation = z.infer<typeof preflightViolationSchema>;

export const planPreflightSchema = z.object({
  fromPlanKey: nstr,
  toPlanKey: str,
  direction: z.enum(['UPGRADE', 'DOWNGRADE', 'SAME_TIER']),
  ok: z.boolean(),
  violations: z.array(preflightViolationSchema),
  modulesLost: z.array(str),
  modulesGained: z.array(str),
  dataDeleted: z.literal(false),
});
export type PlanPreflight = z.infer<typeof planPreflightSchema>;

/** Preflight of an entitlement override change (no plan keys / direction). */
export const overridePreflightSchema = planPreflightSchema.pick({ ok: true, violations: true, modulesLost: true, modulesGained: true, dataDeleted: true });
export type OverridePreflight = z.infer<typeof overridePreflightSchema>;

export const planChangeResponseSchema = z.object({ preflight: planPreflightSchema, subscription: subscriptionSummarySchema, applied: z.enum(['SCHEDULED', 'IMMEDIATE']) });
export type PlanChangeResponse = z.infer<typeof planChangeResponseSchema>;

export const subscriptionHistoryRowSchema = z.object({
  id: str,
  subscriptionId: str,
  action: str,
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  reason: nstr,
  effectiveDate: str,
  actorType: str,
  actorPlatformUserId: nstr,
  createdAt: str,
});
export type SubscriptionHistoryRow = z.infer<typeof subscriptionHistoryRowSchema>;

export const paymentRowSchema = z.object({
  id: str,
  subscriptionId: str,
  amount: str,
  currency: str,
  paidOn: str,
  method: str,
  reference: nstr,
  notes: nstr,
  periodStart: nstr,
  periodEnd: nstr,
  gateway: str,
  recordedBy: nstr,
  createdAt: str,
});
export type PaymentRow = z.infer<typeof paymentRowSchema>;

export const reminderRowSchema = z.object({
  id: nstr,
  tenantId: str,
  tenantCode: str,
  tenantName: str,
  subscriptionId: str,
  periodEnd: str,
  daysBefore: int,
  dueOn: str,
  status: z.enum(['SCHEDULED', 'SENT', 'FAILED', 'SKIPPED']),
  sentAt: nstr,
});
export type ReminderRow = z.infer<typeof reminderRowSchema>;

export const jobRowSchema = z.object({
  key: str,
  description: str,
  schedule: str,
  lastRun: z.object({ id: str, runFor: str, trigger: str, status: str, summary: z.unknown().nullable(), error: nstr, startedAt: str, finishedAt: nstr }).nullable(),
});
export type JobRow = z.infer<typeof jobRowSchema>;
/** D4: a manual run is claimed and audited, then runs in the background; poll GET /platform/jobs/runs/:runId. */
export const jobRunResponseSchema = z.object({
  id: str,
  jobKey: str,
  runFor: str,
  trigger: z.enum(['SCHEDULE', 'MANUAL']),
  status: z.enum(['RUNNING', 'SUCCEEDED', 'FAILED']),
  summary: z.unknown().nullable(),
  error: nstr,
  attempt: int,
  tenantId: nstr,
  startedAt: str,
  finishedAt: nstr,
  heartbeatAt: nstr,
  nextRetryAt: nstr,
});
export type JobRunResponse = z.infer<typeof jobRunResponseSchema>;

/* ---------------- entitlements, quotas, usage ---------------- */
export const levelQuotaRowSchema = z.object({ treeKey: str, levelOrder: int, levelName: nstr, maxUsersInLevel: nint, maxUsersPerNode: nint, maxChildNodes: nint, usersAtLevel: int });
export type LevelQuotaRow = z.infer<typeof levelQuotaRowSchema>;

export const usageNowSchema = z.object({ activeUsers: int, totalUsers: int, hierarchyDepthUsed: int, maxDevicesOfOneUser: int, storageGb: z.number() });
export type UsageNow = z.infer<typeof usageNowSchema>;

/** `labels` (D2): catalogue labels of the feature; optional until every backend serves them (fallback: catalogue / key). */
export const entitlementItemSchema = z.object({
  key: str,
  kind: featureKindSchema,
  enabled: z.boolean(),
  limit: nint,
  used: nint,
  source: z.enum(['PLAN', 'ADDON', 'OVERRIDE', 'NONE']),
  labels: languageLabelsSchema.optional(),
});
export type EntitlementItem = z.infer<typeof entitlementItemSchema>;
export const overrideRowSchema = z.object({ featureKey: str, enabled: z.boolean().nullable(), limitValue: nint, unlimited: z.boolean(), reason: nstr.optional(), updatedAt: str }); // reason: not declared required by the server (OverrideRow)
export type OverrideRow = z.infer<typeof overrideRowSchema>;

export const tenantEntitlementsSchema = z.object({
  tenantId: str,
  planKey: nstr,
  subscriptionStatus: nstr,
  subscriptionActive: z.boolean(),
  entitlementVersion: int,
  modules: z.array(str),
  items: z.array(entitlementItemSchema),
  overrides: z.array(overrideRowSchema),
  levelQuotas: z.array(levelQuotaRowSchema),
  usage: usageNowSchema,
  /** E7 (close-out): open quota threshold alerts; optional until every backend serves them. */
  alerts: z.array(z.lazy(() => entitlementAlertSchema)).optional(),
});
export type TenantEntitlements = z.infer<typeof tenantEntitlementsSchema>;

export const overridesUpdateResponseSchema = z.object({ preflight: overridePreflightSchema, changedKeys: z.array(str), entitlements: tenantEntitlementsSchema });

export const entitlementHistoryRowSchema = z.object({
  id: str,
  featureKey: str,
  previous: z.unknown().nullable(),
  next: z.unknown().nullable(),
  source: str,
  reason: nstr,
  effectiveDate: str,
  actorType: str,
  actorPlatformUserId: nstr,
  createdAt: str,
});
export type EntitlementHistoryRow = z.infer<typeof entitlementHistoryRowSchema>;

export const usageDailyRowSchema = z.object({
  date: str,
  activeUsersPeriod: int,
  activeUsersDay: int,
  totalUsers: int,
  enabledUsers: int,
  activeSessions: int,
  activeDevices: int,
  hierarchyDepth: int,
  storageMb: int,
  apiCalls: int,
  syncOperations: int,
  deviceBuilds: z.record(str, z.record(str, int)),
  modules: z.array(str),
  periodStart: str,
  computedAt: str,
});
export type UsageDailyRow = z.infer<typeof usageDailyRowSchema>;
export const tenantUsageSchema = z.object({ current: usageNowSchema, days: z.array(usageDailyRowSchema) });
export type TenantUsage = z.infer<typeof tenantUsageSchema>;

export const adminUserRowSchema = z.object({
  id: str,
  employeeCode: str,
  name: str,
  mobile: str,
  email: nstr,
  status: str,
  roleKeys: z.array(str),
  level: z.object({ treeKey: str, levelOrder: int }).nullable(),
  lastLoginAt: nstr,
  createdAt: str,
});
export type AdminUserRow = z.infer<typeof adminUserRowSchema>;

/** D1: organization roles for the Add user form (GET /admin/roles). */
export const orgRoleRowSchema = z.object({ key: str, name: str, channel: str, status: str.optional() });
export type OrgRoleRow = z.infer<typeof orgRoleRowSchema>;

/* ---------------- branding, domains, config versions ---------------- */
export const contrastWarningSchema = z.object({ pair: str, ratio: z.number(), required: z.number() });
export const brandingResponseSchema = z.object({ branding: brandingSchema, warnings: z.array(contrastWarningSchema), configVersion: int });
export type BrandingResponse = z.infer<typeof brandingResponseSchema>;

export const domainRowSchema = z.object({
  id: str,
  domain: str,
  status: z.enum(['PENDING', 'VERIFIED', 'FAILED']),
  verificationMethod: str,
  verificationRecord: z.object({ type: z.enum(['TXT']), name: str, value: str }).nullable(),
  verifiedAt: nstr,
  lastCheckedAt: nstr,
  lastError: nstr,
  createdAt: str,
});
export type DomainRow = z.infer<typeof domainRowSchema>;
export const domainRemoveResponseSchema = z.object({ id: str, removed: z.literal(true) });

export const snapshotRowSchema = z.object({ configVersion: int, changeType: str, reason: nstr, actorType: str, actorId: nstr, createdAt: str, current: z.boolean() });
export type SnapshotRow = z.infer<typeof snapshotRowSchema>;
export const snapshotDetailSchema = snapshotRowSchema.extend({ data: z.record(str, z.unknown()) });
export type SnapshotDetail = z.infer<typeof snapshotDetailSchema>;
/** D6: what a rollback would change (GET …/config-versions/:version/rollback-preview). */
export const rollbackPreviewSchema = z.object({
  changes: z.array(z.object({ area: str, key: str, from: z.unknown().optional(), to: z.unknown().optional() })),
  securityChanges: z.boolean(),
});
export type RollbackPreview = z.infer<typeof rollbackPreviewSchema>;

export const rollbackResponseSchema = z.object({
  restoredFromVersion: int,
  configVersion: int,
  restored: z.object({ terminology: int, masterLists: int, masterValues: int, workflows: int, roles: int, policyOverrides: int }),
  /** Sessions revoked because a restored role removed their channel (Phase 4 review L-4 / M12). */
  revokedSessions: int,
  warnings: z.array(str),
});
export type RollbackResponse = z.infer<typeof rollbackResponseSchema>;

/* ---------------- support access, audit, security events ---------------- */
export const supportGrantRowSchema = z.object({
  id: str,
  tenantId: str,
  platformUserId: str,
  platformUserName: nstr,
  grantedBy: str,
  scope: z.enum(['READ_ONLY']),
  reason: str,
  ticketRef: nstr,
  startsAt: str,
  expiresAt: str,
  revokedAt: nstr,
  revokedByType: nstr,
  revokeReason: nstr,
  lastUsedAt: nstr,
  active: z.boolean(),
  createdAt: str,
});
export type SupportGrantRow = z.infer<typeof supportGrantRowSchema>;

export const supportOverviewSchema = z.object({
  grant: supportGrantRowSchema,
  tenant: z.object({ id: str, code: str, name: str, status: str, timezone: str, configVersion: int, entitlementVersion: int }),
  users: z.object({ total: int, byStatus: z.record(str, int) }),
  devices: z.object({ active: int, byPlatform: z.record(str, int) }),
  sessions: z.object({ active: int }),
  sync: z.object({ operationsLast24h: int, rejectedLast24h: int }),
});
export type SupportOverview = z.infer<typeof supportOverviewSchema>;

export const platformAuditRowSchema = z.object({
  id: str,
  actorPlatformUserId: nstr,
  actorName: nstr,
  action: str,
  entity: str,
  entityId: nstr,
  tenantId: nstr,
  requestId: nstr,
  ip: nstr,
  reason: nstr,
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  metadata: z.unknown().nullable(),
  createdAt: str,
});
export type PlatformAuditRow = z.infer<typeof platformAuditRowSchema>;

export const securityEventRowSchema = z.object({ id: str, platformUserId: nstr, platformUserName: nstr, type: str, ip: nstr, metadata: z.unknown().nullable(), createdAt: str });
export type SecurityEventRow = z.infer<typeof securityEventRowSchema>;

/* ---------------- app versions, maintenance (Phase 2 endpoints, wired in Phase 3) ---------------- */
export const appVersionRowSchema = z.object({
  id: str,
  platform: z.enum(APP_PLATFORMS),
  versionName: str,
  buildNumber: int,
  releaseNotes: nstr,
  storeUrl: str,
  minimumSupportedBuild: int,
  latestBuild: int,
  blockedBuilds: z.array(int),
  /** Phase 10 §11.1 (D-12): builds from this number must send deviceTime with every sync push; null = not required. */
  deviceTimeRequiredFromBuild: nint.optional(),
  forceUpdate: z.boolean(),
  gracePeriodHours: nint,
  configurationVersion: int,
  createdAt: str,
  updatedAt: str,
});
export type AppVersionRow = z.infer<typeof appVersionRowSchema>;

export const maintenanceWindowRowSchema = z.object({
  id: str,
  scope: z.enum(['GLOBAL', 'TENANT']),
  tenantId: nstr,
  platforms: z.array(z.enum(MAINTENANCE_PLATFORMS)),
  message: languageLabelsSchema,
  startsAt: str,
  endsAt: nstr,
  allowLogin: z.boolean(),
  active: z.boolean(),
  disabledAt: nstr,
  createdAt: str,
});
export type MaintenanceWindowRow = z.infer<typeof maintenanceWindowRowSchema>;

/* ---------------- requests (client-side validation of forms) ---------------- */
export const REASON_MIN = 1;
export const REASON_MAX = 500;
export const reasonSchema = z.string().trim().min(REASON_MIN, 'v.reason').max(REASON_MAX, 'v.reasonMax');

export const ORG_CODE = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;
export const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
export const MOBILE = /^[6-9]\d{9}$/;

export const levelQuotaInputSchema = z.object({
  treeKey: z.enum(TREE_KEYS),
  levelOrder: z.number().int().min(1).max(50),
  levelName: z.string().nullable().optional(),
  maxUsersInLevel: z.number().int().min(0).nullable().optional(),
  maxUsersPerNode: z.number().int().min(0).nullable().optional(),
  maxChildNodes: z.number().int().min(0).nullable().optional(),
});
export type LevelQuotaInput = z.infer<typeof levelQuotaInputSchema>;

/** Wizard steps (each validated before moving on; the server validates again). */
export const wizardCompanySchema = z.object({
  code: z.string().trim().toUpperCase().regex(ORG_CODE, 'v.orgCode'),
  name: z.string().trim().min(2, 'v.name'),
  legalName: z.string().trim().optional(),
  industry: z.string().trim().optional(),
  contactName: z.string().trim().min(2, 'v.contactName'),
  contactEmail: z.string().trim().email('v.email'),
  contactPhone: z.string().trim().optional(),
  address: z.string().trim().optional(),
  country: z.string().trim().length(2, 'v.country'),
  timezone: z.string().trim().min(3, 'v.timezone'),
});
export const wizardSubscriptionSchema = z.object({
  planKey: z.string().min(1, 'v.plan'),
  billingCycle: billingCycleSchema,
  startDate: z.string().optional(),
  trial: z.boolean(),
  trialDays: z.number().int().min(1).max(90).optional(),
  quotas: z.object({
    maxUsers: z.number().int().min(1, 'v.maxUsers').nullable().optional(),
    maxHierarchyLevels: z.number().int().min(1).max(50, 'v.levels').optional(),
    storageGb: z.number().int().min(1).nullable().optional(),
  }),
  levelQuotas: z.array(levelQuotaInputSchema),
});
export const wizardBrandingSchema = z.object({
  primaryColor: z.string().regex(HEX_COLOR, 'v.hex'),
  secondaryColor: z.string().regex(HEX_COLOR, 'v.hex').nullable().optional(),
  logoUrl: z
    .string()
    .trim()
    .regex(/^https:\/\/\S+$/, 'v.https')
    .nullable()
    .optional(),
  appName: z.string().trim().max(40, 'v.appName').nullable().optional(),
});
export const wizardAdminSchema = z.object({
  name: z.string().trim().min(2, 'v.name'),
  email: z.string().trim().email('v.email'),
  mobile: z.string().trim().regex(MOBILE, 'v.mobile'),
  employeeCode: z.string().trim().optional(),
});

export const onboardTenantRequestSchema = z.object({
  company: wizardCompanySchema,
  subscription: wizardSubscriptionSchema,
  modules: z.array(z.string()).optional(),
  templateKey: z.string(),
  branding: wizardBrandingSchema.optional(),
  admin: wizardAdminSchema,
  reason: z.string().optional(),
});
export type OnboardTenantRequest = z.infer<typeof onboardTenantRequestSchema>;

export const adminUserCreateSchema = z.object({
  employeeCode: z.string().trim().min(1, 'v.employeeCode'),
  name: z.string().trim().min(2, 'v.name'),
  mobile: z.string().trim().regex(MOBILE, 'v.mobile'),
  email: z.string().trim().email('v.email').optional(),
  roleKeys: z.array(z.string()).min(1, 'v.roles'),
  /** Phase 5: the person's primary position in the reporting tree, placed in the same transaction (§11). */
  placement: z.object({ nodeId: z.string(), roleId: z.string().nullish(), effectiveFrom: z.string().optional() }).optional(),
});
export type AdminUserCreateRequest = z.infer<typeof adminUserCreateSchema>;

export const supportGrantRequestSchema = z.object({
  platformUserId: z.string().optional(),
  durationMinutes: z.number().int().min(15, 'v.duration').max(480, 'v.duration'),
  reason: z.string().trim().min(10, 'v.supportReason').max(500, 'v.reasonMax'),
  ticketRef: z.string().trim().optional(),
});
export type SupportGrantRequest = z.infer<typeof supportGrantRequestSchema>;

export const paymentRecordSchema = z.object({
  amount: z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,2})?$/, 'v.amount'),
  currency: z.string(),
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'v.date'),
  method: z.enum(PAYMENT_METHODS),
  reference: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  periodStart: z.string().optional(),
  periodEnd: z.string().optional(),
  markPaid: z.boolean(),
  reason: reasonSchema,
});
export type PaymentRecordRequest = z.infer<typeof paymentRecordSchema>;

/**
 * D5 payment rules the server enforces too: amount > 0, periodStart ≤ periodEnd, paidOn ≤ today, currency equal to
 * the subscription currency. Returns field → i18n key (empty when valid).
 */
export function paymentRuleErrors(b: { amount: string; currency: string; paidOn: string; periodStart?: string; periodEnd?: string }, ctx: { currency: string; today: string }): Record<string, string> {
  const out: Record<string, string> = {};
  if (!/^\d+(\.\d{1,2})?$/.test(b.amount.trim())) out.amount = 'v.amount';
  else if (Number(b.amount) <= 0) out.amount = 'v.amountPositive';
  if (b.currency.trim().toUpperCase() !== ctx.currency.toUpperCase()) out.currency = 'v.currency';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.paidOn)) out.paidOn = 'v.date';
  else if (b.paidOn > ctx.today) out.paidOn = 'v.notFuture';
  if (b.periodStart && b.periodEnd && b.periodStart > b.periodEnd) out.periodEnd = 'v.periodOrder';
  return out;
}

/** D4: a job's `asOf` must not be in the future (server 400 otherwise). Returns an i18n key or null. */
export function jobAsOfError(asOf: string, today: string): string | null {
  if (!asOf) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return 'v.date';
  return asOf > today ? 'v.notFuture' : null;
}

/**
 * The platform's business day zone: the backend's JOBS_TIMEZONE (default Asia/Kolkata), which jobs, usage and
 * platform exports go by. The API does not publish it yet (docs/GAPS.md); this is that default.
 */
export const PLATFORM_TIME_ZONE = 'Asia/Kolkata';
/** Today on the platform's calendar (jobs `asOf`, usage), never the browser's or the UTC date. */
export function platformToday(now = new Date()): string {
  return orgDayOf(now, PLATFORM_TIME_ZONE);
}
/** Today in a tenant's time zone (its payments, subscription days), like the server's `todayIn(tenant.timezone)`. */
export function tenantToday(tz: string | null | undefined, now = new Date()): string {
  return orgDayOf(now, tz || PLATFORM_TIME_ZONE);
}

/** Field errors keyed by dotted path from a zod error (messages are i18n keys under `p.`). */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of error.issues) {
    const k = i.path.join('.');
    if (!out[k]) out[k] = i.message;
  }
  return out;
}

/* ================= Phase 3 close-out (PHASE3_CLOSEOUT_CONTRACT.md E1–E9) ================= */
/** Lenient on purpose where the close-out contract leaves a detail open (nullable / optional) — the server validates. */

/* E1 platform users and roles */
export const platformRoleRowSchema = z.object({ key: str, name: str, description: nstr });
export type PlatformRoleRow = z.infer<typeof platformRoleRowSchema>;
export const PLATFORM_USER_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export const platformUserRowSchema = z.object({
  id: str,
  email: str,
  name: str,
  roles: z.array(str),
  status: z.enum(PLATFORM_USER_STATUSES),
  lastLoginAt: nstr,
  createdAt: str,
});
export type PlatformUserRow = z.infer<typeof platformUserRowSchema>;
/** POST /platform/users → the user and the invitation e-mail result (sent after commit; FAILED never rolls back). */
export const platformUserCreateResponseSchema = z.object({
  user: platformUserRowSchema,
  invitation: z.object({ status: z.enum(['SENT', 'FAILED']), channel: str, expiresAt: str }),
});
export type PlatformUserCreateResponse = z.infer<typeof platformUserCreateResponseSchema>;
export const platformUserInviteSchema = z.object({
  name: z.string().trim().min(2, 'v.name').max(100, 'v.name'),
  email: z.string().trim().email('v.email'),
  roles: z.array(z.string()).min(1, 'v.roles'),
});
export type PlatformUserInvite = z.infer<typeof platformUserInviteSchema>;
/** Minimum reason length of every close-out write (E1–E9). */
export const CLOSEOUT_REASON_MIN = 5;

/* E2 usage and licence report */
export const usageTotalsSchema = z.object({
  organizations: int,
  activeUsers: int,
  totalUsers: int,
  licensedUsers: nint,
  devices: int,
  storageGb: z.number(),
});
export type UsageTotals = z.infer<typeof usageTotalsSchema>;
export const usageReportRowSchema = z.object({
  tenantId: str,
  orgCode: str,
  name: str,
  status: str,
  planKey: nstr,
  planName: nstr,
  activeUsers: int,
  totalUsers: int,
  maxUsers: nint,
  utilizationPct: z.number().nullable(),
  devices: int,
  hierarchyDepthUsed: int,
  maxHierarchyLevels: int,
  /** Number of enabled modules. */
  modulesEnabled: int,
  storageGb: z.number(),
  measuredOn: nstr,
});
export type UsageReportRow = z.infer<typeof usageReportRowSchema>;
export const usageReportSchema = z.object({
  totals: usageTotalsSchema,
  rows: z.array(usageReportRowSchema),
  page: int,
  pageSize: int,
  total: int,
  hasMore: z.boolean(),
  /** The day the report was computed for (the `asOf` filter, default today). */
  asOf: str,
});
export type UsageReport = z.infer<typeof usageReportSchema>;

/* E3 platform system settings */
const intList = z.array(int);
export const billingPolicySchema = z.object({ reminderDays: intList, graceDays: int, trialDays: int });
export const platformSecuritySchema = z.object({ passwordMinLength: int, lockoutThreshold: int, lockoutMinutes: int, sessionIdleMinutes: int });
export const quotaAlertsSettingSchema = z.object({ thresholdsPct: intList });
export const SETTING_KEYS = ['billing.policy', 'platform.security', 'quota.alerts'] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];
export const platformSettingsSchema = z.object({
  version: int,
  settings: z.object({ 'billing.policy': billingPolicySchema, 'platform.security': platformSecuritySchema, 'quota.alerts': quotaAlertsSettingSchema }),
  updatedAt: nstr,
  /** The platform user who saved last (null = seeded defaults). */
  updatedBy: z.object({ id: str, name: nstr }).nullable(),
});
export type PlatformSettings = z.infer<typeof platformSettingsSchema>;
export type SettingValues = PlatformSettings['settings'];
export const settingsHistoryRowSchema = z.object({
  id: str,
  key: str,
  version: nint,
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  reason: nstr,
  actorPlatformUserId: nstr,
  actorName: nstr,
  createdAt: str,
});
export type SettingsHistoryRow = z.infer<typeof settingsHistoryRowSchema>;

/** Client-side rules of the settings forms (the server validates again; messages are i18n keys). */
const days = (min: number, max: number) => z.number({ error: 'v.number' }).int('v.whole').min(min, 'v.numRange').max(max, 'v.numRange');
const uniqueList = (item: z.ZodNumber, minLen: number, maxLen: number) =>
  z
    .array(item)
    .min(minLen, 'v.listLen')
    .max(maxLen, 'v.listLen')
    .refine((a) => new Set(a).size === a.length, 'v.unique');
/** Ranges of the server's setting contracts (BillingPolicySetting, PlatformSecuritySetting, QuotaAlertsSetting). */
export const SETTING_RANGES = {
  'billing.policy': { reminderDays: [1, 365], graceDays: [0, 90], trialDays: [1, 365] },
  'platform.security': { passwordMinLength: [8, 128], lockoutThreshold: [1, 50], lockoutMinutes: [1, 1440], sessionIdleMinutes: [5, 1440] },
  'quota.alerts': { thresholdsPct: [1, 100] },
} as const;
/** Allowed number of values of the list settings. */
export const SETTING_LIST_LEN = { reminderDays: [1, 10], thresholdsPct: [1, 10] } as const;
const R = SETTING_RANGES;
export const settingFormSchemas = {
  'billing.policy': z.object({
    reminderDays: uniqueList(days(...R['billing.policy'].reminderDays), ...SETTING_LIST_LEN.reminderDays),
    graceDays: days(...R['billing.policy'].graceDays),
    trialDays: days(...R['billing.policy'].trialDays),
  }),
  'platform.security': z.object({
    passwordMinLength: days(...R['platform.security'].passwordMinLength),
    lockoutThreshold: days(...R['platform.security'].lockoutThreshold),
    lockoutMinutes: days(...R['platform.security'].lockoutMinutes),
    sessionIdleMinutes: days(...R['platform.security'].sessionIdleMinutes),
  }),
  'quota.alerts': z.object({ thresholdsPct: uniqueList(days(...R['quota.alerts'].thresholdsPct), ...SETTING_LIST_LEN.thresholdsPct) }),
} as const;

/** "30, 15, 7" → [30, 15, 7]; NaN for a part that is not a whole number (so validation names it). */
export function parseIntList(text: string): number[] {
  return text
    .split(/[\s,;]+/)
    .filter(Boolean)
    .map((x) => (/^-?\d+$/.test(x) ? Number(x) : Number.NaN));
}

/* E5 organization detail views (masked PII as served) */
export const tenantUserRowSchema = z.object({
  id: str,
  employeeCode: str,
  name: str,
  roles: z.array(str),
  status: str,
  mobileMasked: str,
  emailMasked: nstr,
  lastLoginAt: nstr,
});
export type TenantUserRow = z.infer<typeof tenantUserRowSchema>;
export const tenantDeviceRowSchema = z.object({
  id: str,
  userName: nstr,
  platform: str,
  appBuild: nint,
  status: str,
  lastSeenAt: nstr,
});
export type TenantDeviceRow = z.infer<typeof tenantDeviceRowSchema>;
/** GET /platform/tenants/:id/audit row (TenantAuditViewRow: no before / after values). */
export const tenantAuditRowSchema = z.object({ id: str, action: str, entity: str, entityId: nstr, actorUserId: nstr, actorName: nstr, channel: nstr, reason: nstr, createdAt: str });
export type TenantAuditRow = z.infer<typeof tenantAuditRowSchema>;
export const hierarchySummaryRowSchema = z.object({ treeKey: str, levelOrder: int, levelName: nstr, users: int });
export type HierarchySummaryRow = z.infer<typeof hierarchySummaryRowSchema>;

/* E7 quota threshold alerts */
export const QUOTA_ALERT_METRICS = ['max_users', 'max_hierarchy_levels', 'storage_gb'] as const;
/** An open alert on the entitlements response (`alerts`). */
export const entitlementAlertSchema = z.object({ metric: str, thresholdPct: int, usage: int, limit: int, createdAt: str });
export type QuotaAlert = z.infer<typeof entitlementAlertSchema>;
/** GET /platform/quota-alerts row (with the organization and the period; resolved once usage drops again). */
export const quotaAlertRowSchema = z.object({
  id: str,
  tenantId: str,
  orgCode: str,
  name: str,
  metric: str,
  thresholdPct: int,
  usage: int,
  limit: int,
  periodKey: str,
  resolvedAt: nstr,
  createdAt: str,
});
export type QuotaAlertRow = z.infer<typeof quotaAlertRowSchema>;

/* E4 dashboard rows (subsets of the audit / security rows) */
export const dashboardActivityRowSchema = z.object({ id: str, action: str, entity: str, entityId: nstr, tenantId: nstr, actorPlatformUserId: nstr, actorName: nstr, reason: nstr, createdAt: str });
export const dashboardSecurityRowSchema = z.object({ id: str, type: str, platformUserId: nstr, platformUserName: nstr, ip: nstr, createdAt: str });

/* E8 exports */
export const EXPORT_MAX_ROWS = 10_000;
