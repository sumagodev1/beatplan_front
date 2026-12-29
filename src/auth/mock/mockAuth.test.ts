import { beforeAll, describe, expect, it } from 'vitest';
import { createHttpClient, createMockServer, type HttpClient } from '@/api';
import { seedPlatform } from '@/data/seed/platform';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { getWs } from '@/store/workspaces';
import { installMockAuth, MOCK_DEV, MOCK_POLICY } from './mockAuth';

let clock = Date.parse('2026-12-14T10:00:00Z');
const server = createMockServer();
const mock = installMockAuth(server, { persist: false, now: () => clock });
const web = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'web' } });
const android = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, maxRetries: 0, defaultHeaders: { 'X-App-Platform': 'android' } });
const bearer = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
type Tokens = { accessToken: string; refreshToken: string; expiresIn: number };

async function code(p: Promise<unknown>) {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return (e as { code: string }).code;
  }
}

beforeAll(() => {
  usePlatform.setState(seedPlatform('SAMPLE'));
  useSession.setState({ tenantId: 'ten_nova' });
});

describe('mock auth — platform', () => {
  it('logs in the dev Super Admin, serves /me and sessions, and refuses mobile platforms', async () => {
    const res = await web.post<Tokens & { user: { email: string } }>('/platform/auth/login', { email: MOCK_DEV.platformEmail, password: MOCK_DEV.platformPassword });
    expect(res.data.expiresIn).toBe(MOCK_POLICY.accessTtl);
    const me = await web.get<{ id: string }>('/platform/auth/me', bearer(res.data.accessToken));
    expect(me.data.id).toBe('pu_1');
    const sessions = await web.get<{ current: boolean }[]>('/platform/auth/sessions', bearer(res.data.accessToken));
    expect(sessions.data.some((s) => s.current)).toBe(true);
    expect(await code(android.post('/platform/auth/login', { email: MOCK_DEV.platformEmail, password: MOCK_DEV.platformPassword }))).toBe('CHANNEL_NOT_ALLOWED');
    // a platform token is not a tenant token
    expect(await code(web.get('/auth/me', bearer(res.data.accessToken)))).toBe('UNAUTHENTICATED');
  });

  it('locks the account after 5 failures for 15 minutes', async () => {
    const email = 'anjali@sumago.example';
    for (let i = 0; i < 4; i++) expect(await code(web.post('/platform/auth/login', { email, password: 'wrong' }))).toBe('INVALID_CREDENTIALS');
    expect(await code(web.post('/platform/auth/login', { email, password: 'wrong' }))).toBe('ACCOUNT_LOCKED');
    expect(await code(web.post('/platform/auth/login', { email, password: MOCK_DEV.platformPassword }))).toBe('ACCOUNT_LOCKED');
    clock += MOCK_POLICY.lockSeconds * 1000 + 1;
    expect(await code(web.post('/platform/auth/login', { email, password: MOCK_DEV.platformPassword }))).toBe('OK');
  });

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const login = await web.post<Tokens>('/platform/auth/login', { email: MOCK_DEV.platformEmail, password: MOCK_DEV.platformPassword });
    const r1 = await web.post<Tokens>('/platform/auth/refresh', { refreshToken: login.data.refreshToken });
    expect(r1.data.refreshToken).not.toBe(login.data.refreshToken);
    // C5: a retried refresh (lost response) within the grace window is answered with a fresh pair, not treated as reuse.
    const retry = await web.post<Tokens>('/platform/auth/refresh', { refreshToken: login.data.refreshToken });
    expect(retry.data.refreshToken).not.toBe(r1.data.refreshToken);
    // ...and the pair it replaced is no longer valid.
    expect(await code(web.post('/platform/auth/refresh', { refreshToken: r1.data.refreshToken }))).toBe('UNAUTHENTICATED');
    clock += (MOCK_POLICY.refreshGrace + 1) * 1000;
    const reuse = await web.post('/platform/auth/refresh', { refreshToken: login.data.refreshToken }).catch((e: { code: string; details: unknown }) => e);
    expect(reuse).toMatchObject({ code: 'UNAUTHENTICATED', details: { reason: 'REFRESH_TOKEN_REUSE' } });
    const r1b = retry;
    // the whole family is gone, including the newest token
    expect(await code(web.post('/platform/auth/refresh', { refreshToken: r1b.data.refreshToken }))).toBe('UNAUTHENTICATED');
    expect(await code(web.get('/platform/auth/me', bearer(r1b.data.accessToken)))).toBe('UNAUTHENTICATED');
  });

  it('password reset via the mock outbox link revokes sessions', async () => {
    const login = await web.post<Tokens>('/platform/auth/login', { email: 'komal@sumago.example', password: MOCK_DEV.platformPassword });
    await web.post('/platform/auth/password/forgot', { email: 'komal@sumago.example' });
    const token = new URLSearchParams(mock.lastResetLink()!.split('?')[1]).get('token')!;
    expect(await code(web.post('/platform/auth/password/reset', { token, newPassword: 'weak' }))).toBe('PASSWORD_POLICY_FAILED');
    // Platform policy: min 10 with a special character.
    expect(await code(web.post('/platform/auth/password/reset', { token, newPassword: 'Better2027' }))).toBe('PASSWORD_POLICY_FAILED');
    await web.post('/platform/auth/password/reset', { token, newPassword: 'Better#2027' });
    expect(await code(web.get('/platform/auth/me', bearer(login.data.accessToken)))).toBe('UNAUTHENTICATED');
    expect(await code(web.post('/platform/auth/login', { email: 'komal@sumago.example', password: 'Better#2027' }))).toBe('OK');
  });
});

