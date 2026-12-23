/**
 * Opt-in Phase 6 audit additions (PHASE6_CONTRACT §11.9) against the REAL backend (Playwright project `live`):
 *
 *   E2E_LIVE=1 E2E_ORG_IDENTIFIER=… E2E_ORG_PASSWORD=… E2E_MANAGER_IDENTIFIER=… \
 *     npx playwright test --project=live e2e/live/audit6.live.spec.ts
 *
 * 1. Master values for any signed-in user: an entity with a master dropdown; the manager's role gets only
 *    `entity.<key>.create` — the admin masters endpoint stays 403 for them while `GET /masters/:key/values` answers;
 *    the records screen loads its dropdown from `/masters/…` (never `/admin/masters/…`).
 * 2. Auto-numbering: the entity numbers its records (`{PREFIX}-{YYYY}-{SEQ:5}`); the field is read-only in the editor;
 *    a typed number → 400 READ_ONLY reason AUTO_NUMBER; an invalid pattern is refused with the translated codes.
 * 3. Tenant terminology in the shell: the admin renames "visit"; the manager's open page picks it up from
 *    `GET /me/terminology` when the config version moves (menu label), without signing in again.
 * 4. Approval levels: a rule with more steps than the plan allows → 409 QUOTA_EXCEEDED max_approval_levels.
 *
 * Credentials come from the environment only (E2E_MANAGER_PASSWORD defaults to E2E_ORG_PASSWORD) — never commit them.
 * Cleanup (afterAll): the terminology override set and the role permissions are put back, records deleted, the entity
 * and rule deactivated (studio keys `e2e_*` are unique per run).
 */
import { expect, installLoadRecovery, test, type Browser, type Page } from '../fixtures';
import { expectScreenReady, orgToday } from '../helpers';

const ADMIN_ID = process.env.E2E_ORG_IDENTIFIER ?? '';
const PASSWORD = process.env.E2E_ORG_PASSWORD ?? '';
const MANAGER_ID = process.env.E2E_MANAGER_IDENTIFIER ?? '';
const MANAGER_PASSWORD = process.env.E2E_MANAGER_PASSWORD ?? PASSWORD;
const ORG_CODE = process.env.E2E_ORG_CODE ?? 'DEMO';

test.skip(process.env.E2E_LIVE !== '1' || !ADMIN_ID || !PASSWORD || !MANAGER_ID, 'Live §11.9 checks: set E2E_LIVE=1, E2E_ORG_IDENTIFIER, E2E_ORG_PASSWORD and E2E_MANAGER_IDENTIFIER');
test.describe.configure({ mode: 'serial' });

const RUN = Date.now().toString(36);
const ENTITY = `e2e_num_${RUN}`;
const RULE = `e2e_lvl_${RUN}`;
const MASTER = 'customer_category';
const REASON = 'Live e2e §11.9 checks (cleaned up)';
const L = (en: string) => ({ en });
/** The organization's year (set once signed in; auto-numbers reset by it), not the UTC one. */
let YEAR = '';
const SCHEMA = {
  schemaVersion: 1,
  fields: [
    { key: 'assetNo', type: 'text', labels: L('Asset no.') },
    { key: 'name', type: 'text', labels: L('Name'), required: true },
    { key: 'category', type: 'dropdown', labels: L('Category'), options: `master:${MASTER}` },
  ],
};

type Bp = { tenantApi(m: string, p: string, b?: unknown): Promise<unknown> };
const call = <T = Record<string, unknown>>(page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b), [method, path, body] as const) as Promise<T>;
/** The error of a call that must fail: `code status details` as one string. */
const failure = (page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(
    async ([m, p, b]) => {
      try {
        await (window as unknown as { __bp: Bp }).__bp.tenantApi(m as string, p as string, b);
        return 'OK';
      } catch (e) {
        const x = e as { code?: string; status?: number; details?: unknown };
        return `${x.code} ${x.status} ${JSON.stringify(x.details ?? null)}`;
      }
    },
    [method, path, body] as const,
  );

let admin: Page;
let manager: Page;
const restoreRoles: { id: string; keys: string[] }[] = [];
let termsBefore: Record<string, { en?: string; hi?: string; mr?: string }> | null = null;
const recordIds: string[] = [];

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
  YEAR = (await orgToday(admin)).slice(0, 4);
  manager = await signIn(browser, MANAGER_ID, MANAGER_PASSWORD);
});

test.afterAll(async () => {
  if (!admin) return;
  const quiet = (p: Promise<unknown>) => p.catch(() => undefined);
  const versionOf = async (path: string) => ((await quiet(call<{ version: number }>(admin, 'GET', path))) as { version?: number } | undefined)?.version;
  if (termsBefore) {
    const v = await versionOf('/admin/terminology');
    if (v) await quiet(call(admin, 'PUT', '/admin/terminology', { terms: termsBefore, version: v, reason: REASON }));
  }
  for (const id of recordIds) {
    const v = await versionOf(`/entities/${ENTITY}/records/${id}`);
    if (v) await quiet(call(admin, 'DELETE', `/entities/${ENTITY}/records/${id}`, { version: v, reason: REASON }));
  }
  for (const r of restoreRoles) {
    const v = await versionOf(`/admin/roles/${r.id}`);
    if (v) await quiet(call(admin, 'PATCH', `/admin/roles/${r.id}`, { permissionKeys: r.keys, version: v, reason: REASON }));
  }
  for (const path of [`/admin/studio/approval-rules/${RULE}`, `/admin/studio/entities/${ENTITY}`]) {
    const v = await versionOf(path);
    if (v) await quiet(call(admin, 'POST', `${path}/deactivate`, { version: v, reason: REASON }));
  }
  await admin.context().close();
  await manager?.context().close();
});

