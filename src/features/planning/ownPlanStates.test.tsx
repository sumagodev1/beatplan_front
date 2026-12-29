/**
 * PHASE10_CONTRACT §11.9.7 on the plan page: an approved own daily plan the SYSTEM closed (NON_WORKING_DAY,
 * NO_VALID_ITEMS) or published with customers left out (ITEMS_LEFT_OUT). The in-browser mock never produces these
 * answers, so the server's answer is given here in its contract shape (parsed with the screen's own schema first).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { t } from '@/i18n';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { api, emptyPlan, grant, pageOf, periodOf, renderScreen, resetApis, stubBrowser, today } from './screenStates.helpers';
import { planDetailWebSchema, type PlanVersion } from './schemas';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));

// The version history is its own request: it answers the versions of the plan shown.
const planningApi = await import('./api');
let shown: ReturnType<typeof ownPlan>;
(planningApi.plansApi as unknown as { versions: () => Promise<PlanVersion[]> }).versions = async () => shown.versions;
const answer = (p: ReturnType<typeof ownPlan>) => {
  shown = p;
  api.plansGet.mockResolvedValue(p);
};
const { default: PlanBuilderPage } = await import('./PlanBuilder');
const { default: PlansPage } = await import('./Plans');

const at = `${today()}T08:00:00.000Z`;
const ver = (version: number, action: string, status: string, reason: string | null, actor: string | null): PlanVersion => ({
  version,
  action,
  status,
  reason,
  actorUserId: actor,
  actorName: actor ? 'Sneha Joshi' : null,
  at,
  itemCount: 2,
  warnings: [],
});
const item = (id: string, name: string, state: string, visitId: string | null) => ({
  id,
  planId: 'plan-1',
  itemType: 'VISIT',
  userId: 'u-owner',
  userName: 'Asha Rao',
  customerId: `c-${id}`,
  customerName: name,
  date: today(),
  sequence: 1,
  source: 'MANUAL',
  state,
  visitId,
  version: 1,
});
/** An own daily plan as `GET /admin/plans/:id` answers the manager: approved by a person, then the system's step. */
function ownPlan(over: Record<string, unknown>, last: PlanVersion) {
  const d = periodOf('DAY');
  return planDetailWebSchema.parse({
    ...emptyPlan(),
    kind: 'DAY',
    periodId: d.id,
    periodStart: d.startDate,
    periodEnd: d.endDate,
    title: 'Asha Rao',
    origin: 'OWN',
    ownPlan: false,
    canDecide: false,
    submittedAt: at,
    approvedAt: at,
    version: last.version,
    versions: [ver(1, 'CREATE', 'DRAFT', null, 'u-owner'), ver(2, 'SUBMIT', 'SUBMITTED', null, 'u-owner'), ver(3, 'APPROVE', 'APPROVED', null, 'u-mgr'), last],
    ...over,
  });
}
const closed = (reason: string, actor: string | null = null) =>
  ownPlan({ status: 'CANCELLED', statusLabels: { en: 'Cancelled' }, statusCategory: 'CANCELLED', items: [item('i1', 'Shop One', 'CANCELLED', null)] }, ver(4, 'CANCEL', 'CANCELLED', reason, actor));
const show = () => renderScreen(<PlanBuilderPage />, { path: '/org/beat-plans/:planId', at: '/org/beat-plans/plan-1' });
/** The manager holds every plan permission: nothing is hidden for a missing key. */
const MANAGER = ['plan.record.view', 'plan.record.edit', 'plan.record.approve', 'plan.record.publish', 'plan.record.submit', 'approval.request.act', 'approval.inbox.view'];

beforeEach(() => {
  stubBrowser();
  resetApis();
  useSession.setState({ userId: 'u-mgr' });
  grant(...MANAGER);
});
afterEach(() => {
  invalidateStudio();
  useSession.setState({ userId: '' });
});

