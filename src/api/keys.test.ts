/**
 * Idempotency-Key lifecycle of the HTTP client against a server that behaves like beatplan_back's
 * idempotency.interceptor.ts (b2e4d64 / 58f69c9, P11-K25 – K27): claim, SAVED in the handler's transaction, replay,
 * 409 while a request is still running, 409 ALREADY_SAVED when the answer is gone, 503 RESULT_UNKNOWN.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fail, ok } from './envelope';
import { createHttpClient, type HttpClientOptions } from './http';
import { ApiError, isAlreadySaved, isResultUnknown, isStillSaving } from './errors';
import { clearOpenKeys } from './keyMemory';

type Mode = 'ok' | 'slow' | 'lost' | 'savedLost' | 'unknown' | 'unknownRetry' | 'busy' | '401' | 'html' | 'bad';

function fakeServer() {
  const saved: string[] = [];
  const keys = new Map<string, { hash: string; status: 'OPEN' | 'SAVED' | 'DONE'; body?: unknown }>();
  const sent: (string | null)[] = [];
  const replayed: boolean[] = [];
  let mode: Mode[] = [];
  let state = 'OFF';
  const finish: (() => void)[] = [];
  const J = (status: number, b: unknown, h: Record<string, string> = {}) =>
    new Response(typeof b === 'string' ? b : JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json', ...h } });
  const fetch = (async (url: string, init: RequestInit = {}) => {
    const h = new Headers(init.headers);
    const key = h.get('Idempotency-Key');
    sent.push(key);
    const m = mode.shift() ?? 'ok';
    if (m === '401') return J(401, fail('TOKEN_EXPIRED', 'x'));
    const raw = typeof init.body === 'string' ? init.body : init.body instanceof FormData ? [...init.body.entries()].map(([k, v]) => `${k}=${typeof v === 'string' ? v : v.name}`).join('&') : 'blob';
    const hash = `${init.method} ${url} ${raw}`;
    const work = () => {
      saved.push(hash);
      if (typeof init.body === 'string' && init.body.includes('"to"')) state = JSON.parse(init.body).to;
      return { id: saved.length, state };
    };
    const hit = key ? keys.get(key) : undefined;
    if (hit) {
      if (hit.hash !== hash) return J(409, fail('CONFLICT', 'Idempotency-Key was already used for a different request'));
      if (hit.status === 'OPEN') return J(409, fail('CONFLICT', 'A request with this Idempotency-Key is still in progress', { retryable: true }));
      if (hit.status === 'SAVED') return J(409, fail('CONFLICT', 'This request was already processed', { details: { reason: 'ALREADY_SAVED' }, retryable: false }));
      replayed.push(true);
      return J(200, ok(hit.body), { 'Idempotent-Replayed': 'true' });
    }
    if (m === 'slow') {
      keys.set(key!, { hash, status: 'OPEN' });
      finish.push(() => keys.set(key!, { hash, status: 'DONE', body: work() }));
      throw new TypeError('lost');
    }
    if (m === 'busy') return J(503, fail('INTERNAL_ERROR', 'busy', { retryable: true, details: { reason: 'SERVER_BUSY', retryAfterSeconds: 1 } }), { 'Retry-After': '1' });
    const body = work();
    if (m === 'savedLost' || m === 'unknown' || m === 'unknownRetry') {
      if (key) keys.set(key, { hash, status: 'SAVED' });
      if (m === 'savedLost') throw new TypeError('lost after commit');
      const again = m === 'unknownRetry' && !!key;
      return J(
        503,
        fail('INTERNAL_ERROR', 'interrupted', { retryable: again, details: { reason: 'RESULT_UNKNOWN', ...(again ? { retryAfterSeconds: 2 } : {}) } }),
        again ? { 'Retry-After': '2' } : {},
      );
    }
    if (key) keys.set(key, { hash, status: 'DONE', body });
    if (m === 'lost') throw new TypeError('lost after commit');
    if (m === 'html') return J(200, '<html>proxy</html>');
    if (m === 'bad') return J(200, ok({ id: 'not a number' }));
    replayed.push(false);
    return J(200, ok(body));
  }) as unknown as typeof globalThis.fetch;
  return { fetch, saved, sent, replayed, set: (...m: Mode[]) => (mode = m), finish: () => finish.splice(0).forEach((f) => f()), state: () => state };
}

const press = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: ApiError) => (isAlreadySaved(e) ? 'ALREADY_SAVED' : isStillSaving(e) ? 'STILL_SAVING' : isResultUnknown(e) ? 'RESULT_UNKNOWN' : String(e.code)),
  );
const mk = (s: ReturnType<typeof fakeServer>, extra: Partial<HttpClientOptions> = {}) => createHttpClient({ baseUrl: 'https://a.test', fetch: s.fetch, sleep: () => Promise.resolve(), ...extra });
const body = { title: 'Same' };

beforeEach(() => {
  clearOpenKeys();
  sessionStorage.clear();
});

describe('one key per action until a definite answer', () => {
  it('a lost answer, pressed again: saved once, the replay is marked', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('lost');
    expect(await press(c.post('/t', body))).toBe('NETWORK_ERROR');
    const r = await c.post('/t', body);
    expect([r.replayed, s.saved.length, s.sent[0] === s.sent[1]]).toEqual([true, 1, true]);
  });

  it('409 "still in progress" keeps the key: the third press gets the first answer, never a second save', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('slow');
    const out = [await press(c.post('/t', body)), await press(c.post('/t', body))];
    s.finish();
    out.push(await press(c.post('/t', body)));
    expect([out, s.saved.length]).toEqual([['NETWORK_ERROR', 'STILL_SAVING', 'ok'], 1]);
  });

  it('409 ALREADY_SAVED is not repeated by itself; once shown, the next press is a new action with a new key', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('savedLost');
    const out = [await press(c.post('/t', body)), await press(c.post('/t', body)), await press(c.post('/t', body))];
    expect([out, s.saved.length, s.sent.length]).toEqual([['NETWORK_ERROR', 'ALREADY_SAVED', 'ok'], 2, 3]);
    expect([s.sent[0] === s.sent[1], s.sent[1] !== s.sent[2]]).toEqual([true, true]);
  });

  it('a 401 whose refresh fails for a moment keeps the key', async () => {
    const s = fakeServer();
    let n = 0;
    const c = mk(s, {
      auth: { getAccessToken: () => 't', refresh: async () => (n++ ? { ok: true as const, token: 't2' } : { ok: false as const, definitive: false }), onAuthFailure: () => undefined },
    });
    s.set('lost', '401');
    const out = [await press(c.post('/t', body)), await press(c.post('/t', body)), await press(c.post('/t', body))];
    expect(out[2]).toBe('ok');
    expect(s.saved.length).toBe(1);
    expect(new Set(s.sent).size).toBe(1);
  });

  it('a 200 that is not our format is no success: the key stays, the next press is answered from the first save', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('html');
    const first = await press(c.post('/t', body));
    expect(first).toBe('RESULT_UNKNOWN');
    expect(await press(c.post('/t', body))).toBe('ok');
    expect(s.saved.length).toBe(1);
  });

  it('a success the screen cannot read keeps the key too', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('bad');
    const schema = z.object({ id: z.number() });
    expect(await press(c.post('/t', body, { schema }))).toBe('RESULT_UNKNOWN');
    await press(c.post('/t', body));
    expect(s.saved.length).toBe(1);
  });

  it('after a success the next equal press is a new action', async () => {
    const s = fakeServer();
    const c = mk(s);
    await c.post('/t', body);
    const r = await c.post('/t', body);
    expect([Boolean(r.replayed), s.saved.length, s.sent[0] !== s.sent[1]]).toEqual([false, 2, true]);
  });

  it('a toggle: a later write to the same address ends the open key of the earlier one', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('lost');
    await press(c.patch('/x', { to: 'ON' }));
    await press(c.patch('/x', { to: 'OFF' }));
    await press(c.patch('/x', { to: 'ON' }));
    expect(s.state()).toBe('ON');
  });

  it('two equal presses at once save once', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('slow');
    const out = await Promise.all([press(c.post('/t', body)), press(c.post('/t', body))]);
    s.finish();
    expect(out).toEqual(['NETWORK_ERROR', 'STILL_SAVING']);
    expect(await press(c.post('/t', body))).toBe('ok');
    expect(s.saved.length).toBe(1);
  });

  it('an upload (form data or a file) is one action too: a lost answer and the same file again save once', async () => {
    const s = fakeServer();
    const c = mk(s);
    const file = new File(['a,b'], 'beats.csv', { type: 'text/csv', lastModified: 1 });
    const form = () => {
      const fd = new FormData();
      fd.append('file', file);
      return fd;
    };
    s.set('lost');
    await press(c.post('/import', form()));
    expect(await press(c.post('/import', form()))).toBe('ok');
    s.set('lost');
    await press(c.post('/raw', file));
    expect(await press(c.post('/raw', file))).toBe('ok');
    expect(s.saved.length).toBe(2);
    expect(s.sent.every(Boolean)).toBe(true);
  });

  it('the key is forgotten after five minutes', async () => {
    const s = fakeServer();
    let now = 1_000_000;
    const c = mk(s, { now: () => now });
    s.set('lost');
    await press(c.post('/t', body));
    now += 5 * 60_000 + 1;
    await press(c.post('/t', body));
    expect(s.sent[0]).not.toBe(s.sent[1]);
  });

  it('a reload of the page keeps an open key of a signed-in request (only a hash of the request and the key are stored)', async () => {
    const s = fakeServer();
    const signedIn = { auth: { getAccessToken: () => 't' } };
    s.set('lost');
    await press(mk(s, signedIn).post('/t', { title: 'Asha Patil' }));
    expect(sessionStorage.getItem('bp:openKeys')).toBeTruthy();
    expect(JSON.stringify(sessionStorage)).not.toContain('Asha');
    clearOpenKeys({ memoryOnly: true });
    await press(mk(s, signedIn).post('/t', { title: 'Asha Patil' }));
    expect(s.sent[0]).toBe(s.sent[1]);
    expect(s.saved.length).toBe(1);
  });

  it('sign-in and other anonymous requests keep their open key in memory only, never in sessionStorage (second review)', async () => {
    const s = fakeServer();
    const anon = mk(s);
    const login = { identifier: 'asha', password: 'Secret#1' };
    s.set('lost');
    await press(anon.post('/auth/login', login));
    expect(sessionStorage.getItem('bp:openKeys')).toBeNull();
    const signedIn = mk(s, { auth: { getAccessToken: () => 't' } });
    s.set('lost');
    await press(signedIn.post('/auth/otp/verify', { code: '123456' }, { anonymous: true }));
    expect(sessionStorage.getItem('bp:openKeys')).toBeNull();
    // in this page the key is still open: pressed again, the server answers from the first attempt
    await press(anon.post('/auth/login', login));
    expect(s.sent[2]).toBe(s.sent[0]);
    expect(s.saved.filter((h) => h.includes('/auth/login')).length).toBe(1);
  });

  it('signing out forgets open keys', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('lost');
    await press(c.post('/t', body));
    clearOpenKeys();
    await press(c.post('/t', body));
    expect(s.sent[0]).not.toBe(s.sent[1]);
  });
});

describe('503: SERVER_BUSY and RESULT_UNKNOWN', () => {
  it('SERVER_BUSY: nothing was saved, repeated with the same key', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('busy', 'ok');
    expect(await press(c.post('/t', body))).toBe('ok');
    expect([s.saved.length, s.sent[0] === s.sent[1]]).toEqual([1, true]);
  });

  it('RESULT_UNKNOWN, retryable: repeated by itself with the same key, which answers ALREADY_SAVED', async () => {
    const s = fakeServer();
    const slept: number[] = [];
    const c = mk(s, { sleep: async (ms) => void slept.push(ms) });
    s.set('unknownRetry');
    expect(await press(c.post('/t', body))).toBe('ALREADY_SAVED');
    expect([s.saved.length, s.sent.length, s.sent[0] === s.sent[1]]).toEqual([1, 2, true]);
    expect(slept[0]).toBeGreaterThanOrEqual(2000);
  });

  it('RESULT_UNKNOWN, not retryable: never repeated by itself, the key stays for a press after checking', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('unknown');
    expect(await press(c.post('/t', body))).toBe('RESULT_UNKNOWN');
    expect(s.sent.length).toBe(1);
    expect(await press(c.post('/t', body))).toBe('ALREADY_SAVED');
    expect(s.saved.length).toBe(1);
  });

  it('change and delete follow the same rules', async () => {
    const s = fakeServer();
    const c = mk(s);
    s.set('savedLost');
    await press(c.patch('/t/1', { title: 'B' }));
    expect(await press(c.patch('/t/1', { title: 'B' }))).toBe('ALREADY_SAVED');
    s.set('unknown');
    expect(await press(c.delete('/t/1'))).toBe('RESULT_UNKNOWN');
    expect(await press(c.delete('/t/1'))).toBe('ALREADY_SAVED');
    expect(s.saved.length).toBe(2);
  });
});
