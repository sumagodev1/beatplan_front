/**
 * Phase 7 UI review — territory map and geofences (M3, M4, M21, L3, L10) against the in-browser mock: the boundary dry
 * run (warnings and customers left outside) before the reason dialog, "Type coordinates" pre-filled, vertex editing
 * with the point list, the legend, the level path kept in the URL, area (polygon) geofences, and the geofence list with
 * target names and a delete preview. axe (wcag22aa) on the screens.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

const reason = async (page: Page, name: RegExp, text = 'E2E change') => {
  const dlg = page.getByRole('dialog', { name });
  await dlg.getByLabel(/^Reason/).fill(text);
  return dlg;
};
const SQUARE = '18.50, 73.80\n18.50, 73.90\n18.60, 73.90\n18.60, 73.80';

async function saveTyped(page: Page, coords: string) {
  await page.getByTestId('p7-map-type').click();
  await page.getByTestId('p7-map-coords').fill(coords);
  await page.getByTestId('p7-map-coords-use').click();
  await page.getByTestId('p7-map-save').click();
  await expect(page.getByTestId('p7-map-check')).not.toContainText('Checking');
}

test('territory map: dry run before saving, pre-filled coordinates, point editing, legend, path in the URL', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/territories/map');
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-map-legend')).toBeVisible();
  const nodes = page.getByTestId('p7-map-nodes');
  const row = (i: number) => nodes.locator('li').nth(i).getByRole('button').first();

  // Go one level down (the path is kept in the URL and survives a reload — UI review L3).
  const openBtn = nodes.getByRole('button', { name: /^Open the / }).first();
  const label = (await openBtn.getAttribute('aria-label')) ?? '';
  await openBtn.click();
  const parentName = label.replace(/^Open the .* under /, '').trim();
  await expect(page).toHaveURL(/parent=/);
  await expect(page.getByTestId('p7-map-trail')).toContainText(parentName.slice(0, 4));
  await page.reload();
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-map-trail')).toContainText(parentName.slice(0, 4));
  await expect(nodes.locator('li')).not.toHaveCount(0);

  // First node: save a square (check → continue → reason).
  await row(0).click();
  await saveTyped(page, SQUARE);
  await expect(page.getByTestId('p7-map-outside')).toBeVisible();
  await page.getByTestId('p7-map-check-continue').click();
  await (await reason(page, /Save the boundary of/)).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('p7-map-draft')).toBeHidden();
  await dismissToasts(page);

  // Typed mode opens pre-filled with the saved points.
  await page.getByTestId('p7-map-type').click();
  await expect(page.getByTestId('p7-map-coords')).toHaveValue(/18\.5, 73\.8/);
  await page.getByTestId('p7-map-type').click();

  // Edit points: remove one from the list (keyboard alternative to dragging) → a 3-point draft.
  await page.getByTestId('p7-map-edit-points').click();
  await expect(page.getByTestId('p7-map-points').getByRole('listitem')).toHaveCount(4);
  await page.getByTestId('p7-map-points-remove-4').click();
  await expect(page.getByTestId('p7-map-points').getByRole('listitem')).toHaveCount(3);
  await page.getByTestId('p7-map-draw-done').click();
  await expect(page.getByTestId('p7-map-draft')).toContainText('3 points');
  await page.getByTestId('p7-map-draft').getByRole('button', { name: /Discard/ }).click();

  // A sibling at the same level: an overlapping square is flagged by the dry run before any reason is asked.
  await row(1).click();
  await saveTyped(page, SQUARE);
  await expect(page.getByTestId('p7-map-check-warnings')).toBeVisible();
  await expect(page.getByRole('dialog', { name: /Save the boundary of/ })).toHaveCount(0);
  await page.screenshot({ path: `test-results/ui-review/phase7/map-dry-run-${test.info().project.name}.png`, fullPage: true });
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
});

test('geofences: area geofence drawn on the map; the list names targets and previews a delete', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/territories/map');
  await expectScreenReady(page);
  await page.getByTestId('p7-map-nodes').locator('li').first().getByRole('button').first().click();
  const nodeName = ((await page.getByTestId('p7-map-node').getByRole('heading', { level: 2 }).textContent()) ?? '').trim();
  await page.getByTestId('p7-fence-add-area').click();
  await page.getByTestId('p7-fence-area-code').fill('AREA-1');
  await page.getByTestId('p7-fence-area-name').fill('Market area');
  const map = page.getByTestId('p7-map-node').getByRole('img', { name: 'Map' });
  const box = (await map.boundingBox())!;
  for (const [fx, fy] of [
    [0.3, 0.3],
    [0.6, 0.3],
    [0.6, 0.6],
    [0.3, 0.6],
  ])
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
  await expect(page.getByTestId('p7-fence-area-points').getByRole('listitem')).toHaveCount(4);
  await page.getByTestId('p7-fence-area-save').click();
  await (await reason(page, /New area geofence/)).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('p7-map-fences')).toContainText('Market area');
  await dismissToasts(page);

  await page.goto('/org/territories/geofences?q=AREA');
  await expectScreenReady(page);
  const row = page.getByRole('row', { name: /Market area/ });
  await expect(row.getByTestId('p7-fence-target')).toContainText(nodeName);
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-geofence-delete-AREA-1').click();
  const preview = page.getByTestId('p7-fence-delete-preview');
  await expect(preview).toContainText('Attached to');
  await expect(preview).toContainText('place checks');
  await page.screenshot({ path: `test-results/ui-review/phase7/geofence-delete-preview-${test.info().project.name}.png` });
  await (await reason(page, /Delete geofence Market area/)).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Market area')).toHaveCount(0);
  expect(errors()).toEqual([]);
});
