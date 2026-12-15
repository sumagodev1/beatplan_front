/**
 * Data hooks of the Phase 5 screens: trees, levels and quota usage through one cache keyed by the caller's
 * `authzVersion` and a local epoch that every hierarchy write bumps; the permission view of the five hierarchy keys;
 * labels in the current language.
 */
import { useMemo } from 'react';
import { create } from 'zustand';
import { useAsync, type AsyncState } from '@/auth/hooks';
import { useServerAuthz } from '@/store/serverMe';
import { useSession } from '@/store/session';
import { usePerms } from '@/hooks';
import { useActor } from '@/features/rbac/hooks';
import { pickLabel, setLevelNameResolver } from '@/features/platform/errors';
import { refreshMyAuthorization } from '@/features/rbac/hooks';
import { hierarchyApi } from './api';
import { SERVER_SEED } from '@/api/generated/rbac-seed';
import type { Labels, Level, Tree } from './schemas';

const cache = new Map<string, Promise<unknown>>();
export const useHierarchyEpoch = create<{ epoch: number }>(() => ({ epoch: 0 }));

/** After any hierarchy write: forget cached reads and reload the caller's own authorization (scopes may change). */
/**
 * After a write: forget cached hierarchy reads and reload them once. Review L6: when /auth/me brings a new
 * authzVersion the cached reads are already re-keyed by it — bumping the epoch too would load everything twice.
 */
export function invalidateHierarchy(): Promise<void> {
  cache.clear();
  const before = useServerAuthz.getState().authz?.authzVersion ?? 0;
  return refreshMyAuthorization().then(() => {
    if ((useServerAuthz.getState().authz?.authzVersion ?? 0) === before) useHierarchyEpoch.setState((s) => ({ epoch: s.epoch + 1 }));
  });
}

function useCached<T>(key: string, loader: () => Promise<T>, enabled = true): AsyncState<T> {
  const authzVersion = useServerAuthz((s) => s.authz?.authzVersion ?? 0);
  const tenantId = useSession((s) => s.tenantId);
  const userId = useSession((s) => s.userId);
  const epoch = useHierarchyEpoch((s) => s.epoch);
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

export const useTrees = (enabled = true) => useCached('trees', () => hierarchyApi.trees(), enabled);
/** Levels of a tree; every loaded level is remembered so error messages name the organization's label (review M13). */
export const useLevels = (treeKey: string | null) =>
  useCached(
    `levels:${treeKey}`,
    () =>
      hierarchyApi.levels(treeKey!).then((rows) => {
        for (const l of rows) knownLevels.set(l.id, l);
        return rows;
      }),
    Boolean(treeKey),
  );
const knownLevels = new Map<string, Level>();
setLevelNameResolver((id) => {
  const l = knownLevels.get(id);
  return l ? levelName(l) : undefined;
});
export const useQuotaUsage = (enabled = true) => useCached('quotas', () => hierarchyApi.quotaUsage(), enabled);

export interface HierarchyPerms {
  view: boolean;
  manageNode: boolean;
  manageLevel: boolean;
  assign: boolean;
  restructure: boolean;
  /** Holds the restructure permission (maybe with a scope narrower than ORG). */
  restructureHeld: boolean;
}
/* §11.2 tree gates (platform data from the server seed, `gen:api`): the keys that open a tree for view / manage. */
const GATES = (SERVER_SEED as unknown as { gates?: Record<string, string[]> }).gates ?? {};
/** Keys that open `treeKey` for `action`; a tree without a gate row opens with the hierarchy key alone (review M2). */
export function treeGateKeys(treeKey: string | undefined, action: 'view' | 'manage'): readonly string[] {
  const base = `hierarchy.node.${action}`;
  return (treeKey && GATES[`hierarchy.tree.${treeKey}.${action}`]) || [base];
}

/**
 * What the caller may do in the hierarchy screens. Node view / manage follow the tree's gate row (e.g. the TERRITORY
 * tree opens with hierarchy.node.* OR territory.node.*) — data, not code; the server stays the judge of every call.
 */
export function useHierarchyPerms(treeKey?: string): HierarchyPerms {
  const p = usePerms();
  const actor = useActor();
  return useMemo(() => {
    // §11: level writes, restructure and the integrity check change the whole tree: they need the ORG scope for their
    // permission (the server answers 403 SCOPE_TOO_NARROW otherwise), so narrower holders are not offered them.
    const org = (key: string) => (actor.scopes?.[key]?.dataScope ?? actor.dataScope) === 'ORG';
    return {
      view: treeGateKeys(treeKey, 'view').some((k) => p.has(k)),
      manageNode: treeGateKeys(treeKey, 'manage').some((k) => p.has(k)),
      manageLevel: p.has('hierarchy.level.manage') && org('hierarchy.level.manage'),
      assign: p.has('hierarchy.assignment.manage'),
      restructure: p.has('hierarchy.restructure.execute') && org('hierarchy.restructure.execute'),
      restructureHeld: p.has('hierarchy.restructure.execute'),
    };
  }, [p, actor, treeKey]);
}

export const labelOf = (labels: Labels | null | undefined, fallback = '') => pickLabel(labels ?? undefined, undefined, fallback);
export const treeName = (tr: Pick<Tree, 'labels' | 'key'>) => labelOf(tr.labels, tr.key);
export const levelName = (l: Pick<Level, 'labels' | 'key'> | undefined) => (l ? labelOf(l.labels, l.key) : '—');

/** Active levels of a tree, top first, with their 1-based position. */
export function activeLevelsOf(levels: Level[] | undefined): (Level & { position: number })[] {
  return (levels ?? [])
    .filter((l) => l.active)
    .sort((a, b) => a.levelOrder - b.levelOrder)
    .map((l, i) => ({ ...l, position: i + 1 }));
}
