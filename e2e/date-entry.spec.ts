/**
 * Phase 10 review (shared date input): what the person sees is what the screen has. A year typed by keyboard and left
 * unfinished (Chromium reports 0027 after "2", "7"), or a half-cleared optional date, is never replaced by the old
 * value: a real mouse click on Save without leaving the field first, or Enter, must not send anything; the field says
 * "Enter a complete date" and the dialog stays open. Real keys and real clicks only (no fill() on the field under test).
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, expectScreenReady, orgToday, shiftDay } from './helpers';

/** Focuses the year segment (third segment) of a date / datetime-local input. */
async function toYear(input: Locator) {
  await input.focus();
  await input.press('ArrowRight');
  await input.press('ArrowRight');
}
async function keys(page: Page, text: string) {
  for (const k of text) await page.keyboard.press(k);
}
const incomplete = (scope: Page | Locator) => scope.getByTestId('date-incomplete');

test('leave: To with year "27", then a click on Send — nothing is sent, Send stays off', async ({ page }) => {
  await actAs(page, 'EMPLOYEE');
  await page.goto('/me/leave');
  await expectScreenReady(page);
  await page.getByTestId('p9-leave-apply').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('p9-leave-type').selectOption({ index: 1 });
  await dialog.getByTestId('p9-leave-reason').fill('Family function');
  const to = dialog.locator('#p9-leave-to');
  await toYear(to);
  await keys(page, '27');
  await expect(to).toHaveValue(/^0027-/);
  await dialog.getByTestId('p9-leave-send').click({ force: true });
  await expect(dialog).toBeVisible();
  await expect(to).toHaveValue(/^0027-/);
  await expect(incomplete(dialog)).toHaveText('Enter a complete date');
  await expect(dialog.getByTestId('p9-leave-send')).toBeDisabled();
  await expect(page.getByText('Leave request sent')).toHaveCount(0);
  // finishing the year clears the message
  await toYear(to);
  await keys(page, '2027');
  await expect(to).toHaveValue(/^2027-/);
  await expect(incomplete(dialog)).toHaveCount(0);
});

test('holiday edit: year "27" then a click on Save — refused in the browser, dialog stays open', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/settings/calendars');
  await expectScreenReady(page);
  const card = page.getByTestId('p7-holidays');
  await card.getByRole('button', { name: /^Edit / }).first().click();
  const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('p7-hol-dialog') });
  const date = dialog.getByTestId('p7-hol-date');
  const before = await date.inputValue();
  await dialog.getByLabel(/^Reason/).fill('Year typed by keyboard check');
  await toYear(date);
  await keys(page, '27');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeVisible();
  await expect(date).toHaveValue(new RegExp(`^0027${before.slice(4)}$`));
  await expect(incomplete(dialog)).toBeVisible();
  await expect(dialog.getByText('Enter a complete date.')).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toHaveCount(0);
});

test('hierarchy "as of": year "27" then Enter — not applied, the field says so', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/hierarchy');
  await expectScreenReady(page);
  const asOf = page.getByTestId('as-of-input');
  await asOf.fill(shiftDay(await orgToday(page), -1));
  await toYear(asOf);
  await keys(page, '27');
  await page.keyboard.press('Enter');
  await expect(asOf).toHaveValue(/^0027-/);
  await expect(incomplete(page)).toBeVisible();
  await expect(page.getByTestId('as-of-banner')).toHaveCount(0);
});

test('task due (date and time): year "27" then a click on Create — nothing is created', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/tasks');
  await expectScreenReady(page);
  await page.getByTestId('p9-task-new').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('p9-task-title').fill('Year check task');
  await dialog.getByTestId('p9-task-category').selectOption({ index: 1 });
  const person = dialog.getByTestId('p9-task-person');
  await expect(person.locator('option')).not.toHaveCount(1);
  await person.selectOption({ index: 1 });
  const due = dialog.locator('#p9-task-due');
  await expect(due).not.toHaveValue('');
  await toYear(due);
  await keys(page, '27');
  await dialog.getByTestId('p9-task-create').click({ force: true });
  await expect(dialog).toBeVisible();
  await expect(due).toHaveValue(/^0027-/);
  await expect(incomplete(dialog)).toBeVisible();
  await expect(page.getByText(/^Assigned to 1 \w+$/)).toHaveCount(0);
});

test.describe('Super Admin payments', () => {
  async function openPayment(page: Page) {
    await page.goto('/');
    await page.waitForFunction(() => '__bp' in window);
    const tid = await page.evaluate(() => (window as unknown as { __bp: { session(): { tenantId: string } } }).__bp.session().tenantId);
    await page.goto(`/sa/tenants/${tid}?tab=payments`);
    await expectScreenReady(page);
    await page.getByRole('button', { name: 'Record payment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Amount/).fill('100');
    await dialog.getByLabel(/^Reason/).fill('Bank transfer received');
    return dialog;
  }

  test('paid on: year "27" then a click on Record payment — nothing is recorded', async ({ page }) => {
    const dialog = await openPayment(page);
    const paidOn = dialog.getByLabel(/^Paid on/);
    await toYear(paidOn);
    await keys(page, '27');
    await dialog.getByRole('button', { name: 'Record payment' }).click({ force: true });
    await expect(dialog).toBeVisible();
    await expect(paidOn).toHaveValue(/^0027-/);
    await expect(incomplete(dialog)).toBeVisible();
    await expect(page.getByText('Payment recorded')).toHaveCount(0);
  });

  test('an optional date half cleared (one segment emptied) is not saved as empty unnoticed', async ({ page }) => {
    const dialog = await openPayment(page);
    const end = dialog.getByLabel(/^Period end/);
    await end.fill(shiftDay(await orgToday(page), 30));
    await end.focus();
    await page.keyboard.press('Backspace');
    await expect(end).toHaveValue('');
    await dialog.getByRole('button', { name: 'Record payment' }).click({ force: true });
    await expect(dialog).toBeVisible();
    await expect(incomplete(dialog)).toBeVisible();
    await expect(page.getByText('Payment recorded')).toHaveCount(0);
  });
});

test('filters: a year left unfinished counts as not set and says so; "Clear filters" clears it with one click', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/audit?from=2026-12-01');
  await expectScreenReady(page);
  const from = page.getByLabel('From', { exact: true });
  await toYear(from);
  await keys(page, '20');
  await page.getByRole('heading', { level: 1 }).click();
  await expect(from).toHaveValue(/^0020-/);
  await expect(incomplete(page)).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(from).toHaveValue('');
  await expect(incomplete(page)).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get('from')).toBeNull();

  // A filter that keeps its date when the field is cleared shows the date really in use after leaving the field.
  await page.goto('/org/visits');
  await expectScreenReady(page);
  const day = page.getByTestId('p9-visit-date');
  const inUse = await day.inputValue();
  expect(inUse).not.toBe('');
  await day.focus();
  await page.keyboard.press('Backspace');
  await page.getByRole('heading', { level: 1 }).click();
  await expect(day).toHaveValue(inUse);
  await expect(incomplete(page)).toHaveCount(0);
});
