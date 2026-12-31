/**
 * Phase 11 W1 (PHASE11_CONTRACT §9 v2.1, §13.B1): the new menu entries (W4 my exports, W6 the KPI and dashboard
 * settings, W7 the calendar and the map) open their pages; without the permission or with the module off they say so.
 */
import { expect, test } from './fixtures';
import { actAs, axeScan, SERIOUS } from './helpers';

test('every new menu entry opens its own page: dashboards (W6), the calendar and the map (W7), axe-clean', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/settings/dashboards');
  await expect(page.getByTestId('dash-templates')).toBeVisible();
  const violations = (await axeScan(page)).filter((v) => SERIOUS.includes(v.impact ?? ''));
  expect(violations.map((v) => v.id)).toEqual([]);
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
  // the dashboard settings belong to no module: they still open
  await page.goto('/org/settings/dashboards');
  await expect(page.getByTestId('dash-templates')).toBeVisible();
});
