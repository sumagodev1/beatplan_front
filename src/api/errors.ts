/**
 * Stable API error codes (BUILD_GUIDE Part H.1). The backend is the source of truth
 * (beatplan_back/src/contracts/error-codes.ts); src/auth/contract.test.ts fails when a server code is missing here.
 */
export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'TOKEN_EXPIRED',
  'FORBIDDEN',
  'CHANNEL_NOT_ALLOWED',
  'SCOPE_VIOLATION',
  'TENANT_SUSPENDED',
  'SUBSCRIPTION_EXPIRED',
  'ENTITLEMENT_NOT_AVAILABLE',
  'MODULE_NOT_ENABLED',
  'FEATURE_NOT_INCLUDED',
  'USER_LIMIT_EXCEEDED',
  'HIERARCHY_LIMIT_EXCEEDED',
  'QUOTA_EXCEEDED',
  'STORAGE_LIMIT_EXCEEDED',
  'VALIDATION_FAILED',
  'INVALID_TRANSITION',
  'EVIDENCE_REQUIRED',
  'CONFLICT',
  'DUPLICATE',
  'NOT_FOUND',
  'RATE_LIMITED',
  'FORCE_UPDATE_REQUIRED',
  'MAINTENANCE_BLOCKED',
  'DEVICE_NOT_ALLOWED',
  'DEVICE_REVOKED',
  'INTERNAL_ERROR',
  // Phase 2 (PHASE2_CONTRACT §1)
  'INVALID_CREDENTIALS',
  'ACCOUNT_INACTIVE',
  'ACCOUNT_LOCKED',
  'DEVICE_LIMIT_REACHED',
  'PASSWORD_POLICY_FAILED',
  // Phase 7 (PHASE7_CONTRACT §11.5, §11.6)
  'DUPLICATE_SUSPECTED',
  'IMPACT_CONFIRMATION_REQUIRED',
  // Phase 8 (PHASE8_CONTRACT §11.0): a target / commitment above what its parent allows
  'EXCEEDS_PARENT',
  // Phase 9 (PHASE9_CONTRACT §11.2): tracking without accepted consent; leave above the available balance
  'CONSENT_REQUIRED',
  'INSUFFICIENT_BALANCE',
  // Phase 11 (§13.B7b): an export file not ready yet, past its days, or no longer within the person's access
  'EXPORT_NOT_READY',
  'EXPORT_EXPIRED',
  'EXPORT_SCOPE_CHANGED',
  // Phase 11 (§13.B6a): a report or figure query past the statement timeout (503): narrow the filter or export
  'REPORT_TIMEOUT',
  // Phase 11 (§13.B7b): the days of a report are still being prepared (503, retryable): a file waits for them
  'REPORT_BUILDING',
  // Phase 11 (P11-C82, 409): `forUserId` names somebody other than the person signed in now; nothing was stored
  'PERSON_MISMATCH',
] as const;

export type KnownErrorCode = (typeof ERROR_CODES)[number];

/** Client-side codes for failures that never reached (or never came back from) the server. */
export const CLIENT_ERROR_CODES = ['NETWORK_ERROR', 'TIMEOUT', 'ABORTED', 'INVALID_RESPONSE', 'MOCK_NOT_IMPLEMENTED', 'UNKNOWN'] as const;
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];

/** Unknown server codes are preserved as plain strings so newer backends don't break older clients. */
export type ErrorCode = KnownErrorCode | ClientErrorCode | (string & {});

export function isKnownErrorCode(code: string): code is KnownErrorCode {
  return (ERROR_CODES as readonly string[]).includes(code);
}

/** Codes that mean "the session is gone": the UI should send the user to sign-in. */
export const AUTH_ERROR_CODES: readonly ErrorCode[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED', 'DEVICE_REVOKED', 'CHANNEL_NOT_ALLOWED', 'ACCOUNT_INACTIVE'];

/** Codes that are safe to retry automatically when the server does not say otherwise. */
const DEFAULT_RETRYABLE: readonly ErrorCode[] = ['RATE_LIMITED', 'NETWORK_ERROR', 'TIMEOUT', 'INTERNAL_ERROR'];

export interface ApiErrorInit {
  code: ErrorCode;
  message: string;
  status?: number;
  details?: unknown;
  retryable?: boolean;
  requestId?: string;
  cause?: unknown;
  /** The response's `Retry-After` header in seconds (see ApiError.retryAfterSeconds). */
  retryAfterSeconds?: number;
}

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: unknown;
  readonly retryable: boolean;
  readonly requestId?: string;
  private readonly retryAfterHeader?: number;

  constructor(init: ApiErrorInit) {
    super(init.message, init.cause !== undefined ? { cause: init.cause } : undefined);
    this.name = 'ApiError';
    this.code = init.code;
    this.status = init.status ?? 0;
    this.details = init.details;
    this.retryable = init.retryable ?? DEFAULT_RETRYABLE.includes(init.code);
    this.requestId = init.requestId;
    this.retryAfterHeader = init.retryAfterSeconds;
  }

  /**
   * Seconds to wait before retrying: the `Retry-After` header, else `details.retryAfterSeconds` (ACCOUNT_LOCKED /
   * SERVER_BUSY). RATE_LIMITED the other way round: the server gives every 429 the header 60, and the real wait (5 s for
   * reports, 15 min after too many codes) only in its details.
   */
  get retryAfterSeconds(): number | undefined {
    const d = this.details as { retryAfterSeconds?: unknown } | undefined;
    const said = d && typeof d === 'object' ? Number(d.retryAfterSeconds) : NaN;
    const details = Number.isFinite(said) && said > 0 ? said : undefined;
    const header = this.retryAfterHeader !== undefined && this.retryAfterHeader > 0 ? this.retryAfterHeader : undefined;
    return this.code === 'RATE_LIMITED' ? (details ?? header) : (header ?? details);
  }

  get isAuthError(): boolean {
    return AUTH_ERROR_CODES.includes(this.code);
  }

  /** Field errors when the server returns VALIDATION_FAILED with `details.fields`. */
  get fieldErrors(): Record<string, string> {
    const d = this.details as { fields?: Record<string, string> } | undefined;
    return d && typeof d === 'object' && d.fields && typeof d.fields === 'object' ? d.fields : {};
  }
}

