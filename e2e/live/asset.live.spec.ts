/**
 * Opt-in Phase 6 exit scenario against the REAL backend (Playwright project `live`):
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… E2E_MANAGER_IDENTIFIER=… E2E_FIELD_IDENTIFIER=… \
 *     npx playwright test --project=live e2e/live/asset.live.spec.ts
 *
 * The Org Admin defines a uniquely named Asset entity (with an amount), a 3-state workflow and an amount-based rule
 * routed to the manager, gives the generated permissions to the admin and manager roles, creates a record owned by
 * the field user in the records screen and submits it; the manager opens it in the approvals inbox and approves; the
 * record reaches its final state. The Rule tester and the screens are checked on the way. Credentials come from the
 * environment only (E2E_MANAGER_PASSWORD defaults to E2E_ORG_PASSWORD) — never commit them.
 *
 * Cleanup (always, afterAll): the role permissions are put back as they were, the record is deleted, the rule and the
 * entity are deactivated. Studio definitions have no delete endpoint, so the deactivated `e2e_*` entity, rule and
 * workflow keys stay (unique per run).
 */
import { expect, installLoadRecovery, test, type Browser, type Page } from '../fixtures';
import { expectScreenReady } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const MANAGER_ID = process.env.E2E_MANAGER_IDENTIFIER ?? '';
const MANAGER_PASSWORD = process.env.E2E_MANAGER_PASSWORD ?? PASSWORD;
const FIELD_ID = process.env.E2E_FIELD_IDENTIFIER ?? '';
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(
  process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD || !MANAGER_ID || !FIELD_ID,
  'Live Asset scenario: set E2E_LIVE=1, E2E_ORG_IDENTIFIER, E2E_ORG_PASSWORD, E2E_MANAGER_IDENTIFIER and E2E_FIELD_IDENTIFIER',
);
test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36);
const ENTITY = `e2e_asset_${RUN}`;
const FLOW = `e2e_flow_${RUN}`;
const RULE = `e2e_rule_${RUN}`;
const TAG = `E2E-${RUN.toUpperCase()}`;
const REASON = 'Live e2e Asset scenario (cleaned up)';
const L = (en: string) => ({ en });
const PERMS = ['view', 'create', 'update', 'delete'].map((a) => `entity.${ENTITY}.${a}`);

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
const call = <T = Record<string, unknown>>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;

let admin: Page;
let manager: Page;
let managerUserId = '';
let adminUserId = '';
let fieldUserId = '';
let recordId = '';
const restoreRoles: { id: string; keys: string[] }[] = [];

async function signIn(browser: Browser, identifier: string, password: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await installLoadRecovery(page, test.info());
  await page.goto(`/login/${ORG_CODE}`);
  await page.getByLabel('Mobile number, employee code or e-mail').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/(org|mgr|me)(\/|$)/, { timeout: 20_000 });
  await page.waitForFunction(() => '__bp' in window);
  return page;
}
async function visit(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
  await expect(page.getByTestId('error-state')).toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  admin = await signIn(browser, ADMIN_ID, PASSWORD);
  manager = await signIn(browser, MANAGER_ID, MANAGER_PASSWORD);
  managerUserId = ((await call<{ user: { id: string } }>(manager, 'GET', '/auth/me')).user ?? {}).id;
  adminUserId = ((await call<{ user: { id: string } }>(admin, 'GET', '/auth/me')).user ?? {}).id;
  const found = await call<{ id: string }[]>(admin, 'GET', `/admin/users?search=${encodeURIComponent(FIELD_ID)}`);
  fieldUserId = found[0]?.id ?? '';
  expect(managerUserId && fieldUserId).toBeTruthy();
});

test.afterAll(async () => {
  if (!admin) return;
  const quiet = (p: Promise<unknown>) => p.catch(() => undefined);
  const versionOf = async (path: string) => ((await quiet(call<{ version: number }>(admin, 'GET', path))) as { version?: number } | undefined)?.version;
  if (recordId) {
    const v = await versionOf(`/entities/${ENTITY}/records/${recordId}`);
    if (v) await quiet(call(admin, 'DELETE', `/entities/${ENTITY}/records/${recordId}`, { version: v, reason: REASON }));
  }
  for (const r of restoreRoles) {
    const cur = await quiet(call<{ version: number }>(admin, 'GET', `/admin/roles/${r.id}`));
    if (cur) await quiet(call(admin, 'PATCH', `/admin/roles/${r.id}`, { permissionKeys: r.keys, version: (cur as { version: number }).version, reason: REASON }));
  }
  for (const path of [`/admin/studio/approval-rules/${RULE}`, `/admin/studio/entities/${ENTITY}`]) {
    const v = await versionOf(path);
    if (v) await quiet(call(admin, 'POST', `${path}/deactivate`, { version: v, reason: REASON }));
  }
  await admin.context().close();
  await manager?.context().close();
});

