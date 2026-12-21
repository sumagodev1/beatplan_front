/**
 * Opt-in Phase 8 smoke of the planning screens against the REAL backend (Playwright project `live`; code review M16).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… [E2E_MANAGER_IDENTIFIER=… E2E_MANAGER_PASSWORD=…] \
 *     npx playwright test --project=live --workers=1 e2e/live/planning.live.spec.ts
 *
 * Read-mostly and serial (one sign-in per person, well under the 20 / min sign-in limit): an Org Admin of E2E_ORG_CODE
 * (default DEMO, the `seed-demo-planning.ts` data) opens plans, a weekly plan in the builder, daily publish, targets,
 * exceptions (with an action preview — nothing is applied), replanning, issues and week closure; each screen must load
 * without an error state and show words, never message keys or raw period codes. With manager credentials the Manager
 * portal's team targets open on the manager's own share (no "Not found"). Credentials come from the environment only —
 * never commit them.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectScreenReady } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const MANAGER_ID = process.env.E2E_MANAGER_IDENTIFIER ?? '';
const MANAGER_PASSWORD = process.env.E2E_MANAGER_PASSWORD ?? PASSWORD;
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD, 'Live planning smoke: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
test.describe.configure({ mode: 'serial' });

async function signIn(browser: Browser, identifier: string, password: string, home: RegExp): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(home, { timeout: 20_000 });
  return page;
}

/** Opens a screen; fails on an error state, a missing endpoint, a message key or a raw period code. */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  const err = page.getByTestId('error-state');
  if (await err.count()) throw new Error(`error state on ${path}: ${(await err.first().innerText()).replace(/\s+/g, ' ')}`);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${path}`).toHaveCount(0);
  const text = await page.locator('main').innerText();
  expect(text, `message key on ${path}`).not.toMatch(/\bp8\.[a-z]+\.[A-Za-z_.]+/);
  expect(text, `raw period code on ${path}`).not.toMatch(/\b20\d\d-W\d\d\b/);
}

let admin: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  admin = await signIn(browser, ADMIN_ID, PASSWORD, /\/org(\/|$)/);
});

test('plans: workflow status labels, daily publish reachable, a weekly plan opens in the builder', async () => {
  await visit(admin, '/org/beat-plans');
  // §11.9: the filter lists the states of the published plan workflow (GET /admin/plans/states), as words.
  const options = await admin.getByTestId('p8-plan-status-filter').locator('option').allTextContents();
  expect(options.join('|')).not.toMatch(/p8\./);
  expect(options.length).toBeGreaterThan(3);
  await expect(admin.getByTestId('p8-plans-daily-link')).toBeVisible();
  const first = admin.getByRole('row').nth(1);
  if (await first.count()) {
    await first.click();
    await expectScreenReady(admin);
    await expect(admin.getByTestId('p8-builder-status')).toBeVisible();
    await expect(admin.getByTestId('p8-cand-region')).toHaveAttribute('tabindex', '0');
  }
  await visit(admin, '/org/beat-plans/daily');
});

test('targets: month and week, human period labels', async () => {
  await visit(admin, '/org/targets');
  await expect(admin.locator('main')).not.toContainText(/\b20\d\d-\d\d\b · /);
  await visit(admin, '/org/targets?kind=WEEK');
  await visit(admin, '/org/targets?tab=achievement');
});

test('exceptions: counts, detail actions from the server, preview only', async () => {
  const counts = admin.waitForResponse((r) => r.url().includes('/admin/exceptions/counts'));
  await visit(admin, '/org/exceptions');
  expect((await counts).status()).toBe(200);
  const row = admin.getByRole('row').nth(1);
  if (await row.count()) {
    await row.click();
    await expect(admin.getByTestId('p8-exc-detail')).toBeVisible();
    const carry = admin.getByTestId('p8-exc-act-CARRY_FORWARD');
    if (await carry.count()) {
      await carry.click();
      await admin.getByTestId('p8-exc-preview').click();
      await expect(admin.getByTestId('p8-exc-impact')).toBeVisible();
      // Read-only: leave without applying.
      await admin.getByRole('dialog').getByRole('button', { name: /^(Cancel|Go back)$/ }).first().click();
    }
  }
  await visit(admin, '/org/exceptions/replanning');
  await visit(admin, '/org/issues');
});

test('week closure: summary and closed weeks with human labels', async () => {
  await visit(admin, '/org/week-closure');
  await admin.getByRole('tab', { name: 'Closed weeks' }).click();
  await expectScreenReady(admin);
  await expect(admin.locator('main')).not.toContainText(/\b20\d\d-W\d\d\b/);
});

test('manager: team targets open on the manager’s share, never "Not found"', async ({ browser }) => {
  test.skip(!MANAGER_ID, 'set E2E_MANAGER_IDENTIFIER for the manager part');
  const manager = await signIn(browser, MANAGER_ID, MANAGER_PASSWORD, /\/mgr(\/|$)/);
  await visit(manager, '/mgr/targets');
  await expect(manager.getByText('It may have been removed')).toHaveCount(0);
  // §11.9: a manager below the target's node never sees the parent value — only their share (if any target is open).
  if (await manager.getByTestId('p8-target-focus').count()) {
    const share = manager.getByTestId('p8-target-share-only');
    if (await share.count()) await expect(manager.getByTestId('p8-target-up')).toHaveCount(0);
  }
  await visit(manager, '/mgr/plan-builder');
  await visit(manager, '/mgr/week-closure');
});
