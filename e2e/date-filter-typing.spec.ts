/**
 * P10-W49: a full date typed key by key into a read filter kept in the address must end as that date — in the field,
 * in the address and in the request the screen sends — at normal and at slow typing speed (failed on 87a837b and on
 * 465e9cf). A filter left unfinished shows the date in use; "Clear filters" works with one click; an export right after
 * an unfinished date uses the range shown. Plain fields with local state (a filter, a dialog date) take a typed date as
 * they did on 465e9cf. The Super Admin "Run job now" dialog names the day it runs for, following the field.
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, expectScreenReady } from './helpers';

type Bp = { mockRequests(): string[] };
const requests = (page: Page) => page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.mockRequests());
/** The last GET whose path matches `path` (a regex source). */
const lastGet = async (page: Page, path: RegExp) => (await requests(page)).filter((r) => r.startsWith('GET ') && path.test(r)).at(-1) ?? '';

/** The browser's own order of the day / month / year segments, read from a plain date input outside the app. */
async function segmentOrder(page: Page): Promise<'dmy' | 'mdy'> {
  await page.evaluate(() => {
    const i = document.createElement('input');
    i.type = 'date';
    i.id = 'e2e-probe-date';
    document.body.appendChild(i);
  });
  const probe = page.locator('#e2e-probe-date');
  await probe.focus();
  await probe.pressSequentially('01022003');
  const v = await probe.inputValue();
  await page.evaluate(() => document.getElementById('e2e-probe-date')?.remove());
  expect(['2003-02-01', '2003-01-02']).toContain(v);
  return v === '2003-02-01' ? 'dmy' : 'mdy';
}

/** Types `iso` (YYYY-MM-DD) into a date input key by key, starting at its first segment. */
async function typeDate(page: Page, input: Locator, iso: string, delay = 0) {
  const [y, m, d] = iso.split('-');
  const keys = (await segmentOrder(page)) === 'dmy' ? `${d}${m}${y}` : `${m}${d}${y}`;
  await input.focus();
  await input.pressSequentially(keys, { delay });
}
/** Focuses the year segment (the third) and types `digits` there. */
async function typeYear(input: Locator, digits: string) {
  await input.focus();
  await input.press('ArrowRight');
  await input.press('ArrowRight');
  await input.pressSequentially(digits);
}

const DAY = '2026-11-05';
const DAY_START = encodeURIComponent('2026-11-04T18:30:00.000Z'); // 00:00 of DAY on the organization's clock (Kolkata)

for (const [speed, delay] of [
  ['normal', 0],
  ['slow', 250],
] as const) {
  test(`a full date typed key by key (${speed}) ends as that date: audit "From", visits date, Super Admin usage`, async ({ page }) => {
    await actAs(page, 'ORG');
    await page.goto('/org/audit');
    await expectScreenReady(page);
    const from = page.getByLabel('From', { exact: true });
    await typeDate(page, from, DAY, delay);
    await from.blur();
    await expect(from).toHaveValue(DAY);
    await expect(page).toHaveURL(new RegExp(`[?&]from=${DAY}(&|$)`));
    await expect.poll(() => lastGet(page, /\/admin\/audit-logs\?/)).toContain(`from=${DAY_START}`);

    await page.goto('/org/visits');
    await expectScreenReady(page);
    const day = page.getByTestId('p9-visit-date');
    await typeDate(page, day, DAY, delay);
    await day.blur();
    await expect(day).toHaveValue(DAY);
    await expect(page).toHaveURL(new RegExp(`[?&]date=${DAY}(&|$)`));
    await expect.poll(() => lastGet(page, /\/visits\?/)).toContain(`date=${DAY}`);

    await page.goto('/sa/usage');
    await expectScreenReady(page);
    const asOf = page.getByTestId('usage-asof');
    await typeDate(page, asOf, DAY, delay);
    await asOf.blur();
    await expect(asOf).toHaveValue(DAY);
    await expect(page).toHaveURL(new RegExp(`[?&]asOf=${DAY}(&|$)`));
    await expect.poll(() => lastGet(page, /\/platform\/usage\?/)).toContain(`asOf=${DAY}`);
  });
}

