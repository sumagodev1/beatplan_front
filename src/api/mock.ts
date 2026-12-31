/**
 * Mock transport for VITE_API_MODE=mock. It is a `fetch`-compatible function, so the real
 * HttpClient pipeline (envelope, errors, retries, idempotency) runs unchanged against it.
 * Handlers are registered per method + path pattern (`:param` segments) and return data or throw.
 */
import { ApiError } from './errors';
import { fail, ok, type Pagination } from './envelope';
import type { HttpMethod } from './http';
import { yearRangeIssues } from './mockDateRange';

export interface MockRequest {
  method: HttpMethod;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: unknown;
  headers: Headers;
}

export type MockHandler = (req: MockRequest) => unknown | Promise<unknown>;

const PAGED = Symbol('mockPaged');
interface PagedResult {
  [PAGED]: true;
  items: unknown[];
  pagination: Pagination;
}

/** Return a page from a mock handler: `data` is the items, the envelope carries `pagination` (as the server does). */
export function mockPage<T>(all: T[], page: number, pageSize: number): PagedResult {
  const items = all.slice((page - 1) * pageSize, page * pageSize);
  const hasMore = page * pageSize < all.length;
  return { [PAGED]: true, items, pagination: { page, pageSize, total: all.length, hasMore, nextCursor: hasMore ? String(page + 1) : null } };
}

/** Return a keyset page from a mock handler: `data` is the items, the envelope carries `pagination { nextCursor, hasMore }`. */
export function mockCursorPage<T>(items: T[], nextCursor: string | null): PagedResult {
  return { [PAGED]: true, items, pagination: { nextCursor, hasMore: nextCursor !== null } };
}

const isPaged = (v: unknown): v is PagedResult => typeof v === 'object' && v !== null && PAGED in v;

interface Route {
  method: HttpMethod;
  pattern: RegExp;
  keys: string[];
  handler: MockHandler;
}

function compile(path: string): { pattern: RegExp; keys: string[] } {
  const keys: string[] = [];
  const src = path
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { pattern: new RegExp(`^/?${src}/?$`), keys };
}

export interface MockServer {
  on(method: HttpMethod, path: string, handler: MockHandler): MockServer;
  fetch: typeof fetch;
  /** Requests wait for this (a handler set loaded on demand, e.g. a dynamically imported mock module). */
  gate(ready: Promise<unknown>): void;
  /** Idempotency keys already seen → replayed response (mirrors the server contract). */
  readonly seenIdempotencyKeys: ReadonlyMap<string, unknown>;
  /**
   * Tests only: answer `method path` (exact path, no query) with this body and status 200 instead of the handler —
   * e.g. a malformed answer to check that a screen fails safe. `undefined` removes it.
   */
  fault(method: HttpMethod, path: string, body: unknown): void;
  /**
   * Tests only: answer the next `times` requests `method path` (exact path, no query) as a busy server does — 503
   * INTERNAL_ERROR, `details.reason: SERVER_BUSY`, `Retry-After` (beatplan_back P11-K13). 0 removes it.
   */
  busy(method: HttpMethod, path: string, times: number, retryAfterSeconds?: number): void;
  /**
   * Tests only: answer the next `times` requests `method path` (exact path, no query) as the server's gate for cards,
   * `/kpis`, calendar and map does when too much runs at once (P11-K81) — 429 RATE_LIMITED `{ reason: 'TOO_MANY_RUNNING',
   * scope, max, retryAfterSeconds }` with the same `Retry-After`. Counted in `busyKeys` too. 0 removes it.
   */
  tooManyRunning(method: HttpMethod, path: string, times: number, opts?: { scope?: 'PERSON' | 'SERVER'; retryAfterSeconds?: number }): void;
  /** Tests only: the Idempotency-Key of every request answered busy (newest last). */
  readonly busyKeys: readonly (string | null)[];
  /**
   * Tests only: the next `times` requests `method path` (exact path, no query) end as the server's idempotency layer
   * lets them end (beatplan_back b2e4d64 / 58f69c9 / d18d853, P11-K25 – K27). The handler runs (the change is saved):
   * - `LOST`: the answer never arrives (a network error); the key then replays the stored answer with
   *   `Idempotent-Replayed: true` — or, with `answer: 'gone'`, answers 409 CONFLICT ALREADY_SAVED;
   * - `RESULT_UNKNOWN`: 503 INTERNAL_ERROR `reason: RESULT_UNKNOWN`, `retryable` (and `Retry-After`) only with a key;
   *   the key then answers 409 ALREADY_SAVED (or replays, `answer: 'stored'`);
   * - `IN_PROGRESS`: the handler has not finished yet — a network error; the same key answers 409 CONFLICT
   *   `retryable: true` until `finishInProgress()` runs it.
   * Routes that recognise repetitions by the ids in their body (P11-K26: files presign, devices, sync, tracking,
   * bootstrap) release the key instead and run again. `times: 0` removes it.
   */
  outcome(method: HttpMethod, path: string, kind: MockOutcome, opts?: { times?: number; answer?: 'stored' | 'gone' }): void;
  /** Tests only: let the requests held by `IN_PROGRESS` finish (their keys then replay the answer). */
  finishInProgress(): Promise<void>;
  /** Tests only: requests saved under `outcome(…)` (`METHOD /path`, oldest first). */
  readonly savedUnderOutcome: readonly string[];
  /** Tests only: the last requests answered (`METHOD /path?query`, newest last, at most 200). */
  readonly log: readonly string[];
}

