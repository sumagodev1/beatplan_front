/**
 * In-browser mock of the Phase 2 auth / sessions / devices contract (PHASE2_CONTRACT.md) used when
 * VITE_API_MODE=mock. It is backed by the sample data (tenants, platform users, workspaces) so a
 * mock sign-in opens the same sample organization the persona hub shows.
 *
 * Dev credentials (contract §2/§3): platform `superadmin@beatplan.local` / `ChangeMe!2026`;
 * organization `DEMO` (alias of the first sample organization; `*@demo.local` discovers it):
 * org admin `admin@demo.local` or `9876543212`, manager `9876543211`, field employee `9876543210`
 * (MOBILE only), password `Demo@1234`, OTP `123456`. Every sample employee also signs in with
 * their own mobile / e-mail / employee code and `Demo@1234`.
 *
 * State (sessions, rotating refresh tokens, lockouts, login history) is kept in localStorage so a
 * page reload can restore the tab's session through `/refresh`.
 */
import { ApiError, mockPage, type MockRequest, type MockServer } from '@/api';
import type { Device, Employee, PlatformUser as LocalPlatformUser, Tenant, Workspace } from '@/types';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { ensureWorkspace, getWs, mutateWs } from '@/store/workspaces';
import { loadJSON, saveJSON } from '@/store/persist';
import { permissionView, personasOf } from '@/hooks';
import { hashString, uid } from '@/lib/utils';
import { mockTenantBranding } from '@/features/platform/mock';
import { DEFAULT_PASSWORD_POLICY, newPasswordSchemaFor, PLATFORM_PASSWORD_POLICY, type PasswordPolicy } from '../schemas';

export const MOCK_DEV = {
  platformEmail: 'superadmin@beatplan.local',
  platformPassword: 'ChangeMe!2026',
  orgCode: 'DEMO',
  orgEmailDomain: 'demo.local',
  password: 'Demo@1234',
  otp: '123456',
  orgAdmin: 'admin@demo.local',
  orgAdminMobile: '9876543212',
  manager: '9876543211',
  fieldEmployee: '9876543210',
} as const;

/** `refreshGrace`: a retried refresh with the just-rotated token within this window is not reuse (C5). */
export const MOCK_POLICY = { maxFailures: 5, lockSeconds: 15 * 60, accessTtl: 15 * 60, otpResend: 30, otpTtl: 5 * 60, resetTtl: 30 * 60, refreshGrace: 30, lookupIpMax: 60, lookupTtl: 60 };

type Realm = 'platform' | 'tenant';
type Channel = 'WEB' | 'MOBILE';

interface MockSession {
  id: string;
  realm: Realm;
  subjectId: string;
  tenantId?: string;
  channel: Channel;
  deviceId?: string;
  createdAt: string;
  lastUsedAt: string;
  ip: string;
  userAgent: string;
  revokedAt?: string;
  revokeReason?: string;
  method?: 'PASSWORD' | 'OTP';
}

/** Login history row (C3 shape). */
interface HistoryRow {
  id: string;
  tenantId: string;
  userId: string;
  identifier: string;
  createdAt: string;
  success: boolean;
  method: 'PASSWORD' | 'OTP';
  channel: Channel;
  ip: string;
  userAgent: string;
  deviceId: string | null;
  failureReason: string | null;
}

interface MockState {
  sessions: MockSession[];
  refresh: Record<string, { sessionId: string; usedAt?: number; successor?: string }>;
  access: Record<string, { sessionId: string; exp: number }>;
  failures: Record<string, { count: number; lockedUntil?: number }>;
  otps: Record<string, { sentAt: number }>;
  passwords: Record<string, string>;
  history: HistoryRow[];
  resetTokens: Record<string, { userId: string; exp: number }>;
  devices: Record<string, { revokedAt: string; reason: string }>;
  syntheticRevoked: string[];
  lastResetLink?: string;
}

const KEY = 'mockAuth';
const empty = (): MockState => ({ sessions: [], refresh: {}, access: {}, failures: {}, otps: {}, passwords: {}, history: [], resetTokens: {}, devices: {}, syntheticRevoked: [] });

export interface MockAuthOptions {
  now?: () => number;
  persist?: boolean;
}

const fail = (code: string, message: string, status: number, details?: unknown) => new ApiError({ code, message, status, details });

/** Contract device status (C1). Older saved sample data may still carry WIPE_PENDING / WIPED: both are REVOKED. */
const deviceStatus = (d: Device): 'ACTIVE' | 'REVOKED' | 'BLOCKED' => (d.status === 'ACTIVE' || d.status === 'BLOCKED' ? d.status : 'REVOKED');

/** Masked identifier as the backend stores it in login history (`******3210`, `a***@demo.local`). */
export function maskIdentifier(identifier: string): string {
  const v = identifier.trim();
  if (v.includes('@')) {
    const [user, domain] = v.split('@');
    return `${user.slice(0, 1)}***@${domain}`;
  }
  return v.length > 4 ? `${'*'.repeat(v.length - 4)}${v.slice(-4)}` : '****';
}

/**
 * Phase 4: effective authorization of a tenant user, served by the RBAC mock (src/features/rbac/mock.ts) once it is
 * installed. Without a provider the Phase 2 rule (portal permissions of the sample workspace) applies.
 */
