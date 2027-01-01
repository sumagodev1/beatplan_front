/**
 * One authentication realm (platform or tenant). Each realm has its own tokens, its own HTTP client
 * and its own state so a tenant session can never act on platform routes and vice versa.
 *
 * - Access token: memory only (lost on reload; restored by refresh on load).
 * - Refresh token: `sessionStorage` (tab-scoped). Rotated on every refresh.
 * - Single-flight refresh: concurrent callers share one in-flight `/refresh`.
 * - Refresh results are typed (`RefreshResult`): only a definitive auth failure (expired / revoked / reuse
 *   detected, device revoked, channel not allowed, account inactive) signs out. Transient failures (network,
 *   timeout, 429, 5xx, 409) keep the tokens; a proactive refresh that fails transiently keeps using the access
 *   token while it is still valid.
 * - `X-App-Platform: web` on every request.
 */
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { ZodType } from 'zod';
import { ApiError, clearOpenKeys, createHttpClient, type HttpClient, type RefreshResult } from '@/api';
import { tokenResponseSchema, type TokenResponse } from './schemas';

export type RealmKind = 'platform' | 'tenant';
export type RealmStatus = 'loading' | 'authenticated' | 'anonymous';
/** Why the session ended (shown on the sign-in page). */
export type SignOutReason =
  | 'SESSION_REUSED'
  | 'SESSION_EXPIRED'
  | 'SESSION_REVOKED'
  | 'CHANNEL_NOT_ALLOWED'
  | 'DEVICE_REVOKED'
  | 'ACCOUNT_INACTIVE'
  | 'TENANT_SUSPENDED'
  /** This tab was opened as a copy of another tab: it does not share that tab's refresh token. */
  | 'NEW_TAB'
  | 'signedOut';

export type { RefreshResult };

