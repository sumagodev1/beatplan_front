/**
 * P8-S6 screen states of the planning screens: Plans, My plans, Plan builder and Daily publish each show loading,
 * empty, error (with retry) and permission-denied states.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { t } from '@/i18n';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { api, emptyPlan, expectDenied, expectErrorWithRetry, expectLoading, grant, never, notFound, renderScreen, resetApis, serverError, stubBrowser } from './screenStates.helpers';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));

const { default: PlansPage, MyPlansPage } = await import('./Plans');
const { default: PlanBuilderPage } = await import('./PlanBuilder');
const { default: DailyPublishPage } = await import('./DailyPublish');

const LOADING = () => t('common.loading');
const RETRY = () => t('common.retry');

beforeEach(() => {
  stubBrowser();
  resetApis();
  useSession.setState({ userId: 'u1' });
});
afterEach(() => {
  invalidateStudio();
  useSession.setState({ userId: '' });
});

/* ---------------- Plans (OA-13 / MG-05) ---------------- */
describe('Plans list', () => {
  const show = (at = '/org/beat-plans') => renderScreen(<PlansPage />, { path: '/org/beat-plans', at });

  it('loading: periods / plans still on their way', async () => {
    grant('plan.record.view');
    api.plansList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
    await waitFor(() => expect(api.plansList).toHaveBeenCalled());
  });

  it('empty: no plan in the period says so', async () => {
    grant('plan.record.view');
    show();
    expect(await screen.findByText(t('p8.plan.empty'))).toBeInTheDocument();
  });

  it('empty: no generated period holding today', async () => {
    grant('plan.record.view');
    api.periodsList.mockResolvedValue([]);
    show();
    expect(await screen.findByText(t('p8.period.noneHere'))).toBeInTheDocument();
    expect(api.plansList).not.toHaveBeenCalled();
  });

  it('error: the plan list failed; retry asks again', async () => {
    grant('plan.record.view');
    api.plansList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.plansList, RETRY());
  });

  it('error: the periods failed; retry asks again', async () => {
    grant('plan.record.view');
    api.periodsList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.periodsList, RETRY());
  });

  it('change requests tab: loading, empty, error with retry', async () => {
    grant('plan.record.view');
    api.changeRequestsList.mockImplementation(never);
    const first = show('/org/beat-plans?tab=changes');
    await expectLoading(LOADING());
    first.unmount();

    api.changeRequestsList.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 25, hasMore: false });
    const second = show('/org/beat-plans?tab=changes');
    expect(await screen.findByText(t('p8.changes.empty'))).toBeInTheDocument();
    second.unmount();

    api.changeRequestsList.mockRejectedValue(serverError());
    show('/org/beat-plans?tab=changes');
    await expectErrorWithRetry(api.changeRequestsList, RETRY());
  });

  it('denied: without plan.record.view nothing is loaded', () => {
    grant('target.record.view');
    show();
    expectDenied();
    expect(api.plansList).not.toHaveBeenCalled();
  });
});

/* ---------------- My plans (employee portal me-beat) ---------------- */
describe('My plans', () => {
  const show = () => renderScreen(<MyPlansPage />, { path: '/me/beat-plan' });

  it('loading', async () => {
    grant('plan.record.view');
    api.plansList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
  });

  it('empty: asks for my own plans only and says there are none', async () => {
    grant('plan.record.view');
    show();
    expect(await screen.findByText(t('p8.plan.empty'))).toBeInTheDocument();
    expect(api.plansList).toHaveBeenCalledWith(expect.objectContaining({ ownerUserId: 'u1' }));
    expect(screen.queryByTestId('p8-plan-new')).toBeNull();
  });

  it('error with retry', async () => {
    grant('plan.record.view');
    api.plansList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.plansList, RETRY());
  });

  it('denied', () => {
    grant();
    show();
    expectDenied();
    expect(api.plansList).not.toHaveBeenCalled();
  });
});

/* ---------------- Plan builder ---------------- */
describe('Plan builder', () => {
  const show = () => renderScreen(<PlanBuilderPage />, { path: '/org/beat-plans/:planId', at: '/org/beat-plans/plan-1' });

  it('loading: before the plan arrives', async () => {
    grant('plan.record.view');
    show();
    await expectLoading(LOADING());
    expect(api.plansGet).toHaveBeenCalledWith('plan-1');
  });

  it('empty: a plan that is not there (404) says so with a way back', async () => {
    grant('plan.record.view');
    api.plansGet.mockRejectedValue(notFound());
    show();
    expect(await screen.findByRole('heading', { level: 1, name: t('p8.builder.notFound') })).toBeInTheDocument();
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('empty: a plan without items shows the empty day', async () => {
    grant('plan.record.view');
    api.plansGet.mockResolvedValue(emptyPlan());
    show();
    const day = await screen.findByTestId('p8-builder-day');
    expect(day).toHaveTextContent(t('p8.builder.dayEmpty'));
    expect(screen.queryByTestId('p8-builder-items')).toBeNull();
  });

  it('error with retry', async () => {
    grant('plan.record.view');
    api.plansGet.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.plansGet, RETRY());
  });

  it('error, then the retry succeeds and the builder opens', async () => {
    grant('plan.record.view');
    api.plansGet.mockRejectedValueOnce(serverError()).mockResolvedValue(emptyPlan());
    show();
    fireEvent.click(await screen.findByRole('button', { name: RETRY() }));
    expect(await screen.findByTestId('p8-builder-day')).toBeInTheDocument();
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('denied: without plan.record.view the plan is not asked for', () => {
    grant('plan.record.edit');
    show();
    expectDenied();
    expect(api.plansGet).not.toHaveBeenCalled();
  });
});

/* ---------------- Daily publish ---------------- */
describe('Daily publish', () => {
  const show = () => renderScreen(<DailyPublishPage />, { path: '/org/beat-plans/daily' });

  it('loading: the day period is on its way', async () => {
    grant('plan.record.view');
    api.periodsList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
  });

  it('loading: the day plans are on their way', async () => {
    grant('plan.record.view');
    api.plansList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
    await waitFor(() => expect(api.plansList).toHaveBeenCalledWith(expect.objectContaining({ kind: 'DAY' })));
  });

  it('empty: no day plans', async () => {
    grant('plan.record.view');
    show();
    expect(await screen.findByText(t('p8.daily.empty'))).toBeInTheDocument();
  });

  it('empty: no period for the day', async () => {
    grant('plan.record.view');
    api.periodsList.mockResolvedValue([]);
    show();
    expect(await screen.findByText(t('p8.daily.empty'))).toBeInTheDocument();
    expect(api.plansList).not.toHaveBeenCalled();
  });

  it('error: the day plans failed; retry asks again', async () => {
    grant('plan.record.view');
    api.plansList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.plansList, RETRY());
  });

  it('error: the day period failed; retry asks again', async () => {
    grant('plan.record.view');
    api.periodsList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.periodsList, RETRY());
  });

  it('denied', () => {
    grant('plan.record.publish');
    show();
    expectDenied();
    expect(api.periodsList).not.toHaveBeenCalled();
    expect(api.plansList).not.toHaveBeenCalled();
  });
});
