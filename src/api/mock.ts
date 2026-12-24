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
  /** Tests only: the Idempotency-Key of every request answered busy (newest last). */
  readonly busyKeys: readonly (string | null)[];
  /** Tests only: the last requests answered (`METHOD /path?query`, newest last, at most 200). */
  readonly log: readonly string[];
}

export function createMockServer(opts: { baseUrl?: string; latencyMs?: number } = {}): MockServer {
  const routes: Route[] = [];
  const idem = new Map<string, unknown>();
  const base = (opts.baseUrl ?? '/api/v1').replace(/\/+$/, '');

  const json = (status: number, body: unknown, requestId: string) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId } });

  let gates: Promise<unknown>[] = [];
  const faults = new Map<string, unknown>();
  const busy = new Map<string, { times: number; after: number }>();
  const busyKeys: (string | null)[] = [];
  const log: string[] = [];
  const server: MockServer = {
    log,
    busyKeys,
    busy(method, path, times, retryAfterSeconds = 2) {
      if (times > 0) busy.set(`${method} ${path}`, { times, after: retryAfterSeconds });
      else busy.delete(`${method} ${path}`);
    },
    fault(method, path, body) {
      if (body === undefined) faults.delete(`${method} ${path}`);
      else faults.set(`${method} ${path}`, body);
    },
    seenIdempotencyKeys: idem,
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
        const env = fail('INTERNAL_ERROR', 'The server is busy. Please try again in a moment.', { details: { reason: 'SERVER_BUSY', retryAfterSeconds: b.after }, retryable: true, requestId });
        return new Response(JSON.stringify(env), { status: 503, headers: { 'Content-Type': 'application/json', 'X-Request-Id': requestId, 'Retry-After': String(b.after) } });
      }
      const key = headers.get('Idempotency-Key');
      if (key && idem.has(key)) return json(200, idem.get(key), requestId);

      for (const r of routes) {
        if (r.method !== method) continue;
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
        try {
          const data = await r.handler({ method, path, params, query: url.searchParams, body, headers });
          // A handler may answer with a ready-made Response (file downloads such as CSV exports).
          if (data instanceof Response) return data;
          const env = isPaged(data) ? ok(data.items, { requestId }, data.pagination) : ok(data, { requestId });
          if (key) idem.set(key, env);
          return json(method === 'POST' ? 201 : 200, env, requestId);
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
