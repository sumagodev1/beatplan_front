/**
 * Phase 6 entity builder + records (PHASE6_CONTRACT §2 / §11.3) against the in-browser mock: define an entity in the
 * builder (designer field, settings, save, publish, generated permissions), then use its records page — create
 * through the form renderer with a server-side unique error, edit, relations-free detail, CSV import with a dry-run
 * error report then a clean import, export. axe (wcag22aa).
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

const REASON = 'Phase 6 end-to-end check';
async function confirm(dialog: Locator, button: string | RegExp) {
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}
async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}
type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; mockGrant(keys: string[], userId?: string): void };
const api = (page: Page, method: string, path: string, body?: unknown) => page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const);
const grant = (page: Page, keys: string[]) => page.evaluate((k) => (window as unknown as { __bp: Bp }).__bp.mockGrant(k), keys);

test.describe('Entity builder and records', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('define an entity: field, settings, save, publish, generated permissions', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/entities');
    await expect(page.getByRole('heading', { name: 'Entity builder' })).toBeVisible();
    await page.getByTestId('eb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New entity' });
    await dlg.getByTestId('eb-new-labels-en').fill('Gadget');
    await dlg.getByTestId('eb-new-plural-en').fill('Gadgets');
    await expect(dlg.getByTestId('eb-new-key')).toHaveValue('gadget');
    await confirm(dlg, 'Add');
    await expect(page.getByTestId('eb-editor')).toContainText('Gadget');

    await page.getByTestId('palette-text').click();
    const inspector = page.getByTestId('eb-designer-inspector');
    await inspector.getByTestId('eb-designer-label-en').fill('Serial');
    await page.getByRole('tab', { name: 'Settings' }).click();
    await page.getByTestId('eb-search-fields').getByText('Serial').click();
    await page.getByTestId('eb-list-columns').getByText('Serial').click();
    await page.getByTestId('eb-title-template').fill('{serial}');
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('eb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await expect(page.getByTestId('eb-save')).toBeDisabled();
    await page.getByTestId('eb-publish').click();
    const pub = page.getByRole('dialog', { name: /Publish Gadget/ });
    await expect(pub.getByTestId('publish-preview')).toContainText('Publishes version 1');
    await confirm(pub, 'Publish');
    await expect(page.getByTestId('eb-versions')).toContainText('Version 1');
    await page.getByRole('tab', { name: 'Permissions' }).click();
    await expect(page.getByTestId('eb-permissions')).toContainText('entity.gadget.view');
    expect(errors()).toEqual([]);
  });

  test('records: create with a unique error, edit, import with an error report, export', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org');
    const schema = {
      schemaVersion: 1,
      fields: [
        { key: 'tag', type: 'text', labels: { en: 'Tag' }, required: true, unique: true },
        { key: 'size', type: 'dropdown', labels: { en: 'Size' }, options: [{ value: 'S', labels: { en: 'Small' } }, { value: 'L', labels: { en: 'Large' } }] },
      ],
    };
    const e = (await api(page, 'POST', '/admin/studio/entities', { key: 'crate', labels: { en: 'Crate' }, pluralLabels: { en: 'Crates' }, reason: REASON })) as { version: number };
    const d = (await api(page, 'PATCH', '/admin/studio/entities/crate', { definition: { schema, searchFields: ['tag'], listColumns: ['tag', 'size'], titleTemplate: '{tag}' }, version: e.version, reason: REASON })) as { version: number };
    await api(page, 'POST', '/admin/studio/entities/crate/publish', { version: d.version, reason: REASON });
    await grant(page, ['entity.crate.view', 'entity.crate.create', 'entity.crate.update', 'entity.crate.delete', 'entity.crate.export', 'entity.crate.import']);
    await api(page, 'POST', '/entities/crate/records', { data: { tag: 'C-1', size: 'S' } });

    await open(page, '/org/records/crate');
    await expect(page.getByRole('heading', { name: 'Crates' })).toBeVisible();
    await expect(page.getByRole('row', { name: /C-1/ })).toBeVisible();
    expect(await axeScan(page)).toEqual([]);

    // create: the server's UNIQUE error lands on the field
    await page.getByTestId('rec-new').click();
    const editor = page.getByTestId('rec-editor');
    await editor.getByLabel(/^Tag/).fill('c-1');
    await page.getByTestId('rec-save').click();
    await expect(editor.getByText('Another record already uses this value')).toBeVisible();
    await editor.getByLabel(/^Tag/).fill('C-2');
    await editor.getByLabel(/^Size/).selectOption('L');
    await page.getByTestId('rec-save').click();
    const drawer = page.getByTestId('rec-drawer');
    await expect(drawer).toContainText('Large');
    await dismissToasts(page);
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('rec-edit').click();
    await page.getByTestId('rec-editor').getByLabel(/^Size/).selectOption('S');
    await page.getByTestId('rec-save').click();
    await expect(page.getByTestId('rec-drawer')).toContainText('Small');
    await page.keyboard.press('Escape');

    // import: dry run with an error → report; then a clean file
    await page.getByTestId('rec-import').click();
    const imp = page.getByTestId('import-dialog');
    await imp.getByTestId('imp-csv').fill('tag,size\nC-3,S\nC-1,L\n');
    await page.getByTestId('imp-check').click();
    await expect(imp.getByTestId('imp-errors')).toContainText('UNIQUE');
    await expect(page.getByTestId('imp-run')).toBeDisabled();
    const dl = page.waitForEvent('download');
    await imp.getByTestId('imp-report').click();
    expect((await dl).suggestedFilename()).toBe('crate-import-errors.csv');
    await imp.getByTestId('imp-csv').fill('tag,size\nC-3,S\nC-4,L\n');
    await page.getByTestId('imp-check').click();
    await expect(imp.getByTestId('imp-result')).toContainText('2 rows checked, 0 errors');
    await page.getByTestId('imp-run').click();
    await expect(imp.getByTestId('imp-result')).toContainText('2 of 2 rows imported');
    await page.getByRole('button', { name: 'Close' }).first().click();
    await expect(page.getByRole('row', { name: /C-4/ })).toBeVisible();

    // search + export
    await page.getByPlaceholder('Search records').fill('C-3');
    await expect(page.getByRole('row', { name: /C-4/ })).toHaveCount(0);
    const ex = page.waitForEvent('download');
    await page.getByTestId('rec-export').click();
    expect((await ex).suggestedFilename()).toMatch(/crate.*\.csv/);
    expect(errors()).toEqual([]);
  });
});
