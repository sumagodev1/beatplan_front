/**
 * Web auth service (Phase 2): two separate realms — platform (Super Admin) and tenant (organization).
 * See realm.ts for token handling. In VITE_API_MODE=mock the in-browser mock of the contract answers.
 */
import { apiConfig, mockServer } from '@/api';
import { usePlatform } from '@/store/platform';
import { useSession } from '@/store/session';
import { useServerAuthz } from '@/store/serverMe';
import { useServerTerms } from '@/store/serverTerms';
import { switchTenant } from '@/hooks';
import { getWs } from '@/store/workspaces';
import { saveJSON } from '@/store/persist';
import { createAuthRealm, type KeyValueStorage, type SignOutReason } from './realm';
import { discoverResponseSchema, platformUserSchema, tenantMeSchema, tenantTimeZoneOf, type PlatformUser, type TenantMe } from './schemas';
import { setServerTimeZone } from '@/lib/time';
import { clearLiveSession, liveTenantOf, setLiveBranding, setLiveSession, useLiveTenant } from '@/store/liveTenant';
import { installMockAuth, MOCK_DEV, type MockAuth } from './mock/mockAuth';
import { claimTab } from './tabClaim';
import { createAuthzWatch } from './authzWatch';
import { installPlatformMock } from '@/features/platform/mock';
import { installRbacMock, mockRequirePermission } from '@/features/rbac/mock';
import { WEB_PORTAL_ACCESS } from '@/features/rbac/surfaces';
import type { PortalKey } from '@/store/session';

export * from './realm';
export * from './schemas';
export { authErrorView, type AuthErrorView } from './errorView';
export { passwordFieldError, passwordPolicyHint } from './passwordPolicy';

export const isMockMode = apiConfig.mode === 'mock';

/** In mock mode: the mock auth backend (dev outbox, reset). */
export const mockAuth: MockAuth | null = isMockMode ? installMockAuth(mockServer) : null;
/**
 * In mock mode: the Phase 4 RBAC mock (roles, permissions, scopes, policies, navigation) and the Phase 3 platform /
 * subscription / entitlement mock on the same in-browser server. The RBAC mock is installed first: its `/admin/roles`
 * and `/admin/users` handlers (roles, scope) answer before the Phase 3 ones.
 */
if (mockAuth) {
  installRbacMock(mockServer, mockAuth);
  installPlatformMock(mockServer, { ...mockAuth, requirePermission: (req, key) => mockRequirePermission(mockAuth, req, key) });
  // Phase 5: the hierarchy tree (also makes the RBAC mock's subtree scopes and reporting line follow the tree).
  // Review L8: loaded on demand, so live builds never load it; requests wait until its routes are installed.
  const auth = mockAuth;
  mockServer.gate(import('@/features/hierarchy/mock').then((m) => m.installHierarchyMock(mockServer, auth)));
  // Phase 6: masters, terminology, studio (entities / forms / workflows / approval rules), records and approvals.
  mockServer.gate(import('@/features/studio/mock').then((m) => m.installStudioMock(mockServer, auth)));
  // Phase 7: organization setup, people, territory, customers, beats (after the studio mock: it reads masters / custom fields).
  mockServer.gate(import('@/features/orgcore/mock').then((m) => m.installOrgCoreMock(mockServer, auth)));
  // Phase 8: planning, targets, exceptions (after the org-core mock: it reads customers, beats and calendars).
  mockServer.gate(import('@/features/planning/mock').then((m) => m.installPlanningMock(mockServer, auth)));
  // Phase 9: field execution and web monitoring (after the planning mock: visits link their plan items).
  mockServer.gate(import('@/features/fieldwork/mock').then((m) => m.installFieldworkMock(mockServer, auth)));
  // Phase 11: KPI definitions and the measure catalogue (reads target types, visit forms and outcomes of the studio mock).
  mockServer.gate(import('@/features/insights/mock').then((m) => m.installInsightsMock(mockServer, auth)));
  // Phase 11 W4: background exports of the customer list (reads the org-core customers and sends fieldwork notices).
  mockServer.gate(import('@/features/insights/exports/mock').then((m) => m.installExportsMock(mockServer, auth)));
}

