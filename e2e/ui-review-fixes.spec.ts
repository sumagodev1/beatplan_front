/**
 * Phase 6 UI review fixes (docs/generated/PHASE6_UI_REVIEW.md) and §11.8 alignment, against the in-browser mock:
 * unsaved-changes guard + shared discard dialog, keys that follow labels, the formula builder, per-type side-effect
 * forms (webhook not available yet), the permission picker, approval settings, form submissions. axe (wcag22aa).
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { actAs, axeScan, expectScreenReady, trackErrors } from './helpers';

const REASON = 'Phase 6 UI review check';
async function confirm(dialog: Locator, button: string | RegExp) {
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}
async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}

test.describe('UI review fixes', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('form builder: formula builder, key from the label, discard dialog, unsaved-changes guard', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/forms');
    await page.getByTestId('fb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New form' });
    await dlg.getByTestId('fb-new-labels-en').fill('Order check');
    await confirm(dlg, 'Add');
    const inspector = page.getByTestId('fb-designer-inspector');
    await page.getByTestId('palette-number').click();
    await inspector.getByTestId('fb-designer-label-en').fill('Quantity');
    await expect(page.getByTestId('canvas-quantity')).toBeVisible();
    await page.getByTestId('palette-number').click();
    await inspector.getByTestId('fb-designer-label-en').fill('Unit price');
    await page.getByTestId('palette-calculated').click();
    await inspector.getByTestId('fb-designer-label-en').fill('Total');
    // Total = Quantity × Unit price (a new formula starts as "0 + 0"), tried with sample values (10 × 10)
    const fx = inspector.getByTestId('designer-expression-builder');
    await fx.getByTestId('designer-expression-op0').selectOption('f:quantity');
    await fx.getByTestId('designer-expression-sym1').selectOption('*');
    await fx.getByTestId('designer-expression-op1').selectOption('f:unit_price');
    await expect(inspector.getByTestId('designer-expression-result')).toHaveText('= 100');
    // a third step: + 5
    await inspector.getByTestId('designer-expression-add').click();
    await fx.getByTestId('designer-expression-op2').selectOption('n');
    await fx.getByTestId('designer-expression-op2-n').fill('5');
    await expect(inspector.getByTestId('designer-expression-result')).toHaveText('= 105');
    expect(await axeScan(page)).toEqual([]);

    // leaving with unsaved changes asks first
    const menu = page.getByRole('button', { name: 'Open menu' });
    const narrow = await menu.isVisible();
    if (narrow) await menu.click();
    await page.getByRole('link', { name: 'Master lists' }).first().click();
    const stay = page.getByTestId('unsaved-stay');
    await expect(stay).toBeVisible();
    await stay.click();
    await expect(page).toHaveURL(/studio\/forms/);
    // narrow layout: "Stay" leaves the menu closed (no drawer left behind the page)
    if (narrow) {
      await expect(page.getByRole('button', { name: 'Close menu' })).toHaveCount(0);
      await expect(menu).toBeVisible();
      await expect(menu).toHaveAttribute('aria-expanded', 'false');
    }
    // the shared discard dialog
    await page.getByTestId('fb-discard').click();
    await page.getByTestId('discard-confirm').click();
    await expect(page.getByTestId('canvas-quantity')).toHaveCount(0);
    expect(errors()).toEqual([]);
  });

  test('workflow builder: side effects as small forms, webhook not available yet, permission picker', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/workflows');
    await page.getByTestId('wb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New workflow' });
    await dlg.getByTestId('wb-new-labels-en').fill('Review fix flow');
    await confirm(dlg, 'Add');
    await page.getByTestId('wb-add-state').click();
    const si = page.getByTestId('wb-state-inspector');
    await si.getByTestId('wb-state-code').fill('DONE');
    await si.getByTestId('wb-state-category').selectOption('DONE');
    await si.getByRole('checkbox', { name: /Final state/ }).check();
    await page.getByTestId('wb-add-transition').click();
    const ti = page.getByTestId('wb-tr-inspector');
    await ti.getByTestId('wb-tr-from').selectOption('NEW');
    await ti.getByTestId('wb-tr-to').selectOption('DONE');
    await ti.getByTestId('wb-tr-action').fill('finish');
    // permissions are picked from a list, never typed
    await expect(ti.getByTestId('wb-tr-perms')).toBeVisible();
    // a side effect: notify the owner (a form, not JSON)
    await ti.getByTestId('wb-add-effect').click();
    await expect(ti.getByTestId('wb-effect-0-to')).toHaveValue('OWNER');
    await ti.getByTestId('wb-effect-0-type').selectOption('createTask');
    await expect(page.getByTestId('wb-issues')).toBeVisible();
    await ti.getByTestId('wb-effect-0-title').fill('Call the customer');
    await expect(page.getByTestId('wb-issues')).toHaveCount(0);
    // webhooks wait for the integrations registry
    await expect(ti.getByTestId('wb-effect-0-type').locator('option[value="webhook"]')).toBeDisabled();
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('wb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await expect(page.getByTestId('wb-save')).toBeDisabled();
    expect(errors()).toEqual([]);
  });

  test('approval rules: fallback approvers in Settings (GET / PUT /approvals/settings)', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/approval-rules?tab=settings');
    const card = page.getByTestId('ar-settings');
    await expect(card).toBeVisible();
    const roles = card.getByTestId('ar-settings-roles').getByRole('checkbox');
    await expect(roles.first()).toBeVisible();
    // the default role stays checked; add a second one
    const unchecked = card.getByTestId('ar-settings-roles').getByRole('checkbox', { checked: false }).first();
    await unchecked.check();
    expect(await axeScan(page)).toEqual([]);
    await card.getByTestId('ar-settings-save').click();
    await confirm(page.getByRole('dialog', { name: 'Change fallback approvers' }), 'Save');
    await expect(card).toContainText('Last changed');
    expect(errors()).toEqual([]);
  });

  test('form submissions: fill in a custom form on the web and find it in the list', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/forms');
    await page.getByTestId('fb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New form' });
    await dlg.getByTestId('fb-new-labels-en').fill('Feedback');
    await confirm(dlg, 'Add');
    await page.getByTestId('palette-text').click();
    await page.getByTestId('fb-designer-inspector').getByTestId('fb-designer-label-en').fill('Comment');
    await page.getByTestId('fb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await page.getByTestId('fb-publish').click();
    await confirm(page.getByRole('dialog', { name: /Publish Feedback/ }), 'Publish');
    await expect(page.getByTestId('fb-versions')).toContainText('Version 1');

    await open(page, '/org/studio/submissions');
    await page.getByTestId('sub-form').selectOption({ label: 'Feedback' });
    await expect(page.getByText('No submissions yet')).toBeVisible();
    await page.getByRole('tab', { name: 'Fill in' }).click();
    await page.getByTestId('sub-fill').getByLabel(/^Comment/).fill('All good');
    await page.getByTestId('sub-submit').click();
    await expect(page.getByRole('tab', { name: 'Submissions', selected: true })).toBeVisible();
    await page.getByRole('row', { name: /Open the submission/ }).first().click();
    await expect(page.getByTestId('sub-detail')).toContainText('All good');
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });
});
