import { expect, test, type Page } from '@playwright/test';
import { actAs, expectScreenReady, reviewShot, trackErrors } from './helpers';

/**
 * Phase 2 sign-in flows against the in-browser mock of PHASE2_CONTRACT (VITE_API_MODE=mock).
 * Dev credentials come from the contract's dev seed (see src/auth/mock/mockAuth.ts).
 */
const PW = 'Demo@1234';

async function orgStep(page: Page, code = 'DEMO') {
  await page.goto('/login');
  await page.getByLabel('Organization code').fill(code);
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function passwordSignIn(page: Page, identifier: string, password = PW) {
  await page.getByLabel('Mobile number, employee code or e-mail').fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function signOutFromPortal(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
}

test.describe('organization sign-in', () => {
  test('org code → password → organization portal', async ({ page }, info) => {
    const errors = trackErrors(page);
    await orgStep(page);
    await expect(page.getByText('Organization code: DEMO')).toBeVisible();
    await reviewShot(page, info, 'login-credentials');
    await passwordSignIn(page, 'admin@demo.local');
    await expect(page).toHaveURL(/\/org$/);
    await expectScreenReady(page);
    expect(errors()).toEqual([]);
  });

  test('inline validation before calling the server', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Enter your organization code')).toBeVisible();
    await page.getByLabel('Organization code').fill('NOPE');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByTestId('auth-error')).toHaveAttribute('data-code', 'NOT_FOUND');
  });

  test('work e-mail discovery and the /login/:orgCode link', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Use work e-mail instead' }).click();
    await page.getByLabel('Work e-mail').fill('someone@demo.local');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Organization code: DEMO')).toBeVisible();

    await page.goto('/login/demo');
    await expect(page.getByText('Organization code: DEMO')).toBeVisible();
    await expect(page.getByLabel('Mobile number, employee code or e-mail')).toBeVisible();
  });

  test('OTP sign-in with resend timer → manager portal', async ({ page }, info) => {
    await page.goto('/login/DEMO');
    await page.getByRole('radio', { name: 'One-time code' }).click();
    await page.getByLabel('Mobile number').fill('9876543211');
    await page.getByRole('button', { name: 'Send code' }).click();
    const resend = page.getByTestId('otp-resend');
    await expect(resend).toHaveText(/Resend code in \d+ s/);
    await expect(resend).toBeDisabled();
    await reviewShot(page, info, 'login-otp');
    await page.getByLabel(/Code sent to/).fill('000000');
    await page.getByRole('button', { name: 'Verify & sign in' }).click();
    await expect(page.getByTestId('auth-error')).toHaveAttribute('data-code', 'INVALID_CREDENTIALS');
    await page.getByLabel(/Code sent to/).fill('123456');
    await page.getByRole('button', { name: 'Verify & sign in' }).click();
    await expect(page).toHaveURL(/\/mgr$/);
    await expectScreenReady(page);
  });

  test('field employee is told to use the mobile app', async ({ page }) => {
    await page.goto('/login/DEMO');
    await passwordSignIn(page, '9876543210');
    await expect(page.getByTestId('auth-error')).toHaveAttribute('data-code', 'CHANNEL_NOT_ALLOWED');
    await expect(page.getByText('This account uses the Beatplan mobile app')).toBeVisible();
    await expect(page).toHaveURL(/\/login\/DEMO$/);
  });

  test('suspended organization is blocked with its status', async ({ page }) => {
    await orgStep(page, 'GREENAGRI');
    await expect(page.getByTestId('auth-error')).toHaveAttribute('data-code', 'TENANT_SUSPENDED');
    await expect(page.getByText('This organization is suspended')).toBeVisible();
  });

  test('five wrong passwords lock the account with a countdown', async ({ page }, info) => {
    await page.goto('/login/DEMO');
    for (let i = 0; i < 4; i++) {
      await passwordSignIn(page, '9876543211', `Wrong${i}pass`);
      await expect(page.getByTestId('auth-error')).toHaveAttribute('data-code', 'INVALID_CREDENTIALS');
    }
    await passwordSignIn(page, '9876543211', 'Wrong5pass');
    const err = page.getByTestId('auth-error');
    await expect(err).toHaveAttribute('data-code', 'ACCOUNT_LOCKED');
    await expect(err).toHaveText(/Try again in 1[45] min/);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
    await reviewShot(page, info, 'login-locked');
  });

  test('forgot password: OTP → new password → sign in with it', async ({ page }, info) => {
    await page.goto('/login/DEMO');
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page).toHaveURL(/\/login\/forgot\?org=DEMO/);
    // The org code is filled from the URL after mount; wait for it so that re-render cannot drop the typed mobile.
    await expect(page.getByLabel('Organization code')).toHaveValue('DEMO');
    const mobile = page.getByLabel('Mobile number');
    await mobile.fill('9876543211');
    await expect(mobile).toHaveValue('9876543211');
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('One-time code').fill('123456');
    await page.getByLabel('New password', { exact: true }).fill('short');
    await page.getByLabel('Confirm new password').fill('short');
    await page.getByRole('button', { name: 'Reset password' }).click();
    await expect(page.getByText('Use at least 8 characters.')).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill('NewPass#2027');
    await page.getByLabel('Confirm new password').fill('NewPass#2027');
    await page.getByRole('button', { name: 'Reset password' }).click();
    await expect(page.getByTestId('reset-done')).toBeVisible();
    await reviewShot(page, info, 'forgot-done');
    // Done state: a primary "Sign in" link back to the organization's sign-in page.
    await page.getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/login\/DEMO$/);
    await passwordSignIn(page, '9876543211', 'NewPass#2027');
    await expect(page).toHaveURL(/\/mgr$/);
  });
});

