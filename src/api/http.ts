/**
 * HTTP client for the Beatplan REST API (BUILD_GUIDE Part H.1).
 *
 * - Unwraps the standard `{ success, data, meta }` envelope and throws `ApiError` for failures.
 * - Sends `X-Request-Id` on every call and `Idempotency-Key` on mutating calls (POST/PUT/PATCH/DELETE).
 *   The same idempotency key is reused across automatic retries of one logical call.
 * - Bearer token from a pluggable auth provider; on 401 UNAUTHENTICATED / TOKEN_EXPIRED it refreshes once
 *   (single-flight: concurrent 401s share one refresh) and replays the request. Other 401s (e.g.
 *   INVALID_CREDENTIALS) are never refreshed. A transient refresh failure rethrows that failure (session kept).
 * - Timeout per attempt and exponential-backoff retry for retryable errors only.
 * - Optional Zod schema to validate `data`.
 *
 * Not wired into screens yet: the prototype still reads local zustand state.
 */
import type { ZodType } from 'zod';
import { ApiError, codeForStatus } from './errors';
import { envelopeSchema, type ApiMeta, type Page, type Pagination } from './envelope';
import { parseOrThrow } from './validation';
import { uuid } from '@/lib/utils';
import { anyDateFieldUnfinished, isUnfinishedDate, unfinishedDateIn } from '@/lib/dateEntry';
import { t } from '@/i18n';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type QueryValue = string | number | boolean | null | undefined | (string | number | boolean)[];

/** Outcome of a token refresh: transient failures (`definitive: false`) must never end the session. */
export type RefreshResult = { ok: true; token: string } | { ok: false; definitive: boolean; error?: ApiError };