export interface RealmState<U> {
  status: RealmStatus;
  user: U | null;
  signedOutReason: SignOutReason | null;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface RealmOptions<U> {
  kind: RealmKind;
  baseUrl: string;
  fetch?: typeof fetch;
  storage: KeyValueStorage;
  paths: { refresh: string; logout: string; me: string };
  meSchema: ZodType<U>;
  timeoutMs?: number;
  maxRetries?: number;
  now?: () => number;
  /** Validate the hydrated user (e.g. tenant WEB channel). Return a reason to refuse the session. */
  accept?: (user: U) => SignOutReason | null;
  onSignedIn?: (user: U) => void;
  onSignedOut?: (reason: SignOutReason | null) => void;
}

export interface AuthRealm<U> {
  readonly kind: RealmKind;
  readonly store: StoreApi<RealmState<U>>;
  /** Session-carrying client (bearer token, auto refresh, sign-out on definitive auth failure). */
  readonly client: HttpClient;
  /** Client for anonymous auth calls (login, discover, forgot/reset). Never retries. */
  readonly anon: HttpClient;
  readonly storageKey: string;
  getState(): RealmState<U>;
  use<T>(selector: (s: RealmState<U>) => T): T;
  /** Store tokens from a login response and load the user. */
  establish(tokens: TokenResponse): Promise<U>;
  /**
   * Single-flight rotating refresh. `{ok:true, token}` on success; `{ok:false, definitive:true}` after signing
   * out; `{ok:false, definitive:false, error}` for a transient failure (tokens kept).
   */
  refresh(): Promise<RefreshResult>;
  /** Restore the session on page load from the tab's refresh token. */
  hydrate(): Promise<void>;
  /** Server logout (best effort) and local clear. */
  logout(): Promise<void>;
  /** Local sign-out with a reason (no server call). */
  signOut(reason: SignOutReason | null): void;
  clearReason(): void;
  hasRefreshToken(): boolean;
  /** Phase 4: load `/me` again (after an authorization change: permissions, channels, scope). */
  reloadMe(): Promise<U | null>;
  /** Phase 9 review H3: a current access token (refreshed when close to expiry) for the `/ws` handshake; null = none. */
  accessToken(): Promise<string | null>;
}

/**
 * Error codes after which the session is definitively gone (sign out, clear the refresh token). Everything else
 * — network, timeout, 429, 5xx, 409 CONFLICT (serialization retry, C6), unexpected responses — is transient: the
 * tokens are kept and the original error is rethrown so the caller can retry later.
 * TENANT_SUSPENDED is included as well: the server revokes every session of a suspended organization.
 */
export const DEFINITIVE_AUTH_CODES: readonly string[] = ['UNAUTHENTICATED', 'TOKEN_EXPIRED', 'DEVICE_REVOKED', 'CHANNEL_NOT_ALLOWED', 'ACCOUNT_INACTIVE', 'TENANT_SUSPENDED'];

export function isDefinitiveAuthError(e: unknown): boolean {
  return e instanceof ApiError && DEFINITIVE_AUTH_CODES.includes(e.code);
}

/** Map a definitive refresh failure to the sign-out message (C4: switch on `details.reason`, never on message text). */
export function reasonForRefreshError(e: unknown): SignOutReason {
  if (!(e instanceof ApiError)) return 'SESSION_EXPIRED';
  switch (e.code) {
    case 'DEVICE_REVOKED':
      return 'DEVICE_REVOKED';
    case 'CHANNEL_NOT_ALLOWED':
      return 'CHANNEL_NOT_ALLOWED';
    case 'ACCOUNT_INACTIVE':
      return 'ACCOUNT_INACTIVE';
    case 'TENANT_SUSPENDED':
      return 'TENANT_SUSPENDED';
  }
  const reason = (e.details as { reason?: unknown } | undefined)?.reason;
  switch (reason) {
    case 'REFRESH_TOKEN_REUSE':
      return 'SESSION_REUSED';
    case 'SESSION_REVOKED':
      return 'SESSION_REVOKED';
    default:
      // SESSION_EXPIRED, TOKEN_INVALID or no reason.
      return 'SESSION_EXPIRED';
  }
}

const WEB_HEADERS = { 'X-App-Platform': 'web' };

export function createAuthRealm<U>(opts: RealmOptions<U>): AuthRealm<U> {
  const storageKey = `beatplan.auth.${opts.kind}.refreshToken`;
  const now = opts.now ?? (() => Date.now());
  const readRt = () => {
    try {
      return opts.storage.getItem(storageKey);
    } catch {
      return null;
    }
  };
  const store = createStore<RealmState<U>>(() => ({ status: readRt() ? 'loading' : 'anonymous', user: null, signedOutReason: null }));

  let accessToken: string | null = null;
  let expiresAt = 0;
  let refreshing: Promise<RefreshResult> | null = null;
  /** Bumped on every sign-out so a stale in-flight refresh cannot resurrect the session. */
  let generation = 0;

  const anon = createHttpClient({ baseUrl: opts.baseUrl, fetch: opts.fetch, timeoutMs: opts.timeoutMs, maxRetries: 0, defaultHeaders: WEB_HEADERS });

  const saveTokens = (t: TokenResponse) => {
    accessToken = t.accessToken;
    expiresAt = now() + t.expiresIn * 1000;
    try {
      opts.storage.setItem(storageKey, t.refreshToken);
    } catch {
      /* storage unavailable: the session lasts until reload */
    }
  };

  const clearTokens = () => {
    accessToken = null;
    expiresAt = 0;
    try {
      opts.storage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
  };

  const signOut = (reason: SignOutReason | null) => {
    generation++;
    const wasIn = store.getState().status !== 'anonymous';
    clearTokens();
    // The next person in this tab starts without the open Idempotency-Keys of the last one.
    clearOpenKeys();
    store.setState({ status: 'anonymous', user: null, signedOutReason: reason });
    if (wasIn) opts.onSignedOut?.(reason);
  };

  const refresh = (): Promise<RefreshResult> => {
    if (refreshing) return refreshing;
    const rt = readRt();
    if (!rt) return Promise.resolve({ ok: false, definitive: true });
    const gen = generation;
    refreshing = (async (): Promise<RefreshResult> => {
      try {
        const res = await anon.post<TokenResponse>(opts.paths.refresh, { refreshToken: rt }, { schema: tokenResponseSchema, idempotencyKey: false });
        if (gen !== generation) return { ok: false, definitive: true };
        saveTokens(res.data);
        return { ok: true, token: res.data.accessToken };
      } catch (e) {
        const error = e instanceof ApiError ? e : new ApiError({ code: 'UNKNOWN', message: e instanceof Error ? e.message : String(e), cause: e });
        // Not proof that the session is gone: keep both tokens and let the caller see the original error.
        if (!isDefinitiveAuthError(error)) return { ok: false, definitive: false, error };
        if (gen === generation) signOut(reasonForRefreshError(error));
        return { ok: false, definitive: true, error };
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  };

  const tokenAuth = {
      async getAccessToken(): Promise<string | null> {
        // Proactive refresh 30 s before expiry. If it fails transiently, the current token is still valid until
        // `expiresAt`: keep using it (the server answers 401 TOKEN_EXPIRED once it really expires).
        if (accessToken && now() > expiresAt - 30_000) {
          const r = await refresh();
          if (r.ok) return r.token;
          if (!r.definitive && accessToken && now() < expiresAt) return accessToken;
          return r.definitive ? null : accessToken;
        }
        return accessToken;
      },
  };
  const client = createHttpClient({
    baseUrl: opts.baseUrl,
    fetch: opts.fetch,
    timeoutMs: opts.timeoutMs,
    maxRetries: opts.maxRetries,
    defaultHeaders: WEB_HEADERS,
    auth: {
      getAccessToken: tokenAuth.getAccessToken,
      refresh,
      onAuthFailure(error) {
        if (store.getState().status !== 'authenticated') return;
        signOut(reasonForRefreshError(error));
      },
    },
  });

  const loadMe = async (): Promise<U> => {
    const gen = generation;
    const res = await client.get<U>(opts.paths.me, { schema: opts.meSchema });
    // signed out, or somebody else signed in, while it was read: the answer belongs to nobody here any more
    if (gen !== generation) throw new ApiError({ code: 'UNAUTHENTICATED', message: 'signed out meanwhile', status: 401 });
    const refused = opts.accept?.(res.data) ?? null;
    if (refused) {
      await logoutServer();
      if (gen === generation) signOut(refused);
      throw new ApiError({ code: refused === 'CHANNEL_NOT_ALLOWED' ? 'CHANNEL_NOT_ALLOWED' : 'UNAUTHENTICATED', message: refused, status: 403 });
    }
    store.setState({ status: 'authenticated', user: res.data, signedOutReason: null });
    opts.onSignedIn?.(res.data);
    return res.data;
  };

  const logoutServer = async () => {
    const rt = readRt();
    if (!rt) return;
    try {
      await anon.post(opts.paths.logout, { refreshToken: rt }, { idempotencyKey: false });
    } catch {
      /* best effort: the local session is cleared regardless */
    }
  };

  const realm: AuthRealm<U> = {
    kind: opts.kind,
    store,
    client,
    anon,
    storageKey,
    getState: () => store.getState(),
    use: (selector) => useStore(store, selector),
    accessToken: () => tokenAuth.getAccessToken(),
    async establish(tokens) {
      const gen = ++generation;
      saveTokens(tokens);
      store.setState({ status: 'loading', signedOutReason: null });
      try {
        return await loadMe();
      } catch (e) {
        // never the session of the next person
        if (gen === generation && store.getState().status !== 'anonymous') signOut(null);
        throw e;
      }
    },
    refresh,
    async hydrate() {
      if (store.getState().status === 'authenticated') return;
      if (!readRt()) {
        store.setState({ status: 'anonymous' });
        return;
      }
      store.setState({ status: 'loading' });
      const r = await refresh();
      if (!r.ok) {
        // A definitive failure already signed out with its reason; a transient one keeps the token for a retry.
        if (store.getState().status === 'loading') store.setState({ status: 'anonymous' });
        return;
      }
      const gen = generation;
      try {
        await loadMe();
      } catch (e) {
        if (gen !== generation || store.getState().status === 'anonymous') return;
        if (isDefinitiveAuthError(e)) signOut(reasonForRefreshError(e));
        else store.setState({ status: 'anonymous' }); // transient: keep the tokens for the next attempt
      }
    },
    async logout() {
      await logoutServer();
      signOut('signedOut');
    },
    signOut,
    clearReason: () => store.setState({ signedOutReason: null }),
    hasRefreshToken: () => Boolean(readRt()),
    async reloadMe() {
      if (store.getState().status !== 'authenticated') return null;
      try {
        return await loadMe();
      } catch {
        return null;
      }
    },
  };
  return realm;
}
