/**
 * In-browser mock of the Phase 3 contract (PHASE3_CONTRACT.md) for VITE_API_MODE=mock. Contract-shaped data:
 * the catalogue mirrors the backend seed (beatplan_back/prisma/seed-catalogue.ts, placeholder prices), and the
 * organizations are the sample tenants (same ids, so the organization portal of the persona hub sees the same
 * entitlements). State is kept in localStorage (`beatplan.v2.mockPlatform`).
 *
 * Authorization: a platform bearer token (Super Admin session) is checked by the auth mock; without any
 * Authorization header the sample-data persona view (mock mode only) is treated as the Super Admin, exactly like
 * the Phase 2 admin endpoints.
 */
import * as mockMaps from '@/features/maps/mock';
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import { loadJSON, saveJSON } from '@/store/persist';
import { usePlatform } from '@/store/platform';
import { ensureWorkspace } from '@/store/workspaces';
import { uuid } from '@/lib/utils';
import type { PlatformRole, PlatformUser as LocalPlatformUser } from '@/types';
import { CLOSEOUT_REASON_MIN, EXPORT_MAX_ROWS, SETTING_KEYS, settingFormSchemas, type HierarchySummaryRow, type PlatformUserRow, type QuotaAlert, type SettingKey, type SettingValues, type SettingsHistoryRow, type TenantAuditRow, type TenantDeviceRow, type TenantUserRow, platformToday, tenantToday } from './schemas';
import type {
  AddonRow,
  AdminUserRow,
  AppVersionRow,
  Branding,
  DomainRow,
  EntitlementHistoryRow,
  EntitlementItem,
  FeatureRow,
  JobRow,
  LevelQuotaRow,
  MaintenanceWindowRow,
  OverrideRow,
  PaymentRow,
  PlanPreflight,
  PlanRow,
  PlatformAuditRow,
  PreflightViolation,
  ReminderRow,
  SecurityEventRow,
  StatusHistoryRow,
  SubscriptionHistoryRow,
  SubscriptionSummary,
  SupportGrantRow,
  TenantAddonRow,
  TenantDetail,
  TenantEntitlements,
  TenantStatus,
  UsageDailyRow,
  UsageNow,
} from './schemas';

/* ---------------- catalogue (mirrors the backend seed) ---------------- */
type Kind = 'MODULE' | 'LIMIT' | 'FEATURE';
const CATALOGUE: [string, Kind, string, string, string?][] = [
  ['beat_planning', 'MODULE', 'CORE', 'Beat planning'],
  ['visits', 'MODULE', 'CORE', 'Visits'],
  ['attendance', 'MODULE', 'CORE', 'Attendance'],
  ['customers', 'MODULE', 'CORE', 'Customers'],
  ['gps_tracking', 'MODULE', 'CORE', 'GPS tracking'],
  ['targets', 'MODULE', 'CORE', 'Targets'],
  ['tasks', 'MODULE', 'CORE', 'Tasks'],
  ['expenses', 'MODULE', 'CORE', 'Expenses & claims'],
  ['approvals', 'MODULE', 'CORE', 'Approvals'],
  ['notifications', 'MODULE', 'CORE', 'Notifications'],
  ['reports', 'MODULE', 'CORE', 'Reports'],
  ['report_builder', 'MODULE', 'CORE', 'Report builder'],
  ['integrations', 'MODULE', 'CORE', 'Integrations hub (webhooks / API)'],
  ['sso', 'MODULE', 'CORE', 'Single sign-on'],
  ['dynamic_entities', 'MODULE', 'CORE', 'Dynamic entities & workflows'],
  ['sfa', 'MODULE', 'EXTENSION', 'Sales force automation'],
  ['ddm', 'MODULE', 'EXTENSION', 'Dealer & distribution'],
  ['max_users', 'LIMIT', 'LIMIT', 'Maximum users', 'users'],
  ['max_hierarchy_levels', 'LIMIT', 'LIMIT', 'Maximum hierarchy levels', 'levels'],
  ['storage_gb', 'LIMIT', 'LIMIT', 'Storage', 'GB'],
  ['max_devices_per_user', 'LIMIT', 'LIMIT', 'Devices per user', 'devices'],
  ['api_calls_per_day', 'LIMIT', 'LIMIT', 'API / webhook calls per day', 'calls'],
  ['max_workflows', 'LIMIT', 'LIMIT', 'Workflows', 'workflows'],
  ['max_approval_levels', 'LIMIT', 'LIMIT', 'Approval levels per rule', 'levels'],
  // Phase 11 §13.B1: rows of finished background exports per calendar month (`used` stays null until exports count it)
  ['export_rows_per_month', 'LIMIT', 'LIMIT', 'Export rows per month', 'rows'],
  ['custom_domain', 'FEATURE', 'FEATURE', 'Custom domains'],
  ['white_label', 'FEATURE', 'FEATURE', 'White-label branding'],
  ['data_export', 'FEATURE', 'FEATURE', 'Data export'],
];
const STARTER = ['beat_planning', 'visits', 'attendance', 'customers', 'notifications', 'reports'];
const GROWTH = [...STARTER, 'gps_tracking', 'targets', 'tasks', 'expenses', 'approvals'];
const PRO = [...GROWTH, 'report_builder', 'integrations', 'dynamic_entities'];
const ENT = [...PRO, 'sso', 'sfa', 'ddm'];
const PLAN_SEED: { key: string; name: string; tier: number; desc: string; modules: string[]; features: string[]; limits: Record<string, number | null>; monthly: number }[] = [
  {
    key: 'STARTER',
    name: 'Starter',
    tier: 1,
    desc: 'Core users, beat plans, visits, attendance, basic hierarchy quotas',
    modules: STARTER,
    features: ['data_export'],
    limits: { max_users: 25, max_hierarchy_levels: 3, storage_gb: 5, max_devices_per_user: 1, api_calls_per_day: 0, max_workflows: 0, max_approval_levels: 5, export_rows_per_month: 1_000_000 },
    monthly: 2999,
  },
  {
    key: 'GROWTH',
    name: 'Growth',
    tier: 2,
    desc: 'Starter + GPS, targets, tasks, expenses and approvals',
    modules: GROWTH,
    features: ['data_export'],
    limits: { max_users: 100, max_hierarchy_levels: 5, storage_gb: 25, max_devices_per_user: 2, api_calls_per_day: 10000, max_workflows: 0, max_approval_levels: 5, export_rows_per_month: 10_000_000 },
    monthly: 7999,
  },
  {
    key: 'PROFESSIONAL',
    name: 'Professional',
    tier: 3,
    desc: 'Growth + dynamic entities / workflows, report builder, webhooks / API hub',
    modules: PRO,
    features: ['data_export', 'white_label'],
    limits: { max_users: 500, max_hierarchy_levels: 8, storage_gb: 100, max_devices_per_user: 2, api_calls_per_day: 100000, max_workflows: 30, max_approval_levels: 5, export_rows_per_month: 50_000_000 },
    monthly: 19999,
  },
  {
    key: 'ENTERPRISE',
    name: 'Enterprise',
    tier: 4,
    desc: 'Professional + custom domains, SSO, industry extensions, unlimited quotas',
    modules: ENT,
    features: ['data_export', 'white_label', 'custom_domain'],
    limits: { max_users: null, max_hierarchy_levels: 15, storage_gb: null, max_devices_per_user: 3, api_calls_per_day: null, max_workflows: null, max_approval_levels: 5, export_rows_per_month: null },
    monthly: 49999,
  },
];
const BANDS = [
  { minLevels: 1, maxLevels: 3 as number | null, factor: 1 },
  { minLevels: 4, maxLevels: 6 as number | null, factor: 1.25 },
  { minLevels: 7, maxLevels: null as number | null, factor: 1.5 },
];
const CYCLE_FACTOR = { MONTHLY: 1, QUARTERLY: 2.85, ANNUAL: 10 } as const;
type Cycle = keyof typeof CYCLE_FACTOR;
const CYCLE_MONTHS: Record<Cycle, number> = { MONTHLY: 1, QUARTERLY: 3, ANNUAL: 12 };