/** Codes that trigger refresh-and-retry (only with HTTP 401). */
const REFRESHABLE: readonly string[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED'];
/** Codes on a session-carrying call that mean the session is gone. */
export const SESSION_ENDING_CODES: readonly string[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED', 'DEVICE_REVOKED', 'CHANNEL_NOT_ALLOWED', 'ACCOUNT_INACTIVE'];

function normalizeRefresh(r: RefreshResult | string | null): RefreshResult {
  if (typeof r === 'string') return { ok: true, token: r };
  if (r === null) return { ok: false, definitive: true };
  return r;
}

export interface AuthProvider {
  /** Current access token, or null when signed out. */
  getAccessToken(): string | null | Promise<string | null>;
  /**
   * Obtain a new access token (rotating refresh). A plain string / null is accepted for simple providers
   * (null = definitive failure).
   */
  refresh?(): Promise<RefreshResult | string | null>;
  /** Called when the session is definitively gone (refresh failed or auth error after refresh). */
  onAuthFailure?(error: ApiError): void;
}

export interface HttpClientOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  auth?: AuthProvider;
  timeoutMs?: number;
  maxRetries?: number;
  /** Base delay for exponential backoff (ms). */
  retryBaseDelayMs?: number;
  /** Extra headers on every request (e.g. X-App-Version, X-Tenant-Code). */
  defaultHeaders?: Record<string, string> | (() => Record<string, string>);
  /** Hook for tests / observability. */
  onRequest?: (info: { method: HttpMethod; url: string; requestId: string; attempt: number }) => void;
  sleep?: (ms: number) => Promise<void>;
}

export interface RequestOptions<T> {
  query?: Record<string, QueryValue>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Validate `data` against this schema. */
  schema?: ZodType<T>;
  /** Explicit Idempotency-Key; `false` disables it. Defaults to a fresh UUID for mutating methods. */
  idempotencyKey?: string | false;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Override the client's retry count for this call. */
  retries?: number;
  /** Skip the bearer token (sign-in, OTP, public config). */
  anonymous?: boolean;
  /** `blob`: a file download (CSV export) — a 2xx body is returned as `{ blob, filename }` (`DownloadResult`); errors are still envelopes. */
  responseType?: 'json' | 'blob';
}

/** A downloaded file: the body and the file name from Content-Disposition (null when the header is absent or not exposed). */
export interface DownloadResult {
  blob: Blob;
  filename: string | null;
}

/** File name from a Content-Disposition header (`filename*=UTF-8''…` preferred over `filename="…"`). */
export function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through to the plain name */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

export interface ApiResult<T> {
  data: T;
  meta: ApiMeta;
  pagination?: Pagination;
  status: number;
  requestId: string;
}

const MUTATING: ReadonlySet<HttpMethod> = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function newRequestId(): string {
  return uuid();
}

/** A fresh Idempotency-Key for create / submit / approve / sync calls. */
export function newIdempotencyKey(): string {
  return uuid();
}

export function buildUrl(baseUrl: string, path: string, query?: Record<string, QueryValue>): string {
  const base = baseUrl.replace(/\/+$/, '');
  const p = /^https?:\/\//.test(path) ? path : `${base}/${path.replace(/^\/+/, '')}`;
  if (!query) return p;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) for (const item of v) qs.append(k, String(item));
    else qs.append(k, String(v));
  }
  const s = qs.toString();
  return s ? `${p}${p.includes('?') ? '&' : '?'}${s}` : p;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class HttpClient {
  private readonly opts: Required<Pick<HttpClientOptions, 'timeoutMs' | 'maxRetries' | 'retryBaseDelayMs'>> & HttpClientOptions;
  private refreshing: Promise<RefreshResult> | null = null;

  constructor(options: HttpClientOptions) {
    this.opts = { timeoutMs: 15000, maxRetries: 2, retryBaseDelayMs: 300, ...options };
  }

  get baseUrl(): string {
    return this.opts.baseUrl;
  }

  get<T>(path: string, options?: RequestOptions<T>) {
    return this.request<T>('GET', path, options);
  }
  post<T>(path: string, body?: unknown, options?: RequestOptions<T>) {
    return this.request<T>('POST', path, { ...options, body });
  }
  put<T>(path: string, body?: unknown, options?: RequestOptions<T>) {
    return this.request<T>('PUT', path, { ...options, body });
  }
  patch<T>(path: string, body?: unknown, options?: RequestOptions<T>) {
    return this.request<T>('PATCH', path, { ...options, body });
  }
  delete<T>(path: string, options?: RequestOptions<T>) {
    return this.request<T>('DELETE', path, options);
  }

  /** GET a cursor-paginated list and return `{ items, nextCursor, hasMore }`. */
  async getPage<T>(path: string, options: RequestOptions<T[]> & { cursor?: string | null; limit?: number } = {}): Promise<Page<T>> {
    const { cursor, limit, query, ...rest } = options;
    const res = await this.request<T[]>('GET', path, { ...rest, query: { ...query, ...(cursor ? { cursor } : {}), ...(limit ? { limit } : {}) } });
    return { items: res.data, nextCursor: res.pagination?.nextCursor ?? null, hasMore: res.pagination?.hasMore ?? false };
  }

  async request<T>(method: HttpMethod, path: string, rawOptions: RequestOptions<T> = {}): Promise<ApiResult<T>> {
    // Phase 10 review: dates left unfinished never leave the browser (src/lib/dateEntry.ts).
    const guarded = guardDates(method, path, rawOptions);
    path = guarded.path;
    const options = guarded.options;
    const idempotencyKey = options.idempotencyKey === false ? undefined : (options.idempotencyKey ?? (MUTATING.has(method) ? newIdempotencyKey() : undefined));
    const maxRetries = options.retries ?? this.opts.maxRetries;
    let refreshed = false;
    let attempt = 0;
    for (;;) {
      try {
        return await this.attempt<T>(method, path, options, idempotencyKey, attempt);
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError({ code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e), cause: e });
        if (!options.anonymous && err.status === 401 && REFRESHABLE.includes(err.code) && !refreshed && this.opts.auth?.refresh) {
          refreshed = true;
          const r = await this.refreshToken();
          if (r.ok) continue;
          // Transient refresh failure (network, 5xx, 429, 409): the session is not gone — surface that failure.
          if (!r.definitive && r.error) throw r.error;
          this.opts.auth.onAuthFailure?.(err);
          throw err;
        }
        if (!options.anonymous && SESSION_ENDING_CODES.includes(err.code)) this.opts.auth?.onAuthFailure?.(err);
        if (err.retryable && attempt < maxRetries && !options.signal?.aborted) {
          await (this.opts.sleep ?? defaultSleep)(this.backoff(attempt));
          attempt++;
          continue;
        }
        throw err;
      }
    }
  }

  /** Single-flight refresh: concurrent callers share one in-flight refresh. */
  refreshToken(): Promise<RefreshResult> {
    const refresh = this.opts.auth?.refresh;
    if (!refresh) return Promise.resolve({ ok: false, definitive: true });
    if (!this.refreshing) {
      this.refreshing = refresh()
        .then(normalizeRefresh)
        .catch((e): RefreshResult => ({ ok: false, definitive: true, error: e instanceof ApiError ? e : undefined }))
        .finally(() => {
          this.refreshing = null;
        });
    }
    return this.refreshing;
  }

  private backoff(attempt: number): number {
    const base = this.opts.retryBaseDelayMs * 2 ** attempt;
    return Math.round(base + Math.random() * base * 0.2);
  }

  private async attempt<T>(method: HttpMethod, path: string, options: RequestOptions<T>, idempotencyKey: string | undefined, attempt: number): Promise<ApiResult<T>> {
    const requestId = newRequestId();
    const url = buildUrl(this.opts.baseUrl, path, options.query);
    const defaults = typeof this.opts.defaultHeaders === 'function' ? this.opts.defaultHeaders() : (this.opts.defaultHeaders ?? {});
    const headers: Record<string, string> = { Accept: 'application/json', ...defaults, 'X-Request-Id': requestId, ...options.headers };
    const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
    // Raw uploads (CSV / XLSX imports): a Blob is sent as-is with the caller's Content-Type (else the blob's type).
    const isRaw = typeof Blob !== 'undefined' && options.body instanceof Blob;
    if (isRaw && !headers['Content-Type']) headers['Content-Type'] = (options.body as Blob).type || 'application/octet-stream';
    if (options.body !== undefined && !isForm && !isRaw) headers['Content-Type'] = 'application/json';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    if (!options.anonymous && this.opts.auth) {
      const token = await this.opts.auth.getAccessToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    this.opts.onRequest?.({ method, url, requestId, attempt });

    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? this.opts.timeoutMs;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });

    let res: Response;
    try {
      const doFetch = this.opts.fetch ?? globalThis.fetch.bind(globalThis);
      res = await doFetch(url, {
        method,
        headers,
        body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : isRaw ? (options.body as Blob) : JSON.stringify(options.body),
        signal: controller.signal,
      });
    } catch (e) {
      if (timedOut) throw new ApiError({ code: 'TIMEOUT', message: `Request timed out after ${timeoutMs} ms`, requestId, retryable: true, cause: e });
      if (options.signal?.aborted) throw new ApiError({ code: 'ABORTED', message: 'Request was cancelled', requestId, retryable: false, cause: e });
      throw new ApiError({ code: 'NETWORK_ERROR', message: 'Network error — check your connection', requestId, retryable: true, cause: e });
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }

    const serverRequestId = res.headers.get('x-request-id') ?? requestId;
    if (options.responseType === 'blob' && res.ok) {
      const file: DownloadResult = { blob: await res.blob(), filename: filenameFromDisposition(res.headers.get('content-disposition')) };
      return { data: file as T, meta: { requestId: serverRequestId }, status: res.status, requestId: serverRequestId };
    }
    if (res.status === 204) return { data: undefined as T, meta: { requestId: serverRequestId }, status: 204, requestId: serverRequestId };

    let body: unknown;
    const text = await res.text();
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    const parsed = envelopeSchema.safeParse(body);
    if (!parsed.success) {
      if (!res.ok) {
        const code = codeForStatus(res.status);
        throw new ApiError({ code, message: res.statusText || `HTTP ${res.status}`, status: res.status, requestId: serverRequestId, retryable: res.status >= 500 || res.status === 429 || undefined });
      }
      throw new ApiError({ code: 'INVALID_RESPONSE', message: 'Response is not a standard API envelope', status: res.status, requestId: serverRequestId, details: body });
    }
    const env = parsed.data;
    const reqId = env.meta?.requestId ?? serverRequestId;
    if (!env.success) {
      throw new ApiError({
        code: env.error.code,
        message: env.error.message,
        details: env.error.details,
        retryable: env.error.retryable,
        status: res.status,
        requestId: reqId,
      });
    }
    const data = options.schema ? parseOrThrow(options.schema, env.data, 'Response did not match the expected schema') : (env.data as T);
    return { data, meta: { ...env.meta, requestId: reqId }, pagination: env.pagination, status: res.status, requestId: reqId };
  }
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  return new HttpClient(options);
}

