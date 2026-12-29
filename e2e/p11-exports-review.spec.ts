/**
 * Phase 11 W4 review: the export dialog and my exports at 320 px, at 200 % text and both together keep their content
 * inside the screen (the page header is a separate W7 gap), axe-clean; and a person who signs in after another sees
 * none of the other's exports.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, SERIOUS } from './helpers';

type Bp = { __bp: { mockExportsConfig(p: object): void } };
/** Elements of the dialog or the export list that reach past the right edge of the screen. */
const outside = (page: Page) =>
  page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    return Array.from(document.querySelectorAll('[role=dialog] *, [data-testid=exports-list] *, [data-testid=exports-monthly]'))
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.right > w + 1;
      })
      .slice(0, 4)
      .map((e) => `${e.tagName} ${(e.textContent ?? '').slice(0, 40)}`);
  });

for (const [name, width, height, zoom] of [
  ['320 px', 320, 640, 100],
  ['200 % text', 1280, 800, 200],
  ['320 px and 200 % text', 320, 640, 200],
] as const) {
  test(`dialog and list fit the screen: ${name}`, async ({ page }) => {
    await actAs(page, 'ORG');
    await page.evaluate(() => (window as unknown as Bp).__bp.mockExportsConfig({ syncMaxRows: 1 }));
    await page.setViewportSize({ width, height });
    const bigText = () => page.addStyleTag({ content: `html{font-size:${zoom}% !important}` });
    await page.goto('/org/customers');
    await bigText();
    await page.getByTestId('p7-cust-export').click();
    await expect(page.getByTestId('list-export-mode')).toHaveAttribute('data-mode', 'job');
    expect(await outside(page)).toEqual([]);
    const start = page.getByTestId('list-export-start');
    await start.scrollIntoViewIfNeeded();
    await start.click();
    await page.getByTestId('list-export-open-list').click();
    await bigText();
    await expect(page.getByTestId('export-stage').first()).toHaveText('Ready', { timeout: 20_000 });
    expect(await outside(page)).toEqual([]);
    expect((await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
  });
}

test('another person after sign-out sees none of the exports of the one before', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.evaluate(() => (window as unknown as Bp).__bp.mockExportsConfig({ syncMaxRows: 1 }));
  await page.goto('/org/customers');
  await page.getByTestId('p7-cust-export').click();
  await page.getByTestId('list-export-start').click();
  await page.getByTestId('list-export-open-list').click();
  await expect(page.getByTestId('export-stage').first()).toBeVisible();
  await actAs(page, 'MANAGER');
  await page.goto('/org/reports/exports');
  await expect(page.getByTestId('export-stage')).toHaveCount(0);
  await expect(page.getByTestId('page-denied').or(page.getByTestId('insight-empty')).or(page.getByTestId('insight-denied'))).toBeVisible();
});
