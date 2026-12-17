/**
 * Phase 7 UI review — beat editor (H5, M6, M7, L9): customer search limited to the beat's territory with an "all
 * territories" switch, result rows with territory / city / assignee, the no-results message, "add all unassigned"
 * through the impact preview, move to position and keyboard drag, a pending order kept across tabs and the
 * leave-without-saving guard. Runs against the in-browser mock.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
type Cust = { id: string; name: string; code: string | null; city: string | null; phone: string | null; territoryNodeId: string | null; territoryName: string | null; assignedUserId: string | null };
type Beat = { id: string; name: string; territoryNodeId: string | null; territoryName: string | null; customerCount: number; customers: { customerId: string; name: string | null }[] };
/** A tenant-API call outside the UI; retried once (a dev-server reload can land mid-call while other files change). */
async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const call = () => page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;
  try {
    return await call();
  } catch {
    await page.waitForLoadState('networkidle');
    await page.waitForFunction(() => '__bp' in window);
    return call();
  }
}

/** A seeded beat with a territory and at least three stops, the customers of its territory and the others. */
async function scenario(page: Page) {
  const beats = await api<Beat[]>(page, 'GET', '/admin/beats?pageSize=100');
  const row = beats.find((b) => b.territoryNodeId && b.customerCount >= 3);
  expect(row, 'a seeded beat with a territory and 3+ stops').toBeTruthy();
  const beat = await api<Beat>(page, 'GET', `/admin/beats/${row!.id}`);
  const inside = await api<Cust[]>(page, 'GET', `/admin/customers?territoryNodeId=${beat.territoryNodeId}&pageSize=200`);
  const all = await api<Cust[]>(page, 'GET', '/admin/customers?pageSize=200');
  const insideIds = new Set(inside.map((c) => c.id));
  const onBeat = new Set(beat.customers.map((c) => c.customerId));
  const haystack = (c: Cust) => `${c.name} ${c.code ?? ''} ${c.phone ?? ''} ${c.city ?? ''}`.toLowerCase();
  // An outside customer whose name start matches nobody inside the territory.
  let outside: { c: Cust; q: string } | null = null;
  for (const c of all.filter((x) => !insideIds.has(x.id) && !onBeat.has(x.id))) {
    for (let len = 4; len <= Math.min(10, c.name.length) && !outside; len++) {
      const q = c.name.slice(0, len).toLowerCase();
      if (q.trim().length >= 3 && !inside.some((x) => haystack(x).includes(q))) outside = { c, q };
    }
    if (outside) break;
  }
  return { beat, inside, onBeat, outside };
}