const memory = new Map<string, string>();
const tabStorage: KeyValueStorage =
  typeof sessionStorage !== 'undefined'
    ? sessionStorage
    : { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) };

const transport = isMockMode ? mockServer.fetch : undefined;

/** Point the sample-data portals at the signed-in organization user, when it exists locally (mock mode). */
export function syncLocalTenantSession(me: TenantMe) {
  if (!isMockMode) {
    // Live mode: the shell starts from the server identity, never from browser sample data.
    setLiveSession(liveTenantOf(me.tenant), { id: me.user.id, name: me.user.name, mobile: me.user.mobile, email: me.user.email, employeeCode: me.user.employeeCode, roles: me.roles });
    useSession.setState({ tenantId: me.tenant.id, userId: me.user.id });
    void loadLiveBranding(me.tenant.orgCode);
    return;
  }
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

/** Branding (name, colours) of the live organization from `/auth/discover`; the defaults stay when it fails. */
async function loadLiveBranding(orgCode: string) {
  try {
    const res = await tenantAuth.anon.post('/auth/discover', { orgCode }, { schema: discoverResponseSchema, idempotencyKey: false });
    setLiveBranding(res.data.branding ?? {}, res.data.country);
  } catch {
    /* default branding */
  }
}

/** Audit P4-S10: `/auth/me` again on focus, every 60 s while visible and after a 403 (src/auth/authzWatch). */
export const authzWatch = createAuthzWatch(() => tenantAuth.reloadMe());

export const tenantAuth = createAuthRealm<TenantMe>({
  kind: 'tenant',
  baseUrl: apiConfig.baseUrl,
  fetch: authzWatch.wrapFetch(transport),
  timeoutMs: apiConfig.timeoutMs,
  maxRetries: apiConfig.maxRetries,
  storage: tabStorage,
  paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
  meSchema: tenantMeSchema,
  accept: acceptTenantUser,
  onSignedIn: syncLocalTenantSession,
});

/**
 * P11-C82: the person signed in now, for work that says whose it is (`forUserId`). Taken when the work begins, never when
 * it is sent: the server refuses it (409 PERSON_MISMATCH) if somebody else has signed in meanwhile.
 */
export const signedInUserId = (): string | undefined => tenantAuth.getState().user?.user.id;

/** Phase 4: mirror the server's effective authorization for the permission hooks (src/store/serverMe). */
tenantAuth.store.subscribe((s) => {
  if (!isMockMode && s.status === 'anonymous' && useLiveTenant.getState().tenant) clearLiveSession();
  if (s.status === 'anonymous' && useServerTerms.getState().data) useServerTerms.setState({ data: null });
  const u = s.status === 'authenticated' ? s.user : null;
  const next = u?.permissions ? { userId: u.user.id, permissions: u.permissions, dataScope: u.dataScope, scopes: u.scopesByPermission, channels: u.channels, authzVersion: u.authzVersion, roleKeys: u.roles.map((r) => r.key).sort() } : null;
  const cur = useServerAuthz.getState().authz;
  if (JSON.stringify(cur) !== JSON.stringify(next)) useServerAuthz.setState({ authz: next });
  // Phase 6 review H1: the organization's calendar day for the form engine comes from the server's time zone.
  setServerTimeZone(u ? tenantTimeZoneOf(u) : null);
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
 * Which web portals a signed-in tenant user may open: only the portal permissions of `/auth/me` (`PORTAL_PERMISSIONS` =
 * the access keys of the navigation surfaces, platform data; in landing priority order). No role-name mapping
 * (audit P4-S9): a session without permissions opens nothing.
 */
export const PORTAL_PERMISSIONS = WEB_PORTAL_ACCESS;

export const TENANT_PORTAL_PATH: Record<TenantPortal, string> = { ORG: '/org', MANAGER: '/mgr', EMPLOYEE: '/me' };

/** Portals the user may open, in landing priority order. */
export function tenantPortals(me: TenantMe | null): TenantPortal[] {
  const perms = new Set(me?.permissions ?? []);
  return PORTAL_PERMISSIONS.filter((p) => perms.has(p.permission)).map((p) => p.portal);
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