/** The normal validation error for a date left unfinished (a year still being typed, a half-cleared field). */
export function unfinishedDateError(): ApiError {
  return new ApiError({ code: 'VALIDATION_FAILED', status: 400, message: t('ui.date.incomplete'), details: { reason: 'DATE_INCOMPLETE' }, retryable: false });
}

/**
 * Every request of every live screen passes here (one HttpClient per realm). A write is refused in the browser when
 * its body, query or path holds an unfinished date (year below 1000 or not 4 digits; the form renderer's
 * `unfinished:` marker) or while a date field on screen shows an unfinished date — nothing is sent. A read leaves such
 * a date out of its query (the filter counts as not set); a read whose path holds one is refused.
 */
function guardDates<T>(method: HttpMethod, path: string, options: RequestOptions<T>): { path: string; options: RequestOptions<T> } {
  const [base, qs] = path.split('?') as [string, string | undefined];
  const segmentBad = base.split('/').some((seg) => {
    try {
      return isUnfinishedDate(decodeURIComponent(seg));
    } catch {
      return false;
    }
  });
  if (segmentBad) throw unfinishedDateError();
  if (MUTATING.has(method)) {
    const inQs = qs ? [...new URLSearchParams(qs).values()].some(isUnfinishedDate) : false;
    // Sign-in, token refresh and sign-out carry no dates and must never wait for a field on screen.
    const session = options.anonymous || /^\/?(platform\/)?auth\//.test(base);
    if (inQs || unfinishedDateIn(options.body) !== null || unfinishedDateIn(options.query) !== null || (!session && anyDateFieldUnfinished())) throw unfinishedDateError();
    return { path, options };
  }
  let nextPath = path;
  if (qs) {
    const sp = new URLSearchParams(qs);
    const bad = [...sp.entries()].filter(([, v]) => isUnfinishedDate(v)).map(([k]) => k);
    if (bad.length) {
      bad.forEach((k) => sp.delete(k));
      const rest = sp.toString();
      nextPath = rest ? `${base}?${rest}` : base;
    }
  }
  const q = options.query;
  const badValue = (v: QueryValue) => (Array.isArray(v) ? v.some(isUnfinishedDate) : isUnfinishedDate(v));
  if (q && Object.values(q).some(badValue)) return { path: nextPath, options: { ...options, query: Object.fromEntries(Object.entries(q).filter(([, v]) => !badValue(v))) } };
  return { path: nextPath, options };
}
