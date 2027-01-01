/**
 * The clickable user guides of the four web portals: every guide is walked on the real screens (sample data), with
 * the person's own clicks and typing where a step asks for them.
 */
import { expect, test, type Page } from './fixtures';
import { actAs, axeScan, expectScreenReady, reviewShot, trackErrors } from './helpers';

const card = (page: Page) => page.getByTestId('guide-card');
const next = (page: Page) => page.getByTestId('guide-next').click();

interface Bp {
  tenantApi(m: string, p: string): Promise<unknown>;
  mockGrant(keys: string[], userId?: string): void;
  actAsUser(id: string): void;
}
type Portal = 'SUPER_ADMIN' | 'ORG' | 'MANAGER' | 'EMPLOYEE';
const HOME: Record<Portal, string> = { SUPER_ADMIN: '/sa', ORG: '/org', MANAGER: '/mgr', EMPLOYEE: '/me' };
const grant = (page: Page, keys: string[]) => page.evaluate((k) => (window as unknown as { __bp: Bp }).__bp.mockGrant(k), keys);

async function start(page: Page, guide: string, from = '/org', portal: Portal = 'ORG', perms: string[] = []) {
  if (portal !== 'SUPER_ADMIN') await actAs(page, portal);
  if (perms.length) await grant(page, perms);
  await page.goto(from);
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await page.getByTestId(`guide-start-${guide}`).click();
}

/** The step is shown, its part is found and highlighted, and the card lies fully on the screen. */
async function atStep(page: Page, step: string, target?: string) {
  await expect(card(page)).toHaveAttribute('data-step', step);
  await expect(page.getByTestId('guide-missing')).toHaveCount(0);
  if (target) {
    const mark = page.getByTestId('guide-highlight');
    await expect(mark).toBeVisible();
    await expect
      .poll(async () => {
        const [m, el] = [await mark.boundingBox(), await page.locator(target).filter({ visible: true }).first().boundingBox()];
        return Boolean(m && el && m.x <= el.x && m.y <= el.y && m.x + m.width >= el.x + el.width - 1 && m.y + m.height >= el.y + el.height - 1);
      })
      .toBe(true);
  }
  const view = page.viewportSize()!;
  await expect
    .poll(async () => {
      const c = await card(page).boundingBox();
      return Boolean(c && c.x >= 0 && c.y >= 0 && c.x + c.width <= view.width && c.y + c.height <= view.height);
    })
    .toBe(true);
}
const id = (x: string) => `[data-testid="${x}"]`;
const giveReason = (page: Page) => page.getByRole('dialog').filter({ has: page.getByTestId('reason-confirm') }).getByLabel(/^Reason/).fill('Made with the user guide');

test('organization setup: the guide opens each tab and marks it done at the end', async ({ page }, info) => {
  const errors = trackErrors(page);
  await start(page, 'orgSetup');
  await atStep(page, 'profile', '[data-tab="profile"]');
  await expect(page).toHaveURL(/\/org\/settings\?tab=profile/);
  await reviewShot(page, info, 'guide-org-setup');
  expect(await axeScan(page)).toEqual([]);
  for (const [step, target, tab] of [
    ['formats', 'p7-loc-timezone', 'localization'],
    ['workingDays', 'p7-loc-working-days', 'localization'],
    ['saveFormats', 'p7-localisation-save', 'localization'],
    ['planning', 'p7-plan-lock', 'planning'],
    ['numbering', 'p7-idgen-employeeId', 'planning'],
    ['calendar', 'p7-cal-add', 'calendar'],
  ]) {
    await next(page);
    await atStep(page, step, id(target));
    await expect(page).toHaveURL(new RegExp(`tab=${tab}`));
  }
  await next(page);
  await atStep(page, 'modules', '[data-tab="modules"]');
  // Back returns to the page of the step before
  await page.getByTestId('guide-back').click();
  await atStep(page, 'calendar', id('p7-cal-add'));
  await expect(page).toHaveURL(/tab=calendar/);
  await next(page);
  await atStep(page, 'modules', '[data-tab="modules"]');
  // The last step leaves the settings for the page of the organization's words
  await next(page);
  await atStep(page, 'words', '[data-testid^="tm-group-"]');
  await expect(page).toHaveURL(/\/org\/studio\/terminology/);
  await expect(card(page)).toContainText('A word you write only in English is used in Hindi and Marathi too.');
  await next(page);
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId('guide-button')).toBeFocused();
  await page.reload();
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await expect(page.getByTestId('guide-start-orgSetup')).toContainText('Done');
  await expect(page.getByTestId('guide-start-beat')).not.toContainText('Done');
  expect(errors()).toEqual([]);
});

