/**
 * Phase 7 organization setup and people (PHASE7_CONTRACT §7a OA-03/04/05/09/18/24, shapes §11.1) against the
 * in-browser mock: settings (localisation, planning), calendars (shift, weekly offs, holiday), employees (create with
 * an automatic Employee ID, transfer wizard), teams, the import centre (template → upload → preview → partial commit),
 * territory map (typed boundary, geofence). axe (wcag22aa) on every screen.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, orgToday, trackErrors } from './helpers';

const reason = async (page: Page, name: RegExp, text = 'E2E change') => {
  const dlg = page.getByRole('dialog', { name });
  await dlg.getByLabel(/^Reason/).fill(text);
  return dlg;
};

test('settings: localisation and planning save with a reason; calendars page edits shifts, weekly offs and holidays', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/settings?tab=localization');
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-localisation')).toBeVisible();
  await expect(page.getByTestId('p7-loc-timezone')).toHaveValue('Asia/Kolkata');
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-loc-distance').selectOption('MI');
  await page.getByTestId('p7-localisation-save').click();
  const dlg = await reason(page, /Save organization settings/);
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg).toBeHidden();
  await dismissToasts(page);
  await page.reload();
  await expect(page.getByTestId('p7-loc-distance')).toHaveValue('MI');

  await page.goto('/org/settings?tab=planning');
  await expect(page.getByTestId('p7-planning')).toBeVisible();
  await page.getByTestId('p7-plan-sameday').selectOption('BLOCKED');
  await page.getByTestId('p7-planning-save').click();
  await (await reason(page, /Save organization settings/)).getByRole('button', { name: 'Save' }).click();
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);

  await page.goto('/org/settings/calendars');
  await expectScreenReady(page);
  const general = page.getByTestId('p7-cal-GENERAL');
  await expect(general).toContainText('09:30–18:30');
  await page.getByTestId('p7-cal-GENERAL-offs').click();
  const offs = page.getByTestId('p7-offs-dialog');
  await offs.getByLabel('Saturday', { exact: true }).check();
  await page.getByTestId('p7-offs-6-weeks').selectOption('2,4');
  await (await reason(page, /Weekly offs of General/)).getByRole('button', { name: 'Save' }).click();
  await expect(general).toContainText('Saturday (weeks 2, 4)');
  await dismissToasts(page);
  await page.getByTestId('p7-hol-add').click();
  await page.getByTestId('p7-hol-date').fill(`${(await orgToday(page)).slice(0, 4)}-12-24`);
  await page.getByTestId('p7-hol-name').fill('Christmas Eve');
  await page.getByTestId('p7-hol-type').selectOption('COMPANY');
  await (await reason(page, /Add holiday/)).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('p7-holidays')).toContainText('Christmas Eve');
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});

test('employees: create with an automatic Employee ID, open the detail, transfer wizard previews dependents', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/employees');
  await expectScreenReady(page);
  await expect(page.getByRole('table')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-emp-add').click();
  const form = page.getByTestId('p7-emp-form');
  await page.getByTestId('p7-emp-name').fill('Kiran E2E');
  await page.getByTestId('p7-emp-mobile').fill('9812345670');
  await page.getByTestId('p7-emp-dept').selectOption('SALES');
  await form.getByRole('button', { name: 'Choose roles' }).click();
  await form.getByRole('listbox').getByRole('option', { name: 'Sales Executive' }).click();
  await page.getByTestId('p7-emp-name').click();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-emp-save').click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Kiran E2E', level: 1 })).toBeVisible();
  await expect(page.getByTestId('p7-emp-profile')).toContainText(/EMP\d{4}/);
  await expect(page.getByTestId('p7-emp-calendar-current')).toContainText('General (organization default)');
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);

  await page.getByRole('tab', { name: /Territories/ }).click();
  await expect(page.getByTestId('p7-emp-territories')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByTestId('p7-emp-history')).toBeVisible();

  await page.getByTestId('p7-emp-transfer').click();
  const wiz = page.getByTestId('p7-life-transfer');
  await expect(wiz).toBeVisible();
  // §11.3: where → the work they hold (per group KEEP / REASSIGN / UNASSIGN) → reason, check (preview), commit.
  await page.getByTestId('p7-life-preview').click();
  await expect(wiz.getByTestId('p7-life-groups')).toBeVisible();
  await expect(wiz.getByTestId('p7-life-group-customers')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-life-next').click();
  await page.getByTestId('p7-life-check').click();
  await expect(wiz.getByText('Required')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.keyboard.press('Escape');
  expect(errors()).toEqual([]);
});

test('teams and the import centre: template, upload with an error row, partial import, history', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/teams');
  await expectScreenReady(page);
  await page.getByTestId('p7-team-add').click();
  await page.getByTestId('p7-team-code').fill('NORTH');
  await page.getByTestId('p7-team-name').fill('North squad');
  await (await reason(page, /Add team/)).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('p7-team-panel')).toContainText('North squad');
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);

  await page.goto('/org/imports');
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-import-columns')).toContainText('Name *');
  expect(await axeScan(page)).toEqual([]);
  const csv = 'employee_code,name,mobile,roles\nE2E001,Import Person,9833300001,FIELD_EMPLOYEE\nE2E002,Bad Mobile,123,FIELD_EMPLOYEE\n';
  await page.getByTestId('p7-import-file').setInputFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.getByTestId('p7-import-upload').click();
  const job = page.getByTestId('p7-import-job');
  await expect(job).toHaveAttribute('data-status', 'PREVIEW_READY');
  await expect(page.getByTestId('p7-import-counts')).toContainText('2 rows: 1 ready, 1 with errors.');
  await expect(job).toContainText('A 10-digit mobile number');
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-import-commit').click();
  await expect(job).toHaveAttribute('data-status', 'DONE');
  await expect(page.getByTestId('p7-import-counts')).toContainText('1 new');
  await dismissToasts(page);
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByTestId('p7-import-history')).toContainText('people.csv');
  expect(errors()).toEqual([]);
});

test('territory map: typed boundary is validated and saved; a circle geofence is added', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/territories/map');
  await expectScreenReady(page);
  const nodes = page.getByTestId('p7-map-nodes');
  await nodes.getByRole('button').first().click();
  await expect(page.getByTestId('p7-map-node')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-map-type').click();
  await page.getByTestId('p7-map-coords').fill('18.50, 73.80\n18.50, 73.90\n18.60, 73.90\n18.60, 73.80');
  await page.getByTestId('p7-map-coords-use').click();
  await expect(page.getByTestId('p7-map-draft')).toContainText('4 points');
  // UI review M3: the server checks the shape (dry run) and the located customers left outside are counted first.
  await page.getByTestId('p7-map-save').click();
  await expect(page.getByTestId('p7-map-check')).toContainText('The server accepts this shape.');
  await page.getByTestId('p7-map-check-continue').click();
  await (await reason(page, /Save the boundary of/)).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('p7-map-draft')).toBeHidden();
  await dismissToasts(page);
  await expect(page.getByTestId('p7-map-vertices')).toContainText('4 points');

  await page.getByTestId('p7-map-type').click();
  await page.getByTestId('p7-map-coords').fill('18.50, 73.80\n18.60, 73.90\n18.50, 73.90\n18.60, 73.80');
  await page.getByTestId('p7-map-coords-use').click();
  await expect(page.getByTestId('p7-map-issues')).toBeVisible();
  await expect(page.getByTestId('p7-map-save')).toBeDisabled();

  await page.getByTestId('p7-fence-add').click();
  await page.getByTestId('p7-fence-code').fill('DEPOT-1');
  await page.getByTestId('p7-fence-name').fill('Depot');
  await page.getByTestId('p7-fence-lat').fill('18.55');
  await page.getByTestId('p7-fence-lng').fill('73.85');
  await page.getByTestId('p7-fence-save').click();
  await (await reason(page, /Add circle geofence/)).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('p7-map-fences')).toContainText('Depot');
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});