/**
 * beatplan_back P11-K81 (and the report gate of §13.B6a): 429 RATE_LIMITED `details.reason: TOO_MANY_RUNNING` — too many
 * cards, KPI answers, calendars, maps or reports of this person (`scope: PERSON`) or of the server (`SERVER`) run at
 * once. Nothing was done; the client tries once more after `Retry-After`, then leaves it to the person.
 */
export function isTooManyRunning(e: unknown): e is ApiError {
  return e instanceof ApiError && e.code === 'RATE_LIMITED' && (e.details as { reason?: unknown } | null | undefined)?.reason === 'TOO_MANY_RUNNING';
}

/**
 * Phase 11 (beatplan_back P11-K13): the database had no connection or time for the request — 503 `INTERNAL_ERROR` with
 * `details.reason: SERVER_BUSY` and `Retry-After`. Nothing of the request was saved (P11-K27), so it may be sent again.
 */
export function isServerBusy(e: unknown): boolean {
  return e instanceof ApiError && e.status === 503 && e.code === 'INTERNAL_ERROR' && (e.details as { reason?: unknown } | null | undefined)?.reason === 'SERVER_BUSY';
}

const reasonOf = (e: ApiError) => (e.details as { reason?: unknown } | null | undefined)?.reason;

/**
 * beatplan_back P11-K25: 409 `CONFLICT`, `reason: ALREADY_SAVED`, `retryable: false` — an earlier attempt with this
 * Idempotency-Key was saved and its answer is no longer available. A success for the person: reload, never send again.
 */
export function isAlreadySaved(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'CONFLICT' && reasonOf(e) === 'ALREADY_SAVED';
}

/**
 * 409 `CONFLICT`, `retryable: true` without a reason: the first attempt with this key is still running, or a concurrent
 * change won and this one was rolled back. Nothing of this attempt is saved; the same key may be sent again shortly.
 */
export function isStillSaving(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'CONFLICT' && e.retryable && reasonOf(e) === undefined;
}

/**
 * Not known whether the write was saved: 503 `INTERNAL_ERROR` `reason: RESULT_UNKNOWN` (P11-K27 — part saved or no
 * answer to COMMIT; repeated by the client only when the server says `retryable`), or a 2xx answer to a write that is
 * not our envelope / not readable (client side, `INVALID_RESPONSE` with the same reason).
 */
export function isResultUnknown(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'INTERNAL_ERROR' || e.code === 'INVALID_RESPONSE') && reasonOf(e) === 'RESULT_UNKNOWN';
}

/** Failures the HTTP client knows may follow a saved attempt (see markMayHaveBeenSaved). */
const MAY_HAVE_SAVED = new WeakSet<ApiError>();

/**
 * The HTTP client marks a failure that may follow a saved attempt although the failure itself says "nothing saved":
 * a 5xx page that is not our envelope (a gateway's), or SERVER_BUSY / 429 / maintenance after an EARLIER unclear
 * attempt of the same request (RESULT_UNKNOWN, then SERVER_BUSY).
 */
export function markMayHaveBeenSaved<E extends ApiError>(e: E): E {
  MAY_HAVE_SAVED.add(e);
  return e;
}

/**
 * This attempt may have been saved although no success came back: a lost connection, a timeout, a 2xx we could not
 * read, RESULT_UNKNOWN, 409 while the first attempt is still running, another 5xx (not SERVER_BUSY / maintenance,
 * which saved nothing), or a failure the HTTP client marked. Something that is not an ApiError counts too. 409
 * ALREADY_SAVED is a definite success.
 */
export function mayHaveBeenSaved(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  if (MAY_HAVE_SAVED.has(e)) return true;
  if (isAlreadySaved(e)) return false;
  if (e.status === 0 || e.status === 408 || e.code === 'NETWORK_ERROR' || e.code === 'TIMEOUT') return true;
  if (isResultUnknown(e) || isStillSaving(e)) return true;
  return e.status >= 500 && !isServerBusy(e) && e.code !== 'MAINTENANCE_BLOCKED';
}

/** Reasons of a 409 that refuses a used id with OTHER content (IDEMPOTENCY_KEY_REUSED: asked of the server for keys). */
const REUSED_REASONS: readonly unknown[] = ['OPERATION_ID_REUSED', 'CLIENT_ID_USED', 'IDEMPOTENCY_KEY_REUSED'];

/**
 * beatplan_back bef66f6: 409 `CONFLICT` — this operation id, client id or Idempotency-Key was already used with
 * OTHER content; the server refuses instead of answering with the first result. The first content may be saved; this
 * one is not.
 */
export function isOperationIdReused(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'CONFLICT' && REUSED_REASONS.includes(reasonOf(e));
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

/** Map an HTTP status to a stable code when the body carries no envelope (proxies, gateways). */
export function codeForStatus(status: number): ErrorCode {
  if (status === 400 || status === 422) return 'VALIDATION_FAILED';
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 423) return 'ACCOUNT_LOCKED';
  if (status === 426) return 'FORCE_UPDATE_REQUIRED';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 503) return 'MAINTENANCE_BLOCKED';
  if (status >= 500) return 'INTERNAL_ERROR';
  return 'UNKNOWN';
}
