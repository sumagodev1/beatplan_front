/**
 * PHASE10_CONTRACT §11.9.5 / §11.9.6 (own daily plans) on the web, against the in-browser mock:
 *  - the seeded rule `plan_daily_own` sends an own daily plan to the person's manager: it is in the approvals inbox
 *    and its count, and deciding it there or on the plan has the same result (published by the server at once,
 *    no Publish afterwards);
 *  - an organization without that rule: the plan waits on the plan, found with the `?waiting=1` filter (kept in the
 *    address) and approved there;
 *  - a plan whose day passed undecided was closed by the system: a clear state and no action.
 * Desktop and tablet projects; axe (wcag22aa) on every screen visited.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

type Row = { id: string; version: number; ownPlan?: boolean; origin?: string | null; canDecide?: boolean; ownerName: string | null; statusCategory: string; approvalRequestId: string | null; pendingApproval: boolean };
type Bp = {
  tenantApi(m: string, p: string, b?: unknown): Promise<unknown>;
  mockGrant(keys: string[], userId?: string): void;
  actAsUser(id: string): void;
  ownDayRule(on: boolean): void;
};
const api = <T>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;
const PUBLISHED = 'Approved and published automatically';

/** Own daily plans waiting in the inbox (as the Org Admin, who sees them all) with the approver of each. */
async function waitingInInbox(page: Page) {
  const rows = (await api<Row[]>(page, 'GET', '/admin/plans?kind=DAY&status=SUBMITTED&pageSize=100')).filter((r) => r.origin === 'OWN' && r.pendingApproval && r.approvalRequestId);
  const out: { row: Row; approver: string }[] = [];
  for (const row of rows) {
    const req = await api<{ steps: { approvers: { userId: string }[] }[] }>(page, 'GET', `/approvals/requests/${row.approvalRequestId}`);
    out.push({ row, approver: req.steps[0].approvers[0].userId });
  }
  return out;
}
async function becomeApprover(page: Page, userId: string) {
  await page.evaluate(([id]) => {
    const b = (window as unknown as { __bp: Bp }).__bp;
    b.mockGrant(['approval.inbox.view', 'approval.request.act'], id);
    b.actAsUser(id);
  }, [userId] as const);
}
const inboxCount = async (page: Page) => (await api<{ mine: number }>(page, 'GET', '/approvals/inbox/count')).mine;

async function expectPublishedOnThePlan(page: Page) {
  const note = page.getByTestId('p10-plan-own-note');
  await expect(note).toContainText(PUBLISHED);
  await expect(page.getByTestId('p8-builder-action-publish')).toHaveCount(0);
  await expect(page.getByTestId('p8-builder-approve')).toHaveCount(0);
}

