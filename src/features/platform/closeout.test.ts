/** Phase 3 close-out (PHASE3_CLOSEOUT_CONTRACT E1–E9): screen rules, error mapping, CSV download and the in-browser mock. */
import { beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createHttpClient, createMockServer, filenameFromDisposition } from '@/api';
import type { DownloadResult } from '@/api/http';
import { usePlatform } from '@/store/platform';
import { DEFAULT_SETTINGS, installPlatformMock, maskEmail, maskMobile, resetMockPlatform, toCsv } from './mock';
import { detailReason, platformErrorView } from './errors';
import { fromDraft, platformUserChangeBlock, settingErrors, toDraft, utilizationOf } from './rules';
import { parseIntList, platformSettingsSchema, platformUserCreateResponseSchema, usageReportSchema, type OnboardTenantRequest } from './schemas';

describe('close-out rules', () => {
  const sa = { id: 'a', roles: ['SUPER_ADMIN'], status: 'ACTIVE' as const };
  it('explains SELF before the server refuses it', () => {
    expect(platformUserChangeBlock(sa, { status: 'DISABLED' }, { meId: 'a', activeSuperAdmins: 3 })).toBe('SELF');
    expect(platformUserChangeBlock(sa, { roles: ['PLATFORM_VIEWER'] }, { meId: 'a', activeSuperAdmins: 3 })).toBe('SELF');
    expect(platformUserChangeBlock(sa, { roles: ['SUPER_ADMIN', 'PLATFORM_VIEWER'] }, { meId: 'a', activeSuperAdmins: 1 })).toBeNull();
    // The only active Super Admin changing themselves: LAST_SUPER_ADMIN comes first (server order).
    expect(platformUserChangeBlock(sa, { status: 'DISABLED' }, { meId: 'a', activeSuperAdmins: 1 })).toBe('LAST_SUPER_ADMIN');
  });
  it('explains LAST_SUPER_ADMIN for another user', () => {
    expect(platformUserChangeBlock(sa, { status: 'DISABLED' }, { meId: 'b', activeSuperAdmins: 1 })).toBe('LAST_SUPER_ADMIN');
    expect(platformUserChangeBlock(sa, { status: 'DISABLED' }, { meId: 'b', activeSuperAdmins: 2 })).toBeNull();
    expect(platformUserChangeBlock({ ...sa, roles: ['PLATFORM_VIEWER'] }, { status: 'DISABLED' }, { meId: 'b', activeSuperAdmins: 1 })).toBeNull();
  });
  it('validates settings drafts with the server ranges', () => {
    const d = toDraft('billing.policy', DEFAULT_SETTINGS['billing.policy']);
    expect(d.reminderDays).toBe('30, 15, 7, 1');
    expect(settingErrors('billing.policy', d)).toEqual({});
    expect(settingErrors('billing.policy', { ...d, graceDays: '91' }).graceDays).toBe('Between 0 and 90.');
    expect(settingErrors('billing.policy', { ...d, reminderDays: '7, 7' }).reminderDays).toBe('Each value only once.');
    expect(settingErrors('billing.policy', { ...d, reminderDays: 'abc' }).reminderDays).toBeTruthy();
    expect(settingErrors('quota.alerts', { thresholdsPct: '' }).thresholdsPct).toBe('Enter between 1 and 10 values.');
    expect(settingErrors('platform.security', { passwordMinLength: '4', lockoutThreshold: '5', lockoutMinutes: '15', sessionIdleMinutes: '30' }).passwordMinLength).toBe('Between 8 and 128.');
    expect(fromDraft('quota.alerts', { thresholdsPct: '75, 95' })).toEqual({ thresholdsPct: [75, 95] });
    expect(parseIntList('1;2 ,3')).toEqual([1, 2, 3]);
  });
  it('computes licence utilization (unlimited = null)', () => {
    expect(utilizationOf({ utilizationPct: 42, activeUsers: 1, maxUsers: 2 })).toBe(42);
    expect(utilizationOf({ utilizationPct: null, activeUsers: 5, maxUsers: 10 })).toBe(50);
    expect(utilizationOf({ utilizationPct: null, activeUsers: 5, maxUsers: null })).toBeNull();
  });
});

