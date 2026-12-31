/**
 * The signed-in organization's enabled modules (GET /admin/entitlements) for menu filtering in the Organization
 * portal. While loading nothing is hidden (the backend still enforces every module, MODULE_NOT_ENABLED). When the
 * answer cannot be read (failed call or an answer that does not pass the schema) it fails SAFE: the last good answer
 * of this organization is kept, or — without one — no module counts as on; `error` lets the shell say so and retry.
 * A module is never shown as on because its answer could not be read.
 *
 * A person who may not read the subscription (403 FORBIDDEN: `org.profile.view`; the server's Business Head role has the
 * organization portal without it) is no failure: nothing is hidden or closed here, as in the manager and employee
 * portals, which never ask. Their permissions and their menu already hold only the modules of the plan (GET /auth/me,
 * /me/navigation), and the server checks the module on every request (MODULE_NOT_ENABLED).
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { ApiError } from '@/api';
import { orgAdminApi } from './api';
import type { TenantEntitlements } from './schemas';

interface OrgEntitlementsState {
  /** Tenant the data belongs to ('' = not loaded). */
  tenantKey: string;
  /** Enabled module keys; null = not loaded yet, or this person may not read them (nothing hidden); empty after a failed first load. */
  modules: Set<string> | null;
  data: TenantEntitlements | null;
  /** The last load failed; with `data` set, that is the last good answer kept. */
  error: unknown;
}

export const useOrgEntitlements = create<OrgEntitlementsState>(() => ({ tenantKey: '', modules: null, data: null, error: null }));

/** In-flight load per tenant: a tenant switch never reuses (or is overwritten by) another tenant's request. */
const inflight = new Map<string, Promise<void>>();
let latestTenant = '';

/** Enabled module keys from an entitlement response (`modules`, which is empty when the subscription is inactive). */
export function enabledModules(e: Pick<TenantEntitlements, 'modules'>): Set<string> {
  return new Set(e.modules);
}

export async function loadOrgEntitlements(tenantKey: string): Promise<void> {
  latestTenant = tenantKey;
  const running = inflight.get(tenantKey);
  if (running) return running;
  const p = orgAdminApi
    .entitlements()
    .then((data) => {
      // Ignore a late answer for a tenant the user has left.
      if (latestTenant === tenantKey) useOrgEntitlements.setState({ tenantKey, data, modules: enabledModules(data), error: null });
    })
    .catch((error: unknown) => {
      if (latestTenant !== tenantKey) return;
      if (error instanceof ApiError && error.code === 'FORBIDDEN') return useOrgEntitlements.setState({ tenantKey, data: null, modules: null, error: null });
      const prev = useOrgEntitlements.getState();
      // Keep the last good answer of this organization; without one, no module is on (never on by default).
      if (prev.tenantKey === tenantKey && prev.data) useOrgEntitlements.setState({ error });
      else useOrgEntitlements.setState({ tenantKey, data: null, modules: new Set(), error });
    })
    .finally(() => {
      inflight.delete(tenantKey);
    });
  inflight.set(tenantKey, p);
  return p;
}

/** Load once per tenant (and again whenever `refreshKey` changes, e.g. on entering the portal). */
export function useLoadOrgEntitlements(tenantKey: string, enabled: boolean, refreshKey?: unknown) {
  useEffect(() => {
    if (enabled && tenantKey) void loadOrgEntitlements(tenantKey);
  }, [tenantKey, enabled, refreshKey]);
}

/** True when a module is usable (unknown state counts as enabled). */
export function moduleEnabled(modules: Set<string> | null, module?: string): boolean {
  return !module || !modules || modules.has(module);
}
