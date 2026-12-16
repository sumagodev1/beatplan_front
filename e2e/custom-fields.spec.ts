/**
 * Custom fields of core objects (PHASE6_CONTRACT §11.3) against the in-browser mock: design a customer field with the
 * shared schema designer, publish it as version 1 with a reason, read it back through the client endpoint; a target
 * not wired yet says so. axe (wcag22aa).
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
const api = (page: Page, path: string) => page.evaluate((p) => (window as unknown as { __bp: Bp }).__bp.tenantApi('GET', p), path);

test('custom fields: design, publish a customer field; unwired targets say so', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/studio/custom-fields');
  await expectScreenReady(page);
  await expect(page.getByRole('heading', { name: 'Custom fields', level: 1 })).toBeVisible();
  const editor = page.getByTestId('cf-editor');
  await expect(editor).toHaveAttribute('data-target', 'customer');
  await expect(page.getByTestId('cf-meta')).toContainText('No custom fields yet');
  expect(await axeScan(page)).toEqual([]);

  await page.getByTestId('palette-text').click();
  await page.getByTestId('cf-designer-inspector').getByTestId('cf-designer-label-en').fill('GST number');
  await page.getByTestId('cf-publish').click();
  const dlg = page.getByRole('dialog', { name: /Publish the custom fields of Customers/ });
  await dlg.getByLabel(/^Reason/).fill('Customer GST');
  await dlg.getByRole('button', { name: 'Publish' }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByTestId('cf-meta')).toContainText('Version 1');
  await dismissToasts(page);
  const view = (await api(page, '/custom-fields/customer')) as { version: number; schema: { fields: { labels: { en: string } }[] } };
  expect(view.version).toBe(1);
  expect(view.schema.fields.map((f) => f.labels.en)).toEqual(['GST number']);

  await page.getByRole('tab', { name: 'Visits' }).click();
  await expect(page.getByTestId('cf-editor')).toHaveAttribute('data-target', 'visit');
  await expect(page.getByTestId('cf-editor')).toContainText('Not used yet');
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});
