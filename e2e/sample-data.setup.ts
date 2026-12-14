import { expect, test as setup } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/** Loads the 12 sample organizations once and saves the browser storage for the other projects. */
setup('load sample data', async ({ page }) => {
  setup.setTimeout(120_000);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Load sample data' })).toBeVisible();
  await page.getByRole('button', { name: 'Load sample data' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Load sample data' }).click();
  await expect(page.getByText('Sample data loaded')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/12 organizations/)).toBeVisible();
  mkdirSync('test-results/.state', { recursive: true });
  await page.context().storageState({ path: 'test-results/.state/sample.json' });
});
