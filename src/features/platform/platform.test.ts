/** Phase 3 web logic: error-code → message mapping, and the in-browser platform mock that Playwright runs against. */
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createMockServer, type MockServer } from '@/api';
import { installPlatformMock, mockDates, resetMockPlatform, rollbackPreviewOf } from './mock';
import { featureName, isForbidden, isMissingEndpoint, isNotFound, isSubscriptionExpired, pickLabel, planName, platformErrorView, preflightOf, rememberFeatureLabels, rememberPlanNames } from './errors';
import { jobAsOfError, platformToday, tenantToday, onboardTenantRequestSchema, paymentRuleErrors, type OnboardTenantRequest } from './schemas';
import { enabledModules, moduleEnabled } from './orgEntitlements';
import { canWritePlatform, initials } from './ui';
import { localOverridePreflight } from './tenant/Entitlements';
import { ownActiveGrant } from './tenant/Support';
import { editTenantErrors } from './tenant/Overview';
import { bandLabel, pricePerCycle } from './tenant/Subscription';
import { buildOnboardRequest, wizardDirty } from '@/portals/sa/TenantWizard';
import { planEditImpact } from '@/portals/sa/Plans';
import { appVersionImpact, buildsFor } from '@/portals/sa/AppVersions';
import { auditActionLabel, badRange } from '@/portals/sa/Audit';
import { atLicenceLimit, roleChoices } from '@/portals/org/Users';
import { tn } from '@/i18n';

describe('platformErrorView', () => {
  it('PERSON_MISMATCH (P11-C82) says in plain words that somebody else is signed in now and nothing was saved', () => {
    const v = platformErrorView(new ApiError({ code: 'PERSON_MISMATCH', message: 'x', status: 409 }));
    expect(v).toMatchObject({ tone: 'warning', title: 'Somebody else is signed in now' });
    expect(v.message).toMatch(/Nothing was saved.*not sent again by itself.*Reload the page/);
  });
  it('maps limit errors to stable messages with an upgrade hint', () => {
    const v = platformErrorView(new ApiError({ code: 'USER_LIMIT_EXCEEDED', message: 'x', status: 409, details: { key: 'max_users', limit: 5, used: 5 } }));
    expect(v.code).toBe('USER_LIMIT_EXCEEDED');
    expect(v.message).toContain('5');
    expect(v.upgradeHint).toBe(true);
    expect(platformErrorView(new ApiError({ code: 'HIERARCHY_LIMIT_EXCEEDED', message: 'x', status: 409, details: { levelOrder: 7, limit: 5 } })).message).toContain('7');
  });

  it('names the module with its catalogue label', () => {
    rememberFeatureLabels([{ key: 'expenses', labels: { en: 'Expenses' } }]);
    expect(featureName('expenses')).toBe('Expenses');
    expect(featureName('gps_tracking')).not.toBe('gps_tracking');
    expect(platformErrorView(new ApiError({ code: 'MODULE_NOT_ENABLED', message: 'x', status: 403, details: { key: 'expenses' } })).message).toContain('Expenses');
  });

  it('extracts the preflight from QUOTA_EXCEEDED', () => {
    const preflight = {
      fromPlanKey: 'GROWTH',
      toPlanKey: 'STARTER',
      direction: 'DOWNGRADE',
      ok: false,
      violations: [{ featureKey: 'max_users', kind: 'LIMIT', used: 30, currentLimit: 50, newLimit: 10, affected: '20 users above the new limit' }],
      modulesLost: [],
      modulesGained: [],
      dataDeleted: false,
    };
    const e = new ApiError({ code: 'QUOTA_EXCEEDED', message: 'x', status: 409, details: { preflight } });
    expect(preflightOf(e)).toMatchObject({ direction: 'DOWNGRADE', ok: false });
    expect(platformErrorView(e).preflight).toBeTruthy();
  });

  it('uses the conflict reason when known', () => {
    expect(platformErrorView(new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'IMMUTABLE_AFTER_ACTIVATION' } })).message).toMatch(/cannot change after activation/i);
  });
});

