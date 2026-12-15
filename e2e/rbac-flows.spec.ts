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
