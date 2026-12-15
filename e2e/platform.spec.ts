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

    // Step validation: nothing filled → stays on the company step with errors and focus on the first invalid field.
    await next.click();
    await expect(page.getByTestId('wizard-step')).toHaveText('Company');
    await expect(page.getByLabel(/^Organization code/)).toBeFocused();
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

    const review = page.getByTestId('wizard-review');
    await expect(review).toContainText('E2EORG');
    // Review shows labelled values (template name, plan-default text instead of hints).
    await expect(review).toContainText('Standard');
    await expect(review).toContainText('Plan default');
    await expect(review).not.toContainText('Plan default when empty');
    // Edit links jump back to a step; the stepper goes forward to visited steps.
    await review.getByRole('button', { name: 'Edit First Org Admin' }).click();
    await expect(page.getByTestId('wizard-step')).toHaveText('First Org Admin');
    await page.getByRole('button', { name: /Review/ }).first().click();
    await expect(page.getByTestId('wizard-review')).toBeVisible();

    // Unsaved-changes guard: leaving asks first.
    await page.getByRole('link', { name: 'Organizations' }).first().click();
    const guard = page.getByRole('dialog', { name: 'Leave without creating the organization?' });
    await expect(guard).toBeVisible();
    await guard.getByRole('button', { name: 'Stay' }).click();
    await expect(page).toHaveURL(/\/sa\/tenants\/new$/);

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

    // Downgrade to the smallest plan: the impact check is shown; a conflict needs force + remediation (M8).
    await dialog.getByLabel('New plan').selectOption({ label: 'Starter' });
    await expect(dialog.getByTestId('preflight')).toBeVisible();
    await dialog.getByLabel(/^Reason/).fill('Customer asked to reduce cost');
    if ((await dialog.getByTestId('preflight').getAttribute('data-ok')) === 'false') {
      await expect(dialog.getByTestId('force-option')).toBeVisible();
      await confirm.click();
      await expect(dialog.getByTestId('dialog-missing')).toContainText('Apply anyway');
    }

    // Pick a plan different from the current one that passes the check, then confirm.
    const target = before === 'Enterprise' ? 'Professional' : 'Enterprise';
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
    // D6: the dialog shows what the rollback changes before confirming.
    await expect(page.getByRole('dialog').getByTestId('rollback-diff')).toContainText('appName');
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
    await expect(dialog).toContainText('can revoke it at any time');
    await dialog.getByLabel(/^Reason/).fill('short');
    // W-M5: confirm validates on click and names what is missing.
    await dialog.getByRole('button', { name: 'Grant support access' }).click();
    await expect(dialog.getByTestId('dialog-missing')).toContainText('Reason');
    await expect(dialog.getByLabel(/^Reason/)).toBeFocused();
    await dialog.getByLabel(/^Ticket reference/).fill('SUP-1042');
    await confirmReason(page, 'Investigating a sync problem reported by the customer', 'Grant support access');
    await expect(page.getByText(/Support access granted until/)).toBeVisible();
    await expect(page.getByTestId('support-no-grant')).toBeHidden();
    await expect(page.getByRole('cell', { name: /SUP-1042/ })).toBeVisible();
    // No second grant while one is active.
    await expect(page.getByRole('button', { name: 'Grant support access' })).toBeDisabled();

    await page.getByRole('button', { name: /^Revoke support access of / }).first().click();
    await confirmReason(page, 'Issue resolved', 'Revoke access');
    await expect(page.getByText('Support access revoked')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Revoke support access of / })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Grant support access' })).toBeEnabled();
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
    // W-M2: switching a module off shows the consequences first.
    await expect(page.getByRole('dialog').getByTestId('preflight-lost')).toContainText('data is kept');
    await confirmReason(page, 'Customer did not buy expenses', 'Save overrides');
    await expect(page.getByText(/entitlements? updated/)).toBeVisible();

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

  test('at the licence limit Add user is disabled with an explanation', async ({ page }) => {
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
    await expect(page.getByText(/entitlements? updated/)).toBeVisible();

    await actAs(page, 'ORG');
    await page.goto('/org/users');
    await expectScreenReady(page);
    await expect(page.getByTestId('licence-usage')).toContainText(`${used} of ${used}`);
    await expect(page.getByTestId('licence-full')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add user' })).toBeDisabled();
  });

  test('Add user offers the organization roles by name and validates on submit', async ({ page }) => {
    // Phase 4: the choices are the organization's own granting roles (GET /admin/roles), not a fixed list.
    await actAs(page, 'ORG');
    await page.goto('/org/users');
    await expectScreenReady(page);
    await page.getByRole('button', { name: 'Add user' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Create user' }).click();
    await expect(dialog.getByLabel(/^Name/)).toBeFocused();
    await dialog.getByRole('button', { name: 'Choose roles' }).click();
    await expect(dialog.getByRole('option', { name: 'Sales Executive' })).toBeVisible();
    await expect(dialog.getByRole('option', { name: 'Org Admin' })).toBeVisible();
  });

  test('org users search and page are kept in the URL', async ({ page }) => {
    await actAs(page, 'ORG');
    await page.goto('/org/users?q=a');
    await expectScreenReady(page);
    await expect(page.getByPlaceholder('Search name, code or mobile')).toHaveValue('a');
    await page.getByPlaceholder('Search name, code or mobile').fill('zzzz-nobody');
    await expect(page).toHaveURL(/q=zzzz-nobody/);
    await expect(page.getByText('No user matches the search')).toBeVisible();
  });

  test('an unknown organization shows "Organization not found" with a way back', async ({ page }) => {
    await page.goto('/sa/tenants/00000000-0000-0000-0000-000000000000');
    await expect(page.getByTestId('tenant-not-found')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Organization not found' })).toBeVisible();
    await page.getByRole('button', { name: 'Back to organizations' }).click();
    await expect(page).toHaveURL(/\/sa\/tenants$/);
  });

  test('payments validate the D5 rules before recording', async ({ page }) => {
    const tid = await sampleTenantId(page);
    await page.goto(`/sa/tenants/${tid}?tab=payments`);
    await expectScreenReady(page);
    await page.getByRole('button', { name: 'Record payment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Amount/).fill('0');
    await dialog.getByLabel(/^Reason/).fill('Bank transfer received');
    await dialog.getByRole('button', { name: 'Record payment' }).click();
    await expect(dialog.getByTestId('dialog-missing')).toContainText('Amount');
    await expect(dialog).toContainText('Enter an amount above 0.');
  });

  test('a job cannot run for a future day', async ({ page }) => {
    await page.goto('/sa/jobs');
    await expectScreenReady(page);
    await page.getByRole('button', { name: /^Run .* now$/ }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Run for date/).fill('2999-01-01');
    await expect(dialog).toContainText('Pick today or an earlier day.');
    await dialog.getByLabel(/^Reason/).fill('Re-run');
    await dialog.getByRole('button', { name: /^Run now$/ }).click();
    await expect(dialog.getByTestId('dialog-missing')).toBeVisible();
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
    await expect(page).toHaveURL(/action=platform\.support\./);
    const first = page.getByTestId('audit-row-action').first();
    await expect(first).toHaveAttribute('data-action', 'platform.support.granted');
    await expect(first).toHaveText('Support granted');
    for (const a of await page.getByTestId('audit-row-action').evaluateAll((els) => els.map((e) => e.getAttribute('data-action') ?? ''))) expect(a.startsWith('platform.support.')).toBe(true);
    // The filter survives a reload (W-M4).
    await page.reload();
    await expect(page.getByTestId('audit-action')).toHaveValue('platform.support.');
    await page.getByTestId('audit-action').fill('platform.nothing.');
    await expect(page.getByText('No audit entries match these filters')).toBeVisible();
    await page.getByTestId('audit-action').fill('');
    await page.getByRole('tab', { name: 'Security events' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});

test.describe('Phase 3 read-only platform roles', () => {
  test('a platform viewer sees the console without write actions', async ({ page }) => {
    await page.goto('/sa/login');
    await page.getByLabel('Work e-mail').fill('komal@sumago.example');
    await page.getByLabel('Password', { exact: true }).fill('ChangeMe!2026');
    await page.getByRole('button', { name: 'Sign in to platform console' }).click();
    await expect(page).toHaveURL(/\/sa$/);
    await expectScreenReady(page);
    await expect(page.getByTestId('sa-read-only')).toBeVisible();
    await page.goto('/sa/tenants');
    await expectScreenReady(page);
    await expect(page.getByRole('button', { name: 'Onboard organization' })).toBeDisabled();
    await page.goto('/sa/plans');
    await expectScreenReady(page);
    await expect(page.getByRole('button', { name: 'New plan' })).toBeDisabled();
  });
});
