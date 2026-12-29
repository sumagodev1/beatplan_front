/**
 * Phase 11 W4 (§6.9, §13.B7b) in mock mode: a customer list above the server's direct limit starts a background export
 * from the export dialog (formats, filters, rows, monthly rows; PDF above its own row limit), my exports shows it waiting, being
 * created and ready, downloads it, and shows the other states (database busy, failed with a reason, cancelled) with
 * cancel and "Create it again"; on a phone the list has no sideways scroll and works by keyboard; axe-clean.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, SERIOUS } from './helpers';

type Bp = { __bp: { mockExportsConfig(p: { syncMaxRows?: number; pdfMaxRows?: number }): void; mockExport(id: string, patch: Record<string, unknown>): string | null } };
const setLatest = async (page: Page, patch: Record<string, unknown>) => {
  const id = await page.evaluate((p) => (window as unknown as Bp).__bp.mockExport('latest', p), patch);
  expect(id).not.toBeNull();
};

const startFromCustomers = async (page: Page) => {
  await page.goto('/org/customers');
  await page.getByTestId('p7-cust-export').click();
  await expect(page.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job');
};
const firstJob = (page: Page) => page.getByTestId('exports-list').getByRole('listitem').first();

test.beforeEach(async ({ page }) => {
  await actAs(page, 'ORG');
  // the sample organization has a few customers: a direct limit of 1 row sends the list to a background export
  // and a PDF limit of 1 row shows a format that cannot take the list
  await page.evaluate(() => (window as unknown as Bp).__bp.mockExportsConfig({ syncMaxRows: 1, pdfMaxRows: 1 }));
});

test('a large customer list becomes a background export that is created, said and downloaded, axe-clean', async ({ page }) => {
  await startFromCustomers(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('group', { name: 'Format' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: /PDF/ })).toBeDisabled();
  await expect(dialog).toContainText('Up to 1 row in this format');
  await expect(dialog.getByTestId('list-export-rows')).toContainText('rows will be exported');
  await expect(dialog.getByTestId('list-export-quota')).toContainText('Export rows this month');
  await expect(dialog).toContainText('The file has the same columns as the direct export.');
  expect((await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
  await dialog.getByRole('radio', { name: /Excel/ }).check();
  await dialog.getByTestId('list-export-start').click();
  await expect(dialog.getByTestId('list-export-started')).toBeVisible();
  await expect(dialog.getByText('Export started', { exact: true })).toBeFocused();
  await dialog.getByTestId('list-export-open-list').click();
  await expect(page).toHaveURL(/\/org\/reports\/exports$/);
  await dismissToasts(page);

  const job = firstJob(page);
  await expect(job).toContainText('Excel');
  await expect(job.getByTestId('export-stage')).toHaveText('Ready', { timeout: 20_000 });
  await expect(page.getByTestId('exports-said')).toContainText('is ready');
  await expect(job.getByTestId('export-until')).toBeVisible();
  const download = page.waitForEvent('download');
  await job.getByTestId('export-download').click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
  expect((await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
});

test('database busy, failed with its reason, cancel and "Create it again"', async ({ page }) => {
  await startFromCustomers(page);
  await page.getByTestId('list-export-start').click();
  await page.getByTestId('list-export-open-list').click();
  const job = firstJob(page);
  await expect(job).toBeVisible();

  await setLatest(page, { status: 'RUNNING', waiting: 'DATABASE_BUSY', hold: true });
  await page.reload();
  await expect(firstJob(page).getByTestId('export-stage')).toHaveText('Waiting: the database is busy');
  await expect(firstJob(page).getByTestId('export-busy')).toBeVisible();

  await firstJob(page).getByTestId('export-cancel').click();
  await expect(firstJob(page).getByTestId('export-stage')).toHaveText('Cancelled');
  await expect(firstJob(page).getByTestId('export-reason')).toHaveText('You cancelled it.');

  await firstJob(page).getByTestId('export-repeat').click();
  await expect(page.getByTestId('exports-list').getByRole('listitem')).toHaveCount(2);
  await setLatest(page, { status: 'FAILED', reason: 'TOO_MANY_SUBJECTS' });
  await page.reload();
  await expect(firstJob(page).getByTestId('export-stage')).toHaveText('Failed');
  await expect(firstJob(page).getByTestId('export-reason')).toContainText(/too many people and \w+ to check who may download it/);
  await expect(firstJob(page).getByTestId('export-repeat')).toBeVisible();
});

test('on a phone the list fits the screen and works by keyboard', async ({ page }) => {
  await startFromCustomers(page);
  await page.getByTestId('list-export-start').click();
  await page.getByTestId('list-export-open-list').click();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(firstJob(page).getByTestId('export-stage')).toHaveText('Ready', { timeout: 20_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await firstJob(page).getByTestId('export-download').focus();
  await expect(firstJob(page).getByTestId('export-download')).toBeFocused();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
});