test('beat editor: territory search, add all unassigned, pending order across tabs, leave guard', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beats');
  await expectScreenReady(page);
  const { beat, outside } = await scenario(page);
  expect(outside, 'a customer outside the beat territory with a distinctive name').toBeTruthy();
  // An unassigned customer of the beat's territory, not on the beat yet.
  const stamp = Date.now().toString(36).toUpperCase();
  const fresh = await api<Cust>(page, 'POST', '/admin/customers', { name: `Zed Unassigned ${stamp}`, territoryNodeId: beat.territoryNodeId, reason: 'e2e' });

  await page.goto(`/org/beats/${beat.id}`);
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-beat-add-scope')).toContainText(beat.territoryName ?? '');

  // Territory-limited search: the outside customer is not offered until "All territories" is on.
  const search = page.getByRole('textbox', { name: /to add/ });
  await search.fill(outside!.q);
  await expect(page.getByTestId('p7-beat-add-none')).toBeVisible();
  await expect(page.getByTestId('p7-beat-add-none')).toContainText(outside!.q);
  await page.getByRole('switch', { name: /All / }).click();
  const results = page.getByTestId('p7-beat-add-results');
  await expect(results).toContainText(outside!.c.name);
  // Each result names its territory, city and who looks after it.
  const firstRow = page.getByTestId('p7-beat-add-row').filter({ hasText: outside!.c.name }).first();
  await expect(firstRow).toContainText(outside!.c.territoryName ?? 'No ');
  expect(await axeScan(page)).toEqual([]);
  await page.getByRole('switch', { name: /All / }).click();
  await search.fill('zzzzqqxx');
  await expect(page.getByTestId('p7-beat-add-none')).toBeVisible();
  await search.fill('');

  // Add all unassigned → the impact preview shows before anything is saved; cancel keeps the pending order.
  await page.getByTestId('p7-beat-add-all').click();
  const impact = page.getByTestId('p7-beat-impact');
  await expect(impact).toBeVisible();
  await expect(page.getByTestId('p7-beat-impact-note')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(impact).toBeHidden();
  const list = page.getByTestId('p7-beat-customers');
  await expect(list).toContainText(fresh.name);
  await expect(page.getByTestId('p7-beat-save-seq')).toBeVisible();

  // Switching tabs keeps the pending order (M7).
  await page.getByRole('tab', { name: /Assignments/ }).click();
  await expect(page.getByTestId('p7-beat-pending-note')).toBeVisible();
  await page.getByRole('tab', { name: /not saved/ }).click();
  await expect(page.getByTestId('p7-beat-customers')).toContainText(fresh.name);

  // Leaving the page asks first; "Stay" keeps it, "Leave" goes.
  const crumb = page.getByRole('navigation', { name: /breadcrumb/i }).getByRole('link').first();
  await crumb.click();
  await expect(page.getByTestId('unsaved-stay')).toBeVisible();
  await page.getByTestId('unsaved-stay').click();
  await expect(page).toHaveURL(new RegExp(`/org/beats/${beat.id}`));
  await expect(page.getByTestId('p7-beat-customers')).toContainText(fresh.name);

  // Save through the preview: the new stop stays after a reload.
  await page.getByTestId('p7-beat-save-seq').click();
  await expect(impact).toBeVisible();
  await page.getByTestId('p7-beat-reason').fill('Add unassigned');
  await page.getByTestId('p7-beat-impact-confirm').click();
  await expect(impact).toBeHidden();
  await dismissToasts(page);
  await page.reload();
  await expectScreenReady(page);
  await expect(page.getByTestId('p7-beat-customers')).toContainText(fresh.name);

  // Unsaved change + leave → "Leave" navigates away.
  await page.getByTestId('p7-beat-down-1').click();
  await crumb.click();
  await page.getByTestId('unsaved-leave').click();
  await expect(page).toHaveURL(/\/org\/beats$/);
  expect(errors()).toEqual([]);
});

test('beat editor: move to position, keyboard drag, details from the header', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beats');
  await expectScreenReady(page);
  const { beat } = await scenario(page);
  await page.goto(`/org/beats/${beat.id}`);
  await expectScreenReady(page);
  const n = await page.locator('[data-testid^="p7-beat-cust-"]').count();
  expect(n).toBeGreaterThanOrEqual(3);
  const nameAt = async (i: number) => (await page.getByTestId(`p7-beat-cust-${i}`).locator('a, [data-testid="p7-beat-hidden-member"]').first().innerText()).trim();

  // Last → top in one action.
  const last = await nameAt(n);
  await page.getByTestId(`p7-beat-moveto-${n}`).click();
  await expect(page.getByTestId('p7-beat-moveto-dialog')).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p7-beat-moveto-top').click();
  await expect(page.getByTestId('p7-beat-cust-1')).toContainText(last);
  // Typed position: stop 1 → stop 2.
  await page.getByTestId('p7-beat-moveto-1').click();
  await page.getByTestId('p7-beat-moveto-dialog').getByRole('spinbutton').fill('2');
  await page.getByTestId('p7-beat-moveto-confirm').click();
  await expect(page.getByTestId('p7-beat-cust-2')).toContainText(last);
  await page.getByTestId('p7-beat-discard-seq').click();
  await expect(page.getByTestId('p7-beat-save-seq')).toBeHidden();

  // Keyboard drag: Space, ArrowDown, Space on the first handle leaves a pending order.
  const first = await nameAt(1);
  const handle = page.getByTestId('p7-beat-cust-1').getByRole('button', { name: /^Drag / });
  await handle.focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(250);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('p7-beat-cust-2')).toContainText(first);
  await expect(page.getByTestId('p7-beat-save-seq')).toBeVisible();
  await page.getByTestId('p7-beat-discard-seq').click();

  // "Edit details" sits in the page header and opens a dialog; closing it with changes asks first.
  await page.getByTestId('p7-beat-edit').click();
  const form = page.getByTestId('p7-beat-header-form');
  await expect(form).toBeVisible();
  await page.getByTestId('p7-beat-name').fill(`${beat.name} (edited)`);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: /Discard the changes/ })).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(form).toBeVisible();
  await page.getByTestId('p7-beat-header-save').click();
  await expect(page.getByTestId('p7-beat-impact')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await dismissToasts(page);
  expect(errors()).toEqual([]);
});
