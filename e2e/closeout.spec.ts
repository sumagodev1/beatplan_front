/**
 * Phase 3 close-out (PHASE3_CLOSEOUT_CONTRACT E1–E9) and P3-B10: interaction tests (not only render + axe) against the
 * in-browser platform mock — platform users & roles, usage report, system settings (validation, conflict, history),
 * dashboard filters, organization Users / Devices / Hierarchy / Audit tabs, exports, quota editor, branding & domains,
 * entitlement override, renew / extend / add-on, app versions and maintenance with a required reason, Blueprint Studio.
 */
import { expect, test, type Page } from '@playwright/test';
import { axeScan, expectScreenReady, trackErrors } from './helpers';

const ORG = 'ten_nova';

async function open(page: Page, path: string) {
  await page.goto(path);
  await expectScreenReady(page);
}

/** Fill the reason of the open ReasonDialog and confirm; waits until the dialog closes. */
async function confirmReason(page: Page, reason: string, button: string | RegExp) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Reason/).fill(reason);
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}

/** A reason shorter than 5 characters is refused in the dialog (E9 / close-out writes). */
async function expectShortReasonRefused(page: Page, button: string | RegExp) {
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Reason/).fill('ok');
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog.getByText('At least 5 characters', { exact: false }).first()).toBeVisible();
  await expect(dialog.getByTestId('dialog-missing')).toBeVisible();
  await expect(dialog).toBeVisible();
}

/** A toast in the polite live region (bottom right). */
const toast = (page: Page, text: string | RegExp) => page.locator('[aria-live="polite"]').getByText(text).first();

test.describe('E1 platform users & roles', () => {
  test('invite, change roles, disable with reason; the last Super Admin is explained', async ({ page }) => {
    const errors = trackErrors(page);
    await open(page, '/sa/users');
    await expect(page.getByRole('heading', { level: 1, name: 'Platform users & roles' })).toBeVisible();
    await expect(page.getByTestId('pu-role-list')).toContainText('Platform viewer');
    await expect(page.getByText('Platform Owner')).toHaveCount(0);

    // Filters live in the URL.
    await page.getByLabel('Role', { exact: true }).selectOption('PLATFORM_VIEWER');
    await expect(page).toHaveURL(/role=PLATFORM_VIEWER/);
    await expect(page.getByTestId('pu-roles-komal@sumago.example')).toBeVisible();
    await expect(page.getByTestId('pu-roles-rakesh@sumago.example')).toHaveCount(0);
    await page.reload();
    await expectScreenReady(page);
    await expect(page.getByLabel('Role', { exact: true })).toHaveValue('PLATFORM_VIEWER');
    await page.getByLabel('Role', { exact: true }).selectOption('');
    await expect(page).not.toHaveURL(/role=/);
    await expect(page.getByTestId('pu-roles-rakesh@sumago.example')).toBeVisible();

    // Invite: required fields are listed, the reason needs 5 characters, then the user appears.
    await page.getByRole('button', { name: 'Invite user' }).click();
    let dialog = page.getByRole('dialog', { name: 'Invite a platform user' });
    await dialog.getByRole('button', { name: 'Send invitation' }).click();
    await expect(dialog.getByTestId('dialog-missing')).toContainText('Full name');
    await dialog.getByLabel(/^Full name/).fill('Meera Kulkarni');
    await dialog.getByLabel(/^Work e-mail/).fill('meera@sumago.example');
    await dialog.getByRole('checkbox', { name: /Platform support/ }).check();
    await expectShortReasonRefused(page, 'Send invitation');
    await confirmReason(page, 'Joins the support desk', 'Send invitation');
    await expect(toast(page, 'Invitation sent to meera@sumago.example')).toBeVisible();
    await expect(page.getByTestId('pu-roles-meera@sumago.example')).toContainText('Platform support');

    // Change roles.
    await page.getByRole('button', { name: 'Change roles of Meera Kulkarni' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: /Platform viewer/ }).check();
    await confirmReason(page, 'Also needs reports', 'Save roles');
    await expect(page.getByTestId('pu-roles-meera@sumago.example')).toContainText('Platform viewer');

    // Disable the second Super Admin → only one active Super Admin is left.
    await page.getByRole('button', { name: 'Disable Anjali Shinde' }).click();
    await confirmReason(page, 'Left the company', 'Disable');
    await expect(page.getByTestId('pu-status-anjali@sumago.example')).toContainText('Disabled');

    // Demoting the last active Super Admin is explained before sending.
    await page.getByRole('button', { name: /^Change roles of Rakesh Sumago/ }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: /^Super Admin/ }).uncheck();
    await dialog.getByRole('checkbox', { name: /Platform viewer/ }).check();
    await expect(dialog.getByTestId('pu-block')).toHaveAttribute('data-reason', 'LAST_SUPER_ADMIN');
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // Enable again.
    await page.getByRole('button', { name: 'Enable Anjali Shinde' }).click();
    await confirmReason(page, 'Rejoined the team', 'Enable');
    await expect(page.getByTestId('pu-status-anjali@sumago.example')).toContainText('Active');
    expect(errors()).toEqual([]);
  });
});

