/**
 * Phase 11 §13.B0 (server d06aa5a, mock src/api/mockDateRange.ts): a date whose year is outside the server's range
 * (default 1900–2199) is refused with 400 VALIDATION_FAILED `[{ path, message: "Expected a year from 1900 to 2199" }]`.
 * Every date field shows the message at the field, in words, and keeps what the person typed; a date of the address
 * shows a clear state with a way back instead of an error page; an import row reads DATE_OUT_OF_RANGE in words.
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

const AT_FIELD = 'Check the year: use a year from 1900 to 2199.';

/** The field's own error line (the Field's error paragraph is the control's description). */
async function expectFieldError(control: Locator, text: string) {
  await expect(control).toHaveAttribute('aria-invalid', 'true');
  await expect(control).toHaveAccessibleDescription(text);
}
const withReason = async (dialog: Locator, text = 'E2E change') => dialog.getByLabel(/^Reason/).fill(text);

test('Run job now: a day before 1900 is refused at the field and stays as typed', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/sa/jobs');
  await expectScreenReady(page);
  await page.getByRole('button', { name: /^Run .* now$/ }).first().click();
  const dialog = page.getByRole('dialog');
  const asOf = dialog.getByTestId('sa-job-asof');
  await asOf.fill('1850-06-01');
  await withReason(dialog);
  await dialog.getByTestId('reason-confirm').click();
  await expectFieldError(asOf, AT_FIELD);
  await expect(asOf).toHaveValue('1850-06-01');
  // The callout points at the field instead of repeating the path.
  await expect(dialog.getByTestId('action-error')).toHaveText('Check the marked fields above.');
  await expect(dialog).not.toContainText('asOf');
  expect(await axeScan(page)).toEqual([]);
  // Corrected, it runs.
  await asOf.fill('2026-12-01');
  await dialog.getByTestId('reason-confirm').click();
  await expect(dialog).toBeHidden();
  expect(errors().filter((e) => !/400/.test(e))).toEqual([]);
});

test('holiday, employee joining date and task due: the field says it and keeps the date', async ({ page }) => {
  await actAs(page, 'ORG');
  // Holiday (POST date)
  await page.goto('/org/settings/calendars');
  await expectScreenReady(page);
  await page.getByTestId('p7-hol-add').click();
  const hol = page.getByRole('dialog', { name: /Add holiday/ });
  await hol.getByTestId('p7-hol-date').fill('2300-01-26');
  await hol.getByTestId('p7-hol-name').fill('Far day');
  await hol.getByTestId('p7-hol-type').selectOption('COMPANY');
  await withReason(hol);
  await hol.getByRole('button', { name: 'Save' }).click();
  await expectFieldError(hol.getByTestId('p7-hol-date'), AT_FIELD);
  await expect(hol.getByTestId('p7-hol-date')).toHaveValue('2300-01-26');
  await expect(hol.getByTestId('p7-hol-name')).toHaveValue('Far day');
  expect(await axeScan(page)).toEqual([]);
  await page.keyboard.press('Escape');

  // Employee (POST profile.joiningDate)
  await page.goto('/org/employees');
  await expectScreenReady(page);
  await page.getByTestId('p7-emp-add').click();
  const form = page.getByTestId('p7-emp-form');
  await page.getByTestId('p7-emp-name').fill('Year Person');
  await page.getByTestId('p7-emp-mobile').fill('9812345671');
  await form.getByRole('button', { name: 'Choose roles' }).click();
  await form.getByRole('listbox').getByRole('option', { name: 'Sales Executive' }).click();
  await page.getByTestId('p7-emp-name').click();
  const joining = page.getByTestId('p7-emp-joining');
  await joining.fill('1850-04-01');
  await page.getByTestId('p7-emp-save').click();
  await expectFieldError(joining, AT_FIELD);
  await expect(joining).toHaveValue('1850-04-01');
  await expect(page.getByTestId('p7-emp-name')).toHaveValue('Year Person');
  await expect(form.getByTestId('action-error')).toHaveText('Check the marked fields above.');
  await joining.fill('2026-04-01');
  await page.getByTestId('p7-emp-save').click();
  await expect(form).toBeHidden();
  await dismissToasts(page);

  // Task (POST dueAt)
  await page.goto('/org/tasks');
  await expectScreenReady(page);
  await page.getByTestId('p9-task-new').click();
  const task = page.getByRole('dialog');
  await task.getByTestId('p9-task-title').fill('Far task');
  await task.getByTestId('p9-task-category').selectOption({ index: 1 });
  const person = task.getByTestId('p9-task-person');
  await expect(person.locator('option')).not.toHaveCount(1);
  await person.selectOption({ index: 1 });
  const due = task.getByLabel(/^Due/);
  await due.fill('2300-01-01T10:00');
  await task.getByTestId('p9-task-create').click();
  await expectFieldError(due, AT_FIELD);
  await expect(due).toHaveValue('2300-01-01T10:00');
  expect(await axeScan(page)).toEqual([]);
});

