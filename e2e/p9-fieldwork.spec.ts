/**
 * Phase 9 web screens (PHASE9_CONTRACT §10.9 / §10.11) against the in-browser mock: every field-execution screen renders
 * and is axe-clean (wcag22aa) in the organization, manager and employee portals; journeys — the bell opens the inbox
 * and marks read, a correction is approved from the queue, a leave request is applied for and approved, the live map
 * opens a timeline from the keyboard list, a visit detail shows its trail and carry-forward history, a task is assigned
 * and commented, a claim is approved with an item adjustment, a policy is added, and the employee attendance page has
 * no punch button (marking attendance is phone-only).
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, orgToday, shiftDay, trackErrors } from './helpers';

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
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

/** 21 org pages in two tests, so neither comes near the time limit on a busy machine (each about 25 s). */
const ORG_FIELD_PAGES = {
  'notifications, attendance and leave': [
    '/org/notifications',
    '/org/notifications?tab=prefs',
    '/org/notifications/settings',
    '/org/notifications/settings?tab=templates',
    '/org/notifications/settings?tab=channels',
    '/org/notifications/settings?tab=log',
    '/org/attendance',
    '/org/attendance?tab=register',
    '/org/attendance?tab=corrections',
    '/org/leave',
    '/org/leave?tab=calendar',
    '/org/leave?tab=balances',
  ],
  'tracking, visits, tasks and expenses': [
    '/org/tracking',
    '/org/tracking?tab=alerts',
    '/org/tracking/compliance',
    '/org/tracking/compliance?tab=audit',
    '/org/visits',
    '/org/tasks',
    '/org/expenses',
    '/org/expenses?tab=exports',
    '/org/expenses/policies',
  ],
};
for (const [part, paths] of Object.entries(ORG_FIELD_PAGES)) {
  test(`field screens render and are axe-clean (org portal: ${part})`, async ({ page }) => {
    const errors = trackErrors(page);
    await actAs(page, 'ORG');
    for (const path of paths) {
      await page.goto(path);
      await expectScreenReady(page);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await clean(page);
    }
    expect(errors()).toEqual([]);
  });
}

test('manager and employee portals open their field screens', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'MANAGER');
  for (const path of ['/mgr/team', '/mgr/location', '/mgr/attendance', '/mgr/leave', '/mgr/visits', '/mgr/tasks', '/mgr/expenses', '/mgr/notifications']) {
    await page.goto(path);
    await expectScreenReady(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await clean(page);
  }
  await actAs(page, 'EMPLOYEE');
  for (const path of ['/me/visits', '/me/tasks', '/me/attendance', '/me/leave', '/me/expenses', '/me/notifications']) {
    await page.goto(path);
    await expectScreenReady(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await clean(page);
  }
  expect(errors()).toEqual([]);
});

test('employee attendance: read-only register, no punch button, a correction request is sent', async ({ page }) => {
  await actAs(page, 'EMPLOYEE');
  await page.goto('/me/attendance');
  await expectScreenReady(page);
  await expect(page.getByRole('button', { name: /punch|check in/i })).toHaveCount(0);
  const ask = page.getByTestId('p9-my-corr');
  if (!(await ask.count())) return; // the persona holds no correction key
  await ask.click();
  const dialog = page.getByRole('dialog');
  // Review M3: times start empty (filled in the org time zone); the reason comes from the master.
  await expect(dialog.getByTestId('p9-corr-send')).toBeDisabled();
  await dialog.getByLabel('Check-out').fill('18:30');
  await dialog.getByTestId('p9-corr-reason').selectOption({ index: 1 });
  await dialog.getByTestId('p9-corr-send').click();
  // Sent, or the server explains why not (e.g. a correction already waiting for that day) — never a silent failure.
  await expect(page.getByText('Correction request sent').or(dialog.getByRole('alert'))).toBeVisible();
});