test.describe('E2 usage & licence report', () => {
  test('filters in the URL, totals, utilization bars and CSV export', async ({ page }) => {
    await open(page, '/sa/usage');
    await expect(page.getByTestId('usage-totals')).toBeVisible();
    await expect(page.getByTestId('usage-util-NOVACP')).toBeVisible();
    await page.getByPlaceholder(/Search/).fill('Nova');
    await expect(page).toHaveURL(/q=Nova/);
    await expect(page.getByTestId('usage-util-MEDISURE')).toHaveCount(0);
    await expect(page.getByTestId('usage-util-NOVACP')).toBeVisible();
    // The row cap is explained next to the button (as its description on narrow screens too).
    await expect(page.getByTestId('usage-export')).toHaveAccessibleDescription(/up to 10,000 rows/);
    // Scan before exporting (a fading-in toast would be measured mid-animation).
    expect(await axeScan(page)).toEqual([]);
    const download = page.waitForEvent('download');
    await page.getByTestId('usage-export').click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^usage-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});

test.describe('E3 system settings', () => {
  test('validation, save with reason, history, and a version conflict', async ({ page }) => {
    await open(page, '/sa/settings');
    const form = page.getByTestId('setting-quota-alerts');
    const field = form.getByLabel(/^Alert at/);
    await expect(field).toHaveValue('80, 90, 100');

    // Out of range → field error, Save stays disabled.
    await field.fill('0, 90');
    await expect(form.getByText('Between 1 and 100.')).toBeVisible();
    await expect(page.getByTestId('save-quota-alerts')).toBeDisabled();

    await field.fill('75, 95');
    await page.getByTestId('save-quota-alerts').click();
    await expectShortReasonRefused(page, 'Save');
    await confirmReason(page, 'Earlier warnings for customers', 'Save');
    await expect(toast(page, 'Quota alert thresholds saved')).toBeVisible();
    // The change is in the history (the reason column is hidden on narrow screens, still in the row).
    await expect(page.getByText('Earlier warnings for customers').first()).toBeAttached();

    // Someone else saves in the meantime → 409 VERSION_CONFLICT, draft kept, reload offered.
    await page.evaluate(() => {
      const s = (window as unknown as { __bp: { mockPlatform(): { settings: { version: number } } } }).__bp.mockPlatform();
      s.settings.version += 1;
    });
    const billing = page.getByTestId('setting-billing-policy');
    await billing.getByLabel(/^Grace days/).fill('10');
    await page.getByTestId('save-billing-policy').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Reason/).fill('Longer grace period');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('settings-conflict')).toBeVisible();
    if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Reload' }).first().click();
    await expect(page.getByTestId('settings-conflict')).toHaveCount(0);
  });
});

