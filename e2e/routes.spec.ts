import { expect, test } from '@playwright/test';
import { actAs, expectScreenReady, fillParams, reviewShot, routeParams, routeTable, slug, trackErrors } from './helpers';

/**
 * Every screen in the route table (src/app/screens.ts) renders: lazy chunk loads, a heading is
 * visible and there are no console errors. Guards the React.lazy route splitting.
 */
const PERSONA = { sa: undefined, org: 'ORG', mgr: 'MANAGER', me: 'EMPLOYEE' } as const;

for (const { portal, paths } of routeTable()) {
  test.describe(`/${portal} screens`, () => {
    for (const path of paths) {
      const label = `/${portal}${path ? `/${path}` : ''}`;
      test(label, async ({ page }, info) => {
        const persona = PERSONA[portal];
        if (persona) await actAs(page, persona);
        else {
          await page.goto('/');
          await page.waitForFunction(() => '__bp' in window);
        }
        const url = path.includes(':') ? fillParams(label, await routeParams(page)) : label;
        const errors = trackErrors(page);
        await page.goto(url);
        await expectScreenReady(page);
        await expect(page).not.toHaveURL(/\/login$/);
        if (info.project.name === 'desktop' || !path.includes(':')) await reviewShot(page, info, slug(label));
        expect(errors(), `console errors on ${url}`).toEqual([]);
      });
    }
  });
}
