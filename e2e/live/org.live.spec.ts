/**
 * Opt-in Phase 4 smoke of the organization portal against the REAL backend (Playwright project `live`).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… npx playwright test --project=live
 *
 * Signs in as an Org Admin of E2E_ORG_CODE (default DEMO) and opens the RBAC screens (roles, role editor tabs,
 * access matrix, users with status filter and CSV export, user detail tabs, organization policies, effective policy,
 * server sidebar). Credentials are read from the environment only — never commit them. Read-only on the server:
 * nothing is created or changed (the CSV export is audited as `user.exported`).
 *
 * The browser is a fresh context and never loads sample data: in live mode the org shell starts from the server
 * (`/auth/me`, `/auth/discover`, `/me/navigation`); screens not yet on the API show "being connected".
 */
import { expect, installLoadRecovery, test, type Page } from '../fixtures';
import { expectScreenReady } from '../helpers';

const IDENTIFIER = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !IDENTIFIER || !PASSWORD, 'Live org smoke: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
test.describe.configure({ mode: 'serial' });

async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  const err = page.getByTestId('error-state');
  if (await err.count()) throw new Error(`error state on ${path}: ${(await err.first().innerText()).replace(/\s+/g, ' ')}`);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${path}`).toHaveCount(0);
}

let page: Page;

/** Browser storage keys of the sample-data platform / workspaces (must never appear in live mode). */
const sampleKeys = (p: Page) =>
  p.evaluate(() => {
    const keys = Object.keys(localStorage).filter((k) => /^beatplan\.v2\.(ws\.|wsOrder|mockRbac)/.test(k));
    const platform = JSON.parse(localStorage.getItem('beatplan.v2.platform') ?? 'null') as { tenants?: unknown[] } | null;
    return platform?.tenants?.length ? [...keys, 'beatplan.v2.platform (sample tenants)'] : keys;
  });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000); // the live dev server may still be optimising dependencies on a cold cache
  // A fresh context: no sample data, no stored session.
  const context = await browser.newContext();
  page = await context.newPage();
  await installLoadRecovery(page, test.info());
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(IDENTIFIER);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/org(\/|$)/, { timeout: 20_000 });
});

test('a fresh browser reaches /org/roles with the real roles, without sample data', async () => {
  await visit(page, '/org/roles');
  await expect(page.getByText('No organization yet')).toHaveCount(0);
  await expect(page.getByTestId('live-org')).toContainText(ORG_CODE);
  // Real server roles (system roles of every organization).
  await expect(page.getByRole('row', { name: /Field Employee/ }).first()).toBeVisible();
  await expect(page.getByRole('row', { name: /Org Admin|Organization Admin/ }).first()).toBeVisible();
  // No sample tools, no sample storage.
  await expect(page.getByRole('button', { name: /Acting as/ })).toHaveCount(0);
  expect(await sampleKeys(page)).toEqual([]);
});

test('a screen not yet on the API shows the neutral "being connected" state, no sample records', async () => {
  // Since Phase 11 every screen of the organization is on the API except integrations (Phase 12) and the configuration history.
  await page.goto('/org/integrations');
  await expect(page.getByTestId('live-not-connected')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'This area is being connected' })).toBeVisible();
  await page.getByTestId('live-not-connected').getByRole('link', { name: 'Roles' }).click();
  await expect(page).toHaveURL(/\/org\/roles$/);
  expect(await sampleKeys(page)).toEqual([]);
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
  for (const tab of ['permissions', 'details', 'holders', 'policy', 'history']) await visit(page, `${detail}?tab=${tab}`);
  // Audit close-out: the holders of the role from GET /admin/users?roleId= (the demo organization has field staff).
  await visit(page, `${detail}?tab=holders`);
  await expect(page.getByTestId('role-holders').getByRole('button').first()).toBeVisible();
  await visit(page, '/org/permissions');
});

test('users: status filter, CSV export and a user detail with every tab', async () => {
  await visit(page, '/org/users?status=ACTIVE');
  const download = page.waitForEvent('download');
  await page.getByTestId('users-export').click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  await page
    .getByRole('row', { name: /^Open / })
    .first()
    .click();
  await expect(page).toHaveURL(/\/org\/users\/[^/?]+/);
  const detail = page.url().split('?')[0];
  for (const tab of ['access', 'policy', 'effective']) await visit(page, `${detail}?tab=${tab}`);
  await expect(page.getByTestId('effective-policy')).toBeVisible();
});

test('organization policies (the sections of the field definitions, incl. the override-layer switches) and the effective policy viewer', async () => {
  await visit(page, '/org/settings?tab=policies');
  for (const s of ['gps', 'attendance', 'visit', 'beat', 'device', 'customer', 'notification', 'overrides']) await expect(page.getByTestId(`policy-section-${s}`)).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Allow role policy overrides' })).toBeVisible();
  await expect(page.getByTestId('policy-row-gps.trackingDays')).toBeVisible();
  await visit(page, '/org/settings?tab=effective');
  await expect(page.getByTestId('effective-policy')).toBeVisible();
});

test('the audit log loads the organization trail from GET /admin/audit-logs, filters by action and exports', async () => {
  await visit(page, '/org/audit');
  await expect(page.getByTestId('live-not-connected')).toHaveCount(0);
  await expect(page.getByTestId('org-audit')).toBeVisible();
  await page.getByTestId('org-audit-action').fill('user.');
  await expect(page).toHaveURL(/action=user\./);
  await expectScreenReady(page);
  const download = page.waitForEvent('download');
  await page.getByTestId('org-audit-export').click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
});

test('the other connected screens load on live data (subscription, devices, profile); the home is the dashboard', async () => {
  for (const path of ['/org/subscription', '/org/devices', '/org/profile']) {
    await visit(page, path);
    await expect(page.getByTestId('live-not-connected'), path).toHaveCount(0);
  }
  await visit(page, '/org');
  await expect(page.getByTestId('live-not-connected')).toHaveCount(0);
  await expect(page.getByTestId('board')).toBeVisible();
  expect(await sampleKeys(page)).toEqual([]);
});