describe('mock auth — organization', () => {
  let admin: Tokens;

  it('discovers DEMO by code and by work e-mail', async () => {
    const byCode = await web.post<{ orgCode: string; loginMethods: string[] }>('/auth/discover', { orgCode: 'demo' });
    expect(byCode.data).toMatchObject({ orgCode: 'DEMO', loginMethods: ['PASSWORD', 'OTP'] });
    const byMail = await web.post<{ orgCode: string }>('/auth/discover', { email: 'someone@demo.local' });
    expect(byMail.data.orgCode).toBe('DEMO');
    expect(await code(web.post('/auth/discover', { orgCode: 'NOPE' }))).toBe('NOT_FOUND');
    expect(await code(web.post('/auth/discover', { orgCode: 'GREENAGRI' }))).toBe('TENANT_SUSPENDED');
  });

  it('applies the channel rule: admin WEB, manager WEB+MOBILE, field employee MOBILE only', async () => {
    admin = (await web.post<Tokens>('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.orgAdmin, password: MOCK_DEV.password })).data;
    const me = await web.get<{ channels: string[]; roles: { key: string }[] }>('/auth/me', bearer(admin.accessToken));
    expect(me.data.channels).toEqual(['WEB']);
    expect(me.data.roles[0].key).toBe('ORG_ADMIN');
    expect(await code(web.post('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.manager, password: MOCK_DEV.password }))).toBe('OK');
    expect(await code(android.post('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.manager, password: MOCK_DEV.password }))).toBe('OK');
    expect(await code(web.post('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.fieldEmployee, password: MOCK_DEV.password }))).toBe('CHANNEL_NOT_ALLOWED');
    expect(await code(web.post('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.manager, password: 'nope' }))).toBe('INVALID_CREDENTIALS');
  });

  it('OTP login with resend rate limit', async () => {
    const sent = await web.post<{ resendAfterSeconds: number }>('/auth/otp/request', { orgCode: 'DEMO', mobile: MOCK_DEV.manager });
    expect(sent.data.resendAfterSeconds).toBe(MOCK_POLICY.otpResend);
    expect(await code(web.post('/auth/otp/resend', { orgCode: 'DEMO', mobile: MOCK_DEV.manager }))).toBe('RATE_LIMITED');
    clock += MOCK_POLICY.otpResend * 1000;
    expect(await code(web.post('/auth/otp/resend', { orgCode: 'DEMO', mobile: MOCK_DEV.manager }))).toBe('OK');
    expect(await code(web.post('/auth/otp/verify', { orgCode: 'DEMO', mobile: MOCK_DEV.manager, otp: '000000' }))).toBe('INVALID_CREDENTIALS');
    expect(await code(web.post('/auth/otp/verify', { orgCode: 'DEMO', mobile: MOCK_DEV.manager, otp: MOCK_DEV.otp }))).toBe('OK');
  });

  it('C7: an OTP request for an unknown number is a normal 200; verify fails', async () => {
    expect(await code(web.post('/auth/otp/request', { orgCode: 'DEMO', mobile: '9000000001' }))).toBe('OK');
    expect(await code(web.post('/auth/otp/verify', { orgCode: 'DEMO', mobile: '9000000001', otp: MOCK_DEV.otp }))).toBe('INVALID_CREDENTIALS');
  });

  it('lists, revokes (with wipe) devices and shows sessions and login history', async () => {
    const devices = await web.get<{ id: string; status: string; wipeRequested: boolean; user: { id: string } }[]>('/admin/devices', { ...bearer(admin.accessToken), query: { status: 'ACTIVE', pageSize: 2 } });
    expect(devices.data).toHaveLength(2);
    expect(devices.pagination).toMatchObject({ page: 1, pageSize: 2, hasMore: true, nextCursor: '2' });
    expect(devices.pagination!.total).toBeGreaterThan(2);
    const d = devices.data[0];
    expect(d.wipeRequested).toBe(false);
    // §13.B7a-3: every row carries the person's effective device limit
    expect(Object.keys((d as unknown as { deviceLimit: object }).deviceLimit).sort()).toEqual(['entitlementLimit', 'maxDevices', 'policyLimit', 'policySource']);
    expect(await code(web.post(`/admin/devices/${d.id}/revoke`, { reason: '', wipe: false }, bearer(admin.accessToken)))).toBe('VALIDATION_FAILED');
    const revoked = await web.post<{ status: string; revokeReason: string; wipeRequested: boolean }>(`/admin/devices/${d.id}/revoke`, { reason: 'Phone lost', wipe: true }, bearer(admin.accessToken));
    // C1: wipe is a flag on a REVOKED device, never a status.
    expect(revoked.data).toMatchObject({ status: 'REVOKED', revokeReason: 'Phone lost', wipeRequested: true });
    expect(getWs('ten_nova').devices.find((x) => x.id === d.id)).toMatchObject({ status: 'REVOKED', wipeRequested: true });
    expect(await code(web.post(`/admin/devices/${d.id}/revoke`, { reason: 'again', wipe: false }, bearer(admin.accessToken)))).toBe('INVALID_TRANSITION');
    const sessions = await web.get<{ id: string; userId: string; deviceId?: string; user: { id: string; name: string } }[]>('/admin/sessions', bearer(admin.accessToken));
    expect(sessions.data.some((s) => s.deviceId === d.id)).toBe(false);
    // C2: admin session rows carry userId and the user object.
    expect(sessions.data.every((s) => s.user.id === s.userId && s.user.name)).toBe(true);
    const history = await web.get<{ createdAt: string; identifier: string; failureReason: string | null }[]>(`/admin/users/${d.user.id}/login-history`, bearer(admin.accessToken));
    expect(history.data.length).toBeGreaterThan(0);
    // C3 row shape.
    expect(history.data[0]).toMatchObject({ createdAt: expect.any(String), identifier: expect.any(String), failureReason: null });
    expect(history.pagination).toMatchObject({ page: 1, hasMore: false });
    // Reactivate: only from REVOKED; clears the wipe order.
    const back = await web.post<{ status: string; wipeRequested: boolean }>(`/admin/devices/${d.id}/reactivate`, { reason: 'Found' }, bearer(admin.accessToken)).catch((e: { code: string }) => e);
    if ('data' in back) expect(back.data).toMatchObject({ status: 'ACTIVE', wipeRequested: false });
    else expect(back.code).toBe('DEVICE_LIMIT_REACHED');
    expect(await code(web.post(`/admin/devices/${devices.data[1].id}/reactivate`, { reason: 'x' }, bearer(admin.accessToken)))).toBe('INVALID_TRANSITION');
    const other = sessions.data.find((s) => s.id.startsWith('ses_dev_'))!;
    await web.post(`/admin/sessions/${other.id}/revoke`, { reason: 'Left company' }, bearer(admin.accessToken));
    expect(await code(web.post(`/admin/sessions/${other.id}/revoke`, { reason: 'twice' }, bearer(admin.accessToken)))).toBe('NOT_FOUND');
  });

  it('forbids admin endpoints for a non-admin session', async () => {
    const mgr = (await web.post<Tokens>('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.manager, password: MOCK_DEV.password })).data;
    expect(await code(web.get('/admin/devices', bearer(mgr.accessToken)))).toBe('FORBIDDEN');
    const own = await web.get<{ current: boolean }[]>('/auth/sessions', bearer(mgr.accessToken));
    expect(own.data.filter((s) => s.current)).toHaveLength(1);
  });

  it('change password: wrong current password, policy failure, then signs out the other sessions only', async () => {
    const a = (await web.post<Tokens>('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.orgAdminMobile, password: MOCK_DEV.password })).data;
    const b = (await web.post<Tokens>('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.orgAdminMobile, password: MOCK_DEV.password })).data;
    expect(await code(web.post('/auth/password/change', { currentPassword: 'nope', newPassword: 'Changed#2027' }, bearer(a.accessToken)))).toBe('INVALID_CREDENTIALS');
    expect(await code(web.post('/auth/password/change', { currentPassword: MOCK_DEV.password, newPassword: 'short' }, bearer(a.accessToken)))).toBe('PASSWORD_POLICY_FAILED');
    expect(await code(web.post('/auth/password/change', { currentPassword: MOCK_DEV.password, newPassword: 'Changed#2027' }, bearer(a.accessToken)))).toBe('OK');
    expect(await code(web.get('/auth/me', bearer(a.accessToken)))).toBe('OK');
    expect(await code(web.get('/auth/me', bearer(b.accessToken)))).toBe('UNAUTHENTICATED');
  });

  it('forgot + reset password with OTP revokes the sessions', async () => {
    const mgr = (await web.post<Tokens>('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.manager, password: MOCK_DEV.password })).data;
    await web.post('/auth/password/forgot', { orgCode: 'DEMO', mobile: MOCK_DEV.manager });
    expect(await code(web.post('/auth/password/reset', { orgCode: 'DEMO', mobile: MOCK_DEV.manager, otp: '111111', newPassword: 'NewPass#1' }))).toBe('INVALID_CREDENTIALS');
    await web.post('/auth/password/reset', { orgCode: 'DEMO', mobile: MOCK_DEV.manager, otp: MOCK_DEV.otp, newPassword: 'NewPass#1' });
    expect(await code(web.get('/auth/me', bearer(mgr.accessToken)))).toBe('UNAUTHENTICATED');
    expect(await code(web.post('/auth/password/login', { orgCode: 'DEMO', identifier: MOCK_DEV.manager, password: 'NewPass#1' }))).toBe('OK');
  });
});

export type { HttpClient };
