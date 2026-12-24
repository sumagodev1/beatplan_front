/**
 * Opt-in Phase 8 smoke of the planning screens against the REAL backend (Playwright project `live`; code review M16).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… [E2E_MANAGER_IDENTIFIER=… E2E_MANAGER_PASSWORD=…] \
 *     npx playwright test --project=live --workers=1 e2e/live/planning.live.spec.ts
 *
 * ⚠ IT CHANGES THE ORGANIZATION'S DATA, AND MOST OF IT IS NOT UNDONE. Run it only against a throw-away organization
 * (the seeded DEMO one on a local backend), never against data anybody needs. What stays behind (also in e2e/README.md):
 * - every test signs in: new sessions and sign-in audit entries for the Org Admin (and the manager, if given);
 * - the planned-move tests reassign two still-planned visits of a running weekly plan: they become REASSIGNED, with a
 *   follow-up item on the receiver's weekly plan and carry-forward records — nothing of this is reversed;
 * - they may create a DRAFT weekly plan for the receiver (`POST /admin/plans`) that is never removed;
 * - they create, change and publish the approval rule `e2e_move_approval` on entity `carry_forward`; rules cannot be
 *   deleted, so it stays with all its versions, only DEACTIVATED at the end;
 * - one approval request stays APPROVED by the admin, and one PLANNED_MOVE exception is left ACTIONED;
 * - audit entries for all of the above.
 * `finally` only deactivates the rule and rejects a request still waiting; it restores nothing else.
 *
 * Read-only part, serial (one sign-in per person, well under the 20 / min sign-in limit): an Org Admin of E2E_ORG_CODE
 * (default DEMO, the `seed-demo-planning.ts` data) opens plans, a weekly plan in the builder, daily publish, targets,
 * exceptions (with an action preview — nothing is applied), replanning, issues and week closure; each screen must load
 * without an error state and show words, never message keys or raw period codes. With manager credentials the Manager
 * portal's team targets open on the manager's own share (no "Not found"). Credentials come from the environment only —
 * never commit them.
 *
 * Planned moves (P8-B4): (a) a reassignment through the person picker of a running week — the item becomes REASSIGNED
 * and lands on the receiver's weekly plan; (b) with the temporary approval rule above (the admin as approver) a
 * reassignment waits for approval (toast + badge), is approved through the API and then applies.
 */
import { expect, installLoadRecovery, test, type Browser, type Page } from '../fixtures';
import { expectScreenReady, orgToday as appToday } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const MANAGER_ID = process.env.E2E_MANAGER_IDENTIFIER ?? '';
const MANAGER_PASSWORD = process.env.E2E_MANAGER_PASSWORD ?? PASSWORD;
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD, 'Live planning smoke: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
test.describe.configure({ mode: 'serial' });

async function signIn(browser: Browser, identifier: string, password: string, home: RegExp): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await installLoadRecovery(page, test.info());
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(home, { timeout: 20_000 });
  return page;
}

