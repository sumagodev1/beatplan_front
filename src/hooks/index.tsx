import { useEffect, useMemo } from 'react';
import { holdsKey } from '@/lib/permKey';
import type { DataScope, Employee, Role, Tenant, Terminology, Workspace } from '@/types';
import { useSession, type PortalKey } from '@/store/session';
import { NO_TENANT, usePlatform } from '@/store/platform';
import { ensureWorkspace, useWorkspace, useWriteBlock } from '@/store/workspaces';
import { isOrgAdmin, scopedCustomerIds, scopedEmployeeIds, userPermissions, userRoles, userScope } from '@/lib/rbac';
import { injectTerms } from '@/lib/terminology';
import { setTermVars } from '@/i18n';
import { personaPermissions, usePersonaPermissionsEpoch } from '@/lib/personaPerms';
import { useServerAuthz } from '@/store/serverMe';
import { applyServerTerms, useServerTerms } from '@/store/serverTerms';
import { isLiveMode, useLiveTenant, type LiveUser } from '@/store/liveTenant';

/** Role names of the signed-in person from `/auth/me` (live mode): labels only, permissions come from the server. */
function liveRoles(u: LiveUser | null): Role[] {
  return (u?.roles ?? []).map((r) => ({ id: r.key, name: r.name, description: '', dataScope: 'OWN', permissions: [], policyOverride: {}, isSystem: false, isActive: true, color: '#64748b', createdAt: '' }));
}

export { useWorkspace, useWriteBlock };

/** Current tenant (organization context of the web/mobile portals). */
export function useTenant(): Tenant {
  const tenantId = useSession((s) => s.tenantId);
  const t = usePlatform((s) => s.tenants.find((x) => x.id === tenantId));
  const fallback = usePlatform((s) => s.tenants[0]);
  const live = useLiveTenant((s) => s.tenant);
  // Live mode: the signed-in organization from the server, never a sample one.
  if (isLiveMode()) return live ?? NO_TENANT;
  return t ?? fallback ?? NO_TENANT;
}

/**
 * Keep the session pointed at an organization that exists: after a clean start there is none, and
 * when the first one is onboarded the web portals should open it (as its Org Admin) automatically.
 */
export function useEnsureTenant(): boolean {
  const tenantId = useSession((s) => s.tenantId);
  const tenants = usePlatform((s) => s.tenants);
  const live = useLiveTenant((s) => s.tenant);
  const exists = isLiveMode() ? Boolean(live) : tenants.some((t) => t.id === tenantId);
  useEffect(() => {
    if (isLiveMode()) return;
    if (!exists && tenants[0]) switchTenant(tenants[0].id);
    else if (!exists && tenantId) useSession.setState({ tenantId: '', userId: '' });
  }, [exists, tenants, tenantId]);
  return exists;
}

/** The current workspace (alias). */
export const useWs = () => useWorkspace();

/** The employee the session is acting as in the tenant portals. */
export function useMe(): Employee {
  const ws = useWorkspace();
  const userId = useSession((s) => s.userId);
  return ws.employees.find((e) => e.id === userId) ?? ws.employees[0];
}

export interface PermissionView {
  perms: Set<string>;
  roles: Role[];
  scope: DataScope;
  isOrgAdmin: boolean;
  has: (key: string) => boolean;
  any: (...keys: string[]) => boolean;
}

export function permissionView(ws: Workspace, userId: string): PermissionView {
  // Mock mode: the persona's keys as the mock server grants them (renames + implied grants), plus the workspace keys.
  const fromMock = personaPermissions(ws.tenantId, userId);
  const perms = fromMock ? new Set([...userPermissions(ws, userId), ...fromMock]) : userPermissions(ws, userId);
  const admin = isOrgAdmin(ws, userId);
  return {
    perms,
    roles: userRoles(ws, userId),
    scope: userScope(ws, userId),
    isOrgAdmin: admin,
    has: (k) => admin || holdsKey(perms, k),
    any: (...keys) => admin || keys.some((k) => holdsKey(perms, k)),
  };
}

/**
 * Permission view from the server's effective authorization (`/auth/me`, PHASE4_CONTRACT §8): no implicit "admin
 * sees everything" — exactly the listed permissions.
 */
