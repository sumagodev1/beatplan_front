/**
 * Opt-in Phase 7 checks against the REAL backend (Playwright project `live`):
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… npx playwright test --project=live e2e/live/orgsetup.live.spec.ts
 *
 * Read-mostly: the Phase 7 screens whose modules the backend has shipped (§11.1 settings / calendars / holidays /
 * import templates, §11.2 employees / teams) load without an error state and show server data; one holiday with a
 * unique name is created and deleted again. Screens of modules not shipped yet are only checked for a clean error or
 * empty state. Credentials come from the environment only — never commit them.
 */
import { expect, test, type Page } from '@playwright/test';
import { expectScreenReady } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD, 'Live Phase 7: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36).toUpperCase();

async function signIn(page: Page) {
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(ADMIN_ID);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/org(\/|$)/, { timeout: 20_000 });
}
async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  await expect(page.getByTestId('error-state')).toHaveCount(0);
}

test('settings, calendars, holidays, import templates, employees and teams load from the server', async ({ page }) => {
  await signIn(page);
  await visit(page, '/org/settings?tab=localization');
  await expect(page.getByTestId('p7-loc-timezone')).not.toHaveValue('');
  await visit(page, '/org/settings/calendars');
  await expect(page.getByTestId('p7-cal-GENERAL')).toBeVisible();

  // One holiday, created and removed again.
  const name = `E2E holiday ${RUN}`;
  await page.getByTestId('p7-hol-add').click();
  await page.getByTestId('p7-hol-date').fill(`${new Date().getFullYear()}-12-30`);
  await page.getByTestId('p7-hol-name').fill(name);
  await page.getByTestId('p7-hol-type').selectOption({ index: 1 });
  const dlg = page.getByRole('dialog', { name: /Add holiday/ });
  await dlg.getByLabel(/^Reason/).fill('Live e2e (removed again)');
  await dlg.getByRole('button', { name: 'Save' }).click();
  const row = page.getByTestId('p7-holidays').getByText(name);
  await expect(row).toBeVisible();
  await page.getByRole('button', { name: `Delete ${name}` }).click();
  const del = page.getByRole('dialog');
  await del.getByLabel(/^Reason/).fill('Live e2e cleanup');
  await del.getByRole('button', { name: /Delete/ }).click();
  await expect(row).toHaveCount(0);

  await visit(page, '/org/imports');
  await expect(page.getByTestId('p7-import-columns')).toContainText('*');
  await visit(page, '/org/employees');
  await expect(page.getByRole('table')).toBeVisible();
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-emp-profile')).toBeVisible();
  await visit(page, '/org/teams');
});

test('screens of modules still being built answer with a clean state', async ({ page }) => {
  await signIn(page);
  for (const path of ['/org/customers', '/org/beats', '/org/territories/map', '/org/territories/geofences']) {
    await page.goto(path);
    await expectScreenReady(page);
  }
});