test('employee: pressing the highlighted button, typing and saving move the guide on', async ({ page }, info) => {
  const errors = trackErrors(page);
  await start(page, 'employee');
  await atStep(page, 'open', id('p7-emp-add'));
  await expect(card(page)).toContainText('Press “Add');
  await page.getByTestId('p7-emp-add').click();
  await atStep(page, 'person', id('p7-emp-name'));
  await page.getByTestId('p7-emp-name').fill('Guide Person');
  await page.getByTestId('p7-emp-mobile').fill('9812345699');
  await reviewShot(page, info, 'guide-employee-form');
  expect(await axeScan(page)).toEqual([]);
  await next(page);
  await atStep(page, 'job', id('p7-emp-dept'));
  await expect(page.getByTestId('p7-emp-name')).toHaveValue('Guide Person');
  await next(page);
  await atStep(page, 'access', id('p7-emp-access'));
  const form = page.getByTestId('p7-emp-form');
  await form.getByRole('button', { name: 'Choose roles' }).click();
  await form.getByRole('listbox').getByRole('option', { name: 'Sales Executive' }).click();
  await next(page);
  await atStep(page, 'save', id('p7-emp-save'));
  await page.getByTestId('p7-emp-save').click();
  await expect(page.getByRole('heading', { name: 'Guide Person', level: 1 })).toBeVisible();
  await atStep(page, 'done');
  await expect(page.getByTestId('guide-highlight')).toHaveCount(0);
  await next(page);
  await expect(card(page)).toHaveCount(0);
  expect(errors()).toEqual([]);
});

test('role: create from a template, then permissions, sign-in and people', async ({ page }) => {
  await start(page, 'role');
  await atStep(page, 'open', id('roles-new'));
  await next(page); // "Open it for me"
  await atStep(page, 'start', id('role-create-start'));
  await page.locator('#role-template').selectOption({ index: 1 });
  await next(page);
  await atStep(page, 'name', '#role-name');
  await page.locator('#role-name').fill('Guide role');
  await next(page);
  await atStep(page, 'save', id('reason-confirm'));
  await giveReason(page);
  await page.getByTestId('reason-confirm').click();
  await atStep(page, 'permissions', '[data-testid^="perm-group-"]');
  await expect(page).toHaveURL(/\/org\/roles\/.+/);
  await next(page);
  await atStep(page, 'savePermissions', `${id('perm-save')}, ${id('perm-savebar')}`);
  await next(page);
  await atStep(page, 'channel', id('calculated-channel'));
  await next(page);
  await atStep(page, 'people', '[data-tab="holders"]');
});

test('customer: the form step by step to the new page', async ({ page }) => {
  await start(page, 'customer');
  await atStep(page, 'open', id('p7-cust-add'));
  await next(page);
  await atStep(page, 'basics', id('p7-cust-name'));
  await page.getByTestId('p7-cust-name').fill('Guide Stores');
  for (const [step, target] of [['frequency', 'p7-cust-frequency'], ['owner', 'p7-cust-form-node'], ['location', 'p7-cust-map'], ['save', 'p7-cust-save']]) {
    await next(page);
    await atStep(page, step, id(target));
  }
  await page.getByTestId('p7-cust-save').click();
  await expect(page.getByRole('heading', { name: 'Guide Stores', level: 1 })).toBeVisible();
  await atStep(page, 'done');
});

test('beat: create, customers, order and assignment', async ({ page }) => {
  await start(page, 'beat');
  await atStep(page, 'open', id('p7-beat-add'));
  await next(page);
  await atStep(page, 'basics', id('p7-beat-name'));
  await page.getByTestId('p7-beat-name').fill('Guide beat');
  await next(page);
  await atStep(page, 'days', id('p7-beat-days'));
  await next(page);
  await atStep(page, 'save', id('reason-confirm'));
  await giveReason(page);
  await page.getByTestId('reason-confirm').click();
  await atStep(page, 'customers', id('p7-beat-add-customers'));
  // The beat is created: there is no way back to the form that made it.
  await expect(page.getByTestId('guide-back')).toHaveCount(0);
  await next(page);
  await atStep(page, 'order', id('p7-beat-customers'));
  await next(page);
  await atStep(page, 'assignTab', '[data-tab="assignments"]');
  await page.getByRole('tab', { name: /Assignments/ }).click();
  await atStep(page, 'assign', id('p7-beat-assign-form'));
});