test('the bell shows the inbox and marks everything read', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org');
  await expectScreenReady(page);
  await page.getByTestId('p9-bell').click();
  const panel = page.getByTestId('p9-bell-panel');
  await expect(panel.getByTestId('p9-inbox')).toBeVisible();
  const readAll = panel.getByTestId('p9-inbox-readall');
  if (await readAll.isEnabled()) {
    await readAll.click();
    await expect(readAll).toBeDisabled();
  }
  const count = await api<{ unread: number }>(page, 'GET', '/me/notifications/count');
  expect(count.unread).toBe(0);
});

test('a pending correction is approved from the queue', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/attendance?tab=corrections');
  await expectScreenReady(page);
  const approve = page.getByTestId('p9-corr-approve').first();
  await expect(approve).toBeVisible();
  await approve.click();
  await page.getByTestId('p9-decide-confirm').click();
  await expect(page.locator('[aria-live="polite"]').getByText('Approved', { exact: true })).toBeVisible();
  await clean(page);
});

test('register: a day opens from the grid with the keyboard', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/attendance?tab=register');
  await expectScreenReady(page);
  const cell = page.getByTestId('p9-att-cell').first();
  await cell.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('p9-att-day')).toBeVisible();
  await clean(page);
});

test('register: an approver corrects a day on behalf (§11.12 H5) and cannot decide that filing', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/attendance?tab=register');
  await expectScreenReady(page);
  await page.getByTestId('p9-att-cell').first().click();
  await expect(page.getByTestId('p9-att-day')).toBeVisible();
  const fix = page.getByTestId('p9-att-correct-day');
  if (!(await fix.count()) || (await fix.isDisabled())) return; // the persona holds no approve key, or a correction waits
  await fix.click();
  const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('p9-corr-send') });
  await expect(dialog.getByTestId('p9-corr-onbehalf')).toBeVisible();
  // The times start from the day's shift; a day without one (leave, weekly off — the seed differs per day) needs them.
  for (const [label, time] of [['Check-in', '09:30'], ['Check-out', '18:30']] as const) {
    const field = dialog.getByLabel(label);
    if ((await field.count()) && !(await field.inputValue())) await field.fill(time);
  }
  await dialog.getByTestId('p9-corr-reason').selectOption({ index: 1 });
  await dialog.getByTestId('p9-corr-send').click();
  await expect(page.getByText(/sent for approval/).or(dialog.getByRole('alert'))).toBeVisible();
  await clean(page);
});

test('my attendance: the month of my own days (GET /me/attendance)', async ({ page }) => {
  await actAs(page, 'EMPLOYEE');
  await page.goto('/me/attendance');
  await expectScreenReady(page);
  await expect(page.getByTestId('p9-my-att').or(page.getByTestId('denied-state'))).toBeVisible();
  await clean(page);
});

test('leave: the employee applies, the organization approves', async ({ page }) => {
  await actAs(page, 'EMPLOYEE');
  await page.goto('/me/leave');
  await expectScreenReady(page);
  const apply = page.getByTestId('p9-leave-apply');
  if (!(await apply.count())) return;
  await apply.click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('p9-leave-type').selectOption({ index: 1 });
  await dialog.getByTestId('p9-leave-reason').fill('Family function');
  await dialog.getByTestId('p9-leave-send').click();
  await expect(page.getByText('Leave request sent').or(dialog.getByRole('alert'))).toBeVisible();

  await actAs(page, 'ORG');
  await page.goto('/org/leave');
  await expectScreenReady(page);
  const approve = page.getByTestId('p9-leave-approve').first();
  await expect(approve).toBeVisible();
  await approve.click();
  await page.getByTestId('p9-decide-confirm').click();
  await expect(page.locator('[aria-live="polite"]').getByText('Approved', { exact: true })).toBeVisible();
});

test('live map: the people list opens a timeline (keyboard alternative to the map)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/tracking');
  await expectScreenReady(page);
  await expect(page.getByTestId('p9-trk-live')).toBeVisible();
  await page.getByTestId('p9-trk-open-timeline').first().click();
  await expect(page).toHaveURL(/tab=timeline/);
  // Before the first check-in after midnight the day has no locations yet: the empty state (shown in two places).
  await expect(page.getByTestId('p9-trk-distance').or(page.getByText('No locations on this day')).first()).toBeVisible();
  await clean(page);
});