export interface MockAuthz {
  permissions: string[];
  channels: Channel[];
  dataScope: string;
  roles: { key: string; name: string; dataScope?: string; scopeMaxDepth?: number | null }[];
  authzVersion: number;
  /** CR-006: the scope of each effective permission. */
  scopesByPermission?: Record<string, { dataScope: string; maxDepth: number | null }>;
}
export interface MockAuthzProvider {
  authz(tenantId: string, userId: string): MockAuthz;
  /** §13.B7a-3 the person's effective device limit (policy layers and plan), as the server's `deviceLimitsFor`. */
  deviceLimit?(tenantId: string, userId: string): MockDeviceLimit;
}
export interface MockDeviceLimit {
  maxDevices: number;
  policyLimit: number;
  entitlementLimit: number | null;
  policySource: 'DEFAULT' | 'ORG' | 'ROLE' | 'USER';
}
/** A person's device limit: from the policy provider, else the workspace's organization setting. */
function deviceLimitOf(ws: Workspace, userId: string): MockDeviceLimit {
  if (authzProvider?.deviceLimit) return authzProvider.deviceLimit(ws.tenantId, userId);
  const n = ws.policies.device.maxDevicesPerUser;
  return { maxDevices: n, policyLimit: n, entitlementLimit: null, policySource: 'ORG' };
}
/** §13.B7a-3 `activeDevices` of the employee detail. */
export function mockActiveDevices(tenantId: string, userId: string): number {
  const ws = getWs(tenantId);
  return ws ? ws.devices.filter((x) => x.employeeId === userId && deviceStatus(x) === 'ACTIVE').length : 0;
}
/**
 * P11-C51: a person's phones for the `contact` of an exit or transfer, newest contact first, ended ones too. `unsent` is
 * what the phone last reported (seeded on two demo phones), else null ("not known"), as for an app that does not send it.
 */
export function mockPhoneDevices(tenantId: string, userId: string): { id: string; platform: string; model: string | null; status: string; lastSeenAt: string | null; unsent: Device['unsent'] | null }[] {
  const ws = getWs(tenantId);
  if (!ws) return [];
  return ws.devices
    .filter((x) => x.employeeId === userId)
    .map((d) => ({ id: d.id, platform: d.os === 'IOS' ? 'ios' : 'android', model: d.model ?? null, status: deviceStatus(d), lastSeenAt: d.lastSeenAt ?? null, unsent: d.unsent ?? null }))
    .sort((a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''));
}
/** §13.B7a-3 the employee detail's `deviceLimit` (without `activeDevices`). */
export function mockDeviceLimitOf(tenantId: string, userId: string): MockDeviceLimit | null {
  const ws = getWs(tenantId);
  return ws ? deviceLimitOf(ws, userId) : null;
}
let authzProvider: MockAuthzProvider | null = null;
export function setMockAuthzProvider(p: MockAuthzProvider | null) {
  authzProvider = p;
}
/** Phase 5 `/auth/me` → hierarchy (the primary positions), from the hierarchy mock when it is installed. */
export type MockMeHierarchy = (tenantId: string, userId: string) => unknown;
let meHierarchy: MockMeHierarchy | null = null;
export function setMockMeHierarchy(p: MockMeHierarchy | null) {
  meHierarchy = p;
}
/** Phase 8 review M7: `/auth/me` → tenant.formats (the organization settings mock, when installed). */
export type MockMeFormats = (tenantId: string) => Record<string, unknown> | null;
let meFormats: MockMeFormats | null = null;
export function setMockMeFormats(p: MockMeFormats | null) {
  meFormats = p;
}

interface AdminSessionDto {
  id: string;
  userId: string;
  channel: Channel;
  deviceId: string | null;
  method: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  ip: string | null;
  userAgent: string | null;
  user: { id: string; name: string; employeeCode: string | null };
}

