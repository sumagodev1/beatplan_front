/**
 * PHASE10_CONTRACT §11.9 (own daily plans) on the web, against the in-browser mock: the planning list shows that a
 * daily plan was made by the person themself, the "waiting for a decision" filter lives in the address, the plan
 * is approved from the plan and the server then publishes it by itself (no Publish offered afterwards).
 * Desktop and tablet projects; axe (wcag22aa) on the list and the plan.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

type Row = { id: string; ownPlan?: boolean; kind: string; lockedReason: string | null; pendingApproval: boolean };
type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
const api = (page: Page, method: string, path: string) => page.evaluate(([m, p]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string), [method, path] as const);

async function approveFromThePlan(page: Page, base: string) {
  const errors = trackErrors(page);
  await page.goto(`${base}?kind=DAY&waiting=1`);
  await expectScreenReady(page);
  // The filter is kept in the address and shown as set.
  await expect(page.getByTestId('p10-plan-waiting')).toBeChecked();
  const own = page.locator('tr', { has: page.getByTestId('p10-plan-own') });
  await expect(own.first()).toBeVisible();
  await expect(own.first().getByTestId('p10-plan-awaiting')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);

  await own.first().getByTestId('p10-plan-own').click();
  await expect(page).toHaveURL(new RegExp(`${base}/[0-9a-f-]{36}`));
  await expectScreenReady(page);
  const note = page.getByTestId('p10-plan-own-note');
  await expect(note).toContainText('there is no separate Publish step');
  expect(await axeScan(page)).toEqual([]);

  await page.getByTestId('p8-builder-approve').click();
  await page.getByTestId('p8-decide-confirm').click();
  await dismissToasts(page);
  await expect(note).toContainText('Approved and published automatically');
  await expect(page.getByTestId('p8-builder-action-publish')).toHaveCount(0);
  await expect(page.getByTestId('p8-builder-approve')).toHaveCount(0);
  expect(await axeScan(page)).toEqual([]);
  expect(errors()).toEqual([]);
}

test.describe('§11.9 own daily plans', () => {
  test('organization: waiting filter in the address, approve on the plan, published by the server', async ({ page }) => {
    await actAs(page, 'ORG');
    await approveFromThePlan(page, '/org/beat-plans');
  });

  test('manager: the same planning screens decide their own people’s plans', async ({ page }) => {
    await actAs(page, 'MANAGER');
    await page.goto('/mgr/plan-builder');
    await expectScreenReady(page);
    const res = (await api(page, 'GET', '/admin/plans?kind=DAY&pageSize=200')) as { data?: Row[]; rows?: Row[] } | Row[];
    const rows = Array.isArray(res) ? res : (res.data ?? res.rows ?? []);
    const waiting = rows.filter((r) => r.ownPlan && !r.pendingApproval && r.lockedReason === 'SUBMITTED');
    test.skip(waiting.length === 0, 'the sample manager has no own daily plan waiting in scope');
    await approveFromThePlan(page, '/mgr/plan-builder');
  });

  test('the waiting filter can be turned off again and the period and status filters come back', async ({ page }) => {
    await actAs(page, 'ORG');
    await page.goto('/org/beat-plans?kind=WEEK&waiting=1');
    await expectScreenReady(page);
    await page.getByTestId('p10-plan-waiting').click();
    await expect(page).not.toHaveURL(/waiting=1/);
    await expect(page.getByTestId('p8-plan-status-filter')).toBeVisible();
  });
});
