/**
 * Live mode (VITE_API_MODE=live): the organization, manager and employee portals start from the server — the signed-in
 * user's organization (`/auth/me` tenant), its branding (`/auth/discover`) and the person — never from the browser's
 * sample data. The shell's shared hooks (useTenant, useWorkspace, useMe) read this instead of the sample platform:
 * the workspace is an empty, never-stored frame (default terminology and policy defaults, no records), and screens
 * not yet on the API show a neutral "being connected" state (src/app/screens.ts `live`).
 *
 * Mock mode never writes here.
 */
import { create } from 'zustand';
import type { Employee, Tenant, Workspace } from '@/types';
import { apiConfig } from '@/api';
import { generateWorkspace } from '@/data/seed/workspace';
import { DEFAULT_BRAND, DEFAULT_BRAND_SECONDARY } from '@/lib/theme';
import { NO_TENANT } from './platform';

export const isLiveMode = () => apiConfig.mode === 'live';

export interface LiveUser {
  id: string;
  name: string;
  mobile?: string | null;
  email?: string | null;
  employeeCode?: string | null;
  roles?: { key: string; name: string }[];
}

export interface LiveBranding {
  primaryColor?: string | null;
  secondaryColor?: string | null;
  appName?: string | null;
}

interface LiveState {
  tenant: Tenant | null;
  user: LiveUser | null;
}

export const useLiveTenant = create<LiveState>(() => ({ tenant: null, user: null }));

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || 'BP';

/** The organization as the shell needs it, from the server's identity (no plan / usage: those screens read the API). */
export function liveTenantOf(t: { id: string; name: string; orgCode: string; status: string }, branding?: LiveBranding | null, country?: string): Tenant {
  return {
    ...NO_TENANT,
    id: t.id,
    code: t.orgCode,
    name: t.name,
    legalName: t.name,
    status: t.status as Tenant['status'],
    country: country ?? NO_TENANT.country,
    workspaceProfile: 'EMPTY',
    branding: {
      ...NO_TENANT.branding,
      appName: branding?.appName?.trim() || t.name,
      logoText: initials(t.name),
      primary: branding?.primaryColor || DEFAULT_BRAND,
      secondary: branding?.secondaryColor || DEFAULT_BRAND_SECONDARY,
    },
    orgAdmin: { ...NO_TENANT.orgAdmin, name: '' },
  };
}

/** Called when a tenant session is established in live mode. */
export function setLiveSession(tenant: Tenant, user: LiveUser) {
  const cur = useLiveTenant.getState();
  if (JSON.stringify(cur.tenant) === JSON.stringify(tenant) && JSON.stringify(cur.user) === JSON.stringify(user)) return;
  frames.clear();
  useLiveTenant.setState({ tenant, user });
}

export function setLiveBranding(branding: LiveBranding, country?: string) {
  const { tenant } = useLiveTenant.getState();
  if (!tenant) return;
  const next = liveTenantOf({ id: tenant.id, name: tenant.name, orgCode: tenant.code, status: tenant.status }, branding, country);
  if (JSON.stringify(next) === JSON.stringify(tenant)) return;
  frames.clear();
  useLiveTenant.setState({ tenant: next });
}

export function clearLiveSession() {
  frames.clear();
  useLiveTenant.setState({ tenant: null, user: null });
}

export const liveTenantById = (id: string | null | undefined): Tenant | undefined => {
  const t = useLiveTenant.getState().tenant;
  return t && t.id === id ? t : undefined;
};

/** The signed-in person as an Employee record for shared UI (name, code, contact); nothing else is known locally. */
function liveEmployee(template: Employee | undefined, u: LiveUser): Employee {
  return {
    ...(template as Employee),
    id: u.id,
    employeeCode: u.employeeCode ?? '',
    fullName: u.name,
    mobile: u.mobile ?? '',
    email: u.email ?? '',
    designation: '',
    department: '',
    roleIds: [],
    orgNodeId: null,
    territoryNodeIds: [],
    status: 'ACTIVE',
    shiftId: '',
    city: '',
    policyOverride: {},
    customData: {},
    history: [],
    leaveBalances: {},
  };
}

const frames = new Map<string, Workspace>();

/**
 * Empty workspace frame of the live organization: defaults only (terminology, localization, policy defaults), every
 * record list empty except the signed-in person. Never stored, never shared with mock mode.
 */
export function liveWorkspace(tenant: Tenant): Workspace {
  const hit = frames.get(tenant.id);
  if (hit) return hit;
  const base = generateWorkspace({ ...tenant, blueprintCode: null, createdAt: tenant.createdAt || new Date().toISOString() }, 'EMPTY', []);
  const empty = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Array.isArray(v) ? [] : v])) as unknown as Workspace;
  const user = useLiveTenant.getState().user;
  const ws: Workspace = { ...empty, tenantId: tenant.id, employees: user ? [liveEmployee(base.employees[0], user)] : [] };
  frames.set(tenant.id, ws);
  return ws;
}
