/**
 * Contract drift guard (test-engineer step 4): the web response schemas must accept what beatplan_back really
 * sends (docs/openapi.json, generated from beatplan_back/src/contracts) and must not drop fields the UI needs.
 * Each sample is a backend-shaped row whose keys are first checked against openapi.json, so the samples cannot
 * silently diverge from the server. Skipped (with a message) when the backend checkout is not next to this repo.
 */
// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { contractSpecPath, requireSpecInCi } from '@/test/contractSpec';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@/api/errors';
import { DEVICE_STATUSES, deviceSchema, discoverResponseSchema, loginHistorySchema, otpSentSchema, platformLoginResponseSchema, sessionSchema, tenantMeSchema, tokenResponseSchema } from './schemas';

const OPENAPI = contractSpecPath(resolve(__dirname, '../../../beatplan_back/docs/openapi.json'));
const available = existsSync(OPENAPI);
requireSpecInCi(available, OPENAPI, 'auth contract');

type Schema = { properties?: Record<string, Schema>; enum?: string[] };
const schemas = (): Record<string, Schema> => (JSON.parse(readFileSync(OPENAPI, 'utf8')) as { components: { schemas: Record<string, Schema> } }).components.schemas;
const keysOf = (name: string) => Object.keys(schemas()[name]?.properties ?? {}).sort();

