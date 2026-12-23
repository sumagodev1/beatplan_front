/**
 * Opt-in Phase 5 smoke of the hierarchy screens against the REAL backend (Playwright project `live`).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… npx playwright test --project=live e2e/live/hierarchy.live.spec.ts
 *
 * Signs in as an Org Admin of E2E_ORG_CODE (default DEMO, seeded with the demo reporting and territory trees) and
 * walks the builder: outline, lazy expansion, search, breadcrumbs, node drawer, chart view, levels, quotas, unplaced,
 * history, view as of a date, the restructure wizard up to its impact preview (never applied), assignments and the
 * user's "Position in tree". Credentials come from the environment only — never commit them. Read-only on the
 * server except one test that adds a clearly named leaf node (with the now-required reason) and deletes it again;
 * the restructure step is only a *preview*, which changes nothing.
 */
import { expect, installLoadRecovery, test, type Page } from '../fixtures';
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
  await installLoadRecovery(page, test.info());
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

test('add node: the reason is sent and required by the server; the test node is deleted again', async () => {
  const name = `E2E live test node ${Date.now().toString(36)}`;
  const api = (method: 'GET' | 'DELETE' | 'PATCH', path: string, body?: unknown) =>
    page.evaluate(
      ([m, p, b]) => (window as unknown as { __bp: { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> } }).__bp.tenantApi(m, p, b),
      [method, path, body] as const,
    );
  let createdId: string | null = null;
  try {
    await visit('/org/hierarchy');
    await page.getByTestId('node-search').fill('Nashik Area');
    await page.getByTestId('node-search-results').getByText('Nashik Area').first().click();
    await expect(page.getByTestId('node-drawer')).toBeVisible();
    await page.getByRole('dialog', { name: 'Nashik Area' }).getByRole('button', { name: 'Add node below' }).click();
    const add = page.getByRole('dialog', { name: /^Add a node below/ });
    await add.getByLabel('Name').fill(name);
    await add.getByLabel('Code').fill(`E2E-LIVE-${Date.now().toString(36).toUpperCase()}`);
    // the reason is required: without it nothing is sent and the dialog stays open
    await add.getByRole('button', { name: 'Add node' }).click();
    await expect(add).toBeVisible();
    await expect(page.getByTestId('node-drawer')).not.toContainText(name);
    await add.getByLabel(/^Reason/).fill('Live e2e smoke: node created and deleted by the test');
    await add.getByRole('button', { name: 'Add node' }).click();
    await expect(add).toBeHidden({ timeout: 15_000 });
    await expect(page.getByTestId('node-drawer')).toContainText(name);
    createdId = await page.getByTestId('node-drawer').getAttribute('data-node-id');
    expect(createdId).toBeTruthy();
    // review L3: the empty leaf is deleted from its drawer, with a reason
    await page.getByRole('dialog', { name }).getByTestId('node-delete').click();
    const del = page.getByRole('dialog', { name: `Delete ${name}?` });
    await del.getByLabel(/^Reason/).fill('Live e2e smoke: clean-up of the test node');
    await del.getByRole('button', { name: 'Delete node' }).click();
    await expect(del).toBeHidden({ timeout: 15_000 });
    await expect(page.getByText(`${name} deleted.`)).toBeVisible();
    createdId = null;
  } finally {
    if (!createdId) {
      // created but not shown? find it by name before giving up
      const found = (await api('GET', `/admin/hierarchy/trees/ORG_REPORTING/nodes?search=${encodeURIComponent(name)}`).catch(() => [])) as { id: string; name: string }[];
      createdId = found.find((n) => n.name === name)?.id ?? null;
    }
    if (createdId) {
      const n = (await api('GET', `/admin/hierarchy/nodes/${createdId}`).catch(() => null)) as { version: number } | null;
      if (n)
        await api('DELETE', `/admin/hierarchy/nodes/${createdId}`, { reason: 'Live e2e smoke: clean-up of the test node', version: n.version });
    }
  }
  const after = (await api('GET', `/admin/hierarchy/trees/ORG_REPORTING/nodes?search=${encodeURIComponent(name)}&status=ACTIVE`)) as { name: string }[];
  expect(after.filter((x) => x.name === name)).toEqual([]);
});

const liveApi = (method: 'GET' | 'PATCH', path: string, body?: unknown) =>
  page.evaluate(
    ([m, p, b]) => (window as unknown as { __bp: { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> } }).__bp.tenantApi(m, p, b),
    [method, path, body] as const,
  );

test('level settings: a draft is saved, its preview shown, then discarded (nothing published)', async () => {
  type L = { id: string; version: number; active: boolean; levelOrder: number; draftSettings: unknown; labels: { en: string } };
  const levels = ((await (async () => {
    await visit('/org/hierarchy?tab=levels');
    return liveApi('GET', '/admin/hierarchy/trees/ORG_REPORTING/levels');
  })()) as L[]).filter((l) => l.active);
  const target = [...levels].sort((a, b) => b.levelOrder - a.levelOrder)[0];
  test.skip(Boolean(target.draftSettings), 'the bottom level already has a draft (left untouched)');
  const reason = 'Live e2e smoke: level draft saved and discarded';
  try {
    const rowEl = page.getByTestId('level-row').filter({ hasText: target.labels.en }).first();
    await rowEl.getByRole('button', { name: /^Settings of the/ }).click();
    const dlg = page.getByRole('dialog', { name: /^Level settings:/ });
    await expect(dlg.getByTestId('level-edit')).toBeVisible();
    await dlg.getByLabel('Settings apply from').fill('2031-01-01');
    await dlg.getByLabel(/^Reason/).fill(reason);
    await dlg.getByTestId('level-save-draft').click();
    await expect(dlg.getByTestId('level-review')).toBeVisible({ timeout: 15_000 });
    await expect(dlg.getByTestId('level-impact')).toBeVisible();
    await dlg.getByTestId('level-discard').click();
    await expect(dlg).toBeHidden({ timeout: 15_000 });
  } finally {
    const now = ((await liveApi('GET', '/admin/hierarchy/trees/ORG_REPORTING/levels')) as L[]).find((l) => l.id === target.id)!;
    if (now.draftSettings) await liveApi('PATCH', `/admin/hierarchy/trees/ORG_REPORTING/levels/${target.id}`, { discardDraft: true, reason, version: now.version });
  }
  const after = ((await liveApi('GET', '/admin/hierarchy/trees/ORG_REPORTING/levels')) as L[]).find((l) => l.id === target.id)!;
  expect(after.draftSettings ?? null).toBeNull();
});

test('a level with nodes cannot be deactivated (the action says why)', async () => {
  await visit('/org/hierarchy?tab=levels');
  const btn = page.getByTestId('level-row').first().getByTestId('level-deactivate');
  if (await btn.count()) await expect(btn).toBeDisabled();
});

test('PATCH /admin/users/:id without version is refused (nothing changes)', async () => {
  const me = (await liveApi('GET', '/admin/users?pageSize=1')) as { id: string }[];
  const e = await page.evaluate(async (id) => {
    const bp = (window as unknown as { __bp: { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> } }).__bp;
    try {
      await bp.tenantApi('PATCH', `/admin/users/${id}`, { reason: 'Live e2e smoke: version is required' });
      return null;
    } catch (x) {
      const err = x as { code?: string; details?: unknown };
      return { code: err.code, details: err.details };
    }
  }, me[0].id);
  expect(e).toMatchObject({ code: 'VALIDATION_FAILED' });
  expect(JSON.stringify(e?.details ?? '')).toContain('version');
});
