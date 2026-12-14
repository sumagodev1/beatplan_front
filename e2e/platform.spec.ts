/**
 * Phase 3 flows against the in-browser platform mock (contract-shaped data): onboarding wizard, change plan with
 * preflight, configuration rollback, support access grant / revoke, entitlement-gated menu, user-limit error and
 * audit-log filters.
 */
import { expect, test, type Page } from '@playwright/test';
import { actAs, expectScreenReady, trackErrors } from './helpers';

/** The sample organization the ORG persona belongs to. */
async function sampleTenantId(page: Page): Promise<string> {
  await page.goto('/');
  await page.waitForFunction(() => '__bp' in window);
  return page.evaluate(() => (window as unknown as { __bp: { session(): { tenantId: string } } }).__bp.session().tenantId);
}

async function confirmReason(page: Page, reason: string, button: string | RegExp) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Reason/).fill(reason);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}

test.describe('Phase 3 platform flows', () => {
  test('onboarding wizard creates an organization and opens it', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/sa/tenants/new');
    await expectScreenReady(page);
    const next = page.getByRole('button', { name: 'Next' });

    // Step validation: nothing filled → stays on the company step with errors.
    await next.click();
    await expect(page.getByTestId('wizard-step')).toHaveText('Company');
    await page.getByLabel(/^Organization code/).fill('E2EORG');
    await page.getByLabel(/^Organization name/).fill('E2E Organization');
    await page.getByLabel(/^Contact person/).fill('Asha Rao');
    await page.getByLabel(/^Contact e-mail/).fill('asha@example.com');
    await next.click();

    await expect(page.getByTestId('wizard-step')).toHaveText('Subscription & quotas');
    await page.locator('label', { hasText: 'Starter' }).first().click();
    await next.click();
    await expect(page.getByTestId('wizard-step')).toHaveText('Modules');
    await next.click();
    await expect(page.getByTestId('wizard-step')).toHaveText('Branding');
    await next.click();
    await expect(page.getByTestId('wizard-step')).toHaveText('First Org Admin');
    await page.getByLabel(/^Full name/).fill('Asha Rao');
    await page.getByLabel(/^E-mail/).fill('asha@example.com');
    await page.getByLabel(/^Mobile number/).fill('9876500001');
    await next.click();

    await expect(page.getByTestId('wizard-review')).toContainText('E2EORG');
    await page.getByRole('button', { name: 'Create organization' }).click();
    await expect(page).toHaveURL(/\/sa\/tenants\/(?!new)[^/?]+$/);
    await expect(page.getByRole('heading', { level: 1, name: 'E2E Organization' })).toBeVisible();
    await expect(page.getByText('E2EORG').first()).toBeVisible();
    expect(errors()).toEqual([]);
  });

  test('change plan shows the downgrade preflight before confirming', async ({ page }) => {
    const tid = await sampleTenantId(page);
    await page.goto(`/sa/tenants/${tid}?tab=subscription`);
    await expectScreenReady(page);
    const before = await page.getByTestId('sub-plan').innerText();
    await page.getByRole('button', { name: 'Change plan' }).click();
    const dialog = page.getByRole('dialog');
    const confirm = dialog.getByRole('button', { name: 'Change plan' });

    // Downgrade to the smallest plan: the impact check is shown and blocks confirming.
    await dialog.getByLabel('New plan').selectOption({ label: 'Starter (STARTER)' });
    await expect(dialog.getByTestId('preflight')).toBeVisible();
    await dialog.getByLabel(/^Reason/).fill('Customer asked to reduce cost');
    if ((await dialog.getByTestId('preflight').getAttribute('data-ok')) === 'false') await expect(confirm).toBeDisabled();

    // Pick a plan different from the current one that passes the check, then confirm.
    const target = before === 'Enterprise' ? 'Professional (PROFESSIONAL)' : 'Enterprise (ENTERPRISE)';
    await dialog.getByLabel('New plan').selectOption({ label: target });
    await expect(dialog.getByTestId('preflight')).toBeVisible();
    await expect(dialog.getByTestId('preflight')).toHaveAttribute('data-ok', 'true');
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('scheduled-change').or(page.getByTestId('sub-plan').filter({ hasNotText: before }))).toBeVisible();
  });

  test('configuration rollback restores an earlier version as a new version', async ({ page }) => {
    const tid = await sampleTenantId(page);
    await page.goto(`/sa/tenants/${tid}?tab=branding`);
    await expectScreenReady(page);
    await page.getByLabel(/^App name/).fill('Rollback Test App');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await confirmReason(page, 'Trying a new app name', 'Save');

    await page.goto(`/sa/tenants/${tid}?tab=config`);
    await expectScreenReady(page);
    const rollback = page.getByRole('button', { name: /^Roll back to version 1$/ });
    await rollback.click();
    await confirmReason(page, 'Back to the original branding', 'Roll back');
    await expect(page.getByText(/Restored version 1 as version \d+/)).toBeVisible();
  });

  test('support access can be granted and revoked', async ({ page }) => {
    const tid = await sampleTenantId(page);
    await page.goto(`/sa/support?tenant=${tid}`);
    await expectScreenReady(page);
    await expect(page.getByTestId('support-no-grant')).toBeVisible();
    await page.getByRole('button', { name: 'Grant support access' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Reason/).fill('short');
    await expect(dialog.getByRole('button', { name: 'Grant support access' })).toBeDisabled();
    await confirmReason(page, 'Investigating a sync problem reported by the customer', 'Grant support access');
    await expect(page.getByText(/Support access granted until/)).toBeVisible();
    await expect(page.getByTestId('support-no-grant')).toBeHidden();

    await page.getByRole('button', { name: 'Revoke access' }).first().click();
    await confirmReason(page, 'Issue resolved', 'Revoke access');
    await expect(page.getByText('Support access revoked')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revoke access' })).toHaveCount(0);
  });

  test('a module switched off for the organization disappears from its menu', async ({ page, isMobile }) => {
    test.skip(isMobile, 'desktop sidebar');
    const tid = await sampleTenantId(page);
    await page.goto(`/sa/tenants/${tid}?tab=entitlements`);
    await expectScreenReady(page);
    const sw = page.getByTestId('ent-expenses').getByRole('switch');
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await sw.click();
    await page.getByRole('button', { name: 'Save overrides' }).click();
    await confirmReason(page, 'Customer did not buy expenses', 'Save overrides');
    await expect(page.getByText(/entitlements updated/)).toBeVisible();

    await actAs(page, 'ORG');
    await page.goto('/org');
    await expectScreenReady(page);
    const viewport = page.viewportSize();
    if (viewport && viewport.width < 1024) await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(page.getByRole('link', { name: 'Visits' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Expenses & claims' })).toHaveCount(0);
    await page.goto('/org/expenses');
    await expect(page.getByTestId('module-not-enabled')).toBeVisible();
  });

  test('creating a user above the licence limit shows USER_LIMIT_EXCEEDED', async ({ page }) => {
    const tid = await sampleTenantId(page);
    await page.goto(`/sa/tenants/${tid}?tab=entitlements`);
    await expectScreenReady(page);
    const used = Number(((await page.getByTestId('ent-used-max_users').innerText()).match(/^(\d+)/) ?? [])[1]);
    expect(used).toBeGreaterThan(0);
    const row = page.getByTestId('ent-max_users');
    const unlimited = row.getByRole('checkbox', { name: 'Unlimited' });
    if (await unlimited.isChecked()) await unlimited.uncheck();
    await row.locator('input[type=number]').fill(String(used));
    await page.getByRole('button', { name: 'Save overrides' }).click();
    await confirmReason(page, 'Licence count agreed with the customer', 'Save overrides');
    await expect(page.getByText(/entitlements updated/)).toBeVisible();

    await actAs(page, 'ORG');
    await page.goto('/org/users');
    await expectScreenReady(page);
    await expect(page.getByTestId('licence-usage')).toContainText(`${used} of ${used}`);
    await page.getByRole('button', { name: 'Add user' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Name/).fill('Over Limit');
    await dialog.getByLabel(/^Employee code/).fill('E2E-OVER');
    await dialog.getByLabel(/^Mobile/).fill('9876500099');
    await dialog.getByRole('button', { name: 'Choose roles' }).click();
    await dialog.getByRole('option').first().click();
    await dialog.getByRole('button', { name: 'Create user' }).click();
    await expect(dialog.getByTestId('action-error')).toHaveAttribute('data-code', 'USER_LIMIT_EXCEEDED');
    await expect(dialog.getByTestId('action-error')).toContainText(`All ${used} user licences are in use`);
  });

  test('audit log filters by action prefix', async ({ page }) => {
    const tid = await sampleTenantId(page);
    // Produce an audit row first.
    await page.goto(`/sa/tenants/${tid}?tab=support`);
    await expectScreenReady(page);
    await page.getByRole('button', { name: 'Grant support access' }).click();
    await confirmReason(page, 'Audit filter end-to-end check', 'Grant support access');

    await page.goto('/sa/audit');
    await expectScreenReady(page);
    await page.getByTestId('audit-action').fill('platform.support.');
    await expect(page.getByTestId('audit-row-action').first()).toHaveText('platform.support.granted');
    for (const a of await page.getByTestId('audit-row-action').allInnerTexts()) expect(a.startsWith('platform.support.')).toBe(true);
    await page.getByTestId('audit-action').fill('platform.nothing.');
    await expect(page.getByText('No audit entries match these filters')).toBeVisible();
    await page.getByTestId('audit-action').fill('');
    await page.getByRole('tab', { name: 'Security events' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});
