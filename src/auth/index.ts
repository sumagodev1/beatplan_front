/**
 * Web auth service (Phase 2): two separate realms — platform (Super Admin) and tenant (organization).
 * See realm.ts for token handling. In VITE_API_MODE=mock the in-browser mock of the contract answers.
 */
import { apiConfig, mockServer } from '@/api';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { switchTenant } from '@/hooks';
import { getWs } from '@/store/workspaces';
import { saveJSON } from '@/store/persist';
import { createAuthRealm, type KeyValueStorage, type SignOutReason } from './realm';
import { platformUserSchema, tenantMeSchema, type PlatformUser, type TenantMe } from './schemas';
import { installMockAuth, MOCK_DEV, type MockAuth } from './mock/mockAuth';
import { claimTab } from './tabClaim';
import { installPlatformMock } from '@/features/platform/mock';
import type { PortalKey } from '@/store/session';

export * from './realm';
export * from './schemas';
export { authErrorView, type AuthErrorView } from './errorView';
export { passwordFieldError, passwordPolicyHint } from './passwordPolicy';

export const isMockMode = apiConfig.mode === 'mock';

/** In mock mode: the mock auth backend (dev outbox, reset). */
export const mockAuth: MockAuth | null = isMockMode ? installMockAuth(mockServer) : null;
/** In mock mode: the Phase 3 platform / subscription / entitlement mock (same in-browser server). */
if (mockAuth) installPlatformMock(mockServer, mockAuth);

const memory = new Map<string, string>();
const tabStorage: KeyValueStorage =
  typeof sessionStorage !== 'undefined'
    ? sessionStorage
    : { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) };

const transport = isMockMode ? mockServer.fetch : undefined;

/** Point the sample-data portals at the signed-in organization user, when it exists locally (mock mode). */
export function syncLocalTenantSession(me: TenantMe) {
  const tenants = usePlatform.getState().tenants;
  const t = tenants.find((x) => x.id === me.tenant.id) ?? tenants.find((x) => x.code.toUpperCase() === me.tenant.orgCode.toUpperCase());
  if (!t) return;
  const ws = getWs(t.id);
  const e =
    ws.employees.find((x) => x.id === me.user.id) ??
    ws.employees.find((x) => (me.user.mobile && x.mobile === me.user.mobile) || (me.user.email && x.email.toLowerCase() === me.user.email.toLowerCase()));
  switchTenant(t.id, e?.id);
}

export const platformAuth = createAuthRealm<PlatformUser>({
  kind: 'platform',
  baseUrl: apiConfig.baseUrl,
  fetch: transport,
  timeoutMs: apiConfig.timeoutMs,
  maxRetries: apiConfig.maxRetries,
  storage: tabStorage,
  paths: { refresh: '/platform/auth/refresh', logout: '/platform/auth/logout', me: '/platform/auth/me' },
  meSchema: platformUserSchema,
  onSignedIn: (u) => {
    const local = usePlatform.getState().platformUsers.find((x) => x.id === u.id || x.email.toLowerCase() === u.email.toLowerCase());
    if (local) useSession.setState({ platformUserId: local.id });
  },
});

/** Tenant sessions on the web must include the WEB channel (CHANNEL_NOT_ALLOWED otherwise). */
export function acceptTenantUser(me: TenantMe): SignOutReason | null {
  return me.channels.includes('WEB') ? null : 'CHANNEL_NOT_ALLOWED';
}

export const tenantAuth = createAuthRealm<TenantMe>({
  kind: 'tenant',
  baseUrl: apiConfig.baseUrl,
  fetch: transport,
  timeoutMs: apiConfig.timeoutMs,
  maxRetries: apiConfig.maxRetries,
  storage: tabStorage,
  paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
  meSchema: tenantMeSchema,
  accept: acceptTenantUser,
  onSignedIn: syncLocalTenantSession,
});

/**
 * Restore both realms from this tab's refresh tokens (called once at startup). The tab first claims the stored
 * tokens (see tabClaim.ts): a duplicated tab must not share the original tab's rotating refresh token, so it drops
 * the copied tokens locally (no server logout — the original tab keeps its session) and asks for a fresh sign-in.
 */
