/**
 * Phase 6 audit additions (PHASE6_CONTRACT §11.9) against the in-browser mock: automatic numbering in the entity
 * studio and the records screen (master dropdown from the any-user endpoint, numbered field read-only), form-builder
 * conditions on the person's role and the app (plain-language summaries, previewed on web / phone), state entry / exit
 * actions in the workflow designer, the approval level limit of the plan. axe (wcag22aa).
 */
import { expect, test, type Locator, type Page } from './fixtures';
import { actAs, axeScan, dismissToasts, expectScreenReady, orgToday, trackErrors } from './helpers';

const REASON = 'Phase 6 audit additions check';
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
const api = <T = Record<string, unknown>>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;
const grant = (page: Page, keys: string[]) => page.evaluate((k) => (window as unknown as { __bp: Bp }).__bp.mockGrant(k), keys);
/** The organization's year (auto-numbers reset by it), not the UTC one. */
const year = async (page: Page) => (await orgToday(page)).slice(0, 4);

test.describe('Audit additions (§11.9)', () => {
  test.beforeEach(async ({ page }) => actAs(page, 'ORG'));

  test('entity studio: automatic numbering with token help, live sample and translated errors; records get the number', async ({ page }) => {
    const errors = trackErrors(page);
    const schema = {
      schemaVersion: 1,
      fields: [
        { key: 'assetNo', type: 'text', labels: { en: 'Asset no.' } },
        { key: 'name', type: 'text', labels: { en: 'Name' }, required: true },
        { key: 'category', type: 'dropdown', labels: { en: 'Category' }, options: 'master:customer_category' },
      ],
    };
    const e = await api<{ version: number }>(page, 'POST', '/admin/studio/entities', { key: 'asset', labels: { en: 'Asset' }, pluralLabels: { en: 'Assets' }, reason: REASON });
    await api(page, 'PATCH', '/admin/studio/entities/asset', { definition: { schema, titleTemplate: '{assetNo} {name}' }, version: e.version, reason: REASON });

    await open(page, '/org/studio/entities?entity=asset');
    await page.getByRole('tab', { name: 'Settings' }).click();
    const an = page.getByTestId('eb-autonumber');
    await an.getByTestId('an-enable').getByRole('checkbox').check();
    // only eligible fields can be picked: "Name" is required
    await expect(an.getByTestId('an-field').locator('option[value="assetNo"]')).toBeEnabled();
    await expect(an.getByTestId('an-field').locator('option[value="name"]')).toBeDisabled();
    await expect(an.getByTestId('an-prefix')).toHaveValue('AST');
    await expect(an.getByTestId('an-sample')).toContainText(`AST-${await year(page)}-00001`);
    // a pattern without the running number → the server's reason in words, no sample
    await an.getByTestId('an-pattern').fill('{PREFIX}-{YYYY}');
    await expect(an.getByTestId('an-issues')).toContainText('needs the running number');
    await expect(an.getByTestId('an-sample')).toContainText('Fix the pattern');
    await expect(page.getByTestId('eb-save')).toBeDisabled();
    // token help inserts at the cursor
    await an.getByTestId('an-pattern').press('End');
    await an.getByTestId('an-token-SEQ5').click();
    await expect(an.getByTestId('an-pattern')).toHaveValue('{PREFIX}-{YYYY}{SEQ:5}');
    // monthly restart needs the month in the pattern
    await an.getByTestId('an-reset').selectOption('MONTHLY');
    await expect(an).toContainText('needs YYYY,MM');
    await an.getByTestId('an-reset').selectOption('YEARLY');
    await an.getByTestId('an-pattern').fill('{PREFIX}-{YYYY}-{SEQ:5}');
    await expect(an.getByTestId('an-sample')).toContainText(`AST-${await year(page)}-00002`);
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('eb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await dismissToasts(page);
    await page.getByTestId('eb-publish').click();
    const pub = page.getByRole('dialog', { name: /Publish/ });
    await expect(pub.getByTestId('publish-preview')).toBeVisible();
    await confirm(pub, /Publish/);

    // records: the numbered field is read-only ("assigned automatically"); the dropdown loads the master values
    await grant(page, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update']);
    await open(page, '/org/records/asset');
    await page.getByTestId('rec-new').click();
    const editor = page.getByTestId('rec-editor');
    await expect(editor.getByTestId('field-assetNo')).toBeDisabled();
    await expect(editor).toContainText('Assigned automatically');
    await editor.getByLabel(/^Name/).fill('Laptop');
    await editor.getByTestId('field-category').selectOption('A');
    await page.getByTestId('rec-save').click();
    await expect(editor).toBeHidden();
    const drawer = page.getByTestId('rec-drawer');
    await expect(drawer).toContainText(`AST-${await year(page)}-00001`);
    expect(errors()).toEqual([]);
  });

  test('form builder: conditions on the person’s role and the app read in plain language and preview on web / phone', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/forms');
    await page.getByTestId('fb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New form' });
    await dlg.getByTestId('fb-new-labels-en').fill('Context check');
    await confirm(dlg, 'Add');
    const inspector = page.getByTestId('fb-designer-inspector');
    // a field shown only on mobile
    await page.getByTestId('palette-text').click();
    await inspector.getByTestId('fb-designer-label-en').fill('Phone note');
    await inspector.getByTestId('fb-designer-visibleIf-add').click();
    const c0 = inspector.getByTestId('fb-designer-visibleIf-clause-0');
    await c0.getByRole('combobox', { name: 'Field' }).selectOption('$ctx.channel');
    await c0.getByRole('combobox', { name: 'Value' }).selectOption('MOBILE');
    await expect(inspector.getByTestId('fb-designer-visibleIf-summary')).toHaveText('Only on mobile.');
    await expect(inspector.getByTestId('fb-designer-visibleIf-raw')).toHaveCount(0);
    // a field shown to one role (role picker)
    await page.getByTestId('palette-text').click();
    await inspector.getByTestId('fb-designer-label-en').fill('Manager note');
    await inspector.getByTestId('fb-designer-visibleIf-add').click();
    const r0 = inspector.getByTestId('fb-designer-visibleIf-clause-0');
    await r0.getByRole('combobox', { name: 'Field' }).selectOption('$ctx.roles');
    await expect(r0.getByRole('combobox', { name: 'Operator' })).toHaveValue('has');
    const roleSelect = r0.getByRole('combobox', { name: 'Value' });
    await expect(roleSelect.locator('option')).not.toHaveCount(1);
    const label = (await roleSelect.locator('option').nth(1).textContent())!.trim();
    await roleSelect.selectOption({ index: 1 });
    await expect(inspector.getByTestId('fb-designer-visibleIf-summary')).toContainText(`Shown to ${label}`);
    expect(await axeScan(page)).toEqual([]);

    // preview: web hides the phone note, the phone frame shows it
    await page.getByRole('tab', { name: 'Preview' }).click();
    await expect(page.getByTestId('field-phone_note')).toHaveCount(0);
    await page.getByRole('radio', { name: 'Phone' }).click();
    await expect(page.getByTestId('fb-designer-phone').getByTestId('field-phone_note')).toBeVisible();
    // previewing as the picked role shows the manager note
    await page.getByTestId('fb-designer-preview-role').selectOption({ index: 1 });
    await expect(page.getByTestId('fb-designer-phone').getByTestId('field-manager_note')).toBeVisible();
    expect(errors()).toEqual([]);
  });

  test('workflow designer: state entry / exit actions with the per-type forms, listed in the publish preview', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/studio/workflows');
    await page.getByTestId('wb-new').click();
    const dlg = page.getByRole('dialog', { name: 'New workflow' });
    await dlg.getByTestId('wb-new-labels-en').fill('Entry actions flow');
    await confirm(dlg, 'Add');
    await page.getByTestId('wb-add-state').click();
    const si = page.getByTestId('wb-state-inspector');
    await si.getByTestId('wb-state-code').fill('DONE');
    await si.getByTestId('wb-state-labels-en').fill('Done');
    await si.getByTestId('wb-state-category').selectOption('DONE');
    await si.getByRole('checkbox', { name: /Final state/ }).check();
    await si.getByTestId('wb-enter-add').click();
    await si.getByTestId('wb-enter-effect-0-type').selectOption('createTask');
    await si.getByTestId('wb-enter-effect-0-title').fill('Archive the paperwork');
    await si.getByTestId('wb-exit-add').click();
    await expect(si.getByTestId('wb-exit-effect-0-to')).toHaveValue('OWNER');
    // P9-S3: the person picks the template from the organization's list (no hard-coded default).
    await si.getByTestId('wb-exit-effect-0-template').selectOption({ index: 1 });
    // webhook is not offered yet
    await expect(si.getByTestId('wb-enter-effect-0-type').locator('option[value="webhook"]')).toBeDisabled();
    await expect(page.getByTestId('wb-state-DONE')).toContainText('2 actions');
    await page.getByTestId('wb-add-transition').click();
    const ti = page.getByTestId('wb-tr-inspector');
    await ti.getByTestId('wb-tr-from').selectOption('NEW');
    await ti.getByTestId('wb-tr-to').selectOption('DONE');
    await ti.getByTestId('wb-tr-action').fill('finish');
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('wb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await dismissToasts(page);
    await page.getByTestId('wb-publish').click();
    const pub = page.getByRole('dialog', { name: /Publish/ });
    await expect(pub.getByTestId('publish-effects')).toContainText('Entering Done');
    await expect(pub.getByTestId('publish-effects')).toContainText('Archive the paperwork');
    await confirm(pub, /Publish/);
    const wf = await api<{ published: { states: { code: string; onEnter?: { type: string }[] }[] } }>(page, 'GET', '/admin/studio/workflows/entry_actions_flow');
    expect(wf.published.states.find((s) => s.code === 'DONE')?.onEnter?.[0].type).toBe('createTask');
    expect(errors()).toEqual([]);
  });

  test('approval rule editor: the plan’s approval level limit', async ({ page }) => {
    const errors = trackErrors(page);
    const e = await api<{ version: number }>(page, 'POST', '/admin/studio/entities', { key: 'asset', labels: { en: 'Asset' }, pluralLabels: { en: 'Assets' }, reason: REASON });
    const d = await api<{ version: number }>(page, 'PATCH', '/admin/studio/entities/asset', { definition: { schema: { schemaVersion: 1, fields: [{ key: 'name', type: 'text', labels: { en: 'Name' } }] } }, version: e.version, reason: REASON });
    await api(page, 'POST', '/admin/studio/entities/asset/publish', { version: d.version, reason: REASON });
    await api(page, 'POST', '/admin/studio/approval-rules', { key: 'big', labels: { en: 'Big rule' }, entityKey: 'asset', definition: { triggerActions: ['submit'], steps: [{ route: { type: 'LEVELS_UP', levels: 1 } }] }, reason: REASON });
    await open(page, '/org/studio/approval-rules?rule=big');
    await expect(page.getByTestId('ar-steps-limit')).toContainText('up to 5 approval levels');
    for (let i = 0; i < 4; i++) await page.getByTestId('ar-add-step').click();
    await expect(page.getByTestId('ar-steps-limit')).toContainText('(5 used)');
    await expect(page.getByTestId('ar-add-step')).toBeDisabled();
    expect(await axeScan(page)).toEqual([]);
    // the server refuses a sixth level with 409 QUOTA_EXCEEDED (another client)
    const r = await api<{ version: number }>(page, 'GET', '/admin/studio/approval-rules/big');
    const msg = await page.evaluate(
      async ([v, reason]) => {
        try {
          await (window as unknown as { __bp: Bp }).__bp.tenantApi('PATCH', '/admin/studio/approval-rules/big', { definition: { triggerActions: ['submit'], steps: Array.from({ length: 6 }, () => ({ route: { type: 'LEVELS_UP', levels: 1 } })) }, version: v, reason });
          return 'saved';
        } catch (x) {
          return `${(x as { code: string }).code} ${JSON.stringify((x as { details: unknown }).details)}`;
        }
      },
      [r.version, REASON] as const,
    );
    expect(msg).toContain('QUOTA_EXCEEDED');
    expect(msg).toContain('max_approval_levels');
    expect(errors()).toEqual([]);
  });
});
