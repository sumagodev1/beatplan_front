/**
 * Simulator round 3 on the web, against the in-browser mock (which follows the server's rules):
 *  - visit form answers keep the visit's customer: the submissions list names it and filters by it (`?customerId=`),
 *    and the drawer reads the answers as questions with the customer beside the person;
 *  - an expense claim says who decided it and why (list and detail), and the claimant's one notice carries the reason.
 * Desktop and tablet projects; axe (wcag22aa) on every screen visited.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; actAsUser(id: string): void };
const api = <T>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;

type Sub = { id: string; customerId: string | null; customerName: string | null };

test('visit form answers: the customer is named, filters the list, and stands beside the person in the answers', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/visits');
  await expectScreenReady(page);
  const all = await api<Sub[]>(page, 'GET', '/forms/visit_report/submissions?limit=200');
  const first = all.find((s) => s.customerId && s.customerName);
  expect(first, 'completed visits have answers about their customer').toBeTruthy();
  const about = all.filter((s) => s.customerId === first!.customerId);
  const server = await api<Sub[]>(page, 'GET', `/forms/visit_report/submissions?customerId=${first!.customerId}&limit=200`);
  // The first page holds the newest 200 answers only (the sample workspace has more), so the filtered list may also
  // hold older answers about the customer: it must hold every answer of the page about them, and nothing else.
  expect(server.every((s) => s.customerId === first!.customerId)).toBe(true);
  expect(server.map((s) => s.id)).toEqual(expect.arrayContaining(about.map((s) => s.id)));

  await page.goto('/org/studio/submissions?form=visit_report');
  await expectScreenReady(page);
  await expect(page.getByRole('row', { name: /Open the submission/ }).first()).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('sub-customer').filter({ hasText: first!.customerName! }).first().click();
  await expect(page).toHaveURL(new RegExp(`customer=${first!.customerId}`));
  await expect(page.getByTestId('sub-customer-filter')).toContainText(first!.customerName!);
  await expect(page.getByRole('row', { name: /Open the submission/ })).toHaveCount(Math.min(server.length, 50));
  await page.getByRole('row', { name: /Open the submission/ }).first().click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText(first!.customerName!);
  await expect(drawer.getByTestId('sub-value')).toContainText('Shelf share (%)');
  await expect(drawer.getByTestId('sub-value')).not.toContainText('shelfShare');
  expect(await axeScan(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await page.getByTestId('sub-customer-clear').click();
  await expect(page).not.toHaveURL(/customer=/);
  await expect(page.getByTestId('sub-customer-filter')).toHaveCount(0);
  expect(errors()).toEqual([]);
});

test('expense claims: who decided and why, in the list and the detail; the claimant’s one notice carries the reason', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/expenses');
  await expectScreenReady(page);
  type Claim = { id: string; number: string; status: string; userId: string; decisionComment: string | null; decidedByName: string | null };
  const claims = await api<Claim[]>(page, 'GET', '/admin/expense-claims?pageSize=100');
  const rejected = claims.find((c) => c.status === 'REJECTED' && c.decisionComment && c.decidedByName);
  expect(rejected, 'a seeded rejected claim with its reason').toBeTruthy();
  const row = page.getByRole('row').filter({ hasText: rejected!.number });
  await expect(row.getByTestId('p9-claim-reason')).toHaveText(rejected!.decisionComment!);
  expect(await axeScan(page)).toEqual([]);
  await page.goto(`/org/expenses?claim=${rejected!.id}`);
  const detail = page.getByTestId('p9-claim-detail');
  await expect(detail.getByTestId('p9-claim-decision')).toContainText(rejected!.decisionComment!);
  await expect(detail).toContainText(rejected!.decidedByName!);
  expect(await axeScan(page)).toEqual([]);
  await page.keyboard.press('Escape');

  // return a submitted claim with a reason: the list names it, and the claimant gets one notice with the reason
  const submitted = claims.find((c) => c.status === 'SUBMITTED');
  expect(submitted).toBeTruthy();
  await page.goto(`/org/expenses?claim=${submitted!.id}`);
  await page.getByTestId('p9-claim-act-return').click();
  await page.getByRole('dialog').last().getByLabel(/Comment|Reason/).fill('Add the toll receipt');
  await page.getByTestId('p9-claim-act-confirm').click();
  await expect(page.getByTestId('p9-claim-decision')).toContainText('Add the toll receipt');
  await dismissToasts(page);
  await page.evaluate((id) => (window as unknown as { __bp: Bp }).__bp.actAsUser(id), submitted!.userId);
  const mine = await api<{ title: string; body: string; link: { route: string; params: Record<string, unknown> } }[]>(page, 'GET', '/me/notifications?limit=10');
  const about = mine.filter((n) => n.link.route === 'expenses' && n.link.params.id === submitted!.id);
  expect(about.map((n) => n.title)).toEqual(['Expense claim returned']);
  expect(about[0].body).toContain('Add the toll receipt');
  expect(errors()).toEqual([]);
});
