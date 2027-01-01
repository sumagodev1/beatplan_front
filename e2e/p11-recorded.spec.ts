/**
 * Phase 11: what the in-browser mock never shows by itself. The reports from RPT-08 on are answered here with what the
 * real server answered in its own tests (src/features/insights/recorded, beatplan_back c884a66), so places and people
 * as rows, charts and the rows behind a row are drawn once in a browser; and a shared view of which parts are left out.
 * No request goes to a real server.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, expectScreenReady, reviewShot, SERIOUS, trackErrors } from './helpers';

const clean = async (page: Page) => expect((await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
type Bp = { recordedAnswers(on?: boolean): void; sharedView(name: string, query: Record<string, unknown>, closed: string[]): string };

const CHARTS = ['RPT-08', 'RPT-11', 'RPT-12', 'RPT-13', 'RPT-15', 'RPT-18', 'RPT-22', 'RPT-24'];
for (const code of ['RPT-08', 'RPT-09', 'RPT-10', 'RPT-11', 'RPT-12', 'RPT-13', 'RPT-14', 'RPT-15', 'RPT-16', 'RPT-17', 'RPT-18', 'RPT-21', 'RPT-22', 'RPT-23', 'RPT-24']) {
  test(`${code} with recorded answers of the server`, async ({ page }, info) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.recordedAnswers());
    await page.goto(`/org/reports/view/${code}`);
    await expect(page.getByTestId('report-table').getByRole('row').nth(1)).toBeVisible();
    await expectScreenReady(page);
    expect(await page.getByTestId('report-table').textContent()).not.toMatch(/undefined|NaN|\[object/);
    // the employee filter of the server 701ad46 (P11-B214)
    if (['RPT-14', 'RPT-21', 'RPT-23'].includes(code)) await expect(page.getByLabel('Employee', { exact: true }).first()).toBeVisible();
    if (CHARTS.includes(code)) await expect(page.getByRole('group', { name: 'Show as' })).toBeVisible();
    await noSidewaysScroll(page);
    await reviewShot(page, info, `p11-recorded-${code}`);
    await clean(page);
    expect(errors()).toEqual([]);
  });
}

test('the rows behind a row: opened by keyboard, their file names the row, and back to the groups', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.recordedAnswers());
  await page.goto('/org/reports/view/RPT-13');
  const table = page.getByTestId('report-table');
  const first = table.getByRole('row', { name: /^Show the rows of / }).first();
  const name = (await first.getAttribute('aria-label'))!.replace('Show the rows of ', '');
  await first.focus();
  await first.press('Enter');
  await expect(page).toHaveURL(/group=/);
  await expect(page.getByRole('button', { name: 'Back to all rows' })).toBeVisible();
  await page.getByTestId('report-export').click();
  await expect(page.getByTestId('file-export-filters')).toContainText(name);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Back to all rows' }).click();
  await expect(page).not.toHaveURL(/group=/);
  await expect(table.getByRole('row', { name: `Show the rows of ${name}` })).toBeVisible();
});

test('somebody else’s view with parts left out: a new view instead of saving over it', async ({ page }, info) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  const id = await page.evaluate(() =>
    (window as unknown as { __bp: Bp }).__bp.sharedView('Phones by status', { dataset: 'customer', columns: [{ field: 'name' }, { field: 'phone' }, { field: 'status' }], filters: [], groupBy: [], aggregates: [], rollups: [], sort: [] }, ['phone']),
  );
  await page.goto(`/org/reports/saved/${id}`);
  await expect(page.getByTestId('builder-hidden-fields')).toContainText('Phone');
  await expect(page.getByRole('columnheader', { name: 'Phone' })).toHaveCount(0);
  await page.getByTestId('view-build').click();
  await expect(page.getByTestId('builder-withheld-note')).toBeVisible();
  await page.getByTestId('builder-add-column').selectOption('city');
  await expect(page.getByTestId('view-save-new')).toBeVisible();
  await expect(page.getByTestId('view-save-changes')).toHaveCount(0);
  await reviewShot(page, info, 'p11-view-withheld');
  await clean(page);
  await page.getByTestId('view-save-new').click();
  await page.getByTestId('view-name').fill('Mine with city');
  await page.getByTestId('view-save').click();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Mine with city');
  await expect(page.getByTestId('builder-withheld-note')).toHaveCount(0);
  expect(errors()).toEqual([]);
});
