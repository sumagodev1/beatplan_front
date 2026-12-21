/**
 * P8-S6 screen states of the follow-up screens: Exceptions, Replanning (list + event), Issues (list + thread) and
 * Week closure (summary + closed weeks) each show loading, empty, error (with retry) and permission-denied states.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { t } from '@/i18n';
import { invalidateStudio } from '@/features/studio/hooks';
import { useSession } from '@/store/session';
import { api, expectDenied, expectErrorWithRetry, expectLoading, grant, never, notFound, renderScreen, resetApis, serverError, stubBrowser } from './screenStates.helpers';

vi.mock('@/hooks', async (orig) => (await import('./screenStates.helpers')).mockHooks(await orig()));
vi.mock('@/features/planning/api', async (orig) => (await import('./screenStates.helpers')).mockPlanningApi(await orig()));
vi.mock('@/features/planning/adapters', async (orig) => (await import('./screenStates.helpers')).mockAdapters(await orig()));
vi.mock('@/features/studio/api', async (orig) => (await import('./screenStates.helpers')).mockStudioApi(await orig()));
vi.mock('@/features/hierarchy/api', async (orig) => (await import('./screenStates.helpers')).mockHierarchyApi(await orig()));
vi.mock('@/features/platform/api', async (orig) => (await import('./screenStates.helpers')).mockPlatformApi(await orig()));
vi.mock('@/features/orgcore/api', async (orig) => (await import('./screenStates.helpers')).mockOrgcoreApi(await orig()));

const { default: ExceptionsPage } = await import('./Exceptions');
const { ReplanningListPage, ReplanningEventPage } = await import('./Replanning');
const { IssuesPage, IssuePage } = await import('./Issues');
const { default: WeekClosurePage } = await import('./WeekClosure');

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

/* ---------------- Exceptions ---------------- */
describe('Exceptions', () => {
  const show = () => renderScreen(<ExceptionsPage />, { path: '/org/exceptions' });

  it('loading', async () => {
    grant('exception.record.view');
    api.exceptionsList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
    expect(api.exceptionsList).toHaveBeenCalledWith(expect.objectContaining({ status: 'OPEN' }));
  });

  it('empty: nothing open', async () => {
    grant('exception.record.view');
    show();
    expect(await screen.findByText(t('p8.exc.empty'))).toBeInTheDocument();
  });

  it('error with retry', async () => {
    grant('exception.record.view');
    api.exceptionsList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.exceptionsList, RETRY());
  });

  it('denied: without exception.record.view neither the list nor the counts are asked for', () => {
    grant('plan.record.view');
    show();
    expectDenied();
    expect(api.exceptionsList).not.toHaveBeenCalled();
    expect(api.openExceptionCounts).not.toHaveBeenCalled();
  });
});

/* ---------------- Replanning ---------------- */
describe('Replanning list', () => {
  const show = () => renderScreen(<ReplanningListPage />, { path: '/org/exceptions/replanning' });

  it('loading', async () => {
    grant('replan.record.manage');
    api.replanList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
  });

  it('empty: no absence event', async () => {
    grant('replan.record.manage');
    show();
    expect(await screen.findByText(t('p8.replan.empty'))).toBeInTheDocument();
  });

  it('error with retry', async () => {
    grant('exception.record.view');
    api.replanList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.replanList, RETRY());
  });

  it('denied', () => {
    grant('plan.record.view');
    show();
    expectDenied();
    expect(api.replanList).not.toHaveBeenCalled();
  });
});