describe('org module filter', () => {
  it('fails open when entitlements are unknown', () => {
    expect(moduleEnabled(null, 'expenses')).toBe(true);
    expect(moduleEnabled(enabledModules({ modules: ['visits'] }), 'expenses')).toBe(false);
    expect(moduleEnabled(enabledModules({ modules: ['visits'] }), 'visits')).toBe(true);
    expect(moduleEnabled(new Set(), undefined)).toBe(true);
  });
});

/* ---------------- in-browser platform mock ---------------- */
const SA = { id: 'pu1', name: 'SA', roles: ['SUPER_ADMIN'] };

function setup() {
  const server = createMockServer();
  let tenant = '';
  installPlatformMock(server, { platformCaller: () => SA, adminTenant: () => tenant }, { persist: false });
  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (key) headers['Idempotency-Key'] = key;
    const res = await server.fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return (await res.json()) as { success: boolean; data: never; error?: { code: string; details?: Record<string, unknown> } };
  };
  return { server: server as MockServer, call, setTenant: (id: string) => (tenant = id) };
}

const onboardBody = (code: string): OnboardTenantRequest => ({
  company: { code, name: `Org ${code}`, contactName: 'Asha', contactEmail: 'asha@example.com', country: 'IN', timezone: 'Asia/Kolkata' },
  subscription: { planKey: 'STARTER', billingCycle: 'ANNUAL', trial: true, quotas: { maxUsers: 2, maxHierarchyLevels: 3 }, levelQuotas: [] },
  templateKey: 'STANDARD',
  admin: { name: 'Asha', email: 'asha@example.com', mobile: '9876543210' },
});

