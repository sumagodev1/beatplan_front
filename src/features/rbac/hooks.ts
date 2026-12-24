/**
 * Data hooks of the Phase 4 screens. The catalogue, the role list, the access matrix and the organization policy (with
 * the field definitions) are shared by every panel through one cache keyed by the caller's `authzVersion` and a local
 * epoch that every write bumps, so a page with several panels loads each of them once.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import { useAsync, type AsyncState } from '@/auth/hooks';
import { tenantAuth } from '@/auth';
import { useServerAuthz } from '@/store/serverMe';
import { useSession } from '@/store/session';
import { usePerms } from '@/hooks';
import { rbacApi } from './api';
import { rememberCatalogue } from './ui';
import type { Catalogue, CatalogueItem } from './schemas';
import { P4_POLICY_FIELDS, layerEnabled, toFieldMeta, type OverrideLayer, type P4PolicyField } from './policy';
import { ROLE_MANAGE, type Actor } from './grants';

/* ---------------- shared cache ---------------- */
const cache = new Map<string, Promise<unknown>>();
const useEpoch = create<{ epoch: number }>(() => ({ epoch: 0 }));

/** Forget every cached RBAC read (after a role / user / policy write). */
export function invalidateRbacCache() {
  cache.clear();
  useEpoch.setState((s) => ({ epoch: s.epoch + 1 }));
}

function useCached<T>(key: string, loader: () => Promise<T>, enabled = true): AsyncState<T> {
  const authzVersion = useServerAuthz((s) => s.authz?.authzVersion ?? 0);
  const tenantId = useSession((s) => s.tenantId);
  const userId = useSession((s) => s.userId);
  const epoch = useEpoch((s) => s.epoch);
  const k = `${key}|${tenantId}|${userId}|${authzVersion}|${epoch}`;
  return useAsync(
    enabled
      ? () => {
          if (!cache.has(k)) {
            const p = loader();
            cache.set(k, p);
            p.catch(() => cache.delete(k));
          }
          return cache.get(k) as Promise<T>;
        }
      : null,
    [k, enabled],
  );
}

export function useCatalogue(enabled = true) {
  return useCached(
    'catalogue',
    () =>
      rbacApi.catalogue().then((c) => {
        rememberCatalogue(c);
        return c;
      }),
    enabled,
  );
}

export function useRoles(enabled = true) {
  return useCached('roles', () => rbacApi.roles(), enabled);
}

export function useRoleMatrix(enabled = true) {
  return useCached('matrix', () => rbacApi.matrix(), enabled);
}

export function useOrgPolicy(enabled = true) {
  return useCached('orgPolicy', () => rbacApi.orgPolicy(), enabled);
}

/** Catalogue items by key. */
export function useCatalogueMap(c: Catalogue | undefined): Map<string, CatalogueItem> {
  return useMemo(() => new Map((c?.groups ?? []).flatMap((g) => g.permissions.map((p) => [p.key, p] as const))), [c]);
}

/**
 * After an authorization change (roles, permissions, channel) the signed-in user's own `/auth/me` may have changed:
 * load it again so menus and buttons follow at once (best effort; the mock persona view needs nothing).
 */
/** Re-reads /auth/me (my permissions and scope may have changed); settles when it has (never rejects). */
export function refreshMyAuthorization(): Promise<void> {
  invalidateRbacCache();
  return tenantAuth.reloadMe().then(
    () => undefined,
    () => undefined,
  );
}

/**
 * The policy field definitions (platform data) from GET /admin/policies; the generated backend seed until they load
 * or when the caller cannot read the organization policy.
 */
export function usePolicyFields(enabled = true): P4PolicyField[] {
  const s = useOrgPolicy(enabled);
  return useMemo(() => s.data?.fields.map(toFieldMeta) ?? P4_POLICY_FIELDS, [s.data]);
}

/**
 * Whether the organization allows role / employee policy overrides (Settings → Policies, `overrides.*LayerEnabled`).
 * `null` while unknown (loading or no read access): the editors stay as they are and the server decides.
 */
export function useOverrideLayer(layer: OverrideLayer): boolean | null {
  const s = useOrgPolicy();
  return useMemo(() => (s.data ? layerEnabled(s.data.policy, layer, s.data.fields.map(toFieldMeta)) : null), [s.data, layer]);
}

/** Role key → name (for policy sources). */
export function useRoleNames(): Map<string, string> {
  const roles = useRoles();
  return useMemo(() => new Map((roles.data ?? []).map((r) => [r.key, r.name])), [roles.data]);
}

/** The signed-in user as the grant rules see them (the sample persona view's Org Admin manages roles). */
export function useActor(): Actor {
  const perms = usePerms();
  const server = useServerAuthz((s) => s.authz);
  const sessionUser = useSession((s) => s.userId);
  return useMemo(() => {
    const permissions = new Set(perms.perms);
    if (perms.isOrgAdmin) permissions.add(ROLE_MANAGE);
    // CR-006: per-permission scopes from /auth/me (an older server sends none → the broadest scope applies).
    const scopes = server?.scopes;
    return { userId: server?.userId ?? sessionUser, permissions, dataScope: perms.scope, ...(scopes ? { scopes } : {}) };
  }, [perms, server, sessionUser]);
}
