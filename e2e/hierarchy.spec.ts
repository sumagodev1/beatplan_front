/**
 * Phase 5 hierarchy flows (PHASE5_CONTRACT §8) against the in-browser hierarchy mock: builder navigation, search and
 * breadcrumbs, keyboard tree, add / move node, assignment with an effective date, quota exceeded, every restructure
 * operation through preview → apply (and a stale preview), the as-of-date view, and placing a person.
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, axeScan, expectScreenReady, orgToday, shiftDay, trackErrors } from './helpers';

const REASON = 'Phase 5 end-to-end check';

async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}
const rows = (page: Page) => page.getByTestId('tree-outline').getByTestId('tree-row');
const rowByName = (page: Page, name: string) => rows(page).filter({ hasText: name }).first();
/** The node drawer (a dialog named after the node) — its footer holds the actions. */
const drawerOf = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
/** A day `days` from the organization's today (never the browser's or the UTC date). */
const isoIn = async (page: Page, days: number) => shiftDay(await orgToday(page), days);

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
    await dialog.getByLabel('Effective from').fill(await isoIn(page, 7));
    // a secondary position (the person may already have a primary one)
    const primary = dialog.getByRole('checkbox', { name: /Primary position/ });
    if (await primary.isChecked()) await primary.uncheck();
    await confirmWithReason(dialog, 'Place a person');
    await expect(dialog).toBeHidden();
    const row = drawer.getByTestId('node-person').filter({ hasText: person });
    await expect(row.getByTestId('assignment-state')).toHaveAttribute('data-state', 'FUTURE');

    await row.getByRole('button', { name: `End the assignment of ${person}` }).click();
    const end = page.getByRole('dialog', { name: new RegExp(`^End ${person}`) });
    await end.getByLabel('Last day').fill(await isoIn(page, 30));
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

    await page.getByTestId('as-of-input').fill(await isoIn(page, -1));
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await expect(page.getByTestId('as-of-banner')).toHaveAttribute('data-as-of', await isoIn(page, -1));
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
    await dialog.getByLabel('Effective from').fill(await isoIn(page, 0));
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

/** Drags one chart card onto another with the mouse (React Flow drag; threshold 4px). */
async function dragCard(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + 8);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + 18, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}
const card = (page: Page, id: string) => page.getByTestId('tree-chart').locator(`[data-testid="chart-node"][data-node-id="${id}"]`);