test.describe('§11.9 own daily plans', () => {
  test('an Org Admin who is not the approver sees who it waits for, and no Approve / Reject (§11.9.7 canDecide)', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.goto('/org/beat-plans?kind=DAY&waiting=1');
    await expectScreenReady(page);
    const [first] = await waitingInInbox(page);
    expect(first.row.canDecide).toBe(false);
    const own = page.locator('tr', { has: page.getByTestId('p10-plan-own') }).filter({ hasText: first.row.ownerName ?? '' }).first();
    await expect(own.getByTestId('p10-plan-waiting-manager')).toHaveText('Waiting for the manager');
    await expect(own.getByTestId('p8-plan-approve')).toHaveCount(0);
    expect(await axeScan(page)).toEqual([]);
    await page.goto(`/org/beat-plans/${first.row.id}`);
    await expectScreenReady(page);
    await expect(page.getByTestId('p10-plan-waiting-manager')).toBeVisible();
    await expect(page.getByTestId('p8-builder-approve')).toHaveCount(0);
    await expect(page.getByTestId('p8-builder-reject')).toHaveCount(0);
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  test('the manager decides an own plan in the approvals inbox; the count drops and the plan is published', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.goto('/org/beat-plans');
    await expectScreenReady(page);
    const [first] = await waitingInInbox(page);
    expect(first, 'a seeded own daily plan waits in an approvals inbox').toBeTruthy();
    await becomeApprover(page, first.approver);
    await page.goto('/mgr/approvals');
    await expectScreenReady(page);
    const before = await inboxCount(page);
    expect(before).toBeGreaterThan(0);
    const row = page.getByTestId('ai-list').getByRole('row', { name: new RegExp(first.row.ownerName ?? 'Open the request') }).first();
    await expect(row).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await row.click();
    const detail = page.getByTestId('ai-detail');
    await expect(detail).toHaveAttribute('data-status', 'PENDING');
    await detail.getByTestId('ai-approve').click();
    await page.getByTestId('ai-confirm').click();
    await expect(detail).toHaveAttribute('data-status', 'APPROVED');
    await dismissToasts(page);
    expect(await inboxCount(page)).toBe(before - 1);

    await page.goto(`/mgr/plan-builder/${first.row.id}`);
    await expectScreenReady(page);
    await expectPublishedOnThePlan(page);
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  test('the approval of a daily plan lists its stops in order: customer, area, purpose, time (sim run 2 N4)', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.goto('/org/beat-plans');
    await expectScreenReady(page);
    const [first] = await waitingInInbox(page);
    expect(first, 'a seeded own daily plan waits in an approvals inbox').toBeTruthy();
    type Item = { itemType: string; customerName: string | null; sequence: number | null; date: string | null; state: string };
    const plan = await api<{ items: Item[] }>(page, 'GET', `/admin/plans/${first.row.id}`);
    const visits = plan.items
      .filter((i) => i.itemType === 'VISIT' && ['PLANNED', 'EXECUTED', 'MISSED', 'PENDING'].includes(i.state))
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || (a.sequence ?? 0) - (b.sequence ?? 0));
    expect(visits.length, 'the seeded plan has visits').toBeGreaterThan(0);
    await becomeApprover(page, first.approver);
    await page.goto(`/mgr/approvals?request=${first.row.approvalRequestId}`);
    const detail = page.getByTestId('ai-detail');
    await expect(detail).toHaveAttribute('data-status', 'PENDING');
    const stops = detail.getByTestId('ai-plan-stops');
    await expect(stops.getByRole('heading')).toHaveText(`Stops in order (${visits.length})`);
    const rows = stops.getByTestId('ai-plan-stop');
    await expect(rows).toHaveCount(visits.length);
    for (const [i, v] of visits.entries()) await expect(rows.nth(i)).toContainText(v.customerName ?? '');
    // words, never codes: no SCREAMING_CASE purpose code and no raw HH:MM:SS in a stop line
    for (const line of await rows.allInnerTexts()) expect(line).not.toMatch(/\b[A-Z]{2,}_[A-Z_]+\b|\d{2}:\d{2}:\d{2}/);
    // §11.11: the drawer title is the person and the day in words, never an ISO date
    const title = page.getByRole('dialog').getByRole('heading').first();
    await expect(title).toContainText(first.row.ownerName ?? '');
    await expect(title).not.toHaveText(/\d{4}-\d{2}-\d{2}/);
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  test('the manager decides an own plan from the plan itself, with the same result', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.goto('/org/beat-plans');
    await expectScreenReady(page);
    const [first] = await waitingInInbox(page);
    await becomeApprover(page, first.approver);
    await page.goto('/mgr/plan-builder?kind=DAY&waiting=1');
    await expectScreenReady(page);
    await expect(page.getByTestId('p10-plan-waiting')).toBeChecked();
    const own = page.locator('tr', { has: page.getByTestId('p10-plan-own') }).filter({ hasText: first.row.ownerName ?? '' });
    await expect(own.first()).toBeVisible();
    await expect(own.first().getByTestId('p10-plan-awaiting')).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    const before = await inboxCount(page);

    await own.first().getByTestId('p10-plan-own').click();
    await expect(page).toHaveURL(/\/mgr\/plan-builder\/[0-9a-f-]{36}/);
    await expectScreenReady(page);
    await expect(page.getByTestId('p10-plan-own-note')).toContainText('approvals inbox');
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('p8-builder-approve').click();
    await page.getByTestId('p8-decide-confirm').click();
    await dismissToasts(page);
    await expectPublishedOnThePlan(page);
    expect(await inboxCount(page)).toBe(before - 1);
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  test('an organization without the rule: the plan waits on the plan, found with ?waiting=1 and approved there', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.goto('/org/beat-plans');
    await expectScreenReady(page);
    // Stand-in for an organization whose own rules give no request: the rule off, the plan sent again.
    await page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.ownDayRule(false));
    const [first] = await waitingInInbox(page);
    const back = await api<Row>(page, 'POST', `/admin/plans/${first.row.id}/transitions`, { action: 'withdraw', version: first.row.version });
    const sent = await api<Row>(page, 'POST', `/admin/plans/${first.row.id}/transitions`, { action: 'submit', version: back.version });
    expect([sent.pendingApproval, sent.approvalRequestId]).toEqual([false, null]);

    await page.goto('/org/beat-plans?kind=DAY&waiting=1');
    await expectScreenReady(page);
    await expect(page.getByTestId('p10-plan-waiting')).toBeChecked();
    const own = page.locator('tr', { has: page.getByTestId('p10-plan-own') }).filter({ hasText: first.row.ownerName ?? '' });
    await expect(own.first().getByTestId('p10-plan-awaiting')).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await own.first().getByTestId('p10-plan-own').click();
    await expectScreenReady(page);
    await expect(page.getByTestId('p10-plan-own-note')).toContainText('there is no separate Publish step');
    await page.getByTestId('p8-builder-approve').click();
    await page.getByTestId('p8-decide-confirm').click();
    await dismissToasts(page);
    await expectPublishedOnThePlan(page);
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  test('a plan whose day passed undecided shows that it was closed automatically, with no action', async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    await page.goto('/org/beat-plans');
    await expectScreenReady(page);
    const closed = (await api<Row[]>(page, 'GET', '/admin/plans?kind=DAY&status=CANCELLED&pageSize=100')).filter((r) => r.origin === 'OWN');
    expect(closed.length).toBeGreaterThan(0);
    await page.goto(`/org/beat-plans/${closed[0].id}`);
    await expectScreenReady(page);
    await expect(page.getByTestId('p10-plan-expired')).toContainText('closed automatically');
    for (const id of ['p8-builder-approve', 'p8-builder-reject', 'p8-builder-action-publish', 'p8-builder-submit']) await expect(page.getByTestId(id)).toHaveCount(0);
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('p8-builder-versions').click();
    const versions = page.getByTestId('p8-versions');
    await expect(versions).toContainText('the day passed before the plan was approved');
    await expect(versions).not.toContainText('DAY_PASSED');
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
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
