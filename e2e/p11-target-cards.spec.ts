/** Phase 11 §3.3 (P11-B217): the cards of targets on the dashboard, and their settings, from a phone to a desktop. */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, expectScreenReady, reviewShot, trackErrors } from './helpers';

/** What sticks out on the right, once the page has settled at its new width. */
const sticksOut = (page: Page) =>
  page.evaluate(() => (document.documentElement.scrollWidth <= window.innerWidth ? [] : Array.from(document.querySelectorAll('main *')).filter((x) => x.getBoundingClientRect().right > window.innerWidth + 1).map((x) => `${x.tagName} ${x.className} in ${x.closest('[data-widget]')?.getAttribute('data-widget')}`).slice(0, 6)));
const noSidewaysScroll = (page: Page) => expect.poll(() => sticksOut(page)).toEqual([]);

// words only for screen readers are placed absolutely: without a place of its own, the scrolling part let them lengthen the window
for (const [portal, home] of [['ORG', '/org'], ['MANAGER', '/mgr'], ['EMPLOYEE', '/me']] as const)
  for (const size of [{ width: 1280, height: 900 }, { width: 375, height: 812 }])
    test(`${portal} at ${size.width}: the page ends with its last card, the window itself does not scroll`, async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'sets its own window size');
      await page.setViewportSize(size);
      await actAs(page, portal);
      await page.goto(home);
      await expectScreenReady(page);
      await expect(page.locator('[data-widget]').last()).toBeAttached();
      // the manager of the sample data has no target of their own unit, so their card has no such words
      if (portal === 'ORG') await expect(page.locator('[data-widget="target_achievement"] .sr-only').first()).toBeAttached();
      expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(0);
      const box = (await page.locator('#main').boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, 500);
      await expect
        .poll(async () => {
          await page.mouse.wheel(0, 2000);
          return page.locator('#main').evaluate((m) => m.scrollHeight - m.clientHeight - m.scrollTop);
        })
        .toBeLessThanOrEqual(1);
      await page.mouse.wheel(0, 2000);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(page.locator('[data-widget]').last()).toBeInViewport();
    });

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
