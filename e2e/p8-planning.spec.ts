/**
 * Phase 8 web screens (PHASE8_CONTRACT §8; shapes §11.1–§11.6) against the in-browser mock: every planning screen
 * renders its states and is axe-clean (wcag22aa); the plan builder edits a draft with the keyboard alternatives
 * (move up / down, move to day, candidates by filter instead of the lasso), previews the impact and saves through the
 * §11.1 item endpoints; a manager decides a submitted plan on the approvals engine; targets explain EXCEEDS_PARENT
 * before saving; an exception carry-forward is previewed and applied; an absence is replanned with the wizard; an issue
 * gets a reply; the last week is closed (impact listed first) and shows frozen (§11.6);
 * daily plans are prepared from approved weeks and published (§11.2).
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, orgToday, shiftDay, trackErrors } from './helpers';

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
type Row = { id: string; status: string; kind: string; ownerUserId: string | null; itemCount: number; version: number; approvalRequestId: string | null };
type Detail = Row & { items: { id: string; date: string | null; customerName: string | null; itemType?: string; state?: string }[] };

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

async function clean(page: Page) {
  await dismissToasts(page);
  expect(await axeScan(page)).toEqual([]);
}

test('planning screens render and are axe-clean (org portal)', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  for (const path of [
    '/org/beat-plans',
    '/org/beat-plans?tab=changes',
    '/org/beat-plans/daily',
    '/org/week-closure',
    '/org/targets',
    '/org/targets?tab=achievement',
    '/org/exceptions',
    '/org/exceptions/replanning',
    '/org/issues',
  ]) {
    await page.goto(path);
    await expectScreenReady(page);
    await clean(page);
  }
  expect(errors()).toEqual([]);
});

test('manager portal opens the same planning screens', async ({ page }) => {
  await actAs(page, 'MANAGER');
  for (const path of ['/mgr/plan-builder', '/mgr/daily-plans', '/mgr/targets', '/mgr/exceptions', '/mgr/replanning', '/mgr/issues', '/mgr/week-closure']) {
    await page.goto(path);
    await expectScreenReady(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
});

test('plan builder: keyboard reorder and move, candidates by filter, impact preview, save, submit', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  const drafts = await api<Row[]>(page, 'GET', '/admin/plans?kind=WEEK&status=DRAFT&pageSize=50');
  const draft = drafts.find((r) => r.itemCount >= 2);
  expect(draft, 'a seeded draft weekly plan with 2+ items').toBeTruthy();
  const before = await api<Detail>(page, 'GET', `/admin/plans/${draft!.id}`);

  await page.goto(`/org/beat-plans/${draft!.id}`);
  await expectScreenReady(page);
  await expect(page.getByTestId('p8-builder-status')).toContainText(/draft/i);
  await clean(page);

  // Pick a day with two or more stops.
  const counts = new Map<string, number>();
  for (const i of before.items) if (i.date) counts.set(i.date, (counts.get(i.date) ?? 0) + 1);
  const day = [...counts.entries()].find(([, n]) => n >= 2)?.[0] ?? [...counts.keys()][0];
  await page.getByTestId(`p8-day-${day}`).click();
  const list = page.getByTestId('p8-builder-items');
  const firstName = (await list.locator('li').first().locator('.font-medium').first().textContent())?.trim() ?? '';
  // Keyboard alternative to dragging: move the first stop down.
  if ((counts.get(day) ?? 0) >= 2) {
    await page.getByTestId('p8-item-down-1').click();
    await expect(list.locator('li').nth(1)).toContainText(firstName);
  }
  await expect(page.getByTestId('p8-builder-dirty')).toBeVisible();

  // Candidates by filter (the keyboard alternative to the lasso): due for a visit, then add one.
  await page.getByTestId('p8-cand-due').click();
  const cand = page
    .getByTestId('p8-cand-list')
    .locator('li')
    .filter({ has: page.locator('input[type="checkbox"]:not([disabled])') })
    .first();
  if (await cand.count()) {
    await cand.locator('input[type="checkbox"]').check();
    await page.getByTestId('p8-cand-add').click();
  }

  // The candidate list is a keyboard-scrollable region (UI review H1).
  await expect(page.getByTestId('p8-cand-region')).toHaveAttribute('tabindex', '0');
  // Save: impact preview first, then one transactional edit with the reason (§11.9).
  await page.getByTestId('p8-builder-save').click();
  await expect(page.getByTestId('p8-impact')).toBeVisible();
  await expect(page.getByTestId('p8-impact-counts')).toBeVisible();
  await clean(page);
  await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByTestId('p8-builder-dirty')).toHaveCount(0);
  const after = await api<Detail & { versions: { action: string }[] }>(page, 'GET', `/admin/plans/${draft!.id}`);
  expect(after.version).toBeGreaterThan(before.version);
  expect(after.versions.map((v) => v.action)).toEqual(expect.arrayContaining(['EDITED_ITEMS']));
  expect(after.version, 'one write for the whole edit').toBe(before.version + 1);

  // Submit for approval.
  await page.getByTestId('p8-builder-submit').click();
  await expect(page.getByTestId('p8-impact')).toBeVisible();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Submit/ })
    .click();
  await expect(page.getByTestId('p8-builder-status')).toContainText(/submitted/i);
  expect(errors()).toEqual([]);
});

test('daily plans: prepare from approved weeks, publish the selection (§11.2)', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  const today = await orgToday(page);
  const weeks = await api<Row[]>(page, 'GET', '/admin/plans?kind=WEEK&pageSize=100');
  let date = '';
  for (const w of weeks.filter((x) => ['APPROVED', 'IN_PROGRESS'].includes(x.status))) {
    const d = await api<Detail>(page, 'GET', `/admin/plans/${w.id}`);
    date = d.items.map((i) => i.date ?? '').find((x) => x >= today) ?? '';
    if (date) break;
  }
  if (!date) test.skip(true, 'no approved weekly plan with work from today in the seed');
  await page.goto(`/org/beat-plans/daily?date=${date}`);
  await expectScreenReady(page);
  await page.getByTestId('p8-daily-generate').click();
  await page.getByTestId('action-confirm').click();
  await expect(page.getByTestId('p8-daily-generated')).toBeVisible();
  await page.getByRole('row').nth(1).getByRole('checkbox').check();
  await page.getByTestId('p8-daily-publish').click();
  await clean(page);
  await page.getByTestId('action-confirm').click();
  await expect(page.getByTestId('p8-daily-result')).toContainText(/1 daily plans published/);
  expect(errors()).toEqual([]);
});

test('targets: over-allocation is explained before saving (EXCEEDS_PARENT)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/targets');
  await expectScreenReady(page);
  await expect(page.getByTestId('p8-target-focus')).toBeVisible();
  // §11.9: the state and its moves come from the target workflow (a published target offers "Unpublish", and its
  // value is locked until it is back in draft).
  await expect(page.getByTestId('p8-target-focus')).toContainText('Published');
  await expect(page.getByTestId('p8-target-unpublish')).toBeVisible();
  await expect(page.getByTestId('p8-target-publish')).toHaveCount(0);
  await page.getByTestId('p8-target-set').click();
  await expect(page.getByRole('dialog').getByRole('spinbutton')).toBeDisabled();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^(Cancel|Go back)$/ })
    .first()
    .click();
  const inputs = page.getByTestId('p8-target-children').getByRole('spinbutton');
  if ((await inputs.count()) === 0) test.skip(true, 'the seeded root has no children to allocate to');
  await inputs.first().fill('999999999');
  await expect(page.getByTestId('p8-target-exceeds')).toBeVisible();
  await clean(page);
});

test('exceptions: an action is previewed before it runs', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/exceptions');
  await expectScreenReady(page);
  const row = page.getByRole('row').nth(1);
  await row.click();
  await expect(page.getByTestId('p8-exc-detail')).toBeVisible();
  await clean(page);
  const carry = page.getByTestId('p8-exc-act-CARRY_FORWARD');
  if (await carry.count()) {
    await carry.click();
    await expect(page.getByTestId('p8-exc-action')).toBeVisible();
    const preview = async () => {
      await page.getByTestId('p8-exc-preview').click();
      await expect(page.getByTestId('p8-exc-impact-carry')).toBeVisible();
    };
    await preview();
    // the sample plans move with today: on some days the outlet is planned on the suggested day already, which the
    // server refuses. Then a later day without it is taken, as the warning tells a person to.
    const date = page.getByTestId('p8-exc-action').locator('input[type=date]');
    for (let i = 0; i < 10 && (await page.getByTestId('p8-exc-impact-duplicate').count()); i++) {
      const next = new Date(`${await date.inputValue()}T00:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      await date.fill(next.toISOString().slice(0, 10));
      await preview();
    }
    await expect(page.getByTestId('p8-exc-impact-duplicate')).toHaveCount(0);
    await clean(page);
    await page.getByTestId('p8-exc-confirm').click();
    await expect(page.getByTestId('p8-exc-action')).toBeHidden();
    await expect(page.getByTestId('p8-exc-chain'), 'the carry-forward chain records the move').toBeVisible();
    await expect(page.getByTestId('p8-exc-act-CARRY_FORWARD'), 'an actioned exception has no more actions').toHaveCount(0);
  }
});

test('absence replanning: the wizard shows affected visits, team room and suggestions, then applies them', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/exceptions/replanning');
  await expectScreenReady(page);
  const today = await orgToday(page);
  let target: { userId: string; date: string } | null = null;
  for (const row of (await api<Row[]>(page, 'GET', '/admin/plans?kind=WEEK&pageSize=100')).filter((x) => ['APPROVED', 'IN_PROGRESS'].includes(x.status))) {
    const d = await api<Detail>(page, 'GET', `/admin/plans/${row.id}`);
    const it = d.items.find((i) => (i.date ?? '') >= today && i.itemType === 'VISIT' && i.state === 'PLANNED');
    if (it?.date && row.ownerUserId) {
      target = { userId: row.ownerUserId, date: it.date };
      break;
    }
  }
  test.skip(!target, 'no approved weekly plan with a planned visit from today');
  const ev = await api<{ id: string }>(page, 'POST', '/admin/replanning-events', { userId: target!.userId, fromDate: target!.date, toDate: target!.date, reason: 'Sick leave' });
  await page.goto(`/org/exceptions/replanning/${ev.id}`);
  await expectScreenReady(page);
  await expect(page.getByTestId('p8-replan-affected')).toBeVisible();
  await clean(page);
  await page.getByTestId('p8-replan-next').click();
  await expect(page.getByTestId('p8-replan-team')).toBeVisible();
  await clean(page);
  await page.getByTestId('p8-replan-next').click();
  await expect(page.getByTestId('p8-replan-plan')).toBeVisible();
  await expect(page.getByTestId('p8-replan-line').first()).toBeVisible();
  // Every line needs a person or a date: carry each forward a week when no suggestion filled it.
  const lines = page.getByTestId('p8-replan-line');
  const next = shiftDay(target!.date, 7);
  for (let i = 0; i < (await lines.count()); i++) {
    const date = lines.nth(i).locator('input[type="date"]');
    if ((await date.count()) && !(await date.inputValue())) await date.fill(next);
  }
  await clean(page);
  await page.getByTestId('p8-replan-apply').click();
  await expect(page.getByTestId('p8-replan-preview')).toBeVisible();
  await page.getByRole('dialog').getByRole('textbox').last().fill('Cover for sick leave');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Apply$/ })
    .click();
  await expect(page.getByTestId('p8-replan-preview')).toBeHidden();
  await expect(page.getByTestId('p8-replan-history')).toBeAttached();
  await page.getByTestId('p8-replan-close').click();
  await page.getByTestId('action-confirm').click();
  await expect(page.getByTestId('p8-replan-close')).toHaveCount(0);
  await clean(page);
});

test('week closure: somebody else is closing the week right now: said in words, and trying again closes it', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/week-closure');
  await expectScreenReady(page);
  await expect(page.getByTestId('p8-close-table')).toBeVisible();
  const close = page.getByTestId('p8-close-week');
  await expect(close).toBeEnabled();
  await page.evaluate(() => (window as unknown as { __bp: { weekBeingClosed(): void } }).__bp.weekBeingClosed());
  await close.click();
  await page.getByTestId('action-confirm').click();
  await expect(page.getByRole('dialog')).toContainText('Somebody is closing this week right now. Look again in a moment.');
  await expect(page.getByTestId('p8-close-frozen')).toHaveCount(0);
  await clean(page);
  await page.getByTestId('action-confirm').click();
  await expect(page.getByTestId('p8-close-frozen')).toBeVisible();
});

test('week closure: live summary of the last week, close with the impact listed, then frozen and in the closed list', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/week-closure');
  await expectScreenReady(page);
  await expect(page.getByTestId('p8-close-table')).toBeVisible();
  await expect(page.getByTestId('p8-close-totals')).toBeVisible();
  await clean(page);
  const close = page.getByTestId('p8-close-week');
  test.skip(!(await close.count()) || (await close.isDisabled()), 'the last ended week is already closed');
  await close.click();
  await expect(page.getByTestId('p8-close-impact')).toBeVisible();
  await clean(page);
  await page.getByTestId('action-confirm').click();
  await expect(page.getByTestId('p8-close-frozen')).toBeVisible();
  await expect(page.getByTestId('p8-close-week')).toHaveCount(0);
  await clean(page);
  await page.getByRole('tab', { name: 'Closed weeks' }).click();
  await expect(page.getByRole('row').nth(1)).toBeVisible();
  await clean(page);
});

test('issues: open a thread and reply', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/issues?box=all');
  await expectScreenReady(page);
  const first = page.getByRole('row').nth(1);
  await expect(first, 'the seeded stock-out issue').toBeVisible();
  await first.click();
  await expectScreenReady(page);
  await expect(page.getByTestId('p8-issue-thread')).toBeVisible();
  await page.getByTestId('p8-issue-comment').fill('Checked with the distributor — on it.');
  await page.getByTestId('p8-issue-send').click();
  await expect(page.getByTestId('p8-issue-thread')).toContainText('Checked with the distributor');
  await clean(page);
});

test('review fixes: menus reach daily publish and week closure, status labels are words, field users see their plans and targets', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  // UI review H4: Org Admin reaches daily publish from the plans header and the menu.
  await expect(page.getByTestId('p8-plans-daily-link')).toBeVisible();
  const sidebar = test.info().project.name === 'desktop';
  if (sidebar) await expect(page.getByRole('navigation').getByRole('link', { name: 'Daily plan publish' })).toBeVisible();
  // UI review H3: the status filter shows workflow labels, never message keys.
  const options = await page.getByTestId('p8-plan-status-filter').locator('option').allTextContents();
  expect(options.join('|')).not.toMatch(/p8\./);
  expect(options).toEqual(expect.arrayContaining(['Cancelled']));
  // UI review M10: level filters say "All", not "None".
  await expect(page.getByTestId('p8-plan-node')).toContainText('All');
  await page.getByTestId('p8-plans-daily-link').click();
  await expect(page).toHaveURL(/\/org\/beat-plans\/daily/);
  await expectScreenReady(page);
  await clean(page);

  // Code review M7 / UI review M1: field users open live "My plans" and "My targets" (no permission dead ends).
  await actAs(page, 'EMPLOYEE');
  await page.goto('/me/beat-plan');
  await expectScreenReady(page);
  await expect(page.getByTestId('page-denied')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/My/);
  await clean(page);
  await page.goto('/me/targets');
  await expectScreenReady(page);
  await expect(page.getByTestId('page-denied')).toHaveCount(0);
  await clean(page);

  // The retired manager approval page opens the plan builder; week closure is in the manager menu.
  await actAs(page, 'MANAGER');
  await page.goto('/mgr/beat-plans');
  await expect(page).toHaveURL(/\/mgr\/plan-builder/);
  await expectScreenReady(page);
  if (sidebar) await expect(page.getByRole('navigation').getByRole('link', { name: 'Week closure' })).toBeVisible();
  expect(errors()).toEqual([]);
});

test('exceptions: the bulk cancel dialog names the rows and its two buttons differ', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/exceptions');
  await expectScreenReady(page);
  const boxes = page.locator('tbody input[type="checkbox"]:not([disabled])');
  test.skip((await boxes.count()) < 2, 'fewer than two open exceptions');
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const cancel = page.getByTestId('p8-exc-bulk-CANCEL');
  test.skip(!(await cancel.count()), 'the selection has no cancel action');
  await cancel.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('p8-exc-bulk-rows').locator('li')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: 'Go back' })).toBeVisible();
  await expect(dialog.getByTestId('p8-exc-confirm')).toHaveText(/Cancel 2 /);
  await clean(page);
  await dialog.getByRole('button', { name: 'Go back' }).click();
  await expect(dialog).toBeHidden();
});

test('planned moves: reschedule a still-planned visit of a running week with a preview; history keeps a PLANNED_MOVE (§11.9 P8-B4)', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  const today = await orgToday(page);
  const weeks = await api<(Row & { periodEnd: string })[]>(page, 'GET', '/admin/plans?kind=WEEK&pageSize=100');
  let plan: (Detail & { periodEnd: string }) | null = null;
  let item: Detail['items'][number] | undefined;
  for (const w of weeks.filter((x) => ['APPROVED', 'IN_PROGRESS'].includes(x.status))) {
    const d = await api<Detail & { periodEnd: string }>(page, 'GET', `/admin/plans/${w.id}`);
    item = d.items.find((i) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= today && i.date < d.periodEnd);
    if (item) {
      plan = d;
      break;
    }
  }
  if (!plan || !item) test.skip(true, 'no running weekly plan with planned work before its last day in the seed');
  const next = shiftDay(item!.date!, 1);
  await page.goto(`/org/beat-plans/${plan!.id}`);
  await expectScreenReady(page);
  await page.getByTestId(`p8-day-${item!.date}`).click();
  const row = page
    .getByTestId('p8-builder-items')
    .locator('li')
    .filter({ hasText: item!.customerName ?? '' })
    .first();
  await row.getByRole('button', { name: /Reassign or reschedule/ }).click();
  await page.getByTestId('p8-move-date').fill(next);
  await page.getByTestId('p8-move-remark').fill('Customer asked for the next day');
  await page.getByTestId('p8-move-preview').click();
  await expect(page.getByTestId('p8-move-impact')).toBeVisible();
  await clean(page);
  await page.getByTestId('p8-move-confirm').click();
  await expect(page.getByTestId('p8-move-planned')).toHaveCount(0);
  const after = await api<Detail & { versions: { action: string }[] }>(page, 'GET', `/admin/plans/${plan!.id}`);
  expect(after.items.find((i) => i.id === item!.id)?.state).toBe('RESCHEDULED');
  expect(after.versions.map((v) => v.action)).toContain('ITEMS_MOVED');
  const moves = await api<{ kind: string; planItemId: string | null }[]>(page, 'GET', '/admin/exceptions?kind=PLANNED_MOVE&status=ACTIONED&pageSize=100');
  expect(moves.some((m) => m.planItemId === item!.id)).toBe(true);
  expect(errors()).toEqual([]);
});

test('planned moves: a reassignment an organization rule routes for approval shows the waiting toast and badge; nothing moves yet (P8-B4)', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  const today = await orgToday(page);
  const weeks = await api<Row[]>(page, 'GET', '/admin/plans?kind=WEEK&pageSize=100');
  let plan: Detail | null = null;
  let item: Detail['items'][number] | undefined;
  for (const w of weeks.filter((x) => ['APPROVED', 'IN_PROGRESS'].includes(x.status))) {
    const d = await api<Detail>(page, 'GET', `/admin/plans/${w.id}`);
    item = d.items.find((i) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= today);
    if (item) {
      plan = d;
      break;
    }
  }
  if (!plan || !item) test.skip(true, 'no running weekly plan with planned work in the seed');
  // Mock stand-in for an organization approval rule on entity carry_forward (action reassign).
  await page.evaluate(() => (window as unknown as { __bp: { moveApprovalRule(on: boolean): void } }).__bp.moveApprovalRule(true));
  try {
    await page.goto(`/org/beat-plans/${plan!.id}`);
    await expectScreenReady(page);
    await page.getByTestId(`p8-day-${item!.date}`).click();
    const row = () => page.getByTestId('p8-builder-items').locator('li').filter({ hasText: item!.customerName ?? '' }).first();
    await expect(row().getByTestId('p8-item-move-pending')).toHaveCount(0);
    await row().getByRole('button', { name: /Reassign or reschedule/ }).click();
    await page.getByTestId('p8-move-action').selectOption('REASSIGN');
    await page.getByTestId('p8-move-user').selectOption({ index: 1 });
    await page.getByTestId('p8-move-remark').fill('Covering while the owner is on leave');
    await page.getByTestId('p8-move-preview').click();
    await expect(page.getByTestId('p8-move-approval-note')).toBeVisible();
    await page.getByTestId('p8-move-confirm').click();
    await expect(page.getByText('The move is waiting for approval.')).toBeVisible();
    await expect(page.getByTestId('p8-move-planned')).toHaveCount(0);
    // The builder stays on the day being looked at after the reload.
    await expect(page.getByTestId(`p8-day-${item!.date}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(row().getByTestId('p8-item-move-pending')).toBeVisible();
    // The waiting item cannot be moved again.
    await expect(row().getByRole('button', { name: /Reassign or reschedule/ })).toHaveCount(0);
    await expect(page.getByTestId('p8-builder-moves-pending')).toBeVisible();
    await clean(page);
    // Nothing moved yet: the item is still planned; the PLANNED_MOVE waits with its approval request.
    const after = await api<Detail>(page, 'GET', `/admin/plans/${plan!.id}`);
    expect(after.items.find((i) => i.id === item!.id)?.state).toBe('PLANNED');
    const open = await api<{ planItemId: string | null; approvalRequestId: string | null }[]>(page, 'GET', '/admin/exceptions?kind=PLANNED_MOVE&status=OPEN&pageSize=100');
    expect(open.some((m) => m.planItemId === item!.id && m.approvalRequestId)).toBe(true);
    expect(errors()).toEqual([]);
  } finally {
    // The rule lives in this test's own browser context: once the page is closed (a timeout tears it down) the rule is
    // gone with it, and a clean-up error must not replace the test's first error. On an open page a failing clean-up
    // still fails the test.
    await page
      .evaluate(() => (window as unknown as { __bp: { moveApprovalRule(on: boolean): void } }).__bp.moveApprovalRule(false))
      .catch((e: unknown) => {
        if (!page.isClosed()) throw e;
      });
  }
});

test('moved work never disappears: a visit moved into a week without a plan waits; creating the plan takes it in (§11.10)', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  const today = await orgToday(page);
  const weeks = await api<(Row & { periodStart: string; periodEnd: string })[]>(page, 'GET', '/admin/plans?kind=WEEK&pageSize=100');
  let plan: (Detail & { periodEnd: string; ownerName: string | null }) | null = null;
  let item: Detail['items'][number] | undefined;
  for (const w of weeks.filter((x) => ['APPROVED', 'IN_PROGRESS'].includes(x.status) && x.periodEnd >= today)) {
    const next = shiftDay(w.periodEnd, 1);
    // The owner must have no plan for the next week (the work then waits).
    const theirs = await api<Row[]>(page, 'GET', `/admin/plans?kind=WEEK&ownerUserId=${w.ownerUserId}&from=${next}&to=${next}`);
    if (theirs.some((x) => x.status !== 'CANCELLED')) continue;
    const d = await api<Detail & { periodEnd: string; ownerName: string | null }>(page, 'GET', `/admin/plans/${w.id}`);
    item = d.items.find((i) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= today);
    if (item) {
      plan = d;
      break;
    }
  }
  if (!plan || !item) test.skip(true, 'no running weekly plan whose owner has no plan next week');
  const nextMonday = shiftDay(plan!.periodEnd, 1);
  await page.goto(`/org/beat-plans/${plan!.id}`);
  await expectScreenReady(page);
  await page.getByTestId(`p8-day-${item!.date}`).click();
  const row = page.getByTestId('p8-builder-items').locator('li').filter({ hasText: item!.customerName ?? '' }).first();
  await row.getByRole('button', { name: /Reassign or reschedule/ }).click();
  await page.getByTestId('p8-move-date').fill(nextMonday);
  await page.getByTestId('p8-move-remark').fill('Next week instead');
  await page.getByTestId('p8-move-preview').click();
  await expect(page.getByTestId('p8-move-impact')).toContainText('no weekly plan', { ignoreCase: true });
  await page.getByTestId('p8-move-confirm').click();
  await expect(page.getByTestId('p8-move-planned')).toHaveCount(0);
  await expect(page.getByTestId(`p8-day-${item!.date}`)).toHaveAttribute('aria-pressed', 'true');
  // Waiting for a plan: listed in the exceptions view.
  await page.goto('/org/exceptions?view=waiting');
  await expectScreenReady(page);
  const waiting = page.getByTestId('p8-waiting').getByRole('row').filter({ hasText: item!.customerName ?? '' }).first();
  await expect(waiting).toBeVisible();
  await clean(page);
  await waiting.getByTestId('p8-waiting-create').click();
  await expect(page).toHaveURL(/\/org\/beat-plans\/[^/]+$/);
  await expectScreenReady(page);
  const created = page.url().split('/').pop()!;
  expect(created).not.toBe(plan!.id);
  const d = await api<Detail>(page, 'GET', `/admin/plans/${created}`);
  expect(d.items.some((i) => i.customerName === item!.customerName && i.date === nextMonday)).toBe(true);
  const left = await api<{ customerName: string | null }[]>(page, 'GET', `/admin/carry-forwards?waiting=true&userId=${plan!.ownerUserId}`);
  expect(left.some((r) => r.customerName === item!.customerName)).toBe(false);
  expect(errors()).toEqual([]);
});

test('approvals: plan requests show the period in words, never an ISO week code (§11.10 B5)', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  // The admin submits a draft weekly plan with work: the request goes one level above its owner.
  const drafts = await api<Row[]>(page, 'GET', '/admin/plans?kind=WEEK&status=DRAFT&pageSize=100');
  let submitted: { id: string; approvalRequestId: string | null } | null = null;
  for (const d of drafts.filter((x) => x.itemCount > 0)) {
    submitted = await api<{ id: string; approvalRequestId: string | null }>(page, 'POST', `/admin/plans/${d.id}/transitions`, { action: 'submit', version: d.version }).catch(() => null);
    if (submitted?.approvalRequestId) break;
  }
  if (!submitted?.approvalRequestId) test.skip(true, 'no draft weekly plan to submit for approval in the sample data');
  await page.goto('/org/approvals?box=requested');
  await expectScreenReady(page);
  const rows = page.getByRole('row', { name: /Open the request/ });
  await expect(rows.first()).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/\b20\d\d-W\d\d\b/);
  await rows.first().click();
  await expect(page.getByTestId('ai-detail')).toBeVisible();
  await expect(page.getByTestId('ai-record-period')).toBeVisible();
  await expect(page.getByRole('dialog')).not.toContainText(/\b20\d\d-W\d\d\b/);
  expect(errors()).toEqual([]);
});

test('monthly plan: commitments are a measure and a value, compared with the target (P8-B5)', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org/beat-plans');
  await expectScreenReady(page);
  const months = await api<(Row & { editable?: boolean })[]>(page, 'GET', '/admin/plans?kind=MONTH&pageSize=50');
  let id = '';
  for (const m of months) {
    const d = await api<Detail & { editable: boolean }>(page, 'GET', `/admin/plans/${m.id}`);
    if (d.editable) {
      id = d.id;
      break;
    }
  }
  if (!id) {
    // No editable monthly plan in the seed: create this month's plan for the top of the reporting tree.
    const root = await api<{ subjectId: string }>(page, 'GET', '/admin/targets/achievement?periodKind=MONTH');
    const today = await orgToday(page);
    const created = await api<{ id: string }>(page, 'POST', '/admin/plans', { kind: 'MONTH', date: today, nodeId: root.subjectId }).catch(() => null);
    id = created?.id ?? '';
  }
  if (!id) test.skip(true, 'no editable monthly plan could be found or created');
  await page.goto(`/org/beat-plans/${id}`);
  await expectScreenReady(page);
  await expect(page.getByTestId('p8-month-editor')).toBeVisible();
  await page.getByTestId('p8-commitment-add').click();
  await expect(page.getByText('Choose a measure.')).toBeVisible();
  const metric = page.getByTestId('p8-commitment-metric');
  const code = await metric.locator('option').nth(1).getAttribute('value');
  await metric.selectOption(code!);
  await page.getByRole('spinbutton', { name: 'Value' }).fill('40');
  await page.getByTestId('p8-commitment-add').click();
  await expect(page.getByTestId(`p8-commit-row-${code}`)).toBeVisible();
  await page.getByTestId('p8-activity-title').fill('Festival display campaign');
  await page.getByTestId('p8-activity-add').click();
  await clean(page);
  await page.getByTestId('p8-builder-save').click();
  await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByTestId('p8-builder-dirty')).toHaveCount(0);
  const after = await api<Detail & { items: { itemType: string; metricCode: string | null; value: number | null; date: string | null; title: string | null }[] }>(page, 'GET', `/admin/plans/${id}`);
  expect(after.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ itemType: 'COMMITMENT', metricCode: code, value: 40, date: null }),
      expect.objectContaining({ itemType: 'ACTIVITY', title: 'Festival display campaign' }),
    ]),
  );
  expect(errors()).toEqual([]);
});