test.describe('Phase 5 drag-and-drop move', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
  });

  test('chart: dropping a node on a new parent opens the Move dialog prefilled; confirming moves it', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    test.skip(s.l2.length < 2 || !s.l3.length, 'needs two level-2 nodes and a level-3 node');
    await expandRow(page, rowByName(page, s.root.name));
    await expandRow(page, rowByName(page, s.l2[0].name));
    await page.getByRole('radio', { name: 'Chart' }).or(page.getByRole('button', { name: 'Chart', exact: true })).first().click();
    await expect(card(page, s.l3[0].id)).toBeVisible();
    await expect(page.getByText(/drag a node onto its new parent/)).toBeVisible();
    await dragCard(page, card(page, s.l3[0].id), card(page, s.l2[1].id));
    const move = page.getByRole('dialog', { name: `Move ${s.l3[0].name}` });
    await expect(move).toBeVisible();
    await expect(move.getByTestId('move-target')).toHaveAttribute('data-node-id', s.l2[1].id);
    await expect(move.getByTestId('move-effects')).toBeVisible();
    await confirmWithReason(move, 'Move');
    await expect(move).toBeHidden();
    const parent = await page.evaluate(async (id) => {
      const api = (window as unknown as { __bp: { tenantApi(m: 'GET', p: string): Promise<unknown> } }).__bp.tenantApi;
      return ((await api('GET', `/admin/hierarchy/nodes/${id}`)) as { parentId: string }).parentId;
    }, s.l3[0].id);
    expect(parent).toBe(s.l2[1].id);
    expect(errors()).toEqual([]);
  });

  test('chart: an invalid drop snaps back with the reason; outline: a drop on the wrong level is explained, a valid one opens the dialog', async ({ page }) => {
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    test.skip(s.l2.length < 2 || !s.l3.length, 'needs two level-2 nodes and a level-3 node');
    await expandRow(page, rowByName(page, s.root.name));
    await expandRow(page, rowByName(page, s.l2[0].name));
    await page.getByRole('radio', { name: 'Chart' }).or(page.getByRole('button', { name: 'Chart', exact: true })).first().click();
    const parentCard = card(page, s.l2[0].id);
    await expect(parentCard).toBeVisible();
    const rel = async () => {
      const c = (await parentCard.boundingBox())!;
      const box = (await page.getByTestId('tree-chart').boundingBox())!;
      return { x: c.x - box.x, y: c.y - box.y };
    };
    const before = await rel();
    // a node onto its own child: refused, nothing opens, the card is back in its place
    await dragCard(page, parentCard, card(page, s.l3[0].id));
    await expect(page.getByTestId('drop-refused')).toContainText(`${s.l2[0].name} cannot move below ${s.l3[0].name}`);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const after = await rel();
    expect(Math.abs(after.x - before.x)).toBeLessThan(2);
    expect(Math.abs(after.y - before.y)).toBeLessThan(2);

    // outline (native drag and drop)
    await page.getByRole('radio', { name: 'Outline' }).or(page.getByRole('button', { name: 'Outline', exact: true })).first().click();
    const leaf = rowByName(page, s.l3[0].name);
    await leaf.dragTo(rowByName(page, s.root.name));
    await expect(page.getByTestId('drop-refused')).toContainText(`${s.l3[0].name} can only move below`);
    await leaf.dragTo(rowByName(page, s.l2[0].name));
    await expect(page.getByTestId('drop-refused')).toContainText('already directly below');
    await leaf.dragTo(rowByName(page, s.l2[1].name));
    const move = page.getByRole('dialog', { name: `Move ${s.l3[0].name}` });
    await expect(move.getByTestId('move-target')).toHaveAttribute('data-node-id', s.l2[1].id);
    await move.getByRole('button', { name: 'Cancel' }).click();
    await expect(move).toBeHidden();
  });
});

