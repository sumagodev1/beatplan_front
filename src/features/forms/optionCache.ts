/**
 * Phase 6 review L4: one module cache of option sources (`master:<list>`, `entity:<key>`) shared by every form
 * renderer and record list, instead of a refetch per mount. Keyed by loader, organization, the organization's
 * `configVersion` (moves when masters, forms or entities change — §11.9.2) and source; a failed load is not cached.
 * `clearOptionCache` runs on every studio write (invalidateStudio).
 */
import { useSession } from '@/store/session';
import { useServerTerms } from '@/store/serverTerms';
import { create } from 'zustand';

/** Moves on every clear: mounted renderers reload their option lists. */
export const useOptionEpoch = create<{ epoch: number }>(() => ({ epoch: 0 }));

type Loader<T> = (source: string) => Promise<T>;
// Loaders are module-level functions (a handful), so a plain Map is fine; tests pass their own.
const byLoader = new Map<Loader<unknown>, Map<string, Promise<unknown>>>();

const scope = () => `${useSession.getState().tenantId ?? '-'}|${useServerTerms.getState().data?.configVersion ?? 0}`;

export function cachedOptions<T>(loader: Loader<T>, source: string): Promise<T> {
  let m = byLoader.get(loader as Loader<unknown>);
  if (!m) byLoader.set(loader as Loader<unknown>, (m = new Map()));
  const key = `${scope()}|${source}`;
  let p = m.get(key) as Promise<T> | undefined;
  if (!p) {
    const mine = loader(source);
    p = mine;
    m.set(key, mine);
    const owner = m;
    mine.catch(() => owner.get(key) === mine && owner.delete(key));
  }
  return p;
}

/** Forget every cached option list (after a studio write: a master value may have changed). */
export function clearOptionCache() {
  byLoader.clear();
  useOptionEpoch.setState((s) => ({ epoch: s.epoch + 1 }));
}
