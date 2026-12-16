/**
 * Opt-in live-mode check of the entry point (Playwright project `live`, E2E_LIVE=1): "/" never shows the demo launcher
 * against a real server — it lands on the organization sign-in, which links platform administrators to /sa/login;
 * nothing reachable says "prototype". No credentials needed; nothing is written.
 */
import { expect, test } from '@playwright/test';

test.skip(process.env.E2E_LIVE !== '1', 'Live root check: set E2E_LIVE=1');

test('live "/" lands on the organization sign-in with no prototype wording', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.locator('h1, h2').first()).toBeVisible();
  const link = page.getByRole('link', { name: 'Platform administrators' });
  await expect(link).toHaveAttribute('href', '/sa/login');
  await expect(page.getByText(/Demo launcher|sample data/i)).toHaveCount(0);
  expect(await page.locator('body').innerText()).not.toMatch(/prototype|PRD v2/i);
  // the mobile web demo is sample data: live mode sends it to the sign-in too
  await page.goto('/m');
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/sa/login');
  expect(await page.locator('body').innerText()).not.toMatch(/prototype|PRD v2/i);
});
