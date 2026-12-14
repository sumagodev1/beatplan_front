import type {
  AppRelease,
  AppVersionPolicy,
  AuditEntry,
  Blueprint,
  HierarchyQuota,
  MaintenanceBanner,
  PaymentRecord,
  Plan,
  PlanTier,
  PlatformUser,
  SupportSession,
  SystemSettings,
  Tenant,
  TenantStatus,
} from '@/types';
import { BLUEPRINTS, getBlueprint } from '../blueprints';
import { PLANS, planById } from '../plans';
import { createRng } from '@/lib/random';
import { addDays, addMinutes, addMonths, atTime, getDemoDate, now } from '@/lib/time';

export interface PlatformData {
  tenants: Tenant[];
  plans: Plan[];
  blueprints: Blueprint[];
  platformUsers: PlatformUser[];
  audit: AuditEntry[];
  appVersions: AppVersionPolicy[];
  releases: AppRelease[];
  banners: MaintenanceBanner[];
  supportSessions: SupportSession[];
  settings: SystemSettings;
}

export function defaultQuotas(levels: number, tight: boolean): HierarchyQuota[] {
  const out: HierarchyQuota[] = [];
  for (let i = 1; i <= levels; i++) {
    out.push({
      treeKey: 'ORG_REPORTING',
      levelNo: i,
      maxUsersInLevel: i === 1 ? 2 : i === 2 ? (tight ? 4 : 8) : i === 3 ? (tight ? 10 : 20) : i === 4 ? (tight ? 30 : 60) : null,
      maxUsersPerNode: i === 1 ? 2 : i === 4 ? 1 : 2,
      maxChildNodes: i === 1 ? 4 : i === 2 ? 6 : i === 3 ? 8 : null,
    });
    out.push({ treeKey: 'TERRITORY', levelNo: i, maxUsersInLevel: null, maxUsersPerNode: null, maxChildNodes: i <= 2 ? 10 : 25 });
  }
  return out;
}

interface TenantSeed {
  id: string;
  code: string;
  name: string;
  legalName: string;
  blueprint: string | null;
  status: TenantStatus;
  plan: PlanTier;
  cycle: 'MONTHLY' | 'ANNUAL';
  createdDaysAgo: number;
  admin: [string, string, string];
  brand: [string, string];
  users: number;
  profile: Tenant['workspaceProfile'];
  levels: number;
  domain?: string;
  reason?: string;
}