describe('close-out error mapping', () => {
  it('explains LAST_SUPER_ADMIN and SELF', () => {
    expect(platformErrorView(new ApiError({ code: 'INVALID_TRANSITION', message: 'x', status: 409, details: { reason: 'LAST_SUPER_ADMIN' } })).message).toMatch(/last active Super Admin/);
    expect(platformErrorView(new ApiError({ code: 'INVALID_TRANSITION', message: 'x', status: 409, details: { reason: 'SELF' } })).message).toMatch(/your own/);
    expect(platformErrorView(new ApiError({ code: 'INVALID_TRANSITION', message: 'x', status: 409 })).message).toMatch(/not allowed from the current status/);
  });
  it('explains the export row cap', () => {
    const v = platformErrorView(new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: { reason: 'TOO_MANY_ROWS' } }));
    expect(v.title).toBe('Too many rows to export');
    expect(v.message).toContain('10,000');
    expect(detailReason([{ path: 'q', message: 'm', reason: 'TOO_MANY_ROWS' }])).toBe('TOO_MANY_ROWS');
  });
  it('explains a settings version conflict', () => {
    expect(platformErrorView(new ApiError({ code: 'CONFLICT', message: 'x', status: 409, details: { reason: 'VERSION_CONFLICT' } })).message).toMatch(/newer version/);
  });
});