test('plan: a monthly and a weekly choice, then the plan itself', async ({ page }) => {
  await start(page, 'plan');
  await atStep(page, 'open', id('p8-plan-new'));
  await next(page);
  await atStep(page, 'kind', id('p8-create-kind'));
  await next(page);
  await atStep(page, 'who', id('p8-create-owner'));
  await page.getByTestId('p8-create-kind').selectOption('MONTH');
  await atStep(page, 'who', id('p8-create-node'));
  await page.getByTestId('p8-create-kind').selectOption('WEEK');
  await next(page);
  await atStep(page, 'create', id('p8-create-confirm'));
  // Going on without creating it: the guide says so, and offers to start again
  await next(page);
  await expect(card(page)).toHaveAttribute('data-step', 'days');
  await expect(page.getByTestId('guide-missing')).toBeVisible();
  await expect(page.getByTestId('guide-highlight')).toHaveCount(0);
  await page.getByRole('dialog', { name: 'New plan' }).getByRole('button', { name: 'Cancel' }).click();
  // Opening any plan from the list is as good as a new one
  await page.getByRole('row').nth(1).click();
  await atStep(page, 'days', id('p8-builder-calendar'));
});

test('keyboard: F6 moves between guide and page, Tab stays usable over a form, Escape closes only the guide', async ({ page }) => {
  await start(page, 'employee', '/org/employees');
  await atStep(page, 'open', id('p7-emp-add'));
  await expect(card(page)).toBeFocused();
  await page.keyboard.press('F6');
  await expect(page.getByTestId('p7-emp-add')).toBeFocused();
  await page.keyboard.press('Enter');
  await atStep(page, 'person', id('p7-emp-name'));
  await page.keyboard.press('F6');
  await expect(card(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('guide-close')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('guide-back')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('guide-next')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('p7-emp-form')).toBeVisible();
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[aria-modal="true"]')))).toBe(true);
  await page.keyboard.press('F6');
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId('p7-emp-form')).toBeVisible();
});

test('super admin: the guide follows the onboarding form forward and back, to the new organization', async ({ page }, info) => {
  const errors = trackErrors(page);
  await start(page, 'tenant', '/sa', 'SUPER_ADMIN');
  const part = (step: string) => `${id('wizard-card')}[data-step="${step}"]`;
  const form = page.getByTestId('wizard-card');
  const go = (name: 'Next' | 'Back') => form.getByRole('button', { name }).click();
  await atStep(page, 'open', id('tenants-onboard'));
  await next(page);
  await atStep(page, 'company');
  await expect(page.getByTestId('guide-highlight')).toBeVisible();
  // Only the form's own Next leads here
  await expect(page.getByTestId('guide-next')).toHaveCount(0);
  await reviewShot(page, info, 'guide-sa-tenant');
  expect(await axeScan(page)).toEqual([]);
  await page.getByLabel(/^Organization code/).fill('GUIDEORG');
  await page.getByLabel(/^Organization name/).fill('Guide Organization');
  await page.getByLabel(/^Contact person/).fill('Asha Rao');
  await page.getByLabel(/^Contact e-mail/).fill('asha@example.com');
  await go('Next');
  await atStep(page, 'subscription');
  await go('Back');
  await atStep(page, 'company');
  await go('Next');
  await atStep(page, 'subscription');
  await page.locator('label', { hasText: 'Starter' }).first().click();
  for (const step of ['modules', 'branding', 'admin']) {
    await go('Next');
    await atStep(page, step);
    await expect(page.locator(part(step))).toBeVisible();
  }
  await page.getByLabel(/^Full name/).fill('Asha Rao');
  await page.getByLabel(/^E-mail/).fill('asha@example.com');
  await page.getByLabel(/^Mobile number/).fill('9876500001');
  await go('Next');
  await atStep(page, 'review');
  await form.getByRole('button', { name: 'Create organization' }).click();
  await atStep(page, 'done');
  await expect(page).toHaveURL(/\/sa\/tenants\/(?!new)/);
  await next(page);
  await expect(card(page)).toHaveCount(0);
  await page.getByTestId('guide-button').click();
  await expect(page.getByTestId('guide-start-tenant')).toContainText('Done');
  expect(errors()).toEqual([]);
});