const SEEDS: TenantSeed[] = [
  { id: 'ten_nova', code: 'NOVACP', name: 'Nova Consumer Products', legalName: 'Nova Consumer Products Pvt. Ltd.', blueprint: 'FMCG', status: 'ACTIVE', plan: 'PROFESSIONAL', cycle: 'ANNUAL', createdDaysAgo: 420, admin: ['Priya Deshmukh', 'priya.deshmukh@novacp.co.in', '9820011223'], brand: ['#0f5c57', '#5fb3a6'], users: 31, profile: 'FULL', levels: 5 },
  { id: 'ten_medisure', code: 'MEDISURE', name: 'Medisure Pharma', legalName: 'Medisure Pharma Ltd.', blueprint: 'PHARMA', status: 'ACTIVE', plan: 'ENTERPRISE', cycle: 'ANNUAL', createdDaysAgo: 365, admin: ['Arvind Menon', 'arvind.menon@medisure.co.in', '9811022334'], brand: ['#0f766e', '#14b8a6'], users: 22, profile: 'MEDIUM', levels: 6, domain: 'field.medisurepharma.example' },
  { id: 'ten_voltix', code: 'VOLTIX', name: 'Voltix Engineering Services', legalName: 'Voltix Engineering Services LLP', blueprint: 'ENG_SERVICE', status: 'TRIAL', plan: 'PROFESSIONAL', cycle: 'MONTHLY', createdDaysAgo: 9, admin: ['Neha Kulkarni', 'neha.k@voltix.co.in', '9890033445'], brand: ['#c2410c', '#f59e0b'], users: 18, profile: 'MEDIUM', levels: 4 },
  { id: 'ten_shakti', code: 'SHAKTIDN', name: 'Shakti Distribution Network', legalName: 'Shakti Distribution Network Pvt. Ltd.', blueprint: 'DDM', status: 'ACTIVE', plan: 'GROWTH', cycle: 'MONTHLY', createdDaysAgo: 230, admin: ['Imran Khan', 'imran@shaktidn.co.in', '9876044556'], brand: ['#7c3aed', '#a78bfa'], users: 64, profile: null, levels: 4 },
  { id: 'ten_precision', code: 'PRECAUTO', name: 'Precision Auto Components', legalName: 'Precision Auto Components Ltd.', blueprint: 'MFG_QUALITY', status: 'ACTIVE', plan: 'PROFESSIONAL', cycle: 'ANNUAL', createdDaysAgo: 300, admin: ['Sanjay Patil', 'sanjay.patil@precauto.co.in', '9922055667'], brand: ['#334155', '#2563eb'], users: 41, profile: null, levels: 4 },
  { id: 'ten_greenfield', code: 'GREENAGRI', name: 'GreenField Agri Inputs', legalName: 'GreenField Agri Inputs Pvt. Ltd.', blueprint: 'AGRI', status: 'SUSPENDED', plan: 'GROWTH', cycle: 'MONTHLY', createdDaysAgo: 190, admin: ['Yogesh Pawar', 'yogesh@greenfieldagri.co.in', '9960066778'], brand: ['#15803d', '#84cc16'], users: 57, profile: null, levels: 4, reason: 'Payment overdue > 30 days (INV-2026-0918)' },
  { id: 'ten_kosh', code: 'KOSHMFI', name: 'Kosh Microfinance', legalName: 'Kosh Microfinance Foundation', blueprint: 'BFSI', status: 'EXPIRED', plan: 'STARTER', cycle: 'MONTHLY', createdDaysAgo: 160, admin: ['Revathi Iyer', 'revathi@koshmfi.org', '9845077889'], brand: ['#b91c1c', '#f97316'], users: 26, profile: null, levels: 4 },
  { id: 'ten_sentinel', code: 'SENTINEL', name: 'Sentinel Security Services', legalName: 'Sentinel Security Services Pvt. Ltd.', blueprint: 'SECURITY', status: 'TRIAL', plan: 'GROWTH', cycle: 'MONTHLY', createdDaysAgo: 4, admin: ['Joseph Fernandes', 'joseph@sentinelsec.co.in', '9819088990'], brand: ['#1e3a8a', '#64748b'], users: 12, profile: null, levels: 4 },
  { id: 'ten_insight', code: 'INSIGHTPR', name: 'InsightPanel Research', legalName: 'InsightPanel Research Pvt. Ltd.', blueprint: 'SURVEY', status: 'ACTIVE', plan: 'STARTER', cycle: 'MONTHLY', createdDaysAgo: 120, admin: ['Aditi Joshi', 'aditi@insightpanel.co.in', '9833099001'], brand: ['#0369a1', '#22d3ee'], users: 38, profile: null, levels: 3 },
  { id: 'ten_orbit', code: 'ORBITHA', name: 'Orbit Home Appliances', legalName: 'Orbit Home Appliances Pvt. Ltd.', blueprint: 'DDM', status: 'ARCHIVED', plan: 'GROWTH', cycle: 'ANNUAL', createdDaysAgo: 700, admin: ['Harish Rao', 'harish.rao@orbitha.co.in', '9900111222'], brand: ['#9333ea', '#ec4899'], users: 0, profile: null, levels: 4, reason: 'Contract ended — data retained read-only' },
  { id: 'ten_apex', code: 'APEXNF', name: 'Apex Nutrition Foods', legalName: 'Apex Nutrition Foods Ltd.', blueprint: 'FMCG', status: 'ACTIVE', plan: 'ENTERPRISE', cycle: 'ANNUAL', createdDaysAgo: 520, admin: ['Kavya Nair', 'kavya.nair@apexnf.co.in', '9821122333'], brand: ['#be123c', '#fb7185'], users: 412, profile: null, levels: 6, domain: 'app.apexnutrition.example' },
  { id: 'ten_cura', code: 'CURADEV', name: 'Cura Medical Devices', legalName: 'Cura Medical Devices Pvt. Ltd.', blueprint: 'PHARMA', status: 'TRIAL', plan: 'PROFESSIONAL', cycle: 'MONTHLY', createdDaysAgo: 12, admin: ['Varun Saxena', 'varun@curadevices.co.in', '9812233444'], brand: ['#0e7490', '#06b6d4'], users: 9, profile: null, levels: 4 },
];

/** CLEAN = no organizations or activity (start from scratch); SAMPLE = 12 ready-made demo organizations. */
export type DataMode = 'CLEAN' | 'SAMPLE';