test.describe('Super Admin sign-in', () => {
  test('wrong password, then e-mail + password → platform console', async ({ page }, info) => {
    await page.goto('/sa/login');
    await page.getByLabel('Work e-mail').fill('superadmin@beatplan.local');
    await page.getByLabel('Password', { exact: true }).fill('nope');
    await page.getByRole('button', { name: 'Sign in to platform console' }).click();
    await expect(page.getByTestId('auth-error')).toHaveAttribute('data-code', 'INVALID_CREDENTIALS');
    await reviewShot(page, info, 'sa-login-error');
    await page.getByLabel('Password', { exact: true }).fill('ChangeMe!2026');
    await page.getByRole('button', { name: 'Sign in to platform console' }).click();
    await expect(page).toHaveURL(/\/sa$/);
    await expectScreenReady(page);
    await page.goto('/sa/security');
    await expect(page.getByRole('row', { name: /This browser/ })).toBeVisible();
  });

  test('forgot password via the mock e-mail outbox', async ({ page }) => {
    await page.goto('/sa/forgot-password');
    await page.getByLabel('Work e-mail').fill('superadmin@beatplan.local');
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByTestId('reset-link-sent')).toBeVisible();
    await page.getByRole('link', { name: /open the reset link/ }).click();
    // The token is taken out of the address bar at once, and the page sends no Referer.
    await expect(page).toHaveURL(/\/sa\/reset-password$/);
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
    // Platform policy: min 10 with a special character.
    await expect(page.getByText(/at least 10 characters/)).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill('Rotated2027');
    await page.getByLabel('Confirm new password').fill('Rotated2027');
    await page.getByRole('button', { name: 'Reset password' }).click();
    await expect(page.getByText('Add a special character.')).toBeVisible();
    await expect(page.getByLabel('New password', { exact: true })).toBeFocused();
    await page.getByLabel('New password', { exact: true }).fill('Rotated#2027');
    await page.getByLabel('Confirm new password').fill('Rotated#2027');
    await page.getByRole('button', { name: 'Reset password' }).click();
    await expect(page.getByTestId('reset-done')).toBeVisible();
  });
});

test.describe('protected routes', () => {
  test('signed-out deep link → login → back to the deep link; reload restores the session', async ({ page }) => {
    await actAs(page, 'ORG');
    await page.goto('/org');
    await expectScreenReady(page);
    await signOutFromPortal(page);
    await expect(page).toHaveURL(/\/login$/);

    await page.goto('/org/devices?tab=sessions');
    await expect(page).toHaveURL(/\/login\?next=%2Forg%2Fdevices%3Ftab%3Dsessions$/);
    await page.getByLabel('Organization code').fill('DEMO');
    await page.getByRole('button', { name: 'Continue' }).click();
    await passwordSignIn(page, 'admin@demo.local');
    await expect(page).toHaveURL(/\/org\/devices\?tab=sessions$/);
    await expectScreenReady(page);

    await page.reload();
    await expect(page).toHaveURL(/\/org\/devices\?tab=sessions$/);
    await expectScreenReady(page);

    // A tenant session never opens the platform console.
    await page.goto('/sa/tenants');
    await expect(page).toHaveURL(/\/sa\/login\?next=%2Fsa%2Ftenants$/);
    await page.getByLabel('Work e-mail').fill('superadmin@beatplan.local');
    await page.getByLabel('Password', { exact: true }).fill('ChangeMe!2026');
    await page.getByRole('button', { name: 'Sign in to platform console' }).click();
    await expect(page).toHaveURL(/\/sa\/tenants$/);

    // Signing out of the platform console ends only the platform session.
    await signOutFromPortal(page);
    await expect(page).toHaveURL(/\/sa\/login$/);
    await expect(page.getByTestId('signed-out-reason')).toBeVisible();
    await page.goto('/org');
    await expect(page).toHaveURL(/\/org$/);
  });
});