/** Guides that open a form and explain it: nothing is saved here. The first target of each step must be highlighted. */
const FORMS: { portal: Portal; guide: string; steps: [string, string][]; perms?: string[] }[] = [
  { portal: 'SUPER_ADMIN', guide: 'saPlan', steps: [['open', id('plan-new')], ['basics', id('plan-basics')], ['includes', ''], ['prices', id('plan-prices')], ['save', id('reason-confirm')]] },
  { portal: 'SUPER_ADMIN', guide: 'platformUser', steps: [['open', id('pu-invite')], ['person', '#pu-name'], ['roles', id('pu-role-checks')], ['send', id('reason-confirm')]] },
  { portal: 'SUPER_ADMIN', guide: 'maintenance', steps: [['open', id('mnt-start')], ['when', id('mnt-when')], ['message', id('mnt-message')], ['start', id('reason-confirm')]] },
  { portal: 'ORG', guide: 'kpis', steps: [['list', id('kpi-settings')], ['open', id('kpi-add')], ['rule', id('kpi-editor')], ['limits', id('kpi-judge')], ['when', id('kpi-when')], ['save', id('kpi-save')]] },
  { portal: 'MANAGER', guide: 'plan', steps: [['open', id('p8-plan-new')], ['kind', id('p8-create-kind')], ['who', id('p8-create-owner')], ['create', id('p8-create-confirm')]] },
  { portal: 'MANAGER', guide: 'daily', steps: [['date', id('p8-daily-date')], ['prepare', id('p8-daily-generate')], ['publish', id('p8-daily-publish')]] },
];
for (const f of FORMS) {
  test(`${f.portal} ${f.guide}: every step finds its part`, async ({ page }, info) => {
    const errors = trackErrors(page);
    await start(page, f.guide, HOME[f.portal], f.portal, f.perms);
    for (const [i, [step, target]] of f.steps.entries()) {
      await atStep(page, step, target || undefined);
      await expect(page.getByTestId('guide-highlight')).toBeVisible();
      if (i === 1) {
        await reviewShot(page, info, `guide-${f.portal}-${f.guide}`);
        expect(await axeScan(page)).toEqual([]);
      }
      if (i < f.steps.length - 1) await next(page);
    }
    expect(errors()).toEqual([]);
    if (f.guide === 'plan') return; // its other steps need a saved plan
    await next(page);
    // Finished: the keyboard goes on in the form that is still open, else at the "?" button.
    await expect(card(page)).toHaveCount(0);
    const open = page.locator('[role="dialog"][aria-modal="true"]');
    await expect(f.guide === 'daily' ? page.getByTestId('guide-button') : open).toBeFocused();
    expect(errors()).toEqual([]);
  });
}

test('manager approval: the guide goes on when a request opens', async ({ page }) => {
  // The approver of a seeded own daily plan that waits in an inbox
  await actAs(page, 'ORG');
  await page.evaluate(async () => {
    const b = (window as unknown as { __bp: Bp }).__bp;
    const plans = (await b.tenantApi('GET', '/admin/plans?kind=DAY&status=SUBMITTED&pageSize=100')) as { origin: string; pendingApproval: boolean; approvalRequestId: string | null }[];
    const plan = plans.find((p) => p.origin === 'OWN' && p.pendingApproval && p.approvalRequestId)!;
    const request = (await b.tenantApi('GET', `/approvals/requests/${plan.approvalRequestId}`)) as { steps: { approvers: { userId: string }[] }[] };
    const approver = request.steps[0].approvers[0].userId;
    b.mockGrant(['approval.inbox.view', 'approval.request.act'], approver);
    b.actAsUser(approver);
  });
  await page.goto('/mgr');
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await page.getByTestId('guide-start-approval').click();
  await atStep(page, 'inbox', '[data-tab="mine"]');
  await next(page);
  await atStep(page, 'pick', id('ai-list'));
  await page.getByTestId('ai-list').getByRole('row').nth(1).click();
  await atStep(page, 'check');
  await next(page);
  await atStep(page, 'decide', id('ai-actions'));
  await next(page);
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByTestId('ai-detail')).toBeVisible();
});