test('a filter left unfinished shows the date in use; an export right then uses it; "Clear filters" works with one click', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/audit?from=2026-12-01');
  await expectScreenReady(page);
  const from = page.getByLabel('From', { exact: true });
  await expect(from).toHaveValue('2026-12-01');
  // a year still being typed (0020) never reaches the address; the export button pressed right away exports the range shown
  await typeYear(from, '20');
  await expect(from).toHaveValue('0020-12-01');
  await expect(page).toHaveURL(/[?&]from=2026-12-01(&|$)/);
  const download = page.waitForEvent('download');
  await page.getByTestId('org-audit-export').click();
  await download;
  await expect(from).toHaveValue('2026-12-01');
  expect((await requests(page)).filter((r) => r.includes('/admin/audit-logs/export.csv')).at(-1)).toContain(`from=${encodeURIComponent('2026-11-30T18:30:00.000Z')}`);
  // half cleared, then "Clear filters": one click empties the field and the address
  await from.focus();
  await page.keyboard.press('Backspace');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(from).toHaveValue('');
  await expect(page).not.toHaveURL(/[?&]from=/);
  await expect.poll(() => lastGet(page, /\/admin\/audit-logs\?/)).not.toContain('from=');
  // an unfinished date in the address counts as not set
  await page.goto('/org/audit?from=0020-12-01');
  await expectScreenReady(page);
  await expect(from).toHaveValue('');
  await expect.poll(() => lastGet(page, /\/admin\/audit-logs\?/)).not.toContain('from=');
});

test('plain date fields with local state take a typed date as before: a Super Admin filter and the leave dialog', async ({ page }) => {
  await page.goto('/sa/subscriptions');
  await expectScreenReady(page);
  const subFrom = page.getByLabel('From', { exact: true });
  await typeDate(page, subFrom, DAY, 250);
  await subFrom.blur();
  await expect(subFrom).toHaveValue(DAY);
  await expect.poll(() => lastGet(page, /\/platform\/renewal-reminders\?/)).toContain(`from=${DAY}`);

  await actAs(page, 'EMPLOYEE');
  await page.goto('/me/leave');
  await expectScreenReady(page);
  await page.getByTestId('p9-leave-apply').click();
  const dialog = page.getByRole('dialog');
  const to = dialog.locator('#p9-leave-to');
  await typeDate(page, to, '2027-01-15');
  await expect(to).toHaveValue('2027-01-15');
});

test('"Run job now" names the day it runs for, following the field as it is', async ({ page }) => {
  await page.goto('/sa/jobs');
  await expectScreenReady(page);
  await page.getByRole('button', { name: /^Run .* now$/ }).first().click();
  const dialog = page.getByRole('dialog');
  const note = dialog.getByTestId('reason-footer-note');
  // the platform's day (Asia/Kolkata, the jobs' zone)
  const today = await page.evaluate(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const shown = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
  await expect(note).toHaveText(`Runs for ${shown(today)} (today)`);
  const field = dialog.getByLabel(/^Run for date/);
  await typeDate(page, field, DAY);
  await expect(note).toHaveText(`Runs for ${shown(DAY)}`);
  // half cleared: the field is not a date any more, so the run is for today — and the dialog says so
  await field.focus();
  await page.keyboard.press('Backspace');
  await expect(note).toHaveText(`Runs for ${shown(today)} (today)`);
});

test('a half-cleared date in a dialog is not taken as "not given": the action waits until it is finished or emptied', async ({ page }) => {
  await page.goto('/sa/jobs');
  await expectScreenReady(page);
  await page.getByRole('button', { name: /^Run .* now$/ }).first().click();
  const dialog = page.getByRole('dialog');
  const field = dialog.getByLabel(/^Run for date/);
  await dialog.getByLabel(/^Reason/).fill('Run again after the late upload');
  await typeDate(page, field, DAY);
  await field.focus();
  await page.keyboard.press('Backspace');
  // the browser reports '' for the field, the same as empty — but it is only half cleared
  await expect(field).toHaveValue('');
  expect(await field.evaluate((el: HTMLInputElement) => el.validity.badInput)).toBe(true);
  const before = (await requests(page)).filter((r) => r.startsWith('POST ')).length;
  await dialog.getByTestId('reason-confirm').click();
  await expect(dialog.getByTestId('overlay-incomplete-date')).toHaveText('A date here is not complete. Finish it, or clear all of its parts to leave it empty.');
  await expect(field).toBeFocused();
  expect((await requests(page)).filter((r) => r.startsWith('POST ')).length).toBe(before);
  // finished again: the action goes ahead
  await typeDate(page, field, DAY);
  await expect(field).toHaveValue(DAY);
  await dialog.getByTestId('reason-confirm').click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await requests(page)).filter((r) => r.startsWith('POST ')).length).toBeGreaterThan(before);
});

