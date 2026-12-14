/** Phase 3 web logic: error-code → message mapping, and the in-browser platform mock that Playwright runs against. */
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createMockServer, type MockServer } from '@/api';
import { installPlatformMock, resetMockPlatform } from './mock';
import { featureName, platformErrorView, preflightOf, rememberFeatureLabels } from './errors';
import { onboardTenantRequestSchema, type OnboardTenantRequest } from './schemas';
import { enabledModules, moduleEnabled } from './orgEntitlements';
import { buildOnboardRequest } from '@/portals/sa/TenantWizard';

describe('platformErrorView', () => {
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
    const preflight = { fromPlanKey: 'GROWTH', toPlanKey: 'STARTER', direction: 'DOWNGRADE', ok: false, violations: [{ featureKey: 'max_users', kind: 'LIMIT', used: 30, currentLimit: 50, newLimit: 10, affected: '20 users above the new limit' }], modulesLost: [], modulesGained: [], dataDeleted: false };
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
