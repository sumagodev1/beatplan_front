/**
 * Phase 7 UI review fixes — customers, Customer 360, verification and duplicate queues (PHASE7_UI_REVIEW H3, M1, M2,
 * M7, M8, M9, M13, M20) against the in-browser mock: the import button opens the import centre on the customer kind,
 * export shows progress and downloads, server sort lives in the URL, the form only shows "every N days" for a custom
 * frequency (master metadata), the map sets the location, a dirty form asks before closing, the 360 deactivation
 * needs a reason (field error), the duplicate compare drawer deactivates the chosen record after the impact preview,
 * and the verification queue approves several customers at once. axe (wcag22aa) on the new surfaces.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

const openList = async (page: Page, query = '') => {
  await page.goto(`/org/customers${query}`);
  await expectScreenReady(page);
  await expect(page.getByRole('table')).toBeVisible();
};

test('customers list: import kind in the URL, export progress, server sort, more filters', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await openList(page);

  // L6: secondary filters sit behind "More filters" with an active count.
  await expect(page.getByTestId('p7-cust-more')).toBeHidden();
  await page.getByTestId('p7-cust-more-toggle').click();
  await expect(page.getByTestId('p7-cust-more')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);

  // M9 / Phase 11 §6.9: export opens the dialog; a list up to the server's limit downloads at once.
  await page.getByTestId('p7-cust-export').click();
  await expect(page.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'direct');
  const download = page.waitForEvent('download');
  await page.getByTestId('list-export-start').click();
  expect((await download).suggestedFilename()).toMatch(/customers.*\.csv$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dismissToasts(page);

  // M8: header sort is the server's and lives in the URL (code: desktop only, the column is hidden on tablets).
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    await page.getByRole('columnheader', { name: /Code/ }).getByRole('button').click();
    await expect(page).toHaveURL(/[?&]sort=code/);
    await expect(page.getByRole('columnheader', { name: /Code/ })).toHaveAttribute('aria-sort', 'ascending');
    await page.getByRole('columnheader', { name: /Name/ }).getByRole('button').click();
    await expect(page).not.toHaveURL(/[?&]sort=/);
  }

  // H3: the import button opens the import centre on the customer kind.
  await page.getByTestId('p7-cust-import').click();
  await expect(page).toHaveURL(/\/org\/imports\?kind=CUSTOMER/);
  expect(errors()).toEqual([]);
});

test('customer form: custom frequency, map pick, first error focus, dirty close asks first', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await openList(page);
  await page.getByTestId('p7-cust-add').click();
  const form = page.getByTestId('p7-cust-form');
  await expect(form).toBeVisible();

  // M13: "every N days" only for a frequency whose master value is marked custom.
  await expect(page.getByTestId('p7-cust-every-days')).toHaveCount(0);
  await page.getByTestId('p7-cust-frequency').selectOption('CUSTOM');
  await expect(page.getByTestId('p7-cust-every-days')).toBeVisible();
  await page.getByTestId('p7-cust-frequency').selectOption('WEEKLY');
  await expect(page.getByTestId('p7-cust-every-days')).toHaveCount(0);

  // M13: a click on the map sets the location.
  await expect(page.getByTestId('p7-cust-lat')).toHaveValue('');
  await page.getByTestId('p7-cust-map').locator('svg.touch-none').click({ position: { x: 120, y: 90 } });
  await expect(page.getByTestId('p7-cust-lat')).not.toHaveValue('');
  await expect(page.getByTestId('p7-cust-lng')).not.toHaveValue('');
  await page.getByTestId('p7-cust-clear-location').click();
  await expect(page.getByTestId('p7-cust-lat')).toHaveValue('');

  // M13: saving with a missing name focuses the first invalid field.
  await page.getByTestId('p7-cust-save').click();
  await expect(page.getByTestId('p7-cust-form-errors')).toBeVisible();
  await expect(page.getByTestId('p7-cust-name')).toBeFocused();
  expect(await axeScan(page)).toEqual([]);

  // M7: closing with typed data asks first.
  await page.getByTestId('p7-cust-name').fill('Half typed');
  await page.getByTestId('p7-cust-cancel').click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Discard the changes?' }));
  await expect(ask).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(form).toBeVisible();
  await expect(page.getByTestId('p7-cust-name')).toHaveValue('Half typed');
  await page.getByTestId('p7-cust-cancel').click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await expect(form).toBeHidden();
  expect(errors()).toEqual([]);
});

test('customer 360: deactivation without a reason shows a field error', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await openList(page, '?status=ACTIVE');
  await page.getByRole('table').getByRole('row').nth(1).click();
  await expect(page.getByTestId('p7-c360-overview')).toBeVisible();
  await page.getByTestId('p7-c360-deactivate').click();
  await expect(page.getByTestId('p7-c360-deact-impact')).toBeVisible();
  await page.getByTestId('p7-c360-deact-impact-confirm').click();
  await expect(page.getByTestId('p7-c360-deact-impact')).toContainText('Enter a reason.');
  await expect(page.getByTestId('p7-c360-deact-reason')).toBeFocused();
  expect(await axeScan(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('p7-c360-deact-impact')).toBeHidden();
  // H2: links inside text runs are underlined.
  const beatLinks = page.getByTestId('p7-c360-overview').locator('a[href^="/org/beats/"]');
  if (await beatLinks.count()) await expect(beatLinks.first()).toHaveCSS('text-decoration-line', 'underline');
  expect(errors()).toEqual([]);
});

test('duplicate review: compare both records, deactivate the chosen one after the impact preview', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  const phone = `98${String(Date.now()).slice(-8)}`;
  // An original and a suspected duplicate saved anyway with a master reason.
  for (const name of ['Compare Original Mart', 'Compare Copy Mart']) {
    await openList(page);
    await page.getByTestId('p7-cust-add').click();
    await page.getByTestId('p7-cust-name').fill(name);
    await page.getByTestId('p7-cust-phone').fill(phone);
    await page.getByTestId('p7-cust-save').click();
    if (name === 'Compare Copy Mart') {
      const dup = page.getByTestId('p7-dup-dialog');
      // M15: the candidate shows its details (address / territory / assignee) once loaded.
      await expect(dup.getByTestId('p7-dup-candidate')).toContainText('Compare Original Mart');
      const reasonSelect = page.getByTestId('p7-dup-reason');
      const first = await reasonSelect.locator('option').nth(1).getAttribute('value');
      await reasonSelect.selectOption(first!);
      if (first === 'OTHER') await page.getByTestId('p7-dup-remark').fill('Second outlet');
      await page.getByTestId('p7-dup-create').click();
    }
    await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    await dismissToasts(page);
  }

  await page.goto('/org/customers/duplicates');
  await expectScreenReady(page);
  const row = page.getByTestId('p7-dup-queue').getByRole('row', { name: /Compare Copy Mart/ });
  await row.getByTestId('p7-dup-compare-open').click();
  const drawer = page.getByTestId('p7-dup-compare');
  await expect(drawer.getByTestId('p7-dup-compare-new')).toContainText('Compare Copy Mart');
  await expect(drawer.getByTestId('p7-dup-compare-existing')).toContainText('Compare Original Mart');
  await expect(drawer.getByTestId('p7-dup-compare-existing')).toContainText(phone);
  expect(await axeScan(page)).toEqual([]);

  // Deactivate the original (the reviewer chooses which one stays): impact preview, then a reason.
  await drawer.getByTestId('p7-dup-compare-existing-deactivate').click();
  const impact = page.getByTestId('p7-dup-deact-impact');
  await expect(impact).toBeVisible();
  await expect(impact).toContainText(/visit/i);
  await page.getByTestId('p7-dup-deact-impact-confirm').click();
  await expect(impact).toContainText('Enter a reason.');
  await page.getByTestId('p7-dup-deact-reason').fill('Kept the newer record');
  await page.getByTestId('p7-dup-deact-impact-confirm').click();
  await expect(impact).toBeHidden();
  await expect(page.getByTestId('p7-dup-queue').getByRole('row', { name: /Compare Copy Mart/ })).toHaveCount(0);
  await dismissToasts(page);

  await openList(page, `?q=${encodeURIComponent('Compare Original Mart')}`);
  await page.getByRole('row', { name: /Compare Original Mart/ }).click();
  await expect(page.getByTestId('p7-c360-activate')).toBeVisible();
  expect(errors()).toEqual([]);
});

test('verification queue: summary, filters, approve several at once', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/customers/verification');
  await expectScreenReady(page);
  const queue = page.getByTestId('p7-ver-queue');
  await expect(queue).toBeVisible();
  const before = await queue.getByTestId('p7-ver-open').count();
  test.skip(before < 2, 'needs two pending customers in the sample data');
  const names = await queue.locator('tbody tr a[href^="/org/customers/"]').evaluateAll((as) => as.slice(0, 2).map((a) => a.textContent ?? ''));
  const boxes = queue.locator('tbody').getByRole('checkbox');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.getByTestId('p7-ver-bulk-approve').click();
  await expect(page.getByTestId('p7-ver-bulk')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-ver-bulk-confirm').click();
  await expect(page.getByTestId('p7-ver-bulk')).toBeHidden();
  await expect(page.getByText('2 verified.')).toBeVisible();
  await dismissToasts(page);
  for (const n of names) await expect(page.getByTestId('p7-ver-queue').getByRole('link', { name: n, exact: true })).toHaveCount(0);
  expect(errors()).toEqual([]);
});