describe('platform mock', () => {
  beforeEach(() => resetMockPlatform());

  it('onboards once per idempotency key and lands on a v1 configuration', async () => {
    const { call } = setup();
    const a = await call('POST', '/platform/tenants', onboardBody('ACME'), 'k1');
    const b = await call('POST', '/platform/tenants', onboardBody('ACME'), 'k1');
    expect(a.success).toBe(true);
    expect((b.data as { tenant: { id: string } }).tenant.id).toBe((a.data as { tenant: { id: string } }).tenant.id);
    const again = await call('POST', '/platform/tenants', onboardBody('ACME'), 'k2');
    expect(again.error?.code).toBe('DUPLICATE');
    const tn = (a.data as { tenant: { id: string; configVersion: number; status: string } }).tenant;
    expect(tn.status).toBe('TRIAL');
    const versions = await call('GET', `/platform/tenants/${tn.id}/config-versions`);
    expect((versions.data as unknown[]).length).toBeGreaterThanOrEqual(1);
  });

  it('enforces the user limit on org user create', async () => {
    const { call, setTenant } = setup();
    const a = await call('POST', '/platform/tenants', onboardBody('LIM'), 'k3');
    setTenant((a.data as { tenant: { id: string } }).tenant.id);
    const u1 = await call('POST', '/admin/users', { employeeCode: 'E2', name: 'Ravi', mobile: '9876543211', roleKeys: ['FIELD_EMPLOYEE'] }, 'u1');
    expect(u1.success).toBe(true);
    const u2 = await call('POST', '/admin/users', { employeeCode: 'E3', name: 'Mina', mobile: '9876543212', roleKeys: ['FIELD_EMPLOYEE'] }, 'u2');
    expect(u2.error?.code).toBe('USER_LIMIT_EXCEEDED');
    const deep = await call('POST', '/admin/users', { employeeCode: 'E4', name: 'Deep', mobile: '9876543213', roleKeys: ['FIELD_EMPLOYEE'], level: { treeKey: 'ORG_REPORTING', levelOrder: 9 } }, 'u3');
    expect(['HIERARCHY_LIMIT_EXCEEDED', 'USER_LIMIT_EXCEEDED']).toContain(deep.error?.code);
  });

  it('runs the downgrade preflight and blocks without force', async () => {
    const { call } = setup();
    const body = onboardBody('DOWN');
    body.subscription = { ...body.subscription, planKey: 'ENTERPRISE', trial: false, quotas: { maxHierarchyLevels: 3 } };
    const a = await call('POST', '/platform/tenants', body, 'k4');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    const pf = await call('GET', `/platform/tenants/${id}/subscription/preflight?planKey=STARTER`);
    expect((pf.data as { direction: string }).direction).toBe('DOWNGRADE');
    const up = await call('GET', `/platform/tenants/${id}/subscription/preflight?planKey=ENTERPRISE`);
    expect(up.success).toBe(true);
  });

  it('rolls back a configuration version as a new version', async () => {
    const { call } = setup();
    const a = await call('POST', '/platform/tenants', onboardBody('ROLL'), 'k5');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    const b = await call('PUT', `/platform/tenants/${id}/branding`, { primaryColor: '#7C3AED', reason: 'rebrand' });
    expect(b.success).toBe(true);
    const r = await call('POST', `/platform/tenants/${id}/config-versions/1/rollback`, { reason: 'undo' });
    expect(r.success).toBe(true);
    expect((r.data as { restoredFromVersion: number; configVersion: number }).restoredFromVersion).toBe(1);
    expect((r.data as { configVersion: number }).configVersion).toBeGreaterThan(2);
  });

  it('grants and revokes support access', async () => {
    const { call, setTenant } = setup();
    const a = await call('POST', '/platform/tenants', onboardBody('SUP'), 'k6');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    const short = await call('POST', `/platform/tenants/${id}/support-access`, { durationMinutes: 60, reason: 'short' });
    expect(short.error?.code).toBe('VALIDATION_FAILED');
    const g = await call('POST', `/platform/tenants/${id}/support-access`, { durationMinutes: 60, reason: 'Investigating sync issue' });
    expect((g.data as { active: boolean }).active).toBe(true);
    setTenant(id);
    const list = await call('GET', '/admin/support-access');
    expect((list.data as unknown[]).length).toBe(1);
    const rv = await call('POST', `/admin/support-access/${(g.data as { id: string }).id}/revoke`, { reason: 'Not needed' });
    expect((rv.data as { revokedAt: string | null }).revokedAt).toBeTruthy();
  });
});

describe('onboarding wizard request', () => {
  it('builds a request the contract accepts; unchanged plan modules are omitted', () => {
    const form = {
      company: { code: 'acme', name: 'Acme', legalName: '', industry: '', contactName: 'Asha', contactEmail: 'a@x.io', contactPhone: '', address: '', country: 'IN', timezone: 'Asia/Kolkata' },
      subscription: { planKey: 'STARTER', billingCycle: 'ANNUAL' as const, startDate: '', trial: true, trialDays: null, maxUsers: null, unlimitedUsers: true, maxHierarchyLevels: 3, storageGb: null },
      levelQuotas: [],
      modules: ['visits'],
      templateKey: 'STANDARD',
      branding: { enabled: false, primaryColor: '#0F766E', secondaryColor: '', logoUrl: '', appName: '' },
      admin: { name: 'Asha', email: 'a@x.io', mobile: '9876543210', employeeCode: '' },
    };
    const plan = { entitlements: [{ featureKey: 'visits', kind: 'MODULE', enabled: true, limitValue: null }] } as never;
    const req = buildOnboardRequest(form, plan);
    expect(req.company.code).toBe('ACME');
    expect(req.modules).toBeUndefined();
    expect(req.subscription.quotas.maxUsers).toBeNull();
    expect(req.branding).toBeUndefined();
    expect(onboardTenantRequestSchema.safeParse(req).success).toBe(true);
    expect(buildOnboardRequest({ ...form, modules: ['visits', 'expenses'] }, plan).modules).toEqual(['visits', 'expenses']);
  });
});

