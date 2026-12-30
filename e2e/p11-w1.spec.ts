/**
 * Phase 11 W1 (PHASE11_CONTRACT §9 v2.1, §13.B1): the new menu entries without a screen yet (W4 built my exports, W6 the
 * KPI settings, W7 the calendar and the map — in mock mode only until B9, P11-W82) open "Not available yet",
 * and a missing permission or a module that is off wins over that page (the route keeps its menu item's gate).
 */
import { expect, test } from './fixtures';
import { actAs, axeScan, expectScreenReady, SERIOUS } from './helpers';

test('an entry without a screen yet says "Not available yet" with a way home, axe-clean; the calendar and map (W7) open in mock mode', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/settings/dashboards');
  await expect(page.getByTestId('not-available-yet')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Not available yet' })).toBeVisible();
  await expect(page.getByTestId('page-denied')).toHaveCount(0);
  const violations = (await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? ''));
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.getByTestId('not-available-yet-home').click();
  await expect(page).toHaveURL(/\/org$/);
  await expectScreenReady(page);
  for (const [role, path, id] of [
    ['ORG', '/org/calendar', 'cal-layers'],
    ['ORG', '/org/map', 'map-layers'],
    ['MANAGER', '/mgr/calendar', 'cal-layers'],
    ['MANAGER', '/mgr/map', 'map-layers'],
    ['EMPLOYEE', '/me/calendar', 'cal-layers'],
  ] as const) {
    await actAs(page, role);
    await page.goto(path);
    await expect(page.getByTestId(id)).toBeVisible();
    await expect(page.getByTestId('not-available-yet')).toHaveCount(0);
  }
});

test('without the permission the page is refused, not "Not available yet"', async ({ page }) => {
  // A manager who may also open the organization portal holds none of the settings keys
  await actAs(page, 'MANAGER');
  await page.evaluate(() => (window as unknown as { __bp: { mockGrant(keys: string[]): void } }).__bp.mockGrant(['portal.org.access']));
  for (const path of ['/org/settings/dashboards', '/org/settings/kpis']) {
    await page.goto(path);
    await expect(page.getByTestId('page-denied')).toBeVisible();
    await expect(page.getByTestId('not-available-yet')).toHaveCount(0);
    await expect(page.getByTestId('kpi-settings')).toHaveCount(0);
  }
  // the calendar opens with any of its layer keys, which a manager holds
  await page.goto('/org/calendar');
  await expect(page.getByTestId('cal-layers')).toBeVisible();
  await expect(page.getByTestId('page-denied')).toHaveCount(0);
});

test('with the Reports module off the KPI settings and exports say so, not "Not available yet"', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.evaluate(() => {
    type Ov = { featureKey: string; enabled: boolean | null; limitValue: number | null; unlimited: boolean; reason: string; updatedAt: string };
    const bp = (window as unknown as { __bp: { session(): { tenantId: string }; mockPlatform(): { overrides: Record<string, Ov[]> } } }).__bp;
    const tid = bp.session().tenantId;
    const st = bp.mockPlatform();
    st.overrides[tid] = [
      ...(st.overrides[tid] ?? []).filter((o) => o.featureKey !== 'reports'),
      { featureKey: 'reports', enabled: false, limitValue: null, unlimited: false, reason: 'Reports are not bought', updatedAt: new Date().toISOString() },
    ];
    // keep it across the reloads below (the mock saves its state under this key)
    localStorage.setItem('beatplan.v2.mockPlatform', JSON.stringify(st));
  });
  for (const path of ['/org/settings/kpis', '/org/reports/exports']) {
    await page.goto(path);
    await expect(page.getByTestId('module-not-enabled')).toBeVisible();
    await expect(page.getByTestId('not-available-yet')).toHaveCount(0);
    await expect(page.getByTestId('kpi-settings')).toHaveCount(0);
    await expect(page.getByTestId('exports-list')).toHaveCount(0);
  }
  // Dashboards settings and the calendar have no module: still the honest placeholder
  await page.goto('/org/settings/dashboards');
  await expect(page.getByTestId('not-available-yet')).toBeVisible();
});
