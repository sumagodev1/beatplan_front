/**
 * Phase 10 review: typing a year by keyboard (not fill()). Chromium reports the year as 0002, 0020, 0202, then 2027;
 * the date-time field must not empty itself, the date field must not keep year 2, a filter must never send year 0002,
 * and an optional field the person clears is saved empty.
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, expectScreenReady, trackErrors } from './helpers';

test.use({ locale: 'en-US' });

const REASON = 'Year typed by keyboard check';
type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; mockGrant(keys: string[], userId?: string): void };
const api = <T,>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;

/** Focuses the year segment (en-US: month, day, year) of a date / datetime-local input. */
async function toYear(input: Locator) {
  await input.focus();
  await input.press('ArrowRight');
  await input.press('ArrowRight');
}
/** Types a year one key at a time, calling `each` after every key. */
async function typeYear(page: Page, year: string, each?: () => Promise<void>) {
  for (const k of year) {
    await page.keyboard.press(k);
    await each?.();
  }
}

test('a year typed by keyboard: date-time and date fields, an emptied optional field, a date filter', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org');
  await expectScreenReady(page);
  const schema = {
    schemaVersion: 1,
    fields: [
      { key: 'tag', type: 'text', labels: { en: 'Tag' }, required: true },
      { key: 'visitAt', type: 'datetime', labels: { en: 'Visit at' } },
      { key: 'day', type: 'date', labels: { en: 'Day' } },
      { key: 'until', type: 'date', labels: { en: 'Until' } },
    ],
  };
  const e = await api<{ version: number }>(page, 'POST', '/admin/studio/entities', { key: 'yslot', labels: { en: 'Year slot' }, pluralLabels: { en: 'Year slots' }, reason: REASON });
  const d = await api<{ version: number }>(page, 'PATCH', '/admin/studio/entities/yslot', { definition: { schema, searchFields: ['tag'], listColumns: ['tag'], titleTemplate: '{tag}' }, version: e.version, reason: REASON });
  await api(page, 'POST', '/admin/studio/entities/yslot/publish', { version: d.version, reason: REASON });
  await page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.mockGrant(['entity.yslot.view', 'entity.yslot.create', 'entity.yslot.update']));
  // 24 Dec 2026, 10:00 on the organization's clock (Kolkata)
  await api(page, 'POST', '/entities/yslot/records', { data: { tag: 'Y-1', visitAt: '2026-12-24T04:30:00.000Z', day: '2026-12-24', until: '2026-12-31' } });

  await page.goto('/org/records/yslot');
  await expectScreenReady(page);
  await page.getByRole('row', { name: /Y-1/ }).click();
  await page.getByTestId('rec-edit').click();
  const editor = page.getByTestId('rec-editor');

  const at = editor.getByLabel(/^Visit at/);
  await expect(at).toHaveValue('2026-12-24T10:00');
  await toYear(at);
  await typeYear(page, '2027', async () => expect(at).not.toHaveValue(''));
  await expect(at).toHaveValue('2027-12-24T10:00');

  const day = editor.getByLabel(/^Day/);
  await toYear(day);
  await typeYear(page, '2027', async () => expect(day).not.toHaveValue(''));
  await expect(day).toHaveValue('2027-12-24');

  // An optional field the person clears segment by segment is saved empty.
  const until = editor.getByLabel(/^Until/);
  await until.focus();
  for (let i = 0; i < 3; i++) {
    await until.press('Backspace');
    if (i < 2) await until.press('ArrowRight');
  }
  await expect(until).toHaveValue('');

  await page.getByTestId('rec-save').click();
  await expect(page.getByTestId('rec-drawer')).toContainText(/24 Dec 2027, 10:00 am/i);
  const rows = await api<{ data: Record<string, unknown> }[]>(page, 'GET', '/entities/yslot/records');
  const row = rows.find((r) => r.data.tag === 'Y-1')!.data;
  expect(row.visitAt).toBe('2027-12-24T04:30:00.000Z');
  expect(row.day).toBe('2027-12-24');
  expect(row.until ?? null).toBeNull();
  await page.keyboard.press('Escape');

  // A date filter never sends a year still being typed.
  await page.goto('/org/audit?from=2026-12-24');
  await expectScreenReady(page);
  const from = page.getByLabel('From', { exact: true });
  await expect(from).toHaveValue('2026-12-24');
  await toYear(from);
  await typeYear(page, '2027', async () => {
    const sent = new URL(page.url()).searchParams.get('from') ?? '';
    expect(sent === '' || Number(sent.slice(0, 4)) >= 1000, `filter sent from=${sent}`).toBe(true);
  });
  await expect(page).toHaveURL(/from=2027-12-24/);
  expect(errors()).toEqual([]);
});