describe('§11.9.7 an approved own plan the system closed', () => {
  it.each(['NON_WORKING_DAY', 'NO_VALID_ITEMS'] as const)('%s: why, who, and that nothing is to be done; no step offered; no raw code', async (reason) => {
    answer(closed(reason));
    const { container } = show();
    const note = await screen.findByTestId('p10-plan-system-cancelled');
    expect(note).toHaveAttribute('data-reason', reason);
    expect(note).toHaveTextContent(t(`p10.plan.closed.${reason}`, { name: 'Asha Rao' }));
    expect(screen.getByText(t(`p10.plan.closed.${reason}.title`))).toBeInTheDocument();
    // not read as "the day passed", not as a rejection by a person, not as published
    for (const id of ['p10-plan-expired', 'p8-builder-rejection', 'p10-plan-own-note', 'p10-plan-waiting-manager']) expect(screen.queryByTestId(id)).toBeNull();
    for (const id of ['p8-builder-approve', 'p8-builder-reject', 'p8-builder-action-publish', 'p8-builder-submit']) expect(screen.queryByTestId(id)).toBeNull();
    fireEvent.click(screen.getByTestId('p8-builder-versions'));
    const versions = await screen.findByTestId('p8-versions');
    await waitFor(() => expect(versions).toHaveTextContent(t(`p10.planReason.${reason}`)));
    expect(container.ownerDocument.body.textContent).not.toMatch(/NON_WORKING_DAY|NO_VALID_ITEMS|\{name\}|\{visits\}|\{customers\}/);
  });

  it('the same words typed by a person are not taken for the system', async () => {
    answer(closed('NON_WORKING_DAY', 'u-mgr'));
    show();
    expect(await screen.findByTestId('p10-plan-own-note')).toHaveTextContent(t('p10.plan.ownClosed'));
    expect(screen.queryByTestId('p10-plan-system-cancelled')).toBeNull();
  });

  it('a system reason this build does not know: closed, without a wrong reason and without a step', async () => {
    answer(closed('SOME_NEW_REASON'));
    show();
    const note = await screen.findByTestId('p10-plan-own-note');
    expect(note).toHaveTextContent(t('p10.plan.ownClosed'));
    expect(note).not.toHaveTextContent('SOME_NEW_REASON');
    expect(screen.queryByTestId('p8-builder-approve')).toBeNull();
  });
});

describe('§11.9.7 an own plan published with customers left out', () => {
  const published = (reason: string | null) =>
    ownPlan(
      {
        status: 'IN_PROGRESS',
        statusLabels: { en: 'In progress' },
        statusCategory: 'IN_PROGRESS',
        publishedAt: at,
        itemCount: 2,
        visitCount: 1,
        items: [item('i1', 'Shop Kept', 'PLANNED', 'v1'), item('i2', 'Shop Gone', 'CANCELLED', null)],
      },
      ver(4, 'PUBLISH', 'IN_PROGRESS', reason, null),
    );

  it('ITEMS_LEFT_OUT: says so, and the left-out customer is marked, not shown as planned', async () => {
    answer(published('ITEMS_LEFT_OUT'));
    show();
    expect(await screen.findByTestId('p10-plan-own-note')).toHaveTextContent(t('p10.plan.itemsLeftOut'));
    const list = screen.getByTestId('p8-builder-items');
    const row = (name: string) => within(list).getByText(name).closest('li')!;
    expect(row('Shop Gone')).toHaveTextContent(t('p8.itemState.CANCELLED'));
    expect(row('Shop Kept')).not.toHaveTextContent(t('p8.itemState.CANCELLED'));
    expect(screen.queryByTestId('p8-builder-action-publish')).toBeNull();
    fireEvent.click(screen.getByTestId('p8-builder-versions'));
    const versions = await screen.findByTestId('p8-versions');
    await waitFor(() => expect(versions).toHaveTextContent(t('p10.planReason.ITEMS_LEFT_OUT')));
    expect(versions).not.toHaveTextContent('ITEMS_LEFT_OUT');
  });

  it('published complete: no word about customers left out', async () => {
    answer(published(null));
    show();
    expect(await screen.findByTestId('p10-plan-own-note')).not.toHaveTextContent(t('p10.plan.itemsLeftOut'));
  });
});

it('plans list: a plan the system closed keeps its own-plan badge and offers no decision', async () => {
  const { items: _i, versions: _v, ...row } = closed('NO_VALID_ITEMS');
  void _i;
  void _v;
  api.plansList.mockResolvedValue(pageOf([row]));
  renderScreen(<PlansPage />, { path: '/org/beat-plans', at: '/org/beat-plans?kind=DAY' });
  expect(await screen.findByTestId('p10-plan-own')).toBeInTheDocument();
  for (const id of ['p8-plan-approve', 'p10-plan-awaiting', 'p10-plan-waiting-manager']) expect(screen.queryByTestId(id)).toBeNull();
});