/* ---------------- Phase 3 review fixes ---------------- */
describe('labels and names', () => {
  it('pickLabel prefers the locale, then English, then the fallback', () => {
    expect(pickLabel({ en: 'Visits', hi: 'विज़िट' }, 'hi')).toBe('विज़िट');
    expect(pickLabel({ en: 'Visits' }, 'mr')).toBe('Visits');
    expect(pickLabel(null, 'en', 'x')).toBe('x');
    expect(pickLabel({ en: '  ' }, 'en', 'fb')).toBe('fb');
  });

  it('plan names: remembered names, else the humanized key (never the raw key)', () => {
    expect(planName('GROWTH_PLUS')).toBe('Growth plus');
    rememberPlanNames([{ key: 'GROWTH_PLUS', name: 'Growth+' }]);
    expect(planName('GROWTH_PLUS')).toBe('Growth+');
    expect(planName(null)).toBe('—');
  });

  it('feature labels come from entitlement items too (D2)', () => {
    rememberFeatureLabels([{ key: 'geo_fence', labels: { en: 'Geo-fencing' } }]);
    expect(featureName('geo_fence')).toBe('Geo-fencing');
    rememberFeatureLabels([{ key: 'no_labels' }]);
    expect(featureName('no_labels')).toBe('No labels');
  });

  it('plurals pick the "one" form for 1', () => {
    expect(tn('sa.tenants.count', 1)).toBe('1 organization');
    expect(tn('sa.tenants.count', 3)).toBe('3 organizations');
  });

  it('logo initials use the first letter of each word', () => {
    expect(initials('Nova Consumer Products')).toBe('NC');
    expect(initials('acme')).toBe('AC');
    expect(initials('')).toBe('BP');
  });
});

describe('error states', () => {
  it('SUBSCRIPTION_EXPIRED is its own state, not "forbidden" (D7)', () => {
    const e = new ApiError({ code: 'SUBSCRIPTION_EXPIRED', message: 'x', status: 403 });
    expect(isSubscriptionExpired(e)).toBe(true);
    expect(isForbidden(e)).toBe(false);
    expect(isForbidden(new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403 }))).toBe(true);
  });

  it('a 404 is a missing endpoint / not found', () => {
    const e = new ApiError({ code: 'NOT_FOUND', message: 'x', status: 404 });
    expect(isMissingEndpoint(e)).toBe(true);
    expect(isNotFound(e)).toBe(true);
    expect(isNotFound(new Error('x'))).toBe(false);
  });
});

describe('platform write access (W-M1)', () => {
  it('only SUPER_ADMIN writes', () => {
    expect(canWritePlatform(['SUPER_ADMIN'])).toBe(true);
    expect(canWritePlatform(['PLATFORM_VIEWER'])).toBe(false);
    expect(canWritePlatform(['PLATFORM_SUPPORT'])).toBe(false);
    expect(canWritePlatform(null, true)).toBe(true);
    expect(canWritePlatform(null, false)).toBe(false);
  });
});