/** Opens a screen; fails on an error state, a missing endpoint, a message key or a raw period code. */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  const err = page.getByTestId('error-state');
  if (await err.count()) throw new Error(`error state on ${path}: ${(await err.first().innerText()).replace(/\s+/g, ' ')}`);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${path}`).toHaveCount(0);
  const text = await page.locator('main').innerText();
  expect(text, `message key on ${path}`).not.toMatch(/\bp8\.[a-z]+\.[A-Za-z_.]+/);
  expect(text, `raw period code on ${path}`).not.toMatch(/\b20\d\d-W\d\d\b/);
}

let admin: Page;

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
const call = <T = Record<string, unknown>>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  admin = await signIn(browser, ADMIN_ID, PASSWORD, /\/org(\/|$)/);
  await admin.waitForFunction(() => '__bp' in window);
});

test('plans: workflow status labels, daily publish reachable, a weekly plan opens in the builder', async () => {
  await visit(admin, '/org/beat-plans');
  // §11.9: the filter lists the states of the published plan workflow (GET /admin/plans/states), as words.
  const options = await admin.getByTestId('p8-plan-status-filter').locator('option').allTextContents();
  expect(options.join('|')).not.toMatch(/p8\./);
  expect(options.length).toBeGreaterThan(3);
  await expect(admin.getByTestId('p8-plans-daily-link')).toBeVisible();
  const first = admin.getByRole('row').nth(1);
  if (await first.count()) {
    await first.click();
    await expectScreenReady(admin);
    await expect(admin.getByTestId('p8-builder-status')).toBeVisible();
    await expect(admin.getByTestId('p8-cand-region')).toHaveAttribute('tabindex', '0');
  }
  await visit(admin, '/org/beat-plans/daily');
});

test('targets: month and week, human period labels', async () => {
  await visit(admin, '/org/targets');
  await expect(admin.locator('main')).not.toContainText(/\b20\d\d-\d\d\b · /);
  await visit(admin, '/org/targets?kind=WEEK');
  await visit(admin, '/org/targets?tab=achievement');
});

test('exceptions: counts, detail actions from the server, preview only', async () => {
  const counts = admin.waitForResponse((r) => r.url().includes('/admin/exceptions/counts'));
  await visit(admin, '/org/exceptions');
  expect((await counts).status()).toBe(200);
  const row = admin.getByRole('row').nth(1);
  if (await row.count()) {
    await row.click();
    await expect(admin.getByTestId('p8-exc-detail')).toBeVisible();
    const carry = admin.getByTestId('p8-exc-act-CARRY_FORWARD');
    if (await carry.count()) {
      await carry.click();
      await admin.getByTestId('p8-exc-preview').click();
      await expect(admin.getByTestId('p8-exc-impact')).toBeVisible();
      // Read-only: leave without applying.
      await admin.getByRole('dialog').getByRole('button', { name: /^(Cancel|Go back)$/ }).first().click();
    }
  }
  await visit(admin, '/org/exceptions/replanning');
  await visit(admin, '/org/issues');
  // §11.10: moved work waiting for a plan (GET /admin/carry-forwards?waiting=true) has its own view.
  const waiting = admin.waitForResponse((r) => r.url().includes('/admin/carry-forwards') && r.url().includes('waiting=true'));
  await visit(admin, '/org/exceptions?view=waiting');
  expect((await waiting).status()).toBe(200);
  await expect(admin.getByTestId('p8-waiting')).toBeVisible();
});

test('approvals: plan requests read "<owner> · <period in words>", never an ISO week / month code (§11.10 B5)', async () => {
  for (const box of ['mine', 'requested', 'decided']) await visit(admin, `/org/approvals?box=${box}`);
});

test('week closure: summary and closed weeks with human labels', async () => {
  await visit(admin, '/org/week-closure');
  await admin.getByRole('tab', { name: 'Closed weeks' }).click();
  await expectScreenReady(admin);
  await expect(admin.locator('main')).not.toContainText(/\b20\d\d-W\d\d\b/);
});

test('manager: team targets open on the manager’s share, never "Not found"', async ({ browser }) => {
  test.skip(!MANAGER_ID, 'set E2E_MANAGER_IDENTIFIER for the manager part');
  const manager = await signIn(browser, MANAGER_ID, MANAGER_PASSWORD, /\/mgr(\/|$)/);
  await visit(manager, '/mgr/targets');
  await expect(manager.getByText('It may have been removed')).toHaveCount(0);
  // §11.9: a manager below the target's node never sees the parent value — only their share (if any target is open).
  if (await manager.getByTestId('p8-target-focus').count()) {
    const share = manager.getByTestId('p8-target-share-only');
    if (await share.count()) await expect(manager.getByTestId('p8-target-up')).toHaveCount(0);
  }
  await visit(manager, '/mgr/plan-builder');
  await visit(manager, '/mgr/week-closure');
});

/* ───────────── planned moves (P8-B4): reassign through the picker; the approval-pending path ───────────── */

type Item = { id: string; date: string | null; itemType: string; state: string; customerId: string | null; customerName: string | null };
type PlanRow = { id: string; kind: string; status: string; ownerUserId: string | null; periodStart: string; periodEnd: string };
type PlanFull = PlanRow & { version: number; items: Item[] };
type UserRow = { id: string; name: string; employeeCode: string | null; roleKeys?: string[] };
type ExRow = { id: string; planItemId: string | null; status: string; approvalRequestId: string | null };

const RULE = 'e2e_move_approval';
const WHY = 'Live e2e: planned-move approval check';
let orgToday = '';
let week: PlanFull | null = null;
let receiver: UserRow | null = null;

/** A running weekly plan with still-planned visits from today, and another active person in scope sharing the owner's role. */
async function findMoveSetup() {
  if (week && receiver) return;
  // "Today" computed independently of the app: the organization's zone from the server, the page's clock, Intl here.
  const zone = (await call<{ tenant: { timezone: string } }>(admin, 'GET', '/auth/me')).tenant.timezone;
  const now = await admin.evaluate(() => Date.now());
  orgToday = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
  // …and the app must agree with it (a wrong app day fails here instead of being taken as the truth).
  expect(await appToday(admin), `the app's day is the organization's day in ${zone}`).toBe(orgToday);
  const rows = await call<PlanRow[]>(admin, 'GET', '/admin/plans?kind=WEEK&pageSize=100');
  // The running week first (today inside its period), then later approved weeks.
  const running = rows
    .filter((x) => ['APPROVED', 'IN_PROGRESS'].includes(x.status) && x.periodEnd >= orgToday)
    .sort((a, b) => Number(b.periodStart <= orgToday) - Number(a.periodStart <= orgToday) || a.periodStart.localeCompare(b.periodStart));
  for (const r of running) {
    const d = await call<PlanFull>(admin, 'GET', `/admin/plans/${r.id}`);
    if (d.items.filter((i) => movable(i)).length >= 2) {
      week = d;
      break;
    }
  }
  if (!week) return;
  const users = await call<UserRow[]>(admin, 'GET', '/admin/users?status=ACTIVE&pageSize=100');
  const owner = users.find((u) => u.id === week!.ownerUserId);
  const me = (await call<{ user: { id: string } }>(admin, 'GET', '/auth/me')).user.id;
  receiver = users.find((u) => u.id !== week!.ownerUserId && u.id !== me && (u.roleKeys ?? []).some((k) => (owner?.roleKeys ?? []).includes(k))) ?? null;
}
/** Opens a plan in the builder (no error state). */
async function openPlan(id: string) {
  await admin.goto(`/org/beat-plans/${id}`);
  await expectScreenReady(admin);
  await expect(admin.getByTestId('error-state')).toHaveCount(0);
  await expect(admin.getByTestId('p8-builder-status')).toBeVisible();
}
const movable = (i: Item) => i.itemType === 'VISIT' && i.state === 'PLANNED' && i.date !== null && i.date >= orgToday;

/**
 * The receiver needs a weekly plan of that week: the server places the follow-up only into an existing weekly plan
 * (without one the moved work lives only in the carry-forward record). Creates a draft one when missing.
 */
async function ensureReceiverWeek(item: Item, to: UserRow) {
  const rows = await call<PlanRow[]>(admin, 'GET', `/admin/plans?kind=WEEK&ownerUserId=${to.id}&from=${item.date}&to=${item.date}&pageSize=5`);
  if (rows.some((r) => !['CANCELLED', 'COMPLETED'].includes(r.status))) return;
  await call(admin, 'POST', '/admin/plans', { kind: 'WEEK', date: item.date, ownerUserId: to.id });
}

/** Opens the plan on the item's day and reassigns it to the receiver through the person picker (search + choose). */
async function reassignInUi(item: Item, to: UserRow, remark: string) {
  await openPlan(week!.id);
  await admin.getByTestId(`p8-day-${item.date}`).click();
  const row = admin.getByTestId('p8-builder-items').locator('li').filter({ hasText: item.customerName ?? '' }).first();
  await row.getByRole('button', { name: /Reassign or reschedule/ }).click();
  const dialog = admin.getByRole('dialog');
  await admin.getByTestId('p8-move-action').selectOption('REASSIGN');
  await dialog.getByPlaceholder('Search by name or mobile').fill(to.name);
  const picker = admin.getByTestId('p8-move-user');
  await expect(picker.locator(`option[value="${to.id}"]`)).toHaveCount(1);
  await picker.selectOption(to.id);
  await admin.getByTestId('p8-move-remark').fill(remark);
  await admin.getByTestId('p8-move-preview').click();
  await expect(admin.getByTestId('p8-move-impact')).toBeVisible();
  await admin.getByTestId('p8-move-confirm').click();
  await expect(admin.getByTestId('p8-move-planned')).toHaveCount(0, { timeout: 20_000 });
}

/** The receiver's weekly plan of that day holds a planned follow-up of the customer. */
async function expectOnReceiverPlan(item: Item, to: UserRow) {
  const rows = await call<PlanRow[]>(admin, 'GET', `/admin/plans?kind=WEEK&ownerUserId=${to.id}&from=${item.date}&to=${item.date}&pageSize=5`);
  const theirs = rows.find((r) => r.status !== 'CANCELLED');
  expect(theirs, `a weekly plan of ${to.name} for ${item.date}`).toBeTruthy();
  const d = await call<PlanFull>(admin, 'GET', `/admin/plans/${theirs!.id}`);
  expect(d.items.some((i) => i.customerId === item.customerId && i.date === item.date && i.state === 'PLANNED')).toBe(true);
  // …and the builder shows it on that day.
  await openPlan(theirs!.id);
  await admin.getByTestId(`p8-day-${item.date}`).click();
  await expect(admin.getByTestId('p8-builder-items').locator('li').filter({ hasText: item.customerName ?? '' }).first()).toBeVisible();
}

type Rule = { key: string; status: string; version: number };
const getRule = (): Promise<Rule | null> => call<Rule>(admin, 'GET', `/admin/studio/approval-rules/${RULE}`).catch(() => null);
async function deactivateRule() {
  const r = await getRule();
  if (r && r.status === 'ACTIVE') await call(admin, 'POST', `/admin/studio/approval-rules/${RULE}/deactivate`, { version: r.version, reason: WHY });
}

test('planned move: reassign a still-planned visit of a running week through the person picker (P8-B4)', async () => {
  test.setTimeout(120_000);
  await deactivateRule(); // a rule left over from an interrupted run would route this move for approval
  await findMoveSetup();
  test.skip(!week || !receiver, 'no running weekly plan with planned work, or no second person with the owner’s role');
  const item = week!.items.find(movable)!;
  await ensureReceiverWeek(item, receiver!);
  await reassignInUi(item, receiver!, 'Live e2e: covering this visit');
  const after = await call<PlanFull>(admin, 'GET', `/admin/plans/${week!.id}`);
  expect(after.items.find((i) => i.id === item.id)?.state).toBe('REASSIGNED');
  await expectOnReceiverPlan(item, receiver!);
});

test('planned move: an organization rule routes the reassignment for approval; approved, it applies (P8-B4)', async () => {
  test.setTimeout(180_000);
  week = null; // re-read: the first move changed the plan
  await findMoveSetup();
  test.skip(!week || !receiver, 'no running weekly plan with planned work, or no second person with the owner’s role');
  const me = (await call<{ user: { id: string } }>(admin, 'GET', '/auth/me')).user.id;
  const definition = {
    triggerActions: ['reassign', 'carry_forward'],
    priority: 100,
    steps: [{ route: { type: 'USERS', userIds: [me] } }],
    selfApproval: 'ALLOWED',
  };
  let requestId: string | null = null;
  try {
    // Temporary rule: create (or reuse the inactive one of an earlier run), publish, make sure it is active.
    let rule = await getRule();
    if (!rule) rule = await call<Rule>(admin, 'POST', '/admin/studio/approval-rules', { key: RULE, labels: { en: 'E2E planned moves' }, entityKey: 'carry_forward', definition, reason: WHY });
    else rule = await call<Rule>(admin, 'PATCH', `/admin/studio/approval-rules/${RULE}`, { definition, version: rule.version, reason: WHY });
    rule = await call<Rule>(admin, 'POST', `/admin/studio/approval-rules/${RULE}/publish`, { version: rule.version, reason: WHY });
    if (rule.status !== 'ACTIVE') rule = await call<Rule>(admin, 'POST', `/admin/studio/approval-rules/${RULE}/activate`, { version: rule.version, reason: WHY });
    expect(rule.status).toBe('ACTIVE');

    const item = week!.items.find(movable)!;
    await ensureReceiverWeek(item, receiver!);
    await reassignInUi(item, receiver!, 'Live e2e: needs approval');
    await expect(admin.getByText('The move is waiting for approval.')).toBeVisible();
    await admin.getByTestId(`p8-day-${item.date}`).click();
    const row = admin.getByTestId('p8-builder-items').locator('li').filter({ hasText: item.customerName ?? '' }).first();
    await expect(row.getByTestId('p8-item-move-pending')).toBeVisible();
    await expect(admin.getByTestId('p8-builder-moves-pending')).toBeVisible();
    // Nothing moved yet.
    const waiting = await call<PlanFull>(admin, 'GET', `/admin/plans/${week!.id}`);
    expect(waiting.items.find((i) => i.id === item.id)?.state).toBe('PLANNED');
    const open = await call<ExRow[]>(admin, 'GET', `/admin/exceptions?kind=PLANNED_MOVE&status=OPEN&pageSize=100`);
    const ex = open.find((e) => e.planItemId === item.id && e.approvalRequestId);
    expect(ex, 'an OPEN PLANNED_MOVE with its approval request').toBeTruthy();
    requestId = ex!.approvalRequestId;

    // Approve through the engine (the rule names the admin; self-approval allowed for this test rule).
    const req = await call<{ version: number; entityKey: string }>(admin, 'GET', `/approvals/requests/${requestId}`);
    expect(req.entityKey).toBe('carry_forward');
    const res = await call<{ status: string }>(admin, 'POST', `/approvals/requests/${requestId}/actions`, { action: 'APPROVE', operationId: crypto.randomUUID(), version: req.version });
    expect(res.status).toBe('APPROVED');
    requestId = null;

    const applied = await call<PlanFull>(admin, 'GET', `/admin/plans/${week!.id}`);
    expect(applied.items.find((i) => i.id === item.id)?.state).toBe('REASSIGNED');
    const done = await call<{ status: string; approvalRequestId: string | null }>(admin, 'GET', `/admin/exceptions/${ex!.id}`);
    expect(done).toMatchObject({ status: 'ACTIONED', approvalRequestId: null });
    await openPlan(week!.id);
    await admin.getByTestId(`p8-day-${item.date}`).click();
    await expect(admin.getByTestId('p8-item-move-pending')).toHaveCount(0);
    await expectOnReceiverPlan(item, receiver!);
  } finally {
    // Leave the organization clean: no waiting request, no active test rule.
    if (requestId) {
      const req = await call<{ version: number; status: string }>(admin, 'GET', `/approvals/requests/${requestId}`).catch(() => null);
      if (req?.status === 'PENDING')
        await call(admin, 'POST', `/approvals/requests/${requestId}/actions`, { action: 'REJECT', operationId: crypto.randomUUID(), version: req.version, comment: 'Live e2e clean-up' }).catch(() => null);
    }
    await deactivateRule();
  }
});
