/**
 * Phase 6 exit scenario (PHASE6_CONTRACT §9) against the in-browser mock, through the screens: an Asset entity and an
 * inspection form, a 3-state workflow drawn in the workflow builder, an amount-based approval rule made in the rule
 * editor and checked in the Rule tester, a record created in the records screen, submitted and sent for approval,
 * then approved by the manager in the approvals inbox — and the record is ACTIVE. A second flow covers bulk approval
 * with per-item results and delegations. axe (wcag22aa) on every new screen.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { actAs, axeScan, dismissToasts, expectScreenReady, trackErrors } from './helpers';

const REASON = 'Phase 6 exit scenario';
/** Sample tenant people (src/data/seed): the Org Admin, the zonal manager and a sales executive in her zone. */
const MANAGER = 'emp_6';
const FIELD = 'emp_13';
const ADMIN = 'emp_1';

async function confirm(dialog: Locator, button: string | RegExp) {
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}
async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}
type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown>; mockGrant(keys: string[], userId?: string): void; actAsUser(id: string): void };
const bp = (page: Page) => page.evaluate(() => Boolean((window as unknown as { __bp?: Bp }).__bp));
const api = <T = Record<string, unknown>>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;
const grant = (page: Page, keys: string[], userId?: string) => page.evaluate(([k, u]) => (window as unknown as { __bp: Bp }).__bp.mockGrant(k as string[], (u as string) || undefined), [keys, userId ?? ''] as const);
const uuid = (page: Page) => page.evaluate(() => crypto.randomUUID());

const SCHEMA = {
  schemaVersion: 1,
  fields: [
    { key: 'assetTag', type: 'text', labels: { en: 'Asset tag' }, required: true, unique: true },
    { key: 'name', type: 'text', labels: { en: 'Name' }, required: true },
    { key: 'amount', type: 'currency', labels: { en: 'Purchase value' }, required: true, min: 0 },
  ],
};

/** Entity (draft) + inspection form through the API: the entity and form builders have their own specs. */
async function entityDraft(page: Page) {
  const e = await api<{ version: number }>(page, 'POST', '/admin/studio/entities', { key: 'asset', labels: { en: 'Asset' }, pluralLabels: { en: 'Assets' }, reason: REASON });
  return api<{ version: number }>(page, 'PATCH', '/admin/studio/entities/asset', { definition: { schema: SCHEMA, searchFields: ['assetTag', 'name'], listColumns: ['assetTag', 'amount'], titleTemplate: '{assetTag} — {name}', ownerMode: 'ASSIGNED' }, version: e.version, reason: REASON });
}
async function entityPublish(page: Page, version: number) {
  const d = await api<{ version: number; draft: Record<string, unknown> }>(page, 'PATCH', '/admin/studio/entities/asset', { definition: { schema: SCHEMA, searchFields: ['assetTag', 'name'], listColumns: ['assetTag', 'amount'], titleTemplate: '{assetTag} — {name}', ownerMode: 'ASSIGNED', workflowKey: 'asset_flow' }, version, reason: REASON });
  await api(page, 'POST', '/admin/studio/entities/asset/publish', { version: d.version, reason: REASON });
  const f = await api<{ version: number }>(page, 'POST', '/admin/studio/forms', { key: 'asset_inspection', labels: { en: 'Asset inspection' }, purpose: 'entity', entityKey: 'asset', schema: { schemaVersion: 1, fields: [{ key: 'ok', type: 'checkbox', labels: { en: 'Condition OK' }, required: true }] }, reason: REASON });
  await api(page, 'POST', '/admin/studio/forms/asset_inspection/publish', { version: f.version, reason: REASON });
  await grant(page, ['entity.asset.view', 'entity.asset.create', 'entity.asset.update', 'entity.asset.delete']);
}
const FLOW = {
  states: [
    { code: 'DRAFT', category: 'OPEN', labels: { en: 'Draft' }, initial: true },
    { code: 'SUBMITTED', category: 'IN_PROGRESS', labels: { en: 'Submitted' } },
    { code: 'ACTIVE', category: 'DONE', labels: { en: 'Active' }, terminal: true },
  ],
  transitions: [
    { from: 'DRAFT', to: 'SUBMITTED', action: 'submit', labels: { en: 'Submit' } },
    { from: 'SUBMITTED', to: 'ACTIVE', action: 'activate', labels: { en: 'Activate' } },
  ],
};
async function ruleViaApi(page: Page, steps: unknown[]) {
  const r = await api<{ version: number }>(page, 'POST', '/admin/studio/approval-rules', { key: 'asset_value', labels: { en: 'High-value asset' }, entityKey: 'asset', definition: { triggerActions: ['activate'], condition: { '>': [{ var: 'amount' }, 50000] }, steps }, reason: REASON });
  await api(page, 'POST', '/admin/studio/approval-rules/asset_value/publish', { version: r.version, reason: REASON });
}
/** A record of the field user, submitted and sent for approval (amount above the threshold). */
async function pendingRecord(page: Page, tag: string) {
  const rec = await api<{ id: string; version: number }>(page, 'POST', '/entities/asset/records', { data: { assetTag: tag, name: 'Server', amount: 90000 }, ownerUserId: FIELD });
  const s = await api<{ record: { version: number } }>(page, 'POST', `/entities/asset/records/${rec.id}/transitions`, { transition: 'submit', operationId: await uuid(page), version: rec.version });
  const a = await api<{ outcome: string; log: { approvalRequestId: string } }>(page, 'POST', `/entities/asset/records/${rec.id}/transitions`, { transition: 'activate', operationId: await uuid(page), version: s.record.version });
  expect(a.outcome).toBe('PENDING_APPROVAL');
  return { recordId: rec.id, requestId: a.log.approvalRequestId };
}
async function asManager(page: Page) {
  await page.evaluate((id) => (window as unknown as { __bp: Bp }).__bp.actAsUser(id), MANAGER);
}

