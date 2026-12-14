import { describe, expect, it, vi } from 'vitest';
import { api, apiConfig, mockServer, setAuthProvider } from './index';

describe('default api client', () => {
  it('runs in mock mode by default and goes through the mock server with the session token', async () => {
    expect(apiConfig.mode).toBe('mock');
    let seen: string | null = null;
    mockServer.on('GET', '/health', ({ headers }) => {
      seen = headers.get('Authorization');
      return { status: 'ok' };
    });
    await expect(api.get('/health')).resolves.toMatchObject({ data: { status: 'ok' } });
    expect(seen).toBeNull();

    const onAuthFailure = vi.fn();
    setAuthProvider({ getAccessToken: () => 'tok', refresh: async () => null, onAuthFailure });
    await api.get('/health');
    expect(seen).toBe('Bearer tok');

    mockServer.on('GET', '/secure', () => {
      throw Object.assign(new Error('x'), {});
    });
    await expect(api.get('/secure', { retries: 0 })).rejects.toMatchObject({ code: 'UNKNOWN' });
    setAuthProvider(undefined);
    expect(await api.refreshToken()).toEqual({ ok: false, definitive: true });
  });
});