describe('Replanning event', () => {
  const show = () => renderScreen(<ReplanningEventPage />, { path: '/org/exceptions/replanning/:eventId', at: '/org/exceptions/replanning/ev-1' });

  it('loading', async () => {
    grant('replan.record.manage');
    show();
    await expectLoading(LOADING());
    expect(api.replanGet).toHaveBeenCalledWith('ev-1');
  });

  it('empty: an event that is not there (404) says so', async () => {
    grant('replan.record.manage');
    api.replanGet.mockRejectedValue(notFound());
    show();
    expect(await screen.findByRole('heading', { level: 1, name: t('p8.replan.notFound') })).toBeInTheDocument();
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('error with retry', async () => {
    grant('replan.record.manage');
    api.replanGet.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.replanGet, RETRY());
  });

  it('denied', () => {
    grant('issue.record.view');
    show();
    expectDenied();
    expect(api.replanGet).not.toHaveBeenCalled();
  });
});

/* ---------------- Issues ---------------- */
describe('Issues list', () => {
  const show = () => renderScreen(<IssuesPage />, { path: '/org/issues' });

  it('loading', async () => {
    grant('issue.record.view');
    api.issuesList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
    expect(api.issuesList).toHaveBeenCalledWith(expect.objectContaining({ mine: 'owned', open: true }));
  });

  it('empty', async () => {
    grant('issue.record.view');
    show();
    expect(await screen.findByText(t('p8.issue.empty'))).toBeInTheDocument();
  });

  it('error with retry', async () => {
    grant('issue.record.create');
    api.issuesList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.issuesList, RETRY());
  });

  it('denied: neither issue.record.view nor issue.record.create', () => {
    grant('issue.record.respond');
    show();
    expectDenied();
    expect(api.issuesList).not.toHaveBeenCalled();
  });
});

describe('Issue thread', () => {
  const show = () => renderScreen(<IssuePage />, { path: '/org/issues/:issueId', at: '/org/issues/is-1' });

  it('loading', async () => {
    grant('issue.record.view');
    show();
    await expectLoading(LOADING());
    expect(api.issuesGet).toHaveBeenCalledWith('is-1');
  });

  it('empty: an issue that is not there (404) says so', async () => {
    grant('issue.record.view');
    api.issuesGet.mockRejectedValue(notFound());
    show();
    expect(await screen.findByRole('heading', { level: 1, name: t('p8.issue.notFound') })).toBeInTheDocument();
    expect(screen.queryByTestId('error-state')).toBeNull();
  });

  it('error with retry', async () => {
    grant('issue.record.view');
    api.issuesGet.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.issuesGet, RETRY());
  });

  it('denied', () => {
    grant('plan.record.view');
    show();
    expectDenied();
    expect(api.issuesGet).not.toHaveBeenCalled();
  });
});

/* ---------------- Week closure ---------------- */
describe('Week closure', () => {
  const show = (at = '/org/week-closure') => renderScreen(<WeekClosurePage />, { path: '/org/week-closure', at });

  it('loading: the weeks are on their way', async () => {
    grant('plan.record.view');
    api.periodsList.mockImplementation(never);
    show();
    await expectLoading(LOADING());
    expect(api.closureSummary).not.toHaveBeenCalled();
  });

  it('loading: the week summary is on its way', async () => {
    grant('period.record.close');
    api.closureSummary.mockImplementation(never);
    show();
    await waitFor(() => expect(api.closureSummary).toHaveBeenCalledWith(expect.objectContaining({ periodId: 'week-1' })));
    await expectLoading(LOADING());
  });

  it('empty: no figures for the week', async () => {
    grant('plan.record.view');
    show();
    expect(await screen.findByText(t('p8.close.empty'))).toBeInTheDocument();
  });

  it('empty: no closed week yet (closed tab)', async () => {
    grant('plan.record.view');
    show('/org/week-closure?tab=closed');
    expect(await screen.findByText(t('p8.close.noneClosed'))).toBeInTheDocument();
  });

  it('error: the weeks failed; retry asks again', async () => {
    grant('plan.record.view');
    api.periodsList.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.periodsList, RETRY());
  });

  it('error: the summary failed; retry asks again', async () => {
    grant('plan.record.view');
    api.closureSummary.mockRejectedValue(serverError());
    show();
    await expectErrorWithRetry(api.closureSummary, RETRY());
  });

  it('error: the closed weeks failed; retry asks again', async () => {
    grant('plan.record.view');
    api.closureList.mockRejectedValue(serverError());
    show('/org/week-closure?tab=closed');
    await expectErrorWithRetry(api.closureList, RETRY());
  });

  it('loading: the closed weeks are on their way', async () => {
    grant('plan.record.view');
    api.closureList.mockImplementation(never);
    show('/org/week-closure?tab=closed');
    await expectLoading(LOADING());
  });

  it('denied: none of plan.record.view, period.record.close, exception.record.view', () => {
    grant('target.record.view');
    show();
    expectDenied();
    expect(api.periodsList).not.toHaveBeenCalled();
    expect(api.closureSummary).not.toHaveBeenCalled();
  });
});