test.describe('Org → Devices', () => {
  test('revoke with reason + wipe, login history, revoke a session', async ({ page }, info) => {
    await page.goto('/login/DEMO');
    await passwordSignIn(page, 'admin@demo.local');
    await expect(page).toHaveURL(/\/org$/);
    await page.goto('/org/devices');
    await expectScreenReady(page);

    // C1: the status filter offers the contract statuses only (wipe is a flag, not a status).
    const statusFilter = page.getByRole('combobox', { name: 'Status' });
    await expect(statusFilter.locator('option')).toHaveText(['Any status', 'Active', 'Revoked', 'Blocked']);
    await statusFilter.selectOption('ACTIVE');
    const firstRow = page.locator('tbody tr').first();
    await expect(firstRow).toBeVisible();
    // Keyboard: rows are focusable and Enter opens the device.
    await firstRow.focus();
    await expect(firstRow).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/[?&]id=/);
    const deviceId = new URL(page.url()).searchParams.get('id')!;
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: 'Login history' }).click();
    await expect(page.getByRole('dialog', { name: /Login history/ })).toBeVisible();
    const history = page.getByRole('dialog', { name: /Login history/ });
    await expect(history.getByText('Signed in', { exact: true }).first()).toBeVisible();
    await history.getByRole('button', { name: 'Close panel' }).click();

    await page.getByRole('button', { name: 'Revoke device' }).click();
    const confirmDialog = page.getByRole('dialog', { name: /Revoke .*\?/ });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Revoke device' }).click();
    await expect(confirmDialog.getByText('Enter a reason')).toBeVisible();
    await confirmDialog.getByLabel(/Reason/).fill('Phone lost');
    await confirmDialog.getByText('Also wipe Beatplan data on the device').click();
    await reviewShot(page, info, 'devices-revoke');
    await confirmDialog.getByRole('button', { name: 'Revoke and wipe' }).click();
    await expect(page.getByText('Device revoked — wipe requested')).toBeVisible();
    await page.goto(`/org/devices?id=${encodeURIComponent(deviceId)}`);
    await expect(page.getByText('Reason: Phone lost')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revoke device' })).toHaveCount(0);
    // Status stays REVOKED; the wipe order shows as a badge.
    const deviceDrawer = page.getByRole('dialog').first();
    await expect(deviceDrawer.getByText('Revoked', { exact: true })).toBeVisible();
    await expect(deviceDrawer.getByText('Wipe requested', { exact: true })).toBeVisible();

    // Phone found: reactivate it (reason required), the drawer shows Active again with a revoke button.
    const reactivateBtn = page.getByRole('button', { name: 'Reactivate device' });
    await reactivateBtn.click();
    const reactivate = page.getByRole('dialog', { name: /Reactivate .*\?/ });
    const reason = reactivate.getByRole('textbox', { name: /Reason/ });
    await expect(reason).toBeFocused();
    await expect(reason).toHaveAttribute('aria-required', 'true');
    await expect(reason).toHaveAccessibleDescription(/Required\. Recorded in the audit log/);
    await expect(reactivate.getByRole('button', { name: 'Reactivate device' })).toBeDisabled();
    await reason.fill('Phone found');
    await reactivate.getByRole('button', { name: 'Reactivate device' }).click();
    await expect(page.getByText('Device reactivated')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revoke device' })).toBeVisible();
    // The wipe order is cleared with the reactivation.
    await expect(page.getByRole('dialog').first().getByText('Wipe requested', { exact: true })).toHaveCount(0);

    await page.goto('/org/devices?tab=sessions');
    await expectScreenReady(page);
    // C2: rows show the signed-in user's name.
    await expect(page.locator('tbody tr').first().locator('td').first()).not.toHaveText('—');
    const revokeBtn = page.getByRole('button', { name: /^Revoke / }).first();
    await revokeBtn.click();
    const ask = page.getByRole('dialog');
    await ask.getByRole('textbox').fill('Employee left');
    await ask.getByRole('button', { name: 'Revoke' }).click();
    await expect(page.getByText('Session revoked')).toBeVisible();
  });
});

