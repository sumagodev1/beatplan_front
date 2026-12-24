import { expect, test, type Page } from './fixtures';
import { actAs, expectScreenReady } from './helpers';

/**
 * Dev server: a lazily loaded part of a screen (the hierarchy chart) whose code cannot be downloaded shows its own
 * message with a working "Try again"; what the person typed elsewhere on the page stays (nothing reloads by itself).
 * Whole screens and the entry on the production build: e2e/preview/chunk-load.spec.ts.
 */
const CHART = /\/src\/features\/hierarchy\/TreeChart\.tsx(\?|$)/;

const mark = (page: Page) => page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
const stillSamePage = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);

test('the hierarchy chart cannot be downloaded: message in its place, the search text stays, Try again loads it', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/hierarchy');
  await expectScreenReady(page);
  let n = 0;
  await page.route(CHART, (route) => (n++ === 0 ? route.abort('connectionreset') : route.continue()));
  const search = page.getByRole('combobox', { name: 'Find a node' });
  await search.fill('zz-unsaved');
  await mark(page);
  await page.keyboard.press('Escape');
  await page.getByRole('radio', { name: 'Chart' }).click();
  const message = page.locator('[data-chunk-error]');
  await expect(page.getByTestId('tree-chart')).toHaveCount(0);
  await expect(message.getByText('This part of the page could not be loaded')).toBeVisible();
  // Only the chart's place shows it: the page heading and the search box (with its text) are still there.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(search).toHaveValue('zz-unsaved');
  expect(await stillSamePage(page)).toBe(true);
  await message.getByRole('button', { name: 'Try again' }).click();
  await expect(message).toHaveCount(0);
  await expect(page.getByTestId('tree-chart')).toBeVisible();
  expect(n).toBe(2);
  await expect(search).toHaveValue('zz-unsaved');
  expect(await stillSamePage(page)).toBe(true);
});
