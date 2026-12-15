/**
 * Phase 5 hierarchy flows (PHASE5_CONTRACT §8) against the in-browser hierarchy mock: builder navigation, search and
 * breadcrumbs, keyboard tree, add / move node, assignment with an effective date, quota exceeded, every restructure
 * operation through preview → apply (and a stale preview), the as-of-date view, and placing a person.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { actAs, axeScan, expectScreenReady, trackErrors } from './helpers';

const REASON = 'Phase 5 end-to-end check';

async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}
const rows = (page: Page) => page.getByTestId('tree-outline').getByTestId('tree-row');
const rowByName = (page: Page, name: string) => rows(page).filter({ hasText: name }).first();
/** The node drawer (a dialog named after the node) — its footer holds the actions. */
const drawerOf = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const isoIn = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function confirmWithReason(dialog: Locator, button: string | RegExp) {
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole('button', { name: button }).click();
}

/** Expands a row by its chevron (keyboard: → on the focused row). */
async function expandRow(page: Page, row: Locator) {
  if ((await row.getAttribute('aria-expanded')) !== 'true') {
    await row.focus();
    await page.keyboard.press('ArrowRight');
  }
  await expect(row).toHaveAttribute('aria-expanded', 'true');
}

/** A tree shape from the API (names of the root, its children and the first child's children). */
async function shape(page: Page) {
  return page.evaluate(async () => {
    const api = (window as unknown as { __bp: { tenantApi(m: 'GET', p: string): Promise<unknown> } }).__bp.tenantApi;
    type N = { id: string; name: string; code: string; childCount: number; status: string; levelId: string };
    const roots = (await api('GET', '/admin/hierarchy/trees/ORG_REPORTING/nodes?root=true')) as N[];
    const kids = async (id: string) => ((await api('GET', `/admin/hierarchy/trees/ORG_REPORTING/nodes?parentId=${id}`)) as N[]).filter((n) => n.status === 'ACTIVE');
    const l2 = await kids(roots[0].id);
    const l3 = await kids(l2[0].id);
    const levels = ((await api('GET', '/admin/hierarchy/trees/ORG_REPORTING/levels')) as { id: string; active: boolean; labels: { en: string } }[]).filter((l) => l.active);
    return { root: roots[0], l2, l3, levels };
  });
}

