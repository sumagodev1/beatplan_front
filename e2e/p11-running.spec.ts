/**
 * beatplan_back P11-K81: too many cards, calendars, maps or reports at once → 429 TOO_MANY_RUNNING. The web asks once more
 * after the wait the server names, then says it calmly with a button; pressing it loads the page. Refusals are not
 * counted here: the development server mounts a page twice (StrictMode), so a page may ask twice.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, expectScreenReady } from './helpers';

const MINE = 'You have several figures being calculated at the same time. Try again in a moment.';
type Bp = { mockTooManyRunning(m: string, p: string, n: number): void; };
/** The next `times` requests are refused (0 = no more); without a reload, which would forget it. */
const refuse = (page: Page, method: string, path: string, times: number) =>
  page.evaluate(([m, p, n]) => (window as unknown as { __bp: Bp }).__bp.mockTooManyRunning(m, p, n), [method, path, times] as const);
/** Below 1024 px the menu is in a drawer. */
const openFromMenu = async (page: Page, href: string) => {
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page.locator(`nav a[href="${href}"]`).filter({ visible: true }).first().click();
};

const PAGES = [
  { name: 'calendar', link: '/org/calendar', method: 'GET', path: '/insights/calendar', ready: 'cal-grid' },
  { name: 'map', link: '/org/map', method: 'GET', path: '/insights/map', ready: 'map-list' },
] as const;

for (const x of PAGES) {
  test(`${x.name}: one refusal passes by itself; while the server refuses it is said, with Try again`, async ({ page }) => {
    await actAs(page, 'ORG');
    for (const times of [1, 99]) {
      await page.goto('/org/notifications');
      await expectScreenReady(page);
      await refuse(page, x.method, x.path, times);
      await openFromMenu(page, x.link);
      if (times > 1) {
        await expect(page.getByText(MINE)).toBeVisible({ timeout: 15_000 });
        await refuse(page, x.method, x.path, 0);
        await page.getByRole('button', { name: 'Try again' }).first().click();
      }
      await expect(page.getByTestId(x.ready)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(MINE)).toHaveCount(0);
    }
  });
}

test('report: while the server refuses it says so; Try again shows the lines', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/reports');
  await expectScreenReady(page);
  const link = page.locator('a[href*="/org/reports/view/RPT-01"]').first();
  await expect(link).toBeVisible();
  await refuse(page, 'POST', '/reports/RPT-01/run', 99);
  await link.click();
  const again = page.getByRole('button', { name: 'Try again' }).first();
  await expect(again).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('main')).not.toContainText(/429|RATE_LIMITED|TOO_MANY/);
  await refuse(page, 'POST', '/reports/RPT-01/run', 0);
  await again.click();
  await expect(again).toHaveCount(0);
  await expect(page.locator('main table, main [role=table], main [role=grid]').first()).toBeVisible({ timeout: 15_000 });
});