test('the admin defines the workflow, entity, rule and grants the generated permissions', async () => {
  const wf = await call<{ version: number }>(admin, 'POST', '/admin/studio/workflows', {
    key: FLOW,
    labels: L('E2E asset flow'),
    definition: {
      states: [
        { code: 'DRAFT', category: 'OPEN', labels: L('Draft'), initial: true },
        { code: 'SUBMITTED', category: 'IN_PROGRESS', labels: L('Submitted') },
        { code: 'ACTIVE', category: 'DONE', labels: L('Active'), terminal: true },
      ],
      transitions: [
        { from: 'DRAFT', to: 'SUBMITTED', action: 'submit', labels: L('Submit') },
        { from: 'SUBMITTED', to: 'ACTIVE', action: 'activate', labels: L('Activate') },
      ],
    },
    reason: REASON,
  });
  await call(admin, 'POST', `/admin/studio/workflows/${FLOW}/publish`, { version: wf.version, reason: REASON });
  const en = await call<{ version: number }>(admin, 'POST', '/admin/studio/entities', {
    key: ENTITY,
    labels: L('E2E asset'),
    pluralLabels: L('E2E assets'),
    definition: {
      schema: {
        schemaVersion: 1,
        fields: [
          { key: 'assetTag', type: 'text', labels: L('Asset tag'), required: true, unique: true },
          { key: 'amount', type: 'currency', labels: L('Purchase value'), required: true, min: 0 },
        ],
      },
      titleTemplate: '{assetTag}',
      searchFields: ['assetTag'],
      listColumns: ['assetTag', 'amount'],
      workflowKey: FLOW,
      ownerMode: 'ASSIGNED',
    },
    reason: REASON,
  });
  await call(admin, 'POST', `/admin/studio/entities/${ENTITY}/publish`, { version: en.version, reason: REASON });
  const rule = await call<{ version: number }>(admin, 'POST', '/admin/studio/approval-rules', {
    key: RULE,
    labels: L('E2E high-value asset'),
    entityKey: ENTITY,
    definition: { triggerActions: ['activate'], condition: { '>': [{ var: 'amount' }, 50000] }, steps: [{ route: { type: 'USERS', userIds: [managerUserId] } }] },
    reason: REASON,
  });
  await call(admin, 'POST', `/admin/studio/approval-rules/${RULE}/publish`, { version: rule.version, reason: REASON });

  const roles = await call<{ id: string; key: string }[]>(admin, 'GET', '/admin/roles');
  for (const key of ['ORG_ADMIN', 'MANAGER']) {
    const id = roles.find((r) => r.key === key)?.id;
    if (!id) continue;
    const role = await call<{ permissionKeys: string[]; version: number }>(admin, 'GET', `/admin/roles/${id}`);
    restoreRoles.push({ id, keys: role.permissionKeys });
    await call(admin, 'PATCH', `/admin/roles/${id}`, { permissionKeys: [...role.permissionKeys, ...PERMS], version: role.version, reason: REASON });
  }

  // the rule editor and the tester show it
  await visit(admin, `/org/studio/approval-rules?rule=${RULE}`);
  await expect(admin.getByTestId('ar-editor')).toContainText('E2E high-value asset');
  await admin.getByRole('tab', { name: 'Rule tester' }).click();
  const rt = admin.getByTestId('rt-form');
  await rt.getByTestId('rt-entity').selectOption(ENTITY);
  await rt.getByTestId('rt-action').selectOption('activate');
  await rt.getByTestId('rt-requester').selectOption(adminUserId);
  await rt.getByTestId('rt-owner').selectOption(fieldUserId);
  await rt.getByLabel(/^Purchase value/).fill('90000');
  await rt.getByTestId('rt-run').click();
  await expect(admin.getByTestId('rt-matched')).toContainText('E2E high-value asset');
});

test('the admin creates a record owned by the field user and submits it for approval', async () => {
  await admin.reload(); // fresh /auth/me with the generated permissions
  await visit(admin, `/org/records/${ENTITY}`);
  await admin.getByTestId('rec-new').click();
  const editor = admin.getByTestId('rec-editor');
  await editor.getByLabel(/^Asset tag/).fill(TAG);
  await editor.getByLabel(/^Purchase value/).fill('90000');
  await editor.getByTestId('rec-owner').selectOption(fieldUserId);
  await admin.getByTestId('rec-save').click();
  const drawer = admin.getByTestId('rec-drawer');
  await expect(drawer).toBeVisible();
  const list = await call<{ id: string; data: { assetTag: string } }[]>(admin, 'GET', `/entities/${ENTITY}/records`);
  recordId = list.find((r) => r.data.assetTag === TAG)?.id ?? '';
  expect(recordId).toBeTruthy();
  await drawer.getByRole('tab', { name: 'Workflow' }).click();
  await drawer.getByTestId('rec-tr-submit').click();
  await admin.getByTestId('transition-confirm').click();
  await drawer.getByTestId('rec-tr-activate').click();
  await admin.getByTestId('transition-confirm').click();
  await expect(drawer.getByTestId('rec-tr-activate')).toHaveCount(0);
  const rec = await call<{ stateKey: string; pendingApprovalRequestId: string | null }>(admin, 'GET', `/entities/${ENTITY}/records/${recordId}`);
  expect(rec).toMatchObject({ stateKey: 'SUBMITTED', pendingApprovalRequestId: expect.any(String) });
});

test('the manager approves it from the approvals inbox; the record is ACTIVE', async () => {
  await visit(manager, '/mgr/approvals');
  const row = manager.getByTestId('ai-list').getByRole('row', { name: new RegExp(TAG) });
  await expect(row).toBeVisible();
  await row.click();
  const detail = manager.getByTestId('ai-detail');
  await expect(detail).toHaveAttribute('data-status', 'PENDING');
  await detail.getByTestId('ai-approve').click();
  await manager.getByTestId('ai-comment-input').fill('Live e2e approval');
  await manager.getByTestId('ai-confirm').click();
  await expect(detail).toHaveAttribute('data-status', 'APPROVED');
  const rec = await call<{ stateKey: string; pendingApprovalRequestId: string | null }>(admin, 'GET', `/entities/${ENTITY}/records/${recordId}`);
  expect(rec).toMatchObject({ stateKey: 'ACTIVE', pendingApprovalRequestId: null });
});
