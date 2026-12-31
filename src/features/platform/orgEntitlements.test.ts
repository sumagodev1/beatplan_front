/**
 * Fail-safe module gating (review: a malformed GET /admin/entitlements answer must never show a module as on): the
 * last good answer of the organization is kept; without one no module counts as on, and the error is kept for the
 * shell to say so and retry.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createHttpClient, createMockServer } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { authzOf, installRbacMock, mockRequirePermission } from '@/features/rbac/mock';
import { usePlatform } from '@/store/platform';
import { getWs } from '@/store/workspaces';
import { orgAdminApi } from './api';
import { installPlatformMock } from './mock';
import { tenantEntitlementsSchema, type TenantEntitlements } from './schemas';
import { loadOrgEntitlements, moduleEnabled, useOrgEntitlements } from './orgEntitlements';

const GOOD = { modules: ['visits', 'tasks'], subscriptionActive: true } as unknown as TenantEntitlements;

/** The error the HTTP client gives for an answer that does not pass the schema. */
async function schemaError(body: unknown): Promise<unknown> {
  const server = createMockServer();
  server.on('GET', '/admin/entitlements', () => body);
  const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0 });
  return client.get('/admin/entitlements', { schema: tenantEntitlementsSchema }).then(
    () => null,
    (e: unknown) => e,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
  useOrgEntitlements.setState({ tenantKey: '', modules: null, data: null, error: null });
});

describe('org entitlements fail safe', () => {
  it('a malformed answer is an error from the client (not a partial object)', async () => {
    const e = await schemaError({ modules: 'visits', subscriptionActive: 'yes' });
    expect(e).toBeInstanceOf(ApiError);
  });

  it('first load malformed → no module is on, the error is kept', async () => {
    const bad = await schemaError({ nonsense: true });
    vi.spyOn(orgAdminApi, 'entitlements').mockRejectedValue(bad);
    await loadOrgEntitlements('ten_a');
    const s = useOrgEntitlements.getState();
    expect([s.tenantKey, s.data, s.error]).toEqual(['ten_a', null, bad]);
    expect(moduleEnabled(s.modules, 'visits')).toBe(false);
    expect(moduleEnabled(s.modules, undefined)).toBe(true); // items without a module stay
  });

  it('a malformed answer after a good one keeps the last good modules', async () => {
    const spy = vi.spyOn(orgAdminApi, 'entitlements').mockResolvedValue(GOOD);
    await loadOrgEntitlements('ten_b');
    expect(moduleEnabled(useOrgEntitlements.getState().modules, 'expenses')).toBe(false);
    spy.mockRejectedValue(await schemaError({ nonsense: true }));
    await loadOrgEntitlements('ten_b');
    const s = useOrgEntitlements.getState();
    expect(s.data).toBe(GOOD);
    expect(s.error).not.toBeNull();
    expect(moduleEnabled(s.modules, 'visits')).toBe(true);
    expect(moduleEnabled(s.modules, 'expenses')).toBe(false);
    // and a good answer clears the error
    spy.mockResolvedValue(GOOD);
    await loadOrgEntitlements('ten_b');
    expect(useOrgEntitlements.getState().error).toBeNull();
  });

  it('a person who may not read the subscription is no failure: nothing is closed, nothing is reported', async () => {
    const spy = vi.spyOn(orgAdminApi, 'entitlements').mockRejectedValue(new ApiError({ code: 'FORBIDDEN', status: 403, message: 'No access', details: { permission: 'org.profile.view' }, retryable: false }));
    await loadOrgEntitlements('ten_e');
    const s = useOrgEntitlements.getState();
    expect([s.tenantKey, s.modules, s.data, s.error]).toEqual(['ten_e', null, null, null]);
    expect(moduleEnabled(s.modules, 'visits')).toBe(true);
    // any other refusal still closes the module pages
    spy.mockRejectedValue(new ApiError({ code: 'INTERNAL_ERROR', status: 500, message: 'x', retryable: false }));
    await loadOrgEntitlements('ten_f');
    expect(moduleEnabled(useOrgEntitlements.getState().modules, 'visits')).toBe(false);
  });

  it('the last good answer of another organization is never reused', async () => {
    const spy = vi.spyOn(orgAdminApi, 'entitlements').mockResolvedValue(GOOD);
    await loadOrgEntitlements('ten_c');
    spy.mockRejectedValue(new Error('offline'));
    await loadOrgEntitlements('ten_d');
    const s = useOrgEntitlements.getState();
    expect([s.tenantKey, s.data]).toEqual(['ten_d', null]);
    expect(moduleEnabled(s.modules, 'visits')).toBe(false);
  });
});

describe('the mock answers GET /admin/entitlements like the server', () => {
  it('403 FORBIDDEN org.profile.view for a person without it, the plan for the Org Admin', async () => {
    usePlatform.setState(seedPlatform('SAMPLE'));
    const server = createMockServer();
    const caller = { tenantId: 'ten_nova', userId: '' };
    const auth = { tenantCaller: () => ({ ...caller, viaToken: false }) };
    installRbacMock(server, auth, { persist: false });
    installPlatformMock(server, { platformCaller: () => null, adminTenant: () => caller.tenantId, requirePermission: (req, key) => mockRequirePermission(auth, req, key) }, { persist: false });
    const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
    const read = () => client.get('/admin/entitlements', { schema: tenantEntitlementsSchema });
    const people = getWs('ten_nova').employees;
    caller.userId = people.find((e) => e.roleIds.includes('role_org_admin'))!.id;
    expect((await read()).data.modules.length).toBeGreaterThan(0);
    caller.userId = people.find((e) => !authzOf('ten_nova', e.id).permissions.includes('org.profile.view'))!.id;
    await expect(read()).rejects.toMatchObject({ code: 'FORBIDDEN', details: { permission: 'org.profile.view' } });
  });
});

describe('storage wording (§11.9.8: `used` of storage_gb is whole GB rounded up)', () => {
  it('exact figure when the screen has it; otherwise the rounded figure said as "up to"', async () => {
    const { fmtGb, usedOfLimit } = await import('./ui');
    expect(fmtGb(0)).toBe('0 GB');
    expect(fmtGb(0.0000047)).toBe('less than 0.01 GB');
    expect(fmtGb(2.3456)).toBe('2.35 GB');
    expect(usedOfLimit('storage_gb', 1, 10, 0.0000047)).toBe('less than 0.01 GB of 10 GB used');
    expect(usedOfLimit('storage_gb', 1, 10)).toBe('up to 1 GB of 10 GB used');
    expect(usedOfLimit('storage_gb', 1, null)).toBe('up to 1 GB used (no limit)');
    expect(usedOfLimit('max_users', 4, 10)).toBe('4 of 10 used');
  });
});