test.describe('Phase 5 level settings (draft → preview → publish)', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
  });

  test('save a draft with every setting, see the preview, reopen it, publish; a second draft is discarded', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/hierarchy?tab=levels');
    const row = page.getByTestId('level-row').nth(1);
    const name = (await row.locator('span').first().innerText()).trim();
    await row.getByRole('button', { name: /^Settings of the/ }).click();
    const dlg = page.getByRole('dialog', { name: /^Level settings:/ });
    await expect(dlg.getByTestId('level-edit')).toBeVisible();
    await dlg.getByLabel('Visibility').selectOption('SUBTREE');
    await dlg.getByLabel('Settings apply from').fill('2030-01-01');
    await dlg.getByText('May skip levels', { exact: true }).click();
    const templates = dlg.getByTestId('level-templates');
    await expect(templates.getByRole('checkbox').first()).toBeVisible();
    await templates.getByRole('checkbox').first().check();
    await expect(dlg.getByTestId('level-diff')).toBeVisible();
    await dlg.getByLabel(/^Reason/).fill(REASON);
    await dlg.getByTestId('level-save-draft').click();
    await expect(dlg.getByTestId('level-review')).toBeVisible();
    await expect(dlg.getByTestId('level-impact')).toBeVisible();
    await expect(dlg.getByTestId('level-no-violations')).toBeVisible();
    // close and reopen: the waiting draft opens on step 2
    await dlg.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dlg).toBeHidden();
    await expect(page.getByTestId('level-row').nth(1).getByTestId('level-draft-badge')).toBeVisible();
    await page.getByTestId('level-row').nth(1).getByRole('button', { name: /^Settings of the/ }).click();
    await expect(dlg.getByTestId('level-draft-waiting')).toBeVisible();
    await dlg.getByLabel(/^Reason/).fill(REASON);
    await dlg.getByTestId('level-publish').click();
    await expect(dlg).toBeHidden();
    const lvl = page.getByTestId('level-row').nth(1);
    await expect(lvl.getByTestId('level-draft-badge')).toHaveCount(0);
    await expect(lvl).toContainText('May skip levels');

    // a second draft (direct-report limit), then discard it
    await lvl.getByRole('button', { name: /^Settings of the/ }).click();
    await dlg.getByLabel('Direct-report limit').fill('7');
    await dlg.getByLabel(/^Reason/).fill(REASON);
    await dlg.getByTestId('level-save-draft').click();
    await expect(dlg.getByTestId('level-review')).toBeVisible();
    await dlg.getByTestId('level-discard').click();
    await expect(dlg).toBeHidden();
    await expect(page.getByTestId('level-row').nth(1).getByTestId('level-draft-badge')).toHaveCount(0);
    await expect(page.getByTestId('level-row').nth(1)).not.toContainText('Max 7 direct reports');
    expect(name.length).toBeGreaterThan(0);
    expect(errors()).toEqual([]);
  });

  test('a level with nodes cannot be deactivated (says why); an empty level is deactivated and activated again', async ({ page }) => {
    await open(page, '/org/hierarchy?tab=levels');
    await expect(page.getByTestId('level-row').first().getByTestId('level-deactivate')).toBeDisabled();
    await page.evaluate(async () => {
      const api = (window as unknown as { __bp: { tenantApi(m: 'POST', p: string, b: unknown): Promise<unknown> } }).__bp.tenantApi;
      await api('POST', '/admin/hierarchy/trees/ORG_REPORTING/levels', { key: 'E2E_EMPTY', labels: { en: 'E2E Empty' }, reason: 'e2e level' });
    });
    await page.reload();
    await expectScreenReady(page);
    const empty = page.locator('[data-testid="level-row"][data-level-key="E2E_EMPTY"]');
    await empty.getByTestId('level-deactivate').click();
    const off = page.getByRole('dialog', { name: 'Deactivate the E2E Empty level' });
    await confirmWithReason(off, 'Deactivate');
    await expect(off).toBeHidden();
    const retired = page.locator('[data-testid="retired-level-row"][data-level-key="E2E_EMPTY"]');
    await expect(retired).toBeVisible();
    await retired.getByTestId('level-activate').click();
    const on = page.getByRole('dialog', { name: 'Activate the E2E Empty level' });
    await confirmWithReason(on, 'Activate');
    await expect(on).toBeHidden();
    await expect(empty).toBeVisible();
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
    // §11.7.6: CUSTOMERS_MOVED only on the TERRITORY tree (customers and beats move with the removed nodes).
    await expect(page.getByTestId('rs-next')).toBeVisible();
    await expect(page.locator('[data-code="CUSTOMERS_MOVED"]')).toHaveCount(0);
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
    // one choice for everybody (review M8: a shared list), then every person has a node
    await page.getByTestId('rs-target-all').selectOption({ index: 1 });
    for (let i = 0; i < (await targets.count()); i++) await expect(targets.nth(i).locator('select')).not.toHaveValue('');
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

test.describe('Phase 5 scoped manager on Territories (review M12)', () => {
  test('a TERRITORY_SUBTREE viewer starts at their own territory, sees only it and below, cannot drag', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await open(page, '/org/territories');
    // Set up through the API as the Org Admin: a territory-only SUBTREE role, given to one person placed on a
    // second-level territory node.
    const setup = await page.evaluate(async (reason) => {
      const bp = (window as unknown as { __bp: { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; ws(): { employees: { id: string; status: string }[] }; personas(): { suggestedPortal: string; userId: string }[] } }).__bp;
      type N = { id: string; name: string; childCount: number; status: string; parentId: string | null };
      const H = '/admin/hierarchy';
      const roots = (await bp.tenantApi('GET', `${H}/trees/TERRITORY/nodes?root=true`)) as N[];
      const l2 = ((await bp.tenantApi('GET', `${H}/trees/TERRITORY/nodes?parentId=${roots[0].id}`)) as N[]).filter((n) => n.status === 'ACTIVE');
      const mine = l2[0];
      const other = l2.find((n) => n.id !== mine.id) ?? null;
      const role = (await bp.tenantApi('POST', '/admin/roles', { key: 'E2E_TERR_VIEW', name: 'E2E territory viewer', dataScope: 'TERRITORY_SUBTREE', permissionKeys: ['portal.org.access', 'territory.node.view'], reason })) as { id: string; version: number; calculatedChannel: string };
      await bp.tenantApi('POST', `/admin/roles/${role.id}/confirm-channel`, { channel: role.calculatedChannel, reason, version: role.version });
      const meId = bp.personas().find((p) => p.suggestedPortal === 'ORG')!.userId;
      const who = bp.ws().employees.filter((e) => e.status === 'ACTIVE' && e.id !== meId).slice(-1)[0];
      const u = (await bp.tenantApi('GET', `/admin/users/${who.id}`)) as { version: number };
      await bp.tenantApi('PUT', `/admin/users/${who.id}/roles`, { roleIds: [role.id], reason, version: u.version });
      await bp.tenantApi('POST', `${H}/users/${who.id}/transfer`, { treeKey: 'TERRITORY', toNodeId: mine.id, reason });
      return { userId: who.id, root: roots[0], mine, other };
    }, REASON);
    await page.evaluate((id) => (window as unknown as { __bp: { actAsUser(id: string): void } }).__bp.actAsUser(id), setup.userId);
    await open(page, '/org/territories');
    // the top of the view is the person's own territory, not the root
    const first = rows(page).first();
    await expect(first).toContainText(setup.mine.name);
    await expect(rows(page).filter({ hasText: setup.root.name })).toHaveCount(0);
    if (setup.other) await expect(rows(page).filter({ hasText: setup.other.name })).toHaveCount(0);
    // view only: rows cannot be dragged, there is no "add" in the drawer
    await expect(first).not.toHaveAttribute('draggable', 'true');
    // search never offers a node outside the subtree
    if (setup.other) {
      await page.getByTestId('node-search').fill(setup.other.name);
      await expect(page.getByTestId('node-search-results')).not.toContainText(setup.other.name);
    }
    // the reporting tree is not in the menu
    await expect(page.getByRole('navigation').getByRole('link', { name: /^Hierarchy$/ })).toHaveCount(0);
    expect(errors()).toEqual([]);
  });
});

test.describe('Phase 5 node delete and tree integrity (review L3)', () => {
  test('an empty leaf is deleted with a reason; the integrity check reports a consistent tree', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await open(page, '/org/hierarchy');
    const s = await shape(page);
    const leaf = await page.evaluate(
      async ({ parentId, reason }) =>
        (await (window as unknown as { __bp: { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> } }).__bp.tenantApi('POST', '/admin/hierarchy/nodes', { treeKey: 'ORG_REPORTING', parentId, code: 'E2E-DEL', name: 'E2E delete me', reason })) as { id: string },
      { parentId: s.root.id, reason: REASON },
    );
    await open(page, `/org/hierarchy?node=${leaf.id}`);
    const drawer = drawerOf(page, 'E2E delete me');
    await drawer.getByTestId('node-delete').click();
    await confirmWithReason(page.getByRole('dialog', { name: /Delete E2E delete me/ }), 'Delete node');
    await expect(page.getByText('E2E delete me deleted.')).toBeVisible();
    await expect(rows(page).filter({ hasText: 'E2E delete me' })).toHaveCount(0);
    // a node with people offers no delete
    await open(page, `/org/hierarchy?node=${s.l2[0].id}`);
    await expect(page.getByTestId('node-drawer')).toHaveAttribute('data-node-id', s.l2[0].id);
    await expect(page.getByTestId('node-delete')).toHaveCount(0);
    await page.keyboard.press('Escape');

    await open(page, '/org/hierarchy?tab=history');
    await page.getByTestId('integrity-run').click();
    await expect(page.getByTestId('integrity-report')).toHaveAttribute('data-ok', 'true');
    await expect(page.getByTestId('integrity-report')).toContainText('The tree is consistent.');
    expect(errors()).toEqual([]);
  });
});