test.describe('Phase 5 hierarchy builder', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
  });

  test('navigation: expand lazily, search jumps to a node with its breadcrumb, the drawer shows details and people', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    const root = rowByName(page, s.root.name);
    await expect(root).toBeVisible();
    await expandRow(page, root);
    for (const k of s.l2) await expect(rowByName(page, k.name)).toBeVisible();

    // search → the node is revealed, selected, the breadcrumb shows its path and the drawer opens
    const target = s.l3[0];
    await page.getByTestId('node-search').fill(target.name);
    const results = page.getByTestId('node-search-results');
    await results.getByText(target.name, { exact: false }).first().click();
    const drawer = page.getByTestId('node-drawer');
    await expect(drawer).toHaveAttribute('data-node-id', target.id);
    await expect(page.getByTestId('tree-breadcrumb')).toContainText(s.root.name);
    await expect(page.getByTestId('tree-breadcrumb')).toContainText(s.l2[0].name);
    await expect(rowByName(page, target.name)).toHaveAttribute('aria-selected', 'true');
    // drawer breadcrumb navigates up
    await drawer.getByRole('navigation').getByRole('button', { name: s.l2[0].name }).click();
    await expect(page.getByTestId('node-drawer')).toHaveAttribute('data-node-id', s.l2[0].id);

    // chart view renders the same nodes
    await page.keyboard.press('Escape');
    await page.getByRole('radio', { name: 'Chart' }).or(page.getByRole('button', { name: 'Chart' })).first().click();
    await expect(page.getByTestId('chart-node').first()).toBeVisible();
    expect(errors()).toEqual([]);
  });

  test('keyboard: roving tabindex, arrows expand / move / collapse, Home / End, Enter opens the drawer', async ({ page }) => {
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    const root = rowByName(page, s.root.name);
    await expect(root).toHaveAttribute('tabindex', '0');
    await root.focus();
    await page.keyboard.press('ArrowRight');
    await expect(root).toHaveAttribute('aria-expanded', 'true');
    const first = rowByName(page, s.l2[0].name);
    await expect(first).toBeVisible();
    await page.keyboard.press('ArrowRight'); // → on an open node moves to its first child
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute('tabindex', '0');
    await expect(root).toHaveAttribute('tabindex', '-1');
    await expect(first).toHaveAttribute('aria-level', '2');
    await page.keyboard.press('End');
    await expect(rowByName(page, s.l2[s.l2.length - 1].name)).toBeFocused();
    await page.keyboard.press('Home');
    await expect(root).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowLeft'); // ← on a closed child moves to its parent
    await expect(root).toBeFocused();
    await page.keyboard.press('ArrowLeft'); // ← on an open node closes it
    await expect(root).toHaveAttribute('aria-expanded', 'false');
    await expect(rows(page)).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('node-drawer')).toHaveAttribute('data-node-id', s.root.id);
  });

  test('add a node below another, then move it to a different parent with the quota effects shown', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    test.skip(s.l2.length < 2, 'needs two nodes on level 2');
    await expandRow(page, rowByName(page, s.root.name));
    await rowByName(page, s.l2[0].name).click();
    await drawerOf(page, s.l2[0].name).getByRole('button', { name: 'Add node below' }).click();
    const add = page.getByRole('dialog', { name: `Add a node below ${s.l2[0].name}` });
    await add.getByLabel('Name').fill('E2E Satellite Town');
    await add.getByLabel('Code').fill('E2E-SAT');
    await expect(add.getByTestId('add-quota')).toBeVisible();
    await confirmWithReason(add, 'Add node');
    await expect(add).toBeHidden();
    // the new node is selected under its parent
    await expect(rowByName(page, 'E2E Satellite Town')).toBeVisible();
    await expect(page.getByTestId('node-drawer')).toContainText('E2E-SAT');

    // move it under the second level-2 node
    await drawerOf(page, 'E2E Satellite Town').getByRole('button', { name: 'Move' }).click();
    const move = page.getByRole('dialog', { name: 'Move E2E Satellite Town' });
    await move.getByTestId('node-picker').getByText(s.l2[1].name, { exact: true }).click();
    await expect(move.getByTestId('move-effects')).toBeVisible();
    await expect(move.getByTestId('move-effects')).toHaveAttribute('data-over', 'false');
    await confirmWithReason(move, 'Move');
    await expect(move).toBeHidden();
    const second = rowByName(page, s.l2[1].name);
    await expandRow(page, second);
    await expect(rowByName(page, 'E2E Satellite Town')).toBeVisible();
    await expect(page.getByTestId('tree-breadcrumb')).toContainText(s.l2[1].name);
    expect(errors()).toEqual([]);
  });

  test('a quota exceeded on add is explained, and the quota panel shows the limit', async ({ page }) => {
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    // Super Admin quota: the top node may have only the children it has now.
    await page.evaluate((children) => {
      const bp = (window as unknown as { __bp: { mockPlatform(): { quotas: Record<string, unknown[]> }; tenants(): [string, string, string][] } }).__bp;
      for (const [id] of bp.tenants()) bp.mockPlatform().quotas[id] = [{ treeKey: 'ORG_REPORTING', levelOrder: 1, levelName: null, maxUsersInLevel: null, maxUsersPerNode: null, maxChildNodes: children }];
    }, s.root.childCount);
    // (in-app navigation: the mock state lives in this page)
    await page.getByRole('tab', { name: 'Quotas' }).click();
    await expect(page.getByTestId('quota-panel')).toContainText(`${s.root.childCount} of ${s.root.childCount}`);
    await page.getByRole('tab', { name: 'Tree' }).click();
    await rowByName(page, s.root.name).click();
    await drawerOf(page, s.root.name).getByRole('button', { name: 'Add node below' }).click();
    const add = page.getByRole('dialog', { name: `Add a node below ${s.root.name}` });
    await expect(add.getByTestId('add-quota')).toContainText(`${s.root.childCount + 1} of ${s.root.childCount}`);
    await add.getByLabel('Name').fill('One too many');
    await add.getByLabel('Code').fill('E2E-MANY');
    await confirmWithReason(add, 'Add node');
    await expect(add).toContainText(`allows ${s.root.childCount} nodes below it; this change would make ${s.root.childCount + 1}`);
  });

  test('assignment with an effective date: a future position is shown as upcoming, then ended', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    await expandRow(page, rowByName(page, s.root.name));
    await rowByName(page, s.l2[0].name).click();
    const drawer = page.getByTestId('node-drawer');
    await drawer.getByRole('button', { name: 'Place a person' }).click();
    const dialog = page.getByRole('dialog', { name: `Place a person on ${s.l2[0].name}` });
    const picker = dialog.getByRole('combobox', { name: /^Person/ });
    // someone active who is not on this node yet
    const person = await page.evaluate(async (nodeId) => {
      const api = (window as unknown as { __bp: { tenantApi(m: 'GET', p: string): Promise<unknown> } }).__bp.tenantApi;
      const on = new Set(((await api('GET', `/admin/hierarchy/nodes/${nodeId}/assignments`)) as { userId: string }[]).map((a) => a.userId));
      const users = (await api('GET', '/admin/users?status=ACTIVE&pageSize=100')) as { id: string; name: string }[];
      return users.find((u) => !on.has(u.id))!.name;
    }, s.l2[0].id);
    await picker.fill(person);
    const option = dialog.getByRole('option', { name: new RegExp(person) }).first();
    await expect(option).toBeVisible();
    await option.click();
    await expect(picker).toHaveValue(new RegExp(person));
    // UI review H2: no serious accessibility issue with the dialog and the person picker open
    await picker.fill(person.split(' ')[0]);
    await expect(dialog.getByRole('option').first()).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await dialog.getByRole('option', { name: new RegExp(person) }).first().click();
    await expect(picker).toHaveValue(new RegExp(person));
    await dialog.getByLabel('Effective from').fill(isoIn(7));
    // a secondary position (the person may already have a primary one)
    const primary = dialog.getByRole('checkbox', { name: /Primary position/ });
    if (await primary.isChecked()) await primary.uncheck();
    await confirmWithReason(dialog, 'Place a person');
    await expect(dialog).toBeHidden();
    const row = drawer.getByTestId('node-person').filter({ hasText: person });
    await expect(row.getByTestId('assignment-state')).toHaveAttribute('data-state', 'FUTURE');

    await row.getByRole('button', { name: `End the assignment of ${person}` }).click();
    const end = page.getByRole('dialog', { name: new RegExp(`^End ${person}`) });
    await end.getByLabel('Last day').fill(isoIn(30));
    await confirmWithReason(end, 'End');
    await expect(end).toBeHidden();
    await expect(drawer.getByTestId('node-person').filter({ hasText: person })).toContainText(/–/);
    expect(errors()).toEqual([]);
  });

  test('view as of a date: a node added today is not in yesterday’s tree; changes are off in that view', async ({ page }) => {
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    await rowByName(page, s.root.name).click();
    await drawerOf(page, s.root.name).getByRole('button', { name: 'Add node below' }).click();
    const add = page.getByRole('dialog', { name: `Add a node below ${s.root.name}` });
    await add.getByLabel('Name').fill('E2E Today Only');
    await add.getByLabel('Code').fill('E2E-TODAY');
    await confirmWithReason(add, 'Add node');
    await expect(rowByName(page, 'E2E Today Only')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByTestId('as-of-input').fill(isoIn(-1));
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await expect(page.getByTestId('as-of-banner')).toHaveAttribute('data-as-of', isoIn(-1));
    await expect(page.getByRole('button', { name: 'Add top-level node' })).toHaveCount(0);
    await expandRow(page, rowByName(page, s.root.name));
    for (const k of s.l2) await expect(rowByName(page, k.name)).toBeVisible();
    await expect(rowByName(page, 'E2E Today Only')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to today' }).click();
    await expect(page.getByTestId('as-of-banner')).toHaveCount(0);
    await expandRow(page, rowByName(page, s.root.name));
    await expect(rowByName(page, 'E2E Today Only')).toBeVisible();
  });

  test('unplaced people: place one with an effective date; Position in tree on the user shows it with its history', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/hierarchy/assignments');
    const list = page.getByTestId('unplaced-list');
    const first = list.getByTestId('unplaced-row').first();
    await expect(first).toBeVisible();
    const name = ((await first.innerText()).split('\n')[0] ?? '').replace(/\s+\S+$/, '').trim();
    const count = await list.getByTestId('unplaced-row').count();
    await first.getByRole('button', { name: /^Place/ }).click();
    // UI review M5: placing someone reads "Place …", not "Transfer …"
    const dialog = page.getByRole('dialog', { name: /^Place .+ in the / });
    // the top node has room for one more person (Super Admin quota)
    const s = await shape(page);
    await dialog.getByRole('textbox', { name: /^Search: Node/ }).fill(s.root.name);
    await dialog.getByTestId('node-picker').getByText(s.root.name, { exact: true }).click();
    await dialog.getByLabel('Effective from').fill(isoIn(0));
    await confirmWithReason(dialog, 'Place');
    await expect(dialog).toBeHidden();
    await expect(list.getByTestId('unplaced-row')).toHaveCount(count - 1);

    // the person's Position in tree
    await page.getByRole('combobox').last().fill(name.split(' ')[0]);
    await page.getByRole('option', { name: new RegExp(name.split(' ')[0]) }).first().click();
    const pos = page.getByTestId('position-in-tree');
    await expect(pos.getByTestId('position-ORG_REPORTING')).not.toHaveAttribute('data-node-id', '');
    await expect(pos.getByTestId('assignment-history-row').first()).toHaveAttribute('data-state', 'CURRENT');
    expect(errors()).toEqual([]);
  });
});