export type MockOutcome = 'LOST' | 'RESULT_UNKNOWN' | 'IN_PROGRESS';

/** P11-K26: these run again for a repeated key instead of answering ALREADY_SAVED (their bodies carry the ids). */
const REPEATABLE_WRITES = [/^\/files\/presign-upload$/, /^\/devices(\/|$)/, /^\/sync(\/|$)/, /^\/tracking(\/|$)/, /^\/mobile\/bootstrap/];

/** What a key stands for (beatplan_back idempotency.interceptor.ts): running, saved without its answer, or answered. */
type IdemEntry = { sig: string; state: 'OPEN' | 'SAVED' | 'COMPLETED'; env?: unknown; status?: number };

function bodySignature(body: BodyInit | null | undefined): string {
  if (typeof body === 'string') return body;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return JSON.stringify([...body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `${v.name}:${v.size}`]));
  if (typeof Blob !== 'undefined' && body instanceof Blob) return `blob:${body.size}:${body.type}`;
  return '';
}

const lostAnswer = () => new TypeError('Failed to fetch');

export function createMockServer(opts: { baseUrl?: string; latencyMs?: number } = {}): MockServer {
  const routes: Route[] = [];
  const idem = new Map<string, IdemEntry>();
  const outcomes = new Map<string, { kind: MockOutcome; times: number; answer?: 'stored' | 'gone' }>();
  const held: (() => Promise<void>)[] = [];
  const savedUnderOutcome: string[] = [];
  const base = (opts.baseUrl ?? '/api/v1').replace(/\/+$/, '');

  const json = (status: number, body: unknown, requestId: string, extra: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId, ...extra } });

  let gates: Promise<unknown>[] = [];
  const faults = new Map<string, unknown>();
  const busy = new Map<string, { times: number; after: number; running?: 'PERSON' | 'SERVER' }>();
  /** P11-K81: `CARD_RUNS_PER_PERSON` and `CARD_RUNS_MAX` of the server's defaults. */
  const CARD_RUNS = { PERSON: 4, SERVER: 8 } as const;
  const busyKeys: (string | null)[] = [];
  const log: string[] = [];
  const server: MockServer = {
    log,
    busyKeys,
    busy(method, path, times, retryAfterSeconds = 2) {
      if (times > 0) busy.set(`${method} ${path}`, { times, after: retryAfterSeconds });
      else busy.delete(`${method} ${path}`);
    },
    tooManyRunning(method, path, times, o = {}) {
      if (times > 0) busy.set(`${method} ${path}`, { times, after: o.retryAfterSeconds ?? 1, running: o.scope ?? 'PERSON' });
      else busy.delete(`${method} ${path}`);
    },
    fault(method, path, body) {
      if (body === undefined) faults.delete(`${method} ${path}`);
      else faults.set(`${method} ${path}`, body);
    },
    seenIdempotencyKeys: idem,
    savedUnderOutcome,
    outcome(method, path, kind, o = {}) {
      const times = o.times ?? 1;
      if (times > 0) outcomes.set(`${method} ${path}`, { kind, times, answer: o.answer });
      else outcomes.delete(`${method} ${path}`);
    },
    async finishInProgress() {
      for (const run of held.splice(0)) await run();
    },
    gate(ready) {
      gates.push(ready.catch(() => undefined));
    },
    on(method, path, handler) {
      routes.push({ method, ...compile(path), handler });
      return server;
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (gates.length) {
        const pending = gates;
        await Promise.all(pending);
        gates = gates.filter((g) => !pending.includes(g));
      }
      if (opts.latencyMs) await new Promise((r) => setTimeout(r, opts.latencyMs));
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://mock.local');
      const method = (init?.method ?? 'GET').toUpperCase() as HttpMethod;
      const headers = new Headers(init?.headers);
      const requestId = headers.get('X-Request-Id') ?? 'mock';
      let path = url.pathname;
      if (path.startsWith(base)) path = path.slice(base.length) || '/';
      log.push(`${method} ${path}${url.search}`);
      if (log.length > 200) log.splice(0, log.length - 200);
      if (faults.has(`${method} ${path}`)) return json(200, faults.get(`${method} ${path}`), requestId);
      const b = busy.get(`${method} ${path}`);
      if (b) {
        if (--b.times <= 0) busy.delete(`${method} ${path}`);
        busyKeys.push(headers.get('Idempotency-Key'));
        if (b.running) {
          const details = { reason: 'TOO_MANY_RUNNING', scope: b.running, max: CARD_RUNS[b.running], retryAfterSeconds: b.after };
          return json(429, fail('RATE_LIMITED', 'Too many figures are being calculated. Please wait a moment', { details, retryable: true, requestId }), requestId, { 'Retry-After': String(b.after) });
        }
        const env = fail('INTERNAL_ERROR', 'The server is busy. Please try again in a moment.', { details: { reason: 'SERVER_BUSY', retryAfterSeconds: b.after }, retryable: true, requestId });
        return new Response(JSON.stringify(env), { status: 503, headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId, 'Retry-After': String(b.after) } });
      }
      const key = headers.get('Idempotency-Key');
      const sig = `${method} ${path}${url.search} ${bodySignature(init?.body)}`;
      const repeatable = REPEATABLE_WRITES.some((re) => re.test(path));
      const seen = key ? idem.get(key) : undefined;
      if (seen) {
        // The same key for another request is refused; otherwise the server tells what happened to the first one.
        if (seen.sig !== sig) return json(409, fail('CONFLICT', 'Idempotency-Key was already used for a different request', { retryable: false, requestId }), requestId);
        if (seen.state === 'OPEN') return json(409, fail('CONFLICT', 'A request with this Idempotency-Key is still in progress', { retryable: true, requestId }), requestId);
        if (seen.state === 'SAVED')
          return json(
            409,
            fail('CONFLICT', 'This request was already processed (at least in part) and its answer is no longer available. Reload to see the result.', {
              details: { reason: 'ALREADY_SAVED' },
              retryable: false,
              requestId,
            }),
            requestId,
          );
        return json(seen.status ?? 200, seen.env, requestId, { 'Idempotent-Replayed': 'true' });
      }
      const planned = outcomes.get(`${method} ${path}`);
      if (planned && --planned.times <= 0) outcomes.delete(`${method} ${path}`);

      // A fixed segment wins over a parameter (`/reports/exports` before `/reports/:code`), as on the server: the
      // features install their routes in whatever order their modules load, so the order must not decide.
      const matching = routes.filter((r) => r.method === method && r.pattern.test(path));
      const fewest = Math.min(...matching.map((r) => r.keys.length));
      for (const r of matching.filter((x) => x.keys.length === fewest)) {
        const m = r.pattern.exec(path);
        if (!m) continue;
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        let body: unknown;
        try {
          body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
        } catch {
          body = init?.body;
        }
        // Phase 11 §13.B0: a date outside the server's year range is a field error before any handler runs.
        const years = yearRangeIssues(method, path, url.searchParams, body);
        if (years.length) return json(400, fail('VALIDATION_FAILED', 'Request validation failed', { details: years, requestId }), requestId);
        const run = async (): Promise<{ response: Response } | { env: unknown; status: number }> => {
          const data = await r.handler({ method, path, params, query: url.searchParams, body, headers });
          // A handler may answer with a ready-made Response (file downloads such as CSV exports).
          if (data instanceof Response) return { response: data };
          return { env: isPaged(data) ? ok(data.items, { requestId }, data.pagination) : ok(data, { requestId }), status: method === 'POST' ? 201 : 200 };
        };
        if (planned?.kind === 'IN_PROGRESS') {
          if (key && !repeatable) idem.set(key, { sig, state: 'OPEN' });
          held.push(async () => {
            const done = await run().catch(() => null);
            if (done && 'env' in done) savedUnderOutcome.push(`${method} ${path}`);
            if (key && !repeatable) {
              if (done && 'env' in done) idem.set(key, { sig, state: 'COMPLETED', env: done.env, status: done.status });
              else idem.delete(key);
            }
          });
          throw lostAnswer();
        }
        try {
          const done = await run();
          if ('response' in done) return done.response;
          if (planned) {
            savedUnderOutcome.push(`${method} ${path}`);
            const gone = planned.kind === 'RESULT_UNKNOWN' ? planned.answer !== 'stored' : planned.answer === 'gone';
            if (key && !repeatable) idem.set(key, gone ? { sig, state: 'SAVED' } : { sig, state: 'COMPLETED', env: done.env, status: done.status });
            if (planned.kind === 'LOST') return Promise.reject(lostAnswer());
            const again = Boolean(key) || repeatable;
            const env = fail('INTERNAL_ERROR', 'The connection was interrupted while saving. Please check whether your change was saved before you repeat it.', {
              details: { reason: 'RESULT_UNKNOWN', ...(again ? { retryAfterSeconds: 1 } : {}) },
              retryable: again,
              requestId,
            });
            return json(503, env, requestId, again ? { 'Retry-After': '1' } : {});
          }
          if (key) idem.set(key, { sig, state: 'COMPLETED', env: done.env, status: done.status });
          return json(done.status, done.env, requestId);
        } catch (e) {
          if (e instanceof ApiError) return json(e.status || 400, fail(String(e.code), e.message, { details: e.details, retryable: e.retryable, requestId }), requestId);
          return json(500, fail('UNKNOWN', e instanceof Error ? e.message : 'Mock handler failed', { requestId }), requestId);
        }
      }
      return json(501, fail('MOCK_NOT_IMPLEMENTED', `No mock handler for ${method} ${path}`, { requestId }), requestId);
    }) as typeof fetch,
  };
  return server;
}