export function installMockAuth(server: MockServer, options: MockAuthOptions = {}) {
  const now = options.now ?? (() => Date.now());
  const persist = options.persist ?? true;
  let state: MockState = { ...empty(), ...((persist && loadJSON<MockState>(KEY)) || {}) };
  // History rows saved before contract C3 used `at` / `failureCode`.
  state.history = state.history.map((h) => {
    const old = h as HistoryRow & { at?: string; failureCode?: string };
    return old.createdAt ? h : { ...h, createdAt: old.at ?? new Date(0).toISOString(), failureReason: old.failureCode ?? null, identifier: old.identifier ?? '****', deviceId: old.deviceId ?? null };
  });
  const save = () => {
    if (persist) saveJSON(KEY, state);
  };
  const iso = (ms = now()) => new Date(ms).toISOString();
  const lookups: number[] = [];
  const token = (p: string) => `${p}_${uid('t')}${Math.random().toString(36).slice(2, 12)}`;
  const userAgent = () => (typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown');
  const ipFor = (seed: string) => `10.20.${hashString(seed) % 200}.${(hashString(`${seed}x`) % 250) + 2}`;
  const platformOf = (req: MockRequest) => (req.headers.get('X-App-Platform') ?? 'web').toLowerCase();
  const channelOf = (req: MockRequest): Channel => (['android', 'ios'].includes(platformOf(req)) ? 'MOBILE' : 'WEB');
  const body = <T extends object>(req: MockRequest) => (req.body && typeof req.body === 'object' ? (req.body as Partial<T>) : ({} as Partial<T>));
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

  /* ---------------- tenant directory ---------------- */
  const tenants = () => usePlatform.getState().tenants;
  const demoTenant = (): Tenant | undefined => tenants().find((t) => t.code === 'NOVACP') ?? tenants().find((t) => t.status === 'ACTIVE');
  const tenantByCode = (code: string): Tenant | undefined => {
    const c = code.trim().toUpperCase();
    if (c === MOCK_DEV.orgCode) return demoTenant();
    return tenants().find((t) => t.code.toUpperCase() === c);
  };
  const tenantByEmail = (email: string): Tenant | undefined => {
    const domain = email.trim().toLowerCase().split('@')[1];
    if (!domain) return undefined;
    if (domain === MOCK_DEV.orgEmailDomain) return demoTenant();
    return tenants().find((t) => t.orgAdmin.email.toLowerCase().endsWith(`@${domain}`));
  };
  const assertTenantOpen = (t: Tenant) => {
    if (t.status === 'SUSPENDED' || t.status === 'EXPIRED') throw fail('TENANT_SUSPENDED', `Organization is ${t.status.toLowerCase()}`, 403, { status: t.status });
  };

  const personaFor = (ws: Workspace, portal: 'ORG' | 'MANAGER' | 'EMPLOYEE') => personasOf(ws).find((p) => p.suggestedPortal === portal)?.userId;
  const findEmployee = (t: Tenant, ws: Workspace, identifier: string): Employee | undefined => {
    const id = identifier.trim().toLowerCase();
    if (t.id === demoTenant()?.id) {
      const alias: Record<string, 'ORG' | 'MANAGER' | 'EMPLOYEE'> = {
        [MOCK_DEV.orgAdmin]: 'ORG',
        [MOCK_DEV.orgAdminMobile]: 'ORG',
        [MOCK_DEV.manager]: 'MANAGER',
        [MOCK_DEV.fieldEmployee]: 'EMPLOYEE',
      };
      const portal = alias[id];
      if (portal) {
        const uidFor = personaFor(ws, portal);
        return ws.employees.find((e) => e.id === uidFor);
      }
    }
    return ws.employees.find((e) => e.mobile === id || e.email.toLowerCase() === id || e.employeeCode.toLowerCase() === id);
  };
  const channelsOf = (ws: Workspace, userId: string): Channel[] => {
    if (authzProvider) return authzProvider.authz(ws.tenantId, userId).channels;
    const pv = permissionView(ws, userId);
    if (pv.has('portal.org.access')) return ['WEB'];
    if (pv.has('portal.manager.access')) return ['WEB', 'MOBILE'];
    return ['MOBILE'];
  };
  const roleKeysOf = (ws: Workspace, e: Employee) => {
    if (authzProvider) return authzProvider.authz(ws.tenantId, e.id).roles;
    const pv = permissionView(ws, e.id);
    const key = pv.has('portal.org.access') ? 'ORG_ADMIN' : pv.has('portal.manager.access') ? 'MANAGER' : 'FIELD_EMPLOYEE';
    const role = ws.roles.find((r) => r.id === e.roleIds[0]);
    return [{ key, name: role?.name ?? key }];
  };
  const isAdmin = (ws: Workspace, userId: string) => (authzProvider ? authzProvider.authz(ws.tenantId, userId).permissions.includes('portal.org.access') : permissionView(ws, userId).has('portal.org.access'));

  /* ---------------- lockout ---------------- */
  const lockKey = (realm: Realm, scope: string, subject: string) => `${realm}:${scope}:${subject.toLowerCase()}`;
  const assertNotLocked = (key: string) => {
    const f = state.failures[key];
    if (f?.lockedUntil && f.lockedUntil > now()) throw fail('ACCOUNT_LOCKED', 'Too many failed attempts', 423, { retryAfterSeconds: Math.ceil((f.lockedUntil - now()) / 1000) });
    if (f?.lockedUntil && f.lockedUntil <= now()) delete state.failures[key];
  };
  const recordFailure = (key: string): ApiError => {
    const f = (state.failures[key] ??= { count: 0 });
    f.count++;
    if (f.count >= MOCK_POLICY.maxFailures) {
      f.lockedUntil = now() + MOCK_POLICY.lockSeconds * 1000;
      save();
      return fail('ACCOUNT_LOCKED', 'Too many failed attempts', 423, { retryAfterSeconds: MOCK_POLICY.lockSeconds });
    }
    save();
    return fail('INVALID_CREDENTIALS', 'Invalid credentials', 401);
  };

  /* ---------------- sessions & tokens ---------------- */
  const issue = (session: MockSession) => {
    const accessToken = token('at');
    const refreshToken = token('rt');
    state.access[accessToken] = { sessionId: session.id, exp: now() + MOCK_POLICY.accessTtl * 1000 };
    state.refresh[refreshToken] = { sessionId: session.id };
    return { accessToken, refreshToken, expiresIn: MOCK_POLICY.accessTtl };
  };
  const openSession = (realm: Realm, subjectId: string, req: MockRequest, tenantId?: string): MockSession => {
    const s: MockSession = { id: uid('ses'), realm, subjectId, tenantId, channel: channelOf(req), createdAt: iso(), lastUsedAt: iso(), ip: ipFor(`${subjectId}${now()}`), userAgent: userAgent() };
    state.sessions.push(s);
    return s;
  };
  const revokeSession = (s: MockSession, reason: string) => {
    if (s.revokedAt) return;
    s.revokedAt = iso();
    s.revokeReason = reason;
  };
  const authed = (req: MockRequest, realm: Realm): MockSession => {
    const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') ?? '');
    const at = m ? state.access[m[1]] : undefined;
    const s = at ? state.sessions.find((x) => x.id === at.sessionId) : undefined;
    if (!at || !s || s.realm !== realm) throw fail('UNAUTHENTICATED', 'Not signed in', 401);
    if (at.exp <= now()) throw fail('TOKEN_EXPIRED', 'Access token expired', 401);
    if (s.revokedAt) throw fail('UNAUTHENTICATED', 'Session revoked', 401, { reason: 'SESSION_REVOKED' });
    s.lastUsedAt = iso();
    return s;
  };
  const refresh = (req: MockRequest, realm: Realm) => {
    const rt = str(body<{ refreshToken: string }>(req).refreshToken);
    const entry = state.refresh[rt];
    const s = entry ? state.sessions.find((x) => x.id === entry.sessionId) : undefined;
    if (!entry || !s || s.realm !== realm) throw fail('UNAUTHENTICATED', 'Invalid refresh token', 401, { reason: 'TOKEN_INVALID' });
    if (s.revokedAt) throw fail('UNAUTHENTICATED', 'Session revoked', 401, { reason: 'SESSION_REVOKED' });
    if (entry.usedAt) {
      // C5: a retry of the same refresh (lost response) within the grace window is answered, not treated as reuse.
      if (now() - entry.usedAt <= MOCK_POLICY.refreshGrace * 1000 && entry.successor && state.refresh[entry.successor] && !state.refresh[entry.successor].usedAt) {
        delete state.refresh[entry.successor];
        const out = issue(s);
        entry.successor = out.refreshToken;
        save();
        return out;
      }
      // Reuse of a rotated token: revoke the whole family (the session).
      revokeSession(s, 'refresh token reuse detected');
      save();
      throw fail('UNAUTHENTICATED', 'Refresh token reuse detected — session revoked', 401, { reason: 'REFRESH_TOKEN_REUSE' });
    }
    if (realm === 'tenant' && s.tenantId) {
      const t = tenants().find((x) => x.id === s.tenantId);
      if (t && (t.status === 'SUSPENDED' || t.status === 'EXPIRED')) {
        revokeSession(s, 'tenant suspended');
        save();
        throw fail('TENANT_SUSPENDED', 'Organization suspended', 403, { status: t.status });
      }
    }
    entry.usedAt = now();
    s.lastUsedAt = iso();
    const out = issue(s);
    entry.successor = out.refreshToken;
    save();
    return out;
  };
  const logout = (req: MockRequest, realm: Realm) => {
    const entry = state.refresh[str(body<{ refreshToken: string }>(req).refreshToken)];
    const s = entry ? state.sessions.find((x) => x.id === entry.sessionId && x.realm === realm) : undefined;
    if (s) revokeSession(s, 'logout');
    save();
    return { loggedOut: true };
  };
  const currentSessionId = (req: MockRequest) => {
    const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') ?? '');
    return m ? state.access[m[1]]?.sessionId : undefined;
  };
  const sessionDto = (s: MockSession, current?: string) => ({ id: s.id, channel: s.channel, deviceId: s.deviceId ?? null, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, ip: s.ip, userAgent: s.userAgent, current: s.id === current });

  // Same rule keys as the backend (details.rules).
  const RULE_OF: Record<string, string> = { 'auth.v.pwMin': 'minLength', 'auth.v.pwUpper': 'upper', 'auth.v.pwLower': 'lower', 'auth.v.pwDigit': 'digit', 'auth.v.pwSpecial': 'special' };
  const checkPolicy = (pw: string, policy: PasswordPolicy = DEFAULT_PASSWORD_POLICY) => {
    const r = newPasswordSchemaFor(policy).safeParse(pw);
    if (!r.success) throw fail('PASSWORD_POLICY_FAILED', 'Password does not meet the policy', 422, { rules: [...new Set(r.error.issues.map((i) => RULE_OF[i.message] ?? i.message))] });
  };

  /* ---------------- tenant login ---------------- */
  const pwKey = (tenantId: string, userId: string) => `tenant:${tenantId}:${userId}`;
  const tenantLogin = (req: MockRequest, t: Tenant | undefined, identifier: string, method: 'PASSWORD' | 'OTP', secretOk: (e: Employee) => boolean) => {
    if (!t) throw fail('INVALID_CREDENTIALS', 'Invalid credentials', 401);
    assertTenantOpen(t);
    const ws = ensureWorkspace(t.id);
    const e = findEmployee(t, ws, identifier);
    const key = lockKey('tenant', t.id, e?.id ?? identifier);
    assertNotLocked(key);
    const channel = channelOf(req);
    const hist = (success: boolean, failureReason: string | null = null) => {
      if (e) state.history.unshift({ id: uid('lh'), tenantId: t.id, userId: e.id, identifier: maskIdentifier(identifier), createdAt: iso(), success, method, channel, ip: ipFor(`${e.id}${now()}`), userAgent: userAgent(), deviceId: null, failureReason });
      state.history = state.history.slice(0, 500);
    };
    if (!e || !secretOk(e)) {
      const err = recordFailure(key);
      // Same failure reasons as the backend's login_history.failure_reason.
      hist(false, err.code === 'ACCOUNT_LOCKED' ? 'ACCOUNT_LOCKED' : method === 'OTP' ? 'WRONG_OTP' : 'WRONG_PASSWORD');
      save();
      throw err;
    }
    if (e.status === 'INACTIVE') {
      hist(false, 'ACCOUNT_INACTIVE');
      save();
      throw fail('ACCOUNT_INACTIVE', 'Account inactive', 403);
    }
    if (!channelsOf(ws, e.id).includes(channel)) {
      hist(false, 'CHANNEL_NOT_ALLOWED');
      save();
      throw fail('CHANNEL_NOT_ALLOWED', `This account cannot sign in on ${channel}`, 403, { allowed: channelsOf(ws, e.id) });
    }
    delete state.failures[key];
    hist(true);
    const s = openSession('tenant', e.id, req, t.id);
    s.method = method;
    const out = issue(s);
    save();
    return out;
  };

  const tenantSession = (req: MockRequest) => {
    const s = authed(req, 'tenant');
    const ws = getWs(s.tenantId!);
    const e = ws.employees.find((x) => x.id === s.subjectId);
    if (!e) throw fail('UNAUTHENTICATED', 'User no longer exists', 401);
    return { s, ws, e };
  };

  /** Admin endpoints: a tenant ORG_ADMIN session, or (sample-data persona view, no token) the hub's current tenant. */
  const adminContext = (req: MockRequest): { tenantId: string; ws: Workspace; actor?: Employee } => {
    if (req.headers.get('Authorization')) {
      const { s, ws, e } = tenantSession(req);
      if (!isAdmin(ws, e.id)) throw fail('FORBIDDEN', 'Requires the ORG_ADMIN role', 403);
      return { tenantId: s.tenantId!, ws, actor: e };
    }
    const tenantId = useSession.getState().tenantId;
    return { tenantId, ws: getWs(tenantId) };
  };

  const deviceDto = (ws: Workspace, d: Device) => {
    const e = ws.employees.find((x) => x.id === d.employeeId);
    const rv = state.devices[d.id];
    return {
      id: d.id,
      user: { id: d.employeeId, name: e?.fullName ?? '—', employeeCode: e?.employeeCode ?? null },
      platform: d.os === 'IOS' ? 'ios' : 'android',
      model: d.model,
      osVersion: d.osVersion.replace(/^(android|ios)\s*/i, ''),
      appVersion: d.appVersion,
      appBuild: Number(d.appVersion.replace(/\D/g, '')) || null,
      status: deviceStatus(d),
      lastSeenAt: d.lastSeenAt,
      createdAt: d.boundAt,
      revokedAt: rv?.revokedAt ?? null,
      revokeReason: rv?.reason ?? null,
      wipeRequested: Boolean(d.wipeRequested),
      deviceLimit: deviceLimitOf(ws, d.employeeId),
      rooted: d.rooted,
      mockLocationDetected: d.mockLocationDetected,
    };
  };

  const syntheticSessions = (ws: Workspace): AdminSessionDto[] =>
    ws.devices
      .filter((d) => d.status === 'ACTIVE' && !state.syntheticRevoked.includes(`ses_dev_${d.id}`))
      .map((d) => {
        const e = ws.employees.find((x) => x.id === d.employeeId);
        return { id: `ses_dev_${d.id}`, userId: d.employeeId, channel: 'MOBILE' as const, deviceId: d.id, method: 'OTP', createdAt: d.boundAt, lastUsedAt: d.lastSeenAt, ip: ipFor(d.id), userAgent: `Beatplan/${d.appVersion} (${d.os === 'IOS' ? 'iOS' : 'Android'} ${d.osVersion}; ${d.model})`, user: { id: d.employeeId, name: e?.fullName ?? '—', employeeCode: e?.employeeCode ?? null } };
      });

  /* ---------------- platform ---------------- */
  const platformUsers = () => usePlatform.getState().platformUsers;
  const platformUserByEmail = (email: string): LocalPlatformUser | undefined => {
    const e = email.trim().toLowerCase();
    if (e === MOCK_DEV.platformEmail) return platformUsers().find((u) => u.status === 'ACTIVE') ?? platformUsers()[0];
    return platformUsers().find((u) => u.email.toLowerCase() === e);
  };
  /** Platform role keys (contract §0) of a sample platform user. */
  const platformRoleKeys = (u: LocalPlatformUser): string[] => (u.roles?.length ? [...u.roles] : ['PLATFORM_VIEWER']);
  const platformDto = (u: LocalPlatformUser) => ({ id: u.id, name: u.name, email: u.email, roles: platformRoleKeys(u) });
  const assertWeb = (req: MockRequest) => {
    if (channelOf(req) !== 'WEB') throw fail('CHANNEL_NOT_ALLOWED', 'Platform accounts sign in on the web only', 403);
  };

  server
    /* ---- platform auth ---- */
    .on('POST', '/platform/auth/login', (req) => {
      assertWeb(req);
      const b = body<{ email: string; password: string }>(req);
      const email = str(b.email).toLowerCase();
      const u = platformUserByEmail(email);
      const key = lockKey('platform', '-', u?.id ?? email);
      assertNotLocked(key);
      const expected = u ? (state.passwords[`platform:${u.id}`] ?? MOCK_DEV.platformPassword) : null;
      if (!u || b.password !== expected) throw recordFailure(key);
      if (u.status !== 'ACTIVE') throw fail('ACCOUNT_INACTIVE', 'Account inactive', 403);
      delete state.failures[key];
      const s = openSession('platform', u.id, req);
      const out = { ...issue(s), user: platformDto(u) };
      save();
      return out;
    })
    .on('POST', '/platform/auth/refresh', (req) => (assertWeb(req), refresh(req, 'platform')))
    .on('POST', '/platform/auth/logout', (req) => logout(req, 'platform'))
    .on('GET', '/platform/auth/me', (req) => {
      const s = authed(req, 'platform');
      const u = platformUsers().find((x) => x.id === s.subjectId);
      if (!u) throw fail('UNAUTHENTICATED', 'User not found', 401);
      save();
      return platformDto(u);
    })
    .on('GET', '/platform/auth/sessions', (req) => {
      const s = authed(req, 'platform');
      save();
      return state.sessions.filter((x) => x.realm === 'platform' && x.subjectId === s.subjectId && !x.revokedAt).map((x) => sessionDto(x, s.id));
    })
    .on('DELETE', '/platform/auth/sessions/:id', (req) => {
      const s = authed(req, 'platform');
      const target = state.sessions.find((x) => x.id === req.params.id && x.realm === 'platform' && x.subjectId === s.subjectId && !x.revokedAt);
      if (!target) throw fail('NOT_FOUND', 'Session not found', 404);
      revokeSession(target, 'revoked by user');
      save();
      return { revoked: true };
    })
    .on('POST', '/platform/auth/password/forgot', (req) => {
      const u = platformUserByEmail(str(body<{ email: string }>(req).email));
      if (u) {
        const tok = token('reset');
        state.resetTokens[tok] = { userId: u.id, exp: now() + MOCK_POLICY.resetTtl * 1000 };
        state.lastResetLink = `/sa/reset-password?token=${encodeURIComponent(tok)}`;
        save();
      }
      return { sent: true };
    })
    .on('POST', '/platform/auth/password/reset', (req) => {
      const b = body<{ token: string; newPassword: string }>(req);
      const entry = state.resetTokens[str(b.token)];
      if (!entry || entry.exp <= now()) throw fail('VALIDATION_FAILED', 'The reset link is invalid or has expired', 400, { fields: { token: 'invalid' } });
      checkPolicy(String(b.newPassword ?? ''), PLATFORM_PASSWORD_POLICY);
      state.passwords[`platform:${entry.userId}`] = String(b.newPassword);
      delete state.resetTokens[str(b.token)];
      state.sessions.filter((x) => x.realm === 'platform' && x.subjectId === entry.userId).forEach((x) => revokeSession(x, 'password reset'));
      for (const k of Object.keys(state.failures)) if (k.startsWith('platform:')) delete state.failures[k];
      save();
      return { reset: true };
    })

    /* ---- tenant auth ---- */
    .on('POST', '/auth/discover', (req) => {
      // §11.9.9 (SEC2-M3): per-IP ceiling over all look-ups (the browser is one IP); the server's throttler answers a
      // bare 429 RATE_LIMITED without retryAfterSeconds.
      const t0 = now();
      lookups.splice(0, lookups.length, ...lookups.filter((x) => x > t0 - MOCK_POLICY.lookupTtl * 1000));
      if (lookups.length >= MOCK_POLICY.lookupIpMax) throw fail('RATE_LIMITED', 'Too many requests, slow down', 429);
      lookups.push(t0);
      const b = body<{ orgCode: string; email: string }>(req);
      const t = b.email ? tenantByEmail(str(b.email)) : tenantByCode(str(b.orgCode));
      if (!t) throw fail('NOT_FOUND', 'Organization not found', 404);
      assertTenantOpen(t);
      const orgCode = b.email ? (str(b.email).toLowerCase().endsWith(`@${MOCK_DEV.orgEmailDomain}`) ? MOCK_DEV.orgCode : t.code) : str(b.orgCode).toUpperCase();
      // Phase 3: branding (live Super Admin branding when the platform mock knows the organization) and country.
      const brand = mockTenantBranding(t.id);
      return {
        tenantName: t.name,
        orgCode,
        loginMethods: ['PASSWORD', 'OTP'],
        passwordPolicy: DEFAULT_PASSWORD_POLICY,
        branding: brand?.branding ?? { primaryColor: t.branding.primary, secondaryColor: t.branding.secondary || null, logoUrl: null, appName: t.branding.appName || null },
        country: brand?.country ?? t.country,
      };
    })
    .on('POST', '/auth/password/login', (req) => {
      const b = body<{ orgCode: string; identifier: string; password: string }>(req);
      const t = tenantByCode(str(b.orgCode));
      return tenantLogin(req, t, str(b.identifier), 'PASSWORD', (e) => b.password === (state.passwords[pwKey(t!.id, e.id)] ?? MOCK_DEV.password));
    })
    .on('POST', '/auth/otp/request', (req) => otpSend(req, 'login'))
    .on('POST', '/auth/otp/resend', (req) => otpSend(req, 'login'))
    .on('POST', '/auth/otp/verify', (req) => {
      const b = body<{ orgCode: string; mobile: string; otp: string }>(req);
      const t = tenantByCode(str(b.orgCode));
      const sent = t ? state.otps[`login:${t.id}:${str(b.mobile)}`] : undefined;
      return tenantLogin(req, t, str(b.mobile), 'OTP', () => Boolean(sent && now() - sent.sentAt < MOCK_POLICY.otpTtl * 1000 && str(b.otp) === MOCK_DEV.otp));
    })
    .on('POST', '/auth/refresh', (req) => refresh(req, 'tenant'))
    .on('POST', '/auth/logout', (req) => logout(req, 'tenant'))
    .on('POST', '/auth/password/forgot', (req) => otpSend(req, 'reset'))
    .on('POST', '/auth/password/reset', (req) => {
      const b = body<{ orgCode: string; mobile: string; otp: string; newPassword: string }>(req);
      const t = tenantByCode(str(b.orgCode));
      const sent = t ? state.otps[`reset:${t.id}:${str(b.mobile)}`] : undefined;
      if (!t || !sent || now() - sent.sentAt > MOCK_POLICY.otpTtl * 1000 || str(b.otp) !== MOCK_DEV.otp) throw fail('INVALID_CREDENTIALS', 'Invalid or expired code', 401);
      checkPolicy(String(b.newPassword ?? ''));
      const ws = ensureWorkspace(t.id);
      const e = findEmployee(t, ws, str(b.mobile));
      if (!e) throw fail('INVALID_CREDENTIALS', 'Invalid or expired code', 401);
      state.passwords[pwKey(t.id, e.id)] = String(b.newPassword);
      delete state.otps[`reset:${t.id}:${str(b.mobile)}`];
      delete state.failures[lockKey('tenant', t.id, e.id)];
      state.sessions.filter((x) => x.realm === 'tenant' && x.subjectId === e.id).forEach((x) => revokeSession(x, 'password reset'));
      save();
      return { reset: true };
    })
    .on('POST', '/auth/password/change', (req) => {
      const { ws, e } = tenantSession(req);
      const b = body<{ currentPassword: string; newPassword: string }>(req);
      const tenantId = state.sessions.find((x) => x.id === currentSessionId(req))?.tenantId ?? '';
      if (b.currentPassword !== (state.passwords[pwKey(tenantId, e.id)] ?? MOCK_DEV.password)) throw fail('INVALID_CREDENTIALS', 'Current password is wrong', 401);
      checkPolicy(String(b.newPassword ?? ''));
      state.passwords[pwKey(tenantId, e.id)] = String(b.newPassword);
      // Like the backend: every other session of the user is signed out; the current one stays.
      const current = currentSessionId(req);
      state.sessions.filter((x) => x.realm === 'tenant' && x.subjectId === e.id && x.id !== current).forEach((x) => revokeSession(x, 'password changed'));
      void ws;
      save();
      return { changed: true };
    })
    .on('GET', '/auth/me', (req) => {
      const { s, ws, e } = tenantSession(req);
      const t = tenants().find((x) => x.id === s.tenantId)!;
      save();
      return {
        user: { id: e.id, name: e.fullName, mobile: e.mobile, email: e.email, employeeCode: e.employeeCode, profileConfirmedAt: null },
        tenant: {
          id: t.id,
          name: t.name,
          orgCode: t.code,
          status: t.status,
          timezone: ws.localization?.timezone ?? 'Asia/Kolkata',
          // §11.9: always sent; the organization settings mock supplies the tenant's values when installed.
          formats: {
            timezone: ws.localization?.timezone ?? 'Asia/Kolkata',
            dateFormat: 'DD/MM/YYYY',
            timeFormat: 'HH:mm',
            currency: 'INR',
            locale: 'en',
            language: 'en',
            distanceUnit: 'KM',
            weekStart: 1,
            ...(meFormats?.(t.id) ?? {}),
          },
        },
        channels: channelsOf(ws, e.id),
        roles: roleKeysOf(ws, e),
        // Phase 4 (§8): effective permissions, scope and the authorization version.
        ...(authzProvider ? (({ permissions, dataScope, authzVersion, scopesByPermission }) => ({ permissions, dataScope, authzVersion, ...(scopesByPermission ? { scopesByPermission } : {}) }))(authzProvider.authz(t.id, e.id)) : {}),
        ...(meHierarchy ? { hierarchy: meHierarchy(t.id, e.id) } : {}),
      };
    })
    .on('GET', '/auth/sessions', (req) => {
      const { s } = tenantSession(req);
      save();
      return state.sessions.filter((x) => x.realm === 'tenant' && x.subjectId === s.subjectId && x.tenantId === s.tenantId && !x.revokedAt).map((x) => sessionDto(x, s.id));
    })
    .on('DELETE', '/auth/sessions/:id', (req) => {
      const { s } = tenantSession(req);
      const target = state.sessions.find((x) => x.id === req.params.id && x.realm === 'tenant' && x.subjectId === s.subjectId && !x.revokedAt);
      if (!target) throw fail('NOT_FOUND', 'Session not found', 404);
      revokeSession(target, 'revoked by user');
      save();
      return { revoked: true };
    })

    /* ---- admin: devices, sessions, login history ---- */
    .on('GET', '/admin/devices', (req) => {
      const { ws } = adminContext(req);
      const userId = req.query.get('userId');
      const status = req.query.get('status');
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      const pageSize = Math.min(500, Math.max(1, Number(req.query.get('pageSize')) || 50));
      const rows = ws.devices
        .filter((d) => (!userId || d.employeeId === userId) && (!status || deviceStatus(d) === status))
        .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
        .map((d) => deviceDto(ws, d));
      return mockPage(rows, page, pageSize);
    })
    .on('POST', '/admin/devices/:id/revoke', (req) => {
      const { ws, tenantId, actor } = adminContext(req);
      const b = body<{ reason: string; wipe: boolean }>(req);
      const reason = str(b.reason);
      if (reason.length < 3) throw fail('VALIDATION_FAILED', 'A reason is required', 400, { fields: { reason: 'required' } });
      const d = ws.devices.find((x) => x.id === req.params.id);
      if (!d) throw fail('NOT_FOUND', 'Device not found', 404);
      if (d.status !== 'ACTIVE') throw fail('INVALID_TRANSITION', 'Device is not active', 409);
      const wipe = Boolean(b.wipe);
      const emp = ws.employees.find((x) => x.id === d.employeeId);
      const ok = mutateWs(
        (draft) => {
          const x = draft.devices.find((y) => y.id === d.id);
          if (!x) throw new Error('Device not found');
          x.status = 'REVOKED';
          x.wipeRequested = wipe;
          x.isPrimary = false;
          draft.employees.find((y) => y.id === d.employeeId)?.history.unshift({ id: uid('hist'), at: iso(), field: 'DEVICE', from: `${d.model} (active)`, to: wipe ? 'Revoked — wipe requested' : 'Revoked', by: actor?.fullName ?? 'Org admin' });
        },
        { tenantId, quiet: true, audit: { module: 'Devices', action: wipe ? 'device.revoked_wipe' : 'device.revoked', target: `${emp?.fullName ?? 'Employee'} — ${d.model}`, before: { status: d.status }, after: { status: 'REVOKED', wipeRequested: wipe }, reason } },
      );
      if (!ok) throw fail('TENANT_SUSPENDED', 'This organization is read-only', 403, { status: 'READ_ONLY' });
      state.devices[d.id] = { revokedAt: iso(), reason };
      state.sessions.filter((x) => x.deviceId === d.id).forEach((x) => revokeSession(x, 'device revoked'));
      state.syntheticRevoked.push(`ses_dev_${d.id}`);
      save();
      const next = getWs(tenantId).devices.find((x) => x.id === d.id)!;
      return deviceDto(getWs(tenantId), next);
    })
    .on('POST', '/admin/devices/:id/reactivate', (req) => {
      const { ws, tenantId, actor } = adminContext(req);
      const reason = str(body<{ reason: string }>(req).reason);
      if (!reason) throw fail('VALIDATION_FAILED', 'A reason is required', 400, { fields: { reason: 'required' } });
      const d = ws.devices.find((x) => x.id === req.params.id);
      if (!d) throw fail('NOT_FOUND', 'Device not found', 404);
      if (deviceStatus(d) !== 'REVOKED') throw fail('INVALID_TRANSITION', 'Only a revoked device can be reactivated', 409, { status: deviceStatus(d) });
      const max = deviceLimitOf(ws, d.employeeId).maxDevices;
      if (ws.devices.filter((x) => x.employeeId === d.employeeId && x.status === 'ACTIVE').length >= max) throw fail('DEVICE_LIMIT_REACHED', 'The user already has the maximum number of active devices', 403, { maxDevices: max });
      const emp = ws.employees.find((x) => x.id === d.employeeId);
      const ok = mutateWs(
        (draft) => {
          const x = draft.devices.find((y) => y.id === d.id);
          if (!x) throw new Error('Device not found');
          x.status = 'ACTIVE';
          x.wipeRequested = false;
          draft.employees.find((y) => y.id === d.employeeId)?.history.unshift({ id: uid('hist'), at: iso(), field: 'DEVICE', from: `${d.model} (${d.status.toLowerCase()})`, to: 'Reactivated', by: actor?.fullName ?? 'Org admin' });
        },
        { tenantId, quiet: true, audit: { module: 'Devices', action: 'device.reactivated', target: `${emp?.fullName ?? 'Employee'} — ${d.model}`, before: { status: d.status }, after: { status: 'ACTIVE' }, reason } },
      );
      if (!ok) throw fail('TENANT_SUSPENDED', 'This organization is read-only', 403, { status: 'READ_ONLY' });
      delete state.devices[d.id];
      save();
      return deviceDto(getWs(tenantId), getWs(tenantId).devices.find((x) => x.id === d.id)!);
    })
    .on('GET', '/admin/users/:id/login-history', (req) => {
      const { ws, tenantId } = adminContext(req);
      const e = ws.employees.find((x) => x.id === req.params.id);
      if (!e) throw fail('NOT_FOUND', 'User not found', 404);
      const recorded = state.history.filter((h) => h.userId === e.id && h.tenantId === tenantId);
      // Sample history derived from the user's devices so the drawer is not empty in the demo.
      const ident = maskIdentifier(e.mobile);
      const sample = ws.devices
        .filter((d) => d.employeeId === e.id)
        .flatMap((d) => [
          { id: `lh_${d.id}_seen`, identifier: ident, createdAt: d.lastSeenAt, success: true, method: 'OTP', channel: 'MOBILE', ip: ipFor(d.id), userAgent: `Beatplan/${d.appVersion} (${d.model})`, deviceId: d.id, failureReason: null },
          { id: `lh_${d.id}_bound`, identifier: ident, createdAt: d.boundAt, success: true, method: 'OTP', channel: 'MOBILE', ip: ipFor(`${d.id}b`), userAgent: `Beatplan/${d.appVersion} (${d.model})`, deviceId: d.id, failureReason: null },
        ]);
      const rows = [...recorded.map(({ tenantId: _t, userId: _u, ...r }) => r), ...sample].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const page = Math.max(1, Number(req.query.get('page')) || 1);
      return mockPage(rows, page, 50);
    })
    .on('GET', '/admin/sessions', (req) => {
      const { ws, tenantId } = adminContext(req);
      const userId = req.query.get('userId');
      const current = currentSessionId(req);
      const real = state.sessions
        .filter((x) => x.realm === 'tenant' && x.tenantId === tenantId && !x.revokedAt)
        .map((x): AdminSessionDto => {
          const e = ws.employees.find((y) => y.id === x.subjectId);
          return { id: x.id, userId: x.subjectId, channel: x.channel, deviceId: x.deviceId ?? null, method: x.method ?? null, createdAt: x.createdAt, lastUsedAt: x.lastUsedAt, ip: x.ip, userAgent: x.userAgent, user: { id: x.subjectId, name: e?.fullName ?? '—', employeeCode: e?.employeeCode ?? null } };
        });
      void current;
      return [...real, ...syntheticSessions(ws)].filter((s) => !userId || s.userId === userId).sort((a, b) => (b.lastUsedAt ?? '').localeCompare(a.lastUsedAt ?? ''));
    })
    .on('POST', '/admin/sessions/:id/revoke', (req) => {
      const { tenantId } = adminContext(req);
      const reason = str(body<{ reason: string }>(req).reason);
      if (reason.length < 3) throw fail('VALIDATION_FAILED', 'A reason is required', 400, { fields: { reason: 'required' } });
      const id = req.params.id;
      if (id.startsWith('ses_dev_')) {
        if (state.syntheticRevoked.includes(id)) throw fail('NOT_FOUND', 'Session not found', 404);
        state.syntheticRevoked.push(id);
      } else {
        const s = state.sessions.find((x) => x.id === id && x.realm === 'tenant' && x.tenantId === tenantId && !x.revokedAt);
        if (!s) throw fail('NOT_FOUND', 'Session not found', 404);
        revokeSession(s, reason);
      }
      save();
      return { revoked: true };
    });

  function otpSend(req: MockRequest, purpose: 'login' | 'reset') {
    const b = body<{ orgCode: string; mobile: string }>(req);
    const t = tenantByCode(str(b.orgCode));
    if (!t) throw fail('NOT_FOUND', 'Organization not found', 404);
    assertTenantOpen(t);
    const mobile = str(b.mobile);
    if (!/^[6-9]\d{9}$/.test(mobile)) throw fail('VALIDATION_FAILED', 'Expected a 10-digit mobile number', 400, { fields: { mobile: 'invalid' } });
    // C7: an unregistered mobile gets the same 200 (no enumeration); the failure comes at verify.
    const key = `${purpose}:${t.id}:${mobile}`;
    const prev = state.otps[key];
    if (prev && now() - prev.sentAt < MOCK_POLICY.otpResend * 1000) {
      throw fail('RATE_LIMITED', 'Wait before requesting another code', 429, { retryAfterSeconds: Math.ceil((prev.sentAt + MOCK_POLICY.otpResend * 1000 - now()) / 1000) });
    }
    state.otps[key] = { sentAt: now() };
    save();
    return { resendAfterSeconds: MOCK_POLICY.otpResend, expiresInSeconds: MOCK_POLICY.otpTtl };
  }

  return {
    /** Phase 3 mock: the platform user of a request (null = sample-data persona view without a token). */
    platformCaller(req: MockRequest): { id: string; name: string; roles: string[] } | null {
      if (!req.headers.get('Authorization')) return null;
      const s = authed(req, 'platform');
      const u = platformUsers().find((x) => x.id === s.subjectId);
      if (!u) throw fail('UNAUTHENTICATED', 'User not found', 401);
      save();
      return { id: u.id, name: u.name, roles: platformRoleKeys(u) };
    },
    /** E1 mock: disabling a platform user ends all their platform sessions. */
    revokePlatformSessions(platformUserId: string): number {
      const live = state.sessions.filter((x) => x.realm === 'platform' && x.subjectId === platformUserId && !x.revokedAt);
      live.forEach((x) => revokeSession(x, 'platform user disabled'));
      save();
      return live.length;
    },
    /**
     * Phase 4 mock: the tenant user of a request — from the bearer token, or (sample-data persona view, no token) the
     * hub's current organization and persona.
     */
    tenantCaller(req: MockRequest): { tenantId: string; userId: string; viaToken: boolean } {
      if (req.headers.get('Authorization')) {
        const { s } = tenantSession(req);
        save();
        return { tenantId: s.tenantId!, userId: s.subjectId, viaToken: true };
      }
      const { tenantId, userId } = useSession.getState();
      return { tenantId, userId, viaToken: false };
    },
    /** Phase 4 mock: end a user's tenant sessions on channels they no longer have; returns how many ended. */
    revokeTenantSessions(tenantId: string, userId: string, keep: Channel[]): number {
      const live = state.sessions.filter((x) => x.realm === 'tenant' && x.tenantId === tenantId && x.subjectId === userId && !x.revokedAt && !keep.includes(x.channel));
      live.forEach((x) => revokeSession(x, 'login channel removed'));
      if (live.length) save();
      return live.length;
    },
    /** Phase 3 mock: the organization of an `/admin/*` request. */
    adminTenant(req: MockRequest): string {
      return adminContext(req).tenantId;
    },
    /** Dev-only mock e-mail outbox: the last platform reset link. */
    lastResetLink: () => state.lastResetLink ?? null,
    reset() {
      state = empty();
      save();
    },
    /** Test hook: inspect the state. */
    state: () => state,
  };
}

export type MockAuth = ReturnType<typeof installMockAuth>;