export function serverPermissionView(permissions: string[], dataScope: string | undefined, roles: Role[]): PermissionView {
  const perms = new Set(permissions);
  const scope = (['OWN', 'REPORTING_SUBTREE', 'TERRITORY_SUBTREE', 'ORG'].includes(dataScope ?? '') ? dataScope : 'OWN') as DataScope;
  return { perms, roles, scope, isOrgAdmin: false, has: (k) => holdsKey(perms, k), any: (...keys) => keys.some((k) => holdsKey(perms, k)) };
}

/**
 * Effective permissions of the current user. With a server session that carries permissions (Phase 4 `/auth/me`)
 * every page and button is gated by them; the sample-data persona view (mock mode, no session) uses the workspace's
 * union of roles (the RBAC mock mirrors its grants there).
 */
export function usePerms(): PermissionView {
  const ws = useWorkspace();
  const userId = useSession((s) => s.userId);
  const server = useServerAuthz((s) => s.authz);
  const liveUser = useLiveTenant((s) => s.user);
  const personaEpoch = usePersonaPermissionsEpoch();
  return useMemo(() => {
    if (server && isLiveMode()) return serverPermissionView(server.permissions, server.dataScope, liveRoles(liveUser));
    if (server) return serverPermissionView(server.permissions, server.dataScope, userRoles(ws, server.userId));
    return permissionView(ws, userId);
  }, [ws.roles, ws.employees, ws.assignments, userId, server, liveUser, personaEpoch]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Ids of employees / customers the current user may see (data scope engine). */
export function useScope() {
  const ws = useWorkspace();
  const userId = useSession((s) => s.userId);
  return useMemo(
    () => ({ employeeIds: scopedEmployeeIds(ws, userId), customerIds: scopedCustomerIds(ws, userId), scope: userScope(ws, userId) }),
    [ws.roles, ws.employees, ws.assignments, ws.nodes, ws.customers, userId], // eslint-disable-line react-hooks/exhaustive-deps
  );
}

/**
 * Tenant terminology (Outlet vs Doctor vs Site…): the server's effective terms of the signed-in organization
 * (`GET /me/terminology`, §11.9.2, loaded by the shell and refreshed when the configuration version moves) over the
 * workspace's terminology; the workspace alone while they are not loaded (or for another organization).
 */
export function useTerm(): Terminology & { t: (text: string) => string } {
  const ws = useWorkspace();
  const server = useServerTerms((s) => s.data);
  return useMemo(() => {
    const terms = server && server.tenantId === ws.tenantId ? applyServerTerms(ws.terminology, server) : ws.terminology;
    // UI review H1: `{customer}` / `{Beats}` … placeholders of every message follow the organization's terms.
    setTermVars(terms);
    return { ...terms, t: (text: string) => injectTerms(text, terms) };
  }, [ws.terminology, ws.tenantId, server]);
}

export function Can({ perm, children, fallback = null }: { perm: string | string[]; children: React.ReactNode; fallback?: React.ReactNode }) {
  const p = usePerms();
  const ok = Array.isArray(perm) ? p.any(...perm) : p.has(perm);
  return <>{ok ? children : fallback}</>;
}

/* ---------------- portals & deep links ---------------- */
export const PORTAL_BASE: Record<PortalKey, string> = {
  SUPER_ADMIN: '/sa',
  ORG: '/org',
  MANAGER: '/mgr',
  EMPLOYEE: '/me',
  MOBILE: '/m',
};

export const PORTAL_LABEL: Record<PortalKey, string> = {
  SUPER_ADMIN: 'Super Admin',
  ORG: 'Organization Admin',
  MANAGER: 'Manager',
  EMPLOYEE: 'Employee',
  MOBILE: 'Mobile app',
};

/** Map a notification/route key to a path inside a portal. */
const LINKS: Record<Exclude<PortalKey, 'SUPER_ADMIN'>, Record<string, string>> = {
  ORG: {
    approvals: '/org/approvals',
    tasks: '/org/tasks',
    'beat-plan': '/org/beat-plans',
    'beat-plans': '/org/beat-plans',
    devices: '/org/devices',
    tracking: '/org/tracking',
    settings: '/org/settings',
    leave: '/org/attendance?tab=leave',
    attendance: '/org/attendance',
    expenses: '/org/expenses',
    customers: '/org/customers',
    visits: '/org/visits',
    hierarchy: '/org/hierarchy',
    reports: '/org/reports',
    integrations: '/org/integrations',
    employees: '/org/employees',
  },
  MANAGER: {
    approvals: '/mgr/approvals',
    tasks: '/mgr/tasks',
    'beat-plan': '/mgr/plan-builder',
    'beat-plans': '/mgr/plan-builder',
    tracking: '/mgr/location',
    devices: '/mgr/team',
    settings: '/mgr',
    leave: '/mgr/approvals',
    attendance: '/mgr/attendance',
    expenses: '/mgr/approvals',
    customers: '/mgr/visits',
    visits: '/mgr/visits',
    reports: '/mgr/reports',
  },
  EMPLOYEE: {
    approvals: '/me',
    tasks: '/me/tasks',
    'beat-plan': '/me/beat-plan',
    'beat-plans': '/me/beat-plan',
    tracking: '/me',
    devices: '/me/profile',
    settings: '/me/profile',
    leave: '/me/leave',
    attendance: '/me/attendance',
    expenses: '/me/expenses',
    customers: '/me/visits',
    visits: '/me/visits',
  },
  MOBILE: {
    approvals: '/m/approvals',
    tasks: '/m/tasks',
    'beat-plan': '/m/beat',
    'beat-plans': '/m/beat',
    tracking: '/m/map',
    devices: '/m/profile',
    settings: '/m/profile',
    leave: '/m/attendance',
    attendance: '/m/attendance',
    expenses: '/m/expenses',
    customers: '/m/customers',
    visits: '/m/beat',
  },
};

export function resolveLink(portal: PortalKey, key?: string | null): string {
  if (portal === 'SUPER_ADMIN') return '/sa';
  const base = PORTAL_BASE[portal];
  if (!key) return base;
  if (key.startsWith('/')) return key;
  return LINKS[portal][key] ?? base;
}

/* ---------------- personas (demo "log in as") ---------------- */
export interface Persona {
  userId: string;
  name: string;
  roleName: string;
  scope: DataScope;
  suggestedPortal: PortalKey;
}

/** One representative active user per active role, in role order — lets the demo switch identities. */
export function personasOf(ws: Workspace): Persona[] {
  const out: Persona[] = [];
  const seen = new Set<string>();
  for (const role of ws.roles.filter((r) => r.isActive)) {
    const emp = ws.employees.find((e) => e.status === 'ACTIVE' && e.roleIds[0] === role.id && !seen.has(e.id)) ?? ws.employees.find((e) => e.status === 'ACTIVE' && e.roleIds.includes(role.id) && !seen.has(e.id));
    if (!emp) continue;
    seen.add(emp.id);
    const perms = userPermissions(ws, emp.id);
    const admin = isOrgAdmin(ws, emp.id);
    const suggestedPortal: PortalKey = admin || perms.has('portal.org.access') ? 'ORG' : perms.has('portal.manager.access') ? 'MANAGER' : 'EMPLOYEE';
    out.push({ userId: emp.id, name: emp.fullName, roleName: role.name, scope: role.dataScope, suggestedPortal });
  }
  return out;
}

/** Every active person, as switcher personas: one representative per role first, then everyone else. */
export function allPersonasOf(ws: Workspace): Persona[] {
  const out = personasOf(ws);
  const seen = new Set(out.map((p) => p.userId));
  for (const emp of ws.employees) {
    if (emp.status !== 'ACTIVE' || seen.has(emp.id)) continue;
    const role = ws.roles.find((r) => r.id === emp.roleIds[0]);
    const perms = userPermissions(ws, emp.id);
    const suggestedPortal: PortalKey = isOrgAdmin(ws, emp.id) || perms.has('portal.org.access') ? 'ORG' : perms.has('portal.manager.access') ? 'MANAGER' : 'EMPLOYEE';
    out.push({ userId: emp.id, name: emp.fullName, roleName: role?.name ?? 'No role', scope: role?.dataScope ?? 'OWN', suggestedPortal });
  }
  return out;
}

/** Switch the tenant context of the web portals; acts as that tenant's first Org Admin. */
export function switchTenant(tenantId: string, userId?: string) {
  const ws = ensureWorkspace(tenantId);
  const admin = ws.employees.find((e) => e.status === 'ACTIVE' && isOrgAdmin(ws, e.id)) ?? ws.employees[0];
  useSession.setState({ tenantId, userId: userId ?? admin?.id ?? 'emp_1' });
}

export function switchUser(userId: string) {
  useSession.setState({ userId });
}
