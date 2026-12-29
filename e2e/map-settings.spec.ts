/** Super Admin → map keys: a default for all organizations, one organization's own settings and its Google Roads switch. */
import { expect, test, type Page } from './fixtures';
import { axeScan, expectScreenReady, trackErrors } from './helpers';

const key = (c: string) => `AIza-${c.repeat(30)}`;
async function save(page: Page) {
  await page.getByTestId('save-map-settings').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Reason/).fill('new project key');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
}

test('default keys, then Roads for one organization', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/sa/settings');
  await expectScreenReady(page);
  await page.getByLabel('Browser map key').fill(key('a'));
  await page.getByLabel('Roads key').fill(key('b'));
  await save(page);
  await expect(page.getByTestId('map-key-web-state')).toHaveText('Stored, ends in aaaa');
  await expect(page.getByLabel('Browser map key')).toHaveValue('');
  await axeScan(page);
  // client-side navigation: the sample answers live as long as the page
  await page.getByRole('link', { name: 'Organizations', exact: true }).first().click();
  await expectScreenReady(page);
  await page.evaluate(() => {
    history.pushState({}, '', '/sa/tenants/ten_nova?tab=maps');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByTestId('map-key-roads-state')).toHaveText('Uses the platform default');
  await page.getByRole('switch', { name: /Draw travelled routes on roads/ }).click();
  await save(page);
  await expect(page.getByRole('switch', { name: /Draw travelled routes on roads/ })).toBeChecked();
  await axeScan(page);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  expect(errors()).toEqual([]);
});
