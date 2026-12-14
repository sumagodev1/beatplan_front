/**
 * The signed-in organization's enabled modules (GET /admin/entitlements) for menu filtering in the Organization
 * portal. Fails open: while loading, or if the call fails, nothing is hidden — the backend still enforces every
 * module (MODULE_NOT_ENABLED), so the menu is a convenience, not the security boundary.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { orgAdminApi } from './api';
import type { TenantEntitlements } from './schemas';

interface OrgEntitlementsState {
  /** Tenant the data belongs to ('' = not loaded). */
  tenantKey: string;
  /** Enabled module keys; null = unknown (fail open). */
  modules: Set<string> | null;
  data: TenantEntitlements | null;
  error: unknown;
}

export const useOrgEntitlements = create<OrgEntitlementsState>(() => ({ tenantKey: '', modules: null, data: null, error: null }));

let inflight: Promise<void> | null = null;

/** Enabled module keys from an entitlement response (`modules`, which is empty when the subscription is inactive). */
export function enabledModules(e: Pick<TenantEntitlements, 'modules'>): Set<string> {
  return new Set(e.modules);
}

export async function loadOrgEntitlements(tenantKey: string): Promise<void> {
  if (inflight) return inflight;
  inflight = orgAdminApi
    .entitlements()
    .then((data) => useOrgEntitlements.setState({ tenantKey, data, modules: enabledModules(data), error: null }))
    .catch((error: unknown) => useOrgEntitlements.setState({ tenantKey, data: null, modules: null, error }))
    .finally(() => {
      inflight = null;
    });
  return inflight;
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