test.describe('Phase 6 exit: Asset', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
    expect(await bp(page)).toBe(true);
  });

  test('define entity, form, 3-state workflow and amount rule; create, submit; the manager approves', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    const draft = await entityDraft(page);

    // 1. the workflow, drawn in the builder
    await open(page, '/org/studio/workflows');
    await page.getByTestId('wb-new').click();
    const nd = page.getByRole('dialog', { name: 'New workflow' });
    await nd.getByTestId('wb-new-labels-en').fill('Asset flow');
    await confirm(nd, 'Add');
    await page.getByTestId('wb-states').getByTestId('wb-state-NEW').click();
    const si = page.getByTestId('wb-state-inspector');
    await si.getByTestId('wb-state-code').fill('DRAFT');
    await si.getByTestId('wb-state-labels-en').fill('Draft');
    for (const [code, label, cat] of [['SUBMITTED', 'Submitted', 'IN_PROGRESS'], ['ACTIVE', 'Active', 'DONE']] as const) {
      await page.getByTestId('wb-add-state').click();
      await si.getByTestId('wb-state-code').fill(code);
      await si.getByTestId('wb-state-labels-en').fill(label);
      await si.getByTestId('wb-state-category').selectOption(cat);
    }
    await si.getByRole('checkbox', { name: /Final state/ }).check();
    const ti = page.getByTestId('wb-tr-inspector');
    for (const [from, to, action, label] of [['DRAFT', 'SUBMITTED', 'submit', 'Submit'], ['SUBMITTED', 'ACTIVE', 'activate', 'Activate']] as const) {
      await page.getByTestId('wb-add-transition').click();
      await ti.getByTestId('wb-tr-from').selectOption(from);
      await ti.getByTestId('wb-tr-to').selectOption(to);
      await ti.getByTestId('wb-tr-action').fill(action);
      await ti.getByTestId('wb-tr-labels-en').fill(label);
    }
    await expect(page.getByTestId('wb-issues')).toHaveCount(0);
    await page.getByTestId('wb-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await page.getByTestId('wb-publish').click();
    const wp = page.getByRole('dialog', { name: /Publish Asset flow/ });
    await expect(wp.getByTestId('publish-diff')).toContainText('SUBMITTED/activate→ACTIVE');
    await confirm(wp, 'Publish');
    await expect(page.getByTestId('wb-versions')).toContainText('Version 1');

    // 2. the entity points at it; the inspection form
    await entityPublish(page, draft.version);

    // 3. the approval rule, made in the rule editor
    await open(page, '/org/studio/approval-rules');
    await page.getByTestId('ar-new').click();
    const rd = page.getByRole('dialog', { name: 'New rule' });
    await rd.getByTestId('ar-new-labels-en').fill('High-value asset');
    await expect(rd.getByTestId('ar-new-key')).toHaveValue('high_value_asset');
    await rd.getByTestId('ar-new-entity').selectOption('asset');
    await confirm(rd, 'Add');
    const ed = page.getByTestId('ar-editor');
    await expect(ed).toContainText('High-value asset');
    await ed.getByTestId('ar-triggers').getByRole('checkbox', { name: /activate/i }).check();
    await ed.getByTestId('ar-condition-add').click();
    const clause = ed.getByTestId('ar-condition-clause-0');
    await clause.getByLabel('Field').selectOption('amount');
    await clause.getByLabel('Operator').selectOption('>');
    await clause.getByLabel('Value').fill('50000');
    await ed.getByTestId('ar-step-0-route').selectOption('USERS');
    await ed.getByTestId('ar-step-0-user').selectOption(MANAGER);
    await ed.getByTestId('ar-step-0-user-add').click();
    await expect(page.getByTestId('ar-issues')).toHaveCount(0);
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('ar-save').click();
    await confirm(page.getByRole('dialog', { name: 'Save draft' }), 'Save draft');
    await page.getByTestId('ar-publish').click();
    await confirm(page.getByRole('dialog', { name: /Publish High-value asset/ }), 'Publish');
    await expect(page.getByTestId('ar-versions')).toContainText('Version 1');

    // 4. the Rule tester: 80 000 matches and routes to the manager; 100 does not
    await page.getByRole('tab', { name: 'Rule tester' }).click();
    const rt = page.getByTestId('rt-form');
    await rt.getByTestId('rt-entity').selectOption('asset');
    await rt.getByTestId('rt-action').selectOption('activate');
    await rt.getByTestId('rt-requester').selectOption(FIELD);
    await rt.getByLabel(/^Purchase value/).fill('80000');
    await rt.getByTestId('rt-run').click();
    await expect(page.getByTestId('rt-matched')).toContainText('High-value asset');
    await expect(page.getByTestId('rt-steps')).toContainText('Priya Menon');
    await expect(page.getByTestId('rt-steps')).toContainText('Named in the rule');
    await rt.getByLabel(/^Purchase value/).fill('100');
    await rt.getByTestId('rt-run').click();
    await expect(page.getByTestId('rt-candidates')).toContainText('Condition not met');
    expect(await axeScan(page)).toEqual([]);

    // 5. a record, created and submitted in the records screen
    await open(page, '/org/records/asset');
    await page.getByTestId('rec-new').click();
    const editor = page.getByTestId('rec-editor');
    await editor.getByLabel(/^Asset tag/).fill('IT-0001');
    await editor.getByLabel(/^Name/).fill('Laptop');
    await editor.getByLabel(/^Purchase value/).fill('80000');
    await editor.getByTestId('rec-owner').selectOption(FIELD);
    await page.getByTestId('rec-save').click();
    await expect(page.getByTestId('rec-editor')).toBeHidden();
    await dismissToasts(page);
    // the new record opens in its drawer
    const drawer = page.getByTestId('rec-drawer');
    await drawer.getByRole('tab', { name: 'Workflow' }).click();
    await drawer.getByTestId('rec-tr-submit').click();
    await page.getByTestId('transition-confirm').click();
    await expect(drawer.getByTestId('rec-tr-activate')).toBeVisible();
    await drawer.getByTestId('rec-tr-activate').click();
    await page.getByTestId('transition-confirm').click();
    await expect(drawer).toContainText('approval');
    await expect(drawer.getByTestId('rec-tr-activate')).toHaveCount(0);

    // 6. the manager approves in the approvals inbox
    await grant(page, ['approval.inbox.view', 'approval.request.act'], MANAGER);
    await asManager(page);
    await open(page, '/mgr/approvals');
    await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
    const row = page.getByTestId('ai-list').getByRole('row', { name: /IT-0001/ });
    await expect(row).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await row.click();
    const detail = page.getByTestId('ai-detail');
    await expect(detail).toHaveAttribute('data-status', 'PENDING');
    await expect(detail.getByTestId('ai-steps')).toContainText('Priya Menon');
    await expect(detail.getByTestId('ai-record')).toBeVisible();
    expect(await axeScan(page)).toEqual([]);
    await detail.getByTestId('ai-approve').click();
    await page.getByTestId('ai-comment-input').fill('Invoice checked');
    await page.getByTestId('ai-confirm').click();
    await expect(detail).toHaveAttribute('data-status', 'APPROVED');
    await expect(detail.getByTestId('ai-history')).toContainText('Approved');

    // 7. the record moved to ACTIVE
    await actAs(page, 'ORG');
    const recs = await api<{ stateKey: string; pendingApprovalRequestId: string | null }[]>(page, 'GET', '/entities/asset/records');
    expect(recs).toEqual([expect.objectContaining({ stateKey: 'ACTIVE', pendingApprovalRequestId: null })]);
    expect(errors()).toEqual([]);
  });

  test('bulk approve with per-item results; delegations', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = trackErrors(page);
    const draft = await entityDraft(page);
    const wf = await api<{ version: number }>(page, 'POST', '/admin/studio/workflows', { key: 'asset_flow', labels: { en: 'Asset flow' }, definition: FLOW, reason: REASON });
    await api(page, 'POST', '/admin/studio/workflows/asset_flow/publish', { version: wf.version, reason: REASON });
    await entityPublish(page, draft.version);
    await ruleViaApi(page, [{ route: { type: 'USERS', userIds: [MANAGER] } }]);
    const a = await pendingRecord(page, 'IT-0101');
    const b = await pendingRecord(page, 'IT-0102');
    const c = await pendingRecord(page, 'IT-0103');
    await grant(page, ['approval.inbox.view', 'approval.request.act', 'approval.request.bulk_act', 'approval.delegation.manage'], MANAGER);

    await asManager(page);
    await open(page, '/mgr/approvals');
    const list = page.getByTestId('ai-list');
    await expect(list.getByRole('row', { name: /IT-010/ })).toHaveCount(3);
    // the third request is decided elsewhere meanwhile (another tab): its bulk item fails alone
    await list.getByRole('row', { name: /IT-0101/ }).getByRole('checkbox').check();
    await list.getByRole('row', { name: /IT-0102/ }).getByRole('checkbox').check();
    await list.getByRole('row', { name: /IT-0103/ }).getByRole('checkbox').check();
    await api(page, 'POST', `/approvals/requests/${c.requestId}/actions`, { action: 'RETURN', comment: 'missing invoice', operationId: await uuid(page), version: 1 });
    await page.getByTestId('ai-bulk-approve').click();
    await page.getByTestId('ai-bulk-confirm').click();
    const results = page.getByTestId('ai-bulk-results');
    await expect(results.locator('[data-ok="true"]')).toHaveCount(2);
    await expect(results.locator('[data-ok="false"]')).toContainText('already decided');
    expect(await axeScan(page)).toEqual([]);
    await page.getByTestId('ai-bulk-close').click();
    await expect(list.getByRole('row', { name: /IT-010/ })).toHaveCount(0);
    for (const r of [a, b]) expect(await api(page, 'GET', `/approvals/requests/${r.requestId}`)).toMatchObject({ status: 'APPROVED' });
    // decided by me
    await page.getByRole('tab', { name: 'Decided by me' }).click();
    await expect(page.getByTestId('ai-list').getByRole('row', { name: /IT-010/ })).toHaveCount(3);

    // delegations: the Org Admin (approval.rule.manage) hands the manager's approvals to herself for a while, then revokes it
    await actAs(page, 'ORG');
    await open(page, '/org/approvals/delegations');
    await expect(page.getByRole('heading', { name: 'Approval delegations' })).toBeVisible();
    await page.getByTestId('ad-new').click();
    const dlg = page.getByRole('dialog', { name: 'New delegation' });
    await dlg.getByTestId('ad-from').selectOption(MANAGER);
    await dlg.getByTestId('ad-to').selectOption(ADMIN);
    expect(await axeScan(page)).toEqual([]);
    await confirm(dlg, 'Add');
    await page.getByRole('radio', { name: 'Whole organization' }).click();
    const dl = page.getByTestId('ad-list');
    await expect(dl.getByRole('row', { name: /Priya Menon/ })).toContainText('Active');
    await dl.getByRole('button', { name: 'Revoke' }).click();
    await confirm(page.getByRole('dialog', { name: 'Revoke this delegation?' }), 'Revoke');
    await expect(dl.getByRole('row', { name: /Priya Menon/ })).toContainText('Revoked');
    expect(errors()).toEqual([]);
  });
});
