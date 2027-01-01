import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, createMockServer, type MockRequest } from '@/api';
import { createAuthRealm, reasonForRefreshError, type KeyValueStorage } from './realm';

function memStorage(): KeyValueStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

const meSchema = z.object({ id: z.string(), channels: z.array(z.string()) });
type Me = z.infer<typeof meSchema>;

/** Small fake backend: rotating refresh tokens with reuse detection, one access token per rotation. */
function backend() {
  const server = createMockServer();
  let n = 0;
  const used = new Set<string>();
  const valid = new Set<string>();
  let currentAccess = '';
  let channels = ['WEB'];
  const calls = { refresh: 0, logout: 0, me: 0 };
  const headers: string[] = [];
  const issue = () => {
    n++;
    currentAccess = `at${n}`;
    valid.add(`rt${n}`);
    return { accessToken: currentAccess, refreshToken: `rt${n}`, expiresIn: 900 };
  };
  const bearer = (req: MockRequest) => {
    headers.push(req.headers.get('X-App-Platform') ?? '');
    if (req.headers.get('Authorization') !== `Bearer ${currentAccess}`) throw new ApiError({ code: 'TOKEN_EXPIRED', message: 'expired', status: 401 });
  };
  server
    .on('POST', '/auth/refresh', async (req) => {
      calls.refresh++;
      headers.push(req.headers.get('X-App-Platform') ?? '');
      await new Promise((r) => setTimeout(r, 5));
      const rt = (req.body as { refreshToken: string }).refreshToken;
      if (used.has(rt)) {
        valid.clear();
        throw new ApiError({ code: 'UNAUTHENTICATED', message: 'Refresh token reuse detected', status: 401, details: { reason: 'REFRESH_TOKEN_REUSE' } });
      }
      if (!valid.has(rt)) throw new ApiError({ code: 'UNAUTHENTICATED', message: 'invalid', status: 401 });
      used.add(rt);
      valid.delete(rt);
      return issue();
    })
    .on('POST', '/auth/logout', () => {
      calls.logout++;
      return { loggedOut: true };
    })
    .on('GET', '/auth/me', (req) => {
      calls.me++;
      bearer(req);
      return { id: 'u1', channels };
    })
    .on('GET', '/thing', (req) => {
      bearer(req);
      return { ok: true };
    });
  return {
    server,
    issue,
    calls,
    headers,
    expireAccess: () => {
      currentAccess = 'rotated-away';
    },
    setChannels: (c: string[]) => {
      channels = c;
    },
  };
}

function makeRealm(be: ReturnType<typeof backend>, storage = memStorage(), extra: Partial<Parameters<typeof createAuthRealm<Me>>[0]> = {}) {
  return createAuthRealm<Me>({
    kind: 'tenant',
    baseUrl: '/api/v1',
    fetch: be.server.fetch,
    storage,
    maxRetries: 0,
    paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
    meSchema,
    ...extra,
  });
}