async function grantRoleOf(page: Page, keys: string[]) {
  const me = await call<{ roles: { key: string }[] }>(page, 'GET', '/auth/me');
  const roles = await call<{ id: string; key: string }[]>(admin, 'GET', '/admin/roles');
  for (const { key } of me.roles) {
    const id = roles.find((r) => r.key === key)?.id;
    if (!id || restoreRoles.some((x) => x.id === id)) continue;
    const role = await call<{ permissionKeys: string[]; version: number }>(admin, 'GET', `/admin/roles/${id}`);
    restoreRoles.push({ id, keys: role.permissionKeys });
    await call(admin, 'PATCH', `/admin/roles/${id}`, { permissionKeys: [...new Set([...role.permissionKeys, ...keys])], version: role.version, reason: REASON });
  }
}

test('auto-numbering: invalid settings refused with the server codes, then an entity that numbers its records', async () => {
  const e = await call<{ version: number }>(admin, 'POST', '/admin/studio/entities', { key: ENTITY, labels: L(`E2E numbered ${RUN}`), pluralLabels: L(`E2E numbered ${RUN}`), reason: REASON });
  const bad = await failure(admin, 'PATCH', `/admin/studio/entities/${ENTITY}`, { definition: { schema: SCHEMA, autoNumber: { field: 'name', pattern: 'A-{SEQ}', reset: 'YEARLY' } }, version: e.version, reason: REASON });
  expect(bad).toContain('RESET_NEEDS_PERIOD');
  expect(bad).toContain('NOT_AUTO_NUMBERABLE');
  const d = await call<{ version: number }>(admin, 'PATCH', `/admin/studio/entities/${ENTITY}`, { definition: { schema: SCHEMA, titleTemplate: '{assetNo} {name}', autoNumber: { field: 'assetNo', prefix: 'NUM', pattern: '{PREFIX}-{YYYY}-{SEQ:5}', reset: 'YEARLY' } }, version: e.version, reason: REASON });

  // the studio shows the setting with its live sample
  await visit(admin, `/org/studio/entities?entity=${ENTITY}`);
  await admin.getByRole('tab', { name: 'Settings' }).click();
  const an = admin.getByTestId('eb-autonumber');
  await expect(an.getByTestId('an-field')).toHaveValue('assetNo');
  await expect(an.getByTestId('an-sample')).toContainText(`NUM-${YEAR}-`);

  await call(admin, 'POST', `/admin/studio/entities/${ENTITY}/publish`, { version: d.version, reason: REASON });
  await grantRoleOf(admin, ['view', 'create', 'update', 'delete'].map((a) => `entity.${ENTITY}.${a}`));
  await admin.reload();
  await admin.waitForFunction(() => '__bp' in window);
  const typed = await failure(admin, 'POST', `/entities/${ENTITY}/records`, { data: { name: 'Typed', assetNo: 'MINE-1' } });
  expect(typed).toContain('READ_ONLY');
  expect(typed).toContain('AUTO_NUMBER');
});

test('records: the dropdown loads from /masters/:key/values, the number is assigned and read-only', async () => {
  const masterCalls: string[] = [];
  admin.on('request', (r) => r.url().includes('/masters/') && masterCalls.push(new URL(r.url()).pathname));
  await visit(admin, `/org/records/${ENTITY}`);
  await admin.getByTestId('rec-new').click();
  const editor = admin.getByTestId('rec-editor');
  await expect(editor.getByTestId('field-assetNo')).toBeDisabled();
  await expect(editor).toContainText('Assigned automatically');
  await editor.getByLabel(/^Name/).fill(`Live ${RUN}`);
  const category = editor.getByTestId('field-category');
  await expect(category.locator('option')).not.toHaveCount(1);
  await category.selectOption({ index: 1 });
  await admin.getByTestId('rec-save').click();
  await expect(editor).toBeHidden();
  await expect(admin.getByTestId('rec-drawer')).toContainText(new RegExp(`NUM-${YEAR}-\\d{5}`));
  expect(masterCalls.some((p) => p.endsWith(`/api/v1/masters/${MASTER}/values`))).toBe(true);
  expect(masterCalls.filter((p) => p.includes('/admin/masters/'))).toEqual([]);
  const list = await call<{ id: string; data: Record<string, unknown> }[] | { items: { id: string; data: Record<string, unknown> }[] }>(admin, 'GET', `/entities/${ENTITY}/records`);
  for (const r of Array.isArray(list) ? list : list.items) recordIds.push(r.id);
});