/** Lifecycle is data (tenant_status_transitions). */
const TRANSITIONS: { fromStatus: TenantStatus; toStatus: TenantStatus; action: string; revokesSessions: boolean; requiresReason: boolean; requiresActiveSubscription: boolean; labels: { en: string } }[] = [
  { fromStatus: 'TRIAL', toStatus: 'ACTIVE', action: 'activate', revokesSessions: false, requiresReason: true, requiresActiveSubscription: true, labels: { en: 'Activate' } },
  { fromStatus: 'TRIAL', toStatus: 'SUSPENDED', action: 'suspend', revokesSessions: true, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Suspend' } },
  { fromStatus: 'TRIAL', toStatus: 'EXPIRED', action: 'expire', revokesSessions: true, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Expire' } },
  { fromStatus: 'ACTIVE', toStatus: 'SUSPENDED', action: 'suspend', revokesSessions: true, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Suspend' } },
  { fromStatus: 'ACTIVE', toStatus: 'EXPIRED', action: 'expire', revokesSessions: true, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Expire' } },
  { fromStatus: 'ACTIVE', toStatus: 'ARCHIVED', action: 'archive', revokesSessions: false, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Archive' } },
  { fromStatus: 'SUSPENDED', toStatus: 'ACTIVE', action: 'reactivate', revokesSessions: false, requiresReason: true, requiresActiveSubscription: true, labels: { en: 'Reactivate' } },
  { fromStatus: 'SUSPENDED', toStatus: 'EXPIRED', action: 'expire', revokesSessions: true, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Expire' } },
  { fromStatus: 'SUSPENDED', toStatus: 'ARCHIVED', action: 'archive', revokesSessions: false, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Archive' } },
  { fromStatus: 'EXPIRED', toStatus: 'ACTIVE', action: 'reactivate', revokesSessions: false, requiresReason: true, requiresActiveSubscription: true, labels: { en: 'Reactivate' } },
  { fromStatus: 'EXPIRED', toStatus: 'ARCHIVED', action: 'archive', revokesSessions: false, requiresReason: true, requiresActiveSubscription: false, labels: { en: 'Archive' } },
];

/** D4: the run row as GET /platform/jobs/runs/:runId returns it (the mock finishes runs at once). */
const jobRunDto = (jobKey: string, r: NonNullable<JobRow['lastRun']>) => ({
  id: r.id, jobKey, runFor: r.runFor, trigger: r.trigger, status: r.status, summary: r.summary ?? null, error: r.error ?? null,
  attempt: 1, tenantId: null, startedAt: r.startedAt, finishedAt: r.finishedAt ?? null, heartbeatAt: null, nextRetryAt: null,
});

/** Modules whose switch-off would hide existing records (preflight violation unless forced). */
const DATA_MODULES = ['customers', 'visits', 'attendance'];
/** D1: organization roles (GET /admin/roles) — the template's system roles; the login channel follows from permissions. */
const ORG_ROLES: { key: string; name: string; channel: string }[] = [
  { key: 'ORG_ADMIN', name: 'Organization admin', channel: 'WEB' },
  { key: 'MANAGER', name: 'Manager', channel: 'BOTH' },
  { key: 'FIELD_EMPLOYEE', name: 'Field employee', channel: 'MOBILE' },
];
const ROLE_KEYS = ORG_ROLES.map((r) => r.key);
/** Phase 4: the RBAC mock validates `roleKeys` of POST /admin/users against the organization's ACTIVE roles. */
let roleKeyCheck: ((tenantId: string, key: string) => boolean) | null = null;
export function setMockRoleKeyCheck(fn: ((tenantId: string, key: string) => boolean) | null) {
  roleKeyCheck = fn;
}
/** Phase 4: grant rules of POST /admin/users (the RBAC mock throws 403 FORBIDDEN like the server). */
let roleGrantCheck: ((req: MockRequest, tenantId: string, roleKeys: string[]) => void) | null = null;
export function setMockRoleGrantCheck(fn: ((req: MockRequest, tenantId: string, roleKeys: string[]) => void) | null) {
  roleGrantCheck = fn;
}
/** Phase 4: the users of an organization as the Phase 3 mock keeps them (the RBAC mock adds roles and scope). */
export function mockTenantUsers(tenantId: string): AdminUserRow[] {
  return usersOf(tenantId);
}
/** Phase 4 (PATCH /admin/users/:id): change a user's profile / status in the Phase 3 user store. */
export function mockUpdateTenantUser(tenantId: string, userId: string, patch: Partial<Pick<AdminUserRow, 'name' | 'email' | 'status'>>): AdminUserRow | null {
  const row = usersOf(tenantId).find((u) => u.id === userId);
  if (!row) return null;
  Object.assign(row, patch);
  save();
  return row;
}
/** Phase 7: a person created through /admin/employees (or an employee import) joins the Phase 3 user store. */
export function mockAddTenantUser(tenantId: string, row: AdminUserRow): AdminUserRow {
  usersOf(tenantId).push(row);
  save();
  return row;
}
/** Phase 4: the plan's user limit check on reactivation (409 USER_LIMIT_EXCEEDED like POST /admin/users). */
export function mockAssertUserLimit(tenantId: string) {
  const limit = resolve(tenantId).get('max_users')?.limit ?? null;
  const used = usersOf(tenantId).filter((u) => u.status === 'ACTIVE').length;
  if (limit !== null && used >= limit) throw new ApiError({ code: 'USER_LIMIT_EXCEEDED', message: 'User limit reached', status: 409, details: { key: 'max_users', limit, used, requested: 1, upgradeHint: true } });
}
/** Phase 4: enabled modules of an organization (null = unknown organization → nothing hidden). */
export function mockEnabledModules(tenantId: string): Set<string> | null {
  const sub = mockSubscriptionModules(tenantId);
  if (!sub) return null;
  // §11.9.2 modules the organization switched off are hidden like modules outside the plan.
  for (const k of orgModulesOff(tenantId)) sub.delete(k);
  return sub;
}
/** The modules of the subscription, ignoring the organization's own switches (null = unknown tenant). */
export function mockSubscriptionModules(tenantId: string): Set<string> | null {
  syncSampleTenants();
  if (!state.tenants.some((x) => x.id === tenantId)) return null;
  return new Set(entitlementsOf(tenantId).modules);
}
/** Whether the organization has an active (or trial) subscription. */
export function mockSubscriptionActive(tenantId: string): boolean {
  return Boolean(activeSub(tenantId));
}
/** Every MODULE of the catalogue, in catalogue order (§11.9.2 GET /admin/modules). */
export function mockModuleCatalogue(): { key: string; labels: Record<string, string>; category: string; policySections: string[] }[] {
  syncSampleTenants();
  return state.features.filter((f) => f.kind === 'MODULE').map((f) => ({ key: f.key, labels: { ...f.labels }, category: f.category, policySections: MODULE_POLICY_SECTIONS[f.key] ?? [] }));
}
/** feature_catalogue.policy_sections (backend seed-catalogue.ts): the policy sections a module's settings are made of. */
const MODULE_POLICY_SECTIONS: Record<string, string[]> = { beat_planning: ['beat'], visits: ['visit'], attendance: ['attendance'], customers: ['customer'], gps_tracking: ['gps'], notifications: ['notification'] };
let orgModulesOff: (tenantId: string) => Iterable<string> = () => [];
/** The org-core mock tells which modules an organization switched off (tenant_module_settings). */
export function setMockOrgModulesOff(fn: ((tenantId: string) => Iterable<string>) | null) {
  orgModulesOff = fn ?? (() => []);
}
/** Phase 5: the organization's hierarchy quotas per tree and level position (tenant_hierarchy_quotas, set by the Super Admin). */
export function mockLevelQuotas(tenantId: string): Omit<LevelQuotaRow, 'usersAtLevel'>[] {
  return state.quotas[tenantId] ?? [];
}
/**
 * Phase 5 review fix: quota rows (keyed by level position) follow their level when a restructure inserts or removes a
 * level — rows at / below an inserted position move down one; the row of a removed level is deleted, the rows below
 * move up. Super Admin positions therefore change after a restructure.
 */
export function mockShiftLevelQuotas(tenantId: string, treeKey: string, position: number, op: 'insert' | 'remove') {
  const rows = state.quotas[tenantId];
  if (!rows) return;
  state.quotas[tenantId] = rows
    .filter((q) => !(op === 'remove' && q.treeKey === treeKey && q.levelOrder === position))
    .map((q) => (q.treeKey !== treeKey ? q : op === 'insert' ? (q.levelOrder >= position ? { ...q, levelOrder: q.levelOrder + 1 } : q) : q.levelOrder > position ? { ...q, levelOrder: q.levelOrder - 1 } : q));
  save();
}
/** Phase 5: `placement` on POST /admin/users, handled by the hierarchy mock (installed after this one). */
export interface MockPlacement {
  nodeId: string;
  roleId?: string | null;
  effectiveFrom?: string;
}
let placementHook: ((req: MockRequest, tenantId: string, userId: string, placement: MockPlacement) => void) | null = null;
export function setMockPlacementHook(hook: typeof placementHook) {
  placementHook = hook;
}
/** A LIMIT entitlement of the organization (null = unlimited; a key the stored catalogue lacks = unlimited). */
export function mockLimit(tenantId: string, key: string): number | null {
  syncSampleTenants();
  if (!state.tenants.some((x) => x.id === tenantId)) return null;
  const r = resolve(tenantId).get(key);
  return r ? r.limit : null;
}
/** A FEATURE entitlement of the organization (Phase 11 W4: `data_export`); a key the catalogue lacks = off. */
export function mockFeatureOn(tenantId: string, key: string): boolean {
  syncSampleTenants();
  return Boolean(resolve(tenantId).get(key)?.enabled) && Boolean(activeSub(tenantId));
}
/** §11.9.5 approval levels per rule: plan limit `max_approval_levels` (missing → 5, unlimited → 15, at most 15). */
export function mockApprovalLevels(tenantId: string): number {
  syncSampleTenants();
  if (!state.tenants.some((x) => x.id === tenantId)) return 5;
  const r = resolve(tenantId).get('max_approval_levels');
  if (!r || r.limit === undefined) return 5;
  if (r.limit === null) return 15;
  return Math.min(Math.max(r.limit, 1), 15);
}
/** Phase 5: entitlement `max_hierarchy_levels` (levels per tree; null = unlimited). */
export function mockMaxHierarchyLevels(tenantId: string): number | null {
  syncSampleTenants();
  if (!state.tenants.some((x) => x.id === tenantId)) return null;
  return maxLevels(tenantId);
}
/** Snapshot areas / policy keys whose rollback changes security (D6: needs `confirmSecurityChanges`). */
const SECURITY_AREAS = ['roles', 'permissions'];
const SECURITY_POLICY = /^(auth|security|session|password)/;

/* ---------------- state ---------------- */
interface MTenant {
  id: string;
  code: string;
  name: string;
  legalName: string | null;
  industry: string | null;
  country: string;
  timezone: string;
  status: TenantStatus;
  configVersion: number;
  entitlementVersion: number;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  address: string | null;
  templateKey: string | null;
  branding: Branding;
  activatedAt: string | null;
  createdAt: string;
  updatedAt: string;
  sampleUsers: number;
}
type MSub = Omit<SubscriptionSummary, 'daysToExpiry'> & { tenantId: string };
interface MSnapshot {
  configVersion: number;
  changeType: string;
  reason: string | null;
  actorType: string;
  actorId: string | null;
  createdAt: string;
  data: Record<string, unknown>;
}

export interface MockPlatformState {
  seeded: string[];
  tenants: MTenant[];
  statusHistory: Record<string, StatusHistoryRow[]>;
  subs: MSub[];
  subHistory: Record<string, SubscriptionHistoryRow[]>;
  tenantAddons: Record<string, TenantAddonRow[]>;
  payments: Record<string, PaymentRow[]>;
  overrides: Record<string, OverrideRow[]>;
  entHistory: Record<string, EntitlementHistoryRow[]>;
  quotas: Record<string, Omit<LevelQuotaRow, 'usersAtLevel'>[]>;
  users: Record<string, AdminUserRow[]>;
  domains: Record<string, DomainRow[]>;
  snapshots: Record<string, MSnapshot[]>;
  grants: SupportGrantRow[];
  audit: PlatformAuditRow[];
  security: SecurityEventRow[];
  appVersions: AppVersionRow[];
  maintenance: MaintenanceWindowRow[];
  features: FeatureRow[];
  plans: PlanRow[];
  addons: AddonRow[];
  jobRuns: Record<string, NonNullable<JobRow['lastRun']>>;
  reminders: ReminderRow[];
  /* close-out (E3, E5, E7) */
  settings: { version: number; values: SettingValues; updatedAt: string | null; updatedBy: { id: string; name: string | null } | null };
  settingsHistory: SettingsHistoryRow[];
  /** First time each quota threshold was crossed: `${tenantId}|${metric}|${thresholdPct}` → ISO time (once per org, metric, threshold). */
  quotaAlertsSeen: Record<string, string>;
  devices: Record<string, TenantDeviceRow[]>;
}

/** E3 defaults (the backend seed: reminder days 30/15/7/1, 7 grace days, 14 trial days, quota alerts 80/90/100). */
export const DEFAULT_SETTINGS: SettingValues = {
  'billing.policy': { reminderDays: [30, 15, 7, 1], graceDays: 7, trialDays: 14 },
  'platform.security': { passwordMinLength: 12, lockoutThreshold: 5, lockoutMinutes: 15, sessionIdleMinutes: 480 },
  'quota.alerts': { thresholdsPct: [80, 90, 100] },
};

const KEY = 'mockPlatform';
const nowIso = () => new Date().toISOString();
// The platform's business day (backend JOBS_TIMEZONE), not the UTC date; a tenant's own day where the server uses it.
const today = () => platformToday(new Date(nowIso()));
/** The platform day of an instant (JOBS_TIMEZONE), for date filters on the platform's lists. */
const dayOf = (iso: string) => platformToday(new Date(iso));
function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Same day N months later, clamped to the month's last day (2026-01-31 + 1 month → 2026-02-28). */
function addMonths(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
/** D9: a period of N months ends the day before the same date N months later (2026-01-15 + 1 month → 2026-02-14). */
const periodEnd = (start: string, cycle: Cycle) => addDays(addMonths(start, CYCLE_MONTHS[cycle]), -1);
/** D9: a trial of N days includes its first day (start + N − 1). */
const trialEnd = (start: string, days: number) => addDays(start, Math.max(1, days) - 1);
const daysBetween = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000);
const err = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });
const money = (n: number) => n.toFixed(2);

function seedCatalogue(): Pick<MockPlatformState, 'features' | 'plans' | 'addons'> {
  const features: FeatureRow[] = CATALOGUE.map(([key, kind, category, en, unit], i) => ({
    key,
    kind,
    category,
    labels: { en },
    description: null,
    unit: unit ?? null,
    sortOrder: (i + 1) * 10,
    isActive: true,
  }));
  const created = '2026-12-01T00:00:00.000Z';
  const plans: PlanRow[] = PLAN_SEED.map((p) => ({
    id: `plan_${p.key.toLowerCase()}`,
    key: p.key,
    name: p.name,
    description: p.desc,
    tierOrder: p.tier,
    trialDays: 14,
    isActive: true,
    version: 1,
    entitlements: features.map((f) => ({
      featureKey: f.key,
      kind: f.kind,
      enabled: f.kind === 'LIMIT' ? true : f.kind === 'MODULE' ? p.modules.includes(f.key) : p.features.includes(f.key),
      limitValue: f.kind === 'LIMIT' ? (p.limits[f.key] ?? null) : null,
    })),
    prices: (Object.keys(CYCLE_FACTOR) as Cycle[]).flatMap((c) =>
      BANDS.map((b) => ({
        id: `price_${p.key}_${c}_${b.minLevels}`,
        billingCycle: c,
        minLevels: b.minLevels,
        maxLevels: b.maxLevels,
        currency: 'INR',
        amount: money(Math.round(p.monthly * CYCLE_FACTOR[c] * b.factor)),
        isActive: true,
      })),
    ),
    activeSubscriptions: 0,
    createdAt: created,
    updatedAt: created,
  }));
  const addons: AddonRow[] = [
    {
      id: 'addon_users10',
      key: 'EXTRA_USERS_10',
      name: '10 extra users',
      description: 'Adds 10 to the user limit',
      featureKey: 'max_users',
      kind: 'LIMIT',
      limitIncrement: 10,
      prices: { MONTHLY: '999.00', QUARTERLY: '2799.00', ANNUAL: '9999.00' },
      currency: 'INR',
      isActive: true,
    },
    {
      id: 'addon_storage10',
      key: 'EXTRA_STORAGE_10',
      name: '10 GB extra storage',
      description: 'Adds 10 GB of storage',
      featureKey: 'storage_gb',
      kind: 'LIMIT',
      limitIncrement: 10,
      prices: { MONTHLY: '499.00', QUARTERLY: '1399.00', ANNUAL: '4999.00' },
      currency: 'INR',
      isActive: true,
    },
    {
      id: 'addon_gps',
      key: 'GPS_TRACKING',
      name: 'GPS tracking',
      description: 'Enables GPS tracking on lower plans',
      featureKey: 'gps_tracking',
      kind: 'MODULE',
      limitIncrement: null,
      prices: { MONTHLY: '1999.00', QUARTERLY: '5599.00', ANNUAL: '19999.00' },
      currency: 'INR',
      isActive: true,
    },
  ];
  return { features, plans, addons };
}

/**
 * A browser workspace saved before a catalogue feature existed gains it like an upgraded database (the release's
 * migration): the feature row, and on every plan the seed plan's value, or the migration's value for a plan the Super
 * Admin added (Phase 11 §13.B1: `export_rows_per_month` 1 000 000).
 */
const UPGRADE_LIMIT_FOR_ADDED_PLANS: Record<string, number | null> = { export_rows_per_month: 1_000_000 };
function upgradeCatalogue(st: MockPlatformState): MockPlatformState {
  const seeded = seedCatalogue();
  for (const f of seeded.features) {
    if (st.features.some((x) => x.key === f.key)) continue;
    st.features.push(f);
    for (const plan of st.plans) {
      if (plan.entitlements.some((e) => e.featureKey === f.key)) continue;
      const fromSeed = seeded.plans.find((x) => x.key === plan.key)?.entitlements.find((e) => e.featureKey === f.key);
      plan.entitlements.push(
        fromSeed ?? { featureKey: f.key, kind: f.kind, enabled: f.kind === 'LIMIT', limitValue: f.kind === 'LIMIT' ? (UPGRADE_LIMIT_FOR_ADDED_PLANS[f.key] ?? 0) : null },
      );
    }
  }
  return st;
}

function emptyState(): MockPlatformState {
  return {
    seeded: [],
    tenants: [],
    statusHistory: {},
    subs: [],
    subHistory: {},
    tenantAddons: {},
    payments: {},
    overrides: {},
    entHistory: {},
    quotas: {},
    users: {},
    domains: {},
    snapshots: {},
    grants: [],
    audit: [],
    security: [],
    appVersions: [],
    maintenance: [],
    jobRuns: {},
    reminders: [],
    settings: { version: 1, values: structuredClone(DEFAULT_SETTINGS), updatedAt: null, updatedBy: null },
    settingsHistory: [],
    quotaAlertsSeen: {},
    devices: {},
    ...seedCatalogue(),
  };
}

let state: MockPlatformState = emptyState();
let persist = true;
const save = () => {
  if (persist) saveJSON(KEY, state);
};

/** Branding of an organization for `/auth/discover` (used by the auth mock). */
export function mockTenantBranding(tenantId: string): { branding: Branding; country: string } | null {
  syncSampleTenants();
  const tn = state.tenants.find((x) => x.id === tenantId);
  return tn ? { branding: tn.branding, country: tn.country } : null;
}

type TenantProfileFields = Pick<MTenant, 'code' | 'name' | 'legalName' | 'industry' | 'country' | 'timezone' | 'status' | 'contactName' | 'contactEmail' | 'contactPhone' | 'address' | 'branding'>;
/** Phase 7 hook (GET /admin/org-profile): the organization record the organization's own admin may read. */
export function mockTenantRecord(tenantId: string): TenantProfileFields | null {
  syncSampleTenants();
  const tn = state.tenants.find((x) => x.id === tenantId);
  return tn ? { code: tn.code, name: tn.name, legalName: tn.legalName, industry: tn.industry, country: tn.country, timezone: tn.timezone, status: tn.status, contactName: tn.contactName, contactEmail: tn.contactEmail, contactPhone: tn.contactPhone, address: tn.address, branding: tn.branding } : null;
}
/** Phase 7 hook (PATCH /admin/org-profile): the fields the organization edits itself; bumps config_version. */
export function mockUpdateTenantRecord(tenantId: string, patch: Partial<Pick<MTenant, 'name' | 'legalName' | 'address' | 'contactName' | 'contactEmail' | 'contactPhone'>>) {
  syncSampleTenants();
  const tn = state.tenants.find((x) => x.id === tenantId);
  if (!tn) return;
  Object.assign(tn, patch);
  tn.configVersion++;
  tn.updatedAt = new Date().toISOString();
  save();
}

/** Test / devtools hook. */
export function mockPlatformState(): MockPlatformState {
  return state;
}

/** Test hook: D9 date math. */
export const mockDates = { periodEnd: (start: string, cycle: Cycle) => periodEnd(start, cycle), trialEnd: (start: string, days: number) => trialEnd(start, days) };

export function resetMockPlatform() {
  state = emptyState();
  save();
}

/* ---------------- seeding from the sample tenants ---------------- */
function syncSampleTenants() {
  const sample = usePlatform.getState().tenants;
  let changed = false;
  for (const s of sample) {
    if (state.seeded.includes(s.id)) continue;
    state.seeded.push(s.id);
    if (state.tenants.some((x) => x.id === s.id)) continue;
    changed = true;
    const created = s.createdAt;
    state.tenants.push({
      id: s.id,
      code: s.code,
      name: s.name,
      legalName: s.legalName || null,
      industry: s.industry || null,
      country: s.country || 'IN',
      timezone: s.timezone || 'Asia/Kolkata',
      status: s.status,
      configVersion: 1,
      entitlementVersion: 1,
      contactName: s.orgAdmin.name,
      contactEmail: s.orgAdmin.email,
      contactPhone: s.orgAdmin.mobile,
      address: null,
      templateKey: 'STANDARD',
      branding: { primaryColor: s.branding.primary, secondaryColor: s.branding.secondary || null, logoUrl: null, appName: s.branding.appName || null },
      activatedAt: s.status === 'TRIAL' ? null : created,
      createdAt: created,
      updatedAt: s.updatedAt,
      sampleUsers: s.usage.activeUsers,
    });
    const planKey = PLAN_SEED.some((p) => p.key === s.planId) ? s.planId : 'ENTERPRISE';
    const cycle: Cycle = s.billingCycle === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY';
    const start = s.subscriptionStart?.slice(0, 10) || created.slice(0, 10);
    const end = s.subscriptionEnd?.slice(0, 10) || periodEnd(start, cycle);
    const trial = s.status === 'TRIAL';
    const subStatus = s.status === 'EXPIRED' || s.status === 'ARCHIVED' ? 'EXPIRED' : trial ? 'TRIAL' : 'ACTIVE';
    state.subs.push(
      newSub(
        s.id,
        planKey,
        cycle,
        start,
        trial ? (s.trialEndsAt?.slice(0, 10) ?? trialEnd(start, 14)) : end,
        trial,
        s.maxHierarchyLevels,
        subStatus,
        s.payments.some((p) => p.status === 'OVERDUE') ? 'OVERDUE' : trial ? 'NOT_REQUIRED' : 'PAID',
      ),
    );
    state.statusHistory[s.id] = s.statusHistory
      .map((h, i) => ({
        id: `sh_${s.id}_${i}`,
        fromStatus: i === 0 ? null : s.statusHistory[i - 1].status,
        toStatus: h.status,
        action: i === 0 ? 'create' : h.status.toLowerCase(),
        reason: h.reason ?? null,
        actorType: 'PLATFORM_USER' as const,
        actorPlatformUserId: null,
        createdAt: h.at,
      }))
      .reverse();
    state.quotas[s.id] = s.quotas.map((q) => ({
      treeKey: q.treeKey,
      levelOrder: q.levelNo,
      levelName: null,
      maxUsersInLevel: q.maxUsersInLevel,
      maxUsersPerNode: q.maxUsersPerNode,
      maxChildNodes: q.maxChildNodes,
    }));
    state.payments[s.id] = s.payments
      .filter((p) => p.status === 'PAID' && p.paidOn)
      .map((p) => ({
        id: p.id,
        subscriptionId: `sub_${s.id}`,
        amount: money(p.amount),
        currency: p.currency,
        paidOn: p.paidOn!,
        method: p.method ?? 'BANK_TRANSFER',
        reference: p.reference ?? null,
        notes: p.invoiceNo,
        periodStart: `${p.period}-01`,
        periodEnd: null,
        gateway: 'MANUAL',
        recordedBy: null,
        createdAt: `${p.paidOn}T10:00:00.000Z`,
      }));
    state.snapshots[s.id] = [
      { configVersion: 1, changeType: 'onboarding', reason: null, actorType: 'PLATFORM_USER', actorId: null, createdAt: created, data: snapshotData(state.tenants[state.tenants.length - 1]) },
    ];
  }
  if (changed) save();
}

function newSub(
  tenantId: string,
  planKey: string,
  cycle: Cycle,
  start: string,
  end: string,
  trial: boolean,
  levels: number,
  status: SubscriptionSummary['status'],
  paymentStatus: SubscriptionSummary['paymentStatus'],
): MSub {
  const plan = state.plans.find((p) => p.key === planKey)!;
  const price = trial ? null : priceFor(plan, cycle, levels);
  return {
    id: `sub_${tenantId}${state.subs.some((x) => x.id === `sub_${tenantId}`) ? `_${uuid().slice(0, 6)}` : ''}`,
    tenantId,
    planId: plan.id,
    planKey: plan.key,
    planName: plan.name,
    status,
    billingCycle: cycle,
    startDate: start,
    endDate: end,
    trialEndsOn: trial ? end : null,
    priceAmount: price,
    currency: 'INR',
    levelsBand: bandOf(levels),
    paymentStatus,
    autoRenew: !trial,
    scheduledChange: null,
    version: 1,
  };
}

const bandOf = (levels: number) => BANDS.findIndex((b) => levels >= b.minLevels && (b.maxLevels === null || levels <= b.maxLevels)) + 1;
function priceFor(plan: PlanRow, cycle: Cycle, levels: number): string | null {
  const p = plan.prices.find((x) => x.isActive && x.billingCycle === cycle && levels >= x.minLevels && (x.maxLevels === null || levels <= x.maxLevels));
  return p?.amount ?? null;
}

function snapshotData(tn: MTenant) {
  return {
    branding: { ...tn.branding },
    profile: { name: tn.name, timezone: tn.timezone, country: tn.country },
    policies: { attendance: { geofenceMeters: 200 }, visit: { checkInRadiusMeters: 150 } },
    terminology: { customer: 'Outlet', customers: 'Outlets', beat: 'Route plan', visit: 'Visit' },
    masters: { customer_category: ['A', 'B', 'C'], visit_outcome: ['ORDER', 'COLLECTION', 'NO_ORDER', 'OTHER'] },
    workflows: { visit: { states: ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'MISSED'] } },
    roles: ['ORG_ADMIN', 'MANAGER', 'FIELD_EMPLOYEE'],
  };
}

/* ---------------- lookups ---------------- */
function tenantOr404(id: string): MTenant {
  syncSampleTenants();
  const tn = state.tenants.find((x) => x.id === id);
  if (!tn) throw err('NOT_FOUND', 'Organization not found', 404);
  return tn;
}
const currentSub = (tenantId: string) =>
  state.subs.find((s) => s.tenantId === tenantId && (s.status === 'TRIAL' || s.status === 'ACTIVE')) ?? [...state.subs].reverse().find((s) => s.tenantId === tenantId) ?? null;
const activeSub = (tenantId: string) => state.subs.find((s) => s.tenantId === tenantId && (s.status === 'TRIAL' || s.status === 'ACTIVE')) ?? null;
function omit<T extends object, K extends keyof T>(o: T, ...keys: K[]): Omit<T, K> {
  const out = { ...o };
  for (const k of keys) delete out[k];
  return out;
}
const summary = (s: MSub | null): SubscriptionSummary | null => (s ? { ...omit(s, 'tenantId'), daysToExpiry: daysBetween(today(), s.endDate) } : null);

function usersOf(tenantId: string): AdminUserRow[] {
  if (state.users[tenantId]) return state.users[tenantId];
  const tn = state.tenants.find((x) => x.id === tenantId);
  const sample = usePlatform.getState().tenants.find((x) => x.id === tenantId);
  let rows: AdminUserRow[] = [];
  if (sample?.workspaceProfile) {
    const ws = ensureWorkspace(tenantId);
    rows = ws.employees.map((e, i) => ({
      id: e.id,
      employeeCode: e.employeeCode,
      name: e.fullName,
      mobile: e.mobile,
      email: e.email || null,
      status: e.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
      roleKeys: [i === 0 ? 'ORG_ADMIN' : 'FIELD_EMPLOYEE'],
      level: null,
      lastLoginAt: null,
      createdAt: `${e.joinedOn}T09:00:00.000Z`,
    }));
  } else {
    const n = tn?.sampleUsers ?? 0;
    rows = Array.from({ length: n }, (_, i) => ({
      id: `usr_${tenantId}_${i + 1}`,
      employeeCode: `E${String(i + 1).padStart(4, '0')}`,
      name: i === 0 ? (tn?.contactName ?? 'Organization admin') : `User ${i + 1}`,
      mobile: `9${String(700000000 + i).padStart(9, '0')}`,
      email: i === 0 ? (tn?.contactEmail ?? null) : null,
      status: 'ACTIVE',
      roleKeys: [i === 0 ? 'ORG_ADMIN' : 'FIELD_EMPLOYEE'],
      level: null,
      lastLoginAt: null,
      createdAt: tn?.createdAt ?? nowIso(),
    }));
  }
  state.users[tenantId] = rows;
  save();
  return rows;
}

function usageNow(tenantId: string): UsageNow {
  const users = usersOf(tenantId);
  const depth = Math.max(0, ...users.map((u) => u.level?.levelOrder ?? 0), ...(state.quotas[tenantId] ?? []).map((q) => q.levelOrder));
  return {
    activeUsers: users.filter((u) => u.status === 'ACTIVE').length,
    totalUsers: users.length,
    hierarchyDepthUsed: Math.min(depth, 3),
    maxDevicesOfOneUser: users.length ? 1 : 0,
    storageGb: Math.round(users.length * 0.07 * 100) / 100,
  };
}

/* ---------------- entitlement resolution: plan → add-ons → overrides ---------------- */
interface Resolved {
  key: string;
  kind: Kind;
  enabled: boolean;
  limit: number | null;
  source: EntitlementItem['source'];
}
function resolve(tenantId: string, planKey?: string, overrides = state.overrides[tenantId] ?? [], addons = state.tenantAddons[tenantId] ?? []): Map<string, Resolved> {
  const sub = activeSub(tenantId);
  const plan = state.plans.find((p) => p.key === (planKey ?? sub?.planKey));
  const out = new Map<string, Resolved>();
  for (const f of state.features) {
    const pe = plan?.entitlements.find((e) => e.featureKey === f.key);
    out.set(f.key, { key: f.key, kind: f.kind, enabled: pe?.enabled ?? false, limit: f.kind === 'LIMIT' ? (pe ? pe.limitValue : 0) : null, source: pe ? 'PLAN' : 'NONE' });
  }
  for (const a of addons.filter((x) => x.status === 'ACTIVE')) {
    const def = state.addons.find((x) => x.id === a.addonId);
    const r = out.get(a.featureKey);
    if (!def || !r) continue;
    if (r.kind === 'LIMIT') {
      if (r.limit !== null) r.limit += (def.limitIncrement ?? 0) * a.quantity;
    } else r.enabled = true;
    r.source = 'ADDON';
  }
  for (const o of overrides) {
    const r = out.get(o.featureKey);
    if (!r) continue;
    if (r.kind === 'LIMIT') r.limit = o.unlimited ? null : o.limitValue;
    else if (o.enabled !== null) r.enabled = o.enabled;
    r.source = 'OVERRIDE';
  }
  return out;
}

function usedOf(tenantId: string, key: string): number | null {
  const u = usageNow(tenantId);
  switch (key) {
    case 'max_users':
      return u.activeUsers;
    case 'max_hierarchy_levels':
      return u.hierarchyDepthUsed;
    case 'storage_gb':
      return Math.ceil(u.storageGb);
    case 'max_devices_per_user':
      return u.maxDevicesOfOneUser;
    default:
      return null;
  }
}

function entitlementsOf(tenantId: string): TenantEntitlements {
  const tn = tenantOr404(tenantId);
  const sub = activeSub(tenantId);
  const active = Boolean(sub);
  const map = resolve(tenantId);
  const items: EntitlementItem[] = [...map.values()].map((r) => ({
    key: r.key,
    kind: r.kind,
    enabled: r.enabled,
    limit: r.limit,
    used: usedOf(tenantId, r.key),
    source: r.source,
    labels: state.features.find((f) => f.key === r.key)?.labels ?? { en: r.key },
  }));
  return {
    tenantId,
    planKey: sub?.planKey ?? currentSub(tenantId)?.planKey ?? null,
    subscriptionStatus: currentSub(tenantId)?.status ?? null,
    subscriptionActive: active,
    entitlementVersion: tn.entitlementVersion,
    modules: active ? items.filter((i) => i.kind === 'MODULE' && i.enabled).map((i) => i.key) : [],
    items,
    overrides: state.overrides[tenantId] ?? [],
    levelQuotas: quotaRows(tenantId),
    usage: usageNow(tenantId),
    alerts: quotaAlertsOf(tenantId, items),
  };
}

/** E7: open quota alerts — the highest threshold each metric has crossed (first crossing time kept, once per threshold). */
function quotaAlertsOf(tenantId: string, items: EntitlementItem[]): QuotaAlert[] {
  const thresholds = [...state.settings.values['quota.alerts'].thresholdsPct].sort((a, b) => a - b);
  const out: QuotaAlert[] = [];
  for (const metric of ['max_users', 'max_hierarchy_levels', 'storage_gb']) {
    const it = items.find((i) => i.key === metric);
    if (!it || it.limit === null || it.limit <= 0 || it.used === null) continue;
    const pct = (it.used / it.limit) * 100;
    const crossed = thresholds.filter((x) => pct >= x);
    for (const x of crossed) {
      const k = `${tenantId}|${metric}|${x}`;
      if (!state.quotaAlertsSeen[k]) {
        state.quotaAlertsSeen[k] = nowIso();
        save();
      }
    }
    const top = crossed[crossed.length - 1];
    if (top !== undefined) out.push({ metric, thresholdPct: top, usage: Math.round(it.used), limit: Math.round(it.limit), createdAt: state.quotaAlertsSeen[`${tenantId}|${metric}|${top}`] });
  }
  return out;
}

const maxLevels = (tenantId: string) => resolve(tenantId).get('max_hierarchy_levels')?.limit ?? 50;
function quotaRows(tenantId: string): LevelQuotaRow[] {
  const users = usersOf(tenantId);
  return (state.quotas[tenantId] ?? []).map((q) => ({ ...q, usersAtLevel: users.filter((u) => u.level?.treeKey === q.treeKey && u.level.levelOrder === q.levelOrder).length }));
}

function preflightBetween(tenantId: string, before: Map<string, Resolved>, after: Map<string, Resolved>) {
  const violations: PreflightViolation[] = [];
  const modulesLost: string[] = [];
  const modulesGained: string[] = [];
  for (const [key, b] of before) {
    const a = after.get(key)!;
    if (b.kind === 'MODULE') {
      if (b.enabled && !a.enabled) {
        modulesLost.push(key);
        if (DATA_MODULES.includes(key)) violations.push({ featureKey: key, kind: 'MODULE', used: usersOf(tenantId).length, currentLimit: null, newLimit: null, affected: 'records' });
      }
      if (!b.enabled && a.enabled) modulesGained.push(key);
    }
    if (b.kind === 'LIMIT' && a.limit !== null) {
      const used = usedOf(tenantId, key);
      if (used !== null && used > a.limit) violations.push({ featureKey: key, kind: 'LIMIT', used, currentLimit: b.limit, newLimit: a.limit, affected: key === 'max_users' ? 'users' : key });
    }
  }
  return { ok: violations.length === 0, violations, modulesLost, modulesGained, dataDeleted: false as const };
}

function planPreflight(tenantId: string, toPlanKey: string): PlanPreflight {
  const sub = activeSub(tenantId);
  const from = state.plans.find((p) => p.key === sub?.planKey);
  const to = state.plans.find((p) => p.key === toPlanKey);
  if (!to) throw err('NOT_FOUND', 'Plan not found', 404);
  const pf = preflightBetween(tenantId, resolve(tenantId), resolve(tenantId, toPlanKey));
  const direction = !from || to.tierOrder > from.tierOrder ? 'UPGRADE' : to.tierOrder < from.tierOrder ? 'DOWNGRADE' : 'SAME_TIER';
  return { fromPlanKey: from?.key ?? null, toPlanKey, direction, ...pf };
}

function bumpEntitlements(tn: MTenant, before: Map<string, Resolved>, source: string, reason: string | null) {
  const after = resolve(tn.id);
  const hist = (state.entHistory[tn.id] ??= []);
  let changed = false;
  for (const [key, b] of before) {
    const a = after.get(key)!;
    if (a.enabled === b.enabled && a.limit === b.limit) continue;
    changed = true;
    hist.unshift({
      id: uuid(),
      featureKey: key,
      previous: { enabled: b.enabled, limit: b.limit },
      next: { enabled: a.enabled, limit: a.limit },
      source,
      reason,
      effectiveDate: today(),
      actorType: 'PLATFORM_USER',
      actorPlatformUserId: null,
      createdAt: nowIso(),
    });
  }
  if (changed) {
    tn.entitlementVersion += 1;
    tn.configVersion += 1;
  }
}

function detail(tn: MTenant): TenantDetail {
  const sub = currentSub(tn.id);
  return {
    id: tn.id,
    code: tn.code,
    name: tn.name,
    legalName: tn.legalName,
    industry: tn.industry,
    country: tn.country,
    timezone: tn.timezone,
    status: tn.status,
    configVersion: tn.configVersion,
    entitlementVersion: tn.entitlementVersion,
    maxHierarchyLevels: maxLevels(tn.id) ?? 50,
    contactName: tn.contactName,
    contactEmail: tn.contactEmail,
    contactPhone: tn.contactPhone,
    address: tn.address,
    templateKey: tn.templateKey,
    branding: tn.branding,
    codeEditable: tn.status === 'TRIAL' && !tn.activatedAt,
    activatedAt: tn.activatedAt,
    createdAt: tn.createdAt,
    updatedAt: tn.updatedAt,
    subscription: summary(sub),
    allowedTransitions: TRANSITIONS.filter((x) => x.fromStatus === tn.status).map((x) => omit(x, 'fromStatus')),
  };
}

/* ---------------- audit ---------------- */
let actor: { id: string | null; name: string | null } = { id: null, name: null };
function audit(action: string, entity: string, entityId: string | null, tenantId: string | null, reason: string | null, before: unknown = null, after: unknown = null) {
  state.audit.unshift({
    id: uuid(),
    actorPlatformUserId: actor.id,
    actorName: actor.name,
    action,
    entity,
    entityId,
    tenantId,
    requestId: uuid(),
    ip: '127.0.0.1',
    reason,
    before: before ?? null,
    after: after ?? null,
    metadata: null,
    createdAt: nowIso(),
  });
  state.audit = state.audit.slice(0, 1000);
}
function snapshot(tn: MTenant, changeType: string, reason: string | null) {
  (state.snapshots[tn.id] ??= []).unshift({ configVersion: tn.configVersion, changeType, reason, actorType: 'PLATFORM_USER', actorId: actor.id, createdAt: nowIso(), data: snapshotData(tn) });
}

/* ---------------- request helpers ---------------- */
type Body = Record<string, unknown>;
const body = (req: MockRequest): Body => (req.body && typeof req.body === 'object' ? (req.body as Body) : {});
const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
function needReason(b: Body, min = 1) {
  const r = s(b.reason);
  if (r.length < min || r.length > 500) throw err('VALIDATION_FAILED', 'Validation failed', 400, [{ path: 'reason', message: min > 1 ? `At least ${min} characters` : 'Required' }]);
  return r;
}
/** Like the server's PageQuery: pageSize above 100 is a 400 (the web must not rely on a silent clamp). */
const pageOf = (req: MockRequest) => {
  const size = Number(req.query.get('pageSize') ?? 20) || 20;
  if (size > 100) throw err('VALIDATION_FAILED', 'Request validation failed', 400, [{ path: 'pageSize', message: 'Too big: expected number to be <=100' }]);
  return { page: Math.max(1, Number(req.query.get('page') ?? 1) || 1), pageSize: Math.max(1, size) };
};
const paged = <T>(req: MockRequest, rows: T[]) => {
  const { page, pageSize } = pageOf(req);
  return mockPage(rows, page, pageSize);
};
const invalid = (path: string, message: string) => err('VALIDATION_FAILED', 'Validation failed', 400, [{ path, message }]);
/** Phase 10 §11.1: `deviceTimeRequiredFromBuild` — absent (undefined), null (clears) or an integer ≥ 0. */
const deviceTimeFrom = (v: unknown): number | null | undefined => {
  if (v === undefined || v === null) return v;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw invalid('deviceTimeRequiredFromBuild', 'Whole number from 0');
  return v;
};

/** D3: replay the stored result of a write sent again with the same Idempotency-Key (24 h on the server). */
const idemResults = new Map<string, unknown>();
function idem<T>(req: MockRequest, fn: () => T): T {
  const k = req.headers.get('Idempotency-Key');
  if (!k) return fn();
  const key = `${req.method} ${req.path} ${k}`;
  if (idemResults.has(key)) return structuredClone(idemResults.get(key)) as T;
  const out = fn();
  idemResults.set(key, structuredClone(out));
  if (idemResults.size > 500) idemResults.delete(idemResults.keys().next().value!);
  return out;
}

/** Flatten a snapshot area into `path → JSON value` for the rollback preview. */
function flatten(v: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else out[prefix || '(value)'] = JSON.stringify(v ?? null);
  return out;
}

/** D6: what rolling back to `target` changes compared with the current snapshot. */
export function rollbackPreviewOf(current: Record<string, unknown>, target: Record<string, unknown>) {
  const changes: { area: string; key: string; from?: unknown; to?: unknown }[] = [];
  for (const area of [...new Set([...Object.keys(current), ...Object.keys(target)])].sort()) {
    const a = flatten(current[area]);
    const b = flatten(target[area]);
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      if (a[key] === b[key]) continue;
      changes.push({ area, key, from: a[key] === undefined ? undefined : JSON.parse(a[key]), to: b[key] === undefined ? undefined : JSON.parse(b[key]) });
    }
  }
  const securityChanges = changes.some((c) => SECURITY_AREAS.includes(c.area) || (c.area === 'policies' && SECURITY_POLICY.test(c.key)));
  return { changes, securityChanges };
}

export interface PlatformMockAuth {
  /** Platform user of the request (throws 401 for a bad token); null = sample-data persona view (no token). */
  platformCaller(req: MockRequest): { id: string; name: string; roles: string[] } | null;
  /** Organization of an ORG_ADMIN request (token) or the persona hub's current organization. */
  adminTenant(req: MockRequest): string;
  /** 403 FORBIDDEN `{ permission }` when the caller lacks the key (the role mock's `mockRequirePermission`). */
  requirePermission?(req: MockRequest, key: string): void;
  /** E1: end every platform session of a user (disabling them). Optional so older test doubles still fit. */
  revokePlatformSessions?(platformUserId: string): number;
}

export function installPlatformMock(server: MockServer, auth: PlatformMockAuth, options: { persist?: boolean } = {}) {
  persist = options.persist ?? true;
  const saved = persist ? loadJSON<MockPlatformState>(KEY) : null;
  state = saved ? upgradeCatalogue({ ...emptyState(), ...saved }) : emptyState();
  placementHook = null;

  /** Read routes: any platform role. */
  const read = (req: MockRequest) => {
    const u = auth.platformCaller(req);
    actor = u ? { id: u.id, name: u.name } : { id: null, name: 'Sample Super Admin' };
    syncSampleTenants();
    return u;
  };
  /** Change routes: SUPER_ADMIN only. */
  const write = (req: MockRequest) => {
    const u = read(req);
    if (u && !u.roles.includes('SUPER_ADMIN')) throw err('FORBIDDEN', 'Requires SUPER_ADMIN', 403);
    return u;
  };
  const done = <T>(v: T) => {
    save();
    return v;
  };

  server
    /* ---------- dashboard ---------- */
    .on('GET', '/platform/dashboard', (req) => {
      const caller = read(req);
      const from = req.query.get('from') ?? '';
      const to = req.query.get('to') ?? '';
      if (from && to && from > to) throw invalid('to', 'Must be on or after from');
      // Organization filters narrow every block (server rule); from / to bound only the activity lists.
      const orgs = dashboardOrgs(req.query);
      const ids = new Set(orgs.map((tn) => tn.id));
      const subs = state.subs.filter((x) => ids.has(x.tenantId));
      const byStatus: Record<string, number> = {};
      for (const tn of orgs) byStatus[tn.status] = (byStatus[tn.status] ?? 0) + 1;
      const counts = new Map<string, { planKey: string; status: string; count: number }>();
      for (const sub of subs) {
        const k = `${sub.planKey}|${sub.status}`;
        const c = counts.get(k) ?? { planKey: sub.planKey, status: sub.status, count: 0 };
        c.count += 1;
        counts.set(k, c);
      }
      const expiring = subs
        .filter((x) => (x.status === 'ACTIVE' || x.status === 'TRIAL') && daysBetween(today(), x.endDate) <= 30)
        .map((x) => {
          const tn = state.tenants.find((t) => t.id === x.tenantId)!;
          return { tenantId: tn.id, code: tn.code, name: tn.name, planKey: x.planKey, status: x.status, endDate: x.endDate, autoRenew: x.autoRenew, paymentStatus: x.paymentStatus };
        })
        .sort((a, b) => a.endDate.localeCompare(b.endDate));
      const users = orgs.filter((t) => t.status === 'ACTIVE' || t.status === 'TRIAL').reduce((n, t) => n + (state.users[t.id]?.length ?? t.sampleUsers), 0);
      return {
        tenantsByStatus: byStatus,
        subscriptionsByPlan: [...counts.values()],
        expiringIn30Days: expiring,
        paymentsOverdue: subs.filter((x) => x.paymentStatus === 'OVERDUE').length,
        usage: {
          date: addDays(today(), -1),
          billableActiveUsers: users,
          activeUsersDay: Math.round(users * 0.7),
          activeDevices: Math.round(users * 0.8),
          deviceBuilds: { android: { '42': Math.round(users * 0.6) }, ios: { '42': Math.round(users * 0.2) } },
        },
        openMaintenanceWindows: state.maintenance.filter((m) => m.active).length,
        generatedAt: nowIso(),
        ...dashboardExtension(req.query, Boolean(caller?.roles.includes('PLATFORM_SUPPORT') && !caller.roles.some((r) => r === 'SUPER_ADMIN' || r === 'PLATFORM_VIEWER'))),
      };
    })

    /* ---------- organizations ---------- */
    .on('GET', '/platform/tenants', (req) => {
      read(req);
      const q = req.query;
      const search = (q.get('search') ?? '').trim().toLowerCase();
      let rows = state.tenants.filter(
        (tn) =>
          (!search || [tn.name, tn.code, tn.legalName ?? '', tn.contactEmail ?? ''].some((v) => v.toLowerCase().includes(search))) &&
          (!q.get('status') || tn.status === q.get('status')) &&
          (!q.get('industry') || tn.industry === q.get('industry')) &&
          (!q.get('country') || tn.country === q.get('country')) &&
          (!q.get('planKey') || currentSub(tn.id)?.planKey === q.get('planKey')),
      );
      const sort = (q.get('sort') ?? 'createdAt') as 'createdAt' | 'name' | 'code' | 'status';
      const dir = q.get('order') === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) => String(a[sort]).localeCompare(String(b[sort])) * dir);
      return paged(
        req,
        rows.map((tn) => {
          const sub = currentSub(tn.id);
          return {
            id: tn.id,
            code: tn.code,
            name: tn.name,
            legalName: tn.legalName,
            industry: tn.industry,
            country: tn.country,
            status: tn.status,
            configVersion: tn.configVersion,
            maxHierarchyLevels: maxLevels(tn.id) ?? 50,
            activatedAt: tn.activatedAt,
            createdAt: tn.createdAt,
            subscription: sub ? { planKey: sub.planKey, planName: sub.planName, status: sub.status, billingCycle: sub.billingCycle, endDate: sub.endDate, paymentStatus: sub.paymentStatus } : null,
          };
        }),
      );
    })
    .on('POST', '/platform/tenants', (req) =>
      idem(req, () => {
        write(req);
        const b = body(req) as { company?: Body; subscription?: Body; admin?: Body; modules?: string[]; branding?: Body; templateKey?: string; reason?: string };
        const c = b.company ?? {};
        const code = s(c.code).toUpperCase();
        if (!code || !s(c.name) || !s(c.contactName) || !s(c.contactEmail)) throw invalid('company', 'Company code, name and contact are required');
        if (state.tenants.some((x) => x.code === code)) throw err('DUPLICATE', 'Organization code already used', 409, { field: 'company.code' });
        const sb = b.subscription ?? {};
        const plan = state.plans.find((p) => p.key === sb.planKey && p.isActive);
        if (!plan) throw invalid('subscription.planKey', 'Unknown plan');
        const cycle = (sb.billingCycle as Cycle) ?? 'MONTHLY';
        const quotas = (sb.quotas ?? {}) as { maxUsers?: number | null; maxHierarchyLevels?: number; storageGb?: number | null };
        const levels = quotas.maxHierarchyLevels ?? plan.entitlements.find((e) => e.featureKey === 'max_hierarchy_levels')?.limitValue ?? 15;
        if (quotas.maxUsers === 0) throw invalid('subscription.quotas.maxUsers', 'Must be at least 1');
        const levelQuotas = (sb.levelQuotas ?? []) as Omit<LevelQuotaRow, 'usersAtLevel'>[];
        const deep = levelQuotas.find((q) => q.levelOrder > levels);
        if (deep) throw err('HIERARCHY_LIMIT_EXCEEDED', 'Level quota deeper than the hierarchy depth', 409, { levelOrder: deep.levelOrder, limit: levels, upgradeHint: false });
        const a = b.admin ?? {};
        if (!s(a.name) || !s(a.email) || !s(a.mobile)) throw invalid('admin', 'Admin name, e-mail and mobile are required');
        if (b.modules) {
          const unknown = b.modules.find((m) => !state.features.some((f) => f.key === m && f.kind === 'MODULE'));
          if (unknown) throw invalid('modules', `Unknown module ${unknown}`);
        }
        const trial = Boolean(sb.trial);
        const start = s(sb.startDate) || today();
        if (!trial && !priceFor(plan, cycle, levels)) throw invalid('subscription.billingCycle', 'No price for this cycle and depth');
        const id = uuid();
        const ts = nowIso();
        const br = (b.branding ?? {}) as Partial<Branding>;
        const tn: MTenant = {
          id,
          code,
          name: s(c.name),
          legalName: s(c.legalName) || null,
          industry: s(c.industry) || null,
          country: s(c.country) || 'IN',
          timezone: s(c.timezone) || 'Asia/Kolkata',
          status: trial ? 'TRIAL' : 'ACTIVE',
          configVersion: 1,
          entitlementVersion: 1,
          contactName: s(c.contactName),
          contactEmail: s(c.contactEmail),
          contactPhone: s(c.contactPhone) || null,
          address: s(c.address) || null,
          templateKey: b.templateKey ?? 'STANDARD',
          branding: { primaryColor: br.primaryColor ?? '#0f5c57', secondaryColor: br.secondaryColor ?? null, logoUrl: br.logoUrl ?? null, appName: br.appName ?? null },
          activatedAt: trial ? null : ts,
          createdAt: ts,
          updatedAt: ts,
          sampleUsers: 0,
        };
        state.tenants.unshift(tn);
        state.seeded.push(id);
        const trialDays = Number(sb.trialDays ?? plan.trialDays);
        state.subs.push(
          newSub(id, plan.key, cycle, start, trial ? trialEnd(start, trialDays) : periodEnd(start, cycle), trial, levels, trial ? 'TRIAL' : 'ACTIVE', trial ? 'NOT_REQUIRED' : 'PENDING'),
        );
        const ov: OverrideRow[] = [];
        const reason = s(b.reason) || 'Onboarding';
        if (quotas.maxUsers !== undefined) ov.push({ featureKey: 'max_users', enabled: null, limitValue: quotas.maxUsers, unlimited: quotas.maxUsers === null, reason, updatedAt: ts });
        if (quotas.maxHierarchyLevels !== undefined) ov.push({ featureKey: 'max_hierarchy_levels', enabled: null, limitValue: quotas.maxHierarchyLevels, unlimited: false, reason, updatedAt: ts });
        if (quotas.storageGb !== undefined) ov.push({ featureKey: 'storage_gb', enabled: null, limitValue: quotas.storageGb, unlimited: quotas.storageGb === null, reason, updatedAt: ts });
        if (b.modules) {
          const planMods = plan.entitlements.filter((e) => e.kind === 'MODULE' && e.enabled).map((e) => e.featureKey);
          for (const f of state.features.filter((x) => x.kind === 'MODULE')) {
            const want = b.modules.includes(f.key);
            if (want !== planMods.includes(f.key)) ov.push({ featureKey: f.key, enabled: want, limitValue: null, unlimited: false, reason, updatedAt: ts });
          }
        }
        state.overrides[id] = ov;
        state.quotas[id] = levelQuotas.map((q) => ({
          treeKey: q.treeKey,
          levelOrder: q.levelOrder,
          levelName: q.levelName ?? null,
          maxUsersInLevel: q.maxUsersInLevel ?? null,
          maxUsersPerNode: q.maxUsersPerNode ?? null,
          maxChildNodes: q.maxChildNodes ?? null,
        }));
        const adminRow: AdminUserRow = {
          id: uuid(),
          employeeCode: s(a.employeeCode) || 'ADMIN001',
          name: s(a.name),
          mobile: s(a.mobile),
          email: s(a.email),
          status: 'ACTIVE',
          roleKeys: ['ORG_ADMIN'],
          level: null,
          lastLoginAt: null,
          createdAt: ts,
        };
        state.users[id] = [adminRow];
        state.statusHistory[id] = [{ id: uuid(), fromStatus: null, toStatus: tn.status, action: 'create', reason, actorType: 'PLATFORM_USER', actorPlatformUserId: actor.id, createdAt: ts }];
        state.snapshots[id] = [];
        snapshot(tn, 'onboarding', reason);
        audit('platform.tenant.created', 'tenant', id, id, reason, null, { code, planKey: plan.key, status: tn.status });
        return done({
          tenant: detail(tn),
          admin: { id: adminRow.id, name: adminRow.name, email: adminRow.email!, mobile: adminRow.mobile, employeeCode: adminRow.employeeCode, roleKey: 'ORG_ADMIN' },
          invitation: { status: 'SENT', channel: 'EMAIL' },
        });
      }),
    )
    /* ---------- E8 export (before /tenants/:id: routes match in order) ---------- */
    .on('GET', '/platform/tenants/export.csv', (req) => {
      readStrict(req);
      const q = req.query;
      const search = (q.get('search') ?? '').trim().toLowerCase();
      const rows = state.tenants
        .filter(
          (tn) =>
            (!search || [tn.name, tn.code, tn.legalName ?? '', tn.contactEmail ?? ''].some((v) => v.toLowerCase().includes(search))) &&
            (!q.get('status') || tn.status === q.get('status')) &&
            (!q.get('industry') || tn.industry === q.get('industry')) &&
            (!q.get('country') || tn.country === q.get('country')) &&
            (!q.get('planKey') || currentSub(tn.id)?.planKey === q.get('planKey')),
        )
        .map((tn) => {
          const sub = currentSub(tn.id);
          const plan = sub ? state.plans.find((p) => p.key === sub.planKey) : undefined;
          return {
            id: tn.id, code: tn.code, name: tn.name, legalName: tn.legalName, industry: tn.industry, country: tn.country, status: tn.status,
            planKey: sub?.planKey ?? null, planName: plan?.name ?? null, subscriptionStatus: sub?.status ?? null, billingCycle: sub?.billingCycle ?? null,
            endDate: sub?.endDate ?? null, paymentStatus: sub?.paymentStatus ?? null, maxHierarchyLevels: resolve(tn.id).get('max_hierarchy_levels')?.limit ?? null,
            activatedAt: tn.activatedAt ?? null, createdAt: tn.createdAt,
          };
        });
      if (rows.length > EXPORT_MAX_ROWS) throw err('VALIDATION_FAILED', 'Too many rows', 400, { reason: 'TOO_MANY_ROWS', total: rows.length, max: EXPORT_MAX_ROWS });
      audit('platform.export', 'export', 'organizations', null, null, null, { export: 'organizations', rows: rows.length, filters: Object.fromEntries(q) });
      save();
      return csvResponse('organizations', ['id', 'code', 'name', 'legalName', 'industry', 'country', 'status', 'planKey', 'planName', 'subscriptionStatus', 'billingCycle', 'endDate', 'paymentStatus', 'maxHierarchyLevels', 'activatedAt', 'createdAt'], rows);
    })
    .on('GET', '/platform/tenants/:id', (req) => {
      read(req);
      return detail(tenantOr404(req.params.id));
    })
    .on('PATCH', '/platform/tenants/:id', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const before = { ...tn };
      if (b.code !== undefined && s(b.code).toUpperCase() !== tn.code) {
        if (!(tn.status === 'TRIAL' && !tn.activatedAt)) throw err('CONFLICT', 'Code is immutable after activation', 409, { reason: 'IMMUTABLE_AFTER_ACTIVATION' });
        if (state.tenants.some((x) => x.code === s(b.code).toUpperCase())) throw err('DUPLICATE', 'Organization code already used', 409);
        tn.code = s(b.code).toUpperCase();
      }
      let bump = false;
      for (const k of ['name', 'legalName', 'industry', 'contactName', 'contactEmail', 'contactPhone', 'address', 'country', 'timezone'] as const) {
        if (b[k] === undefined) continue;
        const v = b[k] === null ? null : s(b[k]);
        if (v !== tn[k]) {
          (tn as unknown as Record<string, unknown>)[k] = v;
          if (k === 'name' || k === 'timezone' || k === 'country') bump = true;
        }
      }
      if (bump) {
        tn.configVersion += 1;
        snapshot(tn, 'profile', reason);
      }
      tn.updatedAt = nowIso();
      audit('platform.tenant.updated', 'tenant', tn.id, tn.id, reason, { name: before.name, code: before.code }, { name: tn.name, code: tn.code });
      return done(detail(tn));
    })
    .on('POST', '/platform/tenants/:id/status', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const tr = TRANSITIONS.find((x) => x.fromStatus === tn.status && x.toStatus === b.status);
      if (!tr) throw err('INVALID_TRANSITION', `Cannot move from ${tn.status} to ${String(b.status)}`, 409, { from: tn.status, to: b.status });
      const from = tn.status;
      tn.status = tr.toStatus;
      if (tr.toStatus === 'ACTIVE' && !tn.activatedAt) tn.activatedAt = nowIso();
      tn.updatedAt = nowIso();
      (state.statusHistory[tn.id] ??= []).unshift({
        id: uuid(),
        fromStatus: from,
        toStatus: tr.toStatus,
        action: tr.action,
        reason,
        actorType: 'PLATFORM_USER',
        actorPlatformUserId: actor.id,
        createdAt: nowIso(),
      });
      audit(`platform.tenant.${tr.action}`, 'tenant', tn.id, tn.id, reason, { status: from }, { status: tn.status });
      return done({ id: tn.id, fromStatus: from, status: tn.status, action: tr.action, revokedSessions: tr.revokesSessions ? usersOf(tn.id).length : 0 });
    })
    .on('GET', '/platform/tenants/:id/status-history', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return paged(req, state.statusHistory[req.params.id] ?? []);
    })
    .on('POST', '/platform/tenants/:id/admin/resend-invite', (req) => {
      write(req);
      tenantOr404(req.params.id);
      const admin = usersOf(req.params.id).find((u) => u.roleKeys.includes('ORG_ADMIN'));
      if (!admin) throw err('NOT_FOUND', 'No organization admin', 404);
      audit('platform.tenant.invite_resent', 'user', admin.id, req.params.id, null);
      return done({ status: 'SENT', userId: admin.id });
    })
    .on('GET', '/platform/tenant-status-transitions', (req) => {
      read(req);
      return TRANSITIONS;
    })
    .on('GET', '/platform/templates', (req) => {
      read(req);
      return TEMPLATES.map((x) => omit(x, 'bundle'));
    })
    .on('GET', '/platform/templates/:key', (req) => {
      read(req);
      const tpl = TEMPLATES.find((x) => x.key === req.params.key);
      if (!tpl) throw err('NOT_FOUND', 'Template not found', 404);
      return tpl;
    })

    /* ---------- catalogue ---------- */
    .on('GET', '/platform/features', (req) => {
      read(req);
      return [...state.features].sort((a, b) => a.sortOrder - b.sortOrder);
    })
    .on('POST', '/platform/features', (req) => {
      write(req);
      const b = body(req);
      const reason = needReason(b);
      const key = s(b.key);
      if (!/^[a-z][a-z0-9_]{1,62}$/.test(key)) throw invalid('key', 'Use lower_snake_case');
      if (state.features.some((f) => f.key === key)) throw err('DUPLICATE', 'Feature key already used', 409);
      const row: FeatureRow = {
        key,
        kind: b.kind as Kind,
        category: s(b.category) || 'CORE',
        labels: (b.labels as FeatureRow['labels']) ?? { en: key },
        description: s(b.description) || null,
        unit: s(b.unit) || null,
        sortOrder: Number(b.sortOrder ?? state.features.length * 10 + 10),
        isActive: true,
      };
      state.features.push(row);
      for (const p of state.plans) p.entitlements.push({ featureKey: key, kind: row.kind, enabled: false, limitValue: row.kind === 'LIMIT' ? 0 : null });
      audit('platform.feature.created', 'feature', key, null, reason, null, row);
      return done(row);
    })
    .on('PATCH', '/platform/features/:key', (req) => {
      write(req);
      const row = state.features.find((f) => f.key === req.params.key);
      if (!row) throw err('NOT_FOUND', 'Feature not found', 404);
      const b = body(req);
      const reason = needReason(b);
      const before = { ...row };
      if (b.category !== undefined) row.category = s(b.category);
      if (b.labels !== undefined) row.labels = b.labels as FeatureRow['labels'];
      if (b.description !== undefined) row.description = b.description === null ? null : s(b.description);
      if (b.unit !== undefined) row.unit = b.unit === null ? null : s(b.unit);
      if (b.sortOrder !== undefined) row.sortOrder = Number(b.sortOrder);
      if (b.isActive !== undefined) row.isActive = Boolean(b.isActive);
      audit('platform.feature.updated', 'feature', row.key, null, reason, before, row);
      return done(row);
    })
    .on('GET', '/platform/plans', (req) => {
      read(req);
      return state.plans.map(planOut).sort((a, b) => a.tierOrder - b.tierOrder);
    })
    .on('GET', '/platform/plans/:id', (req) => {
      read(req);
      const p = state.plans.find((x) => x.id === req.params.id || x.key === req.params.id);
      if (!p) throw err('NOT_FOUND', 'Plan not found', 404);
      return planOut(p);
    })
    .on('POST', '/platform/plans', (req) => {
      write(req);
      const b = body(req);
      const reason = needReason(b);
      const key = s(b.key);
      if (!/^[A-Z][A-Z0-9_]{1,62}$/.test(key)) throw invalid('key', 'Use UPPER_SNAKE_CASE');
      if (state.plans.some((p) => p.key === key)) throw err('DUPLICATE', 'Plan key already used', 409);
      const ts = nowIso();
      const p: PlanRow = {
        id: uuid(),
        key,
        name: s(b.name),
        description: s(b.description) || null,
        tierOrder: Number(b.tierOrder ?? 1),
        trialDays: Number(b.trialDays ?? state.settings.values['billing.policy'].trialDays),
        isActive: true,
        version: 1,
        entitlements: planEntitlements(b.entitlements),
        prices: planPrices(b.prices),
        activeSubscriptions: 0,
        createdAt: ts,
        updatedAt: ts,
      };
      state.plans.push(p);
      audit('platform.plan.created', 'plan', p.id, null, reason, null, { key });
      return done(planOut(p));
    })
    .on('PATCH', '/platform/plans/:id', (req) => {
      write(req);
      const p = state.plans.find((x) => x.id === req.params.id);
      if (!p) throw err('NOT_FOUND', 'Plan not found', 404);
      const b = body(req);
      const reason = needReason(b);
      const affected = state.subs.filter((x) => x.planKey === p.key && (x.status === 'ACTIVE' || x.status === 'TRIAL')).map((x) => state.tenants.find((t) => t.id === x.tenantId)!);
      const befores = affected.map((tn) => resolve(tn.id));
      if (b.name !== undefined) p.name = s(b.name);
      if (b.description !== undefined) p.description = b.description === null ? null : s(b.description);
      if (b.tierOrder !== undefined) p.tierOrder = Number(b.tierOrder);
      if (b.trialDays !== undefined) p.trialDays = Number(b.trialDays);
      if (b.isActive !== undefined) p.isActive = Boolean(b.isActive);
      if (b.prices !== undefined) p.prices = planPrices(b.prices);
      if (b.entitlements !== undefined) {
        p.entitlements = planEntitlements(b.entitlements);
        affected.forEach((tn, i) => bumpEntitlements(tn, befores[i], 'PLAN_EDIT', reason));
      }
      p.version += 1;
      p.updatedAt = nowIso();
      audit('platform.plan.updated', 'plan', p.id, null, reason);
      return done(planOut(p));
    })
    .on('GET', '/platform/addons', (req) => {
      read(req);
      return state.addons;
    })
    .on('POST', '/platform/addons', (req) => {
      write(req);
      const b = body(req);
      const reason = needReason(b);
      const key = s(b.key);
      if (state.addons.some((a) => a.key === key)) throw err('DUPLICATE', 'Add-on key already used', 409);
      const f = state.features.find((x) => x.key === b.featureKey);
      if (!f) throw invalid('featureKey', 'Unknown feature');
      if (f.kind === 'LIMIT' && !b.limitIncrement) throw invalid('limitIncrement', 'Required for a limit');
      const row: AddonRow = {
        id: uuid(),
        key,
        name: s(b.name),
        description: s(b.description) || null,
        featureKey: f.key,
        kind: f.kind,
        limitIncrement: f.kind === 'LIMIT' ? Number(b.limitIncrement) : null,
        prices: pricesMap(b.prices),
        currency: s(b.currency) || 'INR',
        isActive: true,
      };
      state.addons.push(row);
      audit('platform.addon.created', 'addon', row.id, null, reason, null, { key });
      return done(row);
    })
    .on('PATCH', '/platform/addons/:id', (req) => {
      write(req);
      const row = state.addons.find((x) => x.id === req.params.id);
      if (!row) throw err('NOT_FOUND', 'Add-on not found', 404);
      const b = body(req);
      const reason = needReason(b);
      if (b.name !== undefined) row.name = s(b.name);
      if (b.description !== undefined) row.description = b.description === null ? null : s(b.description);
      if (b.limitIncrement !== undefined) row.limitIncrement = Number(b.limitIncrement);
      if (b.prices !== undefined) row.prices = pricesMap(b.prices);
      if (b.isActive !== undefined) row.isActive = Boolean(b.isActive);
      audit('platform.addon.updated', 'addon', row.id, null, reason);
      return done(row);
    })

    /* ---------- subscription ---------- */
    .on('GET', '/platform/tenants/:id/subscription', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return subView(req.params.id);
    })
    .on('POST', '/platform/tenants/:id/subscription', (req) =>
      idem(req, () => {
        write(req);
        const tn = tenantOr404(req.params.id);
        const b = body(req);
        const reason = needReason(b);
        if (activeSub(tn.id)) throw err('CONFLICT', 'A current subscription exists', 409, { reason: 'CURRENT_SUBSCRIPTION_EXISTS' });
        const plan = state.plans.find((p) => p.key === b.planKey);
        if (!plan) throw invalid('planKey', 'Unknown plan');
        const before = resolve(tn.id);
        const cycle = (b.billingCycle as Cycle) ?? 'MONTHLY';
        const start = s(b.startDate) || today();
        const trial = Boolean(b.trial);
        const sub = newSub(
          tn.id,
          plan.key,
          cycle,
          start,
          trial ? trialEnd(start, Number(b.trialDays ?? plan.trialDays)) : periodEnd(start, cycle),
          trial,
          maxLevels(tn.id) ?? 3,
          trial ? 'TRIAL' : 'ACTIVE',
          trial ? 'NOT_REQUIRED' : 'PENDING',
        );
        state.subs.push(sub);
        subHist(tn.id, sub, 'ASSIGNED', null, sub, reason);
        bumpEntitlements(tn, before, 'SUBSCRIPTION', reason);
        audit('platform.subscription.assigned', 'subscription', sub.id, tn.id, reason, null, { planKey: plan.key });
        return done(summary(sub));
      }),
    )
    .on('PATCH', '/platform/tenants/:id/subscription', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const sub = currentSub(tn.id);
      if (!sub) throw err('INVALID_TRANSITION', 'No current subscription', 409);
      const before = { autoRenew: sub.autoRenew, paymentStatus: sub.paymentStatus };
      if (b.autoRenew !== undefined) sub.autoRenew = Boolean(b.autoRenew);
      if (b.paymentStatus !== undefined) sub.paymentStatus = b.paymentStatus as MSub['paymentStatus'];
      sub.version += 1;
      subHist(tn.id, sub, 'UPDATE', before, { autoRenew: sub.autoRenew, paymentStatus: sub.paymentStatus }, reason);
      audit('platform.subscription.updated', 'subscription', sub.id, tn.id, reason, before, { autoRenew: sub.autoRenew, paymentStatus: sub.paymentStatus });
      return done(summary(sub));
    })
    .on('GET', '/platform/tenants/:id/subscription/preflight', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return planPreflight(req.params.id, req.query.get('planKey') ?? '');
    })
    .on('POST', '/platform/tenants/:id/subscription/change-plan', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const sub = activeSub(tn.id);
      if (!sub) throw err('INVALID_TRANSITION', 'No current subscription', 409);
      const pf = planPreflight(tn.id, s(b.planKey));
      // M8: any preflight conflict (not only a downgrade) needs force + a remediation plan.
      if (!pf.ok && !b.force) throw err('QUOTA_EXCEEDED', 'The new plan conflicts with current usage', 409, { preflight: pf });
      if (b.force && s(b.remediationPlan).length < 10) throw invalid('remediationPlan', 'At least 10 characters');
      const plan = state.plans.find((p) => p.key === pf.toPlanKey)!;
      const cycle = (b.billingCycle as Cycle) ?? sub.billingCycle;
      const immediate = sub.status === 'TRIAL' || b.effective === 'IMMEDIATE';
      // D9: the billing cycle changes only at the next cycle.
      if (immediate && cycle !== sub.billingCycle) throw invalid('billingCycle', 'The billing cycle can only change at the next cycle');
      const beforeSub = summary(sub);
      if (immediate) {
        const before = resolve(tn.id);
        sub.planId = plan.id;
        sub.planKey = plan.key;
        sub.planName = plan.name;
        // D9: an immediate change recomputes the price and the levels band.
        sub.levelsBand = bandOf(maxLevels(tn.id) ?? 3);
        sub.priceAmount = sub.status === 'TRIAL' ? null : priceFor(plan, cycle, maxLevels(tn.id) ?? 3);
        sub.scheduledChange = null;
        bumpEntitlements(tn, before, 'PLAN_CHANGE', reason);
      } else {
        sub.scheduledChange = { planId: plan.id, planKey: plan.key, billingCycle: cycle, effectiveDate: addDays(sub.endDate, 1) };
      }
      sub.version += 1;
      subHist(tn.id, sub, immediate ? 'PLAN_CHANGED' : 'PLAN_CHANGE_SCHEDULED', beforeSub, summary(sub), reason);
      audit(
        'platform.subscription.plan_changed',
        'subscription',
        sub.id,
        tn.id,
        reason,
        { planKey: beforeSub?.planKey },
        { planKey: plan.key, applied: immediate ? 'IMMEDIATE' : 'SCHEDULED', force: Boolean(b.force) },
      );
      return done({ preflight: pf, subscription: summary(sub), applied: immediate ? 'IMMEDIATE' : 'SCHEDULED' });
    })
    .on('POST', '/platform/tenants/:id/subscription/cancel-scheduled-change', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const reason = needReason(body(req));
      const sub = activeSub(tn.id);
      if (!sub?.scheduledChange) throw err('INVALID_TRANSITION', 'Nothing scheduled', 409);
      sub.scheduledChange = null;
      sub.version += 1;
      subHist(tn.id, sub, 'SCHEDULED_CHANGE_CANCELLED', null, null, reason);
      audit('platform.subscription.scheduled_change_cancelled', 'subscription', sub.id, tn.id, reason);
      return done(summary(sub));
    })
    .on('POST', '/platform/tenants/:id/subscription/renew', (req) =>
      idem(req, () => {
        write(req);
        const tn = tenantOr404(req.params.id);
        const b = body(req);
        const reason = needReason(b);
        const sub = currentSub(tn.id);
        if (!sub) throw err('INVALID_TRANSITION', 'No current subscription', 409);
        const before = summary(sub);
        const cycle = (b.billingCycle as Cycle) ?? sub.billingCycle;
        // D9: a trial converts on the day after it ends (trialEndsOn is kept); an expired one restarts today; an active
        // one continues the day after its period ends.
        const start = sub.status === 'EXPIRED' || sub.status === 'CANCELLED' ? today() : sub.status === 'TRIAL' ? addDays(sub.trialEndsOn ?? sub.endDate, 1) : addDays(sub.endDate, 1);
        const plan = state.plans.find((p) => p.key === sub.planKey)!;
        const beforeEnt = resolve(tn.id);
        const levels = maxLevels(tn.id) ?? 3;
        Object.assign(sub, {
          status: 'ACTIVE',
          billingCycle: cycle,
          startDate: start,
          endDate: periodEnd(start, cycle),
          priceAmount: priceFor(plan, cycle, levels),
          levelsBand: bandOf(levels),
          paymentStatus: 'PENDING',
          autoRenew: true,
          version: sub.version + 1,
        });
        bumpEntitlements(tn, beforeEnt, 'RENEWAL', reason);
        subHist(tn.id, sub, 'RENEWED', before, summary(sub), reason);
        audit('platform.subscription.renewed', 'subscription', sub.id, tn.id, reason);
        return done(summary(sub));
      }),
    )
    .on('POST', '/platform/tenants/:id/subscription/extend', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const sub = currentSub(tn.id);
      if (!sub) throw err('INVALID_TRANSITION', 'No current subscription', 409);
      const end = s(b.endDate);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end <= sub.endDate) throw invalid('endDate', 'Must be later than the current end date');
      const before = summary(sub);
      sub.endDate = end;
      if (sub.trialEndsOn) sub.trialEndsOn = end;
      sub.version += 1;
      subHist(tn.id, sub, 'EXTENDED', before, summary(sub), reason);
      audit('platform.subscription.extended', 'subscription', sub.id, tn.id, reason, { endDate: before?.endDate }, { endDate: end });
      return done(summary(sub));
    })
    .on('GET', '/platform/tenants/:id/subscription/history', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return paged(req, state.subHistory[req.params.id] ?? []);
    })
    .on('POST', '/platform/tenants/:id/subscription/addons', (req) =>
      idem(req, () => {
        write(req);
        const tn = tenantOr404(req.params.id);
        const b = body(req);
        const reason = needReason(b);
        const def = state.addons.find((a) => a.key === b.addonKey && a.isActive);
        if (!def) throw err('NOT_FOUND', 'Add-on not found', 404);
        const sub = activeSub(tn.id);
        if (!sub) throw err('INVALID_TRANSITION', 'No current subscription', 409);
        const before = resolve(tn.id);
        const rows = (state.tenantAddons[tn.id] ??= []);
        const existing = rows.find((r) => r.addonId === def.id && r.status === 'ACTIVE');
        const qty = Math.max(1, Number(b.quantity ?? 1));
        if (existing) existing.quantity += qty;
        else rows.push({ id: uuid(), addonId: def.id, addonKey: def.key, name: def.name, featureKey: def.featureKey, quantity: qty, status: 'ACTIVE', startDate: today(), endDate: null });
        bumpEntitlements(tn, before, 'ADDON', reason);
        audit('platform.subscription.addon_attached', 'subscription', sub.id, tn.id, reason, null, { addonKey: def.key, quantity: qty });
        return done(subView(tn.id));
      }),
    )
    .on('POST', '/platform/tenants/:id/subscription/addons/:rowId/remove', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const row = (state.tenantAddons[tn.id] ?? []).find((r) => r.id === req.params.rowId && r.status === 'ACTIVE');
      if (!row) throw err('NOT_FOUND', 'Add-on not found', 404);
      const before = resolve(tn.id);
      const after = resolve(
        tn.id,
        undefined,
        undefined,
        (state.tenantAddons[tn.id] ?? []).filter((r) => r.id !== row.id),
      );
      const pf = preflightBetween(tn.id, before, after);
      if (!pf.ok && !b.force)
        throw err('QUOTA_EXCEEDED', 'Removing the add-on goes below usage', 409, {
          preflight: { fromPlanKey: activeSub(tn.id)?.planKey ?? null, toPlanKey: activeSub(tn.id)?.planKey ?? '', direction: 'SAME_TIER', ...pf },
        });
      row.status = 'REMOVED';
      row.endDate = today();
      bumpEntitlements(tn, before, 'ADDON', reason);
      audit('platform.subscription.addon_removed', 'subscription', row.id, tn.id, reason);
      return done(subView(tn.id));
    })
    .on('GET', '/platform/tenants/:id/payments', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return paged(
        req,
        [...(state.payments[req.params.id] ?? [])].sort((a, b) => b.paidOn.localeCompare(a.paidOn)),
      );
    })
    .on('POST', '/platform/tenants/:id/payments', (req) =>
      idem(req, () => {
        write(req);
        const tn = tenantOr404(req.params.id);
        const b = body(req);
        const reason = needReason(b);
        const sub = currentSub(tn.id);
        if (!sub) throw err('INVALID_TRANSITION', 'No current subscription', 409);
        const amount = String(b.amount ?? '');
        if (!/^\d+(\.\d{1,2})?$/.test(amount)) throw invalid('amount', 'Decimal with at most 2 places');
        // D5 payment rules.
        if (Number(amount) <= 0) throw invalid('amount', 'Must be more than 0');
        if ((s(b.currency) || 'INR') !== sub.currency) throw invalid('currency', `Must be the subscription currency ${sub.currency}`);
        // Like the server (subscriptions.service recordPayment): not after the organization's day, in its time zone.
        if (s(b.paidOn) && s(b.paidOn) > tenantToday(tn.timezone, new Date(nowIso()))) throw invalid('paidOn', 'Cannot be in the future');
        if (s(b.periodStart) && s(b.periodEnd) && s(b.periodStart) > s(b.periodEnd)) throw invalid('periodEnd', 'Must not be before the period start');
        const row: PaymentRow = {
          id: uuid(),
          subscriptionId: sub.id,
          amount: Number(amount).toFixed(2),
          currency: s(b.currency) || 'INR',
          paidOn: s(b.paidOn) || today(),
          method: s(b.method) || 'OTHER',
          reference: s(b.reference) || null,
          notes: s(b.notes) || null,
          periodStart: s(b.periodStart) || null,
          periodEnd: s(b.periodEnd) || null,
          gateway: 'MANUAL',
          recordedBy: actor.id,
          createdAt: nowIso(),
        };
        (state.payments[tn.id] ??= []).unshift(row);
        if (b.markPaid !== false) sub.paymentStatus = 'PAID';
        audit('platform.payment.recorded', 'payment', row.id, tn.id, reason, null, { amount: row.amount, method: row.method });
        return done(row);
      }),
    )
    .on('GET', '/platform/renewal-reminders', (req) => {
      read(req);
      const tid = req.query.get('tenantId');
      const from = req.query.get('from');
      const to = req.query.get('to');
      const rows: ReminderRow[] = [];
      for (const sub of state.subs.filter((x) => x.status === 'ACTIVE' && (!tid || x.tenantId === tid))) {
        const tn = state.tenants.find((t) => t.id === sub.tenantId)!;
        for (const d of [30, 15, 7, 1]) {
          const due = addDays(sub.endDate, -d);
          if ((from && due < from) || (to && due > to)) continue;
          const sent = state.reminders.find((r) => r.subscriptionId === sub.id && r.daysBefore === d && r.periodEnd === sub.endDate);
          rows.push(
            sent ?? {
              id: null,
              tenantId: tn.id,
              tenantCode: tn.code,
              tenantName: tn.name,
              subscriptionId: sub.id,
              periodEnd: sub.endDate,
              daysBefore: d,
              dueOn: due,
              status: due < today() ? 'SKIPPED' : 'SCHEDULED',
              sentAt: null,
            },
          );
        }
      }
      return paged(
        req,
        rows.sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
      );
    })
    .on('GET', '/platform/jobs', (req) => {
      read(req);
      return JOBS.map((j) => ({ ...j, lastRun: state.jobRuns[j.key] ?? null }));
    })
    .on('POST', '/platform/jobs/:key/run', (req) => {
      write(req);
      const job = JOBS.find((j) => j.key === req.params.key);
      if (!job) throw err('NOT_FOUND', 'Job not found', 404);
      const b = body(req);
      const reason = needReason(b);
      const runFor = s(b.asOf) || today();
      // D4: never for a future day.
      if (!/^\d{4}-\d{2}-\d{2}$/.test(runFor) || runFor > today()) throw invalid('asOf', 'Must be today or earlier');
      const summaryOut =
        job.key === 'usage.metering'
          ? { organizations: state.tenants.length, measured: state.tenants.length, failed: 0 }
          : job.key === 'billing.renewal-reminders'
            ? { subscriptions: state.subs.length, sent: 0, skipped: 0, failed: 0 }
            : { checked: state.subs.length, renewed: 0, expired: 0, tenantsExpired: 0, failed: 0 };
      const run = { id: uuid(), runFor, trigger: 'MANUAL', status: 'SUCCEEDED', summary: summaryOut, error: null, startedAt: nowIso(), finishedAt: nowIso() };
      state.jobRuns[job.key] = run;
      audit('platform.job.run', 'job', job.key, null, reason, null, { runFor });
      return done(jobRunDto(job.key, run));
    })
    .on('GET', '/platform/jobs/runs/:runId', (req) => {
      read(req);
      const hit = Object.entries(state.jobRuns).find(([, r]) => r && r.id === req.params.runId);
      if (!hit || !hit[1]) throw err('NOT_FOUND', 'Job run not found', 404);
      return jobRunDto(hit[0], hit[1]);
    })

    /* ---------- entitlements, quotas, usage ---------- */
    .on('GET', '/platform/tenants/:id/entitlements', (req) => {
      read(req);
      return entitlementsOf(req.params.id);
    })
    .on('PUT', '/platform/tenants/:id/entitlements/overrides', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req) as {
        overrides?: { featureKey: string; enabled?: boolean | null; limitValue?: number | null; unlimited?: boolean; remove?: boolean }[];
        force?: boolean;
        remediationPlan?: string;
      };
      const reason = needReason(b as Body);
      const next = [...(state.overrides[tn.id] ?? [])];
      for (const o of b.overrides ?? []) {
        const f = state.features.find((x) => x.key === o.featureKey);
        if (!f) throw err('ENTITLEMENT_NOT_AVAILABLE', 'Unknown entitlement', 403, { key: o.featureKey });
        const i = next.findIndex((x) => x.featureKey === o.featureKey);
        if (o.remove) {
          if (i >= 0) next.splice(i, 1);
          continue;
        }
        const row: OverrideRow = {
          featureKey: f.key,
          enabled: f.kind === 'LIMIT' ? null : (o.enabled ?? null),
          limitValue: f.kind === 'LIMIT' && !o.unlimited ? (o.limitValue ?? 0) : null,
          unlimited: f.kind === 'LIMIT' && Boolean(o.unlimited),
          reason,
          updatedAt: nowIso(),
        };
        if (i >= 0) next[i] = row;
        else next.push(row);
      }
      const before = resolve(tn.id);
      const pf = preflightBetween(tn.id, before, resolve(tn.id, undefined, next));
      if (!pf.ok && !b.force) throw err('QUOTA_EXCEEDED', 'The change goes below current usage', 409, { preflight: pf });
      if (b.force && s(b.remediationPlan).length < 10) throw invalid('remediationPlan', 'At least 10 characters');
      state.overrides[tn.id] = next;
      const changedKeys = [...before.keys()].filter((k) => {
        const a = resolve(tn.id).get(k)!;
        const x = before.get(k)!;
        return a.enabled !== x.enabled || a.limit !== x.limit;
      });
      bumpEntitlements(tn, before, 'OVERRIDE', reason);
      audit('platform.entitlements.overridden', 'tenant', tn.id, tn.id, reason, null, { changedKeys, force: Boolean(b.force) });
      return done({ preflight: pf, changedKeys, entitlements: entitlementsOf(tn.id) });
    })
    .on('GET', '/platform/tenants/:id/entitlements/history', (req) => {
      read(req);
      tenantOr404(req.params.id);
      const fk = req.query.get('featureKey');
      return paged(
        req,
        (state.entHistory[req.params.id] ?? []).filter((h) => !fk || h.featureKey === fk),
      );
    })
    .on('GET', '/platform/tenants/:id/quotas', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return quotaRows(req.params.id);
    })
    .on('PUT', '/platform/tenants/:id/quotas', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req) as { quotas?: Omit<LevelQuotaRow, 'usersAtLevel'>[] };
      const reason = needReason(b as Body);
      const depth = maxLevels(tn.id) ?? 50;
      const rows = b.quotas ?? [];
      const deep = rows.find((q) => q.levelOrder > depth);
      if (deep) throw err('HIERARCHY_LIMIT_EXCEEDED', 'Level deeper than the hierarchy depth', 409, { levelOrder: deep.levelOrder, limit: depth, upgradeHint: true });
      const users = usersOf(tn.id);
      for (const q of rows) {
        const used = users.filter((u) => u.level?.treeKey === q.treeKey && u.level.levelOrder === q.levelOrder).length;
        if (q.maxUsersInLevel !== null && q.maxUsersInLevel !== undefined && q.maxUsersInLevel < used)
          throw err('QUOTA_EXCEEDED', 'Quota below current users', 409, { treeKey: q.treeKey, levelOrder: q.levelOrder, limit: q.maxUsersInLevel, used });
      }
      const before = state.quotas[tn.id] ?? [];
      state.quotas[tn.id] = rows.map((q) => ({
        treeKey: q.treeKey,
        levelOrder: q.levelOrder,
        levelName: q.levelName ?? null,
        maxUsersInLevel: q.maxUsersInLevel ?? null,
        maxUsersPerNode: q.maxUsersPerNode ?? null,
        maxChildNodes: q.maxChildNodes ?? null,
      }));
      audit('platform.quotas.updated', 'tenant', tn.id, tn.id, reason, before, state.quotas[tn.id]);
      return done(quotaRows(tn.id));
    })
    .on('GET', '/platform/tenants/:id/usage', (req) => {
      read(req);
      const tn = tenantOr404(req.params.id);
      const to = req.query.get('to') ?? addDays(today(), -1);
      const from = req.query.get('from') ?? addDays(to, -29);
      const cur = usageNow(tn.id);
      const days: UsageDailyRow[] = [];
      for (let d = from, i = 0; d <= to && i < 92; d = addDays(d, 1), i++) {
        const wobble = ((i * 7) % 5) - 2;
        const day = Math.max(0, Math.round(cur.activeUsers * 0.7) + wobble);
        days.push({
          date: d,
          activeUsersPeriod: cur.activeUsers,
          activeUsersDay: day,
          totalUsers: cur.totalUsers,
          enabledUsers: cur.activeUsers,
          activeSessions: day,
          activeDevices: day,
          hierarchyDepth: cur.hierarchyDepthUsed,
          storageMb: Math.round(cur.storageGb * 1024),
          apiCalls: day * 40,
          syncOperations: day * 25,
          deviceBuilds: { android: { '42': day } },
          modules: entitlementsOf(tn.id).modules,
          periodStart: d.slice(0, 8) + '01',
          computedAt: `${d}T20:00:00.000Z`,
        });
      }
      return { current: cur, days };
    })

    /* ---------- branding, domains, config versions ---------- */
    .on('GET', '/platform/tenants/:id/branding', (req) => {
      read(req);
      const tn = tenantOr404(req.params.id);
      return { branding: tn.branding, warnings: contrastWarnings(tn.branding), configVersion: tn.configVersion };
    })
    .on('PUT', '/platform/tenants/:id/branding', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const hex = /^#[0-9A-Fa-f]{6}$/;
      if (b.primaryColor !== undefined && !hex.test(s(b.primaryColor))) throw invalid('primaryColor', 'Use #RRGGBB');
      if (b.secondaryColor && !hex.test(s(b.secondaryColor))) throw invalid('secondaryColor', 'Use #RRGGBB');
      if (b.logoUrl && !/^https:\/\//.test(s(b.logoUrl))) throw invalid('logoUrl', 'Must be https');
      if (b.appName && s(b.appName).length > 40) throw invalid('appName', 'At most 40 characters');
      const before = { ...tn.branding };
      if (b.primaryColor !== undefined) tn.branding.primaryColor = s(b.primaryColor);
      for (const k of ['secondaryColor', 'logoUrl', 'appName'] as const) if (b[k] !== undefined) tn.branding[k] = b[k] === null || b[k] === '' ? null : s(b[k]);
      tn.configVersion += 1;
      tn.updatedAt = nowIso();
      snapshot(tn, 'branding', reason);
      audit('platform.branding.updated', 'tenant', tn.id, tn.id, reason, before, tn.branding);
      return done({ branding: tn.branding, warnings: contrastWarnings(tn.branding), configVersion: tn.configVersion });
    })
    .on('GET', '/platform/tenants/:id/domains', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return state.domains[req.params.id] ?? [];
    })
    .on('POST', '/platform/tenants/:id/domains', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      if (!resolve(tn.id).get('custom_domain')?.enabled) throw err('FEATURE_NOT_INCLUDED', 'Custom domains are not in the plan', 403, { key: 'custom_domain', upgradeHint: true });
      const domain = s(b.domain).toLowerCase();
      if (!/^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain)) throw invalid('domain', 'Not a valid domain');
      if (Object.values(state.domains).some((list) => list.some((d) => d.domain === domain))) throw err('DUPLICATE', 'Domain already used', 409);
      const row: DomainRow = {
        id: uuid(),
        domain,
        status: 'PENDING',
        verificationMethod: 'DNS_TXT',
        verificationRecord: { type: 'TXT', name: `_beatplan-verify.${domain}`, value: `beatplan-site-verification=${uuid().slice(0, 12)}` },
        verifiedAt: null,
        lastCheckedAt: null,
        lastError: null,
        createdAt: nowIso(),
      };
      (state.domains[tn.id] ??= []).push(row);
      audit('platform.domain.added', 'tenant_domain', row.id, tn.id, reason, null, { domain });
      return done(row);
    })
    .on('POST', '/platform/tenants/:id/domains/:domainId/verify', (req) => {
      write(req);
      tenantOr404(req.params.id);
      const row = (state.domains[req.params.id] ?? []).find((d) => d.id === req.params.domainId);
      if (!row) throw err('NOT_FOUND', 'Domain not found', 404);
      row.lastCheckedAt = nowIso();
      if (row.domain.endsWith('.invalid')) {
        row.status = 'FAILED';
        row.lastError = 'TXT record not found';
      } else {
        row.status = 'VERIFIED';
        row.verifiedAt = nowIso();
        row.lastError = null;
      }
      audit('platform.domain.verified', 'tenant_domain', row.id, req.params.id, null, null, { status: row.status });
      return done(row);
    })
    .on('POST', '/platform/tenants/:id/domains/:domainId/remove', (req) => {
      write(req);
      tenantOr404(req.params.id);
      const reason = needReason(body(req));
      const list = state.domains[req.params.id] ?? [];
      const i = list.findIndex((d) => d.id === req.params.domainId);
      if (i < 0) throw err('NOT_FOUND', 'Domain not found', 404);
      const [row] = list.splice(i, 1);
      audit('platform.domain.removed', 'tenant_domain', row.id, req.params.id, reason, { domain: row.domain }, null);
      return done({ id: row.id, removed: true });
    })
    .on('GET', '/platform/tenants/:id/config-versions', (req) => {
      read(req);
      const tn = tenantOr404(req.params.id);
      return paged(
        req,
        (state.snapshots[tn.id] ?? []).map((x) => ({ ...omit(x, 'data'), current: x.configVersion === latestSnapshot(tn.id)?.configVersion })),
      );
    })
    .on('GET', '/platform/tenants/:id/config-versions/:version', (req) => {
      read(req);
      const tn = tenantOr404(req.params.id);
      const snap = (state.snapshots[tn.id] ?? []).find((x) => x.configVersion === Number(req.params.version));
      if (!snap) throw err('NOT_FOUND', 'Configuration version not found', 404);
      return { ...snap, current: snap.configVersion === latestSnapshot(tn.id)?.configVersion };
    })
    .on('GET', '/platform/tenants/:id/config-versions/:version/rollback-preview', (req) => {
      read(req);
      const tn = tenantOr404(req.params.id);
      const snap = (state.snapshots[tn.id] ?? []).find((x) => x.configVersion === Number(req.params.version));
      if (!snap) throw err('NOT_FOUND', 'Configuration version not found', 404);
      return rollbackPreviewOf(latestSnapshot(tn.id)?.data ?? {}, snap.data);
    })
    .on('POST', '/platform/tenants/:id/config-versions/:version/rollback', (req) => {
      write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b);
      const v = Number(req.params.version);
      const snap = (state.snapshots[tn.id] ?? []).find((x) => x.configVersion === v);
      if (!snap) throw err('NOT_FOUND', 'Configuration version not found', 404);
      if (v === latestSnapshot(tn.id)?.configVersion) throw err('INVALID_TRANSITION', 'Already the current version', 409);
      // D6: restoring roles / security policies needs an explicit confirmation.
      if (rollbackPreviewOf(latestSnapshot(tn.id)?.data ?? {}, snap.data).securityChanges && b.confirmSecurityChanges !== true)
        throw invalid('confirmSecurityChanges', 'Confirm the security changes of this rollback');
      const data = snap.data as { branding?: Branding; profile?: { name: string; timezone: string; country: string } };
      if (data.branding) tn.branding = { ...data.branding };
      if (data.profile) Object.assign(tn, data.profile);
      tn.configVersion = Math.max(tn.configVersion, latestSnapshot(tn.id)?.configVersion ?? 0) + 1;
      tn.updatedAt = nowIso();
      snapshot(tn, 'rollback', reason);
      audit('platform.config.rolled_back', 'tenant', tn.id, tn.id, reason, null, { restoredFromVersion: v, configVersion: tn.configVersion });
      return done({ restoredFromVersion: v, configVersion: tn.configVersion, restored: { terminology: 4, masterLists: 2, masterValues: 7, workflows: 1, roles: 3, policyOverrides: 0 }, revokedSessions: 0, warnings: [] });
    })

    /* ---------- support access ---------- */
    .on('POST', '/platform/tenants/:id/support-access', (req) => {
      const u = write(req);
      const tn = tenantOr404(req.params.id);
      const b = body(req);
      const reason = needReason(b, 10);
      const minutes = Number(b.durationMinutes ?? 60);
      if (!Number.isInteger(minutes) || minutes < 15 || minutes > 480) throw invalid('durationMinutes', '15–480 minutes');
      const forUser = s(b.platformUserId) || u?.id || 'sample-super-admin';
      // One active grant per platform user and organization: revoke it (or let it expire) first.
      if (grantsOf(tn.id).some((g) => g.active && g.platformUserId === forUser)) throw err('CONFLICT', 'An active support grant already exists for this user', 409);
      const start = new Date();
      const row: SupportGrantRow = {
        id: uuid(),
        tenantId: tn.id,
        platformUserId: forUser,
        platformUserName: actor.name,
        grantedBy: u?.id ?? 'sample-super-admin',
        scope: 'READ_ONLY',
        reason,
        ticketRef: s(b.ticketRef) || null,
        startsAt: start.toISOString(),
        expiresAt: new Date(start.getTime() + minutes * 60000).toISOString(),
        revokedAt: null,
        revokedByType: null,
        revokeReason: null,
        lastUsedAt: null,
        active: true,
        createdAt: start.toISOString(),
      };
      state.grants.unshift(row);
      audit('platform.support.granted', 'support_access_grant', row.id, tn.id, reason, null, { durationMinutes: minutes, ticketRef: row.ticketRef });
      return done(row);
    })
    .on('GET', '/platform/tenants/:id/support-access', (req) => {
      read(req);
      tenantOr404(req.params.id);
      return paged(req, grantsOf(req.params.id));
    })
    .on('POST', '/platform/tenants/:id/support-access/:grantId/revoke', (req) => {
      write(req);
      tenantOr404(req.params.id);
      const reason = needReason(body(req));
      const g = revokeGrant(req.params.id, req.params.grantId, 'PLATFORM_USER', reason);
      audit('platform.support.revoked', 'support_access_grant', g.id, req.params.id, reason);
      return done(g);
    })
    .on('GET', '/platform/support/tenants/:id/overview', (req) => {
      const u = read(req);
      const tn = tenantOr404(req.params.id);
      const grant = grantsOf(tn.id).find((g) => g.active && (!u || g.platformUserId === u.id));
      if (!grant) throw err('FORBIDDEN', 'Support access required', 403, { reason: 'SUPPORT_ACCESS_REQUIRED' });
      grant.lastUsedAt = nowIso();
      audit('platform.support.viewed', 'tenant', tn.id, tn.id, null);
      const users = usersOf(tn.id);
      const byStatus: Record<string, number> = {};
      for (const x of users) byStatus[x.status] = (byStatus[x.status] ?? 0) + 1;
      return done({
        grant,
        tenant: { id: tn.id, code: tn.code, name: tn.name, status: tn.status, timezone: tn.timezone, configVersion: tn.configVersion, entitlementVersion: tn.entitlementVersion },
        users: { total: users.length, byStatus },
        devices: { active: Math.round(users.length * 0.8), byPlatform: { android: Math.round(users.length * 0.6), ios: Math.round(users.length * 0.2) } },
        sessions: { active: Math.round(users.length * 0.5) },
        sync: { operationsLast24h: users.length * 25, rejectedLast24h: 0 },
      });
    })

    /* ---------- logs ---------- */
    .on('GET', '/platform/audit-logs', (req) => {
      read(req);
      return paged(req, auditMatches(req.query));
    })
    .on('GET', '/platform/security-events', (req) => {
      read(req);
      const q = req.query;
      if (!state.security.length) seedSecurity();
      return paged(
        req,
        state.security.filter(
          (r) =>
            (!q.get('type') || r.type === q.get('type')) &&
            (!q.get('platformUserId') || r.platformUserId === q.get('platformUserId')) &&
            (!q.get('from') || dayOf(r.createdAt) >= q.get('from')!) &&
            (!q.get('to') || dayOf(r.createdAt) <= q.get('to')!),
        ),
      );
    })

    /* ---------- app versions & maintenance ---------- */
    .on('GET', '/platform/app-versions', (req) => {
      read(req);
      if (!state.appVersions.length) seedAppVersions();
      return state.appVersions;
    })
    .on('POST', '/platform/app-versions', (req) => {
      write(req);
      const b = body(req);
      const reason = needReason(b, CLOSEOUT_REASON_MIN);
      const platform = s(b.platform) as AppVersionRow['platform'];
      if (platform !== 'android' && platform !== 'ios') throw invalid('platform', 'android or ios');
      const build = Number(b.buildNumber);
      if (!Number.isInteger(build) || build < 1) throw invalid('buildNumber', 'Positive integer');
      if (state.appVersions.some((x) => x.platform === platform && x.buildNumber === build)) throw err('DUPLICATE', 'Build already recorded', 409);
      if (!/^https:\/\//.test(s(b.storeUrl))) throw invalid('storeUrl', 'Must be https');
      const ts = nowIso();
      const row: AppVersionRow = {
        id: uuid(),
        platform,
        versionName: s(b.versionName),
        buildNumber: build,
        releaseNotes: s(b.releaseNotes) || null,
        storeUrl: s(b.storeUrl),
        minimumSupportedBuild: Number(b.minimumSupportedBuild ?? 1),
        latestBuild: Number(b.latestBuild ?? build),
        blockedBuilds: (b.blockedBuilds as number[]) ?? [],
        forceUpdate: Boolean(b.forceUpdate),
        gracePeriodHours: b.gracePeriodHours === undefined ? null : Number(b.gracePeriodHours),
        deviceTimeRequiredFromBuild: deviceTimeFrom(b.deviceTimeRequiredFromBuild) ?? null,
        configurationVersion: 1,
        createdAt: ts,
        updatedAt: ts,
      };
      state.appVersions.unshift(row);
      audit('platform.app_version.created', 'app_version', row.id, null, reason, null, { platform, buildNumber: build });
      return done(row);
    })
    .on('PATCH', '/platform/app-versions/:id', (req) => {
      write(req);
      const row = state.appVersions.find((x) => x.id === req.params.id);
      if (!row) throw err('NOT_FOUND', 'App version not found', 404);
      const b = body(req);
      const reason = needReason(b, CLOSEOUT_REASON_MIN);
      const before = { ...row };
      const dt = deviceTimeFrom(b.deviceTimeRequiredFromBuild);
      for (const k of ['versionName', 'releaseNotes', 'storeUrl', 'minimumSupportedBuild', 'latestBuild', 'blockedBuilds', 'forceUpdate', 'gracePeriodHours'] as const)
        if (b[k] !== undefined) (row as unknown as Record<string, unknown>)[k] = b[k];
      if (dt !== undefined) row.deviceTimeRequiredFromBuild = dt;
      if (row.minimumSupportedBuild > row.latestBuild) throw invalid('minimumSupportedBuild', 'Cannot be above the latest build');
      row.configurationVersion += 1;
      row.updatedAt = nowIso();
      audit(
        'platform.app_version.updated',
        'app_version',
        row.id,
        null,
        reason,
        { minimumSupportedBuild: before.minimumSupportedBuild, forceUpdate: before.forceUpdate, deviceTimeRequiredFromBuild: before.deviceTimeRequiredFromBuild ?? null },
        { minimumSupportedBuild: row.minimumSupportedBuild, forceUpdate: row.forceUpdate, deviceTimeRequiredFromBuild: row.deviceTimeRequiredFromBuild ?? null },
      );
      return done(row);
    })
    .on('GET', '/platform/app-versions/history', (req) => {
      read(req);
      return paged(
        req,
        state.audit.filter((r) => r.entity === 'app_version'),
      );
    })
    .on('GET', '/platform/maintenance', (req) => {
      read(req);
      return state.maintenance;
    })
    .on('POST', '/platform/maintenance/enable', (req) => {
      write(req);
      const b = body(req);
      const reason = needReason(b, CLOSEOUT_REASON_MIN);
      const scope = s(b.scope) as MaintenanceWindowRow['scope'];
      if (scope === 'TENANT' && !s(b.tenantId)) throw invalid('tenantId', 'Required for a tenant window');
      const platforms = (b.platforms as MaintenanceWindowRow['platforms']) ?? [];
      if (!platforms.length) throw invalid('platforms', 'Choose at least one platform');
      const msg = (b.message ?? {}) as MaintenanceWindowRow['message'];
      if (!msg.en?.trim()) throw invalid('message.en', 'Required');
      const row: MaintenanceWindowRow = {
        id: uuid(),
        scope,
        tenantId: scope === 'TENANT' ? s(b.tenantId) : null,
        platforms,
        message: msg,
        startsAt: s(b.startsAt) || nowIso(),
        endsAt: s(b.endsAt) || null,
        allowLogin: Boolean(b.allowLogin),
        active: true,
        disabledAt: null,
        createdAt: nowIso(),
      };
      state.maintenance.unshift(row);
      audit('platform.maintenance.enabled', 'maintenance_window', row.id, row.tenantId, reason, null, { scope, platforms });
      return done(row);
    })
    .on('POST', '/platform/maintenance/disable', (req) => {
      write(req);
      const b = body(req);
      const reason = needReason(b, CLOSEOUT_REASON_MIN);
      const row = state.maintenance.find((x) => x.id === b.id);
      if (!row) throw err('NOT_FOUND', 'Maintenance window not found', 404);
      if (!row.active) throw err('INVALID_TRANSITION', 'Already disabled', 409);
      row.active = false;
      row.disabledAt = nowIso();
      audit('platform.maintenance.disabled', 'maintenance_window', row.id, row.tenantId, reason);
      return done(row);
    })
    .on('GET', '/platform/maintenance/history', (req) => {
      read(req);
      return paged(
        req,
        state.audit.filter((r) => r.entity === 'maintenance_window'),
      );
    })

    /* ---------- organization admin ---------- */
    .on('GET', '/admin/entitlements', (req) => {
      // like the server: a Business Head has the organization portal without org.profile.view
      auth.requirePermission?.(req, 'org.profile.view');
      return entitlementsOf(adminTenant(req));
    })
    .on('GET', '/admin/roles', (req) => {
      adminTenant(req);
      return ORG_ROLES;
    })
    .on('GET', '/admin/users', (req) => {
      const tid = adminTenant(req);
      const q = (req.query.get('search') ?? '').trim().toLowerCase();
      const st = req.query.get('status');
      return paged(
        req,
        usersOf(tid).filter((u) => (!st || u.status === st) && (!q || [u.name, u.employeeCode, u.mobile, u.email ?? ''].some((v) => v.toLowerCase().includes(q)))),
      );
    })
    .on('POST', '/admin/users', (req) =>
      idem(req, () => {
        const tid = adminTenant(req);
        const b = body(req) as { employeeCode?: string; name?: string; mobile?: string; email?: string; roleKeys?: string[]; level?: { treeKey: string; levelOrder: number }; placement?: MockPlacement };
        // Phase 5 (§11): once the tree exists people are placed on a node (`placement`), not given a level number.
        if (b.level && placementHook) throw err('VALIDATION_FAILED', 'Invalid request', 400, [{ path: 'level', reason: 'USE_HIERARCHY', message: 'use placement { nodeId } (the hierarchy tree)' }]);
        if (!s(b.employeeCode) || !s(b.name) || !/^[6-9]\d{9}$/.test(s(b.mobile))) throw invalid('mobile', 'Employee code, name and a 10-digit mobile are required');
        const roles = b.roleKeys ?? [];
        const unknownRole = roles.find((r) => !(roleKeyCheck ? roleKeyCheck(tid, r) : ROLE_KEYS.includes(r)));
        if (!roles.length || unknownRole) throw invalid('roleKeys', `Unknown role ${unknownRole ?? ''}`.trim());
        const users = usersOf(tid);
        const limit = resolve(tid).get('max_users')?.limit ?? null;
        const used = users.filter((u) => u.status === 'ACTIVE').length;
        if (limit !== null && used >= limit) throw err('USER_LIMIT_EXCEEDED', 'User limit reached', 409, { key: 'max_users', limit, used, requested: 1, upgradeHint: true });
        if (b.level) {
          const depth = maxLevels(tid) ?? 50;
          if (b.level.levelOrder > depth) throw err('HIERARCHY_LIMIT_EXCEEDED', 'Level deeper than allowed', 409, { levelOrder: b.level.levelOrder, limit: depth, upgradeHint: true });
          const q = (state.quotas[tid] ?? []).find((x) => x.treeKey === b.level!.treeKey && x.levelOrder === b.level!.levelOrder);
          const atLevel = users.filter((u) => u.level?.treeKey === b.level!.treeKey && u.level.levelOrder === b.level!.levelOrder).length;
          if (q?.maxUsersInLevel !== null && q?.maxUsersInLevel !== undefined && atLevel >= q.maxUsersInLevel)
            throw err('QUOTA_EXCEEDED', 'Level quota reached', 409, { treeKey: q.treeKey, levelOrder: q.levelOrder, limit: q.maxUsersInLevel, used: atLevel });
        }
        roleGrantCheck?.(req, tid, roles);
        if (users.some((u) => u.mobile === s(b.mobile) || u.employeeCode.toUpperCase() === s(b.employeeCode).toUpperCase())) throw err('DUPLICATE', 'Mobile or employee code already used', 409);
        const row: AdminUserRow = {
          id: uuid(),
          employeeCode: s(b.employeeCode),
          name: s(b.name),
          mobile: s(b.mobile),
          email: s(b.email) || null,
          status: 'ACTIVE',
          roleKeys: roles,
          level: b.level ?? null,
          lastLoginAt: null,
          createdAt: nowIso(),
        };
        users.unshift(row);
        if (b.placement && placementHook) {
          try {
            placementHook(req, tid, row.id, b.placement);
          } catch (e) {
            // A refused placement rolls the new user back (one transaction on the server).
            users.splice(users.indexOf(row), 1);
            throw e;
          }
        }
        return done(row);
      }),
    )
    .on('GET', '/admin/support-access', (req) => paged(req, grantsOf(adminTenant(req))))
    .on('POST', '/admin/support-access/:id/revoke', (req) => {
      const tid = adminTenant(req);
      const reason = needReason(body(req));
      return done(revokeGrant(tid, req.params.id, 'TENANT_USER', reason));
    });

  /* ================= Phase 3 close-out (PHASE3_CLOSEOUT_CONTRACT E1–E8) ================= */
  /** Close-out reads: SUPER_ADMIN and PLATFORM_VIEWER (support → 403, contract "unless stated"). */
  const readStrict = (req: MockRequest) => {
    const u = read(req);
    if (u && !u.roles.some((r) => r === 'SUPER_ADMIN' || r === 'PLATFORM_VIEWER')) throw err('FORBIDDEN', 'Requires SUPER_ADMIN or PLATFORM_VIEWER', 403);
    return u;
  };
  const platformUsers = () => usePlatform.getState().platformUsers;
  const setPlatformUsers = (fn: (list: LocalPlatformUser[]) => LocalPlatformUser[]) => usePlatform.setState((st) => ({ ...st, platformUsers: fn(st.platformUsers) }));

  server
    /* ---------- E1 platform users and roles ---------- */
    .on('GET', '/platform/roles', (req) => {
      readStrict(req);
      return PLATFORM_ROLES;
    })
    .on('GET', '/platform/users', (req) => {
      readStrict(req);
      const q = (req.query.get('q') ?? '').trim().toLowerCase();
      const role = req.query.get('role');
      const st = req.query.get('status');
      const rows = platformUsers()
        .filter((u) => (!q || `${u.name} ${u.email}`.toLowerCase().includes(q)) && (!role || u.roles.includes(role as PlatformRole)) && (!st || u.status === st))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(puDto);
      return paged(req, rows);
    })
    .on('POST', '/platform/users', (req) =>
      idem(req, () => {
        write(req);
        const b = body(req);
        const reason = needReason(b, CLOSEOUT_REASON_MIN);
        const name = s(b.name);
        const email = s(b.email).toLowerCase();
        if (name.length < 2) throw invalid('name', 'At least 2 characters');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid('email', 'Invalid e-mail');
        const roles = roleKeysOf(b.roles);
        if (platformUsers().some((u) => u.email.toLowerCase() === email)) throw err('DUPLICATE', 'E-mail already used', 409, { field: 'email' });
        const row: LocalPlatformUser = { id: uuid(), name, email, roles, status: 'ACTIVE', mfa: false, createdAt: nowIso() };
        setPlatformUsers((list) => [...list, row]);
        audit('platform.user.created', 'platform_user', row.id, null, reason, null, { email, roles });
        return done({ user: puDto(row), invitation: { status: 'SENT' as const, channel: 'EMAIL', expiresAt: new Date(Date.now() + 72 * 3600_000).toISOString() } });
      }),
    )
    .on('PATCH', '/platform/users/:id', (req) => {
      const caller = write(req);
      const b = body(req);
      const reason = needReason(b, CLOSEOUT_REASON_MIN);
      const target = platformUsers().find((u) => u.id === req.params.id);
      if (!target) throw err('NOT_FOUND', 'Platform user not found', 404);
      const roles = b.roles === undefined ? target.roles : roleKeysOf(b.roles);
      const status = b.status === undefined ? target.status : s(b.status);
      if (status !== 'ACTIVE' && status !== 'DISABLED') throw invalid('status', 'ACTIVE or DISABLED');
      const losesSa = target.roles.includes('SUPER_ADMIN') && (status === 'DISABLED' || !roles.includes('SUPER_ADMIN'));
      if (b.roles === undefined && b.status === undefined) throw invalid('roles', 'Give roles or status');
      // Same order as the server: LAST_SUPER_ADMIN is checked before SELF.
      const activeSa = platformUsers().filter((u) => u.status === 'ACTIVE' && u.roles.includes('SUPER_ADMIN'));
      if (losesSa && target.status === 'ACTIVE' && activeSa.length <= 1)
        throw err('INVALID_TRANSITION', 'The last active SUPER_ADMIN cannot be disabled or demoted', 409, { reason: 'LAST_SUPER_ADMIN' });
      if (caller && caller.id === target.id && (status === 'DISABLED' || losesSa))
        throw err('INVALID_TRANSITION', 'You cannot disable yourself or remove your own SUPER_ADMIN role', 409, { reason: 'SELF' });
      const before = { roles: target.roles, status: target.status };
      const next: LocalPlatformUser = { ...target, roles, status };
      setPlatformUsers((list) => list.map((u) => (u.id === target.id ? next : u)));
      if (status === 'DISABLED' && target.status !== 'DISABLED') auth.revokePlatformSessions?.(target.id);
      const revokedSessions = status === 'DISABLED' && target.status !== 'DISABLED' ? 1 : 0;
      audit('platform.user.updated', 'platform_user', target.id, null, reason, before, { roles, status, revokedSessions });
      return done(puDto(next));
    })

    /* ---------- E2 usage and licence report ---------- */
    .on('GET', '/platform/usage', (req) => {
      readStrict(req);
      const { rows, totals } = usageReport(req);
      const { page, pageSize } = pageOf(req);
      const slice = rows.slice((page - 1) * pageSize, page * pageSize);
      return { totals, rows: slice, page, pageSize, total: rows.length, hasMore: page * pageSize < rows.length, asOf: req.query.get('asOf') || today() };
    })
    .on('GET', '/platform/usage/export.csv', (req) => {
      readStrict(req);
      const { rows } = usageReport(req);
      const cols = ['tenantId', 'orgCode', 'name', 'status', 'planKey', 'planName', 'activeUsers', 'totalUsers', 'maxUsers', 'utilizationPct', 'devices', 'hierarchyDepthUsed', 'maxHierarchyLevels', 'modulesEnabled', 'storageGb', 'measuredOn'] as const;
      audit('platform.export', 'export', 'usage', null, null, null, { export: 'usage', rows: rows.length, filters: Object.fromEntries(req.query) });
      save();
      return csvResponse('usage', cols, rows as unknown as Record<string, unknown>[]);
    })

    /* ---------- E3 platform settings ---------- */
    .on('GET', '/platform/settings', (req) => {
      readStrict(req);
      return settingsDto();
    })
    .on('PATCH', '/platform/settings', (req) => {
      const caller = write(req);
      const b = body(req);
      const reason = needReason(b, CLOSEOUT_REASON_MIN);
      const key = s(b.key) as SettingKey;
      if (!SETTING_KEYS.includes(key)) throw invalid('key', 'Unknown setting');
      if (Number(b.version) !== state.settings.version) throw err('CONFLICT', 'Settings changed in the meantime', 409, { reason: 'VERSION_CONFLICT', currentVersion: state.settings.version });
      const parsed = settingFormSchemas[key].safeParse(b.value);
      if (!parsed.success) throw err('VALIDATION_FAILED', 'Validation failed', 400, parsed.error.issues.map((i) => ({ path: ['value', ...i.path].join('.'), message: i.message })));
      const previous = state.settings.values[key];
      (state.settings.values as Record<SettingKey, unknown>)[key] = parsed.data;
      state.settings.version += 1;
      state.settings.updatedAt = nowIso();
      state.settings.updatedBy = { id: caller?.id ?? '00000000-0000-0000-0000-000000000000', name: caller?.name ?? 'Sample Super Admin' };
      state.settingsHistory.unshift({ id: uuid(), key, version: state.settings.version, before: previous, after: parsed.data, reason, actorName: state.settings.updatedBy.name, actorPlatformUserId: caller?.id ?? null, createdAt: state.settings.updatedAt });
      audit('platform.settings.updated', 'platform_setting', key, null, reason, previous, parsed.data);
      return done(settingsDto());
    })
    .on('GET', '/platform/settings/history', (req) => {
      readStrict(req);
      const key = req.query.get('key');
      return paged(
        req,
        state.settingsHistory.filter((h) => !key || h.key === key),
      );
    })

    /* ---------- map keys (features/maps) ---------- */
    .on('GET', '/platform/map-settings', (req) => {
      readStrict(req);
      return mockMaps.platform();
    })
    .on('PATCH', '/platform/map-settings', (req) => {
      write(req);
      needReason(body(req), CLOSEOUT_REASON_MIN);
      return mockMaps.savePlatform(body(req));
    })
    .on('GET', '/platform/tenants/:id/map-settings', (req) => {
      readStrict(req);
      return mockMaps.tenant(tenantOr404(req.params.id).id);
    })
    .on('PATCH', '/platform/tenants/:id/map-settings', (req) => {
      write(req);
      needReason(body(req), CLOSEOUT_REASON_MIN);
      return mockMaps.saveTenant(tenantOr404(req.params.id).id, body(req));
    })

    /* ---------- E5 organization detail views ---------- */
    .on('GET', '/platform/tenants/:id/users', (req) => {
      readStrict(req);
      const tn = tenantOr404(req.params.id);
      const q = (req.query.get('q') ?? '').trim().toLowerCase();
      audit('platform.tenant.viewed', 'tenant', tn.id, tn.id, null, null, { view: 'users' });
      save();
      return paged(
        req,
        usersOf(tn.id)
          .filter((u) => !q || [u.name, u.employeeCode].some((v) => v.toLowerCase().includes(q)))
          .map(
            (u): TenantUserRow => ({
              id: u.id,
              employeeCode: u.employeeCode,
              name: u.name,
              roles: u.roleKeys,
              status: u.status,
              mobileMasked: maskMobile(u.mobile),
              emailMasked: u.email ? maskEmail(u.email) : null,
              lastLoginAt: u.lastLoginAt,
            }),
          ),
      );
    })
    .on('GET', '/platform/tenants/:id/devices', (req) => {
      readStrict(req);
      const tn = tenantOr404(req.params.id);
      audit('platform.tenant.viewed', 'tenant', tn.id, tn.id, null, null, { view: 'devices' });
      save();
      return paged(req, devicesOf(tn.id));
    })
    .on('GET', '/platform/tenants/:id/audit', (req) => {
      readStrict(req);
      const tn = tenantOr404(req.params.id);
      const action = req.query.get('action') ?? '';
      const rows: TenantAuditRow[] = state.audit
        .filter((r) => r.tenantId === tn.id && r.action !== 'platform.tenant.viewed')
        .map((r) => ({ id: r.id, action: r.action.replace(/^platform\./, ''), entity: r.entity, entityId: r.entityId, actorUserId: null, actorName: r.actorName, channel: 'WEB', reason: r.reason, createdAt: r.createdAt }))
        .concat(usersOf(tn.id).slice(0, 5).map((u) => ({ id: `aud_${u.id}`, action: 'user.created', entity: 'user', entityId: u.id, actorUserId: null, actorName: null, channel: 'WEB', reason: null, createdAt: u.createdAt })))
        .filter((r) => !action || r.action.startsWith(action))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      audit('platform.tenant.viewed', 'tenant', tn.id, tn.id, null, null, { view: 'audit' });
      save();
      return paged(req, rows);
    })
    .on('GET', '/platform/tenants/:id/hierarchy-summary', (req) => {
      readStrict(req);
      const tn = tenantOr404(req.params.id);
      audit('platform.tenant.viewed', 'tenant', tn.id, tn.id, null, null, { view: 'hierarchy' });
      save();
      return hierarchySummaryOf(tn.id);
    })

    /* ---------- E7 quota alerts ---------- */
    .on('GET', '/platform/quota-alerts', (req) => {
      readStrict(req);
      const tid = req.query.get('tenantId');
      const rows = state.tenants
        .filter((x) => !tid || x.id === tid)
        .flatMap((x) => (entitlementsOf(x.id).alerts ?? []).map((a) => ({ id: `${x.id}|${a.metric}|${a.thresholdPct}`, tenantId: x.id, orgCode: x.code, name: x.name, ...a, periodKey: a.createdAt.slice(0, 7), resolvedAt: null })));
      return paged(req, rows);
    })

    .on('GET', '/platform/audit/export.csv', (req) => {
      readStrict(req);
      const rows = auditMatches(req.query);
      if (rows.length > EXPORT_MAX_ROWS) throw err('VALIDATION_FAILED', 'Too many rows', 400, { reason: 'TOO_MANY_ROWS', total: rows.length, max: EXPORT_MAX_ROWS });
      const out = rows.map((r) => ({ createdAt: r.createdAt, action: r.action, entity: r.entity, entityId: r.entityId, tenantId: r.tenantId, actorPlatformUserId: r.actorPlatformUserId, actorName: r.actorName, reason: r.reason, ip: r.ip, requestId: r.requestId, metadata: r.after === null || r.after === undefined ? '' : JSON.stringify(r.after) }));
      audit('platform.export', 'export', 'platform-audit', null, null, null, { export: 'platform-audit', rows: rows.length, filters: Object.fromEntries(req.query) });
      save();
      return csvResponse('platform-audit', ['createdAt', 'action', 'entity', 'entityId', 'tenantId', 'actorPlatformUserId', 'actorName', 'reason', 'ip', 'requestId', 'metadata'], out);
    });

  function usageReport(req: MockRequest) {
    const q = req.query;
    const asOf = q.get('asOf') || today();
    const search = (q.get('q') ?? '').trim().toLowerCase();
    const rows = state.tenants
      .filter((tn) => dayOf(tn.createdAt) <= asOf)
      .filter((tn) => (!search || `${tn.name} ${tn.code}`.toLowerCase().includes(search)) && (!q.get('status') || tn.status === q.get('status')) && (!q.get('planKey') || currentSub(tn.id)?.planKey === q.get('planKey')))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((tn) => {
        const sub = currentSub(tn.id);
        const u = usageNow(tn.id);
        const r = resolve(tn.id);
        const maxUsers = r.get('max_users')?.limit ?? null;
        return {
          tenantId: tn.id,
          orgCode: tn.code,
          name: tn.name,
          status: tn.status,
          planKey: sub?.planKey ?? null,
          planName: sub?.planName ?? null,
          activeUsers: u.activeUsers,
          totalUsers: u.totalUsers,
          maxUsers,
          utilizationPct: maxUsers ? Math.round((u.activeUsers / maxUsers) * 1000) / 10 : null,
          devices: devicesOf(tn.id).filter((d) => d.status === 'ACTIVE').length,
          hierarchyDepthUsed: u.hierarchyDepthUsed,
          maxHierarchyLevels: maxLevels(tn.id) ?? 50,
          modulesEnabled: [...r.values()].filter((x) => x.kind === 'MODULE' && x.enabled).length,
          storageGb: u.storageGb,
          measuredOn: addDays(asOf, -1),
        };
      });
    const licensed = rows.every((x) => x.maxUsers !== null) ? rows.reduce((n, x) => n + (x.maxUsers ?? 0), 0) : null;
    const totals = {
      organizations: rows.length,
      activeUsers: rows.reduce((n, x) => n + x.activeUsers, 0),
      totalUsers: rows.reduce((n, x) => n + x.totalUsers, 0),
      licensedUsers: licensed,
      devices: rows.reduce((n, x) => n + x.devices, 0),
      storageGb: Math.round(rows.reduce((n, x) => n + x.storageGb, 0) * 100) / 100,
    };
    return { rows, totals };
  }

  function adminTenant(req: MockRequest) {
    const tid = auth.adminTenant(req);
    tenantOr404(tid);
    return tid;
  }
}


