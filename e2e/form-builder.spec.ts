/**
 * Phase 6 form builder (PHASE6_CONTRACT §3 / §7) against the in-browser mock: new form, palette → canvas by click
 * and by drag, inspector (labels, required, options), a visual condition, live preview in the phone frame driven by
 * the shared engine, draft save and publish with the impact preview. axe (wcag22aa).
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { actAs, axeScan, expectScreenReady, trackErrors } from './helpers';

const REASON = 'Phase 6 end-to-end check';
async function confirm(dialog: Locator, button: string | RegExp) {
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}
async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}

test.describe('Form builder', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('design a form with a condition, preview it on the phone, save and publish', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/forms');
    await expect(page.getByRole('heading', { name: 'Form builder' })).toBeVisible();
    await page.getByTestId('fb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New form' });
    await dlg.getByTestId('fb-new-labels-en').fill('Site inspection');
    await expect(dlg.getByTestId('fb-new-key')).toHaveValue('site_inspection');
    await confirm(dlg, 'Add');
    await expect(page.getByTestId('fb-editor')).toContainText('Site inspection');

    // palette → canvas: click adds, drag adds too
    await page.getByTestId('palette-dropdown').click();
    await expect(page.getByTestId('canvas-dropdown1')).toBeVisible();
    const inspector = page.getByTestId('fb-designer-inspector');
    await inspector.getByTestId('fb-designer-label-en').fill('Condition');
    await inspector.getByTestId('fb-designer-opt-label-0').fill('Good');
    await inspector.getByTestId('fb-designer-opt-value-0').fill('GOOD');
    await inspector.getByTestId('fb-designer-opt-label-1').fill('Damaged');
    await inspector.getByTestId('fb-designer-opt-value-1').fill('DAMAGED');
    await inspector.getByRole('switch', { name: 'Required' }).click();

    const drag = page.getByRole('button', { name: 'Drag Long text onto the canvas' });
    await drag.dragTo(page.getByTestId('fb-designer-canvas'));
    await expect(page.getByTestId('canvas-longtext1')).toBeVisible();
    await page.getByTestId('canvas-longtext1').getByRole('button', { name: /^Long text 1/ }).click();
    await inspector.getByTestId('fb-designer-label-en').fill('Damage notes');
    // unpublished keys follow the English label (M5)
    await expect(page.getByTestId('canvas-damage_notes')).toBeVisible();
    await expect(page.getByTestId('canvas-condition')).toBeVisible();
    // visible only when Condition is DAMAGED (visual builder)
    await inspector.getByTestId('fb-designer-visibleIf-add').click();
    const clause = inspector.getByTestId('fb-designer-visibleIf-clause-0');
    await clause.getByRole('combobox', { name: 'Value' }).selectOption('DAMAGED');
    expect(await axeScan(page)).toEqual([]);

    // preview on the phone: the notes appear only for "Damaged"
    await page.getByRole('tab', { name: 'Preview' }).click();
    await page.getByRole('radio', { name: 'Phone' }).click();
    const phone = page.getByTestId('fb-designer-phone');
    await expect(phone).toBeVisible();
    await expect(phone.getByLabel('Damage notes')).toHaveCount(0);
    await phone.getByLabel(/Condition/).selectOption('DAMAGED');
    await expect(phone.getByLabel('Damage notes')).toBeVisible();
    await page.getByTestId('fb-designer-preview-check').click();
    await phone.getByLabel(/Condition/).selectOption('');
    await expect(phone.getByText('Required')).toBeVisible();
    expect(await axeScan(page)).toEqual([]);

    // save the draft, then publish with the impact preview
    await page.getByTestId('fb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await expect(page.getByTestId('fb-save')).toBeDisabled();
    await page.getByTestId('fb-publish').click();
    const pub = page.getByRole('dialog', { name: /Publish Site inspection/ });
    await expect(pub.getByTestId('publish-preview')).toContainText('Publishes version 1');
    await expect(pub.getByTestId('publish-diff')).toContainText('+ Condition');
    await confirm(pub, 'Publish');
    await expect(page.getByTestId('fb-versions')).toContainText('Version 1');
    expect(errors()).toEqual([]);
  });
});
