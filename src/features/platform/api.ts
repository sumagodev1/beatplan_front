/**
 * Typed Phase 3 API (PHASE3_CONTRACT.md) through the session-aware realm clients: `platformApi` on the platform
 * realm (Super Admin portal), `orgAdminApi` on the tenant realm (organization admin). Every response is validated
 * with the zod schemas in ./schemas. In VITE_API_MODE=mock the in-browser mock (./mock) answers.
 */
import { z, type ZodType } from 'zod';
import type { DownloadResult, Pagination, QueryValue } from '@/api';
import { platformAuth, tenantAuth } from '@/auth';
import {
  addonRowSchema,
  adminUserRowSchema,
  appVersionRowSchema,
  brandingResponseSchema,
  domainRemoveResponseSchema,
  domainRowSchema,
  entitlementHistoryRowSchema,
  featureRowSchema,
  jobRowSchema,
  jobRunResponseSchema,
  levelQuotaRowSchema,
  maintenanceWindowRowSchema,
  onboardTenantResponseSchema,
  overridesUpdateResponseSchema,
  paymentRowSchema,
  planChangeResponseSchema,
  planPreflightSchema,
  planRowSchema,
  platformAuditRowSchema,
  platformDashboardSchema,
  reminderRowSchema,
  resendInviteResponseSchema,
  orgRoleRowSchema,
  rollbackPreviewSchema,
  rollbackResponseSchema,
  securityEventRowSchema,
  snapshotDetailSchema,
  snapshotRowSchema,
  statusChangeResponseSchema,
  statusHistoryRowSchema,
  subscriptionHistoryRowSchema,
  subscriptionSummarySchema,
  supportGrantRowSchema,
  supportOverviewSchema,
  templateRowSchema,
  tenantDetailSchema,
  tenantEntitlementsSchema,
  tenantListRowSchema,
  tenantSubscriptionViewSchema,
  tenantUsageSchema,
  transitionRowSchema,
  type AdminUserCreateRequest,
  type BillingCycle,
  type LanguageLabels,
  type LevelQuotaInput,
  type OnboardTenantRequest,
  type PaymentRecordRequest,
  type SupportGrantRequest,
  type TenantStatus,
  hierarchySummaryRowSchema,
  quotaAlertRowSchema,
  platformRoleRowSchema,
  platformSettingsSchema,
  platformUserCreateResponseSchema,
  platformUserRowSchema,
  settingsHistoryRowSchema,
  tenantAuditRowSchema,
  tenantDeviceRowSchema,
  tenantUserRowSchema,
  usageReportSchema,
  type PlatformUserInvite,
  type SettingKey,
  type SettingValues,
} from './schemas';

export const DEFAULT_PAGE_SIZE = 20;

/** One page of a page-numbered list with the server's pagination meta. */
export interface PageResult<T> {
  rows: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

type Query = Record<string, QueryValue>;

export function toPage<T>(rows: T[], p: Pagination | undefined, page: number, pageSize: number): PageResult<T> {
  return { rows, page: p?.page ?? page, pageSize: p?.pageSize ?? pageSize, total: p?.total ?? rows.length, hasMore: p?.hasMore ?? rows.length >= pageSize };
}

const enc = encodeURIComponent;
const pc = () => platformAuth.client;
const tc = () => tenantAuth.client;

async function get<T>(path: string, schema: ZodType<T>, query?: Query): Promise<T> {
  return (await pc().get(path, { schema, query })).data;
}
async function list<T>(path: string, row: ZodType<T>, query: Query & { page?: number; pageSize?: number } = {}): Promise<PageResult<T>> {
  const page = Number(query.page ?? 1);
  const pageSize = Number(query.pageSize ?? DEFAULT_PAGE_SIZE);
  const res = await pc().get(path, { schema: z.array(row), query: { ...query, page, pageSize } });
  return toPage(res.data, res.pagination, page, pageSize);
}
async function post<T>(path: string, body: unknown, schema: ZodType<T>, idempotencyKey?: string): Promise<T> {
  return (await pc().post(path, body, { schema, idempotencyKey })).data;
}
async function put<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await pc().put(path, body, { schema })).data;
}
async function patch<T>(path: string, body: unknown, schema: ZodType<T>): Promise<T> {
  return (await pc().patch(path, body, { schema })).data;
}

