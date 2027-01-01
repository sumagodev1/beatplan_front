/**
 * Phase 11 W5 and W6 in mock mode (never against a real server): a report built, saved, opened from my views and
 * exported; a standard report as a file; my cards on the dashboard; the dashboards of the organization. By mouse and
 * keyboard, axe-clean, and without a sideways scroll of the page.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, reviewShot, SERIOUS, trackErrors } from './helpers';

const clean = async (page: Page) => expect((await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? '')).map((v) => v.id)).toEqual([]);
const noSidewaysScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

test('build a report, save it as a view, open it from “My views” and export it', async ({ page }, info) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/reports');
  await page.getByTestId('reports-new').click();
  await expect(page).toHaveURL(/\/org\/reports\/builder/);
  await page.getByTestId('builder-data').selectOption('customer');
  await page.getByTestId('builder-add-column').selectOption('name');
  await page.getByTestId('builder-add-column').selectOption('status');
  await page.getByTestId('builder-run').press('Enter');
  await expect(page.getByTestId('builder-result').getByRole('table')).toBeVisible();
  await noSidewaysScroll(page);
  await reviewShot(page, info, 'p11-builder-result');
  await clean(page);

  await page.getByTestId('view-save-new').click();
  await page.getByTestId('view-name').fill('Names and status');
  // shared with one of the roles the server offers for sharing, by keyboard
  await page.getByRole('radio', { name: 'People with certain roles' }).check();
  await page.getByRole('button', { name: 'Choose' }).press('Enter');
  const role = page.getByRole('listbox').getByRole('option').first();
  await role.press('Enter');
  await expect(role).toHaveAttribute('aria-selected', 'true');
  await clean(page);
  await page.getByTestId('view-save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dismissToasts(page);

  await page.goto('/org/reports?tab=mine');
  await page.getByRole('link', { name: /Names and status/ }).click();
  await expect(page).toHaveURL(/\/org\/reports\/saved\//);
  await expect(page.getByRole('heading', { level: 1, name: 'Names and status' })).toBeVisible();
  await expect(page.getByTestId('builder-result').getByRole('table')).toBeVisible();
  await page.getByTestId('view-export').click();
  await page.getByTestId('file-export-start').click();
  await page.getByTestId('file-export-open-list').click();
  await expect(page.getByTestId('exports-list').getByRole('listitem').first()).toContainText('Names and status');
  expect(errors()).toEqual([]);
});

test('a standard report: its file is started from the report and listed in “My exports”', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/reports');
  await page.getByTestId('reports-catalogue').getByRole('link').first().click();
  await expect(page.getByTestId('report-table')).toBeVisible();
  const title = (await page.getByRole('heading', { level: 1 }).textContent())!.trim();
  await page.getByTestId('report-export').click();
  await clean(page);
  await page.getByTestId('file-export-start').click();
  await expect(page.getByTestId('file-export-started')).toBeVisible();
  await page.getByTestId('file-export-open-list').click();
  await expect(page.getByTestId('exports-list').getByRole('listitem').first()).toContainText(title);
});

for (const [portal, home] of [['ORG', '/org'], ['MANAGER', '/mgr'], ['EMPLOYEE', '/me']] as const) {
  test(`${portal}: the dashboard has cards; one I hide stays hidden after a reload`, async ({ page }, info) => {
    const errors = trackErrors(page);
    await actAs(page, portal);
    await page.goto(home);
    await expectScreenReady(page);
    await expect(page.getByTestId('board')).toBeVisible();
    const cards = page.locator('[data-testid="board"] [data-widget]');
    const before = await cards.count();
    expect(before).toBeGreaterThan(1);
    await noSidewaysScroll(page);
    await reviewShot(page, info, `p11-board-${portal}`);
    await clean(page);
    await page.getByTestId('board-arrange').click();
    await page.getByTestId('mine-cards').getByRole('checkbox').first().press('Space');
    await page.getByTestId('mine-save').click();
    await expect(cards).toHaveCount(before - 1);
    await page.reload();
    await expect(cards).toHaveCount(before - 1);
    expect(errors()).toEqual([]);
  });
}

test('a card’s own name: only what is typed is saved, the grey text shows what people see', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/settings/dashboards');
  await page.getByTestId('dash-templates').getByRole('button').first().click();
  const open = async () => {
    // a card of the sample dashboard without a name of its own
    const card = page.getByTestId('dash-card-1');
    if ((await card.getAttribute('aria-expanded')) !== 'true') await card.click();
    return page.getByTestId('dash-card-name');
  };
  await open();
  await page.getByRole('switch', { name: 'Own name for this card' }).click();
  const name = await open();
  await expect(name.getByLabel('Hindi')).toHaveValue('');
  await expect(name.getByLabel('Hindi')).toHaveAttribute('placeholder', /[\u0900-\u097f]/);
  await clean(page);
  await name.getByLabel(/^English/).fill('New attendance');
  await expect(name.getByLabel('Hindi')).toHaveAttribute('placeholder', 'New attendance');
  await page.getByTestId('dash-save').click();
  await page.getByRole('dialog').getByLabel(/^Reason/).fill('Our own title');
  await page.getByTestId('reason-confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  const saved = await open();
  await expect(saved.getByLabel(/^English/)).toHaveValue('New attendance');
  for (const lang of ['Hindi', 'Marathi']) await expect(saved.getByLabel(lang)).toHaveValue('');
});

test('the organization’s dashboards: a card is switched off, saved with a reason, and can be put back', async ({ page }, info) => {
  await actAs(page, 'ORG');
  await page.goto('/org/settings/dashboards');
  await page.getByTestId('dash-templates').getByRole('button').first().click();
  const shown = page.getByTestId('dash-cards').getByRole('switch').first();
  await expect(shown).toBeChecked();
  await reviewShot(page, info, 'p11-dashboard-settings');
  await clean(page);
  await shown.press('Space');
  await page.getByTestId('dash-save').click();
  await page.getByRole('dialog').getByLabel(/^Reason/).fill('Not needed any more');
  await page.getByTestId('reason-confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('dash-cards').getByRole('switch').first()).not.toBeChecked();
  await expect(page.getByTestId('dash-reset')).toBeEnabled();
});
