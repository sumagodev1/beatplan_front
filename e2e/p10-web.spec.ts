/**
 * Phase 10 web changes (PHASE10_CONTRACT §8) against the in-browser mock: form uploads (photo through the files
 * API with progress → file id; typed signature saved as a PNG file), records column sort on the server, the entity
 * "Available offline on the phone" setting, and the notification deep link `?open=<id>`. axe (wcag22aa).
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, expectScreenReady, trackErrors } from './helpers';

const REASON = 'Phase 10 end-to-end check';
type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; mockGrant(keys: string[], userId?: string): void };
const api = (page: Page, method: string, path: string, body?: unknown) => page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const);
const grant = (page: Page, keys: string[]) => page.evaluate((k) => (window as unknown as { __bp: Bp }).__bp.mockGrant(k), keys);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 1×1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function defineMeter(page: Page) {
  const schema = {
    schemaVersion: 1,
    fields: [
      { key: 'tag', type: 'text', labels: { en: 'Tag' }, required: true },
      { key: 'reading', type: 'number', labels: { en: 'Reading' } },
      { key: 'photos', type: 'photo', labels: { en: 'Photos' }, maxFiles: 2 },
      { key: 'sign', type: 'signature', labels: { en: 'Signature' } },
    ],
  };
  const e = (await api(page, 'POST', '/admin/studio/entities', { key: 'meter', labels: { en: 'Meter' }, pluralLabels: { en: 'Meters' }, reason: REASON })) as { version: number };
  const d = (await api(page, 'PATCH', '/admin/studio/entities/meter', { definition: { schema, searchFields: ['tag'], listColumns: ['tag', 'reading'], titleTemplate: '{tag}' }, version: e.version, reason: REASON })) as { version: number };
  await api(page, 'POST', '/admin/studio/entities/meter/publish', { version: d.version, reason: REASON });
  await grant(page, ['entity.meter.view', 'entity.meter.create', 'entity.meter.update']);
}

test.describe('Phase 10 web', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('records: photo upload and typed signature become file ids; server column sort', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/org');
    await expectScreenReady(page);
    await defineMeter(page);
    for (const [tag, reading] of [['M-1', 30], ['M-2', 10], ['M-3', 20]] as const) await api(page, 'POST', '/entities/meter/records', { data: { tag, reading } });

    await page.goto('/org/records/meter');
    await expectScreenReady(page);
    await expect(page.getByRole('row', { name: /M-3/ })).toBeVisible();
    // server sort: Reading ascending
    await page.getByRole('columnheader', { name: /Reading/ }).getByRole('button').click();
    await expect(page.getByRole('row').nth(1)).toContainText('M-2');
    await page.getByRole('columnheader', { name: /Reading/ }).getByRole('button').click();
    await expect(page.getByRole('row').nth(1)).toContainText('M-1');
    // L8: the order is in the address and survives a reload
    await expect(page).toHaveURL(/sort=f\.reading&order=desc/);
    await page.reload();
    await expectScreenReady(page);
    await expect(page.getByRole('row').nth(1)).toContainText('M-1');
    // M2: the open record follows the address (row click writes it, Back closes it)
    await page.getByRole('row', { name: /M-2/ }).click();
    await expect(page.getByTestId('rec-drawer')).toBeVisible();
    await expect(page).toHaveURL(/record=/);
    await page.goBack();
    await expect(page.getByTestId('rec-drawer')).toHaveCount(0);
    await page.goForward();
    await expect(page.getByTestId('rec-drawer')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).not.toHaveURL(/record=/);

    await page.getByTestId('rec-new').click();
    const editor = page.getByTestId('rec-editor');
    await editor.getByLabel(/^Tag/).fill('M-4');
    await expect(editor.getByTestId('field-photos-drop')).toContainText('up to 20 MB');
    await editor.getByTestId('field-photos-input').setInputFiles({ name: 'dial.png', mimeType: 'image/png', buffer: PNG });
    await expect(editor.getByTestId('field-photos-stored')).toContainText('dial.jpg');
    // a type the purpose does not allow is refused before upload
    await editor.getByTestId('field-photos-input').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    await expect(editor.getByTestId('field-photos-issue')).toContainText('not allowed');
    await editor.getByTestId('field-sign-typed').fill('Asha Patil');
    await editor.getByTestId('field-sign-typed-sign').click();
    await expect(editor.getByTestId('field-sign-stored')).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('rec-save').click();
    await expect(page.getByTestId('rec-drawer')).toBeVisible();
    // H2: the saved photo and signature show in the record details, with the viewer
    const drawer = page.getByTestId('rec-drawer');
    await expect(drawer.getByTestId('rec-value-photos-stored')).toContainText('dial');
    await expect(drawer.getByTestId('rec-value-photos-thumb')).toBeVisible();
    await expect(drawer.getByTestId('rec-value-sign-thumb')).toBeVisible();
    await drawer.getByTestId('rec-value-photos-view').click();
    await expect(page.getByTestId('p9-file-viewer').locator('img')).toBeVisible();
    await page.keyboard.press('Escape');

    const rows = (await api(page, 'GET', '/entities/meter/records?search=M-4')) as { data: { photos?: string[]; sign?: string } }[];
    expect(rows).toHaveLength(1);
    expect(rows[0].data.photos).toHaveLength(1);
    expect(rows[0].data.photos![0]).toMatch(UUID);
    expect(rows[0].data.sign).toMatch(UUID);
    expect(errors()).toEqual([]);
  });

  test('entity builder: Available offline on the phone; notification ?open= deep link', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/org');
    await expectScreenReady(page);
    await defineMeter(page);
    await page.goto('/org/studio/entities?entity=meter');
    await expectScreenReady(page);
    await page.getByRole('tab', { name: 'Settings' }).click();
    const offline = page.getByTestId('eb-mobile-offline');
    await expect(offline).toContainText('Available offline on the phone');
    await offline.getByRole('checkbox').check();
    await expect(page.getByTestId('eb-save')).toBeEnabled();
    // the admin's role holds entity.meter.view (granted above): no access notice
    await expect(page.getByTestId('eb-no-role-notice')).toHaveCount(0);

    // a published entity nobody can see yet: the notice links to the role editor; it goes once a role holds the key
    const g = (await api(page, 'POST', '/admin/studio/entities', { key: 'gauge', labels: { en: 'Gauge' }, pluralLabels: { en: 'Gauges' }, reason: REASON })) as { version: number };
    const gd = (await api(page, 'PATCH', '/admin/studio/entities/gauge', { definition: { schema: { schemaVersion: 1, fields: [{ key: 'tag', type: 'text', labels: { en: 'Tag' } }] }, searchFields: ['tag'], listColumns: ['tag'], titleTemplate: '{tag}' }, version: g.version, reason: REASON })) as { version: number };
    await api(page, 'POST', '/admin/studio/entities/gauge/publish', { version: gd.version, reason: REASON });
    await page.goto('/org/studio/entities?entity=gauge');
    await expectScreenReady(page);
    await expect(page.getByTestId('eb-no-role-notice')).toContainText('No role can see these records yet');
    await expect(page.getByTestId('eb-no-role-link')).toHaveAttribute('href', '/org/roles');
    expect(await axeScan(page)).toEqual([]);
    await grant(page, ['entity.gauge.view']);
    await page.reload();
    await expectScreenReady(page);
    await expect(page.getByTestId('eb-editor')).toBeVisible();
    await expect(page.getByTestId('eb-no-role-notice')).toHaveCount(0);

    const list = (await api(page, 'GET', '/me/notifications?status=all&limit=5')) as { id: string }[];
    expect(list.length).toBeGreaterThan(0);
    await page.goto(`/org/notifications?open=${list[0].id}`);
    await expectScreenReady(page);
    await expect(page).not.toHaveURL(/open=/);
    await page.goto('/org/notifications?open=00000000-0000-4000-8000-000000000000');
    await expect(page.getByTestId('p10-notif-open-error')).toBeVisible();
    await page.getByRole('button', { name: 'Go to the inbox' }).click();
    await expect(page).not.toHaveURL(/open=/);
    expect(errors().filter((e) => !/404|not found/i.test(e))).toEqual([]);
  });

  test('manager portal: Records lists the entities the manager may view and opens the records page (§11.8)', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/org');
    await expectScreenReady(page);
    await defineMeter(page);
    // the admin's record is outside the manager's data scope (the server applies it)
    await api(page, 'POST', '/entities/meter/records', { data: { tag: 'M-ADMIN', reading: 1 } });
    await actAs(page, 'MANAGER');
    await page.goto('/mgr/records');
    await expectScreenReady(page);
    // without an entity view key there is no Records item in the manager menu (the sidebar is collapsed on tablets)
    const navKeys = async () => JSON.stringify(await api(page, 'GET', '/me/navigation?surface=WEB_MANAGER'));
    expect(await navKeys()).not.toContain('mgr-records');
    await grant(page, ['entity.meter.view', 'entity.meter.create']);
    await api(page, 'POST', '/entities/meter/records', { data: { tag: 'M-9', reading: 9 } });
    await page.goto('/mgr/records');
    await expectScreenReady(page);
    expect(await navKeys()).toContain('mgr-records');
    await page.getByTestId('mgr-records-meter').click();
    await expect(page).toHaveURL(/\/mgr\/records\/meter/);
    await expect(page.getByRole('row', { name: /M-9/ })).toBeVisible();
    await expect(page.getByRole('row', { name: /M-ADMIN/ })).toHaveCount(0);
    // actions follow the person's keys: create yes, import / export no
    await expect(page.getByTestId('rec-new')).toBeVisible();
    await expect(page.getByTestId('rec-export')).toHaveCount(0);
    await page.getByRole('row', { name: /M-9/ }).click();
    await expect(page.getByTestId('rec-drawer')).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    expect(errors()).toEqual([]);
  });

  test('compliance: dropped points are explained in text and shown under Coverage where the column is hidden (M1)', async ({ page }, info) => {
    await page.goto('/org');
    await expectScreenReady(page);
    // find a day the sample data has a full phone buffer on (deterministic per person)
    let date = '';
    for (let i = 0; i < 7 && !date; i++) {
      const d = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      const rows = (await api(page, 'GET', `/admin/tracking/compliance?date=${d}&pageSize=100`)) as { droppedOnDevice?: number }[];
      if (rows.some((r) => (r.droppedOnDevice ?? 0) > 0)) date = d;
    }
    test.skip(!date, 'no sample day with dropped points');
    await page.goto('/org/tracking/compliance');
    await expectScreenReady(page);
    await page.getByLabel('Date').fill(date);
    await expect(page.getByTestId('p10-trk-dropped-callout')).toContainText('storage full or invalid reading');
    const wide = (page.viewportSize()?.width ?? 0) >= 1024;
    await expect(page.getByTestId(wide ? 'p10-trk-dropped' : 'p10-trk-dropped-inline').first()).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    void info;
  });

  test('visit monitor: a check-in without a position is labelled with its reason and ?flag=NO_FIX filters (§11.8 H8)', async ({ page }) => {
    await page.goto('/org/visits?flag=NO_FIX');
    await expectScreenReady(page);
    await expect(page.getByLabel('Flags')).toHaveValue('NO_FIX');
    const rows = page.getByTestId('p9-visit-link');
    if (!(await rows.count())) {
      // Before the first visit of the day (after midnight) the seeded check-ins without a position are yesterday's.
      const date = page.getByTestId('p9-visit-date');
      await date.fill(new Date(Date.parse(`${await date.inputValue()}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10));
      await expectScreenReady(page);
    }
    await expect(rows.first()).toBeVisible();
    const wide = (page.viewportSize()?.width ?? 0) >= 640;
    if (wide) await expect(page.getByTestId('p10-visit-nofix').first()).toBeVisible();
    expect(await rows.count()).toBe(await page.getByTestId('p10-visit-nofix').count());
    expect(await axeScan(page)).toEqual([]);
    await rows.first().click();
    await expect(page.getByTestId('p10-visit-nofix-detail')).toContainText('No location at check-in · ');
    // the filter is kept in the address: Back returns to the filtered list
    await page.goBack();
    await expect(page).toHaveURL(/flag=NO_FIX/);
  });
});
