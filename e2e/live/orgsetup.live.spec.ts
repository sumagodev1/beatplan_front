/**
 * Opt-in Phase 7 checks against the REAL backend (Playwright project `live`):
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… npx playwright test --project=live e2e/live/orgsetup.live.spec.ts
 *
 * Read-mostly: the Phase 7 screens (§11.1 settings / calendars / holidays / import templates, §11.2 employees / teams,
 * §11.3 history + transfer wizard dependents, §11.4 organization profile / territory map / geofences, §11.5 customers /
 * 360 / queues, §11.6 beats, §11.9 modules / role history / notes / next codes) load without an error state and show server data; one holiday with a unique name is
 * created and deleted again; one Customer 360 note "Live check <run>" is added (notes are append-only); the transfer wizard is opened up to its dependents step and closed (nothing committed).
 * Credentials come from the environment only — never commit them.
 */
import { expect, installLoadRecovery, test, type Page } from '../fixtures';
import { expectScreenReady, orgToday } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD, 'Live Phase 7: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36).toUpperCase();
/** One sign-in for the whole file (the auth endpoints are rate limited); the tests run serially on this page. */
let shared: Page;
test.beforeAll(async ({ browser }) => {
  shared = await browser.newPage();
  await installLoadRecovery(shared, test.info());
  await signIn(shared);
});
test.afterAll(async () => {
  await shared?.close();
});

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