test('live list and team: visits read as planned done of planned, unplanned ones apart (sim run 2)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/tracking');
  await expectScreenReady(page);
  type Live = { userId: string; userName: string; visits: { done: number; planned: number; plannedDone: number; unplannedDone: number } };
  const rows = await api<Live[]>(page, 'GET', '/admin/tracking/live');
  expect(rows.length).toBeGreaterThan(0);
  for (const r of rows) expect(r.visits.plannedDone + r.visits.unplannedDone, 'the split adds up to done').toBe(r.visits.done);
  const text = (v: Live['visits']) =>
    !v.planned ? (v.unplannedDone ? `No plan, ${v.unplannedDone} unplanned` : '0 of 0 planned') : `${v.plannedDone} of ${v.planned} planned${v.unplannedDone ? `, ${v.unplannedDone} unplanned` : ''}`;
  const live = page.getByTestId('p9-trk-live');
  const someone = rows.find((r) => r.visits.planned > 0) ?? rows[0];
  await expect(live.getByRole('row', { name: new RegExp(someone.userName) }).first()).toContainText(text(someone.visits));
  // never the old "done/planned" pair
  await expect(live.getByText(/^\d+\/\d+$/)).toHaveCount(0);
  await clean(page);
});

test('visit detail: event trail and carry-forward history', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/visits');
  await expectScreenReady(page);
  const link = page.getByTestId('p9-visit-link').first();
  if (!(await link.count())) {
    // Before the first visit of the day (e.g. after midnight): yesterday's visits.
    const date = page.getByTestId('p9-visit-date');
    await date.fill(shiftDay(await date.inputValue(), -1));
    await expectScreenReady(page);
  }
  if (!(await link.count())) {
    await expect(page.getByText('No visits').first()).toBeVisible();
    return;
  }
  await link.click();
  await expect(page.getByTestId('p9-visit-detail')).toBeVisible();
  await expect(page.getByTestId('p9-visit-trail')).toBeVisible();
  await expect(page.getByTestId('p9-visit-history')).toBeVisible();
  await clean(page);
});

test('visit detail: the purpose form reads as questions and answers, with the photo and signature as pictures (sim run 2 N1)', async ({ page }) => {
  await actAs(page, 'ORG');
  const today = await orgToday(page);
  const from = shiftDay(today, -30);
  const rows = await api<{ id: string; status: string }[]>(page, 'GET', `/admin/visits?from=${from}&to=${today}&status=COMPLETED&pageSize=5`);
  const done = rows.find((r) => r.status === 'COMPLETED');
  expect(done, 'the sample data has a completed visit').toBeTruthy();
  await page.goto(`/org/visits/${done!.id}`);
  await expectScreenReady(page);
  const card = page.getByTestId('p9-visit-form');
  await expect(card).toBeVisible();
  // question labels of the form version, readable answers
  for (const [label, answer] of [['Shelf share (%)', '35'], ['Stock available', 'Yes'], ['Display', 'Good'], ['Remarks', 'Display set up']] as const)
    await expect(card.getByText(label, { exact: true }).locator('xpath=following-sibling::dd')).toContainText(answer);
  // pictures: the shelf photo and the signature are shown as images and open in the viewer
  await expect(page.getByTestId('p9-visit-answer-shelf-thumb')).toBeVisible();
  await expect(page.getByTestId('p9-visit-answer-sign-thumb')).toBeVisible();
  await expect(page.getByAltText('Owner signature', { exact: false })).toBeVisible();
  // no keys, no file ids, no raw values
  const text = (await card.innerText()).toLowerCase();
  for (const raw of ['shelfshare', 'stockavailable', 'nextvisit', 'true', 'good,']) expect(text).not.toContain(raw);
  expect(await card.innerText()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  await page.getByTestId('p9-visit-answer-sign-view').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await clean(page);
});

test('tasks: assign to a person, comment in the detail', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/tasks');
  await expectScreenReady(page);
  await page.getByTestId('p9-task-new').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('p9-task-title').fill('Check the shelf display');
  await dialog.getByTestId('p9-task-category').selectOption({ index: 1 });
  const person = dialog.getByTestId('p9-task-person');
  await expect(person.locator('option')).not.toHaveCount(1);
  await person.selectOption({ index: 1 });
  await dialog.getByTestId('p9-task-create').click();
  // UI review M13: the count is pluralised and uses the employee term ("Assigned to 1 employee").
  await expect(page.getByText(/^Assigned to 1 \w+$/)).toBeVisible();
  await page.getByTestId('p9-task-open').filter({ hasText: 'Check the shelf display' }).first().click();
  const drawer = page.getByTestId('p9-task-detail');
  await expect(drawer).toBeVisible();
  await page.getByLabel('Add a comment').fill('Please add a photo of the shelf');
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(drawer).toContainText('Please add a photo of the shelf');
  await clean(page);
});

