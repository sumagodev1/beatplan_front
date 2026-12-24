/**
 * beatplan_back P11-K25 – K27 (b2e4d64 / 58f69c9 / d18d853) on the KPI screen: a create whose answer was lost is
 * answered from the first save when Save is pressed again ("This was already saved"); a create whose result is unknown
 * is repeated by itself with the same key, and 409 ALREADY_SAVED closes the editor as a success ("Already saved") and
 * loads the list again — one KPI in every case, nothing offers to send it again.
 */
import { expect, test, type Page } from './fixtures';
import { actAs } from './helpers';

type Bp = { mockOutcome(m: string, p: string, k: string, o?: { times?: number; answer?: 'stored' | 'gone' }): void };
const outcome = (page: Page, kind: string, answer?: 'stored' | 'gone') =>
  page.evaluate(([k, a]) => (window as unknown as { __bp: Bp }).__bp.mockOutcome('POST', '/admin/kpi-definitions', k as string, a ? { answer: a as 'stored' | 'gone' } : undefined), [
    kind,
    answer,
  ] as const);

async function newKpi(page: Page, code: string) {
  await actAs(page, 'ORG');
  await page.goto('/org/settings/kpis');
  await expect(page.getByTestId('kpi-settings')).toBeVisible();
  await page.getByTestId('kpi-add').click();
  await page.getByTestId('kpi-name-en').fill(`Saved ${code}`);
  await page.getByTestId('kpi-code').fill(code);
  await page.getByTestId('kpi-editor').getByRole('combobox', { name: 'Figure' }).first().selectOption({ label: 'Completed visits' });
}

test('a lost answer: Save again is answered from the first save and says so', async ({ page }) => {
  await newKpi(page, 'x_lost');
  await outcome(page, 'LOST', 'stored');
  await page.getByTestId('kpi-save').click();
  await expect(page.getByTestId('kpi-problem')).toBeVisible();
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('This was already saved')).toBeVisible();
  await expect(page.getByTestId('kpi-editor')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'x_lost' })).toHaveCount(1);
});

test('a result the server cannot tell is repeated with the same key; ALREADY_SAVED closes the editor as a success', async ({ page }) => {
  await newKpi(page, 'x_unknown');
  await outcome(page, 'RESULT_UNKNOWN');
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('Already saved', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('The lists on this page are loaded again.')).toBeVisible();
  await expect(page.getByTestId('kpi-editor')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'x_unknown' })).toHaveCount(1);
});

test('a lost answer that is gone: Save again says Already saved, closes, and the KPI is there once', async ({ page }) => {
  await newKpi(page, 'x_gone');
  await outcome(page, 'LOST', 'gone');
  await page.getByTestId('kpi-save').click();
  await expect(page.getByTestId('kpi-problem')).toBeVisible();
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('Already saved', { exact: true })).toBeVisible();
  await expect(page.getByTestId('kpi-editor')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: 'x_gone' })).toHaveCount(1);
});