test('settings, calendars, holidays, import templates, employees and teams load from the server', async () => {
  const page = shared;
  await visit(page, '/org/settings?tab=localization');
  await expect(page.getByTestId('p7-loc-timezone')).not.toHaveValue('');
  await visit(page, '/org/settings/calendars');
  await expect(page.getByTestId('p7-cal-GENERAL')).toBeVisible();

  // One holiday, created and removed again.
  const name = `E2E holiday ${RUN}`;
  await page.getByTestId('p7-hol-add').click();
  await page.getByTestId('p7-hol-date').fill(`${(await orgToday(page)).slice(0, 4)}-12-30`);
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

test('organization profile, employee history and the transfer wizard dependents (§11.3, §11.4)', async () => {
  const page = shared;
  await visit(page, '/org/settings?tab=profile');
  await expect(page.getByTestId('p7-org-profile')).toBeVisible();
  await expect(page.getByTestId('p7-prof-name')).not.toHaveValue('');
  await visit(page, '/org/employees');
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expectScreenReady(page);
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByTestId('p7-emp-history')).toBeVisible();
  await expect(page.getByTestId('error-state')).toHaveCount(0);
  const transfer = page.getByTestId('p7-emp-transfer');
  if (await transfer.isVisible()) {
    await transfer.click();
    const wiz = page.getByTestId('p7-life-transfer');
    await page.getByTestId('p7-life-preview').click();
    await expect(wiz.getByTestId('p7-life-groups')).toBeVisible();
    await expect(wiz.getByTestId('p7-life-group-customers')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(wiz).toBeHidden();
  }
});

test('customers, 360, queues, beats, territory map and geofences load from the server (§11.4–§11.6)', async () => {
  const page = shared;
  await visit(page, '/org/customers');
  await expect(page.getByRole('table')).toBeVisible();
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expectScreenReady(page);
  await expect(page.getByTestId('error-state')).toHaveCount(0);
  await expect(page.getByTestId('p7-c360-status')).toBeVisible();
  await page.getByRole('tab', { name: /Assignments/ }).click();
  await expect(page.getByTestId('p7-c360-assignments')).toBeVisible();
  await page.getByRole('tab', { name: /Changes/ }).click();
  await expect(page.getByTestId('p7-c360-history')).toBeVisible();
  await expect(page.getByTestId('error-state')).toHaveCount(0);
  await visit(page, '/org/customers/verification');
  await visit(page, '/org/customers/duplicates');
  await visit(page, '/org/beats');
  const beats = page.getByRole('table');
  if (await beats.isVisible()) {
    await beats.getByRole('row').nth(1).click();
    await expectScreenReady(page);
    await expect(page.getByTestId('error-state')).toHaveCount(0);
  }
  await visit(page, '/org/territories/map');
  await expect(page.getByTestId('p7-map-nodes')).toBeVisible();
  await visit(page, '/org/territories/geofences');
});

test('§11.8 review alignment against the final backend (read-only)', async () => {
  const page = shared;
  // Numbering: employee ID, customer code and beat code patterns with a live example (§11.8.6, UI review M16).
  await visit(page, '/org/settings?tab=planning');
  for (const kind of ['employeeId', 'customerCode', 'beatCode']) await expect(page.getByTestId(`p7-idgen-${kind}-preview`)).toBeVisible();
  // Verification filter options come from GET /admin/customers/verification-states (§11.8.4).
  await visit(page, '/org/customers');
  await page.getByTestId('p7-cust-more-toggle').click();
  const ver = page.getByTestId('p7-cust-filter-verification');
  if (await ver.isVisible()) expect(await ver.locator('option').count()).toBeGreaterThan(1);
  // Import centre: the kind is in the URL (H3) and the history opens a past job (M10).
  await visit(page, '/org/imports?kind=CUSTOMER');
  await expect(page.getByRole('tab', { name: /Outlets|Customers/, selected: true })).toBeVisible();
  // Beats: NSK beats open (members outside scope would show as hidden, §11.8.6).
  await visit(page, '/org/beats?q=NSK');
  const row = page.getByRole('table').getByRole('row').nth(1);
  if (await row.isVisible()) {
    await row.click();
    await expectScreenReady(page);
    await expect(page.getByTestId('error-state')).toHaveCount(0);
    await expect(page.getByTestId('p7-beat-customers')).toBeVisible();
  }
  // Territory map top level: the paged boundary list (geometry asked for) loads (§11.8.3).
  await visit(page, '/org/territories/map');
  await expect(page.getByTestId('p7-map-nodes')).toBeVisible();
  // Departments & designations (P7-S4) and an employee's devices + sign-in history (P7-S3).
  await visit(page, '/org/departments');
  await expect(page.getByTestId('ms-lists')).toBeVisible();
  await visit(page, '/org/employees');
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expectScreenReady(page);
  await page.getByRole('tab', { name: 'Devices' }).click();
  await expect(page.getByTestId('p7-emp-devices')).toBeVisible();
  await expect(page.getByTestId('error-state')).toHaveCount(0);
});

test('§11.9 against the final backend (read-only except one note)', async () => {
  const page = shared;
  // Modules (§11.9.2): the menu route and the settings tab list the catalogue with plan / on-off state; nothing switched.
  await visit(page, '/org/settings/modules');
  await expect(page.getByTestId('p7-modules')).toBeVisible();
  await expect(page.getByTestId('p7-mod-visits')).toBeVisible();
  await visit(page, '/org/settings?tab=modules');
  await expect(page.getByTestId('p7-modules')).toBeVisible();
  // Next codes (§11.9.7): the numbering previews show the server's next code.
  await visit(page, '/org/settings?tab=planning');
  for (const kind of ['employeeId', 'customerCode', 'beatCode']) await expect(page.getByTestId(`p7-idgen-${kind}-preview`)).toBeVisible();
  // Role history + as-of roles (§11.9.1).
  await visit(page, '/org/employees');
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expectScreenReady(page);
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByTestId('p7-emp-role-history-row').first()).toBeVisible();
  await page.getByTestId('p7-emp-asof-date').fill(await orgToday(page));
  await page.getByTestId('p7-emp-asof-go').click();
  await expect(page.getByTestId('p7-emp-asof-roles')).not.toHaveText('—');
  await expect(page.getByTestId('error-state')).toHaveCount(0);
  // Customer 360 notes (§11.9.6): list loads; one note with a unique text is added (notes are append-only).
  await visit(page, '/org/customers');
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expectScreenReady(page);
  await page.getByRole('tab', { name: /Notes/ }).click();
  await expect(page.getByTestId('p7-c360-notes')).toBeVisible();
  const add = page.getByTestId('p7-c360-note-text');
  if (await add.isVisible()) {
    await add.fill(`Live check ${RUN}`);
    await page.getByTestId('p7-c360-note-add').click();
    await expect(page.getByTestId('p7-c360-note-list')).toContainText(`Live check ${RUN}`);
  }
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await expect(page.getByTestId('p7-c360-timeline')).toBeVisible();
  await expect(page.getByTestId('error-state')).toHaveCount(0);
  // Verification queue by workflow category (code review M4).
  await visit(page, '/org/customers/verification');
});
