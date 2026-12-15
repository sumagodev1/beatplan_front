/**
 * Phase 4 end-of-phase flows (test-engineer) against the in-browser RBAC mock: a role in use is deactivated with a
 * reassignment and activated again from the role editor; an Org Admin who removes their own last role-managing role
 * gets the SELF_LOCKOUT explanation and nothing changes.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, expectScreenReady, trackErrors } from './helpers';

async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}

async function reason(page: Page, text: string, button: string | RegExp) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Reason/).fill(text);
  await dialog.getByRole('button', { name: button }).click();
}

test.describe('Phase 4 RBAC flows', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
  });

  test('a role in use: deactivate needs a reassignment; activate brings it back (ACTIVE, or pending when the channel changed)', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/roles');
    await page.getByRole('row', { name: 'Open role MIS Analyst' }).click();
    await expectScreenReady(page);
    await expect(page.getByRole('heading', { level: 1, name: 'MIS Analyst' })).toBeVisible();
    const before = await page.getByTestId('role-status').first().getAttribute('data-status');
    expect(['ACTIVE', 'RECONFIRMATION_REQUIRED']).toContain(before);

    await page.getByRole('button', { name: 'Deactivate' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText(/hold(s)? this role/);
    await dialog.getByLabel(/^Reason/).fill('Analysts merged into managers');
    // the reassignment is required while people hold the role: pressing without one lists it and sends nothing
    await dialog.getByRole('button', { name: 'Deactivate' }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Move people to');
    const select = dialog.locator('#reassign-to');
    const firstTarget = await select.locator('option:not([value=""])').first().getAttribute('value');
    await select.selectOption(firstTarget!);
    await dialog.getByRole('button', { name: 'Deactivate' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('role-status').first()).toHaveAttribute('data-status', 'INACTIVE');

    await page.getByRole('button', { name: 'Activate' }).click();
    // a role whose permissions calculate another channel than the confirmed one comes back pending (§3)
    if (before !== 'ACTIVE') await expect(page.getByRole('dialog')).toContainText('confirm the channel');
    await reason(page, 'Analysts are back', 'Activate');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByTestId('role-status').first()).toHaveAttribute('data-status', before === 'ACTIVE' ? 'ACTIVE' : 'PENDING_CHANNEL_CONFIRMATION');
    expect(errors()).toEqual([]);
  });

  test('removing your own last role-managing role is refused with an explanation; nothing changes', async ({ page }) => {
    const me = await page.evaluate(() => {
      const bp = (window as unknown as { __bp: { personas(): { suggestedPortal: string; userId: string }[] } }).__bp;
      return bp.personas().find((p) => p.suggestedPortal === 'ORG')?.userId ?? '';
    });
    expect(me).not.toEqual('');
    await open(page, `/org/users/${me}`);
    const roles = page.getByTestId('user-roles');
    await roles.locator('li', { hasText: 'MIS Analyst' }).getByRole('checkbox').check();
    await roles.locator('li', { hasText: 'Org Admin' }).getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Save roles' }).click();
    await reason(page, 'Testing the lockout guard', 'Save roles');
    await expect(page.getByText(/take away your own access to manage roles/i).first()).toBeVisible();
    // reload: the Org Admin role is still held
    await open(page, `/org/users/${me}`);
    await expect(page.getByTestId('user-roles').locator('li', { hasText: 'Org Admin' }).getByRole('checkbox')).toBeChecked();
  });
});

/**
 * Audit P4-S9 / P4-S10 / route gating, with a real (mock-server) session: the menu follows /me/navigation, a change
 * made by someone else on the server reaches the page on window focus, and a direct URL to a now-hidden page shows
 * the permission-denied state.
 */
test.describe('Phase 4 authorization freshness', () => {
  test("another admin's change reaches the menu and the pages on focus", async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Organization code').fill('DEMO');
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel('Mobile number, employee code or e-mail').fill('admin@demo.local');
    await page.getByLabel('Password', { exact: true }).fill('Demo@1234');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/org$/);
    await expectScreenReady(page);
    const sidebar = async () => {
      const menu = page.getByRole('button', { name: 'Open menu' });
      if (await menu.isVisible()) await menu.click();
      return page.getByRole('navigation', { name: /navigation/ }).first();
    };
    await expect((await sidebar()).getByRole('link', { name: 'Devices' })).toBeVisible();
    await page.goto('/org/devices');
    await expectScreenReady(page);
    await expect(page.getByTestId('page-denied')).toHaveCount(0);

    // On the server (not through this page): the Org Admin role loses the device keys.
    await page.evaluate(async () => {
      type Role = { id: string; key: string; version: number; permissionKeys: string[] };
      const bp = (window as unknown as { __bp: { tenantApi(m: 'GET' | 'PATCH', p: string, b?: unknown): Promise<unknown> } }).__bp;
      const roles = (await bp.tenantApi('GET', '/admin/roles')) as Role[];
      const admin = roles.find((r) => r.key === 'ORG_ADMIN')!;
      const detail = (await bp.tenantApi('GET', `/admin/roles/${admin.id}`)) as Role;
      await bp.tenantApi('PATCH', `/admin/roles/${admin.id}`, { permissionKeys: detail.permissionKeys.filter((k) => !k.startsWith('device.')), reason: 'Devices move to the IT team', version: detail.version });
    });

    // Nothing changes until the page re-reads /auth/me: on focus (or within a minute) the open page is refused
    // without a reload, the menu item goes, and a direct URL shows the permission-denied state.
    await page.waitForTimeout(500);
    await expect(page.getByTestId('page-denied')).toHaveCount(0);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByTestId('page-denied')).toBeVisible();
    await expect((await sidebar()).getByRole('link', { name: 'Devices' })).toHaveCount(0);
    await page.goto('/org/devices');
    await expect(page.getByTestId('page-denied')).toBeVisible();
  });
});