test('manager missed work: open a case and see what can be done', async ({ page }) => {
  await start(page, 'missed', '/mgr', 'MANAGER');
  await atStep(page, 'kinds', '[data-tab="ALL"]');
  await next(page);
  await atStep(page, 'pick');
  await page.getByTestId('p8-exc-list').getByRole('row').nth(1).click();
  await atStep(page, 'look');
  await next(page);
  await atStep(page, 'act', id('p8-exc-actions'));
});

test('manager task, then the same task as the person who got it', async ({ page }) => {
  await start(page, 'task', '/mgr', 'MANAGER');
  await atStep(page, 'open', id('p9-task-new'));
  await next(page);
  await atStep(page, 'what', '#p9-task-title');
  await page.locator('#p9-task-title').fill('Guide task');
  await page.getByTestId('p9-task-category').selectOption({ index: 1 });
  await next(page);
  await atStep(page, 'who', id('p9-task-person'));
  const people = page.getByTestId('p9-task-person');
  await expect.poll(() => people.locator('option').count()).toBeGreaterThan(1);
  const [person] = await people.selectOption({ index: 1 });
  await next(page);
  await atStep(page, 'assign', id('p9-task-create'));
  await page.getByTestId('p9-task-create').click();
  await atStep(page, 'track', '[data-tab="created"]');
  await next(page);
  await page.evaluate((u) => {
    const b = (window as unknown as { __bp: Bp }).__bp;
    b.mockGrant(['task.record.view'], u);
    b.actAsUser(u);
  }, person);
  await page.goto('/me');
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await page.getByTestId('guide-start-myTask').click();
  await atStep(page, 'pick', id('p9-tasks'));
  await page.getByTestId('p9-task-open').filter({ hasText: 'Guide task' }).click();
  await atStep(page, 'look');
  await next(page);
  await atStep(page, 'act', '[data-testid^="p9-task-act-"]');
  await next(page);
  await atStep(page, 'comment', '#p9-task-comment');

  // Once more, opening the task two frames after the list is there: the guide must not miss that it was shown.
  await page.goto('/me');
  await expectScreenReady(page);
  await page.evaluate(() => {
    const look = () => {
      const row = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="p9-task-open"]')).find((el) => el.textContent?.includes('Guide task'));
      if (!row) return void requestAnimationFrame(look);
      requestAnimationFrame(() => requestAnimationFrame(() => row.click()));
    };
    look();
  });
  await page.getByTestId('guide-button').click();
  await page.getByTestId('guide-start-myTask').click();
  await expect(page.getByTestId('p9-task-detail')).toBeVisible();
  await atStep(page, 'look');
});

test('employee leave: apply and follow the request', async ({ page }, info) => {
  await start(page, 'leave', '/me', 'EMPLOYEE', ['leave.request.create']);
  await atStep(page, 'balance');
  await next(page);
  await atStep(page, 'open', id('p9-leave-apply'));
  await next(page);
  await atStep(page, 'days', id('p9-leave-type'));
  await reviewShot(page, info, 'guide-employee-leave');
  expect(await axeScan(page)).toEqual([]);
  await page.getByTestId('p9-leave-type').selectOption({ index: 1 });
  await next(page);
  await atStep(page, 'reason', id('p9-leave-reason'));
  await page.getByTestId('p9-leave-reason').fill('Family function');
  await next(page);
  await atStep(page, 'send', id('p9-leave-send'));
  await page.getByTestId('p9-leave-send').click();
  await atStep(page, 'track');
  await expect(page.getByTestId('guide-highlight')).toBeVisible();
});

test('employee correction: ask for one and follow it', async ({ page }) => {
  await start(page, 'correction', '/me', 'EMPLOYEE', ['att.correction.request', 'att.record.view']);
  await atStep(page, 'month', id('p9-my-att-month'));
  await next(page);
  await atStep(page, 'open', id('p9-my-corr'));
  await next(page);
  await atStep(page, 'what', '#p9-corr-date');
  await next(page);
  await atStep(page, 'reason', id('p9-corr-reason'));
  await next(page);
  await atStep(page, 'send', id('p9-corr-send'));
  await page.getByRole('dialog').filter({ has: page.getByTestId('p9-corr-send') }).getByRole('button', { name: 'Cancel' }).click();
  await atStep(page, 'track');
});