test('employee edit: a changed joining date outside the range is refused at the field (PATCH profile.joiningDate)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/employees');
  await expectScreenReady(page);
  await page.getByRole('row', { name: /^Open / }).first().click();
  await expect(page.getByTestId('p7-emp-profile')).toBeVisible();
  await page.getByTestId('p7-emp-edit').click();
  const form = page.getByTestId('p7-emp-form');
  const joining = page.getByTestId('p7-emp-joining');
  await joining.fill('2250-01-01');
  await page.getByTestId('p7-emp-reason').fill('E2E change');
  await page.getByTestId('p7-emp-save').click();
  await expectFieldError(joining, AT_FIELD);
  await expect(joining).toHaveValue('2250-01-01');
  await expect(form).toBeVisible();
});

test('replanning: the period of absence outside the range is refused at From', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/exceptions/replanning');
  await expectScreenReady(page);
  await page.getByTestId('p8-replan-new').click();
  const dialog = page.getByRole('dialog');
  const user = dialog.getByTestId('p8-replan-user');
  await expect(user.locator('option')).not.toHaveCount(1);
  await user.selectOption({ index: 1 });
  await dialog.getByTestId('p8-replan-from').fill('2300-01-05');
  await dialog.getByTestId('p8-replan-to').fill('2300-01-06');
  await withReason(dialog);
  await dialog.getByTestId('reason-confirm').click();
  await expectFieldError(dialog.getByTestId('p8-replan-from'), AT_FIELD);
  await expectFieldError(dialog.getByTestId('p8-replan-to'), AT_FIELD);
  await expect(dialog.getByTestId('p8-replan-from')).toHaveValue('2300-01-05');
});

async function expectAddressState(page: Page, param: string, value: string) {
  const state = page.getByTestId('address-date-state');
  await expect(state).toBeVisible();
  await expect(state).toContainText(`The address asks for ${value}. Use a year from 1900 to 2199`);
  await expect(page.getByTestId('error-state')).toHaveCount(0);
  expect(await axeScan(page)).toEqual([]);
  await state.getByTestId('address-date-clear').click();
  await expect(page.getByTestId('address-date-state')).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has(param)).toBe(false);
}

test('a date of the address outside the range: a clear state, and the screen without it', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/visits?date=2300-01-01');
  await expectScreenReady(page);
  await expectAddressState(page, 'date', '2300-01-01');
  await expect(page.getByRole('table')).toBeVisible();

  await page.goto('/org/audit?from=1850-01-01&action=user');
  await expectScreenReady(page);
  await expectAddressState(page, 'from', '1850-01-01');
  // Only the date goes; the other filter stays.
  expect(new URL(page.url()).searchParams.get('action')).toBe('user');

  await page.goto(`/org/attendance?tab=register&date=2300-03-10`);
  await expectScreenReady(page);
  await expectAddressState(page, 'date', '2300-03-10');
  expect(errors().filter((e) => !/400/.test(e))).toEqual([]);
});

for (const [url, param, value] of [
  ['/sa/audit?from=2300-01-01', 'from', '2300-01-01'],
  ['/sa/usage?asOf=1850-06-30', 'asOf', '1850-06-30'],
  ['/sa?from=2300-01-01', 'from', '2300-01-01'],
] as const)
  test(`Super Admin ${url}: the same clear state`, async ({ page }) => {
    await page.goto(url);
    await expectScreenReady(page);
    await expectAddressState(page, param, value);
  });

test('daily publish with a far date in the address: the same clear state', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans/daily?date=2300-01-05');
  await expectScreenReady(page);
  await expectAddressState(page, 'date', '2300-01-05');
});

test('import: a joining date outside the range reads in words (DATE_OUT_OF_RANGE)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/imports');
  await expectScreenReady(page);
  const csv = 'employee_code,name,mobile,roles,joining_date\nE2E101,Year Row,9833300011,FIELD_EMPLOYEE,26/01/2300\nE2E102,Bad Date,9833300012,FIELD_EMPLOYEE,31/02/2026\n';
  await page.getByTestId('p7-import-file').setInputFiles({ name: 'years.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('p7-import-upload').click();
  const job = page.getByTestId('p7-import-job');
  await expect(job).toHaveAttribute('data-status', 'PREVIEW_READY');
  await expect(job).toContainText('Check the year of this date: use a year from 1900 to 2199.');
  await expect(job).not.toContainText('Use a year from');
  expect(await axeScan(page)).toEqual([]);
});
