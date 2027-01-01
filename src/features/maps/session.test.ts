import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';

const h = vi.hoisted(() => ({ config: vi.fn(), state: { status: 'authenticated', user: { tenant: { id: 't1' } } } as Record<string, unknown> }));
vi.mock('./api', () => ({ mapsApi: { config: h.config } }));
vi.mock('@/auth', () => ({ isMockMode: false, tenantAuth: { store: { getState: () => h.state, subscribe: () => () => undefined } } }));
const { askMapsKey } = await import('./session');

const refused = (code: string, status: number) => new ApiError({ code, message: 'x', status });
beforeEach(() => {
  h.config.mockReset();
  h.state = { status: 'authenticated', user: { tenant: { id: 't1' } } };
  vi.stubEnv('VITE_GOOGLE_MAPS_KEY', 'built-in');
  vi.stubEnv('VITE_GOOGLE_MAPS_REGION', 'IN');
});
afterEach(() => vi.unstubAllEnvs());

it('a key saved on the server goes before the built-in one', async () => {
  h.config.mockResolvedValue({ provider: 'GOOGLE', webKey: 'saved', region: 'NP' });
  expect(await askMapsKey()).toEqual({ key: 'saved', region: 'NP' });
});
it('no key saved: the built-in key, with the region of the server', async () => {
  h.config.mockResolvedValue({ provider: 'NONE', webKey: null, region: 'NP' });
  expect(await askMapsKey()).toEqual({ key: 'built-in', region: 'NP' });
});
it('a server without map settings: the built-in key and region', async () => {
  h.config.mockRejectedValue(refused('NOT_FOUND', 404));
  expect(await askMapsKey()).toEqual({ key: 'built-in', region: 'IN' });
});
it('no key anywhere: no Google map', async () => {
  vi.stubEnv('VITE_GOOGLE_MAPS_KEY', '');
  h.config.mockResolvedValue({ provider: 'NONE', webKey: null, region: 'IN' });
  expect(await askMapsKey()).toBeNull();
});
it('nobody signed in, or somebody without map screens: the built-in key is not used', async () => {
  h.config.mockRejectedValue(refused('FORBIDDEN', 403));
  expect(await askMapsKey()).toBeNull();
  h.state = { status: 'anonymous' };
  expect(await askMapsKey()).toBeNull();
});
it('a lost answer is not answered with the built-in key: the next map asks again', async () => {
  h.config.mockRejectedValue(refused('NETWORK_ERROR', 0));
  await expect(askMapsKey()).rejects.toThrow();
});