export async function bootstrapAuth() {
  const claim = await claimTab(tabStorage);
  if (claim === 'copy') {
    for (const realm of [platformAuth, tenantAuth]) if (realm.hasRefreshToken()) realm.signOut('NEW_TAB');
  }
  await Promise.all([platformAuth.hydrate(), tenantAuth.hydrate()]);
}

/**
 * Sample-data persona flow (mock mode only): the hub and persona switcher open portals without a
 * server session, exactly as before Phase 2. In live mode only real sessions open portals.
 */
export function demoAccessAllowed(webSignedIn: boolean): boolean {
  return isMockMode && webSignedIn;
}

/** End the sample-data persona access too, persisted at once (a reload right after must not reopen portals). */
function endDemoAccess() {
  useSession.setState({ webSignedIn: false });
  saveJSON('session', useSession.getState());
}

export async function signOutTenant() {
  endDemoAccess();
  await tenantAuth.logout();
}

export async function signOutPlatform() {
  endDemoAccess();
  await platformAuth.logout();
}

export type TenantPortal = Exclude<PortalKey, 'SUPER_ADMIN' | 'MOBILE'>;

/**
 * Which web portals a signed-in tenant user may open, from the role keys of `/auth/me`. One data map (in
 * priority order: the first portal of the highest role is the landing page); Phase 4 replaces it with the
 * permission → portal calculation. Unknown role keys open nothing.
 */
export const ROLE_PORTALS: readonly { role: string; portals: TenantPortal[] }[] = [
  { role: 'ORG_ADMIN', portals: ['ORG'] },
  { role: 'MANAGER', portals: ['MANAGER', 'EMPLOYEE'] },
  { role: 'FIELD_EMPLOYEE', portals: ['EMPLOYEE'] },
];

export const TENANT_PORTAL_PATH: Record<TenantPortal, string> = { ORG: '/org', MANAGER: '/mgr', EMPLOYEE: '/me' };

/** Portals the user may open, in landing priority order. */
export function tenantPortals(me: TenantMe | null): TenantPortal[] {
  const keys = new Set(me?.roles.map((r) => r.key) ?? []);
  const out: TenantPortal[] = [];
  for (const r of ROLE_PORTALS) if (keys.has(r.role)) for (const p of r.portals) if (!out.includes(p)) out.push(p);
  return out;
}

export function canOpenPortal(me: TenantMe | null, portal: TenantPortal): boolean {
  return tenantPortals(me).includes(portal);
}

/** Default landing portal for a tenant user (`/me` when no role grants a portal: the guard then explains). */
export function tenantHome(me: TenantMe | null): string {
  return TENANT_PORTAL_PATH[tenantPortals(me)[0] ?? 'EMPLOYEE'];
}

/** Only same-app paths under the realm's portals are accepted as a post-login return target. */
export function safeNext(next: string | null | undefined, realm: 'platform' | 'tenant'): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return null;
  const allowed = realm === 'platform' ? /^\/sa(\/|$|\?)/ : /^\/(org|mgr|me)(\/|$|\?)/;
  if (!allowed.test(next)) return null;
  if (/^\/sa\/(login|forgot-password|reset-password)/.test(next)) return null;
  return next;
}

/** Development credentials shown on the sign-in pages in mock mode (from the contract's dev seed). */
export const MOCK_DEV_HINTS: { tenant: [string, string][]; platform: [string, string][] } = {
  tenant: [
    ['Org code', `${MOCK_DEV.orgCode} (or any sample code, e.g. NOVACP)`],
    ['Work e-mail', `anyone@${MOCK_DEV.orgEmailDomain}`],
    ['Org admin', `${MOCK_DEV.orgAdmin} / ${MOCK_DEV.orgAdminMobile}`],
    ['Manager', MOCK_DEV.manager],
    ['Field employee', `${MOCK_DEV.fieldEmployee} (mobile app only)`],
    ['Password', MOCK_DEV.password],
    ['OTP', MOCK_DEV.otp],
  ],
  platform: [
    ['E-mail', MOCK_DEV.platformEmail],
    ['Password', MOCK_DEV.platformPassword],
  ],
};
export * from './routing';
