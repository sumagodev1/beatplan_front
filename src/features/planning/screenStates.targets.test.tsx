/**
 * P8-S6 screen states of the target screens: Targets (list + achievement tabs) and My targets each show loading,
 * empty, error (with retry) and permission-denied states.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { t } from '@/i18n';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { api, emptyAchievement, expectDenied, expectErrorWithRetry, expectLoading, grant, never, renderScreen, resetApis, serverError, stubBrowser } from './screenStates.helpers';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));

const { default: TargetsPage, MyTargetsPage } = await import('./Targets');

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

describe('Targets', () => {
  const show = (at = '/org/targets') => renderScreen(<TargetsPage />, { path: '/org/targets', at });

  it('loading: the periods are on their way', async () => {
    grant('target.record.view');
    api.periodsList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
    expect(api.targetsList).not.toHaveBeenCalled();
  });

  it('loading: the targets of the period are on their way', async () => {
    grant('target.record.view');
    api.targetsList.mockImplementation(never);
    show();
    await waitFor(() => expect(api.targetsList).toHaveBeenCalledWith(expect.objectContaining({ periodId: 'month-1' })));
    await expectLoading(LOADING());
  });

  it('empty: no target in the period', async () => {
    grant('target.record.view');
    show();
    expect(await screen.findByText(t('p8.targets.empty'))).toBeInTheDocument();
  });

  it('empty: no generated period holding today', async () => {
    grant('target.record.view');
    api.periodsList.mockResolvedValue([]);
    show();
    expect(await screen.findByText(t('p8.period.noneHere'))).toBeInTheDocument();
    expect(api.targetsList).not.toHaveBeenCalled();
  });

  it('error: the periods failed; retry asks again', async () => {
    grant('target.record.view');
    api.periodsList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.periodsList, RETRY());
  });

  it('error: the targets failed; retry asks again', async () => {
    grant('target.record.view');
    api.targetsList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.targetsList, RETRY());
  });

  it('achievement tab: loading, empty, error with retry', async () => {
    grant('target.record.view');
    api.targetsAchievement.mockImplementation(never);
    const first = show('/org/targets?tab=achievement');
    await waitFor(() => expect(api.targetsAchievement).toHaveBeenCalled());
    await expectLoading(LOADING());
    first.unmount();

    api.targetsAchievement.mockResolvedValue(emptyAchievement());
    const second = show('/org/targets?tab=achievement');
    expect(await screen.findByText(t('p8.targets.noAchievement'))).toBeInTheDocument();
    second.unmount();

    api.targetsAchievement.mockRejectedValue(serverError());
    show('/org/targets?tab=achievement');
    await expectErrorWithRetry(api.targetsAchievement, RETRY());
  });

  it('denied: without target.record.view nothing is loaded', () => {
    grant('plan.record.view');
    show();
    expectDenied();
    expect(api.periodsList).not.toHaveBeenCalled();
    expect(api.targetsList).not.toHaveBeenCalled();
  });
});

describe('My targets', () => {
  const show = () => renderScreen(<MyTargetsPage />, { path: '/me/targets' });

  it('loading', async () => {
    grant('target.record.view');
    api.targetsAchievement.mockImplementation(never);
    show();
    await expectLoading(LOADING());
    expect(api.targetsAchievement).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', periodKind: 'MONTH' }));
  });

  it('empty: no published share', async () => {
    grant('target.record.view');
    show();
    expect(await screen.findByText(t('p8.targets.noAchievement'))).toBeInTheDocument();
    expect(screen.queryByTestId('p8-my-targets')).toBeNull();
  });

  it('error with retry', async () => {
    grant('target.record.view');
    api.targetsAchievement.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.targetsAchievement, RETRY());
  });

  it('denied', () => {
    grant();
    show();
    expectDenied();
    expect(api.targetsAchievement).not.toHaveBeenCalled();
  });
});
