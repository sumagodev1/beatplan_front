import { defineConfig, devices } from '@playwright/test';
import { liveTestEnv, MOCK_TEST_ENV } from './src/test/testEnv.ts';

/**
 * UI smoke + accessibility suite (BUILD_GUIDE M.1: Web E2E with Playwright, axe "no serious violations").
 * Runs against the Vite dev server (the dev-only `window.__bp` hooks are used to pick personas).
 * Screenshots for UI review are written to test-results/ui-review/<project>/.
 */
const PORT = Number(process.env.E2E_PORT ?? 5179);
const baseURL = `http://localhost:${PORT}`;

/**
 * `preview` project: the production build (`vite build` + `vite preview`, mock API) on E2E_PREVIEW_PORT (default: the
 * dev port + 1), for what only a real build shows — hashed chunks, the entry in <head>, a chunk that is gone after a
 * deployment (e2e/preview/).
 */
const PREVIEW_PORT = Number(process.env.E2E_PREVIEW_PORT ?? PORT + 1);
const PREVIEW_DIR = 'dist-e2e';

/**
 * Opt-in `live` project (E2E_LIVE=1): a smoke against the real API (E2E_API_URL, default http://localhost:3000)
 * through a second dev server in live mode that proxies /api. Credentials come only from the environment
 * (E2E_SA_EMAIL / E2E_SA_PASSWORD) — never from the repository.
 */
const LIVE = process.env.E2E_LIVE === '1';
const LIVE_PORT = Number(process.env.E2E_LIVE_PORT ?? 5182);
const LIVE_API = process.env.E2E_API_URL ?? 'http://localhost:3000';

export default defineConfig({
  testDir: './e2e',
  // Lists the network-change load recoveries of the run and prints their number at the end (e2e/fixtures.ts).
  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',
  outputDir: './test-results/artifacts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }], ['github']] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    // E2E_TZ: the browser's time zone (e.g. UTC, to tell the organization's zone from the browser's); see E2E_CLOCK in e2e/fixtures.ts.
    ...(process.env.E2E_TZ ? { timezoneId: process.env.E2E_TZ } : {}),
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /sample-data\.setup\.ts/ },
    {
      name: 'desktop',
      testIgnore: /(live|preview)\//,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, storageState: 'test-results/.state/sample.json' },
      dependencies: ['setup'],
    },
    {
      name: 'tablet',
      testIgnore: /(live|preview)\//,
      use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 }, hasTouch: true, storageState: 'test-results/.state/sample.json' },
      dependencies: ['setup'],
    },
    {
      name: 'preview',
      testMatch: /preview\/.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, baseURL: `http://localhost:${PREVIEW_PORT}` },
    },
    {
      name: 'live',
      testMatch: /live\/.*\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, baseURL: `http://localhost:${LIVE_PORT}` },
    },
  ],
  // Fixed settings for every server: a developer's .env.local must not send a run to a real server or use a Google key.
  webServer: [
    {
      command: `npx vite --port ${PORT} --strictPort`,
      url: baseURL,
      // Never a server that already runs: it may be in live mode or hold old code. A busy port stops the run with a message.
      reuseExistingServer: false,
      timeout: 120_000,
      env: { ...MOCK_TEST_ENV, VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
    },
    {
      command: `npx vite build --outDir ${PREVIEW_DIR} --emptyOutDir && npx vite preview --outDir ${PREVIEW_DIR} --port ${PREVIEW_PORT} --strictPort`,
      url: `http://localhost:${PREVIEW_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { ...MOCK_TEST_ENV },
    },
    ...(LIVE
      ? [
          {
            command: `npx vite --port ${LIVE_PORT} --strictPort`,
            url: `http://localhost:${LIVE_PORT}`,
            // an explicit E2E_LIVE_PORT may point at a live-mode dev server already running (its origin must be in CORS_ORIGINS)
            reuseExistingServer: !!process.env.E2E_LIVE_PORT,
            timeout: 120_000,
            env: { ...liveTestEnv(LIVE_API), VITE_CACHE_DIR: 'node_modules/.vite-e2e-live' },
          },
        ]
      : []),
  ],
});