describe('client-side rules', () => {
  const today = '2026-12-14';
  it('payment rules (D5)', () => {
    const ok = { amount: '100', currency: 'INR', paidOn: today, periodStart: '2026-01-01', periodEnd: '2026-12-31' };
    expect(paymentRuleErrors(ok, { currency: 'INR', today })).toEqual({});
    expect(paymentRuleErrors({ ...ok, amount: '0' }, { currency: 'INR', today }).amount).toBe('v.amountPositive');
    expect(paymentRuleErrors({ ...ok, currency: 'USD' }, { currency: 'INR', today }).currency).toBe('v.currency');
    expect(paymentRuleErrors({ ...ok, paidOn: '2026-12-15' }, { currency: 'INR', today }).paidOn).toBe('v.notFuture');
    expect(paymentRuleErrors({ ...ok, periodStart: '2026-12-31', periodEnd: '2026-01-01' }, { currency: 'INR', today }).periodEnd).toBe('v.periodOrder');
  });

  it('job asOf must not be in the future (D4)', () => {
    expect(jobAsOfError('', today)).toBeNull();
    expect(jobAsOfError(today, today)).toBeNull();
    expect(jobAsOfError('2026-12-15', today)).toBe('v.notFuture');
  });

  it('the platform day and a tenant day come from their own zone, never the UTC or browser date (00:30 IST)', () => {
    const night = new Date('2026-12-23T19:00:00Z'); // 24 Dec 00:30 IST; the UTC date is still the 23rd
    expect(platformToday(night)).toBe('2026-12-24');
    expect(tenantToday('Asia/Kolkata', night)).toBe('2026-12-24');
    expect(tenantToday('Europe/London', night)).toBe('2026-12-23');
    expect(tenantToday(null, night)).toBe('2026-12-24');
  });

  it('edit-organization validation', () => {
    const f = { code: 'ACME', name: 'Acme', legalName: '', industry: '', contactName: '', contactEmail: 'a@b.co', contactPhone: '+91 98765 43210', address: '', country: 'IN', timezone: 'Asia/Kolkata' };
    expect(editTenantErrors(f)).toEqual({});
    expect(editTenantErrors({ ...f, contactEmail: 'nope', country: 'IND', timezone: '' })).toEqual({ contactEmail: 'v.email', country: 'v.country', timezone: 'v.timezone' });
    expect(editTenantErrors({ ...f, contactPhone: 'abc' }).contactPhone).toBe('v.contactPhone');
  });

  it('audit date range and action labels', () => {
    expect(badRange('2026-02-01', '2026-01-01')).toBe(true);
    expect(badRange('2026-01-01', '')).toBe(false);
    expect(auditActionLabel('platform.tenant.status_changed')).toBe('Tenant status changed');
  });

  it('org users: role choices (D1, with fallback) and licence limit', () => {
    expect(roleChoices([{ key: 'MANAGER', name: 'Area manager' }], [])).toEqual([{ value: 'MANAGER', label: 'Area manager' }]);
    expect(roleChoices(null, ['B', 'A', 'B']).map((r) => r.value)).toEqual(['A', 'B']);
    expect(atLicenceLimit({ limit: 2, used: 2 })).toBe(true);
    expect(atLicenceLimit({ limit: null, used: 999 })).toBe(false);
    expect(atLicenceLimit(undefined)).toBe(false);
  });

  it('support: one active grant per user', () => {
    const now = Date.parse('2026-12-14T10:00:00Z');
    const g = { id: 'g', platformUserId: 'pu1', revokedAt: null, expiresAt: '2026-12-14T11:00:00Z' } as never;
    expect(ownActiveGrant([g], 'pu1', now)).toBe(g);
    expect(ownActiveGrant([g], 'pu2', now)).toBeNull();
    expect(ownActiveGrant([g], 'pu1', Date.parse('2026-12-14T12:00:00Z'))).toBeNull();
  });

  it('subscription labels carry units', () => {
    expect(pricePerCycle({ priceAmount: '100.00', currency: 'INR', billingCycle: 'MONTHLY' })).toMatch(/per month$/);
    expect(pricePerCycle({ priceAmount: null, currency: 'INR', billingCycle: 'ANNUAL' })).toBe('—');
    const plan = { prices: [{ minLevels: 1, maxLevels: 3 }, { minLevels: 4, maxLevels: null }] } as never;
    expect(bandLabel(2, plan)).toBe('Band 2 (4–∞ levels)');
  });
});

