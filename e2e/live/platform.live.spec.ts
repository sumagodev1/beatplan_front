/**
 * Opt-in smoke against the REAL backend (Playwright project `live`, P3-B10).
 *
 *   E2E_LIVE=1 E2E_SA_EMAIL=… E2E_SA_PASSWORD=… npx playwright test --project=live
 *
 * The web runs in live mode on its own dev server (E2E_LIVE_PORT, default 5182) and proxies /api to E2E_API_URL
 * (default http://localhost:3000). Credentials are read from the environment only — never commit them. Skipped
 * unless E2E_LIVE=1 and both credentials are set. Read-only: nothing is created or changed.
 */
import { expect, installLoadRecovery, test, type Page } from '../fixtures';
import { expectScreenReady, trackErrors } from '../helpers';

const EMAIL = process.env.E2E_SA_EMAIL ?? '';
const PASSWORD = process.env.E2E_SA_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !EMAIL || !PASSWORD, 'Live smoke: set E2E_LIVE=1, E2E_SA_EMAIL and E2E_SA_PASSWORD');
test.describe.configure({ mode: 'serial' });

/** No error panel on the screen (a missing / failing endpoint would show one). */
async function expectNoErrorState(page: Page, where: string) {
  await expect(page.getByTestId('error-state'), `error state on ${where}`).toHaveCount(0);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${where}`).toHaveCount(0);
}

async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  await expectNoErrorState(page, path);
}

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await installLoadRecovery(page, test.info());
  await page.goto('/sa/login');
  await page.getByLabel('Work e-mail').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in to platform console' }).click();
  await expect(page).toHaveURL(/\/sa$/, { timeout: 20_000 });
});

test.afterAll(async () => {
  await page?.close();
});

test('dashboard loads from the API', async () => {
  const errors = trackErrors(page);
  await visit(page, '/sa');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(errors().filter((e) => !/Failed to load resource/.test(e))).toEqual([]);
});

test('organizations list and the DEMO organization tabs load', async () => {
  await visit(page, '/sa/tenants');
  const row = page.getByRole('row', { name: /^Open / }).filter({ has: page.getByRole('cell', { name: new RegExp(`\\b${ORG_CODE}$`) }) }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/\/sa\/tenants\/[^/?]+/);
  await expectScreenReady(page);
  const detail = page.url().split('?')[0];
  for (const tab of ['overview', 'subscription', 'entitlements', 'quotas', 'usage', 'users', 'devices', 'hierarchy', 'audit', 'branding', 'domains', 'config']) {
    await visit(page, `${detail}?tab=${tab}`);
  }
  // Masked contact data on the users view.
  await visit(page, `${detail}?tab=users`);
  const masked = page.getByTestId('masked-mobile').first();
  if (await masked.count()) await expect(masked).toHaveText(/^\*+\d{4}$/);
});

test('jobs, platform users, usage and settings load', async () => {
  for (const path of ['/sa/jobs', '/sa/users', '/sa/usage', '/sa/settings', '/sa/audit']) await visit(page, path);
});
