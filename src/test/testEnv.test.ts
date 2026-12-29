// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadEnv } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOCK_TEST_ENV } from './testEnv';

/** What Vite sees in a project whose `.env.local` points to a real server, when started with `env`. */
function seenWith(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'bp-env-'));
  try {
    writeFileSync(join(dir, '.env.local'), 'VITE_API_MODE=live\nVITE_API_BASE_URL=https://real.example/api/v1\nVITE_PROXY_TARGET=https://real.example\nVITE_GOOGLE_MAPS_KEY=owner\nVITE_GOOGLE_MAPS_REGION=IN\n');
    Object.keys(MOCK_TEST_ENV).forEach((k) => vi.stubEnv(k, undefined));
    Object.entries(env).forEach(([k, v]) => vi.stubEnv(k, v));
    return loadEnv('development', dir, 'VITE_');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Server = { env?: Record<string, string>; reuseExistingServer?: boolean };
async function playwrightServers(live: boolean): Promise<Server[]> {
  vi.resetModules();
  vi.stubEnv('E2E_LIVE', live ? '1' : '');
  const path = resolve('playwright.config.ts');
  return ((await import(/* @vite-ignore */ path)) as { default: { webServer: Server[] } }).default.webServer;
}

afterEach(() => vi.unstubAllEnvs());

describe('a developer’s .env.local never reaches the tests', () => {
  it('would without fixed settings (the check itself works)', () => {
    expect(seenWith({})).toMatchObject({ VITE_API_MODE: 'live', VITE_GOOGLE_MAPS_KEY: 'owner' });
  });

  it('unit tests run with the fixed settings', () => {
    expect(import.meta.env).toMatchObject(MOCK_TEST_ENV);
  });

  it('every normal Playwright server stays on the mock', async () => {
    const servers = await playwrightServers(false);
    expect(servers.length).toBeGreaterThan(1);
    servers.forEach((s) => expect(seenWith(s.env ?? {})).toMatchObject(MOCK_TEST_ENV));
    // a server started by hand may be in live mode
    expect(servers.map((s) => s.reuseExistingServer)).toEqual(servers.map(() => false));
  });

  it('only the opt-in live server is live, on the address of E2E_API_URL and without a Google key', async () => {
    vi.stubEnv('E2E_API_URL', 'http://localhost:3999');
    const seen = (await playwrightServers(true)).map((s) => seenWith(s.env ?? {}));
    expect(seen.filter((e) => e.VITE_API_MODE === 'live')).toHaveLength(1);
    expect(seen.at(-1)).toMatchObject({ VITE_API_MODE: 'live', VITE_API_BASE_URL: '/api/v1', VITE_PROXY_TARGET: 'http://localhost:3999', VITE_GOOGLE_MAPS_KEY: '' });
  });
});
