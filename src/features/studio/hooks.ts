/**
 * Data hooks of the Phase 6 screens: one cache keyed by tenant, user, `authzVersion` and a local epoch that every
 * studio write bumps; the permission view of the §6 keys; labels in the current language.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import { useAsync, type AsyncState } from '@/auth/hooks';
import { useServerAuthz } from '@/store/serverMe';
import { useSession } from '@/store/session';
import { usePerms } from '@/hooks';
import { pickLabel } from '@/features/platform/errors';
import { PERMS, type PermKey } from './perms';
import { clearOptionCache } from '@/features/forms/optionCache';

const cache = new Map<string, Promise<unknown>>();
export const useStudioEpoch = create<{ epoch: number }>(() => ({ epoch: 0 }));

/** After a write: forget cached studio reads and reload what is on screen. */
export function invalidateStudio() {
  cache.clear();
  clearOptionCache();
  useStudioEpoch.setState((s) => ({ epoch: s.epoch + 1 }));
}

export function useStudioCached<T>(key: string, loader: () => Promise<T>, enabled = true): AsyncState<T> {
  const authzVersion = useServerAuthz((s) => s.authz?.authzVersion ?? 0);
  const tenantId = useSession((s) => s.tenantId);
  const userId = useSession((s) => s.userId);
  const epoch = useStudioEpoch((s) => s.epoch);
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

export type StudioPerms = Record<PermKey, boolean> & { has: (key: string) => boolean };
/** What the caller may do (any-of sets of perms.ts); the server stays the judge of every call. */
export function useStudioPerms(): StudioPerms {
  const p = usePerms();
  return useMemo(() => {
    const out = { has: (k: string) => p.has(k) } as StudioPerms;
    for (const [k, keys] of Object.entries(PERMS)) (out as Record<string, unknown>)[k] = keys.some((x) => p.has(x));
    return out;
  }, [p]);
}

type AnyLabels = { en?: string | null; hi?: string | null; mr?: string | null } | null | undefined;
export const labelOf = (labels: AnyLabels, fallback = '') => pickLabel((labels ?? undefined) as never, undefined, fallback);