test('employee plan and claims: opening a plan moves the guide on', async ({ page }) => {
  const perms = ['plan.record.view', 'exp.claim.submit', 'exp.claim.view'];
  await start(page, 'myPlan', '/me', 'EMPLOYEE', perms);
  await atStep(page, 'period', id('p8-plan-status-filter'));
  await next(page);
  await atStep(page, 'pick');
  await page.getByTestId('p8-plan-list').getByRole('row').nth(1).click();
  await atStep(page, 'days', id('p8-builder-calendar'));
  await page.getByTestId('guide-close').click();
  await page.getByTestId('guide-button').click();
  await page.getByTestId('guide-start-claim').click();
  await atStep(page, 'pick', id('p9-claims'));
});

test('messages of the phone app: explained to a person who only marks attendance on the phone, on a page that opens', async ({ page }) => {
  await start(page, 'phone', '/me', 'EMPLOYEE', ['att.record.mark']);
  await atStep(page, 'reopen');
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByTestId('guide-missing')).toHaveCount(0);
  await expect(page.getByText('You don’t have permission to open this page')).toHaveCount(0);
});

/** The calendar and the map only read: every step finds its part, and the own calendar asks for no one. */
const READING: { portal: Portal; guide: string; steps: [string, string][] }[] = [
  { portal: 'ORG', guide: 'calendar', steps: [['view', id('cal-view')], ['who', id('cal-subject')], ['layers', id('cal-layers')], ['day', id('cal-grid')]] },
  { portal: 'MANAGER', guide: 'map', steps: [['day', id('map-date')], ['layers', id('map-layers')], ['area', id('map-area')], ['list', id('map-list')]] },
  { portal: 'EMPLOYEE', guide: 'myCalendar', steps: [['view', id('cal-view')], ['layers', id('cal-layers')], ['day', id('cal-grid')]] },
  { portal: 'ORG', guide: 'board', steps: [['period', id('board-top')], ['cards', id('board')], ['targets', id('board')], ['mine', id('board-arrange')]] },
  { portal: 'EMPLOYEE', guide: 'board', steps: [['period', id('board-top')], ['cards', id('board')], ['mine', id('board-arrange')]] },
  { portal: 'ORG', guide: 'achievement', steps: [['tab', '[role="tab"][data-tab="achievement"]'], ['who', id('p8-achievement-node')], ['read', id('p8-achievement')]] },
  { portal: 'MANAGER', guide: 'performance', steps: [['period', id('period-picker')], ['filters', id('perf-filters')], ['read', id('perf-people')]] },
  { portal: 'SUPER_ADMIN', guide: 'mapKeys', steps: [['form', id('map-settings')], ['limit', '#map-limit'], ['save', id('save-map-settings')]] },
  { portal: 'EMPLOYEE', guide: 'myTargets', steps: [['period', id('p8-my-targets-kind')], ['read', id('p8-my-targets')], ['notice', '']] },
  { portal: 'EMPLOYEE', guide: 'phone', steps: [['reopen', ''], ['consent', ''], ['night', ''], ['unlock', '']] },
];
for (const f of READING) {
  test(`${f.portal} ${f.guide}: every step finds its part on the real page`, async ({ page }, info) => {
    const errors = trackErrors(page);
    await start(page, f.guide, HOME[f.portal], f.portal);
    for (const [i, [step, target]] of f.steps.entries()) {
      await atStep(page, step, target || undefined);
      if (i === 0) {
        await reviewShot(page, info, `guide-${f.portal}-${f.guide}`);
        expect(await axeScan(page)).toEqual([]);
      }
      if (i < f.steps.length - 1) await next(page);
    }
    if (f.portal === 'EMPLOYEE') await expect(page.getByTestId('cal-subject')).toHaveCount(0);
    await next(page);
    await expect(card(page)).toHaveCount(0);
    expect(errors()).toEqual([]);
  });
}

