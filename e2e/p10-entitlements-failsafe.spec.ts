/**
 * Module gating fails safe (review): when GET /admin/entitlements cannot be read (an answer that does not pass the
 * schema), no module is shown as on. Without a last good answer the module pages are closed and say why, with a
 * retry (the built-in menu hides them; the server's menu is filtered by the server); with one, the last good modules stay. /org/subscription shows a clear error.
 * The in-browser mock answers malformed through `__bp.mockFault`. Desktop and tablet; axe (wcag22aa).
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, expectScreenReady, trackErrors } from './helpers';

const BAD = { nonsense: true, modules: 'everything' };
const fault = (page: Page, body: unknown) =>
  page.evaluate(([b]) => (window as unknown as { __bp: { mockFault(p: string, b: unknown): void } }).__bp.mockFault('/admin/entitlements', b), [body] as const);
async function sidebar(page: Page) {
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  return page.getByRole('navigation', { name: /navigation/ }).first();
}
/** Errors the malformed answer itself writes to the console (expected here) are left out. */
const unexpected = (errors: string[]) => errors.filter((e) => !/entitlements|schema|Invalid|validation|422|response/i.test(e));

test.describe('entitlements fail safe', () => {
  test('first answer malformed: module pages are closed and say why, retry recovers', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await fault(page, BAD);
    await page.goto('/org/beat-plans');
    await expect(page.getByTestId('entitlements-unreadable')).toBeVisible();
    await expect(page.getByTestId('module-not-enabled')).toHaveCount(0);
    expect(await axeScan(page)).toEqual([]);

    await page.goto('/org/users');
    await expectScreenReady(page);
    await expect(page.getByTestId('entitlements-banner')).toContainText('cannot be opened until it can be read');
    expect(await axeScan(page)).toEqual([]);
    // The menu is the server's (the server filters modules itself); following a module entry still meets the gate.
    const nav = await sidebar(page);
    await nav.locator('a[href="/org/beat-plans"]').click();
    await expect(page.getByTestId('entitlements-unreadable')).toBeVisible();

    await page.goto('/org/subscription');
    await expect(page.getByTestId('error-state')).toBeVisible();
    await expect(page.getByTestId('org-total-users')).toHaveCount(0);

    // the answer is readable again → retry shows the modules
    await fault(page, null);
    await page.getByTestId('entitlements-retry').click();
    await expect(page.getByTestId('entitlements-banner')).toHaveCount(0);
    await page.goto('/org/beat-plans');
    await expectScreenReady(page);
    await expect(page.getByTestId('entitlements-unreadable')).toHaveCount(0);
    expect(unexpected(errors())).toEqual([]);
  });

  test('a malformed answer after a good one keeps the last good modules', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.goto('/org');
    await expectScreenReady(page);
    let nav = await sidebar(page);
    await expect(nav.locator('a[href="/org/beat-plans"]')).toHaveCount(1);
    await fault(page, BAD);
    // a section change reads the entitlements again (client-side navigation keeps the last good answer in memory)
    await nav.locator('a[href="/org/beat-plans"]').click();
    await expectScreenReady(page);
    await expect(page.getByTestId('entitlements-banner')).toContainText('last time it was read');
    await expect(page.getByTestId('entitlements-unreadable')).toHaveCount(0);
    nav = await sidebar(page);
    await expect(nav.locator('a[href="/org/beat-plans"]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    expect(await axeScan(page)).toEqual([]);
    expect(unexpected(errors())).toEqual([]);
  });
});
