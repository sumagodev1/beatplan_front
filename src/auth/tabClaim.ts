/**
 * Per-tab ownership of the refresh tokens kept in `sessionStorage`.
 *
 * Browsers copy `sessionStorage` into a duplicated tab (and into tabs opened with `window.open` from this one).
 * Two tabs holding the same rotating refresh token would race: the first refresh rotates it, the second one is
 * then reported as reuse and the server revokes the whole session in both tabs. So every tab claims the stored
 * tokens with a nonce (stored next to them) and holds a Web Lock named after that nonce for its lifetime:
 *
 * - On a reload the previous document is gone, its lock is free → this tab is the owner and keeps the tokens.
 * - In a duplicated tab the original tab still holds the lock → this tab is a copy: it drops the copied tokens
 *   (local only, the original session is untouched), takes a new nonce and needs its own sign-in.
 *
 * Without the Web Locks API (old browsers, tests) the tab is treated as the owner (previous behaviour).
 */
import type { KeyValueStorage } from './realm';

export const TAB_NONCE_KEY = 'beatplan.auth.tabNonce';
const LOCK_PREFIX = 'beatplan.auth.tab.';

interface LockManagerLike {
  request(name: string, options: { ifAvailable?: boolean }, cb: (lock: unknown) => unknown): Promise<unknown>;
}

const newNonce = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

/** Hold the lock for the lifetime of the document (released by the browser when the tab closes or reloads). */
function hold(locks: LockManagerLike, nonce: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    void locks
      .request(`${LOCK_PREFIX}${nonce}`, { ifAvailable: true }, (lock) => {
        resolve(lock !== null);
        // Never settles while we own it: the lock lives as long as this document.
        return lock === null ? undefined : new Promise<void>(() => undefined);
      })
      .catch(() => resolve(true));
  });
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Claim this tab's stored session. Resolves `'owner'` when the stored tokens belong to this tab, or `'copy'` when
 * they were copied from another live tab (the caller then discards them locally).
 */
export async function claimTab(storage: KeyValueStorage, locks: LockManagerLike | undefined = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks, retryMs = 120): Promise<'owner' | 'copy'> {
  if (!locks) return 'owner';
  let stored: string | null;
  try {
    stored = storage.getItem(TAB_NONCE_KEY);
  } catch {
    return 'owner';
  }
  if (stored) {
    // A reload can briefly overlap the old document's teardown: retry a few times before calling it a copy.
    for (let i = 0; i < 3; i++) {
      if (await hold(locks, stored)) return 'owner';
      await wait(retryMs);
    }
  }
  const fresh = newNonce();
  try {
    storage.setItem(TAB_NONCE_KEY, fresh);
  } catch {
    /* storage unavailable: nothing to protect */
  }
  await hold(locks, fresh);
  return stored ? 'copy' : 'owner';
}