test('report: the click on a report moves the guide on, then filters, columns, lines and the file', async ({ page }) => {
  await start(page, 'report');
  await atStep(page, 'pick', id('reports-catalogue'));
  await page.getByTestId('reports-catalogue').getByRole('link').first().click();
  await atStep(page, 'filters', id('report-filters'));
  for (const [step, target] of [['columns', 'report-columns'], ['table', 'report-table'], ['save', 'report-view'], ['export', 'report-export']]) {
    await next(page);
    await atStep(page, step, id(target));
  }
  await next(page);
  await atStep(page, 'files');
  await expect(page).toHaveURL(/\/org\/reports\/exports$/);
});

test('report, started on a report that is already open: first the list, then the filters (design review M2)', async ({ page }) => {
  await actAs(page, 'ORG');
  await page.goto('/org/reports/view/RPT-01');
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await page.getByTestId('guide-start-report').click();
  await expect(page).toHaveURL(/\/org\/reports$/);
  await atStep(page, 'pick', id('reports-catalogue'));
  await page.getByTestId('reports-catalogue').getByRole('link').first().click();
  await atStep(page, 'filters', id('report-filters'));
});

test('builder: choose data and a column, look at the result, save and export', async ({ page }) => {
  await start(page, 'builder');
  await atStep(page, 'data', id('builder-data'));
  await page.getByTestId('builder-data').selectOption('customer');
  await next(page);
  await atStep(page, 'columns', id('builder-add-column'));
  await page.getByTestId('builder-add-column').selectOption('name');
  await next(page);
  await atStep(page, 'filters', id('builder-add-filter'));
  await next(page);
  await atStep(page, 'run', id('builder-run'));
  await page.getByTestId('builder-run').click();
  await next(page);
  await atStep(page, 'save', id('builder-view-actions'));
  await next(page);
  await atStep(page, 'export', id('builder-export'));
});

test('dashboards: choose one, then its cards, a new card and saving', async ({ page }) => {
  await start(page, 'dashboards');
  await atStep(page, 'pick', id('dash-templates'));
  await page.getByTestId('dash-templates').getByRole('button').first().click();
  for (const [step, target] of [['cards', 'dash-cards'], ['add', 'dash-add'], ['save', 'dash-save']]) {
    await next(page);
    await atStep(page, step, id(target));
  }
});

test('closing a week: the week, its figures, the button and what follows', async ({ page }) => {
  await start(page, 'weekClose');
  await atStep(page, 'week', id('p8-close-period'));
  await next(page);
  await atStep(page, 'look', id('p8-close-table'));
  await next(page);
  await atStep(page, 'close', id('p8-close-week'));
  await next(page);
  await atStep(page, 'after');
});

test('each portal has its own guides, and only those the person may finish', async ({ page }, info) => {
  await actAs(page, 'ORG');
  await page.goto('/org/beats');
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  const panel = page.getByTestId('guide-panel');
  await expect(panel.getByRole('button')).toHaveCount(16);
  await expect(panel.getByRole('heading', { name: 'On this page' })).toBeVisible();
  expect(await axeScan(page)).toEqual([]);
  await reviewShot(page, info, 'guide-panel');
  await actAs(page, 'MANAGER');
  await page.goto('/mgr');
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await expect(page.getByTestId('guide-start-approval')).toBeVisible();
  await expect(page.getByTestId('guide-start-orgSetup')).toHaveCount(0);
  await page.goto('/sa');
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await expect(page.getByTestId('guide-panel').getByRole('button')).toHaveCount(5);
  await page.goto('/mgr');
  await expectScreenReady(page);
  // The same manager with access to the organization portal and one right to create: only that guide
  await page.evaluate(() => (window as unknown as { __bp: { mockGrant(keys: string[]): void } }).__bp.mockGrant(['portal.org.access', 'customer.record.create']));
  await page.goto('/org/customers');
  await expectScreenReady(page);
  await page.getByTestId('guide-button').click();
  await expect(page.getByTestId('guide-start-customer')).toBeVisible();
  await expect(page.getByTestId('guide-start-orgSetup')).toHaveCount(0);
  await expect(page.getByTestId('guide-start-role')).toHaveCount(0);
});

test('small window: button, list and card fit', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await start(page, 'employee');
  await atStep(page, 'open', id('p7-emp-add'));
  await next(page);
  await atStep(page, 'person', id('p7-emp-name'));
  await reviewShot(page, info, 'guide-small-window');
  await next(page);
  await atStep(page, 'job');
});