/**
 * Clean start: only the product itself — plan catalogue, industry blueprints, app-version policy and
 * system settings — plus the one Super Admin account needed to sign in. No organizations, users,
 * subscriptions, audit history, banners or support sessions.
 */
function seedClean(): PlatformData {
  const today = getDemoDate();
  const sample = seedSample();
  return {
    tenants: [],
    plans: sample.plans,
    blueprints: sample.blueprints,
    platformUsers: [{ id: 'pu_1', name: 'Sumago Super Admin', email: 'superadmin@sumago.example', roles: ['SUPER_ADMIN'], status: 'ACTIVE', mfa: true, lastLoginAt: now().toISOString(), createdAt: atTime(today, '09:00') }],
    audit: [],
    appVersions: sample.appVersions.map((v) => ({ ...v, updatedAt: atTime(today, '09:00') })),
    releases: sample.releases.map((r) => ({ ...r, adoptionPct: 0 })),
    banners: [],
    supportSessions: [],
    settings: sample.settings,
  };
}

export function seedPlatform(mode: DataMode = 'CLEAN'): PlatformData {
  return mode === 'CLEAN' ? seedClean() : seedSample();
}

function seedSample(): PlatformData {
  const today = getDemoDate();
  const rng = createRng(20261126);
  const tenants: Tenant[] = SEEDS.map((s, i) => {
    const plan = planById(s.plan);
    const created = atTime(addDays(today, -s.createdDaysAgo), '11:00');
    const subStart = s.status === 'TRIAL' ? created.slice(0, 10) : addDays(today, -(s.createdDaysAgo % (s.cycle === 'ANNUAL' ? 365 : 30)));
    const subEnd = s.status === 'TRIAL' ? addDays(created.slice(0, 10), 14) : s.status === 'EXPIRED' ? addDays(today, -6) : s.cycle === 'ANNUAL' ? addMonths(subStart, 12) : addMonths(subStart, 1);
    const payments: PaymentRecord[] = [];
    if (s.status !== 'TRIAL') {
      for (let k = 0; k < 4; k++) {
        const due = addMonths(subStart, -k * (s.cycle === 'ANNUAL' ? 12 : 1));
        if (due < created.slice(0, 10)) break;
        const overdue = s.status === 'SUSPENDED' && k === 0;
        const amount = (s.cycle === 'ANNUAL' ? plan.priceAnnual : plan.priceMonthly) * Math.max(10, s.users);
        payments.push({ id: `pay_${i}_${k}`, invoiceNo: `INV-${due.slice(0, 4)}-${String(900 + i * 10 + k).padStart(4, '0')}`, period: due.slice(0, 7), amount, currency: 'INR', dueOn: due, paidOn: overdue ? undefined : addDays(due, rng.int(1, 9)), method: overdue ? undefined : rng.pick(['BANK_TRANSFER', 'UPI', 'CHEQUE'] as const), reference: overdue ? undefined : `UTR${rng.int(100000000, 999999999)}`, status: overdue ? 'OVERDUE' : 'PAID' });
      }
    }
    const history: Tenant['statusHistory'] = [{ status: 'TRIAL', at: created, by: 'Rakesh Sumago (Platform Owner)' }];
    if (s.status !== 'TRIAL') history.push({ status: 'ACTIVE', at: atTime(addDays(created.slice(0, 10), 12), '10:00'), by: 'Billing team', reason: 'First payment received' });
    if (s.status === 'SUSPENDED' || s.status === 'EXPIRED' || s.status === 'ARCHIVED') history.push({ status: s.status, at: atTime(addDays(today, -rng.int(3, 20)), '09:00'), by: 'Rakesh Sumago (Platform Owner)', reason: s.reason ?? (s.status === 'EXPIRED' ? 'Subscription not renewed' : undefined) });
    const quotas = defaultQuotas(s.levels, s.plan === 'STARTER' || s.plan === 'GROWTH');
    return {
      id: s.id,
      code: s.code,
      name: s.name,
      legalName: s.legalName,
      blueprintCode: s.blueprint,
      industry: getBlueprint(s.blueprint).industry,
      country: 'India',
      timezone: 'Asia/Kolkata',
      currency: 'INR',
      status: s.status,
      planId: s.plan,
      billingCycle: s.cycle,
      trialEndsAt: s.status === 'TRIAL' ? subEnd : undefined,
      subscriptionStart: subStart,
      subscriptionEnd: subEnd,
      addOns: s.plan === 'ENTERPRISE' ? ['Extra storage 500 GB', 'Priority support'] : s.code === 'NOVACP' ? ['WhatsApp notifications'] : [],
      enabledModules: plan.modules,
      maxHierarchyLevels: s.levels,
      quotas,
      limits: { ...plan.defaults, maxUsers: s.code === 'NOVACP' ? 38 : plan.defaults.maxUsers },
      usage: { activeUsers: s.users, storageGb: Math.round(s.users * rng.float(0.15, 0.6) * 10) / 10, apiCalls: s.plan === 'STARTER' ? 0 : rng.int(4000, 90000), webhookCalls: s.plan === 'PROFESSIONAL' || s.plan === 'ENTERPRISE' ? rng.int(800, 12000) : 0 },
      configVersion: s.profile === 'FULL' || s.profile === 'MEDIUM' ? 14 : rng.int(3, 30),
      branding: { appName: `${s.name.split(' ')[0]} Field`, logoText: s.name.split(' ').map((w) => w[0]).join('').slice(0, 2), primary: s.brand[0], secondary: s.brand[1], customDomain: s.domain, emailFromName: s.name, smsSenderId: s.code.slice(0, 6), loginTagline: 'Plan. Visit. Grow.' },
      orgAdmin: { name: s.admin[0], email: s.admin[1], mobile: s.admin[2], invitedAt: created, accepted: true },
      createdAt: created,
      updatedAt: atTime(addDays(today, -rng.int(0, 10)), '10:00'),
      statusHistory: history,
      payments,
      workspaceProfile: s.profile,
    };
  });

  const platformUsers: PlatformUser[] = [
    { id: 'pu_1', name: 'Rakesh Sumago', email: 'rakesh@sumago.example', roles: ['SUPER_ADMIN'], status: 'ACTIVE', mfa: true, lastLoginAt: addMinutes(now().toISOString(), -18), createdAt: '2025-06-01T09:00:00.000Z' },
    { id: 'pu_2', name: 'Anjali Shinde', email: 'anjali@sumago.example', roles: ['SUPER_ADMIN'], status: 'ACTIVE', mfa: true, lastLoginAt: addMinutes(now().toISOString(), -240), createdAt: '2025-06-03T09:00:00.000Z' },
    { id: 'pu_3', name: 'Siddharth Rao', email: 'siddharth@sumago.example', roles: ['PLATFORM_SUPPORT'], status: 'ACTIVE', mfa: true, lastLoginAt: addMinutes(now().toISOString(), -35), createdAt: '2025-08-10T09:00:00.000Z' },
    { id: 'pu_4', name: 'Komal Jadhav', email: 'komal@sumago.example', roles: ['PLATFORM_VIEWER'], status: 'ACTIVE', mfa: true, lastLoginAt: atTime(addDays(today, -1), '17:20'), createdAt: '2025-09-01T09:00:00.000Z' },
    { id: 'pu_5', name: 'Ashwin Hegde', email: 'ashwin@sumago.example', roles: ['PLATFORM_VIEWER'], status: 'ACTIVE', mfa: false, lastLoginAt: atTime(addDays(today, -3), '12:00'), createdAt: '2025-10-15T09:00:00.000Z' },
    { id: 'pu_6', name: 'Farah Mehta', email: 'farah@sumago.example', roles: ['PLATFORM_VIEWER'], status: 'ACTIVE', mfa: false, createdAt: atTime(addDays(today, -2), '10:00') },
  ];

  const ago = (d: number, t: string) => atTime(addDays(today, -d), t);
  const pa = (i: number, d: number, t: string, actor: PlatformUser, tenant: Tenant | null, module: string, action: string, target: string, before?: unknown, after?: unknown, reason?: string): AuditEntry => ({
    id: `paud_${i}`,
    at: ago(d, t),
    actorId: actor.id,
    actorName: actor.name,
    actorType: 'PLATFORM',
    tenantId: tenant?.id,
    module,
    action,
    target,
    before,
    after,
    ip: `103.21.${40 + (i % 30)}.${10 + i}`,
    deviceId: i % 2 ? 'PLATFORM-CONSOLE-CHROME' : 'PLATFORM-CONSOLE-EDGE',
    reason,
  });
  const [owner, admin, support, billing, designer] = platformUsers;
  const T = (code: string) => tenants.find((t) => t.code === code)!;
  const audit: AuditEntry[] = [
    pa(1, 0, '09:12', owner, null, 'Authentication', 'platform.login', 'Super Admin console', undefined, { mfa: true }),
    pa(2, 0, '10:40', support, T('MEDISURE'), 'Support access', 'support.session_started', 'Medisure Pharma', undefined, { durationMinutes: 30, accessLevel: 'READ_ONLY' }, 'SUP-4512: sync conflict on 2 devices'),
    pa(3, 1, '16:05', billing, T('GREENAGRI'), 'Tenant lifecycle', 'tenant.suspended', 'GreenField Agri Inputs', { status: 'ACTIVE' }, { status: 'SUSPENDED', tokensRevoked: 57 }, 'Payment overdue > 30 days'),
    pa(4, 2, '11:30', admin, T('NOVACP'), 'Quotas', 'quota.updated', 'Nova Consumer Products · ORG level 5', { maxHierarchyLevels: 4 }, { maxHierarchyLevels: 5 }),
    pa(5, 3, '14:10', designer, null, 'Blueprint Studio', 'blueprint.published', 'FMCG & Consumer Goods v3.1.0', { version: '3.0.2' }, { version: '3.1.0' }),
    pa(6, 4, '10:00', owner, null, 'App versions', 'app_version.updated', 'Android minimum version', { minSupportedVersion: '2.5.0' }, { minSupportedVersion: '2.6.0' }),
    pa(7, 4, '12:00', owner, T('SENTINEL'), 'Tenant onboarding', 'tenant.created', 'Sentinel Security Services', undefined, { blueprint: 'SECURITY', plan: 'GROWTH', status: 'TRIAL' }),
    pa(8, 6, '09:30', billing, T('KOSHMFI'), 'Tenant lifecycle', 'tenant.expired', 'Kosh Microfinance', { status: 'ACTIVE' }, { status: 'EXPIRED' }, 'Subscription not renewed'),
    pa(9, 8, '15:45', admin, T('APEXNF'), 'Branding', 'branding.updated', 'Apex Nutrition Foods', { customDomain: null }, { customDomain: 'app.apexnutrition.example' }),
    pa(10, 9, '11:00', owner, T('VOLTIX'), 'Tenant onboarding', 'tenant.created', 'Voltix Engineering Services', undefined, { blueprint: 'ENG_SERVICE', plan: 'PROFESSIONAL', status: 'TRIAL' }),
    pa(11, 12, '17:20', billing, T('SHAKTIDN'), 'Subscriptions', 'payment.recorded', 'INV for Shakti Distribution Network', undefined, { method: 'UPI', amount: 31936 }),
    pa(12, 15, '10:10', admin, null, 'Maintenance', 'banner.created', 'Scheduled maintenance window', undefined, { severity: 'INFO' }),
    pa(13, 20, '13:00', owner, T('ORBITHA'), 'Tenant lifecycle', 'tenant.archived', 'Orbit Home Appliances', { status: 'EXPIRED' }, { status: 'ARCHIVED', readOnly: true }, 'Contract ended'),
    pa(14, 25, '16:30', admin, T('MEDISURE'), 'Plans', 'plan.changed', 'Medisure Pharma', { plan: 'PROFESSIONAL' }, { plan: 'ENTERPRISE' }),
  ];

  const appVersions: AppVersionPolicy[] = [
    { platform: 'ANDROID', latestVersion: '2.8.1', minSupportedVersion: '2.6.0', forceUpdate: false, updateMessage: 'A new version with faster offline sync is available.', storeUrl: 'https://play.google.com/store/apps/details?id=com.sumago.beatplan', updatedAt: ago(4, '10:00') },
    { platform: 'IOS', latestVersion: '2.8.0', minSupportedVersion: '2.6.0', forceUpdate: false, updateMessage: 'Update for improved background location reliability.', storeUrl: 'https://apps.apple.com/app/sumago-beatplan/id000000000', updatedAt: ago(6, '10:00') },
  ];
  const releases: AppRelease[] = [
    { id: 'rel_1', platform: 'ANDROID', version: '2.8.1', releasedAt: ago(5, '10:00'), notes: 'Outbox batch-size tuning; mock-location detection on Android 14.', adoptionPct: 71 },
    { id: 'rel_2', platform: 'IOS', version: '2.8.0', releasedAt: ago(12, '10:00'), notes: 'Background location reliability; signature pad improvements.', adoptionPct: 64 },
    { id: 'rel_3', platform: 'ANDROID', version: '2.7.2', releasedAt: ago(40, '10:00'), notes: 'Dynamic form conditional sections; SQLCipher upgrade.', adoptionPct: 18 },
    { id: 'rel_4', platform: 'ANDROID', version: '2.6.3', releasedAt: ago(80, '10:00'), notes: 'Visit radius policy (block / flag).', adoptionPct: 8 },
    { id: 'rel_5', platform: 'ANDROID', version: '2.5.0', releasedAt: ago(140, '10:00'), notes: 'Legacy — below minimum supported version.', adoptionPct: 3 },
  ];
  const banners: MaintenanceBanner[] = [
    { id: 'ban_1', title: 'Scheduled maintenance', message: `Planned database maintenance on ${addDays(today, 3)} from 01:00 to 02:30 IST. Mobile apps keep working offline; sync resumes automatically.`, severity: 'INFO', audience: 'ALL', tenantIds: [], channels: ['WEB', 'MOBILE'], startsAt: ago(1, '09:00'), endsAt: atTime(addDays(today, 3), '02:30'), active: true, dismissible: true, createdBy: 'Anjali Shinde', createdAt: ago(1, '09:00') },
    { id: 'ban_2', title: 'SMS delivery delays', message: 'Some OTP SMS messages were delayed. Resolved.', severity: 'WARNING', audience: 'SELECTED', tenantIds: ['ten_shakti'], channels: ['WEB'], startsAt: ago(9, '08:00'), endsAt: ago(8, '20:00'), active: false, dismissible: true, createdBy: 'Siddharth Rao', createdAt: ago(9, '08:00') },
  ];
  const supportSessions: SupportSession[] = [
    { id: 'sup_1', tenantId: 'ten_medisure', engineerId: 'pu_3', engineerName: 'Siddharth Rao', reason: 'Sync conflict reported on 2 field devices', ticketRef: 'SUP-4512', accessLevel: 'READ_ONLY', durationMinutes: 30, startedAt: ago(0, '10:40'), expiresAt: ago(0, '11:10'), status: 'EXPIRED', orgAdminNotified: true, actionsLogged: 14 },
    { id: 'sup_2', tenantId: 'ten_nova', engineerId: 'pu_3', engineerName: 'Siddharth Rao', reason: 'Investigating report export timeout', ticketRef: 'SUP-4471', accessLevel: 'READ_ONLY', durationMinutes: 30, startedAt: ago(15, '02:00'), expiresAt: ago(15, '02:30'), status: 'EXPIRED', orgAdminNotified: true, actionsLogged: 9 },
    { id: 'sup_3', tenantId: 'ten_shakti', engineerId: 'pu_2', engineerName: 'Anjali Shinde', reason: 'Hierarchy import validation', ticketRef: 'SUP-4390', accessLevel: 'READ_ONLY', durationMinutes: 60, startedAt: ago(22, '15:00'), expiresAt: ago(22, '15:20'), status: 'REVOKED', orgAdminNotified: true, actionsLogged: 3 },
  ];
  const settings: SystemSettings = {
    security: { accessTokenTtlMin: 15, refreshTokenTtlDays: 30, refreshRotation: true, otpLength: 6, otpExpirySec: 300, maxLoginAttempts: 5, passwordMinLength: 10, platformMfaRequired: true },
    retention: { rawGpsDays: 90, routeSummaryMonths: 13, auditLogYears: 7, deletedTenantPurgeDays: 180 },
    defaults: { timezone: 'Asia/Kolkata', currency: 'INR', locale: 'en-IN', trialDays: 14, defaultPlan: 'GROWTH' },
    providers: {
      maps: 'Open decision — Google Maps / Mapbox / Mappls (public OSM tiles unsuitable for production)',
      sms: 'Pluggable adapter — vendor to be selected',
      email: 'Pluggable adapter — vendor to be selected',
      whatsapp: 'Pluggable adapter — vendor to be selected',
      push: 'FCM (Android) + APNs (iOS)',
      storage: 'S3-compatible object storage (pre-signed URLs)',
      backgroundLocationSdk: 'Commercial RN background geolocation SDK — to be licensed before Phase 3',
    },
    alerts: { expiryReminderDays: [30, 15, 7, 1], usageThresholdPct: 80 },
    billableActiveUser: 'Assumption: a user with ≥ 1 successful login or sync in the billing month (to be finalised)',
  };

  return { tenants, plans: structuredClone(PLANS), blueprints: structuredClone(BLUEPRINTS), platformUsers, audit, appVersions, releases, banners, supportSessions, settings };
}