/* ---------------- close-out helpers (E1–E8) ---------------- */
/** E1: platform roles are data (seeded on the server). */
const PLATFORM_ROLES = [
  { key: 'SUPER_ADMIN', name: 'Super Admin', description: 'Full control: organizations, plans and billing, settings, and the platform team.' },
  { key: 'PLATFORM_SUPPORT', name: 'Platform support', description: 'Dashboard and catalogue views; organization data only through time-boxed support access.' },
  { key: 'PLATFORM_VIEWER', name: 'Platform viewer', description: 'Read-only access to every Super Admin screen.' },
];
const PLATFORM_ROLE_KEYS = PLATFORM_ROLES.map((r) => r.key);
function roleKeysOf(raw: unknown): PlatformRole[] {
  const roles = Array.isArray(raw) ? [...new Set(raw.map(String))] : [];
  if (!roles.length) throw invalid('roles', 'Choose at least one role');
  const unknown = roles.find((r) => !PLATFORM_ROLE_KEYS.includes(r));
  if (unknown) throw invalid('roles', `Unknown role ${unknown}`);
  return roles as PlatformRole[];
}
function puDto(u: LocalPlatformUser): PlatformUserRow {
  return { id: u.id, email: u.email, name: u.name, roles: [...(u.roles ?? [])], status: u.status === 'DISABLED' ? 'DISABLED' : 'ACTIVE', lastLoginAt: u.lastLoginAt ?? null, createdAt: u.createdAt };
}
/** E5: contact data is always masked on platform views (same format as the server). */
export const maskMobile = (m: string) => (m.length > 4 ? `${'*'.repeat(m.length - 4)}${m.slice(-4)}` : '****');
export const maskEmail = (e: string) => {
  const at = e.lastIndexOf('@');
  return at < 1 ? '***' : `${e[0]}***${e.slice(at)}`;
};
function devicesOf(tenantId: string): TenantDeviceRow[] {
  if (state.devices[tenantId]) return state.devices[tenantId];
  const sample = usePlatform.getState().tenants.find((x) => x.id === tenantId);
  const users = usersOf(tenantId);
  let rows: TenantDeviceRow[];
  if (sample?.workspaceProfile) {
    const ws = ensureWorkspace(tenantId);
    const name = new Map(ws.employees.map((e) => [e.id, e.fullName]));
    rows = (ws.devices ?? []).map((d) => ({
      id: d.id,
      userName: name.get(d.employeeId) ?? null,
      platform: d.os === 'IOS' ? 'ios' : 'android',
      appBuild: 42,
      status: d.status,
      lastSeenAt: d.lastSeenAt,
    }));
  } else {
    rows = users
      .filter((u) => u.status === 'ACTIVE')
      .map((u, i) => ({ id: `dev_${u.id}`, userName: u.name, platform: i % 4 === 3 ? 'ios' : 'android', appBuild: i % 5 === 4 ? 40 : 42, status: 'ACTIVE', lastSeenAt: null }));
  }
  state.devices[tenantId] = rows;
  return rows;
}
function hierarchySummaryOf(tenantId: string): HierarchySummaryRow[] {
  const users = usersOf(tenantId);
  const out = new Map<string, HierarchySummaryRow>();
  for (const q of state.quotas[tenantId] ?? []) out.set(`${q.treeKey}|${q.levelOrder}`, { treeKey: q.treeKey, levelOrder: q.levelOrder, levelName: q.levelName, users: 0 });
  for (const u of users) {
    if (!u.level) continue;
    const k = `${u.level.treeKey}|${u.level.levelOrder}`;
    const row = out.get(k) ?? { treeKey: u.level.treeKey, levelOrder: u.level.levelOrder, levelName: null, users: 0 };
    row.users += 1;
    out.set(k, row);
  }
  return [...out.values()].sort((a, b) => a.treeKey.localeCompare(b.treeKey) || a.levelOrder - b.levelOrder);
}
function auditMatches(q: URLSearchParams): PlatformAuditRow[] {
  return state.audit.filter(
    (r) =>
      (!q.get('action') || r.action.startsWith(q.get('action')!)) &&
      (!q.get('entity') || r.entity === q.get('entity')) &&
      (!q.get('entityId') || r.entityId === q.get('entityId')) &&
      (!q.get('tenantId') || r.tenantId === q.get('tenantId')) &&
      (!q.get('actorPlatformUserId') || r.actorPlatformUserId === q.get('actorPlatformUserId')) &&
      (!q.get('from') || dayOf(r.createdAt) >= q.get('from')!) &&
      (!q.get('to') || dayOf(r.createdAt) <= q.get('to')!),
  );
}
/** E8: CSV as the server sends it — UTF-8 with BOM, quoted where needed, a dated file name. */
export function toCsv(cols: readonly string[], rows: Record<string, unknown>[]): string {
  const cell = (v: unknown) => {
    const x = v === null || v === undefined ? '' : Array.isArray(v) ? v.join(' ') : String(v);
    return /[",\r\n]/.test(x) || /^[=+\-@]/.test(x) ? `"${(/^[=+\-@]/.test(x) ? `'${x}` : x).replace(/"/g, '""')}"` : x;
  };
  return `\uFEFF${[cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n')}\r\n`;
}
function csvResponse(name: string, cols: readonly string[], rows: Record<string, unknown>[]): Response {
  return new Response(toCsv(cols, rows), {
    status: 200,
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}-${today()}.csv"` },
  });
}
function settingsDto() {
  return { version: state.settings.version, settings: structuredClone(state.settings.values), updatedAt: state.settings.updatedAt, updatedBy: state.settings.updatedBy };
}
/** E4: dashboard additions over the filtered organizations. */
function dashboardOrgs(q: URLSearchParams) {
  return state.tenants.filter(
    (tn) =>
      (!q.get('status') || tn.status === q.get('status')) &&
      (!q.get('industry') || (tn.industry ?? '').toLowerCase() === q.get('industry')!.toLowerCase()) &&
      (!q.get('country') || tn.country === q.get('country')!.toUpperCase()) &&
      (!q.get('planKey') || currentSub(tn.id)?.planKey === q.get('planKey')),
  );
}

/** E4 blocks. A PLATFORM_SUPPORT caller gets aggregates only (both activity lists empty). */
function dashboardExtension(q: URLSearchParams, aggregatesOnly = false) {
  const from = q.get('from') ?? '';
  const to = q.get('to') ?? '';
  const orgs = dashboardOrgs(q);
  const inRange = (iso: string) => (!from || dayOf(iso) >= from) && (!to || dayOf(iso) <= to);
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
  };
  let total = 0;
  let active = 0;
  const usersPct: (number | null)[] = [];
  const hierarchyPct: (number | null)[] = [];
  const storagePct: (number | null)[] = [];
  const adoption = new Map<string, number>();
  let devices = 0;
  let supported = 0;
  const minBuild = Math.min(...(state.appVersions.length ? state.appVersions.map((v) => v.minimumSupportedBuild) : [40]));
  for (const tn of orgs) {
    const u = usageNow(tn.id);
    const r = resolve(tn.id);
    total += u.totalUsers;
    active += u.activeUsers;
    const pct = (used: number, limit: number | null | undefined) => (limit ? (used / limit) * 100 : null);
    usersPct.push(pct(u.activeUsers, r.get('max_users')?.limit));
    hierarchyPct.push(pct(u.hierarchyDepthUsed, r.get('max_hierarchy_levels')?.limit));
    storagePct.push(pct(u.storageGb, r.get('storage_gb')?.limit));
    if (activeSub(tn.id)) for (const x of r.values()) if (x.kind === 'MODULE' && x.enabled) adoption.set(x.key, (adoption.get(x.key) ?? 0) + 1);
    for (const d of devicesOf(tn.id).filter((x) => x.status === 'ACTIVE')) {
      devices += 1;
      if (typeof d.appBuild === 'number' && d.appBuild >= minBuild) supported += 1;
    }
  }
  if (!state.security.length) seedSecurity();
  return {
    users: { total, active },
    activeSessions: Math.round(active * 0.6),
    utilization: { usersPct: avg(usersPct), hierarchyPct: avg(hierarchyPct), storagePct: avg(storagePct) },
    moduleAdoption: [...adoption.entries()].map(([moduleKey, organizations]) => ({ moduleKey, organizations })).sort((a, b) => b.organizations - a.organizations || a.moduleKey.localeCompare(b.moduleKey)),
    recentActivity: state.audit
      .filter((r) => !aggregatesOnly && inRange(r.createdAt))
      .slice(0, 10)
      .map((r) => ({ id: r.id, action: r.action, entity: r.entity, entityId: r.entityId, tenantId: r.tenantId, actorPlatformUserId: r.actorPlatformUserId, actorName: r.actorName, reason: r.reason, createdAt: r.createdAt })),
    securityAlerts: state.security
      .filter((r) => !aggregatesOnly && inRange(r.createdAt) && /FAILED|LOCKED|REVOKED|SUSPICIOUS/.test(r.type))
      .slice(0, 10)
      .map((r) => ({ id: r.id, type: r.type, platformUserId: r.platformUserId, platformUserName: r.platformUserName, ip: r.ip, createdAt: r.createdAt })),
    forceUpdateCompliance: { devices, onSupportedBuild: supported, pct: devices ? Math.round((supported / devices) * 1000) / 10 : null },
  };
}
/** Templates as GET /platform/templates/:key serves them (bundle per TemplateBundle). */
const TEMPLATES = [
  {
    id: 'tpl_standard',
    key: 'STANDARD',
    name: 'Standard field force',
    description: 'Default policies, terminology, masters, visit workflow and system roles',
    industry: null,
    isActive: true,
    version: 1,
    summary: { terminology: 4, masters: 3, workflows: 1, roles: 3 },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    bundle: {
      policies: { allowOfflineAttendance: true, visitRadiusMeters: 200 },
      terminology: [
        { key: 'customer', labels: { en: 'Customer', hi: 'ग्राहक', mr: 'ग्राहक' } },
        { key: 'visit', labels: { en: 'Visit', hi: 'विज़िट', mr: 'भेट' } },
        { key: 'beat', labels: { en: 'Beat', hi: 'बीट', mr: 'बीट' } },
        { key: 'territory', labels: { en: 'Territory', hi: 'क्षेत्र', mr: 'क्षेत्र' } },
      ],
      masters: [
        { key: 'customer_type', labels: { en: 'Customer type' }, values: [{ code: 'RETAILER', sortOrder: 1, labels: { en: 'Retailer' } }, { code: 'DISTRIBUTOR', sortOrder: 2, labels: { en: 'Distributor' } }] },
        { key: 'visit_purpose', labels: { en: 'Visit purpose' }, values: [{ code: 'ORDER', sortOrder: 1, labels: { en: 'Order' } }, { code: 'COLLECTION', sortOrder: 2, labels: { en: 'Collection' } }] },
        { key: 'missed_reason', labels: { en: 'Missed visit reason' }, values: [{ code: 'SHOP_CLOSED', sortOrder: 1, labels: { en: 'Shop closed' } }] },
      ],
      workflows: [
        {
          key: 'visit',
          definition: {
            states: [{ key: 'PLANNED' }, { key: 'CHECKED_IN' }, { key: 'COMPLETED' }, { key: 'MISSED' }],
            transitions: [
              { from: 'PLANNED', to: 'CHECKED_IN' },
              { from: 'CHECKED_IN', to: 'COMPLETED' },
              { from: 'PLANNED', to: 'MISSED' },
            ],
          },
        },
      ],
      roles: [
        { key: 'ORG_ADMIN', name: 'Organization admin', channel: 'WEB', permissionKeys: ['org.admin'] },
        { key: 'MANAGER', name: 'Manager', channel: 'BOTH', permissionKeys: ['team.view'] },
        { key: 'FIELD_EMPLOYEE', name: 'Field employee', channel: 'MOBILE', permissionKeys: ['visit.record.create'] },
      ],
      adminRoleKey: 'ORG_ADMIN',
      hierarchyLevels: [
        { treeKey: 'ORG_REPORTING', levelOrder: 1, name: 'Head office' },
        { treeKey: 'ORG_REPORTING', levelOrder: 2, name: 'Region' },
        { treeKey: 'ORG_REPORTING', levelOrder: 3, name: 'Area' },
      ],
    },
  },
];

/* ---------------- helpers used by handlers ---------------- */
const JOBS: Omit<JobRow, 'lastRun'>[] = [
  { key: 'billing.subscription-expiry', description: 'Renews or expires subscriptions whose period has ended', schedule: 'daily after 00:30' },
  { key: 'usage.metering', description: 'Computes daily usage (billable active users, devices, sync volume) per organization', schedule: 'daily after 01:30' },
  { key: 'billing.renewal-reminders', description: 'Sends subscription renewal reminders to organization contacts', schedule: 'daily after 09:00' },
];

function planOut(p: PlanRow): PlanRow {
  return { ...p, activeSubscriptions: state.subs.filter((x) => x.planKey === p.key && (x.status === 'ACTIVE' || x.status === 'TRIAL')).length };
}
function planEntitlements(raw: unknown): PlanRow['entitlements'] {
  const list = Array.isArray(raw) ? (raw as { featureKey: string; enabled?: boolean; limitValue?: number | null }[]) : [];
  return list.map((e) => {
    const f = state.features.find((x) => x.key === e.featureKey);
    if (!f) throw invalid('entitlements', `Unknown feature ${e.featureKey}`);
    if (f.kind === 'LIMIT' && e.limitValue === undefined) throw invalid('entitlements', `${f.key} needs a limit (null = unlimited)`);
    return { featureKey: f.key, kind: f.kind, enabled: e.enabled ?? true, limitValue: f.kind === 'LIMIT' ? (e.limitValue ?? null) : null };
  });
}
function planPrices(raw: unknown): PlanRow['prices'] {
  const list = Array.isArray(raw) ? (raw as { billingCycle: Cycle; minLevels?: number; maxLevels?: number | null; currency?: string; amount: string | number; isActive?: boolean }[]) : [];
  return list.map((p) => {
    if (!/^\d+(\.\d{1,2})?$/.test(String(p.amount))) throw invalid('prices.amount', 'Decimal with at most 2 places');
    return {
      id: uuid(),
      billingCycle: p.billingCycle,
      minLevels: p.minLevels ?? 1,
      maxLevels: p.maxLevels ?? null,
      currency: p.currency ?? 'INR',
      amount: Number(p.amount).toFixed(2),
      isActive: p.isActive ?? true,
    };
  });
}
function pricesMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries((raw ?? {}) as Record<string, unknown>)) if (v !== undefined && v !== null && v !== '') out[k] = Number(v).toFixed(2);
  return out;
}
function subView(tenantId: string) {
  const sub = currentSub(tenantId);
  const days = [30, 15, 7, 1];
  const next = sub ? (days.map((d) => addDays(sub.endDate, -d)).find((d) => d >= today()) ?? null) : null;
  return { current: summary(sub), addons: state.tenantAddons[tenantId] ?? [], reminderDays: days, nextReminderOn: next };
}
function subHist(tenantId: string, sub: MSub, action: string, before: unknown, after: unknown, reason: string) {
  (state.subHistory[tenantId] ??= []).unshift({
    id: uuid(),
    subscriptionId: sub.id,
    action,
    before: before ?? null,
    after: after ?? null,
    reason,
    effectiveDate: today(),
    actorType: 'PLATFORM_USER',
    actorPlatformUserId: actor.id,
    createdAt: nowIso(),
  });
}
const latestSnapshot = (tenantId: string) => (state.snapshots[tenantId] ?? []).reduce<MSnapshot | undefined>((m, x) => (!m || x.configVersion > m.configVersion ? x : m), undefined);
function grantsOf(tenantId: string): SupportGrantRow[] {
  const now = Date.now();
  return state.grants.filter((g) => g.tenantId === tenantId).map((g) => Object.assign(g, { active: !g.revokedAt && new Date(g.expiresAt).getTime() > now }));
}
function revokeGrant(tenantId: string, id: string, by: string, reason: string): SupportGrantRow {
  const g = grantsOf(tenantId).find((x) => x.id === id);
  if (!g) throw err('NOT_FOUND', 'Grant not found', 404);
  if (g.revokedAt) throw err('INVALID_TRANSITION', 'Already revoked', 409);
  Object.assign(g, { revokedAt: nowIso(), revokedByType: by, revokeReason: reason, active: false });
  return g;
}
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastWarnings(b: Branding) {
  const out: { pair: string; ratio: number; required: number }[] = [];
  for (const [pair, c] of [
    ['primaryColor/white', b.primaryColor],
    ['secondaryColor/white', b.secondaryColor],
  ] as const) {
    if (!c || !/^#[0-9A-Fa-f]{6}$/.test(c)) continue;
    const ratio = Math.round((1.05 / (luminance(c) + 0.05)) * 100) / 100;
    if (ratio < 4.5) out.push({ pair, ratio, required: 4.5 });
  }
  return out;
}
function seedAppVersions() {
  const ts = '2026-12-01T09:00:00.000Z';
  state.appVersions = [
    {
      id: uuid(),
      platform: 'android',
      versionName: '1.0.0',
      buildNumber: 42,
      releaseNotes: 'Phase 2 release',
      storeUrl: 'https://play.google.com/store/apps/details?id=com.sumago.beatplan',
      minimumSupportedBuild: 40,
      latestBuild: 42,
      blockedBuilds: [],
      forceUpdate: false,
      gracePeriodHours: 72,
      configurationVersion: 1,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: uuid(),
      platform: 'ios',
      versionName: '1.0.0',
      buildNumber: 42,
      releaseNotes: 'Phase 2 release',
      storeUrl: 'https://apps.apple.com/app/id0000000000',
      minimumSupportedBuild: 40,
      latestBuild: 42,
      blockedBuilds: [],
      forceUpdate: false,
      gracePeriodHours: 72,
      configurationVersion: 1,
      createdAt: ts,
      updatedAt: ts,
    },
  ];
}
function seedSecurity() {
  const base = Date.now();
  state.security = [
    { id: uuid(), platformUserId: null, platformUserName: null, type: 'LOGIN_FAILED', ip: '10.0.0.8', metadata: { email: 's***@beatplan.local' }, createdAt: new Date(base - 3600_000).toISOString() },
    { id: uuid(), platformUserId: null, platformUserName: 'Platform Super Admin', type: 'LOGIN_SUCCEEDED', ip: '10.0.0.8', metadata: null, createdAt: new Date(base - 3500_000).toISOString() },
    {
      id: uuid(),
      platformUserId: null,
      platformUserName: 'Platform Super Admin',
      type: 'PASSWORD_RESET_REQUESTED',
      ip: '10.0.0.9',
      metadata: null,
      createdAt: new Date(base - 86400_000).toISOString(),
    },
  ];
}
