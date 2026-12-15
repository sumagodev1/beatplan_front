/**
 * API layer entry point. Session-aware clients for the platform and tenant realms live in `src/auth`
 * (`platformAuth.client`, `tenantAuth.client`); this default `api` client carries no session.
 *
 *   VITE_API_MODE=mock  → requests go to an in-browser mock server (register handlers on `mockServer`)
 *   VITE_API_MODE=live  → requests go to VITE_API_BASE_URL
 */
import { readApiConfig } from './config';
import { createHttpClient, type AuthProvider } from './http';
import { createMockServer } from './mock';

export * from './errors';
export * from './envelope';
export * from './validation';
export * from './http';
export * from './config';
export { createMockServer, mockPage, mockCursorPage, type MockServer, type MockHandler, type MockRequest } from './mock';

export const apiConfig = readApiConfig();

/** Sent on every request: the web app is the `web` platform (app-version checks apply to android/ios only). */
export const WEB_PLATFORM_HEADERS: Readonly<Record<string, string>> = { 'X-App-Platform': 'web' };

/** In-browser mock backend used when VITE_API_MODE=mock. */
export const mockServer = createMockServer({ baseUrl: apiConfig.baseUrl });

let authProvider: AuthProvider | undefined;

/** Install the session's token provider (access token + single-flight refresh). */
export function setAuthProvider(provider: AuthProvider | undefined) {
  authProvider = provider;
}

export const api = createHttpClient({
  baseUrl: apiConfig.baseUrl,
  timeoutMs: apiConfig.timeoutMs,
  maxRetries: apiConfig.maxRetries,
  fetch: apiConfig.mode === 'mock' ? mockServer.fetch : undefined,
  defaultHeaders: WEB_PLATFORM_HEADERS,
  auth: {
    getAccessToken: () => authProvider?.getAccessToken() ?? null,
    refresh: () => authProvider?.refresh?.() ?? Promise.resolve(null),
    onAuthFailure: (e) => authProvider?.onAuthFailure?.(e),
  },
});
