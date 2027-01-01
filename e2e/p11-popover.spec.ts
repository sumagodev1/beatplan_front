/**
 * Design review at the end of Phase 11, M1: a list that opens from a button is always inside the window, can be scrolled to
 * its last line, and takes the keyboard in and gives it back. Without scrolling the page first.
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, expectScreenReady } from './helpers';

/** Every window of the review; 640x400 is 1280x800 with text at 200 %. */
const WINDOWS = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 768, height: 1024 },
  { width: 375, height: 812 },
  { width: 640, height: 400 },
];
const inWindow = async (page: Page, panel: Locator) => {
  const size = page.viewportSize()!;
  const b = (await panel.boundingBox())!;
  expect.soft(b.x).toBeGreaterThanOrEqual(0);
  expect.soft(b.y).toBeGreaterThanOrEqual(0);
  expect.soft(b.x + b.width).toBeLessThanOrEqual(size.width);
  expect.soft(b.y + b.height).toBeLessThanOrEqual(size.height);
  expect(b.height).toBeGreaterThan(120);
};
const panelOf = (inside: Locator) => inside.locator('xpath=ancestor-or-self::div[contains(@class,"fixed")][1]');

// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, info) => test.skip(info.project.name !== 'desktop', 'sets its own window sizes'));

for (const report of ['RPT-01', 'RPT-07']) {
  test(`columns of ${report}: inside the window at every size, one tick box per line, the last one can be reached`, async ({ page }) => {
    await actAs(page, 'ORG');
    for (const size of WINDOWS) {
      await page.setViewportSize(size);
      await page.goto(`/org/reports/view/${report}`);
      await expectScreenReady(page);
      const button = page.getByTestId('report-columns');
      await button.click();
      const boxes = page.getByRole('group', { name: 'Columns to show' }).getByRole('checkbox');
      await expect(boxes.first()).toBeVisible();
      await inWindow(page, panelOf(boxes.first()));
      await expect(boxes.first()).toBeFocused();
      const tops = await boxes.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      expect(new Set(tops).size, 'one tick box per line').toBe(tops.length);
      await boxes.last().scrollIntoViewIfNeeded();
      await expect(boxes.last()).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(boxes).toHaveCount(0);
      await expect(button).toBeFocused();
    }
  });
}

test('columns back to the default ones: the keyboard stays in the list', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/reports/view/RPT-01');
  await expectScreenReady(page);
  await page.getByTestId('report-columns').click();
  const boxes = page.getByRole('group', { name: 'Columns to show' }).getByRole('checkbox');
  await boxes.last().press('Space');
  await page.getByTestId('report-columns-default').press('Enter');
  await expect(page.getByTestId('report-columns-default')).toHaveCount(0);
  await expect(boxes.first()).toBeFocused();
});

test('bell: from the button into the notifications that load later, by Tab', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org');
  await expectScreenReady(page);
  await page.getByTestId('p9-bell').press('Enter');
  const inbox = page.getByTestId('p9-inbox');
  await expect(inbox).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(inbox.locator(':focus')).toHaveCount(1);
});

test('guide list: inside the window, the keyboard goes in and comes back', async ({ page }) => {
  await actAs(page, 'ORG');
  for (const size of WINDOWS) {
    await page.setViewportSize(size);
    await page.goto('/org/reports');
    await expectScreenReady(page);
    const button = page.getByTestId('guide-button');
    await button.click();
    const first = page.getByTestId('guide-panel').getByRole('button').first();
    await inWindow(page, panelOf(first));
    await expect(first).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  }
});

test('values of a builder filter: inside the window, also after they have loaded', async ({ page }) => {
  await actAs(page, 'ORG');
  for (const size of WINDOWS) {
    await page.setViewportSize(size);
    await page.goto('/org/reports/builder');
    await expectScreenReady(page);
    await page.getByTestId('builder-data').selectOption('customer');
    await page.getByTestId('builder-add-filter').click();
    const filter = page.getByRole('group', { name: 'Filter 1' });
    await filter.getByRole('combobox', { name: 'Filter 1: field' }).selectOption('name');
    await filter.getByRole('combobox', { name: 'Filter 1: comparison' }).selectOption('in');
    const button = filter.getByRole('button', { name: /^Filter 1: value/ });
    await button.click();
    const panel = panelOf(page.getByTestId('builder-lookup'));
    await expect(panel.getByRole('checkbox').first()).toBeVisible();
    await inWindow(page, panel);
    await expect(panel.getByRole('textbox')).toBeFocused();
    const last = panel.getByRole('checkbox').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  }
});
