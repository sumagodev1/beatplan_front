/**
 * beatplan_back P11-K13: a busy server answers 503 INTERNAL_ERROR, `details.reason: SERVER_BUSY`, `Retry-After: 2`.
 * The web waits as long as it says (at most the usual retries; sign-in has none), then says "The server is busy, try again in a moment";
 * the sign-in form keeps what was typed except the password (as after any failed sign-in), and a create sent again on
 * an unchanged form keeps its Idempotency-Key.
 */
import { expect, test, type Page } from './fixtures';
import { actAs } from './helpers';

type Bp = { mockBusy(m: string, p: string, n: number): void; mockBusyKeys(): (string | null)[] };
const busy = (page: Page, method: string, path: string, times: number) =>
  page.evaluate(([m, p, n]) => (window as unknown as { __bp: Bp }).__bp.mockBusy(m as string, p as string, n as number), [method, path, times] as const);

test('sign-in: a busy server is said in plain words, the typed identifier stays, signing in again works', async ({ page }) => {
  await page.goto('/login');
  await page.waitForFunction(() => '__bp' in window);
  await page.getByLabel('Organization code').fill('DEMO');
  await page.getByRole('button', { name: 'Continue' }).click();
  await busy(page, 'POST', '/auth/password/login', 1);
  await page.getByLabel('Mobile number, employee code or e-mail').fill('admin@demo.local');
  await page.getByLabel('Password', { exact: true }).fill('Demo@1234');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('auth-error')).toHaveText('The server is busy, try again in a moment. Enter your password again to sign in.', { timeout: 15_000 });
  await expect(page.getByLabel('Mobile number, employee code or e-mail')).toHaveValue('admin@demo.local');
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  // sign-in is not repeated by itself (its client has no retries), and it sends no Idempotency-Key
  expect(await page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.mockBusyKeys())).toEqual([null]);
  await page.getByLabel('Password', { exact: true }).fill('Demo@1234');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/org$/);
});

test('a create refused as busy is sent again with the same key when the person presses Save again', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/settings/kpis');
  await expect(page.getByTestId('kpi-settings')).toBeVisible();
  await page.getByTestId('kpi-add').click();
  await page.getByTestId('kpi-name-en').fill('Busy test');
  await page.getByTestId('kpi-code').fill('x_busy');
  await page.getByTestId('kpi-editor').getByRole('combobox', { name: 'Figure' }).first().selectOption({ label: 'Completed visits' });
  await busy(page, 'POST', '/admin/kpi-definitions', 4);
  await page.getByTestId('kpi-save').click();
  await expect(page.getByTestId('kpi-problem')).toHaveText('The server is busy, try again in a moment.', { timeout: 15_000 });
  await page.getByTestId('kpi-save').click();
  await expect(page.getByText('The KPI was added.')).toBeVisible({ timeout: 15_000 });
  const keys = await page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.mockBusyKeys());
  expect(keys).toHaveLength(4);
  expect(new Set(keys).size).toBe(1);
  expect(keys[0]).toBeTruthy();
  await expect(page.getByRole('row').filter({ hasText: 'x_busy' })).toHaveCount(1);
});