describe('CSV helpers', () => {
  it('writes UTF-8 with BOM, quotes and formula guards', () => {
    const csv = toCsv(['a', 'b'], [{ a: 'x,y', b: '=SUM(A1)' }]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"x,y"');
    expect(csv).toContain(`"'=SUM(A1)"`);
  });
  it('reads the file name from Content-Disposition', () => {
    expect(filenameFromDisposition('attachment; filename="usage-2026-12-14.csv"')).toBe('usage-2026-12-14.csv');
    expect(filenameFromDisposition("attachment; filename*=UTF-8''audit%20log.csv")).toBe('audit log.csv');
    expect(filenameFromDisposition(null)).toBeNull();
  });
  it('masks contact data', () => {
    expect(maskMobile('9876543210')).toBe('••••••3210');
    expect(maskEmail('asha@example.com')).toBe('a•••@example.com');
  });
});

/* ---------------- mock (contract-shaped) ---------------- */
let caller: { id: string; name: string; roles: string[] } | null = { id: 'pu_1', name: 'SA', roles: ['SUPER_ADMIN'] };
const revoked: string[] = [];
function setup() {
  const server = createMockServer();
  let tenant = '';
  installPlatformMock(server, { platformCaller: () => caller, adminTenant: () => tenant, revokePlatformSessions: (id) => (revoked.push(id), 1) }, { persist: false });
  const call = async (method: string, path: string, body?: unknown, key?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (key) headers['Idempotency-Key'] = key;
    const res = await server.fetch(`/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return (await res.json()) as { success: boolean; data: never; error?: { code: string; details?: Record<string, unknown> } };
  };
  const client = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0 });
  return { server, call, client, setTenant: (id: string) => (tenant = id) };
}
const onboard = (code: string, maxUsers: number): OnboardTenantRequest => ({
  company: { code, name: `Org ${code}`, contactName: 'Asha', contactEmail: 'asha@example.com', country: 'IN', timezone: 'Asia/Kolkata' },
  subscription: { planKey: 'STARTER', billingCycle: 'ANNUAL', trial: true, quotas: { maxUsers, maxHierarchyLevels: 3 }, levelQuotas: [] },
  templateKey: 'STANDARD',
  admin: { name: 'Asha', email: 'asha@example.com', mobile: '9876543210' },
});

describe('close-out mock', () => {
  beforeEach(() => {
    resetMockPlatform();
    caller = { id: 'pu_1', name: 'SA', roles: ['SUPER_ADMIN'] };
    revoked.length = 0;
    usePlatform.setState((s) => ({
      ...s,
      platformUsers: [
        { id: 'pu_1', name: 'Asha Admin', email: 'asha@sumago.example', roles: ['SUPER_ADMIN'], status: 'ACTIVE', mfa: true, createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'pu_2', name: 'Vikram Viewer', email: 'vikram@sumago.example', roles: ['PLATFORM_VIEWER'], status: 'ACTIVE', mfa: false, createdAt: '2026-01-02T00:00:00.000Z' },
      ],
    }));
  });

  it('E1: lists, invites (reason ≥ 5, duplicate e-mail) and refuses the last Super Admin / self changes', async () => {
    const { call } = setup();
    const roles = await call('GET', '/platform/roles');
    expect((roles.data as { key: string }[]).map((r) => r.key)).toEqual(['SUPER_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_VIEWER']);
    const list = await call('GET', '/platform/users?role=PLATFORM_VIEWER');
    expect((list.data as { email: string }[]).map((u) => u.email)).toEqual(['vikram@sumago.example']);

    expect((await call('POST', '/platform/users', { name: 'New', email: 'new@sumago.example', roles: ['PLATFORM_VIEWER'], reason: 'abc' })).error?.code).toBe('VALIDATION_FAILED');
    const created = await call('POST', '/platform/users', { name: 'New User', email: 'new@sumago.example', roles: ['PLATFORM_SUPPORT'], reason: 'Joins support' }, 'inv-1');
    expect(platformUserCreateResponseSchema.safeParse(created.data).success).toBe(true);
    expect((await call('POST', '/platform/users', { name: 'Dup', email: 'NEW@sumago.example', roles: ['PLATFORM_VIEWER'], reason: 'Second try' }, 'inv-2')).error?.code).toBe('DUPLICATE');

    const onlySa = await call('PATCH', '/platform/users/pu_1', { status: 'DISABLED', reason: 'Testing self' });
    expect(onlySa.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'LAST_SUPER_ADMIN' } });
    expect((await call('PATCH', '/platform/users/pu_2', { reason: 'Nothing to change' })).error?.code).toBe('VALIDATION_FAILED');
    await call('PATCH', '/platform/users/pu_2', { roles: ['SUPER_ADMIN'], reason: 'Second Super Admin' });
    const self = await call('PATCH', '/platform/users/pu_1', { status: 'DISABLED', reason: 'Testing self' });
    expect(self.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'SELF' } });
    await call('PATCH', '/platform/users/pu_2', { roles: ['PLATFORM_VIEWER'], reason: 'Back to viewer' });
    caller = { id: 'pu_9', name: 'Other', roles: ['SUPER_ADMIN'] };
    const last = await call('PATCH', '/platform/users/pu_1', { roles: ['PLATFORM_VIEWER'], reason: 'Demote the owner' });
    expect(last.error).toMatchObject({ code: 'INVALID_TRANSITION', details: { reason: 'LAST_SUPER_ADMIN' } });

    const disabled = await call('PATCH', '/platform/users/pu_2', { status: 'DISABLED', reason: 'Left the team' });
    expect((disabled.data as { status: string }).status).toBe('DISABLED');
    expect(revoked).toEqual(['pu_2']);
  });

  it('E1: viewers read, only Super Admins change; support is refused', async () => {
    const { call } = setup();
    caller = { id: 'pu_2', name: 'Viewer', roles: ['PLATFORM_VIEWER'] };
    expect((await call('GET', '/platform/users')).success).toBe(true);
    expect((await call('POST', '/platform/users', { name: 'X Y', email: 'x@y.example', roles: ['PLATFORM_VIEWER'], reason: 'Should fail' })).error?.code).toBe('FORBIDDEN');
    caller = { id: 'pu_3', name: 'Support', roles: ['PLATFORM_SUPPORT'] };
    expect((await call('GET', '/platform/users')).error?.code).toBe('FORBIDDEN');
  });

  it('E3: settings are validated, versioned (409 on a stale version) and kept in history', async () => {
    const { call } = setup();
    const s0 = platformSettingsSchema.parse((await call('GET', '/platform/settings')).data);
    const bad = await call('PATCH', '/platform/settings', { key: 'quota.alerts', value: { thresholdsPct: [0] }, reason: 'Lower alerts', version: s0.version });
    expect(bad.error?.code).toBe('VALIDATION_FAILED');
    const ok = await call('PATCH', '/platform/settings', { key: 'quota.alerts', value: { thresholdsPct: [75, 95] }, reason: 'Earlier alerts', version: s0.version });
    expect((ok.data as { version: number }).version).toBe(s0.version + 1);
    const stale = await call('PATCH', '/platform/settings', { key: 'quota.alerts', value: { thresholdsPct: [80] }, reason: 'Stale write', version: s0.version });
    expect(stale.error).toMatchObject({ code: 'CONFLICT', details: { reason: 'VERSION_CONFLICT', currentVersion: s0.version + 1 } });
    const hist = await call('GET', '/platform/settings/history?key=quota.alerts');
    expect(hist.data).toMatchObject([{ key: 'quota.alerts', before: { thresholdsPct: [80, 90, 100] }, after: { thresholdsPct: [75, 95] }, reason: 'Earlier alerts' }]);
  });

  it('E2 / E7 / E5: usage report, quota alerts at the thresholds, masked user views', async () => {
    const { call, setTenant } = setup();
    const a = await call('POST', '/platform/tenants', onboard('QA', 2), 'q1');
    const id = (a.data as { tenant: { id: string } }).tenant.id;
    setTenant(id);
    const report = usageReportSchema.parse((await call('GET', '/platform/usage?q=QA')).data);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ orgCode: 'QA', activeUsers: 1, maxUsers: 2, utilizationPct: 50 });
    expect(report.totals.organizations).toBe(1);
    expect(((await call('GET', '/admin/entitlements')).data as { alerts: unknown[] }).alerts).toEqual([]);
    await call('POST', '/admin/users', { employeeCode: 'E2', name: 'Ravi', mobile: '9876543211', roleKeys: ['FIELD_EMPLOYEE'] }, 'u-qa');
    const alerts = ((await call('GET', '/admin/entitlements')).data as { alerts: { metric: string; thresholdPct: number; usage: number; limit: number }[] }).alerts;
    expect(alerts).toContainEqual(expect.objectContaining({ metric: 'max_users', thresholdPct: 100, usage: 2, limit: 2 }));
    const users = (await call('GET', `/platform/tenants/${id}/users`)).data as { mobileMasked: string }[];
    expect(users.every((u) => u.mobileMasked.startsWith('••'))).toBe(true);
    expect(((await call('GET', `/platform/audit-logs?action=platform.tenant.viewed&tenantId=${id}`)).data as unknown[]).length).toBe(1);
  });

  it('E8: exports are CSV downloads with the filters; E9: app versions need a reason', async () => {
    const { call, client } = setup();
    await call('POST', '/platform/tenants', onboard('EXP', 5), 'e1');
    const res = await client.get<DownloadResult>('/platform/tenants/export.csv', { query: { search: 'EXP' }, responseType: 'blob' });
    expect(res.data.filename).toMatch(/^organizations-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await res.data.blob.text();
    expect(text.split('\r\n')[1]).toContain('EXP');
    expect(text.split('\r\n').filter(Boolean)).toHaveLength(2);
    expect((await call('POST', '/platform/app-versions', { platform: 'android', buildNumber: 99, versionName: '9.9.9', storeUrl: 'https://x.example', reason: 'abc' })).error?.code).toBe('VALIDATION_FAILED');
    expect((await call('POST', '/platform/maintenance/enable', { scope: 'GLOBAL', platforms: ['web'], message: { en: 'Down for upgrade' }, allowLogin: true })).error?.code).toBe('VALIDATION_FAILED');
  });

  it('E4: the dashboard adds users, utilization, adoption, activity and compliance', async () => {
    const { call } = setup();
    await call('POST', '/platform/tenants', onboard('DSH', 4), 'd1');
    const d = (await call('GET', '/platform/dashboard?status=TRIAL')).data as Record<string, unknown>;
    expect(d.users).toMatchObject({ total: 1, active: 1 });
    expect(d.utilization).toMatchObject({ usersPct: 25 });
    expect(Array.isArray(d.moduleAdoption)).toBe(true);
    expect((d.recentActivity as unknown[]).length).toBeGreaterThan(0);
    expect(d.forceUpdateCompliance).toHaveProperty('pct');
  });
});