export interface TenantListQuery {
  search?: string;
  status?: string;
  industry?: string;
  country?: string;
  planKey?: string;
  sort?: 'createdAt' | 'name' | 'code' | 'status';
  order?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface PlanEntitlementInput {
  featureKey: string;
  enabled?: boolean;
  limitValue?: number | null;
}
export interface PlanPriceInput {
  billingCycle: BillingCycle;
  minLevels?: number;
  maxLevels?: number | null;
  currency?: string;
  amount: string;
  isActive?: boolean;
}
export interface PlanCreateRequest {
  key: string;
  name: string;
  description?: string;
  tierOrder: number;
  trialDays?: number;
  entitlements: PlanEntitlementInput[];
  prices: PlanPriceInput[];
  reason: string;
}
export type PlanUpdateRequest = Partial<Omit<PlanCreateRequest, 'key' | 'reason'>> & { isActive?: boolean; reason: string };

export interface FeatureCreateRequest {
  key: string;
  kind: 'MODULE' | 'LIMIT' | 'FEATURE';
  category: string;
  labels: LanguageLabels;
  description?: string;
  unit?: string;
  sortOrder?: number;
  reason: string;
}
export type FeatureUpdateRequest = Partial<Omit<FeatureCreateRequest, 'key' | 'kind' | 'reason'>> & { isActive?: boolean; reason: string };

export interface AddonCreateRequest {
  key: string;
  name: string;
  description?: string;
  featureKey: string;
  limitIncrement?: number;
  prices: Partial<Record<BillingCycle, string>>;
  currency?: string;
  reason: string;
}
export type AddonUpdateRequest = Partial<Omit<AddonCreateRequest, 'key' | 'featureKey' | 'currency' | 'reason'>> & { isActive?: boolean; reason: string };

export interface PlanChangeRequest {
  planKey: string;
  billingCycle?: BillingCycle;
  effective?: 'NEXT_CYCLE' | 'IMMEDIATE';
  force?: boolean;
  remediationPlan?: string;
  reason: string;
}

export interface OverrideInput {
  featureKey: string;
  enabled?: boolean | null;
  limitValue?: number | null;
  unlimited?: boolean;
  remove?: boolean;
}

export interface AppVersionInput {
  platform?: 'android' | 'ios';
  versionName?: string;
  buildNumber?: number;
  releaseNotes?: string | null;
  storeUrl?: string;
  minimumSupportedBuild?: number;
  latestBuild?: number;
  blockedBuilds?: number[];
  forceUpdate?: boolean;
  gracePeriodHours?: number | null;
  /** Phase 10 §11.1 (D-12): builds from this number must send deviceTime on sync push; null clears. */
  deviceTimeRequiredFromBuild?: number | null;
  /** E9: required (min 5), stored in the audit row. */
  reason: string;
}

export interface MaintenanceEnableRequest {
  scope: 'GLOBAL' | 'TENANT';
  tenantId?: string;
  platforms: ('android' | 'ios' | 'web')[];
  message: LanguageLabels;
  startsAt: string;
  endsAt?: string;
  allowLogin: boolean;
  /** E9: required (min 5), stored in the audit row. */
  reason: string;
}

/** E4 dashboard filters (all optional, kept in the URL by the screen). */
export interface DashboardQuery {
  from?: string;
  to?: string;
  planKey?: string;
  status?: string;
  industry?: string;
  country?: string;
}

export interface PlatformUserQuery {
  q?: string;
  role?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export interface UsageQuery {
  asOf?: string;
  planKey?: string;
  status?: string;
  q?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditQuery {
  action?: string;
  entity?: string;
  entityId?: string;
  tenantId?: string;
  actorPlatformUserId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

/** Drop empty filter values so the URL / request carries only what is set. */
export function compact<T extends object>(q: T): Partial<T> {
  return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Partial<T>;
}

/** E8: CSV exports (UTF-8 with BOM, at most EXPORT_MAX_ROWS rows; above → 400 VALIDATION_FAILED `TOO_MANY_ROWS`). */
async function download(path: string, query: Query): Promise<DownloadResult> {
  const res = await pc().get<DownloadResult>(path, { query: compact(query) as Query, responseType: 'blob', headers: { Accept: 'text/csv, application/json' } });
  return res.data;
}

const t = (id: string) => `/platform/tenants/${enc(id)}`;

export const platformApi = {
  dashboard: (q: DashboardQuery = {}) => get('/platform/dashboard', platformDashboardSchema, compact(q) as Query),

  /* E1 platform users and roles */
  platformRoles: () => get('/platform/roles', z.array(platformRoleRowSchema)),
  platformUsers: (q: PlatformUserQuery = {}) => list('/platform/users', platformUserRowSchema, compact(q) as Query),
  invitePlatformUser: (body: PlatformUserInvite & { reason: string }, idempotencyKey: string) => post('/platform/users', body, platformUserCreateResponseSchema, idempotencyKey),
  updatePlatformUser: (id: string, body: { roles?: string[]; status?: 'ACTIVE' | 'DISABLED'; reason: string }) => patch(`/platform/users/${enc(id)}`, body, platformUserRowSchema),

  /* E2 usage and licence report (the report carries its own paging next to the totals) */
  usageReport: (q: UsageQuery = {}) => get('/platform/usage', usageReportSchema, compact({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? DEFAULT_PAGE_SIZE }) as Query),
  exportUsage: (q: Omit<UsageQuery, 'page' | 'pageSize'> = {}) => download('/platform/usage/export.csv', { ...q }),

  /* E3 platform system settings */
  settings: () => get('/platform/settings', platformSettingsSchema),
  updateSetting: <K extends SettingKey>(key: K, value: SettingValues[K], reason: string, version: number) => patch('/platform/settings', { key, value, reason, version }, platformSettingsSchema),
  settingsHistory: (q: { key?: string; page?: number } = {}) => list('/platform/settings/history', settingsHistoryRowSchema, compact(q) as Query),

  /* E5 organization detail views (masked PII as served; each read is audited) */
  tenantUsers: (id: string, q: { q?: string; page?: number } = {}) => list(`${t(id)}/users`, tenantUserRowSchema, compact(q) as Query),
  tenantDevices: (id: string, page = 1) => list(`${t(id)}/devices`, tenantDeviceRowSchema, { page }),
  tenantAudit: (id: string, q: { action?: string; page?: number } = {}) => list(`${t(id)}/audit`, tenantAuditRowSchema, compact(q) as Query),
  hierarchySummary: (id: string) => get(`${t(id)}/hierarchy-summary`, z.array(hierarchySummaryRowSchema)),

  /* E7 quota alerts (all organizations, or one) */
  quotaAlerts: (q: { tenantId?: string; page?: number } = {}) => list('/platform/quota-alerts', quotaAlertRowSchema, compact(q) as Query),

  /* E8 exports */
  exportTenants: (q: Omit<TenantListQuery, 'page' | 'pageSize'> = {}) => download('/platform/tenants/export.csv', { ...q }),
  exportAudit: (q: Omit<AuditQuery, 'page' | 'pageSize'> = {}) => download('/platform/audit/export.csv', { ...q }),

  /* organizations */
  tenants: (q: TenantListQuery = {}) => list('/platform/tenants', tenantListRowSchema, { ...q }),
  tenant: (id: string) => get(t(id), tenantDetailSchema),
  onboard: (body: OnboardTenantRequest, idempotencyKey: string) => post('/platform/tenants', body, onboardTenantResponseSchema, idempotencyKey),
  updateTenant: (id: string, body: Record<string, unknown> & { reason: string }) => patch(t(id), body, tenantDetailSchema),
  changeStatus: (id: string, status: TenantStatus, reason: string) => post(`${t(id)}/status`, { status, reason }, statusChangeResponseSchema),
  statusHistory: (id: string, page = 1) => list(`${t(id)}/status-history`, statusHistoryRowSchema, { page }),
  resendInvite: (id: string, userId?: string) => post(`${t(id)}/admin/resend-invite`, userId ? { userId } : {}, resendInviteResponseSchema),
  transitions: () => get('/platform/tenant-status-transitions', z.array(transitionRowSchema)),
  templates: () => get('/platform/templates', z.array(templateRowSchema)),
  template: (key: string) => get(`/platform/templates/${enc(key)}`, templateRowSchema),

  /* catalogue */
  features: () => get('/platform/features', z.array(featureRowSchema)),
  createFeature: (body: FeatureCreateRequest) => post('/platform/features', body, featureRowSchema),
  updateFeature: (key: string, body: FeatureUpdateRequest) => patch(`/platform/features/${enc(key)}`, body, featureRowSchema),
  plans: () => get('/platform/plans', z.array(planRowSchema)),
  plan: (id: string) => get(`/platform/plans/${enc(id)}`, planRowSchema),
  createPlan: (body: PlanCreateRequest) => post('/platform/plans', body, planRowSchema),
  updatePlan: (id: string, body: PlanUpdateRequest) => patch(`/platform/plans/${enc(id)}`, body, planRowSchema),
  addons: () => get('/platform/addons', z.array(addonRowSchema)),
  createAddon: (body: AddonCreateRequest) => post('/platform/addons', body, addonRowSchema),
  updateAddon: (id: string, body: AddonUpdateRequest) => patch(`/platform/addons/${enc(id)}`, body, addonRowSchema),

  /* subscription */
  subscription: (id: string) => get(`${t(id)}/subscription`, tenantSubscriptionViewSchema),
  /** D3: billing writes take an Idempotency-Key — one per user attempt, stable across retries of the same submit. */
  assignSubscription: (id: string, body: { planKey: string; billingCycle: BillingCycle; startDate?: string; trial?: boolean; trialDays?: number; reason: string }, idempotencyKey?: string) =>
    post(`${t(id)}/subscription`, body, subscriptionSummarySchema, idempotencyKey),
  updateSubscription: (id: string, body: { autoRenew?: boolean; paymentStatus?: string; reason: string }) => patch(`${t(id)}/subscription`, body, subscriptionSummarySchema),
  preflight: (id: string, planKey: string) => get(`${t(id)}/subscription/preflight`, planPreflightSchema, { planKey }),
  changePlan: (id: string, body: PlanChangeRequest) => post(`${t(id)}/subscription/change-plan`, body, planChangeResponseSchema),
  cancelScheduledChange: (id: string, reason: string) => post(`${t(id)}/subscription/cancel-scheduled-change`, { reason }, subscriptionSummarySchema),
  renew: (id: string, body: { billingCycle?: BillingCycle; reason: string }, idempotencyKey?: string) => post(`${t(id)}/subscription/renew`, body, subscriptionSummarySchema, idempotencyKey),
  extend: (id: string, body: { endDate: string; reason: string }) => post(`${t(id)}/subscription/extend`, body, subscriptionSummarySchema),
  subscriptionHistory: (id: string, page = 1) => list(`${t(id)}/subscription/history`, subscriptionHistoryRowSchema, { page }),
  attachAddon: (id: string, body: { addonKey: string; quantity?: number; reason: string }, idempotencyKey?: string) =>
    post(`${t(id)}/subscription/addons`, body, tenantSubscriptionViewSchema, idempotencyKey),
  removeAddon: (id: string, rowId: string, body: { reason: string; force?: boolean }) => post(`${t(id)}/subscription/addons/${enc(rowId)}/remove`, body, tenantSubscriptionViewSchema),
  payments: (id: string, page = 1) => list(`${t(id)}/payments`, paymentRowSchema, { page }),
  recordPayment: (id: string, body: PaymentRecordRequest, idempotencyKey?: string) => post(`${t(id)}/payments`, body, paymentRowSchema, idempotencyKey),
  reminders: (q: { tenantId?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}) => list('/platform/renewal-reminders', reminderRowSchema, q),
  jobs: () => get('/platform/jobs', z.array(jobRowSchema)),
  runJob: (key: string, body: { asOf?: string; reason: string }) => post(`/platform/jobs/${enc(key)}/run`, body, jobRunResponseSchema),
  getJobRun: (runId: string) => get(`/platform/jobs/runs/${enc(runId)}`, jobRunResponseSchema),

  /* entitlements, quotas, usage */
  entitlements: (id: string) => get(`${t(id)}/entitlements`, tenantEntitlementsSchema),
  updateOverrides: (id: string, body: { overrides: OverrideInput[]; force?: boolean; remediationPlan?: string; reason: string }) =>
    put(`${t(id)}/entitlements/overrides`, body, overridesUpdateResponseSchema),
  entitlementHistory: (id: string, q: { featureKey?: string; page?: number } = {}) => list(`${t(id)}/entitlements/history`, entitlementHistoryRowSchema, q),
  quotas: (id: string) => get(`${t(id)}/quotas`, z.array(levelQuotaRowSchema)),
  updateQuotas: (id: string, quotas: LevelQuotaInput[], reason: string) => put(`${t(id)}/quotas`, { quotas, reason }, z.array(levelQuotaRowSchema)),
  usage: (id: string, q: { from?: string; to?: string } = {}) => get(`${t(id)}/usage`, tenantUsageSchema, q),

  /* branding, domains, config versions */
  branding: (id: string) => get(`${t(id)}/branding`, brandingResponseSchema),
  updateBranding: (id: string, body: { primaryColor?: string; secondaryColor?: string | null; logoUrl?: string | null; appName?: string | null; reason: string }) =>
    put(`${t(id)}/branding`, body, brandingResponseSchema),
  domains: (id: string) => get(`${t(id)}/domains`, z.array(domainRowSchema)),
  addDomain: (id: string, domain: string, reason: string) => post(`${t(id)}/domains`, { domain, reason }, domainRowSchema),
  verifyDomain: (id: string, domainId: string) => post(`${t(id)}/domains/${enc(domainId)}/verify`, {}, domainRowSchema),
  removeDomain: (id: string, domainId: string, reason: string) => post(`${t(id)}/domains/${enc(domainId)}/remove`, { reason }, domainRemoveResponseSchema),
  configVersions: (id: string, page = 1) => list(`${t(id)}/config-versions`, snapshotRowSchema, { page }),
  configVersion: (id: string, version: number) => get(`${t(id)}/config-versions/${version}`, snapshotDetailSchema),
  /** D6 (new endpoint): 404 until the backend has it — callers fall back to the snapshot diff. */
  rollbackPreview: (id: string, version: number) => get(`${t(id)}/config-versions/${version}/rollback-preview`, rollbackPreviewSchema),
  rollback: (id: string, version: number, reason: string, confirmSecurityChanges?: boolean) =>
    post(`${t(id)}/config-versions/${version}/rollback`, confirmSecurityChanges ? { reason, confirmSecurityChanges: true } : { reason }, rollbackResponseSchema),

  /* support access */
  grantSupport: (id: string, body: SupportGrantRequest) => post(`${t(id)}/support-access`, body, supportGrantRowSchema),
  supportGrants: (id: string, page = 1) => list(`${t(id)}/support-access`, supportGrantRowSchema, { page }),
  revokeSupport: (id: string, grantId: string, reason: string) => post(`${t(id)}/support-access/${enc(grantId)}/revoke`, { reason }, supportGrantRowSchema),
  supportOverview: (id: string) => get(`/platform/support/tenants/${enc(id)}/overview`, supportOverviewSchema),

  /* logs */
  auditLogs: (q: AuditQuery = {}) => list('/platform/audit-logs', platformAuditRowSchema, compact(q) as Query),
  securityEvents: (q: { type?: string; platformUserId?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}) => list('/platform/security-events', securityEventRowSchema, q),

  /* app versions & maintenance */
  appVersions: () => get('/platform/app-versions', z.array(appVersionRowSchema)),
  createAppVersion: (body: AppVersionInput) => post('/platform/app-versions', body, appVersionRowSchema),
  updateAppVersion: (id: string, body: AppVersionInput) => patch(`/platform/app-versions/${enc(id)}`, body, appVersionRowSchema),
  appVersionHistory: (page = 1) => list('/platform/app-versions/history', platformAuditRowSchema, { page }),
  maintenance: () => get('/platform/maintenance', z.array(maintenanceWindowRowSchema)),
  enableMaintenance: (body: MaintenanceEnableRequest) => post('/platform/maintenance/enable', body, maintenanceWindowRowSchema),
  disableMaintenance: (id: string, reason: string) => post('/platform/maintenance/disable', { id, reason }, maintenanceWindowRowSchema),
  maintenanceHistory: (page = 1) => list('/platform/maintenance/history', platformAuditRowSchema, { page }),
};

/** Organization admin (tenant realm). */
export const orgAdminApi = {
  /** D1 (new endpoint): organization roles; 404 until the backend has it — callers fall back to the users' role keys. */
  roles: () =>
    tc()
      .get('/admin/roles', { schema: z.array(orgRoleRowSchema) })
      .then((r) => r.data),
  entitlements: () =>
    tc()
      .get('/admin/entitlements', { schema: tenantEntitlementsSchema })
      .then((r) => r.data),
  users: async (q: { search?: string; status?: string; roleId?: string; page?: number; pageSize?: number } = {}): Promise<PageResult<z.infer<typeof adminUserRowSchema>>> => {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? DEFAULT_PAGE_SIZE;
    const res = await tc().get('/admin/users', { schema: z.array(adminUserRowSchema), query: { ...q, page, pageSize } });
    return toPage(res.data, res.pagination, page, pageSize);
  },
  createUser: (body: AdminUserCreateRequest, idempotencyKey: string) =>
    tc()
      .post('/admin/users', body, { schema: adminUserRowSchema, idempotencyKey })
      .then((r) => r.data),
  supportGrants: async (page = 1) => {
    const res = await tc().get('/admin/support-access', { schema: z.array(supportGrantRowSchema), query: { page, pageSize: DEFAULT_PAGE_SIZE } });
    return toPage(res.data, res.pagination, page, DEFAULT_PAGE_SIZE);
  },
  revokeSupport: (id: string, reason: string) =>
    tc()
      .post(`/admin/support-access/${enc(id)}/revoke`, { reason }, { schema: supportGrantRowSchema })
      .then((r) => r.data),
};
