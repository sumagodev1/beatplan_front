/* Platform (Super Admin) domain — mirrors PRD §3 and schema section 1 */

export type TenantStatus = 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'ARCHIVED';
export type PlanTier = 'STARTER' | 'GROWTH' | 'PROFESSIONAL' | 'ENTERPRISE';
export type BillingCycle = 'MONTHLY' | 'ANNUAL';
export type TreeKey = 'ORG_REPORTING' | 'TERRITORY';

/** Capability modules that plans and tenants switch on/off (disabling never deletes data). */
export type ModuleKey =
  | 'CORE_USERS'
  | 'BEAT_PLANS'
  | 'VISITS'
  | 'ATTENDANCE'
  | 'GPS_LIVE'
  | 'TASKS'
  | 'STANDARD_REPORTS'
  | 'DYNAMIC_FORMS'
  | 'EXPENSES'
  | 'DYNAMIC_ENTITIES'
  | 'DYNAMIC_WORKFLOWS'
  | 'REPORT_BUILDER'
  | 'WEBHOOKS_API'
  | 'CUSTOM_DOMAIN'
  | 'SSO_SECURITY'
  | 'ERP_ADAPTERS'
  | 'DEDICATED_SLA';

/**
 * Super Admin per-level quota (tenant_hierarchy_quotas).
 * `levelNo` is the 1-based position of the level within the tree (ordered by level_order),
 * so quotas stay meaningful when a tenant inserts a middle level using spaced level_order values.
 * null = unlimited.
 */
export interface HierarchyQuota {
  treeKey: TreeKey;
  levelNo: number;
  maxUsersInLevel: number | null;
  maxUsersPerNode: number | null;
  maxChildNodes: number | null;
}

export interface Branding {
  appName: string;
  logoText: string;
  primary: string;
  secondary: string;
  customDomain?: string;
  emailFromName?: string;
  smsSenderId?: string;
  loginTagline?: string;
}

export interface PaymentRecord {
  id: string;
  invoiceNo: string;
  period: string;
  amount: number;
  currency: string;
  dueOn: string;
  paidOn?: string;
  method?: 'BANK_TRANSFER' | 'CHEQUE' | 'UPI' | 'CASH' | 'OTHER';
  reference?: string;
  status: 'PAID' | 'DUE' | 'OVERDUE';
}

export interface TenantLimits {
  maxUsers: number | null;
  storageGb: number;
  apiCallsPerMonth: number;
  maxEntities: number | null;
  maxWorkflows: number | null;
}

export interface TenantUsage {
  activeUsers: number;
  storageGb: number;
  apiCalls: number;
  webhookCalls: number;
}

export interface Tenant {
  id: string;
  code: string; // globally unique, immutable once live
  name: string;
  legalName: string;
  blueprintCode: string | null; // null = blank canvas
  industry: string;
  country: string;
  timezone: string;
  currency: string;
  status: TenantStatus;
  planId: PlanTier;
  billingCycle: BillingCycle;
  trialEndsAt?: string;
  subscriptionStart: string;
  subscriptionEnd: string;
  addOns: string[];
  enabledModules: ModuleKey[];
  maxHierarchyLevels: number;
  quotas: HierarchyQuota[];
  limits: TenantLimits;
  usage: TenantUsage;
  configVersion: number;
  branding: Branding;
  orgAdmin: { name: string; email: string; mobile: string; invitedAt: string; accepted: boolean };
  createdAt: string;
  updatedAt: string;
  statusHistory: { status: TenantStatus; at: string; by: string; reason?: string }[];
  payments: PaymentRecord[];
  /** Demo: size of the generated workspace (null = generated on first open). */
  workspaceProfile: 'FULL' | 'MEDIUM' | 'EMPTY' | null;
}

export interface Plan {
  id: PlanTier;
  name: string;
  segment: string;
  description: string;
  priceMonthly: number; // per active user, INR
  priceAnnual: number; // per active user per year, INR
  modules: ModuleKey[];
  highlights: string[];
  defaults: TenantLimits & { maxHierarchyLevels: number };
  isActive: boolean;
}

/** Platform role keys (data on `platform_users.role_keys`, PHASE3_CONTRACT §0; names / descriptions come from GET /platform/roles). */
export type PlatformRole = 'SUPER_ADMIN' | 'PLATFORM_SUPPORT' | 'PLATFORM_VIEWER';

export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  roles: PlatformRole[];
  status: 'ACTIVE' | 'DISABLED';
  mfa: boolean;
  lastLoginAt?: string;
  createdAt: string;
}

export interface AppVersionPolicy {
  platform: 'ANDROID' | 'IOS';
  latestVersion: string;
  minSupportedVersion: string;
  forceUpdate: boolean;
  updateMessage: string;
  storeUrl: string;
  updatedAt: string;
}

export interface AppRelease {
  id: string;
  platform: 'ANDROID' | 'IOS';
  version: string;
  releasedAt: string;
  notes: string;
  adoptionPct: number;
}

export interface MaintenanceBanner {
  id: string;
  title: string;
  message: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  audience: 'ALL' | 'SELECTED';
  tenantIds: string[];
  channels: ('WEB' | 'MOBILE')[];
  startsAt: string;
  endsAt: string;
  active: boolean;
  dismissible: boolean;
  createdBy: string;
  createdAt: string;
}

export interface SupportSession {
  id: string;
  tenantId: string;
  engineerId: string;
  engineerName: string;
  reason: string;
  ticketRef: string;
  accessLevel: 'READ_ONLY';
  durationMinutes: number;
  startedAt: string;
  expiresAt: string;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
  orgAdminNotified: boolean;
  actionsLogged: number;
}

export interface SystemSettings {
  security: {
    accessTokenTtlMin: number;
    refreshTokenTtlDays: number;
    refreshRotation: boolean;
    otpLength: number;
    otpExpirySec: number;
    maxLoginAttempts: number;
    passwordMinLength: number;
    platformMfaRequired: boolean;
  };
  retention: { rawGpsDays: number; routeSummaryMonths: number; auditLogYears: number; deletedTenantPurgeDays: number };
  defaults: { timezone: string; currency: string; locale: string; trialDays: number; defaultPlan: PlanTier };
  providers: { maps: string; sms: string; email: string; whatsapp: string; push: string; storage: string; backgroundLocationSdk: string };
  alerts: { expiryReminderDays: number[]; usageThresholdPct: number };
  billableActiveUser: string;
}
