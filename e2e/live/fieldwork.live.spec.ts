/**
 * Opt-in Phase 9 smoke of the field screens against the REAL backend (Playwright project `live`; PHASE9 §10.11,
 * requirements audit P9-S1).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… [E2E_MANAGER_IDENTIFIER=… E2E_MANAGER_PASSWORD=…] \
 *     npx playwright test --project=live --workers=1 e2e/live/fieldwork.live.spec.ts
 *
 * Read-only and serial (one sign-in per person, well under the sign-in limit): an Org Admin of E2E_ORG_CODE (default
 * DEMO) opens attendance today / register (and one day), leave requests / calendar / balances, the visits monitor and
 * one visit, tasks (and one task), expense claims (and one claim) / exports / policies, the live map and timeline,
 * notification settings (events, templates with a server preview, channels, delivery log) and the bell. Each screen
 * must load without an error state or a missing endpoint and show words — never message keys. Nothing is written:
 * no decision, no create, no export. Credentials come from the environment only — never commit them.
 */
import { expect, installLoadRecovery, test, type Browser, type Page } from '../fixtures';
import { expectScreenReady } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const MANAGER_ID = process.env.E2E_MANAGER_IDENTIFIER ?? '';
const MANAGER_PASSWORD = process.env.E2E_MANAGER_PASSWORD ?? PASSWORD;
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD, 'Live field-work smoke: set E2E_LIVE=1, E2E_ORG_IDENTIFIER and E2E_ORG_PASSWORD');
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

