/**
 * Opt-in Phase 5 smoke of the hierarchy screens against the REAL backend (Playwright project `live`).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… npx playwright test --project=live e2e/live/hierarchy.live.spec.ts
 *
 * Signs in as an Org Admin of E2E_ORG_CODE (default DEMO, seeded with the demo reporting and territory trees) and
 * walks the builder: outline, lazy expansion, search, breadcrumbs, node drawer, chart view, levels, quotas, unplaced,
 * history, view as of a date, the restructure wizard up to its impact preview (never applied), assignments and the
 * user's "Position in tree". Credentials come from the environment only — never commit them. Read-only on the
 * server: the only POST is a restructure *preview*, which changes nothing.
 */
import { expect, test, type Page } from '@playwright/test';
import { expectScreenReady } from '../helpers';

const IDENTIFIER = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !IDENTIFIER || !PASSWORD, 'Live hierarchy smoke: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
test.describe.configure({ mode: 'serial' });

let page: Page;

async function visit(path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  const err = page.getByTestId('error-state');
  if (await err.count()) throw new Error(`error state on ${path}: ${(await err.first().innerText()).replace(/\s+/g, ' ')}`);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${path}`).toHaveCount(0);
}

const row = (name: string) => page.getByTestId('tree-outline').getByTestId('tree-row').filter({ hasText: name }).first();
async function expand(name: string) {
  const r = row(name);
  await expect(r).toBeVisible();
  if ((await r.getAttribute('aria-expanded')) !== 'true') {
    await r.focus();
    await page.keyboard.press('ArrowRight');
  }
  await expect(r).toHaveAttribute('aria-expanded', 'true');
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext();
  page = await context.newPage();
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(IDENTIFIER);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/org(\/|$)/, { timeout: 20_000 });
});

test('the reporting tree loads from the server and expands level by level', async () => {
  await visit('/org/hierarchy');
  await expect(page.getByTestId('tree-meta')).toBeVisible();
  await expand('India');
  await expand('West Zone');
  await expect(row('Maharashtra')).toBeVisible();
});

test('search finds a deep node; the drawer shows its breadcrumb and people', async () => {
  await visit('/org/hierarchy');
  await page.getByTestId('node-search').fill('Nashik Team');
  await page.getByTestId('node-search-results').getByText('Nashik Team 1').first().click();
  const drawer = page.getByTestId('node-drawer');
  await expect(drawer).toBeVisible();
  await expect(page.getByTestId('tree-breadcrumb')).toContainText('Nashik Area');
  await expect(drawer.getByTestId('error-state')).toHaveCount(0);
});

test('chart view, levels, quotas, unplaced and history answer', async () => {
  await visit('/org/hierarchy?view=chart');
  await expect(page.getByTestId('chart-node').first()).toBeVisible();
  for (const tab of ['levels', 'quotas', 'unplaced', 'history']) await visit(`/org/hierarchy?tab=${tab}`);
});

test('view as of yesterday renders the tree read-only', async () => {
  const d = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await visit(`/org/hierarchy?asOf=${d}`);
  await expect(page.getByTestId('as-of-banner')).toHaveAttribute('data-as-of', d);
  await expect(row('India')).toBeVisible();
});

test('the territory tree is its own tree', async () => {
  await visit('/org/territories');
  await expand('India');
  await expect(row('Maharashtra')).toBeVisible();
});

test('restructure: ADD_BOTTOM_LEVEL reaches the impact preview (not applied)', async () => {
  await visit('/org/hierarchy/restructure');
  await page.getByTestId('op-ADD_BOTTOM_LEVEL').click();
  await page.getByLabel('Name (English)').fill('Live smoke level');
  await page.getByTestId('rs-preview').click();
  await expect(page.getByTestId('rs-impact')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('rs-levels-after')).toContainText('Live smoke level');
});

test('assignments and Position in tree answer', async () => {
  await visit('/org/hierarchy/assignments');
  await expect(page.getByTestId('error-state')).toHaveCount(0);
  await visit('/org/users');
  await page.getByRole('row', { name: /Rahul Patil/ }).first().click();
  await expect(page).toHaveURL(/\/org\/users\/[^/?]+/);
  await page.getByRole('tab', { name: /Position in tree/ }).click();
  // DEMO: Rahul Patil sits on Nashik Team 1 (reporting) and Nashik City (territory).
  await expect(page.getByTestId('position-ORG_REPORTING')).toContainText('Nashik Team 1');
  await expect(page.getByTestId('position-TERRITORY')).toContainText('Nashik City');
  await expect(page.getByTestId('assignment-history-row').first()).toBeVisible();
});