test('tasks: escalate needs a comment; with nobody above the 409 NO_ESCALATION_TARGET reads as words (§11.13)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/tasks');
  await expectScreenReady(page);
  await page.getByTestId('p9-task-new').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('p9-task-title').fill('Escalate the display');
  await dialog.getByTestId('p9-task-category').selectOption({ index: 1 });
  await dialog.getByTestId('p9-task-person').selectOption({ index: 1 });
  await dialog.getByTestId('p9-task-create').click();
  await page.getByTestId('p9-task-open').filter({ hasText: 'Escalate the display' }).first().click();
  await expect(page.getByTestId('p9-task-detail')).toBeVisible();
  await page.getByTestId('p9-task-act-escalate').click();
  const act = page.getByRole('dialog').filter({ has: page.getByTestId('p9-task-act-confirm') });
  await expect(act.getByTestId('p9-task-act-confirm')).toBeDisabled();
  await act.getByRole('textbox').fill('The customer asked for a manager');
  await act.getByTestId('p9-task-act-confirm').click();
  await expect(act).toContainText('nobody above to escalate');
  await clean(page);
});

test('policy: future flags are off and "coming later"; notification.staleAfterHours is editable (§11.13)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/settings?tab=policies');
  await expectScreenReady(page);
  for (const path of ['attendance.faceMatch', 'tracking.routePlayback', 'tasks.autoEscalate', 'tasks.recurring', 'tasks.subTasks', 'notification.digest']) {
    const row = page.getByTestId(`policy-row-${path}`);
    await expect(row.getByTestId('policy-future')).toHaveText('Coming later');
    await expect(row.getByRole('switch')).toBeDisabled();
    await expect(row).not.toContainText('(future)');
  }
  await expect(page.getByTestId('policy-row-notification.staleAfterHours').getByRole('spinbutton')).toBeEnabled();
  await clean(page);
});

test('expenses: approve a claim with an item adjustment; add a policy', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/expenses');
  await expectScreenReady(page);
  const claims = await api<{ id: string; status: string; userId: string }[]>(page, 'GET', '/admin/expense-claims?pageSize=50');
  const submitted = claims.find((c) => c.status === 'SUBMITTED');
  if (submitted) {
    await page.goto(`/org/expenses?claim=${submitted.id}`);
    const detail = page.getByTestId('p9-claim-detail');
    await expect(detail).toBeVisible();
    const approve = page.getByTestId('p9-claim-act-approve');
    if (await approve.count()) {
      const first = detail.getByRole('spinbutton').first();
      if (await first.count()) {
        await first.fill('1');
      }
      await approve.click();
      const dialog = page.getByRole('dialog').last();
      await dialog.getByLabel(/Comment/).fill('Capped as per policy');
      await page.getByTestId('p9-claim-act-confirm').click();
      await expect(page.getByText('Claim updated')).toBeVisible();
    }
    await page.keyboard.press('Escape');
  }
  await page.goto('/org/expenses/policies');
  await expectScreenReady(page);
  await page.getByTestId('p9-policy-new').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('p9-policy-code').fill('E2E_CAP');
  await dialog.getByTestId('p9-policy-name').fill('E2E daily cap');
  await dialog.getByTestId('p9-policy-type').selectOption({ index: 1 });
  await dialog.getByTestId('p9-policy-save').click();
  await expect(page.getByText('Policy saved')).toBeVisible();
  await expect(page.getByTestId('p9-policies')).toContainText('E2E daily cap');
});
