/**
 * Phase 11 W6 (KPI half, §3.4 / §13.B3a): /org/settings/kpis in mock mode — the list in plain words, a change for a
 * later day and the question before it is replaced, restating the past with reason and warning, a KPI the upgrade
 * could not translate, an own KPI, IN_USE in plain words, axe-clean.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, SERIOUS } from './helpers';

const open = async (page: Page) => {
  await page.goto('/org/settings/kpis');
  await expect(page.getByTestId('kpi-settings')).toBeVisible();
};
const editor = (page: Page) => page.getByTestId('kpi-editor');

test('lists the KPIs in plain words with the switched-off score and its weights, axe-clean', async ({ page }) => {
  await actAs(page, 'ORG');
  await open(page);
  await expect(page.getByRole('heading', { level: 1, name: 'KPI definitions' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'attendance_pct' })).toContainText('as a share of');
  await expect(page.getByTestId('kpi-score-productivity_score')).toContainText('35 %');
  await expect(page.getByTestId('kpi-score-productivity_score')).toContainText('organization’s decision');
  await expect(page.getByTestId('kpi-own-count')).toHaveText('0 of 50 own KPIs used');
  const violations = (await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? ''));
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.getByTestId('kpi-edit-attendance_pct').click();
  await expect(editor(page)).toBeVisible();
  const drawerViolations = (await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? ''));
  expect(drawerViolations.map((v) => v.id)).toEqual([]);
});

test('a change for a later day waits, and replacing it is asked first', async ({ page }) => {
  await actAs(page, 'ORG');
  await open(page);
  await page.getByTestId('kpi-edit-attendance_pct').click();
  await expect(page.getByTestId('kpi-save')).toBeDisabled();
  await editor(page).getByLabel('Good from').fill('90');
  await editor(page).getByText('From a later day', { exact: true }).click();
  const later = await page.evaluate(() => {
    const d = new Date(Date.now() + 10 * 864e5);
    return d.toISOString().slice(0, 10);
  });
  await page.getByTestId('kpi-later-day').fill(later);
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('The KPI was saved.')).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: 'attendance_pct' });
  await expect(row).toContainText('Changes on');
  // another change of the counting today would replace the planned one
  await page.getByTestId('kpi-edit-attendance_pct').click();
  await expect(editor(page)).toContainText('A change is planned from');
  await editor(page).getByText('Lower is better', { exact: true }).click();
  await editor(page).getByLabel('Good up to').fill('10');
  await editor(page).getByLabel('Needs attention up to').fill('20');
  await page.getByTestId('kpi-save').click();
  const ask = page.getByRole('dialog', { name: 'A change is already planned' });
  await expect(ask).toContainText('Version 2');
  await ask.getByRole('button', { name: 'Replace the planned change' }).click();
  await expect(page.getByText('The KPI was saved.')).toBeVisible();
  await expect(row).not.toContainText('Changes on');
  await page.getByTestId('kpi-history-attendance_pct').click();
  await expect(page.getByTestId('kpi-history').getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('kpi-version-3')).toContainText('In force');
});

test('restating the past needs a reason and warns what changes', async ({ page }) => {
  await actAs(page, 'ORG');
  await open(page);
  await page.getByTestId('kpi-edit-completed_visits').click();
  await editor(page).getByText('Calculate the past again', { exact: true }).click();
  await expect(page.getByTestId('kpi-restate-warning')).toContainText('calculated again');
  await page.getByTestId('kpi-save').click();
  await expect(page.getByTestId('kpi-missing')).toContainText('Reason');
  await page.getByTestId('kpi-reason').fill('Visits of the old app were counted twice');
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('The KPI was saved.')).toBeVisible();
});

test('a KPI the upgrade could not translate stands out with its target types and can be defined again', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.evaluate(() => (window as unknown as { __bp: { kpiNeedsDefinition(code: string): void } }).__bp.kpiNeedsDefinition('completed_visits'));
  await open(page);
  const item = page.getByTestId('kpi-needs-completed_visits');
  await expect(item).toContainText('Target types affected:');
  await expect(page.getByRole('row').filter({ hasText: 'completed_visits' })).toContainText('Needs to be defined again');
  // switching it on alone is refused in plain words
  await item.getByRole('button').click();
  await expect(editor(page)).toContainText('The standard way of counting is filled in');
  await editor(page).getByRole('switch', { name: 'Switched on' }).click();
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('The KPI was saved.')).toBeVisible();
  await expect(page.getByTestId('kpi-needs-definition')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'completed_visits' })).toContainText('On');
});

test('an own KPI is added; switching off a KPI a target type uses is refused in plain words', async ({ page }) => {
  await actAs(page, 'ORG');
  await open(page);
  await page.getByTestId('kpi-add').click();
  await page.getByTestId('kpi-name-en').fill('Visits and new customers');
  await page.getByTestId('kpi-code').fill('x_reach');
  await editor(page).getByRole('combobox', { name: 'Figure' }).first().selectOption({ label: 'Completed visits' });
  await page.getByTestId('kpi-add-numerator').click();
  await editor(page).getByRole('combobox', { name: 'Figure' }).nth(1).selectOption({ label: 'New customers' });
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('The KPI was added.')).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'x_reach' })).toContainText('Completed visits + New customers');
  await expect(page.getByTestId('kpi-own-count')).toHaveText('1 of 50 own KPIs used');
  await page.getByTestId('kpi-edit-sales_value').click();
  await editor(page).getByRole('switch', { name: 'Switched on' }).click();
  await page.getByTestId('kpi-save').click();
  await expect(page.getByTestId('kpi-problem')).toContainText('cannot be switched off: the target types');
});

test('the productive-rule notice opens the Policy Center (decided by its notice code on the web)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/notifications');
  const notice = page.getByTestId('p9-notif').filter({ hasText: 'New rule for productive' });
  await expect(notice).toHaveCount(1);
  await notice.getByRole('link').first().click();
  await expect(page).toHaveURL(/\/org\/settings\?tab=policies/);
});
