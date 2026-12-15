/** Data hooks of the Phase 4 screens. */
import { useMemo } from 'react';
import { useAsync } from '@/auth/hooks';
import { tenantAuth } from '@/auth';
import { rbacApi } from './api';
import { rememberCatalogue } from './ui';
import type { Catalogue, CatalogueItem } from './schemas';
import { P4_POLICY_FIELDS, toFieldMeta, type P4PolicyField } from './policy';

export function useCatalogue(enabled = true) {
  return useAsync(
    enabled
      ? () =>
          rbacApi.catalogue().then((c) => {
            rememberCatalogue(c);
            return c;
          })
      : null,
    [enabled],
  );
}

/** Catalogue items by key. */
export function useCatalogueMap(c: Catalogue | undefined): Map<string, CatalogueItem> {
  return useMemo(() => new Map((c?.groups ?? []).flatMap((g) => g.permissions.map((p) => [p.key, p] as const))), [c]);
}

/**
 * After an authorization change (roles, permissions, channel) the signed-in user's own `/auth/me` may have changed:
 * load it again so menus and buttons follow at once (best effort; the mock persona view needs nothing).
 */
export function refreshMyAuthorization() {
  void tenantAuth.reloadMe();
}

/**
 * The policy field definitions (platform data) from GET /admin/policies; the generated backend seed until they load
 * or when the caller cannot read the organization policy.
 */
export function usePolicyFields(enabled = true): P4PolicyField[] {
  const s = useAsync(enabled ? () => rbacApi.orgPolicy().then((d) => d.fields.map(toFieldMeta)) : null, [enabled]);
  return s.data ?? P4_POLICY_FIELDS;
}
