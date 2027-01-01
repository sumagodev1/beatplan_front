/**
 * Phase 6 masters + terminology (PHASE6_CONTRACT §1 / §7 / §11.2) against the in-browser mock: add a value, edit,
 * deactivate, reorder by keyboard drag-and-drop, CSV export + import with the dry-run check, a new list; terminology
 * override saved with a reason and reset. axe (wcag22aa) on both screens.
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, axeScan, expectScreenReady, trackErrors } from './helpers';

const REASON = 'Phase 6 end-to-end check';
async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}
async function confirm(dialog: Locator, button: string | RegExp) {
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}

test.describe('Master lists', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('add, edit, deactivate and reorder values; export → import round trip; new list', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/masters?list=visit_purpose');
    await expect(page.getByRole('heading', { name: 'Master lists' })).toBeVisible();
    const panel = page.getByTestId('ms-panel');
    await expect(panel.getByRole('heading', { name: 'Visit purpose' })).toBeVisible();
    expect(await axeScan(page)).toEqual([]);

    // add a value (code derived from the English name)
    await page.getByTestId('ms-add-value').click();
    let dlg = page.getByRole('dialog', { name: 'Add value' });
    await dlg.getByTestId('ms-value-labels-en').fill('Product demo');
    await dlg.getByTestId('ms-value-labels-hi').fill('उत्पाद डेमो');
    await expect(dlg.getByTestId('ms-value-code')).toHaveValue('PRODUCT_DEMO');
    expect(await axeScan(page)).toEqual([]);
    await confirm(dlg, 'Add');
    const row = page.getByTestId('ms-value-PRODUCT_DEMO');
    await expect(row).toContainText('Product demo');

    // edit it
    await page.getByTestId('ms-edit-PRODUCT_DEMO').click();
    dlg = page.getByRole('dialog', { name: 'Edit value' });
    await dlg.getByTestId('ms-value-labels-en').fill('Product demonstration');
    await confirm(dlg, 'Save');
    await expect(row).toContainText('Product demonstration');

    // deactivate it
    await page.getByTestId('ms-toggle-PRODUCT_DEMO').click();
    await confirm(page.getByRole('dialog', { name: 'Deactivate' }), 'Deactivate');
    await expect(row).toContainText('Inactive');

    // reorder (the keyboard alternative to dragging), then save
    await expect(row.getByRole('button', { name: /Drag to reorder/ })).toBeVisible();
    await row.getByRole('button', { name: /^Move up/ }).click();
    await page.getByTestId('ms-save-order').click();
    await confirm(page.getByRole('dialog', { name: 'Save order' }), 'Save order');
    const codes = await page.getByTestId('ms-values').locator('li').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    const at = codes.indexOf('ms-value-PRODUCT_DEMO');
    expect(at).toBe(codes.length - 2);

    // export, then import the same file plus a new row
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('ms-export').click()]);
    expect(download.suggestedFilename()).toBe('master-visit_purpose.csv');
    const text = (await (await download.createReadStream()).toArray()).join('');
    expect(text).toContain('code,label_en,label_hi,label_mr,color,active,sort_order,parent_code,metadata');
    await page.getByTestId('ms-import').click();
    dlg = page.getByRole('dialog', { name: 'Import values from CSV' });
    await dlg.getByTestId('ms-import-file').setInputFiles({ name: 'v.csv', mimeType: 'text/csv', buffer: Buffer.from(`${text.replace(/^\uFEFF/, '').trim()}\r\nTRAINING,Training,,,,true,,,\r\n`) });
    await dlg.getByTestId('ms-import-check').click();
    await expect(dlg.getByTestId('ms-import-result')).toContainText('1 new, 0 changed');
    await confirm(dlg, 'Import');
    await expect(page.getByTestId('ms-value-TRAINING')).toBeVisible();

    // a new (custom) list
    await page.getByTestId('ms-new-list').click();
    dlg = page.getByRole('dialog', { name: 'New list' });
    await dlg.getByTestId('ms-list-labels-en').fill('Shelf type');
    await expect(dlg.getByTestId('ms-list-key')).toHaveValue('shelf_type');
    await confirm(dlg, 'Add');
    await expect(page).toHaveURL(/list=shelf_type/);
    await expect(page.getByTestId('ms-panel')).toContainText('This list has no values yet');
    expect(errors()).toEqual([]);
  });

  test('a system value cannot be deleted (only deactivated)', async ({ page }) => {
    await open(page, '/org/studio/masters?list=missed_reason');
    await expect(page.getByTestId('ms-value-SHOP_CLOSED')).toBeVisible();
    await expect(page.getByTestId('ms-del-SHOP_CLOSED')).toHaveCount(0);
    await expect(page.getByTestId('ms-delete-list')).toHaveCount(0);
  });
});

test.describe('Terminology', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('override a term with a reason, then reset it to the default', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/terminology');
    await expect(page.getByRole('heading', { name: 'Terminology' })).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('tm-task-en').fill('Job');
    await expect(page.getByTestId('tm-task-mr')).toHaveAttribute('placeholder', 'Job');
    await page.getByTestId('tm-task-hi').fill('काम');
    await page.getByTestId('tm-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save terminology' }), 'Save');
    await page.reload();
    await expectScreenReady(page);
    await expect(page.getByTestId('tm-task-en')).toHaveValue('Job');
    // the Marathi field stayed empty; its grey text is the word people see
    await expect(page.getByTestId('tm-task-mr')).toHaveValue('');
    await expect(page.getByTestId('tm-task-mr')).toHaveAttribute('placeholder', 'Job');
    await page.getByTestId('tm-row-task').getByRole('button', { name: /Use default/ }).click();
    await page.getByTestId('tm-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save terminology' }), 'Save');
    await expect(page.getByTestId('tm-task-en')).toHaveValue('');
    expect(errors()).toEqual([]);
  });
});
