/**
 * Phase 4 (PHASE4_CONTRACT): interaction tests against the in-browser RBAC mock — the role lifecycle
 * (create → pending → confirm → active → permission change → reconfirm), the multi-role union on user detail,
 * the effective policy with its sources, the access matrix and permission-gated navigation; axe on every screen.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, axeScan, expectScreenReady, trackErrors } from './helpers';

async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}

async function confirmReason(page: Page, reason: string, button: string | RegExp) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Reason/).fill(reason);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}

/** The sample field employee (mobile-only role) of the current organization. */
async function fieldPerson(page: Page): Promise<string> {
  return page.evaluate(() => {
    const bp = (window as unknown as { __bp: { personas(): { suggestedPortal: string; userId: string }[] } }).__bp;
    return bp.personas().find((p) => p.suggestedPortal === 'EMPLOYEE')?.userId ?? '';
  });
}

async function noSeriousA11y(page: Page) {
  // Dialogs fade in: scan once every animation has finished (contrast is measured on the final colours).
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  expect((await axeScan(page)).map((v) => `${v.id}: ${v.help} @ ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`)).toEqual([]);
}

test.describe('Phase 4 RBAC', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
  });

  test('role lifecycle: create from template → pending → confirm → active → permission change → reconfirm', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/org/roles');
    await expect(page.getByRole('heading', { level: 1, name: 'Roles' })).toBeVisible();
    await noSeriousA11y(page);

    // Create from the Field Employee template: the role waits for its channel to be confirmed.
    await page.getByRole('button', { name: 'New role' }).click();
    const dialog = page.getByRole('dialog', { name: 'New role' });
    await dialog.locator('#role-template').selectOption('FIELD_EMPLOYEE');
    await expect(dialog.getByTestId('template-summary')).toContainText('Mobile');
    await dialog.getByLabel(/^Role name/).fill('Van Sales');
    await expect(dialog.getByLabel('Role key')).toHaveValue('VAN_SALES');
    await confirmReason(page, 'New van sales team', 'Create role');

    await expect(page).toHaveURL(/\/org\/roles\/.+/);
    await expectScreenReady(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Van Sales' })).toBeVisible();
    await expect(page.getByTestId('role-status').first()).toHaveAttribute('data-status', 'PENDING_CHANNEL_CONFIRMATION');
    await expect(page.getByTestId('banner-pending')).toBeVisible();
    await expect(page.getByTestId('calculated-channel')).toHaveAttribute('data-channel', 'MOBILE');
    await expect(page.getByTestId('confirmed-channel')).toHaveAttribute('data-channel', 'NONE');
    await noSeriousA11y(page);

    // Confirm the channel: consequences are listed; the role becomes active.
    await page.getByRole('button', { name: 'Confirm channel' }).first().click();
    const confirm = page.getByRole('dialog');
    await expect(confirm.getByTestId('confirm-consequences')).toContainText('becomes active');
    await noSeriousA11y(page);
    await confirmReason(page, 'Mobile team confirmed', /Confirm Mobile/);
    await expect(page.getByTestId('role-status').first()).toHaveAttribute('data-status', 'ACTIVE');
    await expect(page.getByTestId('confirmed-channel')).toHaveAttribute('data-channel', 'MOBILE');
    await expect(page.getByTestId('banner-pending')).toHaveCount(0);

    // Adding a web-only permission changes the calculated channel live; saving needs reconfirmation.
    const perm = page.getByTestId('perm-report.standard.view');
    await perm.getByRole('checkbox').check();
    await expect(page.getByTestId('live-channel')).toHaveAttribute('data-channel', 'BOTH');
    await expect(page.getByTestId('perm-diff')).toContainText('1 added');
    await page.getByRole('button', { name: 'Save permissions' }).click();
    await expect(page.getByRole('dialog')).toContainText('Standard reports');
    await confirmReason(page, 'Supervisors read reports', 'Save permissions');
    await expect(page.getByTestId('role-status').first()).toHaveAttribute('data-status', 'RECONFIRMATION_REQUIRED');
    await expect(page.getByTestId('banner-reconfirm')).toContainText('Mobile');
    await expect(page.getByTestId('calculated-channel')).toHaveAttribute('data-channel', 'BOTH');
    await expect(page.getByTestId('confirmed-channel')).toHaveAttribute('data-channel', 'MOBILE');
    await noSeriousA11y(page);

    // Reconfirm on Web + Mobile.
    await page.getByRole('button', { name: 'Confirm channel' }).first().click();
    await confirmReason(page, 'Web added for reports', /Confirm Web \+ Mobile/);
    await expect(page.getByTestId('role-status').first()).toHaveAttribute('data-status', 'ACTIVE');
    await expect(page.getByTestId('confirmed-channel')).toHaveAttribute('data-channel', 'BOTH');
    await expect(page.getByTestId('banner-reconfirm')).toHaveCount(0);

    // History lists every write with its reason.
    await page.getByRole('tab', { name: 'History' }).click();
    const history = page.getByTestId('role-history');
    await expect(history).toContainText('Web added for reports');
    await expect(history).toContainText('Supervisors read reports');
    await expect(history).toContainText('New van sales team');

    // The roles list shows calculated vs confirmed channel.
    await open(page, '/org/roles');
    await expect(page.getByTestId('role-channel-VAN_SALES')).toContainText('Web + Mobile');
    expect(errors()).toEqual([]);
  });

  test('a blank role starts as a draft and can be deleted; a role in use needs a reassignment to deactivate', async ({ page }) => {
    await open(page, '/org/roles');
    await page.getByRole('button', { name: 'New role' }).click();
    const dialog = page.getByRole('dialog', { name: 'New role' });
    await dialog.getByLabel('A blank role').check();
    await dialog.getByLabel(/^Role name/).fill('Temp Auditor');
    await confirmReason(page, 'Trying a blank role', 'Create role');
    await expectScreenReady(page);
    await expect(page.getByTestId('banner-draft')).toBeVisible();
    await page.getByRole('button', { name: 'Delete' }).click();
    await confirmReason(page, 'Not needed after all', 'Delete');
    await expect(page).toHaveURL(/\/org\/roles$/);
    await expectScreenReady(page);
    await expect(page.getByText('Temp Auditor')).toHaveCount(0);
  });

  test('access matrix shows which role holds which permission', async ({ page }) => {
    await open(page, '/org/permissions');
    await expect(page.getByRole('heading', { level: 1, name: 'Access matrix' })).toBeVisible();
    const matrix = page.getByTestId('access-matrix');
    await expect(matrix).toBeVisible();
    await expect(matrix.locator('[data-on="1"]').first()).toBeVisible();
    await noSeriousA11y(page);
  });

  test('access matrix never widens the page beyond the viewport (desktop and tablet)', async ({ page }) => {
    for (const size of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 768, height: 1024 }]) {
      await page.setViewportSize(size);
      await open(page, '/org/permissions');
      await expect(page.getByTestId('access-matrix')).toBeVisible();
      // Scroll the matrix sideways: the region scrolls, the page does not.
      await page.getByTestId('access-matrix-scroll').evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
      const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, body: document.body.scrollWidth }));
      expect(widths.scroll, `page scroll width at ${size.width}px`).toBeLessThanOrEqual(widths.client);
      expect(widths.body).toBeLessThanOrEqual(widths.client);
      const main = await page.locator('main').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      expect(main.scroll, `main scroll width at ${size.width}px`).toBeLessThanOrEqual(main.client);
    }
  });

  test('user detail: several roles give the union of permissions, channels and the broadest scope', async ({ page }) => {
    const errors = trackErrors(page);
    // A field person (mobile only) gets a second, web role.
    const userId = await fieldPerson(page);
    expect(userId).not.toEqual('');
    await open(page, `/org/users/${userId}`);
    await expect(page.getByTestId('user-channels')).toHaveAttribute('data-channel', 'MOBILE');
    await noSeriousA11y(page);

    const roles = page.getByTestId('user-roles');
    const before = Number(await page.getByTestId('user-permissions').getAttribute('data-count'));
    const web = roles.locator('li', { hasText: 'MIS Analyst' });
    await web.getByRole('checkbox').check();
    await expect(page.getByTestId('preview-channels')).toHaveAttribute('data-channel', 'BOTH');
    await page.getByRole('button', { name: 'Save roles' }).click();
    // Audit P4-S3: the new role adds sensitive permissions — listed, and saving needs an explicit confirmation.
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('sensitive-keys')).toBeVisible();
    await dialog.getByLabel(/^Reason/).fill('Reads the MIS reports too');
    await dialog.getByRole('button', { name: 'Save roles' }).click();
    await expect(dialog.getByText('Confirmation of the sensitive permissions').first()).toBeVisible();
    await dialog.getByRole('checkbox', { name: /I confirm giving these sensitive permissions/ }).check();
    await dialog.getByRole('button', { name: 'Save roles' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('user-channels')).toHaveAttribute('data-channel', 'BOTH');
    const after = Number(await page.getByTestId('user-permissions').getAttribute('data-count'));
    expect(after).toBeGreaterThan(before);

    // Pending roles cannot be given.
    await expect(roles.locator('li', { hasText: 'Awaiting channel confirmation' }).getByRole('checkbox')).toHaveCount(0);
    expect(errors()).toEqual([]);
  });

  test('effective policy shows the source of every value: default, organization, role and personal override', async ({ page }) => {
    const userId = await fieldPerson(page);
    // Personal override on the visit radius.
    await open(page, `/org/users/${userId}?tab=policy`);
    const row = page.getByTestId('policy-row-visit.radiusM');
    await expect(row.getByTestId('policy-source')).toBeVisible();
    await row.getByRole('checkbox').check();
    await row.getByRole('spinbutton').fill('333');
    await expect(page.getByTestId('policy-changes')).toContainText('1 unsaved change');
    await page.getByRole('button', { name: 'Save policy' }).click();
    await confirmReason(page, 'Large rural outlets', 'Save policy');
    await noSeriousA11y(page);

    await page.getByRole('tab', { name: 'Effective policy' }).click();
    await expectScreenReady(page);
    const eff = page.getByTestId('effective-policy');
    await expect(eff.getByTestId('effective-visit.radiusM')).toContainText('333');
    await expect(eff.getByTestId('effective-visit.radiusM').getByTestId('policy-source')).toHaveAttribute('data-source', 'USER');
    await expect(eff.locator('[data-testid="policy-source"][data-source^="ROLE:"]').first()).toBeVisible();
    await expect(eff.locator('[data-testid="policy-source"][data-source="DEFAULT"], [data-testid="policy-source"][data-source="ORG"]').first()).toBeVisible();
    await noSeriousA11y(page);

    // Organization settings → effective policy viewer for the same person.
    await open(page, `/org/settings?tab=effective&user=${userId}`);
    await expect(page.getByTestId('effective-visit.radiusM').getByTestId('policy-source')).toHaveAttribute('data-source', 'USER');

    // Organization policy screen.
    await open(page, '/org/settings?tab=policies');
    await expect(page.getByTestId('org-policy')).toBeVisible();
    await noSeriousA11y(page);
  });

  test('navigation and pages follow the permissions from the server', async ({ page }) => {
    const sidebar = async () => {
      const menu = page.getByRole('button', { name: 'Open menu' });
      if (await menu.isVisible()) await menu.click();
      return page.getByRole('navigation', { name: /navigation/ }).first();
    };
    // The org admin sees Roles and the access matrix.
    await open(page, '/org');
    let nav = await sidebar();
    await expect(nav.getByRole('link', { name: 'Roles' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Access matrix' })).toBeVisible();

    // The manager persona sees team reports; remove report access from all their roles, and the menu item goes.
    const { managerId, roleIds } = await page.evaluate(() => {
      const bp = (window as unknown as { __bp: { personas(): { suggestedPortal: string; userId: string }[]; ws(): { employees: { id: string; roleIds: string[] }[] } } }).__bp;
      const id = bp.personas().find((p) => p.suggestedPortal === 'MANAGER')!.userId;
      return { managerId: id, roleIds: bp.ws().employees.find((e) => e.id === id)!.roleIds };
    });
    await actAs(page, 'MANAGER');
    await open(page, '/mgr');
    nav = await sidebar();
    await expect(nav.getByRole('link', { name: 'Team reports' })).toBeVisible();
    // A manager cannot open the organization portal.
    await expect(nav.getByRole('link', { name: 'Roles' })).toHaveCount(0);

    await actAs(page, 'ORG');
    for (const roleId of roleIds) {
      await open(page, `/org/roles/${roleId}`);
      for (const key of ['report.standard.view', 'dashboard.team.view']) {
        const box = page.getByTestId(`perm-${key}`).getByRole('checkbox');
        if (await box.isChecked()) await box.uncheck();
      }
      const save = page.getByRole('button', { name: 'Save permissions' });
      if (await save.isEnabled()) {
        await save.click();
        await confirmReason(page, 'Reports move to MIS', 'Save permissions');
      }
    }
    await page.evaluate((id) => (window as unknown as { __bp: { actAsUser(id: string): void } }).__bp.actAsUser(id), managerId);
    await open(page, '/mgr');
    nav = await sidebar();
    await expect(nav.getByRole('link', { name: 'Team reports' })).toHaveCount(0);
    // by address: the label follows the organization's term for an employee
    await expect(nav.locator('a[href="/mgr/performance"]')).toHaveCount(0);
  });
});