describe('auth realm', () => {
  it('starts anonymous without a refresh token and loading with one', () => {
    const be = backend();
    expect(makeRealm(be).getState().status).toBe('anonymous');
    const s = memStorage();
    s.setItem('beatplan.auth.tenant.refreshToken', 'rt0');
    expect(makeRealm(be, s).getState().status).toBe('loading');
  });

  it('establish keeps the access token in memory and the refresh token in (tab) storage', async () => {
    const be = backend();
    const storage = memStorage();
    const onSignedIn = vi.fn();
    const realm = makeRealm(be, storage, { onSignedIn });
    const me = await realm.establish(be.issue());
    expect(me.id).toBe('u1');
    expect(realm.getState()).toMatchObject({ status: 'authenticated', user: { id: 'u1' } });
    expect(storage.map.get('beatplan.auth.tenant.refreshToken')).toBe('rt1');
    expect([...storage.map.values()].some((v) => v.startsWith('at'))).toBe(false);
    expect(onSignedIn).toHaveBeenCalledOnce();
  });

  it('sends X-App-Platform: web on authenticated and anonymous calls', async () => {
    const be = backend();
    const realm = makeRealm(be);
    await realm.establish(be.issue());
    await realm.client.get('/thing');
    be.expireAccess();
    await realm.client.get('/thing');
    expect(be.headers.length).toBeGreaterThan(2);
    expect(be.headers.every((h) => h === 'web')).toBe(true);
  });

  it('single-flight refresh: concurrent 401s share one /refresh and all replay', async () => {
    const be = backend();
    const realm = makeRealm(be);
    await realm.establish(be.issue());
    be.expireAccess();
    const results = await Promise.all([realm.client.get('/thing'), realm.client.get('/thing'), realm.client.get('/thing'), realm.refresh()]);
    expect(be.calls.refresh).toBe(1);
    expect(results.slice(0, 3).every((r) => typeof r === 'object' && r !== null && 'data' in r)).toBe(true);
    expect(realm.getState().status).toBe('authenticated');
  });

  it('signs out with SESSION_REUSED when the server detects refresh-token reuse', async () => {
    const be = backend();
    const storage = memStorage();
    const onSignedOut = vi.fn();
    const realm = makeRealm(be, storage, { onSignedOut });
    await realm.establish(be.issue());
    await realm.refresh(); // rt1 → rt2
    storage.setItem('beatplan.auth.tenant.refreshToken', 'rt1'); // a stolen, already-rotated token
    expect(await realm.refresh()).toMatchObject({ ok: false, definitive: true });
    expect(realm.getState()).toMatchObject({ status: 'anonymous', user: null, signedOutReason: 'SESSION_REUSED' });
    expect(storage.map.has('beatplan.auth.tenant.refreshToken')).toBe(false);
    expect(onSignedOut).toHaveBeenCalledWith('SESSION_REUSED');
  });

  it('a request whose refresh fails rejects and signs out', async () => {
    const be = backend();
    const storage = memStorage();
    const realm = makeRealm(be, storage);
    await realm.establish(be.issue());
    be.expireAccess();
    storage.setItem('beatplan.auth.tenant.refreshToken', 'bogus');
    await expect(realm.client.get('/thing')).rejects.toMatchObject({ status: 401 });
    expect(realm.getState()).toMatchObject({ status: 'anonymous', signedOutReason: 'SESSION_EXPIRED' });
  });

  it('hydrate restores the session from the stored refresh token and loads /me', async () => {
    const be = backend();
    be.issue(); // rt1 exists on the server
    const storage = memStorage();
    storage.setItem('beatplan.auth.tenant.refreshToken', 'rt1');
    const realm = makeRealm(be, storage);
    await realm.hydrate();
    expect(realm.getState()).toMatchObject({ status: 'authenticated', user: { id: 'u1' } });
    expect(storage.map.get('beatplan.auth.tenant.refreshToken')).toBe('rt2');
    expect(be.calls.me).toBe(1);
  });

  it('hydrate without a token ends anonymous; with a dead token signs out with a reason', async () => {
    const be = backend();
    const realm = makeRealm(be);
    await realm.hydrate();
    expect(realm.getState().status).toBe('anonymous');
    const storage = memStorage();
    storage.setItem('beatplan.auth.tenant.refreshToken', 'dead');
    const r2 = makeRealm(be, storage);
    await r2.hydrate();
    expect(r2.getState()).toMatchObject({ status: 'anonymous', signedOutReason: 'SESSION_EXPIRED' });
  });

  it('refuses a user the accept() hook rejects (tenant without the WEB channel) and logs out on the server', async () => {
    const be = backend();
    be.setChannels(['MOBILE']);
    const realm = makeRealm(be, memStorage(), { accept: (u) => (u.channels.includes('WEB') ? null : 'CHANNEL_NOT_ALLOWED') });
    await expect(realm.establish(be.issue())).rejects.toMatchObject({ code: 'CHANNEL_NOT_ALLOWED' });
    expect(realm.getState()).toMatchObject({ status: 'anonymous', signedOutReason: 'CHANNEL_NOT_ALLOWED' });
    expect(be.calls.logout).toBe(1);
  });

  it('logout calls the server, clears storage and records signedOut', async () => {
    const be = backend();
    const storage = memStorage();
    const realm = makeRealm(be, storage);
    await realm.establish(be.issue());
    await realm.logout();
    expect(be.calls.logout).toBe(1);
    expect(storage.map.size).toBe(0);
    expect(realm.getState()).toMatchObject({ status: 'anonymous', signedOutReason: 'signedOut' });
    realm.clearReason();
    expect(realm.getState().signedOutReason).toBeNull();
  });

  it('keeps the refresh token when the refresh fails on the network', async () => {
    const storage = memStorage();
    storage.setItem('beatplan.auth.tenant.refreshToken', 'rt1');
    const realm = createAuthRealm<Me>({
      kind: 'tenant',
      baseUrl: '/api/v1',
      fetch: (async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch,
      storage,
      paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
      meSchema,
    });
    await realm.hydrate();
    expect(realm.getState().status).toBe('anonymous');
    expect(storage.map.get('beatplan.auth.tenant.refreshToken')).toBe('rt1');
  });

  it('platform and tenant realms use separate storage keys', () => {
    const be = backend();
    const storage = memStorage();
    const p = createAuthRealm<Me>({ kind: 'platform', baseUrl: '/x', fetch: be.server.fetch, storage, paths: { refresh: 'a', logout: 'b', me: 'c' }, meSchema });
    const t = makeRealm(be, storage);
    expect(p.storageKey).not.toBe(t.storageKey);
  });

  it('maps refresh errors to sign-out reasons', () => {
    const unauth = (reason?: string) => new ApiError({ code: 'UNAUTHENTICATED', message: 'whatever the text says', details: reason ? { reason } : undefined });
    expect(reasonForRefreshError(unauth('REFRESH_TOKEN_REUSE'))).toBe('SESSION_REUSED');
    expect(reasonForRefreshError(unauth('SESSION_REVOKED'))).toBe('SESSION_REVOKED');
    expect(reasonForRefreshError(unauth('SESSION_EXPIRED'))).toBe('SESSION_EXPIRED');
    expect(reasonForRefreshError(unauth('TOKEN_INVALID'))).toBe('SESSION_EXPIRED');
    // The message text is never parsed (C4).
    expect(reasonForRefreshError(new ApiError({ code: 'UNAUTHENTICATED', message: 'Refresh token reuse detected' }))).toBe('SESSION_EXPIRED');
    expect(reasonForRefreshError(new ApiError({ code: 'ACCOUNT_INACTIVE', message: 'x' }))).toBe('ACCOUNT_INACTIVE');
    expect(reasonForRefreshError(new ApiError({ code: 'DEVICE_REVOKED', message: 'x' }))).toBe('DEVICE_REVOKED');
    expect(reasonForRefreshError(new ApiError({ code: 'CHANNEL_NOT_ALLOWED', message: 'x' }))).toBe('CHANNEL_NOT_ALLOWED');
    expect(reasonForRefreshError(new Error('x'))).toBe('SESSION_EXPIRED');
  });

  it.each([
    ['5xx', 500, 'INTERNAL_ERROR'],
    ['429', 429, 'RATE_LIMITED'],
    ['409 serialization conflict', 409, 'CONFLICT'],
  ])('a %s refresh failure keeps the session and the tokens and rethrows the error', async (_label, status, code) => {
    const be = backend();
    const storage = memStorage();
    // Refresh answers with the transient failure; everything else goes to the fake backend.
    const failing = createAuthRealm<Me>({
      kind: 'tenant',
      baseUrl: '/api/v1',
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/auth/refresh')) return new Response(JSON.stringify({ success: false, error: { code, message: 'try later', retryable: true } }), { status, headers: { 'Content-Type': 'application/json' } });
        return be.server.fetch(input, init);
      }) as typeof fetch,
      storage,
      maxRetries: 0,
      paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
      meSchema,
    });
    storage.setItem('beatplan.auth.tenant.refreshToken', 'rt1');
    failing.store.setState({ status: 'authenticated', user: { id: 'u1', channels: ['WEB'] } });
    const r = await failing.refresh();
    expect(r).toMatchObject({ ok: false, definitive: false, error: { code } });
    await expect(failing.client.get('/thing')).rejects.toMatchObject({ code });
    expect(failing.getState().status).toBe('authenticated');
    expect(storage.map.get('beatplan.auth.tenant.refreshToken')).toBe('rt1');
  });

  it('a proactive refresh that fails transiently keeps using the still-valid access token', async () => {
    const be = backend();
    let clock = 1_000_000;
    let offline = false;
    const storage = memStorage();
    const realm = createAuthRealm<Me>({
      kind: 'tenant',
      baseUrl: '/api/v1',
      fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (offline && String(input).endsWith('/auth/refresh')) throw new TypeError('Failed to fetch');
        return be.server.fetch(input, init);
      }) as typeof fetch,
      storage,
      maxRetries: 0,
      now: () => clock,
      paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
      meSchema,
    });
    await realm.establish(be.issue());
    clock += 890_000; // 10 s before the 900 s expiry: inside the proactive-refresh window
    offline = true;
    await expect(realm.client.get('/thing')).resolves.toMatchObject({ data: { ok: true } });
    expect(realm.getState().status).toBe('authenticated');
    expect(storage.map.get('beatplan.auth.tenant.refreshToken')).toBe('rt1');
  });

  it('signs out with the server reason SESSION_REVOKED', async () => {
    const storage = memStorage();
    storage.setItem('beatplan.auth.tenant.refreshToken', 'rt1');
    const realm = createAuthRealm<Me>({
      kind: 'tenant',
      baseUrl: '/api/v1',
      fetch: (async () => new Response(JSON.stringify({ success: false, error: { code: 'UNAUTHENTICATED', message: 'x', details: { reason: 'SESSION_REVOKED' } } }), { status: 401 })) as unknown as typeof fetch,
      storage,
      paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
      meSchema,
    });
    await realm.hydrate();
    expect(realm.getState()).toMatchObject({ status: 'anonymous', signedOutReason: 'SESSION_REVOKED' });
    expect(storage.map.has('beatplan.auth.tenant.refreshToken')).toBe(false);
  });

  describe('/auth/me is still being read when the person signs out (review d95e8e4, E)', () => {
    /** The first answer of /auth/me waits until `release`; the ones after it come at once. */
    function held() {
      const gates: (() => void)[] = [];
      let n = 0;
      const server = createMockServer();
      server
        .on('POST', '/auth/logout', () => ({ loggedOut: true }))
        .on('POST', '/auth/refresh', () => ({ accessToken: 'again', refreshToken: 'rtAgain', expiresIn: 900 }))
        .on('GET', '/auth/me', async (req) => {
          const who = (req.headers.get('Authorization') ?? '').replace('Bearer ', '');
          if (n++ === 0) await new Promise<void>((r) => gates.push(r));
          return { id: who, channels: ['WEB'] };
        });
      const signedIn: string[] = [];
      const storage = memStorage();
      const realm = createAuthRealm<Me>({
        kind: 'tenant',
        baseUrl: 'http://mock.test',
        storage,
        paths: { refresh: '/auth/refresh', logout: '/auth/logout', me: '/auth/me' },
        meSchema,
        fetch: server.fetch,
        maxRetries: 0,
        onSignedIn: (u) => signedIn.push(u.id),
      });
      const tokens = (who: string) => ({ accessToken: who, refreshToken: `rt-${who}`, expiresIn: 900 });
      const waiting = () => vi.waitFor(() => expect(gates).toHaveLength(1));
      return { realm, storage, signedIn, tokens, waiting, release: () => gates[0]() };
    }

    it('the late answer does not sign in again', async () => {
      const h = held();
      const first = h.realm.establish(h.tokens('ann')).catch((e: unknown) => e);
      await h.waiting();
      await h.realm.logout();
      h.release();
      expect(await first).toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(h.realm.getState()).toMatchObject({ status: 'anonymous', user: null, signedOutReason: 'signedOut' });
      expect(h.signedIn).toEqual([]);
    });

    it('nor does it end or replace the session of the next person', async () => {
      const h = held();
      const first = h.realm.establish(h.tokens('ann')).catch((e: unknown) => e);
      await h.waiting();
      await h.realm.logout();
      await h.realm.establish(h.tokens('bob'));
      h.release();
      expect(await first).toMatchObject({ code: 'UNAUTHENTICATED' });
      expect(h.realm.getState()).toMatchObject({ status: 'authenticated', user: { id: 'bob' } });
      expect(h.storage.getItem(h.realm.storageKey)).toBe('rt-bob');
    });

    it('the same for a page that was opened again (hydrate)', async () => {
      const h = held();
      h.storage.setItem(h.realm.storageKey, 'rt-ann');
      const opening = h.realm.hydrate();
      await h.waiting();
      h.realm.signOut('signedOut');
      await h.realm.establish(h.tokens('bob'));
      h.release();
      await opening;
      expect(h.realm.getState()).toMatchObject({ status: 'authenticated', user: { id: 'bob' } });
    });
  });
});
