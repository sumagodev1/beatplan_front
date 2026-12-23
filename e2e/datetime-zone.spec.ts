/**
 * Phase 10 review (merge blocker): a datetime form field in a real browser whose own time zone (New York) is not the
 * organization's (Kolkata). The input shows and takes the organization's clock, the saved instant matches what was
 * typed, the record shows the same time, and an untouched value is saved back unchanged (seconds included).
 */
import { expect, test, type Page } from './fixtures';
import { actAs, expectScreenReady, trackErrors } from './helpers';

test.use({ timezoneId: 'America/New_York' });

const REASON = 'Date and time zone check';
type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; mockGrant(keys: string[], userId?: string): void };
const api = <T,>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;

test('datetime field on the organization clock when the browser is in another zone', async ({ page }) => {
  const errors = trackErrors(page);
  await actAs(page, 'ORG');
  await page.goto('/org');
  await expectScreenReady(page);
  expect(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)).toBe('America/New_York');

  const schema = {
    schemaVersion: 1,
    fields: [
      { key: 'tag', type: 'text', labels: { en: 'Tag' }, required: true },
      { key: 'visitAt', type: 'datetime', labels: { en: 'Visit at' } },
    ],
  };
  const e = await api<{ version: number }>(page, 'POST', '/admin/studio/entities', { key: 'slot', labels: { en: 'Slot' }, pluralLabels: { en: 'Slots' }, reason: REASON });
  const d = await api<{ version: number }>(page, 'PATCH', '/admin/studio/entities/slot', { definition: { schema, searchFields: ['tag'], listColumns: ['tag', 'visitAt'], titleTemplate: '{tag}' }, version: e.version, reason: REASON });
  await api(page, 'POST', '/admin/studio/entities/slot/publish', { version: d.version, reason: REASON });
  await page.evaluate(() => (window as unknown as { __bp: Bp }).__bp.mockGrant(['entity.slot.view', 'entity.slot.create', 'entity.slot.update']));
  // A value written elsewhere (the phone) with seconds and milliseconds: 10:00:15.250 in Kolkata.
  await api(page, 'POST', '/entities/slot/records', { data: { tag: 'S-1', visitAt: '2026-12-24T04:30:15.250Z' } });

  await page.goto('/org/records/slot');
  await expectScreenReady(page);

  // New record: pick 10:00 → still 10:00 → change the minutes → saved 10:15 Kolkata, shown 10:15.
  await page.getByTestId('rec-new').click();
  const editor = page.getByTestId('rec-editor');
  await editor.getByLabel(/^Tag/).fill('S-2');
  const at = editor.getByLabel(/^Visit at/);
  await at.fill('2026-12-25T00:30');
  await expect(at).toHaveValue('2026-12-25T00:30');
  await at.fill('2026-12-25T00:45');
  await expect(at).toHaveValue('2026-12-25T00:45');
  await page.getByTestId('rec-save').click();
  await expect(page.getByTestId('rec-drawer')).toContainText(/25 Dec 2026, 12:45 am/i);
  const list = await api<{ data: { tag: string; visitAt?: string } }[]>(page, 'GET', '/entities/slot/records');
  expect(list.find((r) => r.data.tag === 'S-2')?.data.visitAt).toBe('2026-12-24T19:15:00.000Z');
  await page.keyboard.press('Escape');

  // Existing record: the field shows the organization's time with its seconds; changing another field keeps it as is.
  await page.getByRole('row', { name: /S-1/ }).click();
  await expect(page.getByTestId('rec-drawer')).toContainText(/24 Dec 2026, 10:00 am/i);
  await page.getByTestId('rec-edit').click();
  await expect(page.getByTestId('rec-editor').getByLabel(/^Visit at/)).toHaveValue('2026-12-24T10:00:15');
  await page.getByTestId('rec-editor').getByLabel(/^Tag/).fill('S-1b');
  await page.getByTestId('rec-save').click();
  await expect(page.getByTestId('rec-drawer')).toContainText('S-1b');
  const after = await api<{ data: { tag: string; visitAt?: string } }[]>(page, 'GET', '/entities/slot/records');
  expect(after.find((r) => r.data.tag === 'S-1b')?.data.visitAt).toBe('2026-12-24T04:30:15.250Z');
  expect(errors()).toEqual([]);
});