/** Clears every segment of a date input, one at a time, with real keys. */
async function clearAll(input: Locator) {
  await input.focus();
  await input.press('Backspace');
  await input.press('ArrowRight');
  await input.press('Backspace');
  await input.press('ArrowRight');
  await input.press('Backspace');
}

test('a cleared date the screen keeps (visits, daily publish) shows the date in use again after leaving the field', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto(`/org/visits?date=${DAY}`);
  await expectScreenReady(page);
  const day = page.getByTestId('p9-visit-date');
  await expect(day).toHaveValue(DAY);
  await clearAll(day);
  await expect(day).toHaveValue('');
  await page.getByRole('heading', { level: 1 }).click();
  await expect(day).toHaveValue(DAY);
  await expect(page).toHaveURL(new RegExp(`[?&]date=${DAY}(&|$)`));
  await expect.poll(() => lastGet(page, /\/visits\?/)).toContain(`date=${DAY}`);

  // daily publish: a cleared date means today (the address loses ?date)
  await page.goto(`/org/beat-plans/daily?date=${DAY}`);
  await expectScreenReady(page);
  const daily = page.getByTestId('p8-daily-date');
  await expect(daily).toHaveValue(DAY);
  await clearAll(daily);
  await page.getByRole('heading', { level: 1 }).click();
  const today = await page.evaluate(() => (window as unknown as { __bp: { orgToday(): string } }).__bp.orgToday());
  await expect(daily).toHaveValue(today);
  await expect(page).not.toHaveURL(/[?&]date=/);
  await expect.poll(() => lastGet(page, /\/periods\?/)).toContain(`containing=${today}`);
});

test('back and forward while the filter has focus show the date of each address', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/audit?from=2026-12-01');
  await expectScreenReady(page);
  const from = page.getByLabel('From', { exact: true });
  await expect(from).toHaveValue('2026-12-01');
  // a second history entry inside the app (as a link would make it), then the browser's own back / forward
  await page.evaluate((url) => {
    const s = window.history.state as { idx?: number } | null;
    window.history.pushState({ usr: null, key: 'e2e-next', idx: (s?.idx ?? 0) + 1 }, '', url);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, `/org/audit?from=${DAY}`);
  await expect(from).toHaveValue(DAY);
  await from.focus();
  await page.goBack();
  await expect(page).toHaveURL(/[?&]from=2026-12-01(&|$)/);
  await expect(from).toBeFocused();
  await expect(from).toHaveValue('2026-12-01');
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`[?&]from=${DAY}(&|$)`));
  await expect(from).toBeFocused();
  await expect(from).toHaveValue(DAY);
  // typing after that still ends as the typed date
  await typeDate(page, from, '2026-10-02');
  await from.blur();
  await expect(from).toHaveValue('2026-10-02');
  await expect(page).toHaveURL(/[?&]from=2026-10-02(&|$)/);
});
