/**
 * Opt-in Phase 11 smoke against the REAL backend (Playwright project `live`, PHASE11_CONTRACT §11.2, §12.2).
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… E2E_MANAGER_IDENTIFIER=… npx playwright test --project=live
 *
 * The screens of Phase 11 open on server data, and a manager sees only their own people: in the table of a report and
 * in the file they download. The people are those the server names, none is written here; an organization where the
 * manager sees everybody proves nothing and fails. Changes nothing but one export job of the manager.
 */
import { readFileSync } from 'node:fs';
import { expect, installLoadRecovery, test, type Browser, type Page } from '../fixtures';
import { expectScreenReady } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const MANAGER_ID = process.env.E2E_MANAGER_IDENTIFIER ?? '';
const MANAGER_PASSWORD = process.env.E2E_MANAGER_PASSWORD ?? PASSWORD;
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD || !MANAGER_ID, 'Live insights: set E2E_LIVE=1, E2E_ORG_IDENTIFIER, E2E_ORG_PASSWORD and E2E_MANAGER_IDENTIFIER');
test.describe.configure({ mode: 'serial' });

async function signIn(browser: Browser, identifier: string, password: string, home: RegExp): Promise<Page> {
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await installLoadRecovery(page, test.info());
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(home, { timeout: 20_000 });
  return page;
}

async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  const err = page.getByTestId('error-state');
  if (await err.count()) throw new Error(`error state on ${path}: ${(await err.first().innerText()).replace(/\s+/g, ' ')}`);
  await expect(page.getByTestId('pending-backend'), `endpoint missing on ${path}`).toHaveCount(0);
  await expect(page.getByTestId('live-not-connected'), `not connected: ${path}`).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
}

/** The report of the people (one row each), and their names from its first column. */
const PEOPLE = 'reports/view/RPT-14?period=LAST_MONTH&size=100';
async function peopleOf(page: Page, base: string): Promise<string[]> {
  await visit(page, `${base}/${PEOPLE}`);
  const rows = page.getByTestId('report-table').locator('tbody tr');
  await expect(rows.first()).toBeVisible();
  // name and code stand in elements of their own; the file writes them as "Name (code)"
  const names = await rows.evaluateAll((list) =>
    list.map((tr) => {
      const cell = tr.querySelector('th,td')!;
      const code = Array.from(cell.querySelectorAll('span')).map((x) => x.textContent?.trim() ?? '').find((x) => x && x !== cell.textContent?.trim() && cell.textContent?.trim().endsWith(x));
      const all = (cell.textContent ?? '').trim();
      return code ? `${all.slice(0, -code.length).trim()} (${code})` : all;
    }),
  );
  // the last line is the total of all rows: nobody may be counted in it who is not in the list
  expect(names.pop()).toContain(`${names.length} row`);
  expect(names.every(Boolean)).toBe(true);
  return names;
}

let admin: Page;
let manager: Page;
let everybody: string[] = [];
let team: string[] = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  admin = await signIn(browser, ADMIN_ID, PASSWORD, /\/org(\/|$)/);
  manager = await signIn(browser, MANAGER_ID, MANAGER_PASSWORD, /\/mgr(\/|$)/);
});
test.afterAll(async () => {
  await admin?.context().close();
  await manager?.context().close();
});

test('dashboards, catalogue, builder, calendar, map and files open on server data, for the organization and a manager', async () => {
  test.setTimeout(120_000);
  for (const [page, base] of [[admin, '/org'], [manager, '/mgr']] as const) {
    await visit(page, base);
    await expect(page.getByTestId('board')).toBeVisible();
    for (const path of ['reports', 'reports/exports', 'calendar', 'map']) await visit(page, `${base}/${path}`);
  }
  await visit(admin, '/org/reports/builder');
});

test('a manager sees only their own people in the table', async () => {
  everybody = await peopleOf(admin, '/org');
  team = await peopleOf(manager, '/mgr');
  expect(team.length).toBeGreaterThan(0);
  expect(team.filter((n) => !everybody.includes(n))).toEqual([]);
  // somebody must be outside, or the test proves nothing
  expect(everybody.length).toBeGreaterThan(team.length);
});

test('and the file they download holds the same people, nobody else', async () => {
  test.setTimeout(120_000);
  const start = manager.getByTestId('report-export');
  // the seeded MANAGER may not take files; then there is nothing to press, and the rest needs report.export.run on the role
  const may = (await start.count()) > 0;
  if (!may) await expect(manager.getByRole('button', { name: /export|download/i })).toHaveCount(0);
  test.skip(!may, 'The manager of this organization has no report.export.run: no file to compare');
  await start.click();
  await manager.getByRole('dialog').getByRole('radio', { name: /CSV/ }).check();
  await manager.getByTestId('file-export-start').click();
  await manager.getByTestId('file-export-open-list').click();
  const job = manager.getByTestId('exports-list').getByRole('listitem').first();
  await expect(job.getByTestId('export-stage')).toHaveText('Ready', { timeout: 60_000 });
  const download = manager.waitForEvent('download');
  await job.getByTestId('export-download').click();
  const text = readFileSync((await (await download).path())!, 'utf8');
  for (const name of team) expect(text, name).toContain(name);
  for (const name of everybody.filter((n) => !team.includes(n))) expect(text, name).not.toContain(name);
  expect(text.trim().split(/\r?\n/)).toHaveLength(team.length + 1);
});
