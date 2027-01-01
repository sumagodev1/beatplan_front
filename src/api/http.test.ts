import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, ERROR_CODES, codeForStatus, isApiError, isKnownErrorCode } from './errors';
import { fail, ok } from './envelope';
import { HttpClient, buildUrl, createHttpClient, type AuthProvider } from './http';
import { readApiConfig } from './config';
import { createMockServer } from './mock';
import { pageSchema, parseOrThrow, schemas, validate, zodFieldErrors } from './validation';

type Call = { url: string; init: RequestInit; headers: Headers };

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** A fetch mock that replies with the queued responses in order and records calls. */
function mockFetch(...replies: (Response | Error | (() => Response | Promise<Response>))[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init, headers: new Headers(init.headers) });
    const next = replies.shift();
    if (!next) throw new Error('No more mock replies');
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

const noSleep = (_ms?: number) => Promise.resolve();

async function caught(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('Expected the request to fail');
}

function client(f: typeof fetch, extra: Partial<ConstructorParameters<typeof HttpClient>[0]> = {}) {
  return createHttpClient({ baseUrl: 'https://api.test/api/v1/', fetch: f, sleep: noSleep, ...extra });
}

describe('envelope handling', () => {
  it('unwraps success data, meta and pagination', async () => {
    const { fetch, calls } = mockFetch(jsonResponse(200, { ...ok([{ id: 1 }], { requestId: 'srv-1' }), pagination: { nextCursor: 'c2', hasMore: true } }));
    const res = await client(fetch).get<{ id: number }[]>('/employees', { query: { status: 'ACTIVE', ids: ['a', 'b'], skip: undefined } });
    expect(res.data).toEqual([{ id: 1 }]);
    expect(res.requestId).toBe('srv-1');
    expect(res.pagination).toEqual({ nextCursor: 'c2', hasMore: true });
    expect(calls[0].url).toBe('https://api.test/api/v1/employees?status=ACTIVE&ids=a&ids=b');
    expect(calls[0].init.method).toBe('GET');
  });

  it('throws ApiError with code, details, retryable and requestId for error envelopes', async () => {
    const { fetch } = mockFetch(jsonResponse(403, fail('SCOPE_VIOLATION', 'Outside your team', { details: { employeeId: 'e1' }, requestId: 'srv-2' })));
    const err = await caught(client(fetch).get('/employees/e1'));
    expect(isApiError(err)).toBe(true);
    expect(err).toMatchObject({ code: 'SCOPE_VIOLATION', message: 'Outside your team', status: 403, retryable: false, requestId: 'srv-2', details: { employeeId: 'e1' } });
  });

  it('maps non-envelope HTTP errors by status and rejects malformed success bodies', async () => {
    const { fetch } = mockFetch(jsonResponse(404, '<html>nope</html>'), jsonResponse(200, { hello: 'world' }));
    const c = client(fetch);
    await expect(c.get('/x')).rejects.toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await expect(c.get('/y')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('returns undefined data for 204 No Content', async () => {
    const { fetch } = mockFetch(new Response(null, { status: 204 }));
    const res = await client(fetch).delete('/devices/d1');
    expect(res.status).toBe(204);
    expect(res.data).toBeUndefined();
  });

  it('validates data with a zod schema', async () => {
    const schema = z.object({ id: z.string(), name: z.string() });
    const { fetch } = mockFetch(jsonResponse(200, ok({ id: 'e1', name: 'Asha' })), jsonResponse(200, ok({ id: 1 })));
    const c = client(fetch);
    await expect(c.get('/me', { schema })).resolves.toMatchObject({ data: { id: 'e1', name: 'Asha' } });
    const err = await caught(c.get('/me', { schema }));
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(Object.keys(err.fieldErrors).sort()).toEqual(['id', 'name']);
  });

  it('reads a cursor page', async () => {
    const { fetch, calls } = mockFetch(jsonResponse(200, ok(['a', 'b'], {}, { nextCursor: null, hasMore: false })));
    const page = await client(fetch).getPage<string>('/customers', { cursor: 'c1', limit: 50 });
    expect(page).toEqual({ items: ['a', 'b'], nextCursor: null, hasMore: false });
    expect(calls[0].url).toContain('cursor=c1&limit=50');
  });
});

describe('headers: request id, idempotency, auth', () => {
  it('sends a unique X-Request-Id on every attempt and JSON content type for bodies', async () => {
    const { fetch, calls } = mockFetch(jsonResponse(200, ok(1)), jsonResponse(200, ok(2)));
    const c = client(fetch, { defaultHeaders: () => ({ 'X-App-Version': '2.0.0' }) });
    await c.get('/a');
    await c.post('/b', { x: 1 });
    const [a, b] = calls.map((x) => x.headers);
    expect(a.get('X-Request-Id')).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.get('X-Request-Id')).not.toBe(b.get('X-Request-Id'));
    expect(a.get('X-App-Version')).toBe('2.0.0');
    expect(a.get('Content-Type')).toBeNull();
    expect(b.get('Content-Type')).toBe('application/json');
    expect(calls[1].init.body).toBe('{"x":1}');
  });

  it('adds Idempotency-Key to mutating calls only, honouring explicit keys and opt-out', async () => {
    const { fetch, calls } = mockFetch(...Array.from({ length: 5 }, () => jsonResponse(200, ok(null))));
    const c = client(fetch);
    await c.get('/a');
    await c.post('/b');
    await c.patch('/c', {}, { idempotencyKey: 'fixed-key' });
    await c.put('/d', {}, { idempotencyKey: false });
    await c.get('/e', { idempotencyKey: 'explicit-get' });
    const keys = calls.map((x) => x.headers.get('Idempotency-Key'));
    expect(keys[0]).toBeNull();
    expect(keys[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[2]).toBe('fixed-key');
    expect(keys[3]).toBeNull();
    expect(keys[4]).toBe('explicit-get');
  });

  it('attaches the bearer token unless anonymous', async () => {
    const { fetch, calls } = mockFetch(jsonResponse(200, ok(1)), jsonResponse(200, ok(1)));
    const c = client(fetch, { auth: { getAccessToken: () => 'tok-1' } });
    await c.get('/me');
    await c.post('/auth/otp', { mobile: '9' }, { anonymous: true });
    expect(calls[0].headers.get('Authorization')).toBe('Bearer tok-1');
    expect(calls[1].headers.get('Authorization')).toBeNull();
  });
});

describe('token refresh', () => {
  it('refreshes once on 401 and replays the request with the new token', async () => {
    let token = 'old';
    const auth: AuthProvider = { getAccessToken: () => token, refresh: vi.fn(async () => (token = 'new')) };
    const { fetch, calls } = mockFetch(jsonResponse(401, fail('TOKEN_EXPIRED', 'Expired')), jsonResponse(200, ok('me')));
    const res = await client(fetch, { auth }).get('/me');
    expect(res.data).toBe('me');
    expect(auth.refresh).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.headers.get('Authorization'))).toEqual(['Bearer old', 'Bearer new']);
  });

  it('shares one in-flight refresh between concurrent 401s (single-flight)', async () => {
    let token = 'old';
    let resolveRefresh!: (v: string) => void;
    const refresh = vi.fn(() => new Promise<string>((r) => (resolveRefresh = r)).then((t) => (token = t)));
    const fetchFn = vi.fn(async (_url: RequestInfo | URL, init: RequestInit = {}) => {
      const auth = new Headers(init.headers).get('Authorization');
      return auth === 'Bearer new' ? jsonResponse(200, ok('ok')) : jsonResponse(401, fail('TOKEN_EXPIRED', 'Expired'));
    }) as unknown as typeof fetch;
    const c = client(fetchFn, { auth: { getAccessToken: () => token, refresh } });
    const all = Promise.all([c.get('/a'), c.get('/b'), c.get('/c')]);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    resolveRefresh('new');
    const results = await all;
    expect(results.map((r) => r.data)).toEqual(['ok', 'ok', 'ok']);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('reports auth failure when refresh cannot recover the session', async () => {
    const onAuthFailure = vi.fn();
    const { fetch } = mockFetch(jsonResponse(401, fail('UNAUTHENTICATED', 'Sign in')));
    const c = client(fetch, { auth: { getAccessToken: () => 'x', refresh: async () => null, onAuthFailure } });
    await expect(c.get('/me')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
    // A failing refresh() is treated as "no token".
    const c2 = client(mockFetch(jsonResponse(401, fail('UNAUTHENTICATED', 'x'))).fetch, { auth: { getAccessToken: () => 'x', refresh: () => Promise.reject(new Error('boom')) } });
    await expect(c2.get('/me')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('ACCOUNT_INACTIVE ends the session on 401 and on 403 alike, without a refresh (the code decides, not the status)', async () => {
    for (const status of [401, 403]) {
      const refresh = vi.fn();
      const onAuthFailure = vi.fn();
      const { fetch } = mockFetch(jsonResponse(status, fail('ACCOUNT_INACTIVE', 'Account inactive')));
      await expect(client(fetch, { auth: { getAccessToken: () => 'x', refresh, onAuthFailure } }).get('/admin/users')).rejects.toMatchObject({ code: 'ACCOUNT_INACTIVE', status });
      expect(refresh).not.toHaveBeenCalled();
      expect(onAuthFailure).toHaveBeenCalledTimes(1);
      expect(onAuthFailure.mock.calls[0][0]).toMatchObject({ code: 'ACCOUNT_INACTIVE' });
    }
  });

  it('CHANNEL_NOT_ALLOWED ends the session only when the account may not use the web; one refused function does not', async () => {
    const answer = async (details: Record<string, unknown>) => {
      const onAuthFailure = vi.fn();
      const body = { success: false, error: { code: 'CHANNEL_NOT_ALLOWED', message: 'x', details, retryable: false } };
      const { fetch } = mockFetch(jsonResponse(403, body));
      await expect(client(fetch, { auth: { getAccessToken: () => 'x', refresh: vi.fn(), onAuthFailure } }).get('/me/attendance')).rejects.toMatchObject({ code: 'CHANNEL_NOT_ALLOWED' });
      return onAuthFailure.mock.calls.length;
    };
    expect(await answer({ channel: 'WEB', allowed: ['MOBILE'] })).toBe(1);
    expect(await answer({ permission: 'att.record.mark', channel: 'WEB' })).toBe(0);
    expect(await answer({ channel: 'WEB', required: 'MOBILE' })).toBe(0);
  });

  it('never refreshes on INVALID_CREDENTIALS or other non-session 401s', async () => {
    const refresh = vi.fn();
    const onAuthFailure = vi.fn();
    const { fetch } = mockFetch(jsonResponse(401, fail('INVALID_CREDENTIALS', 'Wrong current password')));
    await expect(client(fetch, { auth: { getAccessToken: () => 'x', refresh, onAuthFailure } }).post('/auth/password/change', {})).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(refresh).not.toHaveBeenCalled();
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  it('a transient refresh failure rethrows that failure and keeps the session', async () => {
    const onAuthFailure = vi.fn();
    const network = new ApiError({ code: 'NETWORK_ERROR', message: 'offline' });
    const { fetch } = mockFetch(jsonResponse(401, fail('TOKEN_EXPIRED', 'x')));
    const c = client(fetch, { maxRetries: 0, auth: { getAccessToken: () => 'x', refresh: async () => ({ ok: false, definitive: false, error: network }), onAuthFailure } });
    await expect(c.get('/me')).rejects.toBe(network);
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  it('accepts typed refresh results', async () => {
    let token = 'old';
    const { fetch, calls } = mockFetch(jsonResponse(401, fail('UNAUTHENTICATED', 'x')), jsonResponse(200, ok('fine')));
    const c = client(fetch, { auth: { getAccessToken: () => token, refresh: async () => ((token = 'new'), { ok: true as const, token: 'new' }) } });
    await expect(c.get('/me')).resolves.toMatchObject({ data: 'fine' });
    expect(calls[1].headers.get('Authorization')).toBe('Bearer new');
  });

  it('notifies auth failure for revoked devices without trying refresh', async () => {
    const onAuthFailure = vi.fn();
    const refresh = vi.fn();
    const { fetch } = mockFetch(jsonResponse(403, fail('DEVICE_REVOKED', 'Device revoked')));
    await expect(client(fetch, { auth: { getAccessToken: () => 'x', refresh, onAuthFailure } }).get('/me')).rejects.toMatchObject({ code: 'DEVICE_REVOKED', isAuthError: true });
    expect(refresh).not.toHaveBeenCalled();
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });
});

const busy = (after: string | null = '2') =>
  jsonResponse(503, fail('INTERNAL_ERROR', 'The server is busy. Please try again in a moment.', { retryable: true, details: { reason: 'SERVER_BUSY', retryAfterSeconds: 2 } }), after === null ? {} : { 'Retry-After': after });

const tooMany = (reason: string | null, scope = 'PERSON') =>
  jsonResponse(429, fail('RATE_LIMITED', 'Too many figures are being calculated. Please wait a moment', { retryable: true, details: { ...(reason ? { reason, scope, max: 4 } : {}), retryAfterSeconds: 1 } }), { 'Retry-After': '1' });

describe('409 PERSON_MISMATCH (P11-C82)', () => {
  it('is never sent again by itself and does not sign anybody out', async () => {
    const onAuthFailure = vi.fn();
    const { fetch, calls } = mockFetch(jsonResponse(409, fail('PERSON_MISMATCH', 'This work belongs to another person. Nothing was stored.')), jsonResponse(200, ok({})));
    const c = client(fetch, { maxRetries: 3, auth: { getAccessToken: () => 'x', refresh: vi.fn(), onAuthFailure } });
    await expect(c.post('/files/presign-upload', { forUserId: 'ann' })).rejects.toMatchObject({ code: 'PERSON_MISMATCH', status: 409, retryable: false });
    expect(calls).toHaveLength(1);
    expect(onAuthFailure).not.toHaveBeenCalled();
  });
});

describe('429 TOO_MANY_RUNNING (P11-K81: cards, /kpis, calendar, map)', () => {
  it('is tried once more after Retry-After, then the error is the person\'s', async () => {
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const { fetch, calls } = mockFetch(tooMany('TOO_MANY_RUNNING'), tooMany('TOO_MANY_RUNNING'), jsonResponse(200, ok('late')));
    const err = await caught(client(fetch, { sleep, maxRetries: 2 }).get('/insights/kpis/values'));
    expect(calls).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0][0]).toBeGreaterThanOrEqual(1000);
    expect(err).toMatchObject({ code: 'RATE_LIMITED', status: 429, details: { reason: 'TOO_MANY_RUNNING', scope: 'PERSON' } });
  });

  it('a second try that gets through is the answer', async () => {
    const { fetch, calls } = mockFetch(tooMany('TOO_MANY_RUNNING', 'SERVER'), jsonResponse(200, ok({ items: [] })));
    const res = await client(fetch, { sleep: noSleep, maxRetries: 2 }).get('/insights/map');
    expect(res.data).toEqual({ items: [] });
    expect(calls).toHaveLength(2);
  });

  it('the mock answers as the gate of the server does: 429, the details and the same Retry-After; then the handler again', async () => {
    const server = createMockServer({ baseUrl: '/api/v1' }).on('POST', '/kpis/values', () => ({ items: [] }));
    server.tooManyRunning('POST', '/kpis/values', 2, { scope: 'SERVER', retryAfterSeconds: 3 });
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const api = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, sleep, maxRetries: 2 });
    const err = await caught(api.post('/kpis/values', {}));
    expect(err).toMatchObject({ code: 'RATE_LIMITED', status: 429, retryable: true, retryAfterSeconds: 3, details: { reason: 'TOO_MANY_RUNNING', scope: 'SERVER', max: 8, retryAfterSeconds: 3 } });
    expect(sleep).toHaveBeenCalledTimes(1);
    expect((await api.post('/kpis/values', {})).data).toEqual({ items: [] });
  });

  it('the real server gives every 429 the header 60: the wait in the details counts (joined server, 31 December)', async () => {
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const real = (after: number) => jsonResponse(429, fail('RATE_LIMITED', 'Too many reports are running. Please wait a moment', { retryable: true, details: { reason: 'TOO_MANY_RUNNING', scope: 'PERSON', max: 2, retryAfterSeconds: after } }), { 'Retry-After': '60' });
    const { fetch, calls } = mockFetch(real(5), jsonResponse(200, ok({ rows: [] })));
    expect((await client(fetch, { sleep, maxRetries: 2 }).post('/reports/RPT-14/run', {})).data).toEqual({ rows: [] });
    expect(calls).toHaveLength(2);
    expect(sleep.mock.calls[0][0]).toBeGreaterThanOrEqual(5000);
    expect(sleep.mock.calls[0][0]).toBeLessThanOrEqual(6000);
    // too many sign-in codes: 15 minutes, not one
    expect((await caught(client(mockFetch(real(900)).fetch, { sleep, maxRetries: 0 }).get('/x'))).retryAfterSeconds).toBe(900);
    // a gateway's 429 has only the header
    const bare = mockFetch(jsonResponse(429, fail('RATE_LIMITED', 'Slow down', { retryable: true }), { 'Retry-After': '30' }));
    expect((await caught(client(bare.fetch, { sleep, maxRetries: 0 }).get('/x'))).retryAfterSeconds).toBe(30);
  });

  it('other 429s keep the usual retries', async () => {
    for (const reason of [null, 'TOO_MANY_WAITING']) {
      const { fetch, calls } = mockFetch(tooMany(reason), tooMany(reason), tooMany(reason));
      await caught(client(fetch, { sleep: noSleep, maxRetries: 2 }).get('/x'));
      expect(calls).toHaveLength(3);
    }
  });
});

describe('SERVER_BUSY (503, Retry-After)', () => {
  it('waits as long as Retry-After says (with a little spread), at most the usual retries, same key', async () => {
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const { fetch, calls } = mockFetch(busy(), busy(), jsonResponse(201, ok({ id: 'n1' })));
    const res = await client(fetch, { sleep, maxRetries: 2, retryBaseDelayMs: 300 }).post('/admin/customers', { name: 'A' });
    expect(res.data).toEqual({ id: 'n1' });
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => c.headers.get('Idempotency-Key'))).size).toBe(1);
    for (const [ms] of sleep.mock.calls) {
      expect(ms).toBeGreaterThanOrEqual(2000);
      expect(ms).toBeLessThanOrEqual(2400);
    }
    const again = mockFetch(busy(), busy(), busy());
    const err = await caught(client(again.fetch, { sleep, maxRetries: 2 }).post('/admin/customers', { name: 'A' }));
    expect(again.calls).toHaveLength(3);
    expect(err).toMatchObject({ code: 'INTERNAL_ERROR', status: 503, retryAfterSeconds: 2 });
  });

  it('does not wait by itself for a Retry-After above the limit; the header wins over details', async () => {
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const { fetch, calls } = mockFetch(busy('120'));
    const err = await caught(client(fetch, { sleep, maxRetries: 2 }).get('/x'));
    expect(calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(err.retryAfterSeconds).toBe(120);
  });

  it('a write sent again unchanged after an unknown outcome keeps its key; a changed one or one after a definitive answer gets a new key', async () => {
    const { fetch, calls } = mockFetch(busy(), new TypeError('Failed to fetch'), jsonResponse(201, ok('a')), jsonResponse(201, ok('b')), jsonResponse(409, fail('DUPLICATE', 'Taken')), jsonResponse(201, ok('c')));
    const api = client(fetch, { sleep: noSleep, maxRetries: 0 });
    await expect(api.post('/admin/customers', { name: 'A' })).rejects.toMatchObject({ status: 503 });
    await expect(api.post('/admin/customers', { name: 'A' })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    await api.post('/admin/customers', { name: 'A' });
    const k = calls.map((c) => c.headers.get('Idempotency-Key'));
    expect(k[1]).toBe(k[0]);
    expect(k[2]).toBe(k[0]);
    // after success the same form is a new write
    await api.post('/admin/customers', { name: 'A' });
    expect(calls[3].headers.get('Idempotency-Key')).not.toBe(k[0]);
    await expect(api.post('/admin/customers', { name: 'B' })).rejects.toMatchObject({ code: 'DUPLICATE' });
    await api.post('/admin/customers', { name: 'B' });
    expect(calls[5].headers.get('Idempotency-Key')).not.toBe(calls[4].headers.get('Idempotency-Key'));
  });

  it('sends the caller\'s key from the Idempotency-Key header instead of a new one', async () => {
    const { fetch, calls } = mockFetch(jsonResponse(201, ok('a')));
    await client(fetch).post('/x', {}, { headers: { 'Idempotency-Key': 'attempt-1' } });
    expect(calls[0].headers.get('Idempotency-Key')).toBe('attempt-1');
  });
});

describe('timeouts and retries', () => {
  it('repeats a write only when nothing was done, keeping the same idempotency key', async () => {
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const { fetch, calls } = mockFetch(jsonResponse(503, fail('MAINTENANCE_BLOCKED', 'Busy', { retryable: true })), jsonResponse(429, fail('RATE_LIMITED', 'Slow', { retryable: true })), jsonResponse(201, ok({ id: 'v1' })));
    const res = await client(fetch, { sleep, maxRetries: 2, retryBaseDelayMs: 100 }).post('/visits', { a: 1 });
    expect(res.data).toEqual({ id: 'v1' });
    expect(res.status).toBe(201);
    expect(calls).toHaveLength(3);
    const keys = new Set(calls.map((c) => c.headers.get('Idempotency-Key')));
    expect(keys.size).toBe(1);
    const reqIds = new Set(calls.map((c) => c.headers.get('X-Request-Id')));
    expect(reqIds.size).toBe(3);
    expect(sleep.mock.calls[0][0]).toBeGreaterThanOrEqual(100);
    expect(sleep.mock.calls[1][0]).toBeGreaterThanOrEqual(200);
  });

  it('never repeats a write by itself after a lost connection, a timeout or another server error; reads are repeated', async () => {
    const a = mockFetch(new TypeError('Failed to fetch'), jsonResponse(201, ok('x')));
    await expect(client(a.fetch, { maxRetries: 2 }).post('/visits', { a: 1 })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(a.calls).toHaveLength(1);
    const b = mockFetch(jsonResponse(500, fail('INTERNAL_ERROR', 'Boom', { retryable: true })));
    await expect(client(b.fetch, { maxRetries: 2 }).patch('/visits/1', { a: 1 })).rejects.toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(b.calls).toHaveLength(1);
    const c = mockFetch(new TypeError('Failed to fetch'), jsonResponse(200, ok('ok')));
    await expect(client(c.fetch, { maxRetries: 2 }).get('/visits')).resolves.toMatchObject({ data: 'ok' });
    expect(c.calls).toHaveLength(2);
  });
  it('gives up after maxRetries and does not retry non-retryable errors', async () => {
    const r = () => jsonResponse(429, fail('RATE_LIMITED', 'Slow down', { retryable: true }));
    const a = mockFetch(r(), r(), r());
    await expect(client(a.fetch, { maxRetries: 1 }).get('/x')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(a.calls).toHaveLength(2);
    const b = mockFetch(jsonResponse(422, fail('VALIDATION_FAILED', 'Bad', { details: { fields: { name: 'Required' } } })));
    const err = await caught(client(b.fetch).post('/x', {}));
    expect(b.calls).toHaveLength(1);
    expect(err.fieldErrors).toEqual({ name: 'Required' });
    const c = mockFetch(jsonResponse(502, 'Bad gateway'), jsonResponse(200, ok('ok')));
    await expect(client(c.fetch).get('/x', { retries: 1 })).resolves.toMatchObject({ data: 'ok' });
  });

  it('times out slow requests as retryable TIMEOUT', async () => {
    const hang: typeof fetch = (_u, init) =>
      new Promise((_r, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
    const err = await caught(client(hang, { timeoutMs: 20, maxRetries: 0 }).get('/slow'));
    expect(err).toMatchObject({ code: 'TIMEOUT', retryable: true });
  });

  it('reports caller cancellation as ABORTED without retrying', async () => {
    const ctrl = new AbortController();
    const hang = vi.fn<typeof fetch>((_u, init) => new Promise((_r, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))));
    const p = client(hang, { maxRetries: 3 }).get('/slow', { signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ code: 'ABORTED', retryable: false });
    expect(hang).toHaveBeenCalledTimes(1);
  });

  it('wraps unexpected errors as UNKNOWN', async () => {
    const c = client(mockFetch(jsonResponse(200, ok(1))).fetch, {
      auth: {
        getAccessToken: () => {
          throw new Error('storage broken');
        },
      },
    });
    await expect(c.get('/x')).rejects.toMatchObject({ code: 'UNKNOWN', message: 'storage broken' });
  });
});

describe('helpers', () => {
  it('builds URLs', () => {
    expect(buildUrl('/api/v1/', '/x')).toBe('/api/v1/x');
    expect(buildUrl('/api/v1', 'https://other/x', { a: 1 })).toBe('https://other/x?a=1');
    expect(buildUrl('/api/v1', 'x?y=1', { a: true, b: null })).toBe('/api/v1/x?y=1&a=true');
    expect(buildUrl('/api/v1', 'x', {})).toBe('/api/v1/x');
  });

  it('knows the stable error codes and status mapping', () => {
    expect(ERROR_CODES).toContain('SCOPE_VIOLATION');
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    expect(isKnownErrorCode('FORBIDDEN')).toBe(true);
    expect(isKnownErrorCode('NOPE')).toBe(false);
    expect([400, 401, 403, 404, 409, 422, 426, 429, 503, 500].map(codeForStatus)).toEqual([
      'VALIDATION_FAILED',
      'UNAUTHENTICATED',
      'FORBIDDEN',
      'NOT_FOUND',
      'CONFLICT',
      'VALIDATION_FAILED',
      'FORCE_UPDATE_REQUIRED',
      'RATE_LIMITED',
      'MAINTENANCE_BLOCKED',
      'INTERNAL_ERROR',
    ]);
    const e = new ApiError({ code: 'NETWORK_ERROR', message: 'x' });
    expect(e.retryable).toBe(true);
    expect(e.fieldErrors).toEqual({});
    expect(e).toBeInstanceOf(Error);
  });

  it('reads config from env with safe defaults', () => {
    expect(readApiConfig({})).toEqual({ baseUrl: '/api/v1', mode: 'mock', timeoutMs: 15000, maxRetries: 2 });
    expect(readApiConfig({ VITE_API_MODE: 'LIVE', VITE_API_BASE_URL: 'http://localhost:3000/api/v1/', VITE_API_TIMEOUT_MS: '5000', VITE_API_MAX_RETRIES: '0' })).toEqual({
      baseUrl: 'http://localhost:3000/api/v1',
      mode: 'live',
      timeoutMs: 5000,
      maxRetries: 0,
    });
    expect(readApiConfig({ VITE_API_MODE: 'weird', VITE_API_TIMEOUT_MS: '-1', VITE_API_MAX_RETRIES: 'x' })).toMatchObject({ mode: 'mock', timeoutMs: 15000, maxRetries: 2 });
    expect(readApiConfig().mode).toBe('mock');
  });

  it('validation helpers produce field errors', () => {
    const s = z.object({ mobile: schemas.mobileIN, email: schemas.email, code: schemas.orgCode, d: schemas.isoDate, at: schemas.isoDateTime, id: schemas.id });
    const bad = validate(s, { mobile: '123', email: 'x', code: 'a', d: '1/1/2026', at: 'now', id: '' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['at', 'code', 'd', 'email', 'id', 'mobile']);
    const good = validate(s, { mobile: '9876543210', email: 'a@b.co', code: 'NOVACP', d: '2026-12-14', at: '2026-12-14T10:00:00+05:30', id: 'x' });
    expect(good.ok).toBe(true);
    expect(() => parseOrThrow(z.string(), 1)).toThrow(ApiError);
    const r = z.string().safeParse(1);
    expect(zodFieldErrors(r.error!)).toHaveProperty('_');
    expect(pageSchema(z.number()).parse({ items: [1], nextCursor: null, hasMore: false }).items).toEqual([1]);
  });
});

describe('mock server (VITE_API_MODE=mock)', () => {
  it('routes by method and :params, wraps results in the envelope and maps ApiError', async () => {
    const server = createMockServer({ baseUrl: '/api/v1' })
      .on('GET', '/employees/:id', ({ params }) => ({ id: params.id }))
      .on('POST', '/visits', ({ body }) => ({ created: body }))
      .on('GET', '/boom', () => {
        throw new ApiError({ code: 'FORBIDDEN', message: 'No', status: 403 });
      })
      .on('GET', '/crash', () => {
        throw new Error('bug');
      });
    const c = createHttpClient({ baseUrl: '/api/v1', fetch: server.fetch, sleep: noSleep, maxRetries: 0 });
    await expect(c.get('/employees/e%201')).resolves.toMatchObject({ data: { id: 'e 1' }, status: 200 });
    const first = await c.post('/visits', { n: 1 }, { idempotencyKey: 'k1' });
    expect(first).toMatchObject({ data: { created: { n: 1 } }, status: 201 });
    // Same idempotency key, same request → the stored answer (marked replayed), not a second create.
    const replay = await c.post('/visits', { n: 1 }, { idempotencyKey: 'k1' });
    expect([replay.data, replay.status, replay.replayed]).toEqual([{ created: { n: 1 } }, 201, true]);
    // Same key for another request → 409 CONFLICT, as the server answers.
    await expect(c.post('/visits', { n: 2 }, { idempotencyKey: 'k1' })).rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
    expect(server.seenIdempotencyKeys.size).toBe(1);
    await expect(c.get('/boom')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await expect(c.get('/crash')).rejects.toMatchObject({ code: 'UNKNOWN', status: 500 });
    await expect(c.get('/nothing')).rejects.toMatchObject({ code: 'MOCK_NOT_IMPLEMENTED', status: 501 });
  });

  it('a fixed path wins over a parameter whatever the order the routes were added in', async () => {
    const server = createMockServer().on('GET', '/reports/:code', ({ params }) => `report ${params.code}`).on('GET', '/reports/exports', () => 'exports');
    const read = async (p: string) => ((await (await server.fetch(new URL(`http://x/api/v1${p}`))).json()) as { data: unknown }).data;
    expect(await read('/reports/exports')).toBe('exports');
    expect(await read('/reports/RPT-05')).toBe('report RPT-05');
  });

  it('supports artificial latency and URL inputs', async () => {
    const server = createMockServer({ latencyMs: 1 }).on('GET', '/ping', () => 'pong');
    const res = await server.fetch(new URL('http://x/api/v1/ping'));
    expect(await res.json()).toMatchObject({ success: true, data: 'pong' });
  });
});