test.describe('E4 dashboard', () => {
  test('filters are kept in the URL and narrow the new blocks', async ({ page }) => {
    await open(page, '/sa');
    await expect(page.getByTestId('dash-utilization')).toBeVisible();
    await expect(page.getByTestId('dash-adoption')).toBeVisible();
    await page.getByTestId('dash-plan').selectOption({ label: 'Enterprise' });
    await expect(page).toHaveURL(/plan=ENTERPRISE/);
    await page.getByTestId('dash-from').fill('2026-01-01');
    await expect(page).toHaveURL(/from=2026-01-01/);
    await page.reload();
    await expectScreenReady(page);
    await expect(page.getByTestId('dash-plan')).toHaveValue('ENTERPRISE');
    await expect(page.getByText('Users', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page).not.toHaveURL(/plan=/);
  });
});

test.describe('E5 organization detail tabs', () => {
  test('users are masked, devices / hierarchy / audit load', async ({ page }) => {
    await open(page, `/sa/tenants/${ORG}?tab=users`);
    await expect(page.getByText('Mobile numbers and e-mail addresses are masked', { exact: false })).toBeVisible();
    const mobile = page.getByTestId('masked-mobile').first();
    await expect(mobile).toContainText('**');
    await page.getByRole('tab', { name: 'Devices' }).click();
    await expect(page).toHaveURL(/tab=devices/);
    await expectScreenReady(page);
    await page.getByRole('tab', { name: 'Hierarchy' }).click();
    await expect(page.getByTestId('hierarchy-summary')).toBeVisible();
    await page.getByRole('tab', { name: 'Audit' }).click();
    await expect(page).toHaveURL(/tab=audit/);
    await expectScreenReady(page);
    expect(await axeScan(page)).toEqual([]);
  });
});

test.describe('E8 exports', () => {
  test('organizations and audit log export with the filters on screen', async ({ page }) => {
    await open(page, '/sa/tenants?status=ACTIVE');
    let download = page.waitForEvent('download');
    await page.getByTestId('tenants-export').click();
    expect((await download).suggestedFilename()).toMatch(/^organizations-\d{4}-\d{2}-\d{2}\.csv$/);

    await open(page, '/sa/audit');
    download = page.waitForEvent('download');
    await page.getByTestId('audit-export').click();
    expect((await download).suggestedFilename()).toMatch(/^platform-audit-\d{4}-\d{2}-\d{2}\.csv$/);
  });
});

test.describe('E7 quota alerts', () => {
  test('the Quotas tab shows the quota alert panel', async ({ page }) => {
    await open(page, `/sa/tenants/${ORG}?tab=quotas`);
    await expect(page.getByTestId('quota-alerts').or(page.getByTestId('quota-alerts-none'))).toBeVisible();
  });
});

test.describe('P3-B10 organization editors', () => {
  test('quota editor adds a level and saves with a reason', async ({ page }) => {
    await open(page, `/sa/tenants/${ORG}?tab=quotas`);
    const panel = page.locator('section, div').filter({ has: page.getByRole('button', { name: 'Add level' }) }).first();
    const rowsBefore = await page.locator('tbody tr').count();
    await page.getByRole('button', { name: 'Add level' }).first().click();
    await expect(page.locator('tbody tr')).toHaveCount(rowsBefore + 1);
    void panel;
    const names = page.getByRole('textbox', { name: 'Level name' });
    await names.last().fill('E2E Level');
    await page.getByRole('button', { name: 'Save quotas' }).click();
    await confirmReason(page, 'Adding a regional level', 'Save');
    await expect(toast(page, 'Quotas saved')).toBeVisible();
  });

  test('branding saves and a custom domain is added', async ({ page }) => {
    await open(page, `/sa/tenants/${ORG}?tab=branding`);
    await page.getByLabel(/^App name/).fill(`Nova Field ${Date.now() % 10000}`);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await confirmReason(page, 'Customer rebranding', 'Save');
    await expect(toast(page, /Branding saved/)).toBeVisible();

    // Custom domains need the feature in the plan: Medisure (Enterprise) has it.
    await open(page, '/sa/tenants/ten_medisure?tab=domains');
    await page.getByRole('button', { name: 'Add domain' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Domain/).fill('crm.medisure.example');
    await confirmReason(page, 'Customer wants own domain', 'Add domain');
    await expect(page.getByText('crm.medisure.example').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Verify crm.medisure.example' })).toBeVisible();
  });

  test('entitlement override shows the impact and saves', async ({ page }) => {
    await open(page, `/sa/tenants/${ORG}?tab=entitlements`);
    const limit = page.getByTestId('ent-max_users').getByRole('spinbutton');
    const before = Number(await limit.inputValue());
    // Lowering below the users in use shows the impact (and needs force) before anything is sent.
    await limit.fill('1');
    await page.getByRole('button', { name: 'Save overrides' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('override-impact')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    // Raising is applied with a reason.
    await limit.fill(String(before + 5));
    await page.getByRole('button', { name: 'Save overrides' }).click();
    await confirmReason(page, 'Pilot of extra users', 'Save overrides');
    await expect(toast(page, /entitlement/)).toBeVisible();
  });

  test('renew, extend and add-on on the subscription', async ({ page }) => {
    await open(page, `/sa/tenants/${ORG}?tab=subscription`);
    await page.getByRole('button', { name: 'Extend', exact: true }).click();
    let dialog = page.getByRole('dialog');
    const end = await dialog.getByLabel(/^New end date/).getAttribute('min');
    const later = new Date(`${end ?? '2027-01-01'}T00:00:00Z`);
    later.setUTCDate(later.getUTCDate() + 30);
    await dialog.getByLabel(/^New end date/).fill(later.toISOString().slice(0, 10));
    await confirmReason(page, 'Goodwill extension', 'Extend');
    await expect(toast(page, /Extended to/)).toBeVisible();

    await page.getByRole('button', { name: 'Add add-on' }).click();
    dialog = page.getByRole('dialog');
    await dialog.getByLabel('Add-on').selectOption({ index: 1 });
    await confirmReason(page, 'Customer bought extra seats', 'Add add-on');
    await expect(toast(page, 'Add-on added')).toBeVisible();

    await page.getByRole('button', { name: 'Renew', exact: true }).click();
    await confirmReason(page, 'Annual renewal', 'Renew');
    await expect(toast(page, 'Subscription renewed')).toBeVisible();
  });
});

test.describe('E9 app versions and maintenance need a reason', () => {
  test('publishing a build refuses a short reason, then saves', async ({ page }) => {
    await open(page, '/sa/app-versions');
    await page.getByRole('button', { name: 'Publish build' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Version name/).fill('9.9.0');
    await dialog.getByLabel(/^Store URL/).fill('https://play.google.com/store/apps/details?id=com.beatplan');
    await expectShortReasonRefused(page, 'Save');
    await confirmReason(page, 'Release 9.9.0', 'Save');
    await expect(toast(page, /Build 9\.9\.0 saved/)).toBeVisible();
  });

  test('maintenance starts and ends with a reason', async ({ page }) => {
    await open(page, '/sa/banners');
    await page.getByRole('button', { name: 'Start maintenance' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Message \(English\)/).fill('Database upgrade tonight');
    await expectShortReasonRefused(page, 'Start maintenance');
    await confirmReason(page, 'Planned database upgrade', 'Start maintenance');
    const end = page.getByRole('button', { name: 'End maintenance window: Database upgrade tonight' });
    await expect(end).toBeVisible();
    await end.click();
    await expectShortReasonRefused(page, 'End maintenance');
    await confirmReason(page, 'Upgrade finished early', 'End maintenance');
    await expect(end).toHaveCount(0);
  });
});

test.describe('Blueprint Studio shell', () => {
  test('lists templates from the API and opens one read-only', async ({ page }) => {
    await open(page, '/sa/blueprints');
    await expect(page.getByTestId('bp-phase13')).toContainText('Phase 13');
    await page.getByRole('link', { name: /Standard/ }).first().click();
    await expectScreenReady(page);
    await expect(page.getByTestId('bp-detail')).toBeVisible();
  });
});

test.describe('invitation link', () => {
  test('/sa/reset-password?invite=1 reads "Set your password"', async ({ page }) => {
    await open(page, '/sa/reset-password?token=abc&invite=1');
    await expect(page.getByRole('heading', { level: 1, name: 'Set your password' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Set password' })).toBeVisible();
    await expect(page).not.toHaveURL(/token=/);
  });
});

test.describe('close-out read-only for a viewer', () => {
  test('a platform viewer reads users and settings without write actions', async ({ page }) => {
    await page.goto('/sa/login');
    await page.getByLabel('Work e-mail').fill('komal@sumago.example');
    await page.getByLabel('Password', { exact: true }).fill('ChangeMe!2026');
    await page.getByRole('button', { name: 'Sign in to platform console' }).click();
    await expect(page).toHaveURL(/\/sa$/);
    await open(page, '/sa/users');
    await expect(page.getByRole('button', { name: 'Invite user' })).toBeDisabled();
    await open(page, '/sa/settings');
    await expect(page.getByTestId('setting-quota-alerts').getByLabel(/^Alert at/)).toBeDisabled();
  });
});
