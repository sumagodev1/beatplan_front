/**
 * Phase 6 workflow builder (PHASE6_CONTRACT §4 / §11.5) against the in-browser mock: a new workflow with three
 * states (graph + keyboard lists), transitions with evidence and a reason, a guard, local publish checks
 * (final state with an outgoing transition), draft save and publish with the dry-run diff / impact. axe (wcag22aa).
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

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

test.describe('Workflow builder', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('design a 3-state workflow, check it, save and publish', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/workflows');
    await expect(page.getByRole('heading', { name: 'Workflow builder' })).toBeVisible();
    // seeded F.3.3 workflows are listed
    await expect(page.getByTestId('wb-item-beat_plan')).toBeVisible();
    await page.getByTestId('wb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New workflow' });
    await dlg.getByTestId('wb-new-labels-en').fill('Repair flow');
    await expect(dlg.getByTestId('wb-new-key')).toHaveValue('repair_flow');
    await confirm(dlg, 'Add');
    const editor = page.getByTestId('wb-editor');
    await expect(editor).toContainText('Repair flow');
    await expect(page.getByTestId('wb-canvas').getByTestId('wb-node-NEW')).toBeVisible();

    // two more states through the button + inspector
    await page.getByTestId('wb-add-state').click();
    const si = page.getByTestId('wb-state-inspector');
    await si.getByTestId('wb-state-code').fill('IN_REPAIR');
    await si.getByTestId('wb-state-labels-en').fill('In repair');
    await page.getByTestId('wb-add-state').click();
    await si.getByTestId('wb-state-code').fill('FIXED');
    await si.getByTestId('wb-state-labels-en').fill('Fixed');
    await si.getByTestId('wb-state-category').selectOption('DONE');
    await si.getByRole('checkbox', { name: /Final state/ }).check();
    await expect(page.getByTestId('wb-canvas').getByTestId('wb-node-FIXED')).toBeVisible();
    // the unreachable states are reported locally
    await expect(page.getByTestId('wb-issues')).toBeVisible();

    // transitions (keyboard path): NEW → IN_REPAIR "start" with comment evidence, IN_REPAIR → FIXED "finish"
    await page.getByTestId('wb-add-transition').click();
    const ti = page.getByTestId('wb-tr-inspector');
    await ti.getByTestId('wb-tr-from').selectOption('NEW');
    await ti.getByTestId('wb-tr-to').selectOption('IN_REPAIR');
    await ti.getByTestId('wb-tr-action').fill('start');
    await ti.getByTestId('wb-tr-labels-en').fill('Start repair');
    await ti.getByRole('checkbox', { name: 'Comment' }).check();
    await page.getByTestId('wb-add-transition').click();
    await ti.getByTestId('wb-tr-from').selectOption('IN_REPAIR');
    await ti.getByTestId('wb-tr-to').selectOption('FIXED');
    await ti.getByTestId('wb-tr-action').fill('finish');
    await ti.getByRole('checkbox', { name: 'Reason required' }).check();
    await expect(page.getByTestId('wb-issues')).toHaveCount(0);
    // a transition out of a final state is refused locally
    await page.getByTestId('wb-add-transition').click();
    await ti.getByTestId('wb-tr-from').selectOption('FIXED');
    await ti.getByTestId('wb-tr-to').selectOption('NEW');
    await expect(page.getByTestId('wb-issues')).toBeVisible();
    await expect(page.getByTestId('wb-save')).toBeDisabled();
    await page.getByTestId('wb-remove-transition').click();
    await expect(page.getByTestId('wb-transitions').getByRole('button')).toHaveCount(2);
    expect(await axeScan(page)).toEqual([]);

    await page.getByTestId('wb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await expect(page.getByTestId('wb-save')).toBeDisabled();
    await page.getByTestId('wb-publish').click();
    const pub = page.getByRole('dialog', { name: /Publish Repair flow/ });
    await expect(pub.getByTestId('publish-diff')).toContainText('NEW/start→IN_REPAIR');
    await expect(pub.getByTestId('publish-impact')).toContainText('0 records');
    await confirm(pub, 'Publish');
    await expect(page.getByTestId('wb-versions')).toContainText('Version 1');
    await dismissToasts(page);
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });
});
