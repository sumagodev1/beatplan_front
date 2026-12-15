/**
 * Phase 4 audit close-out (PHASE4_CONTRACT "Phase 4 audit close-out") against the in-browser mock: role holders and
 * the scope depth on the role editor, the override-layer switches in Settings → Policies (role / employee override
 * editors give way to a notice; organization-only fields never appear in an override), role override counts from
 * the role rows, and the organization's audit log with its export.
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

async function noSeriousA11y(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  expect(
    (await axeScan(page)).map(
      (v) =>
        `${v.id}: ${v.help} @ ${v.nodes
          .map((n) => n.target.join(' '))
          .slice(0, 3)
          .join(' | ')}`,
    ),
  ).toEqual([]);
}

/** The sample field employee and their roles. */
async function fieldPerson(page: Page): Promise<{ userId: string; roleIds: string[] }> {
  return page.evaluate(() => {
    const bp = (window as unknown as { __bp: { personas(): { suggestedPortal: string; userId: string }[]; ws(): { employees: { id: string; roleIds: string[] }[] } } }).__bp;
    const userId = bp.personas().find((p) => p.suggestedPortal === 'EMPLOYEE')!.userId;
    return { userId, roleIds: bp.ws().employees.find((e) => e.id === userId)!.roleIds };
  });
}

test.describe('Phase 4 audit close-out', () => {
  test.beforeEach(async ({ page }) => {
    await actAs(page, 'ORG');
  });

  test('role editor: the people holding the role, and a depth limit for a reporting-team scope', async ({ page }) => {
    const errors = trackErrors(page);
    const { userId, roleIds } = await fieldPerson(page);
    await open(page, `/org/roles/${roleIds[0]}?tab=holders`);
    const holders = page.getByTestId('role-holders');
    await expect(holders.getByRole('button').first()).toBeVisible();
    await noSeriousA11y(page);
    const name = await page.evaluate(
      (id) => (window as unknown as { __bp: { ws(): { employees: { id: string; fullName: string }[] } } }).__bp.ws().employees.find((e) => e.id === id)!.fullName,
      userId,
    );
    await page.getByRole('textbox', { name: /Search name/ }).fill(name);
    await expect(holders.getByRole('button', { name: new RegExp(name) })).toBeVisible();
    await holders.getByRole('button', { name: new RegExp(name) }).click();
    await expect(page).toHaveURL(new RegExp(`/org/users/${userId}`));

    // Details: a depth only with a reporting-team / territory scope; out-of-range values are an inline error.
    await open(page, `/org/roles/${roleIds[0]}?tab=details`);
    await page.getByRole('radio', { name: /^Reporting team / }).check();
    const depth = page.getByTestId('role-depth');
    await expect(depth).toBeVisible();
    await depth.getByLabel('Only a set number of levels').check();
    await depth.getByRole('spinbutton', { name: 'Levels' }).fill('25');
    await expect(depth.getByText('Enter a whole number from 1 to 20.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await depth.getByRole('spinbutton', { name: 'Levels' }).fill('1');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Reporting team, direct reports only');
    await confirmReason(page, 'Team leads see their direct reports', 'Save');
    await expect(page.getByTestId('role-scope')).toHaveText('Reporting team, direct reports only');
    await page.getByRole('radio', { name: /^Own / }).check();
    await expect(page.getByTestId('role-depth')).toHaveCount(0);
    expect(errors()).toEqual([]);
  });

  test('override layers: switched off in Settings → Policies, the role and employee override editors give way to a notice', async ({ page }) => {
    const { userId, roleIds } = await fieldPerson(page);
    // Organization-only fields are never part of an override.
    await open(page, `/org/users/${userId}?tab=policy`);
    await expect(page.getByTestId('user-policy')).toBeVisible();
    await expect(page.getByTestId('policy-row-overrides.roleLayerEnabled')).toHaveCount(0);

    // A role override first (shown in the role overrides list from the role rows' overrideCount).
    await open(page, `/org/roles/${roleIds[0]}?tab=policy`);
    const row = page.getByTestId('policy-row-visit.radiusM');
    await row.getByRole('checkbox').check();
    await row.getByRole('spinbutton').fill('275');
    await page.getByRole('button', { name: 'Save policy' }).click();
    await confirmReason(page, 'Wider radius for this team', 'Save policy');

    await open(page, '/org/settings?tab=policies');
    await expect(page.getByTestId('role-overrides').getByRole('link').first()).toBeVisible();
    await expect(page.getByTestId('policy-section-overrides')).toContainText('Who may override');
    await page.getByRole('switch', { name: 'Allow role policy overrides' }).click();
    await page.getByRole('switch', { name: 'Allow employee policy overrides' }).click();
    await page.getByRole('button', { name: 'Save policy' }).click();
    await confirmReason(page, 'One policy for everyone', 'Save policy');
    await expect(page.getByTestId('role-layer-off')).toBeVisible();
    await noSeriousA11y(page);

    await open(page, `/org/roles/${roleIds[0]}?tab=policy`);
    await expect(page.getByTestId('layer-off-ROLE')).toContainText(/stored overrides? (is|are) kept but ignored/);
    await expect(page.getByTestId('role-policy')).toHaveCount(0);
    await open(page, `/org/users/${userId}?tab=policy`);
    await expect(page.getByTestId('layer-off-USER')).toBeVisible();
    await expect(page.getByTestId('user-policy')).toHaveCount(0);
    // The effective policy ignores the switched-off role layer.
    await expect(page.getByTestId('effective-visit.radiusM').getByTestId('policy-source')).not.toHaveAttribute('data-source', /^ROLE:/);

    // Clearing stored overrides is still allowed.
    await open(page, `/org/roles/${roleIds[0]}?tab=policy`);
    await page.getByRole('button', { name: 'Clear stored overrides' }).click();
    await confirmReason(page, 'Overrides are not used any more', 'Clear stored overrides');
    await expect(page.getByTestId('layer-off-ROLE')).not.toContainText('kept but ignored');
  });

  test('audit log: the organization trail with filters, details and the export', async ({ page }) => {
    const errors = trackErrors(page);
    // Something to find: an organization policy change.
    await open(page, '/org/settings?tab=policies');
    await page.getByRole('switch', { name: 'Allow employee policy overrides' }).click();
    await page.getByRole('button', { name: 'Save policy' }).click();
    await confirmReason(page, 'Audit trail check', 'Save policy');

    await open(page, '/org/audit');
    await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    await expect(page.getByTestId('org-audit')).toBeVisible();
    await noSeriousA11y(page);
    await page.getByTestId('org-audit-action').fill('policy.');
    await expect(page).toHaveURL(/action=policy\./);
    await expect(page.getByTestId('org-audit-row-action').first()).toHaveAttribute('data-action', 'policy.org_updated');
    await expect(page.getByTestId('org-audit-row-action').first()).toHaveText('Organization policy changed');
    await page.getByTestId('org-audit-row-action').first().click();
    const drawer = page.getByRole('dialog');
    await expect(drawer).toContainText('Audit trail check');
    await page.keyboard.press('Escape');

    const download = page.waitForEvent('download');
    await page.getByTestId('org-audit-export').click();
    expect((await download).suggestedFilename()).toMatch(/^audit-\d{4}-\d{2}-\d{2}\.csv$/);
    // The export is itself audited.
    await page.getByTestId('org-audit-action').fill('audit.');
    await expect(page.getByTestId('org-audit-row-action').first()).toHaveText('Audit log exported');
    expect(errors()).toEqual([]);
  });
});