test.describe('Phase 5 restructure wizard', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
    await open(page, '/org/hierarchy/restructure');
  });

  /** Lifts the Super Admin level quotas of the sample organizations (in this page's mock). */
  async function clearQuotas(page: Page) {
    await page.evaluate(() => {
      const bp = (window as unknown as { __bp: { mockPlatform(): { quotas: Record<string, unknown[]> }; tenants(): [string, string, string][] } }).__bp;
      for (const [id] of bp.tenants()) bp.mockPlatform().quotas[id] = [];
    });
  }

  async function previewApplyResult(page: Page) {
    await page.getByTestId('rs-preview').click();
    await expect(page.getByTestId('rs-impact')).toBeVisible();
    await expect(page.getByTestId('rs-levels-after')).toBeVisible();
    await page.getByTestId('rs-next').click();
    await page.getByLabel(/^Reason/).fill(REASON);
    await page.getByTestId('rs-apply').click();
    await expect(page.getByTestId('rs-result')).toHaveAttribute('data-status', 'APPLIED');
  }

  test('ADD_BOTTOM_LEVEL: preview → reason → apply → result, the builder shows the new level', async ({ page }) => {
    const errors = trackErrors(page);
    await page.getByTestId('op-ADD_BOTTOM_LEVEL').click();
    // parameters are checked before anything is sent
    await page.getByTestId('rs-preview').click();
    await expect(page.getByTestId('rs-issues')).toBeVisible();
    await page.getByLabel('Name (English)').fill('Outlet cluster');
    await expect(page.getByLabel('Level key')).toHaveValue('OUTLET_CLUSTER');
    await page.getByTestId('rs-preview').click();
    await expect(page.getByTestId('impact-nodesCreated')).toContainText('0');
    await expect(page.getByTestId('rs-levels-after')).toContainText('Outlet cluster');
    await page.getByTestId('rs-next').click();
    await page.getByLabel(/^Reason/).fill(REASON);
    await page.getByTestId('rs-apply').click();
    await expect(page.getByTestId('rs-result')).toHaveAttribute('data-status', 'APPLIED');
    await page.getByRole('link', { name: 'Open the builder' }).click();
    await expectScreenReady(page);
    await page.getByRole('tab', { name: 'Levels' }).click();
    await expect(page.getByText('Outlet cluster').first()).toBeVisible();
    expect(errors()).toEqual([]);
  });

  test('INSERT_MIDDLE_LEVEL: one group per upper node by default; preview counts; apply', async ({ page }) => {
    await page.getByTestId('op-INSERT_MIDDLE_LEVEL').click();
    const above = page.getByLabel('Insert between');
    await above.selectOption({ index: 1 });
    await page.getByLabel('Name (English)').fill('Cluster');
    await expect(page.getByTestId('rs-group').first()).toBeVisible();
    const groups = await page.getByTestId('rs-group').count();
    await page.getByTestId('rs-preview').click();
    await expect(page.getByTestId('impact-nodesCreated')).toContainText(String(groups));
    await page.getByTestId('rs-next').click();
    await page.getByLabel(/^Reason/).fill(REASON);
    await page.getByTestId('rs-apply').click();
    await expect(page.getByTestId('rs-result')).toHaveAttribute('data-status', 'APPLIED');
  });

  test('COLLAPSE_MIDDLE_LEVEL: preview shows the removed nodes; apply', async ({ page }) => {
    await page.getByTestId('op-COLLAPSE_MIDDLE_LEVEL').click();
    await page.getByRole('combobox', { name: /^Level\*?$/ }).selectOption({ index: 1 });
    await page.getByTestId('rs-preview').click();
    await expect(page.getByTestId('impact-nodesRemoved')).not.toHaveText(/^\D*0$/);
    // the sample quotas (people per node) would be broken by moving people up: apply is blocked and explained
    await expect(page.getByTestId('rs-quota-violations')).toContainText(/allows \d+ people/);
    await expect(page.getByTestId('rs-next')).toBeDisabled();
    await clearQuotas(page);
    await page.getByRole('button', { name: 'Preview again' }).click();
    await expect(page.getByTestId('rs-quota-violations')).toHaveCount(0);
    await page.getByTestId('rs-next').click();
    await page.getByLabel(/^Reason/).fill(REASON);
    await page.getByTestId('rs-apply').click();
    await expect(page.getByTestId('rs-result')).toHaveAttribute('data-status', 'APPLIED');
  });

  test('REMOVE_LEVEL (bottom level): preview → apply', async ({ page }) => {
    await clearQuotas(page);
    await page.getByTestId('op-REMOVE_LEVEL').click();
    const level = page.getByRole('combobox', { name: /^Level\*?$/ });
    const n = await level.locator('option').count();
    await level.selectOption({ index: n - 1 });
    await page.getByTestId('rs-preview').click();
    await expect(page.getByTestId('rs-warnings')).toContainText(/Customers are not linked to territory nodes yet/);
    await page.getByTestId('rs-next').click();
    await page.getByLabel(/^Reason/).fill(REASON);
    await page.getByTestId('rs-apply').click();
    await expect(page.getByTestId('rs-result')).toHaveAttribute('data-status', 'APPLIED');
  });

  test('REMOVE_LEVEL (a middle level): the people on it need a new node each, then preview → apply', async ({ page }) => {
    await clearQuotas(page);
    await page.getByTestId('op-REMOVE_LEVEL').click();
    await page.getByRole('combobox', { name: /^Level\*?$/ }).selectOption({ index: 2 });
    await page.getByTestId('rs-preview').click();
    const targets = page.getByTestId('rs-target');
    await expect(targets.first()).toBeVisible();
    for (let i = 0; i < (await targets.count()); i++) await targets.nth(i).getByTestId('node-picker').locator('label').first().click();
    await previewApplyResult(page);
  });

  test('a change after the preview makes it stale: apply is refused and "Preview again" recovers', async ({ page }) => {
    await page.getByTestId('op-ADD_BOTTOM_LEVEL').click();
    await page.getByLabel('Name (English)').fill('Pocket');
    await page.getByTestId('rs-preview').click();
    await expect(page.getByTestId('rs-impact')).toBeVisible();
    // another admin renames a level meanwhile (a structural write: the tree version moves on)
    await page.evaluate(async () => {
      const api = (window as unknown as { __bp: { tenantApi(m: 'GET' | 'PATCH', p: string, b?: unknown): Promise<unknown> } }).__bp.tenantApi;
      const [l] = (await api('GET', '/admin/hierarchy/trees/ORG_REPORTING/levels')) as { id: string; version: number; labels: { en: string } }[];
      await api('PATCH', `/admin/hierarchy/trees/ORG_REPORTING/levels/${l.id}`, { labels: { en: `${l.labels.en} (renamed)` }, reason: 'Renamed by another admin', version: l.version });
    });
    await page.getByTestId('rs-next').click();
    await page.getByLabel(/^Reason/).fill(REASON);
    await page.getByTestId('rs-apply').click();
    await expect(page.getByTestId('rs-stale')).toContainText(/preview/i);
    await page.getByRole('button', { name: 'Preview again' }).last().click();
    await expect(page.getByTestId('rs-impact')).toBeVisible();
    await page.getByTestId('rs-next').click();
    await page.getByLabel(/^Reason/).fill(REASON);
    await page.getByTestId('rs-apply').click();
    await expect(page.getByTestId('rs-result')).toHaveAttribute('data-status', 'APPLIED');
  });
});
