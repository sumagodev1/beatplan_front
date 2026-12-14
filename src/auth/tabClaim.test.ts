import { describe, expect, it } from 'vitest';
import { claimTab, TAB_NONCE_KEY } from './tabClaim';
import type { KeyValueStorage } from './realm';

function memStorage(init: Record<string, string> = {}): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

/** Fake Web Locks: a lock is held until the "document" that took it is destroyed. */
function fakeLocks() {
  const held = new Set<string>();
  return {
    held,
    request(name: string, _opts: { ifAvailable?: boolean }, cb: (lock: unknown) => unknown) {
      if (held.has(name)) return Promise.resolve(cb(null));
      held.add(name);
      cb({ name });
      return new Promise(() => undefined);
    },
  };
}

describe('tab claim (duplicated tabs never share a refresh token)', () => {
  it('a first tab becomes the owner and stores a nonce', async () => {
    const storage = memStorage();
    expect(await claimTab(storage, fakeLocks(), 0)).toBe('owner');
    expect(storage.map.get(TAB_NONCE_KEY)).toBeTruthy();
  });

  it('a reload (lock released) keeps the same nonce and stays the owner', async () => {
    const storage = memStorage({ [TAB_NONCE_KEY]: 'n1' });
    expect(await claimTab(storage, fakeLocks(), 0)).toBe('owner');
    expect(storage.map.get(TAB_NONCE_KEY)).toBe('n1');
  });

  it('a duplicated tab (original still holds the lock) is a copy and takes a new nonce', async () => {
    const locks = fakeLocks();
    locks.held.add('beatplan.auth.tab.n1'); // the original tab
    const copied = memStorage({ [TAB_NONCE_KEY]: 'n1', 'beatplan.auth.tenant.refreshToken': 'rt' });
    expect(await claimTab(copied, locks, 0)).toBe('copy');
    expect(copied.map.get(TAB_NONCE_KEY)).not.toBe('n1');
  });

  it('without the Web Locks API the tab is treated as the owner', async () => {
    expect(await claimTab(memStorage({ [TAB_NONCE_KEY]: 'n1' }), undefined)).toBe('owner');
  });
});
