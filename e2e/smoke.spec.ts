import { expect, test } from '@playwright/test';
import { actAs, expectScreenReady, reviewShot, trackErrors } from './helpers';

test.describe('portal hub', () => {
  test('loads with sample data and lists the portals', async ({ page }, info) => {
    const errors = trackErrors(page);
    await page.goto('/');
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByText('Sample data loaded')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Load sample data' })).toBeVisible();
    // mock / demo mode only: clearly a demo launcher on sample data, never "prototype" wording
    await expect(page.getByRole('heading', { name: 'Demo launcher' })).toBeVisible();
    await expect(page.getByText('Demo launcher · sample data')).toBeVisible();
    expect(await page.locator('body').innerText()).not.toMatch(/prototype|PRD v2/i);
    await reviewShot(page, info, 'hub');
    expect(errors()).toEqual([]);
  });

  test('web sign-in page renders', async ({ page }, info) => {
    const errors = trackErrors(page);
    await page.goto('/login');
    await expect(page.locator('h1, h2').first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Platform administrators' })).toHaveAttribute('href', '/sa/login');
    await reviewShot(page, info, 'login');
    expect(errors()).toEqual([]);
  });
});

const ROOTS: { path: string; persona?: 'ORG' | 'MANAGER' | 'EMPLOYEE' }[] = [
  { path: '/sa' },
  { path: '/org', persona: 'ORG' },
  { path: '/mgr', persona: 'MANAGER' },
  { path: '/me', persona: 'EMPLOYEE' },
];

test.describe('portal roots', () => {
  for (const r of ROOTS) {
    test(`${r.path} renders its dashboard`, async ({ page }, info) => {
      if (r.persona) await actAs(page, r.persona);
      const errors = trackErrors(page);
      await page.goto(r.path);
      await expectScreenReady(page);
      await reviewShot(page, info, `root${r.path.replace('/', '_')}`);
      // Desktop shows the sidebar; below 1024 px the sidebar lives in a drawer behind "Open menu".
      const menu = page.getByRole('button', { name: 'Open menu' });
      if (await menu.isVisible()) await menu.click();
      await expect(page.getByRole('navigation').first()).toBeVisible();
      expect(errors()).toEqual([]);
    });
  }

  test('/m mobile web demo renders', async ({ page }, info) => {
    await actAs(page, 'EMPLOYEE');
    const errors = trackErrors(page);
    await page.goto('/m');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('h1').first()).toBeVisible();
    await reviewShot(page, info, 'root_m');
    expect(errors()).toEqual([]);
  });

  test('unknown routes show the not-found page', async ({ page }) => {
    await page.goto('/definitely-not-a-route');
    await expect(page.getByText('Page not found')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to portal home' })).toBeVisible();
  });
});