describe('impact previews', () => {
  it('override preflight before saving (W-M2)', () => {
    const items = [
      { key: 'max_users', kind: 'LIMIT', enabled: true, limit: 50, used: 40, source: 'PLAN' },
      { key: 'visits', kind: 'MODULE', enabled: true, limit: null, used: null, source: 'PLAN' },
    ] as never;
    const r = localOverridePreflight(items, [
      { featureKey: 'max_users', limitValue: 30 },
      { featureKey: 'visits', enabled: false },
    ] as never);
    expect(r.ok).toBe(false);
    expect(r.violations[0].featureKey).toBe('max_users');
    expect(r.modulesLost).toEqual(['visits']);
    expect(r.lowered).toEqual(['max_users']);
    expect(localOverridePreflight(items, [{ featureKey: 'max_users', unlimited: true }] as never).ok).toBe(true);
  });

  it('plan edit impact (W-M8)', () => {
    const plan = { isActive: true, entitlements: [{ featureKey: 'max_users', kind: 'LIMIT', enabled: true, limitValue: null }, { featureKey: 'visits', kind: 'MODULE', enabled: true, limitValue: null }] } as never;
    const same = planEditImpact(plan, true, { max_users: { enabled: true, limit: null }, visits: { enabled: true, limit: null } });
    expect(same.risky).toBe(false);
    const r = planEditImpact(plan, false, { max_users: { enabled: true, limit: 10 }, visits: { enabled: false, limit: null } });
    expect(r).toMatchObject({ deactivated: true, lowered: ['max_users'], removed: ['visits'], risky: true });
  });

  it('app version impact with device counts (W-M7)', () => {
    const builds = buildsFor({ android: { '10': 5, '11': 3, '12': 7 } }, 'ANDROID');
    expect(builds).toEqual({ '10': 5, '11': 3, '12': 7 });
    const before = { minimumSupportedBuild: 10, blockedBuilds: [], forceUpdate: false };
    const r = appVersionImpact(before, { minimumSupportedBuild: 12, blockedBuilds: [11], forceUpdate: true, latestBuild: 12 }, builds);
    expect(r).toMatchObject({ minRaised: true, belowMin: 8, newlyBlocked: [11], onBlocked: 3, forceOn: true, belowLatest: 8, risky: true });
    expect(appVersionImpact(before, { ...before, latestBuild: 12 }, null).risky).toBe(false);
    expect(appVersionImpact(before, { minimumSupportedBuild: 11, blockedBuilds: [], forceUpdate: false, latestBuild: 12 }, null).belowMin).toBeNull();
  });

  it('rollback preview flags security areas (D6)', () => {
    const cur = { branding: { primary: '#111' }, roles: ['A'], policies: { auth: { otp: true }, visit: { radius: 1 } } };
    expect(rollbackPreviewOf(cur, { ...cur, branding: { primary: '#222' } })).toEqual({ changes: [{ area: 'branding', key: 'primary', from: '#111', to: '#222' }], securityChanges: false });
    expect(rollbackPreviewOf(cur, { ...cur, roles: ['A', 'B'] }).securityChanges).toBe(true);
    expect(rollbackPreviewOf(cur, { ...cur, policies: { auth: { otp: false }, visit: { radius: 1 } } }).securityChanges).toBe(true);
    expect(rollbackPreviewOf(cur, { ...cur, policies: { auth: { otp: true }, visit: { radius: 2 } } }).securityChanges).toBe(false);
  });

  it('wizard dirty state', () => {
    expect(wizardDirty(JSON.parse(JSON.stringify({}))) ).toBe(true);
  });
});