/** Opens a screen; fails on an error state, a missing endpoint or a message key in the page. */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  const err = page.getByTestId('error-state');
  if (await err.count()) throw new Error(`error state on ${path}: ${(await err.first().innerText()).replace(/\s+/g, ' ')}`);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${path}`).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const text = await page.locator('main').innerText();
  expect(text, `message key on ${path}`).not.toMatch(/\bp9\.[a-z]+\.[A-Za-z_.]+/);
}

/** Opens the first row link (when the list has one) and checks the detail loads. */
async function openFirst(page: Page, link: string, detail: string) {
  const first = page.getByTestId(link).first();
  if (!(await first.count())) return;
  await first.click();
  await expect(page.getByTestId(detail)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('error-state')).toHaveCount(0);
}

let admin: Page;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  admin = await signIn(browser, ADMIN_ID, PASSWORD, /\/org(\/|$)/);
});

test('attendance: today, register (one day opens), corrections', async () => {
  await visit(admin, '/org/attendance');
  await expect(admin.getByTestId('p9-att-today')).toBeVisible();
  await visit(admin, '/org/attendance?tab=register');
  await expect(admin.getByTestId('p9-att-register')).toBeVisible();
  const cell = admin.getByTestId('p9-att-cell').first();
  if (await cell.count()) {
    await cell.click();
    await expect(admin.getByTestId('p9-att-day')).toBeVisible();
    await admin.keyboard.press('Escape');
  }
  await visit(admin, '/org/attendance?tab=corrections');
  await expect(admin.getByTestId('p9-corrections')).toBeVisible();
});

test('leave: requests, calendar, balances', async () => {
  await visit(admin, '/org/leave');
  await expect(admin.getByTestId('p9-leave-requests')).toBeVisible();
  await visit(admin, '/org/leave?tab=calendar');
  await expect(admin.getByTestId('p9-leave-calendar')).toBeVisible();
  await visit(admin, '/org/leave?tab=balances');
  await expect(admin.getByTestId('p9-leave-balances')).toBeVisible();
});

test('visits: monitor and one visit with its trail', async () => {
  await visit(admin, '/org/visits');
  await expect(admin.getByTestId('p9-visits')).toBeVisible();
  await openFirst(admin, 'p9-visit-link', 'p9-visit-detail');
});

test('tasks: list and one task', async () => {
  await visit(admin, '/org/tasks');
  await expect(admin.getByTestId('p9-tasks')).toBeVisible();
  await openFirst(admin, 'p9-task-open', 'p9-task-detail');
});

test('expenses: claims (one claim), exports, policies', async () => {
  await visit(admin, '/org/expenses');
  await expect(admin.getByTestId('p9-claims')).toBeVisible();
  await openFirst(admin, 'p9-claim-open', 'p9-claim-detail');
  await visit(admin, '/org/expenses?tab=exports');
  await expect(admin.getByTestId('p9-exp-exports')).toBeVisible();
  await visit(admin, '/org/expenses/policies');
  await expect(admin.getByTestId('p9-policies')).toBeVisible();
});

test('live map, timeline, alerts and compliance', async () => {
  await visit(admin, '/org/tracking');
  await expect(admin.getByTestId('p9-trk-live')).toBeVisible();
  const open = admin.getByTestId('p9-trk-open-timeline').first();
  if (await open.count()) {
    await open.click();
    await expect(admin.getByTestId('p9-trk-timeline')).toBeVisible();
  }
  await visit(admin, '/org/tracking?tab=alerts');
  await visit(admin, '/org/tracking/compliance');
});

test('notifications: inbox, bell, events, templates (server preview), channels, delivery log', async () => {
  await visit(admin, '/org/notifications');
  await expect(admin.getByTestId('p9-inbox')).toBeVisible();
  await admin.getByTestId('p9-bell').click();
  await expect(admin.getByTestId('p9-bell-panel')).toBeVisible();
  await admin.keyboard.press('Escape');
  await visit(admin, '/org/notifications/settings');
  await expect(admin.getByTestId('p9-events')).toBeVisible();
  await visit(admin, '/org/notifications/settings?tab=templates');
  await expect(admin.getByTestId('p9-templates')).toBeVisible();
  const row = admin.getByTestId('p9-templates').getByRole('row').nth(1);
  if (await row.count()) {
    await row.click();
    // The saved text renders through POST …/preview (nothing is saved).
    await expect(admin.getByTestId('p9-tpl-preview')).toBeVisible();
    await admin.keyboard.press('Escape');
  }
  await visit(admin, '/org/notifications/settings?tab=channels');
  await expect(admin.getByTestId('p9-channels')).toBeVisible();
  await visit(admin, '/org/notifications/settings?tab=log');
  await expect(admin.getByTestId('p9-deliveries')).toBeVisible();
});

test('§11.13: approvals inbox in words, the full template catalogue by event name, future policy flags off', async () => {
  // Approvals: rows carry the entity name + facts; no ISO date or raw master code (UPPER_SNAKE) in the table.
  await visit(admin, '/org/approvals');
  const table = admin.locator('main table');
  if (await table.count()) {
    const text = await table.first().innerText();
    expect(text, 'ISO date in the approvals inbox').not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(text, 'raw code in the approvals inbox').not.toMatch(/\b[A-Z]{2,}_[A-Z_]{2,}\b/);
  }
  // Templates: every new catalogue entry belongs to an event the organization can name (the table shows that name
  // above the key). Read through the app's own client (GET only).
  await visit(admin, '/org/notifications/settings?tab=templates');
  await admin.waitForFunction(() => '__bp' in window);
  type Bp = { tenantApi(m: string, p: string): Promise<unknown> };
  const read = <T>(path: string) => admin.evaluate((p) => (window as unknown as { __bp: Bp }).__bp.tenantApi('GET', p), path) as Promise<T>;
  const events = await read<{ eventCode: string; labels: { en?: string } }[]>('/admin/notifications/events');
  const named = new Map(events.map((e) => [e.eventCode, e.labels?.en ?? '']));
  for (const key of ['plan.published', 'assignment.new', 'user.role_changed', 'subscription.expiring', 'target.shortfall', 'task.escalated']) {
    const rows = await read<{ templateKey: string; eventCode: string | null }[]>(`/admin/notifications/templates?templateKey=${encodeURIComponent(key)}`);
    expect(rows.length, `template ${key} in the catalogue`).toBeGreaterThan(0);
    expect(named.get(rows[0].eventCode ?? ''), `event name of ${key}`).toBeTruthy();
  }
  // Policy: the six future flags are off and "coming later"; the stale-push window is a number.
  await visit(admin, '/org/settings?tab=policies');
  for (const path of ['attendance.faceMatch', 'tracking.routePlayback', 'tasks.autoEscalate', 'tasks.recurring', 'tasks.subTasks', 'notification.digest']) {
    const row = admin.getByTestId(`policy-row-${path}`);
    await expect(row.getByTestId('policy-future')).toBeVisible();
    await expect(row.getByRole('switch')).not.toBeChecked();
  }
  await expect(admin.getByTestId('policy-row-notification.staleAfterHours').getByRole('spinbutton')).toBeVisible();
});

test('manager portal: team today, location, attendance, leave, visits, tasks, expenses', async ({ browser }) => {
  test.skip(!MANAGER_ID, 'set E2E_MANAGER_IDENTIFIER (and E2E_MANAGER_PASSWORD) for the manager portal');
  const mgr = await signIn(browser, MANAGER_ID, MANAGER_PASSWORD, /\/mgr(\/|$)/);
  for (const path of ['/mgr/team', '/mgr/location', '/mgr/attendance', '/mgr/leave', '/mgr/visits', '/mgr/tasks', '/mgr/expenses']) await visit(mgr, path);
  await mgr.context().close();
});

test.afterAll(async () => {
  await admin?.context().close();
});
