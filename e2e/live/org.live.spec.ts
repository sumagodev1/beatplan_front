/**
 * Opt-in Phase 4 smoke of the organization portal against the REAL backend (Playwright project `live`).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… npx playwright test --project=live
 *
 * Signs in as an Org Admin of E2E_ORG_CODE (default DEMO) and opens the RBAC screens (roles, role editor tabs,
 * access matrix, users with status filter and CSV export, user detail tabs, organization policies, effective policy,
 * server sidebar). Credentials are read from the environment only — never commit them. Read-only on the server:
 * nothing is created or changed (the CSV export is audited as `user.exported`). The org portal shell still needs the
 * browser sample workspace (GAPS: "Web org portal in live mode"), so the sample data is loaded first.
 */
import { expect, test, type Page } from '@playwright/test';
import { expectScreenReady } from '../helpers';

const IDENTIFIER = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !IDENTIFIER || !PASSWORD, 'Live org smoke: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
test.describe.configure({ mode: 'serial' });

async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  await expect(page.getByTestId('error-state'), `error state on ${path}`).toHaveCount(0);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${path}`).toHaveCount(0);
}

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await page.goto('/');
  const load = page.getByRole('button', { name: 'Load sample data' });
  if (await load.isVisible().catch(() => false)) {
    await load.click();
    await page.getByRole('dialog').getByRole('button', { name: 'Load sample data' }).click();
    await expect(page.getByText('Sample data loaded')).toBeVisible({ timeout: 60_000 });
  }
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(IDENTIFIER);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/org(\/|$)/, { timeout: 20_000 });
});

test.afterAll(async () => {
  await page?.close();
});

test('the sidebar comes from GET /me/navigation', async () => {
  const nav = page.waitForResponse((r) => r.url().includes('/me/navigation') && r.ok());
  await visit(page, '/org/roles');
  await nav;
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Roles' }).first()).toBeVisible();
});

test('roles, a system role editor (every tab) and the access matrix load', async () => {
  await visit(page, '/org/roles');
  const row = page.getByRole('row', { name: /Field Employee/ }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/\/org\/roles\/[^/?]+/);
  await expectScreenReady(page);
  await expect(page.getByTestId('calculated-channel')).toContainText(/Mobile/);
  const detail = page.url().split('?')[0];
  for (const tab of ['permissions', 'details', 'policy', 'history']) await visit(page, `${detail}?tab=${tab}`);
  await visit(page, '/org/permissions');
});

test('users: status filter, CSV export and a user detail with every tab', async () => {
  await visit(page, '/org/users?status=ACTIVE');
  const download = page.waitForEvent('download');
  await page.getByTestId('users-export').click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  await page.getByRole('row', { name: /^Open / }).first().click();
  await expect(page).toHaveURL(/\/org\/users\/[^/?]+/);
  const detail = page.url().split('?')[0];
  for (const tab of ['access', 'policy', 'effective']) await visit(page, `${detail}?tab=${tab}`);
  await expect(page.getByTestId('effective-policy')).toBeVisible();
});

test('organization policies (seven sections from the field definitions) and the effective policy viewer', async () => {
  await visit(page, '/org/settings?tab=policies');
  for (const s of ['gps', 'attendance', 'visit', 'beat', 'device', 'customer', 'notification']) await expect(page.getByTestId(`policy-section-${s}`)).toBeVisible();
  await visit(page, '/org/settings?tab=effective');
  await expect(page.getByTestId('effective-policy')).toBeVisible();
});
