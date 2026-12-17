/**
 * Phase 7 customers and beats (PHASE7_CONTRACT §4–§5; A2.7 OA-10..OA-13) against the in-browser mock: list filters,
 * create, a suspected duplicate created with a master reason then resolved in the duplicate queue, Customer 360 tabs,
 * deactivation impact; beats list, create, add customers, keyboard re-ordering with the impact preview, assignment;
 * geofence list. axe (wcag22aa) on every screen.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

const reasonIn = async (page: Page, name: RegExp, text = 'E2E change') => {
  const dlg = page.getByRole('dialog', { name });
  await dlg.getByLabel(/^Reason/).fill(text);
  return dlg;
};

test('customers: list, create, duplicate with override reason, 360, duplicate review', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/customers');
  await expectScreenReady(page);
  await expect(page.getByRole('table')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);

  await page.getByTestId('p7-cust-add').click();
  await page.getByTestId('p7-cust-name').fill('Shree E2E Stores');
  await page.getByTestId('p7-cust-phone').fill('9822200011');
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-cust-save').click();
  await expect(page.getByRole('heading', { name: 'Shree E2E Stores', level: 1 })).toBeVisible();
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);
  await page.getByRole('tab', { name: /Visits/ }).click();
  await expect(page.getByTestId('p7-c360-visits')).toBeVisible();
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await expect(page.getByTestId('p7-c360-timeline')).toBeVisible();

  // Same phone → 409 DUPLICATE_SUSPECTED → create anyway with a master reason.
  await page.goto('/org/customers');
  await expectScreenReady(page);
  await page.getByTestId('p7-cust-add').click();
  await page.getByTestId('p7-cust-name').fill('Shree Stores Branch');
  await page.getByTestId('p7-cust-phone').fill('9822200011');
  await page.getByTestId('p7-cust-save').click();
  const dup = page.getByTestId('p7-dup-dialog');
  await expect(dup).toContainText('Shree E2E Stores');
  await expect(dup).toContainText('same phone');
  expect(await axeScan(page)).toEqual([]);
  await expect(page.getByTestId('p7-dup-create')).toBeDisabled();
  const reasonSelect = page.getByTestId('p7-dup-reason');
  const firstReason = await reasonSelect.locator('option').nth(1).getAttribute('value');
  await reasonSelect.selectOption(firstReason!);
  if (firstReason === 'OTHER') await page.getByTestId('p7-dup-remark').fill('Second outlet');
  await page.getByTestId('p7-dup-create').click();
  await expect(page.getByRole('heading', { name: 'Shree Stores Branch', level: 1 })).toBeVisible();
  await dismissToasts(page);

  await page.goto('/org/customers/duplicates');
  await expectScreenReady(page);
  const queue = page.getByTestId('p7-dup-queue');
  await expect(queue).toContainText('Shree Stores Branch');
  expect(await axeScan(page)).toEqual([]);
  await queue.getByRole('row', { name: /Shree Stores Branch/ }).getByTestId('p7-dup-notdup').click();
  await (await reasonIn(page, /are different/)).getByRole('button', { name: 'Not a duplicate' }).click();
  await expect(page.getByText('Nothing to review.')).toBeVisible();
  await dismissToasts(page);

  // Deactivate shows the impact first.
  await page.goto('/org/customers?q=Shree%20Stores%20Branch');
  await page.getByRole('row', { name: /Shree Stores Branch/ }).click();
  await page.getByTestId('p7-c360-deactivate').click();
  await expect(page.getByTestId('p7-c360-deact-impact')).toBeVisible();
  await page.getByTestId('p7-c360-deact-reason').fill('Closed');
  await page.getByTestId('p7-c360-deact-impact-confirm').click();
  await expect(page.getByTestId('p7-c360-activate')).toBeVisible();
  await dismissToasts(page);
  expect(errors()).toEqual([]);
});

test('customers: verification queue and geofence list render with their states', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/customers/verification');
  await expectScreenReady(page);
  await expect(page.getByRole('heading', { name: / verification$/, level: 1 })).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  const open = page.getByTestId('p7-ver-open').first();
  if (await open.isVisible()) {
    await open.click();
    // UI review M20: what to check is shown before deciding.
    await expect(page.getByTestId('p7-ver-summary')).toContainText('Added by');
    await expect(page.getByTestId('p7-ver-summary')).toContainText('Location');
    await page.getByTestId('p7-ver-REJECT').check();
    // Rejecting without a reason is a field error (never a dead button).
    await page.getByTestId('p7-ver-submit').click();
    await expect(page.getByTestId('p7-ver-reason-error')).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('p7-ver-APPROVE').check();
    await page.getByTestId('p7-ver-submit').click();
    await expect(page.getByTestId('p7-ver-dialog')).toBeHidden();
    await dismissToasts(page);
  }
  await page.goto('/org/territories/geofences');
  await expectScreenReady(page);
  await expect(page.getByRole('heading', { name: 'Geofences', level: 1 })).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});

test('beats: create, add customers, reorder with the keyboard buttons through the impact preview, assign', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beats');
  await expectScreenReady(page);
  await expect(page.getByRole('table')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);

  // A seeded beat: move stop 2 up, then save through the impact preview.
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-beat-customers')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  const second = (await page.getByTestId('p7-beat-cust-2').locator('a').innerText()).trim();
  await page.getByTestId('p7-beat-up-2').click();
  await expect(page.getByTestId('p7-beat-cust-1')).toContainText(second);
  await page.getByTestId('p7-beat-save-seq').click();
  const impact = page.getByTestId('p7-beat-impact');
  await expect(impact).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-beat-reason').fill('Shorter route');
  await page.getByTestId('p7-beat-impact-confirm').click();
  await expect(impact).toBeHidden();
  await dismissToasts(page);
  await page.reload();
  await expect(page.getByTestId('p7-beat-cust-1')).toContainText(second);
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByTestId('p7-beat-history')).toContainText('Shorter route');

  // New beat, add a customer, assign a team member.
  await page.goto('/org/beats');
  // The title follows the tenant's terminology ("Add Route" in the FMCG sample organization).
  const addTitle = (await page.getByTestId('p7-beat-add').innerText()).trim();
  await page.getByTestId('p7-beat-add').click();
  await page.getByTestId('p7-beat-code').fill('E2E-BEAT');
  await page.getByTestId('p7-beat-name').fill('E2E beat');
  await page.getByTestId('p7-beat-days').getByLabel('Mon').check();
  await (await reasonIn(page, new RegExp(addTitle))).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'E2E beat', level: 1 })).toBeVisible();
  await dismissToasts(page);
  await page.getByRole('textbox', { name: /to add/ }).fill('st');
  const add = page.getByTestId('p7-beat-add-results').getByRole('button').first();
  await add.click();
  await expect(page.getByTestId('p7-beat-cust-1')).toBeVisible();
  await page.getByTestId('p7-beat-save-seq').click();
  await page.getByTestId('p7-beat-reason').fill('First stop');
  await page.getByTestId('p7-beat-impact-confirm').click();
  await expect(page.getByTestId('p7-beat-impact')).toBeHidden();
  await dismissToasts(page);

  await page.getByRole('tab', { name: /Assignments/ }).click();
  await expect(page.getByTestId('p7-beat-assign-form')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});
