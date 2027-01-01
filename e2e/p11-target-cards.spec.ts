/** Phase 11 §3.3 (P11-B217): the cards of targets on the dashboard, and their settings, from a phone to a desktop. */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, expectScreenReady, reviewShot, trackErrors } from './helpers';

/** What sticks out on the right, once the page has settled at its new width. */
const sticksOut = (page: Page) =>
  page.evaluate(() => (document.documentElement.scrollWidth <= window.innerWidth ? [] : Array.from(document.querySelectorAll('main *')).filter((x) => x.getBoundingClientRect().right > window.innerWidth + 1).map((x) => `${x.tagName} ${x.className} in ${x.closest('[data-widget]')?.getAttribute('data-widget')}`).slice(0, 6)));
const noSidewaysScroll = (page: Page) => expect.poll(() => sticksOut(page)).toEqual([]);

test('both cards: values in words and a table, settings of a card, small and large, axe-clean', async ({ page }, info) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  // the trend is added in the settings, small, for one type and twelve months
  await page.goto('/org/settings/dashboards');
  await page.getByTestId('dash-templates').getByRole('button').first().click();
  await page.getByTestId('dash-add').selectOption('target_trend');
  await expect(page.getByLabel(/^Type of target/).last()).toBeVisible();
  await noSidewaysScroll(page);
  expect(await axeScan(page)).toEqual([]);
  await reviewShot(page, info, 'p11-target-card-settings');
  await page.getByTestId('dash-save').click();
  await page.getByRole('dialog').getByLabel(/^Reason/).fill('Targets for everybody');
  await page.getByTestId('reason-confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto('/org');
  await expectScreenReady(page);
  const targets = page.locator('[data-widget="target_achievement"]');
  await expect(targets.getByTestId('target-card-head')).toBeVisible();
  await expect(targets.getByTestId('target-SALES')).toContainText('Target');
  const trend = page.locator('[data-widget="target_trend"]');
  await expect(trend.getByTestId('target-card-head')).toBeVisible();
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await noSidewaysScroll(page);
  }
  expect(await axeScan(page)).toEqual([]);
  await targets.scrollIntoViewIfNeeded();
  await reviewShot(page, info, 'p11-target-achievement');
  await trend.scrollIntoViewIfNeeded();
  await reviewShot(page, info, 'p11-target-trend');
  expect(errors()).toEqual([]);
});
