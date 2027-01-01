/**
 * HTTP client for the Beatplan REST API (BUILD_GUIDE Part H.1).
 *
 * - Unwraps the standard `{ success, data, meta }` envelope and throws `ApiError` for failures.
 * - Sends `X-Request-Id` on every call and `Idempotency-Key` on mutating calls (POST/PUT/PATCH/DELETE).
 *   The same idempotency key is reused across automatic retries of one logical call, and across presses of the same
 *   action until a definite answer (src/api/keyMemory.ts).
 * - Bearer token from a pluggable auth provider; on 401 UNAUTHENTICATED / TOKEN_EXPIRED it refreshes once
 *   (single-flight: concurrent 401s share one refresh) and replays the request. Other 401s (e.g.
 *   INVALID_CREDENTIALS) are never refreshed. A transient refresh failure rethrows that failure (session kept).
 * - Timeout per attempt and exponential-backoff retry for retryable errors only.
 * - Optional Zod schema to validate `data`.
 *
 * Not wired into screens yet: the prototype still reads local zustand state.
 */
import type { ZodType } from 'zod';
import { ApiError, codeForStatus, isAlreadySaved, isResultUnknown, isServerBusy, isTooManyRunning, markMayHaveBeenSaved, mayHaveBeenSaved } from './errors';
import { forgetKey, forgetScope, openKeyFor } from './keyMemory';
import { emitSaveEvent } from './saveEvents';
import { envelopeSchema, type ApiMeta, type Page, type Pagination } from './envelope';
import { parseOrThrow } from './validation';
import { uuid } from '@/lib/utils';
import { holdsUnfinishedMarker } from '@/lib/dateEntry';
import { t } from '@/i18n';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type QueryValue = string | number | boolean | null | undefined | (string | number | boolean)[];

/** Outcome of a token refresh: transient failures (`definitive: false`) must never end the session. */
export type RefreshResult = { ok: true; token: string } | { ok: false; definitive: boolean; error?: ApiError };