const now = '2026-12-14T10:00:00.000Z';
const uuid = '7f1c2c50-6f0b-4d3e-9a39-2f0b6f0a1c11';
const samples = {
  DiscoverResponse: {
    tenantName: 'Demo',
    orgCode: 'DEMO',
    loginMethods: ['OTP', 'PASSWORD'],
    passwordPolicy: { minLength: 8, upper: true, lower: true, digit: true, special: false },
    branding: { primaryColor: '#0F766E', secondaryColor: null, logoUrl: null, appName: 'Demo Field' },
    country: 'IN',
  },
  OtpRequestResponse: { resendAfterSeconds: 30, expiresInSeconds: 300 },
  TokenResponse: { accessToken: 'a', refreshToken: 'r', expiresIn: 900 },
  MeResponse: {
    user: { id: uuid, name: 'N', mobile: '9876543211', email: null, employeeCode: 'E1', profileConfirmedAt: null },
    tenant: { id: uuid, name: 'T', orgCode: 'DEMO', status: 'ACTIVE', timezone: 'Asia/Kolkata', formats: { timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY', timeFormat: 'HH:mm', currency: 'INR', locale: 'en', language: 'en', distanceUnit: 'KM', weekStart: 1 } },
    channels: ['WEB'],
    roles: [{ key: 'ORG_ADMIN', name: 'Organization Admin', dataScope: 'ORG', scopeMaxDepth: null }],
    permissions: ['role.record.view'],
    dataScope: 'ORG',
    authzVersion: 1,
    scopesByPermission: { 'role.record.view': { dataScope: 'ORG', maxDepth: null } },
    hierarchy: { reporting: { nodeId: uuid, nodeName: 'Pune', nodeCode: 'PUN', levelLabel: { en: 'Area' }, breadcrumb: [{ id: '6b0c1f8e-2d4a-4c1e-9f3a-1a2b3c4d5e6f', name: 'West', levelLabel: { en: 'Region' } }, { id: uuid, name: 'Pune', levelLabel: { en: 'Area' } }] }, territory: null },
    employeeProfile: { departmentCode: 'SALES', designationCode: null, gradeCode: null, employmentTypeCode: null, joiningDate: null, team: null, territory: null, manager: null, correctionRequest: null },
  },
  SessionInfo: {
    id: uuid,
    channel: 'WEB',
    deviceId: null,
    createdAt: now,
    lastUsedAt: now,
    ip: '127.0.0.1',
    userAgent: 'x',
    current: true,
  },
  AdminSession: {
    id: uuid,
    userId: uuid,
    channel: 'MOBILE',
    deviceId: 'dev-1',
    method: 'OTP',
    createdAt: now,
    lastUsedAt: now,
    ip: '127.0.0.1',
    userAgent: 'x',
    user: { id: uuid, name: 'N', employeeCode: 'E1' },
  },
  AdminDevice: {
    id: uuid,
    user: { id: uuid, name: 'N', employeeCode: 'E1' },
    platform: 'android',
    model: 'Pixel',
    osVersion: '15',
    appVersion: '1.0.0',
    appBuild: 7,
    status: 'REVOKED',
    lastSeenAt: now,
    createdAt: now,
    revokedAt: now,
    revokeReason: 'Lost',
    wipeRequested: true,
    deviceLimit: { maxDevices: 2, policyLimit: 3, entitlementLimit: 2, policySource: 'ROLE' },
  },
  LoginHistoryEntry: {
    id: uuid,
    identifier: '******3210',
    method: 'PASSWORD',
    channel: 'MOBILE',
    success: false,
    failureReason: 'WRONG_PASSWORD',
    ip: '127.0.0.1',
    userAgent: 'x',
    deviceId: 'dev-1',
    createdAt: now,
  },
  PlatformTokenResponse: {
    accessToken: 'a',
    refreshToken: 'plt.x.y',
    expiresIn: 900,
    user: { id: uuid, name: 'SA', email: 'sa@beatplan.local', roles: ['SUPER_ADMIN'] },
  },
} as const;

describe.skipIf(!available)('web ↔ backend contract (docs/openapi.json)', () => {
  it.each(Object.keys(samples))('sample %s has exactly the server fields', (name) => {
    expect(Object.keys(samples[name as keyof typeof samples]).sort()).toEqual(keysOf(name));
  });

  it('token, OTP, me and platform login responses parse', () => {
    expect(tokenResponseSchema.safeParse(samples.TokenResponse).success).toBe(true);
    expect(otpSentSchema.safeParse(samples.OtpRequestResponse).success).toBe(true);
    expect(tenantMeSchema.safeParse(samples.MeResponse).success).toBe(true);
    expect(platformLoginResponseSchema.safeParse(samples.PlatformTokenResponse).success).toBe(true);
  });

  it('own and admin session rows parse (admin rows keep the user, C2)', () => {
    expect(sessionSchema.safeParse(samples.SessionInfo).success).toBe(true);
    const admin = sessionSchema.parse(samples.AdminSession);
    expect(admin.user).toEqual(samples.AdminSession.user);
  });

  it('admin device rows parse and keep the wipe flag (C1)', () => {
    const d = deviceSchema.parse(samples.AdminDevice);
    expect(d.wipeRequested).toBe(true);
    expect(DEVICE_STATUSES).toEqual(['ACTIVE', 'REVOKED', 'BLOCKED']);
    const statusEnum = schemas().AdminDevice?.properties?.status?.enum;
    if (statusEnum) expect([...statusEnum].sort()).toEqual([...DEVICE_STATUSES].sort());
  });

  /** C3: the server sends `createdAt` and `failureReason`. */
  it('a server login-history row parses and keeps the time and failure reason', () => {
    const r = loginHistorySchema.safeParse(samples.LoginHistoryEntry);
    expect(r.success).toBe(true);
    const row = r.success ? (r.data as Record<string, unknown>) : {};
    expect(Object.values(row)).toContain(samples.LoginHistoryEntry.createdAt);
    expect(Object.values(row)).toContain(samples.LoginHistoryEntry.failureReason);
  });

  /**
   * GAP (reported): the server sends the tenant password policy in /auth/discover (PHASE2_CONTRACT §3) but
   * discoverResponseSchema strips it and newPasswordSchema hard-codes min 8 / upper / lower / digit, so a tenant
   * policy (e.g. special required, or upper not required) is not reflected in the web reset form.
   */
  it('discover keeps the tenant password policy', () => {
    const r = discoverResponseSchema.parse(samples.DiscoverResponse) as Record<string, unknown>;
    expect(r.passwordPolicy).toEqual(samples.DiscoverResponse.passwordPolicy);
  });

  it('every server error code is known to the web client', () => {
    const server = schemas().ErrorBody?.properties?.code?.enum ?? [];
    expect(server.filter((c) => !(ERROR_CODES as readonly string[]).includes(c))).toEqual([]);
  });
});
