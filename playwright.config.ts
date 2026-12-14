import { defineConfig, devices } from '@playwright/test';

/**
 * UI smoke + accessibility suite (BUILD_GUIDE M.1: Web E2E with Playwright, axe "no serious violations").
 * Runs against the Vite dev server (the dev-only `window.__bp` hooks are used to pick personas).
 * Screenshots for UI review are written to test-results/ui-review/<project>/.
 */
const PORT = Number(process.env.E2E_PORT ?? 5179);
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './e2e',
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
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /sample-data\.setup\.ts/ },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, storageState: 'test-results/.state/sample.json' },
      dependencies: ['setup'],
    },
    {
      name: 'tablet',
      use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 }, hasTouch: true, storageState: 'test-results/.state/sample.json' },
      dependencies: ['setup'],
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { VITE_CACHE_DIR: 'node_modules/.vite-e2e' },
  },
});