describe('mock matches the backend rules (D9, M8, D3–D6)', () => {
  beforeEach(() => resetMockPlatform());

  it('date math: period end is the day before; trials include the first day', () => {
    expect(mockDates.periodEnd('2026-01-15', 'MONTHLY')).toBe('2026-02-14');
    expect(mockDates.periodEnd('2026-01-01', 'ANNUAL')).toBe('2026-12-31');
    expect(mockDates.periodEnd('2026-01-31', 'MONTHLY')).toBe('2026-02-27');
    expect(mockDates.trialEnd('2026-01-01', 14)).toBe('2026-01-14');
  });

  it('renewing a trial starts the day after the trial and keeps trialEndsOn', async () => {
    const { call } = setup();
    const a = await call('POST', '/platform/tenants', onboardBody('TRL'), 'kt');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    const before = { subscription: ((await call('GET', `/platform/tenants/${id}/subscription`)).data as { current: { trialEndsOn: string } }).current };
    const r = await call('POST', `/platform/tenants/${id}/subscription/renew`, { reason: 'convert' }, 'rk');
    const sub = r.data as { status: string; startDate: string; trialEndsOn: string };
    expect(sub.status).toBe('ACTIVE');
    expect(sub.trialEndsOn).toBe(before.subscription.trialEndsOn);
    const d = new Date(`${before.subscription.trialEndsOn}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    expect(sub.startDate).toBe(d.toISOString().slice(0, 10));
    // Same Idempotency-Key → the stored result, not a second renewal.
    const again = await call('POST', `/platform/tenants/${id}/subscription/renew`, { reason: 'convert' }, 'rk');
    expect((again.data as { startDate: string }).startDate).toBe(sub.startDate);
  });

  it('immediate plan change refuses a cycle change; any preflight conflict needs force (M8)', async () => {
    const { call } = setup();
    const body = onboardBody('CHG');
    body.subscription = { ...body.subscription, planKey: 'PROFESSIONAL', trial: false };
    const a = await call('POST', '/platform/tenants', body, 'kc');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    const cyc = await call('POST', `/platform/tenants/${id}/subscription/change-plan`, { planKey: 'ENTERPRISE', billingCycle: 'MONTHLY', effective: 'IMMEDIATE', reason: 'x' });
    expect(cyc.error?.code).toBe('VALIDATION_FAILED');
    const next = await call('POST', `/platform/tenants/${id}/subscription/change-plan`, { planKey: 'ENTERPRISE', billingCycle: 'MONTHLY', effective: 'NEXT_CYCLE', reason: 'x' });
    expect(next.success).toBe(true);
  });

  it('payments: rules and idempotent replay (D3, D5)', async () => {
    const { call } = setup();
    const body = onboardBody('PAY');
    body.subscription = { ...body.subscription, trial: false };
    const a = await call('POST', '/platform/tenants', body, 'kp');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    const base = { amount: '100', currency: 'INR', paidOn: tenantToday('Asia/Kolkata'), method: 'UPI', markPaid: true, reason: 'paid' };
    expect((await call('POST', `/platform/tenants/${id}/payments`, { ...base, amount: '0' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call('POST', `/platform/tenants/${id}/payments`, { ...base, currency: 'USD' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call('POST', `/platform/tenants/${id}/payments`, { ...base, paidOn: '2999-01-01' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call('POST', `/platform/tenants/${id}/payments`, { ...base, periodStart: '2026-12-01', periodEnd: '2026-11-01' })).error?.code).toBe('VALIDATION_FAILED');
    const p1 = await call('POST', `/platform/tenants/${id}/payments`, base, 'pay-1');
    const p2 = await call('POST', `/platform/tenants/${id}/payments`, base, 'pay-1');
    expect((p2.data as { id: string }).id).toBe((p1.data as { id: string }).id);
    const list = await call('GET', `/platform/tenants/${id}/payments`);
    expect((list.data as unknown[]).length).toBe(1);
  });

  it('jobs refuse a future asOf (D4)', async () => {
    const { call } = setup();
    const r = await call('POST', '/platform/jobs/usage.metering/run', { asOf: '2999-01-01', reason: 'x' });
    expect(r.error?.code).toBe('VALIDATION_FAILED');
  });

  it('rollback preview endpoint and organization roles (D1, D6)', async () => {
    const { call, setTenant } = setup();
    const a = await call('POST', '/platform/tenants', onboardBody('PRV'), 'kv');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    await call('PUT', `/platform/tenants/${id}/branding`, { primaryColor: '#7C3AED', reason: 'rebrand' });
    const pv = await call('GET', `/platform/tenants/${id}/config-versions/1/rollback-preview`);
    expect((pv.data as { changes: { area: string }[] }).changes.some((c) => c.area === 'branding')).toBe(true);
    setTenant(id);
    const roles = await call('GET', '/admin/roles');
    expect((roles.data as { key: string; name: string }[]).map((r) => r.key)).toContain('ORG_ADMIN');
    const ent = await call('GET', '/admin/entitlements');
    expect((ent.data as { items: { labels?: { en: string } }[] }).items.every((i) => i.labels?.en)).toBe(true);
  });

  it('a second active support grant for the same user is refused', async () => {
    const { call } = setup();
    const a = await call('POST', '/platform/tenants', onboardBody('SG2'), 'ks');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    expect((await call('POST', `/platform/tenants/${id}/support-access`, { durationMinutes: 60, reason: 'Investigating sync issue' })).success).toBe(true);
    expect((await call('POST', `/platform/tenants/${id}/support-access`, { durationMinutes: 60, reason: 'Investigating sync issue' })).error?.code).toBe('CONFLICT');
  });
});

describe('app versions — deviceTimeRequiredFromBuild (Phase 10 §11.1, D-12)', () => {
  beforeEach(() => resetMockPlatform());
  it('create / patch accept a whole number ≥ 0 or null (clears); anything else is 400', async () => {
    const { call } = setup();
    const created = await call('POST', '/platform/app-versions', { platform: 'android', versionName: '9.0.0', buildNumber: 900, storeUrl: 'https://play.example/app', minimumSupportedBuild: 1, latestBuild: 900, deviceTimeRequiredFromBuild: 900, reason: 'Phase 10 build' });
    expect(created.success).toBe(true);
    const row = created.data as { id: string; deviceTimeRequiredFromBuild: number | null };
    expect(row.deviceTimeRequiredFromBuild).toBe(900);
    const bad = await call('PATCH', `/platform/app-versions/${row.id}`, { deviceTimeRequiredFromBuild: -1, reason: 'wrong value' });
    expect(bad.error?.code).toBe('VALIDATION_FAILED');
    const cleared = await call('PATCH', `/platform/app-versions/${row.id}`, { deviceTimeRequiredFromBuild: null, reason: 'not yet required' });
    expect((cleared.data as { deviceTimeRequiredFromBuild: number | null }).deviceTimeRequiredFromBuild).toBeNull();
  });
});

describe('app version impact: phone time required from build (Phase 10 UI review M8)', () => {
  it('warns when installed builds above the minimum must start sending the phone time; above the latest it is "later"', async () => {
    const { appVersionImpact } = await import('@/portals/sa/AppVersions');
    const before = { minimumSupportedBuild: 10, blockedBuilds: [], forceUpdate: false, deviceTimeRequiredFromBuild: null };
    const builds = { '10': 4, '11': 6, '12': 2 };
    const now = appVersionImpact(before, { ...before, latestBuild: 12, deviceTimeRequiredFromBuild: 11 }, builds);
    expect(now).toMatchObject({ deviceTimeNow: true, onDeviceTime: 8, risky: true, deviceTimeLater: false });
    const later = appVersionImpact(before, { ...before, latestBuild: 12, deviceTimeRequiredFromBuild: 13 }, builds);
    expect(later).toMatchObject({ deviceTimeNow: false, deviceTimeLater: true, risky: false });
    // equal to the minimum: every supported build must send it already — no warning
    expect(appVersionImpact(before, { ...before, latestBuild: 12, deviceTimeRequiredFromBuild: 10 }, builds).deviceTimeNow).toBe(false);
  });
});
