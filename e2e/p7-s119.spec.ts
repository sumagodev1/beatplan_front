/**
 * PHASE7_CONTRACT §11.9 against the in-browser mock: the Modules settings (switch off with a reason, data kept note,
 * per-module settings with the policy inputs), Customer 360 notes (add, list, NOTE on the timeline), the class
 * prefilling the visit frequency, deactivation effects, and the employee role history + as-of roles. axe on the new
 * surfaces.
 */
import { expect, test } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

test('modules: menu route, switch off with a reason (data kept), switch on, settings', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/settings/modules');
  await expectScreenReady(page);
  const card = page.getByTestId('p7-mod-visits');
  await expect(card).toContainText('In your plan');
  await expect(card).toContainText('On');
  expect(await axeScan(page)).toEqual([]);

  await page.getByTestId('p7-mod-switch-visits').getByRole('switch').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Nothing is deleted');
  await dialog.getByRole('textbox').fill('Pilot without visits');
  await dialog.getByRole('button', { name: 'Switch off' }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toContainText('Off');
  await expect(card).toContainText('Pilot without visits');
  await dismissToasts(page);

  await page.getByTestId('p7-mod-switch-visits').getByRole('switch').click();
  await page.getByRole('dialog').getByRole('textbox').fill('Back on');
  await page.getByRole('dialog').getByRole('button', { name: 'Switch on' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(card.getByText('On', { exact: true })).toBeVisible();
  await dismissToasts(page);

  // Per-module settings use the policy field inputs.
  await page.getByTestId('p7-mod-settings-visits').click();
  await expect(page.getByTestId('p7-mod-fields-visits')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);

  // The same panel is the Modules tab of organization settings.
  await page.goto('/org/settings?tab=modules');
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-modules')).toBeVisible();
  expect(errors()).toEqual([]);
});

test('customer: class prefills the frequency; 360 notes; deactivation effects', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/customers');
  await expectScreenReady(page);
  await page.getByTestId('p7-cust-add').click();
  await page.getByTestId('p7-cust-name').fill('Class A Notes Shop');
  await page.getByTestId('p7-cust-class').selectOption('A');
  await expect(page.getByTestId('p7-cust-frequency')).toHaveValue('WEEKLY');
  await expect(page.getByText('Suggested by the class')).toBeVisible();
  await page.getByTestId('p7-cust-save').click();
  await expect(page.getByRole('heading', { name: 'Class A Notes Shop', level: 1 })).toBeVisible();
  await dismissToasts(page);

  await page.getByRole('tab', { name: /Notes/ }).click();
  await expect(page.getByTestId('p7-c360-notes')).toContainText('No notes yet');
  await page.getByTestId('p7-c360-note-add').click();
  await expect(page.getByTestId('p7-c360-notes')).toContainText('Required');
  await page.getByTestId('p7-c360-note-text').fill('Owner prefers morning visits');
  await page.getByTestId('p7-c360-note-add').click();
  await expect(page.getByTestId('p7-c360-note-list')).toContainText('Owner prefers morning visits');
  expect(await axeScan(page)).toEqual([]);
  await dismissToasts(page);
  await page.getByRole('tab', { name: 'Timeline' }).click();
  await expect(page.getByTestId('p7-c360-timeline')).toContainText('Note');

  await page.getByTestId('p7-c360-deactivate').click();
  await expect(page.getByTestId('p7-c360-deact-impact')).toBeVisible();
  await page.getByTestId('p7-c360-deact-reason').fill('Closed shop');
  await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click();
  await expect(page.getByTestId('p7-c360-deact-impact')).toBeHidden();
  expect(errors()).toEqual([]);
});

test('employee: role history and the roles held on a day', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/employees');
  await expectScreenReady(page);
  await page.getByRole('table').getByRole('row').nth(1).click();
  await page.getByRole('tab', { name: 'History' }).click();
  const hist = page.getByTestId('p7-emp-role-history');
  await expect(hist).toContainText('Role history');
  await expect(hist.getByTestId('p7-emp-role-history-row').first()).toContainText('Current');
  await page.getByTestId('p7-emp-asof-date').fill(new Date().toISOString().slice(0, 10));
  await page.getByTestId('p7-emp-asof-go').click();
  await expect(page.getByTestId('p7-emp-asof-roles')).not.toHaveText('—');
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});