/** Codes that trigger refresh-and-retry (only with HTTP 401). */
const REFRESHABLE: readonly string[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED'];
/** Codes on a session-carrying call that mean the session is gone. */
export const SESSION_ENDING_CODES: readonly string[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED', 'DEVICE_REVOKED', 'CHANNEL_NOT_ALLOWED', 'ACCOUNT_INACTIVE'];

/**
 * The session is gone. CHANNEL_NOT_ALLOWED says two things: the account may not use this channel (the session ends), or
 * one function is for the other channel only (`details.permission` or `details.required`): then only that is refused.
 */
export function endsSession(err: ApiError): boolean {
  if (!SESSION_ENDING_CODES.includes(err.code)) return false;
  const d = err.details as { permission?: unknown; required?: unknown } | null | undefined;
  return !(err.code === 'CHANNEL_NOT_ALLOWED' && (d?.permission || d?.required));
}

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
  /** Clock for the open-key memory (tests). */
  now?: () => number;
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
  /** The server answered from an earlier attempt with this Idempotency-Key (`Idempotent-Replayed: true`). */
  replayed?: boolean;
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
/** Longest `Retry-After` the client waits for by itself; a longer one is left to the person. */
export const RETRY_AFTER_CAP_MS = 10_000;
const RETRY_SPREAD_MAX_MS = 1_000;
/** A body with the operation id / client id its route deduplicates on (forms, approvals, record steps, comments). */
const carriesOperationId = (b: unknown) => Boolean(b) && typeof b === 'object' && !Array.isArray(b) && ['operationId', 'clientId'].some((k) => typeof (b as Record<string, unknown>)[k] === 'string');
/** Answers that say the request was refused before anything was done. */
const NOT_DONE_CODES: readonly string[] = ['RATE_LIMITED', 'MAINTENANCE_BLOCKED'];
const headerKey = (h: Record<string, string> | undefined) => (h ? Object.entries(h).find(([k]) => k.toLowerCase() === 'idempotency-key')?.[1] : undefined);
const fileSig = (f: Blob) => `file:${typeof File !== 'undefined' && f instanceof File ? `${f.name}:${f.lastModified}` : ''}:${f.size}:${f.type}`;
/** Same method, path, query and body = the same write; a file counts by name, size, date and type. */
function signatureOf(method: HttpMethod, path: string, o: RequestOptions<unknown>): string | null {
  const b = o.body;
  try {
    const body =
      typeof FormData !== 'undefined' && b instanceof FormData
        ? `form:${JSON.stringify([...b.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : fileSig(v)]))}`
        : typeof Blob !== 'undefined' && b instanceof Blob
          ? fileSig(b)
          : JSON.stringify(b ?? null);
    return `${method} ${path} ${JSON.stringify(o.query ?? {})} ${body}`;
  } catch {
    return null;
  }
}
/**
 * No definite answer for this key yet, so it stays open: any 5xx (SERVER_BUSY too — an earlier attempt with the key may
 * have been lost), 408 / 429, a lost connection or a timeout, a 2xx we could not read, a 401 (the request was not
 * looked at), and 409 CONFLICT while the first attempt is still running (P11-K25). 409 ALREADY_SAVED is definite: the
 * app shows it and loads the lists again (saveEvents), so the next press is a new action with a new key — else the
 * person would get the same 409 for the key's whole life on the server (24 h).
 */
const keyStaysOpen = (e: ApiError) =>
  !isAlreadySaved(e) &&
  (e.status >= 500 ||
    e.status === 0 ||
    e.status === 401 ||
    e.status === 408 ||
    e.status === 429 ||
    e.code === 'NETWORK_ERROR' ||
    e.code === 'TIMEOUT' ||
    isResultUnknown(e) ||
    (e.code === 'CONFLICT' && e.retryable));
/** A write that sets a resource's state: its success overtakes earlier open writes to the same address. */
const SETS_STATE: ReadonlySet<HttpMethod> = new Set(['PUT', 'PATCH', 'DELETE']);
/** Answers to a write that tell what happened to an earlier attempt (shown once for the whole app). */
function announce(method: HttpMethod, res: ApiResult<unknown> | null, err: ApiError | null) {
  if (!MUTATING.has(method)) return;
  if (res?.replayed) emitSaveEvent({ kind: 'REPLAYED' });
  if (err && isAlreadySaved(err)) emitSaveEvent({ kind: 'ALREADY_SAVED' });
}
/** `Retry-After` in seconds (a number or an HTTP date); undefined when absent or unreadable. */
function retryAfterOf(h: Headers): number | undefined {
  const v = h.get('retry-after');
  if (!v) return undefined;
  if (/^\d+$/.test(v.trim())) return Number(v.trim());
  const at = Date.parse(v);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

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

  async request<T>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<ApiResult<T>> {
    // P10-W49: a form value still marked as an unfinished date (src/features/forms/unfinished.ts) never leaves the browser.
    if (MUTATING.has(method) && holdsUnfinishedMarker(options.body)) throw unfinishedDateError();
    // The caller's key (option or header) wins; else a write sent again unchanged after an unknown outcome keeps its key.
    const explicitKey = options.idempotencyKey === false ? undefined : (options.idempotencyKey ?? headerKey(options.headers));
    const sig = MUTATING.has(method) && options.idempotencyKey !== false && !explicitKey ? signatureOf(method, path, options) : null;
    const now = this.opts.now ?? Date.now;
    // Only a signed-in request's key goes to sessionStorage: an anonymous one (sign-in, OTP, reset) stays in memory.
    const memoryOnly = Boolean(options.anonymous) || !this.opts.auth;
    const idempotencyKey = options.idempotencyKey === false ? undefined : (explicitKey ?? (sig ? openKeyFor(sig, now(), path, memoryOnly) : undefined));
    const maxRetries = options.retries ?? this.opts.maxRetries;
    let refreshed = false;
    let attempt = 0;
    // An earlier attempt of this write may have been saved (its answer was unclear).
    let earlierUnclear = false;
    for (;;) {
      try {
        const res = await this.attempt<T>(method, path, options, idempotencyKey, attempt);
        // A definite answer: the next press is a new action, and earlier open writes to this resource are overtaken.
        forgetKey(idempotencyKey);
        if (SETS_STATE.has(method)) forgetScope(path);
        announce(method, res, null);
        return res;
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError({ code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e), cause: e });
        if (!options.anonymous && err.status === 401 && REFRESHABLE.includes(err.code) && !refreshed && this.opts.auth?.refresh) {
          refreshed = true;
          const r = await this.refreshToken();
          if (r.ok) continue;
          // The request was not looked at: its key stays open. Transient refresh failure (network, 5xx, 429, 409): the session is not gone — surface that failure.
          if (!r.definitive && r.error) throw r.error;
          this.opts.auth.onAuthFailure?.(err);
          throw err;
        }
        if (!options.anonymous && endsSession(err)) this.opts.auth?.onAuthFailure?.(err);
        const delay = attempt < maxRetries && !options.signal?.aborted ? this.retryDelay(method, err, attempt, Boolean(explicitKey) || carriesOperationId(options.body)) : null;
        if (delay !== null) {
          if (mayHaveBeenSaved(err)) earlierUnclear = true;
          await (this.opts.sleep ?? defaultSleep)(delay);
          attempt++;
          continue;
        }
        // A definite refusal ends the key; after an unknown outcome it stays open (keyStaysOpen).
        if (!keyStaysOpen(err)) forgetKey(idempotencyKey);
        // "Nothing saved" (busy, 429, maintenance, not signed in) speaks for this attempt only: an earlier one of the same
        // write may have been saved.
        if (earlierUnclear && MUTATING.has(method) && (err.status >= 500 || err.status === 429 || err.status === 401 || err.code === 'MAINTENANCE_BLOCKED')) markMayHaveBeenSaved(err);
        announce(method, null, err);
        throw err;
      }
    }
  }

  /**
   * When to send a request again by itself (null = not): reads always on a retryable error; a write only when the server
   * said that nothing was saved (SERVER_BUSY, RATE_LIMITED, MAINTENANCE_BLOCKED), or RESULT_UNKNOWN that the server
   * marks `retryable` (the request carries its Idempotency-Key, so the repeat is answered from the first attempt,
   * P11-K27) — never after a timeout, a lost connection or another server error, where it may have been saved. `Retry-After` is respected up to a limit (beyond
   * it the person decides), with a little random spread so that many clients do not come back at the same moment.
   */
  private retryDelay(method: HttpMethod, err: ApiError, attempt: number, replaySafe = false): number | null {
    if (!err.retryable) return null;
    if (MUTATING.has(method) && !(isServerBusy(err) || NOT_DONE_CODES.includes(err.code) || isResultUnknown(err))) return null;
    // Review of 7a045ee: a write that may have been saved (a gateway's 5xx page) is repeated only when the repeat is
    // answered from the first attempt — the caller's key for a route that honours it, or an operation id in the body.
    if (MUTATING.has(method) && mayHaveBeenSaved(err) && !isResultUnknown(err) && !replaySafe) return null;
    // P11-K81: too much of this person's (or the server's) figures runs at once — one more try after the wait, then the
    // person decides (a card says so with Try again); more repeats would only queue up behind the same work.
    if (isTooManyRunning(err) && attempt >= 1) return null;
    const after = err.retryAfterSeconds;
    if (after === undefined) return this.backoff(attempt);
    const ms = after * 1000;
    if (ms > RETRY_AFTER_CAP_MS) return null;
    return Math.round(ms + Math.random() * Math.min(RETRY_SPREAD_MAX_MS, ms * 0.2));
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
        const failure = new ApiError({
          code,
          message: res.statusText || `HTTP ${res.status}`,
          status: res.status,
          requestId: serverRequestId,
          retryable: res.status >= 500 || res.status === 429 || undefined,
          retryAfterSeconds: retryAfterOf(res.headers),
        });
        // A 5xx page that is not our answer (a gateway's): whether the server saved is not known.
        throw res.status >= 500 ? markMayHaveBeenSaved(failure) : failure;
      }
      // A 2xx to a write that is not our answer (a proxy page, a cut-off body): it may well be saved — not a success.
      if (MUTATING.has(method))
        throw new ApiError({
          code: 'INVALID_RESPONSE',
          message: 'Response is not a standard API envelope',
          status: res.status,
          requestId: serverRequestId,
          details: { reason: 'RESULT_UNKNOWN' },
          retryable: false,
        });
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
        retryAfterSeconds: retryAfterOf(res.headers),
      });
    }
    const replayed = res.headers.get('idempotent-replayed') === 'true';
    let data: T;
    try {
      data = options.schema ? parseOrThrow(options.schema, env.data, 'Response did not match the expected schema') : (env.data as T);
    } catch (e) {
      // A write the server saved but whose answer this screen cannot read: unknown for the person, never "failed".
      if (!MUTATING.has(method) || !(e instanceof ApiError)) throw e;
      throw new ApiError({
        code: 'INVALID_RESPONSE',
        message: e.message,
        status: res.status,
        requestId: reqId,
        details: { reason: 'RESULT_UNKNOWN', issues: (e.details as { issues?: unknown })?.issues },
        retryable: false,
      });
    }
    return { data, meta: { ...env.meta, requestId: reqId }, pagination: env.pagination, status: res.status, requestId: reqId, ...(replayed ? { replayed } : {}) };
  }
}

export function createHttpClient(options: HttpClientOptions): HttpClient {
  return new HttpClient(options);
}

/** The normal validation error for a form date left unfinished (a year still being typed, a half-cleared field). */
export function unfinishedDateError(): ApiError {
  return new ApiError({ code: 'VALIDATION_FAILED', status: 400, message: t('err.VALIDATION_FAILED.DATE_INCOMPLETE'), details: { reason: 'DATE_INCOMPLETE' }, retryable: false });
}