test('a role with only entity.<key>.create reads master values through /masters (not the admin endpoint)', async () => {
  await grantRoleOf(manager, [`entity.${ENTITY}.create`]);
  await manager.reload();
  await manager.waitForFunction(() => '__bp' in window);
  const me = await call<{ permissions: string[] }>(manager, 'GET', '/auth/me');
  expect(me.permissions).toContain(`entity.${ENTITY}.create`);
  expect(me.permissions.filter((p) => p.startsWith('masters.'))).toEqual([]);
  expect(await failure(manager, 'GET', `/admin/masters/${MASTER}/values`)).toMatch(/ 403 /);
  const opts = await call<{ listKey: string; values: { code: string; label: string; parentCode: string | null }[] }>(manager, 'GET', `/masters/${MASTER}/values`);
  expect(opts.listKey).toBe(MASTER);
  expect(opts.values.length).toBeGreaterThan(0);
  expect(await failure(manager, 'GET', `/masters/${MASTER}/values?parentCode=X`)).toContain('NOT_ALLOWED');
  // the manager can create a record (numbered by the server) with a master value
  const r = await call<{ id: string; data: Record<string, unknown> }>(manager, 'POST', `/entities/${ENTITY}/records`, { data: { name: `Manager ${RUN}`, category: opts.values[0].code } });
  recordIds.push(r.id);
  expect(String(r.data.assetNo)).toMatch(new RegExp(`^NUM-${YEAR}-\\d{5}$`));
});

test('terminology: the manager’s open page follows the admin’s rename through /me/terminology', async () => {
  const cur = await call<{ version: number; terms: { key: string; labels: { en?: string; hi?: string; mr?: string } | null }[] }>(admin, 'GET', '/admin/terminology');
  termsBefore = Object.fromEntries(cur.terms.filter((t) => t.labels).map((t) => [t.key, t.labels!]));
  const meBefore = await call<{ configVersion: number; terms: Record<string, string> }>(manager, 'GET', '/me/terminology?lang=en');

  await visit(manager, '/mgr');
  const nav = manager.getByRole('navigation').first();
  const visitWord = meBefore.terms.visit;
  const hasVisits = await nav.getByRole('link', { name: `${visitWord} monitoring` }).count();
  const renamed = `Call${RUN}`;
  await call(admin, 'PUT', '/admin/terminology', { terms: { ...termsBefore, visit: { en: renamed } }, version: cur.version, reason: REASON });
  const meAfter = await call<{ configVersion: number; terms: Record<string, string> }>(manager, 'GET', '/me/terminology?lang=en');
  expect(meAfter.configVersion).toBeGreaterThan(meBefore.configVersion);
  expect(meAfter.terms.visit).toBe(renamed);

  // the shell refreshes on focus (no sign-in, no reload) and swaps the terms because the config version moved
  const termCall = manager.waitForRequest((r) => r.url().includes('/api/v1/me/terminology'), { timeout: 15_000 });
  await manager.waitForTimeout(5_200);
  await manager.evaluate(() => window.dispatchEvent(new Event('focus')));
  await termCall;
  if (hasVisits) await expect(nav.getByRole('link', { name: `${renamed} monitoring` })).toBeVisible();
  else test.info().annotations.push({ type: 'note', description: 'the manager has no Visits menu item; checked through /me/terminology only' });
});

test('approval levels: more steps than the plan allows → 409 QUOTA_EXCEEDED max_approval_levels', async () => {
  const step = { route: { type: 'LEVELS_UP', levels: 1 }, mode: 'ANY', escalation: 'NEXT_LEVEL' };
  const ents = await call<{ items?: { key: string; limit: number | null }[] }>(admin, 'GET', '/admin/entitlements');
  const item = (ents.items ?? []).find((i) => i.key === 'max_approval_levels');
  const limit = item ? Math.min(item.limit ?? 15, 15) : 5;
  const r = await call<{ version: number }>(admin, 'POST', '/admin/studio/approval-rules', { key: RULE, labels: L(`E2E levels ${RUN}`), entityKey: ENTITY, definition: { triggerActions: ['submit'], steps: [step] }, reason: REASON });
  if (limit < 15) {
    const over = await failure(admin, 'PATCH', `/admin/studio/approval-rules/${RULE}`, { definition: { triggerActions: ['submit'], steps: Array.from({ length: limit + 1 }, () => step) }, version: r.version, reason: REASON });
    expect(over).toContain('QUOTA_EXCEEDED 409');
    expect(over).toContain('max_approval_levels');
  }
  expect(await failure(admin, 'PATCH', `/admin/studio/approval-rules/${RULE}`, { definition: { triggerActions: ['submit'], steps: Array.from({ length: 16 }, () => step) }, version: r.version, reason: REASON })).toMatch(/ 400 /);
  // the editor states the plan limit
  await visit(admin, `/org/studio/approval-rules?rule=${RULE}`);
  await expect(admin.getByTestId('ar-steps-limit')).toContainText(`up to ${limit} approval levels`);
});