test.describe('Org → Devices: login history', () => {
  test('failed attempts show the time and a translated reason', async ({ page }) => {
    // A wrong password for the field employee (also refused on web, but only after the password check).
    await page.goto('/login/DEMO');
    await passwordSignIn(page, '9876543210', 'Wrong1pass');
    await expect(page.getByTestId('auth-error')).toHaveAttribute('data-code', 'INVALID_CREDENTIALS');
    await page.waitForFunction(() => '__bp' in window);
    const name = await page.evaluate(() => (window as unknown as { __bp: { personas(): { suggestedPortal: string; name: string }[] } }).__bp.personas().find((p) => p.suggestedPortal === 'EMPLOYEE')!.name);

    await passwordSignIn(page, 'admin@demo.local');
    await expect(page).toHaveURL(/\/org$/);
    await page.goto('/org/devices');
    await expectScreenReady(page);
    await page.getByRole('searchbox', { name: 'Model, version…' }).or(page.getByRole('textbox', { name: 'Model, version…' })).fill(name);
    const row = page.locator('tbody tr').first();
    await row.focus();
    await page.keyboard.press(' ');
    await page.getByRole('dialog').getByRole('button', { name: 'Login history' }).click();
    const history = page.getByRole('dialog', { name: /Login history/ });
    await expect(history.getByRole('columnheader', { name: 'Time' })).toBeVisible();
    await expect(history.getByText('Failed · Wrong password')).toBeVisible();
    await expect(history.getByText('Password', { exact: false }).first()).toBeVisible();
    // Escape closes only the history drawer; focus goes back to its button.
    await page.keyboard.press('Escape');
    await expect(history).toHaveCount(0);
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Login history' })).toBeFocused();
  });
});

test.describe('portal access and profile', () => {
  test('a manager never opens the organization portal', async ({ page }) => {
    await page.goto('/login/DEMO');
    await passwordSignIn(page, '9876543211');
    await expect(page).toHaveURL(/\/mgr$/);
    await page.goto('/org/devices');
    await expect(page).toHaveURL(/\/mgr$/);
    await expectScreenReady(page);
  });

  test('profile from the manager portal: change password (mock), then sign in with it', async ({ page }, info) => {
    await page.goto('/login/DEMO');
    await passwordSignIn(page, '9876543211');
    await expect(page).toHaveURL(/\/mgr$/);
    await expectScreenReady(page);
    // "My profile" opens inside the current portal.
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'My profile' }).click();
    await expect(page).toHaveURL(/\/mgr\/profile$/);
    await expectScreenReady(page);

    await page.getByRole('button', { name: 'Change password' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change password' });
    await expect(dialog.getByText('All your other sessions')).toBeVisible();
    await dialog.getByRole('button', { name: 'Change password' }).click();
    const current = dialog.getByLabel('Current password');
    await expect(current).toBeFocused();
    await expect(current).toHaveAccessibleDescription('Enter your current password.');

    await current.fill('Nope#12345');
    await dialog.getByLabel(/^New password/).fill('short');
    await dialog.getByLabel('Confirm new password').fill('short');
    await dialog.getByRole('button', { name: 'Change password' }).click();
    await expect(dialog.getByText('Use at least 8 characters.')).toBeVisible();

    await dialog.getByLabel(/^New password/).fill('Changed#2027');
    await dialog.getByLabel('Confirm new password').fill('Changed#2027');
    await dialog.getByRole('button', { name: 'Change password' }).click();
    await expect(dialog.getByText('The current password is not correct.')).toBeVisible();
    await reviewShot(page, info, 'profile-change-password');

    await current.fill('Demo@1234');
    await dialog.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByText('Password changed', { exact: true })).toBeVisible();
    await expect(dialog).toHaveCount(0);

    await signOutFromPortal(page);
    await page.goto('/login/DEMO');
    await passwordSignIn(page, '9876543211', 'Changed#2027');
    await expect(page).toHaveURL(/\/mgr$/);
  });
});
