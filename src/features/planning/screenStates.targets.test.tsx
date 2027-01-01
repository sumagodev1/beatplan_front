/**
 * P8-S6 screen states of the target screens: Targets (list + achievement tabs) and My targets each show loading,
 * empty, error (with retry) and permission-denied states.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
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
const { moneyFormatter } = await import('./ui');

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

  it('a notice about a week: loading until the weeks are known, an error with retry when they fail, never “no period”', async () => {
    grant('target.record.view');
    const months = await api.periodsList({ kind: 'MONTH' } as never);
    api.periodsList.mockImplementation((q: { kind?: string }) => (q?.kind === 'WEEK' ? never() : Promise.resolve(months)));
    const first = show('/org/targets?tab=achievement&period=week-9');
    await waitFor(() => expect(api.periodsList).toHaveBeenCalledWith(expect.objectContaining({ kind: 'WEEK' })));
    await expectLoading(LOADING());
    expect(screen.queryByText(t('p8.period.noneHere'))).toBeNull();
    first.unmount();
    api.periodsList.mockImplementation((q: { kind?: string }) => (q?.kind === 'WEEK' ? Promise.reject(serverError()) : Promise.resolve(months)));
    show('/org/targets?tab=achievement&period=week-9');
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
    expect(screen.queryByRole('table')).toBeNull();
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
  it('a planned figure that is not known shows "—" and why, never empty or 0 (P11-B98)', async () => {
    grant('target.record.view');
    const type = (code: string) => ({ code, labels: { en: code }, unit: 'COUNT', aggregation: 'SUM', kpiKey: null });
    api.targetsAchievement.mockResolvedValue({
      ...emptyAchievement('WEEK'),
      items: [
        { typeCode: 'ORDERS', type: type('ORDERS'), target: 40, planned: null, plannedReason: 'NO_BASE', actual: 12, gap: 28, achievementPct: 30 },
        { typeCode: 'CALLS', type: type('CALLS'), target: 10, planned: null, actual: 2, gap: 8, achievementPct: 20 },
        { typeCode: 'NEW', type: type('NEW'), target: 5, planned: null, plannedReason: 'LATER_REASON', actual: 1, gap: 4, achievementPct: 20 },
      ],
    });
    show();
    const why = await screen.findAllByTestId('planned-not-known');
    expect(why.map((x) => x.textContent)).toEqual([`—${t('p11.target.plannedReason.NO_BASE')}`, `—${t('p11.target.plannedReason.other')}`]);
  });

  it('an empty achievement says why: NOT_OPEN "you can\'t see the figures of this target", SCOPE "only people you can\'t see" (§3.3, P11-C81)', async () => {
    grant('target.record.view');
    const type = (code: string) => ({ code, labels: { en: code }, unit: 'COUNT', aggregation: 'SUM', kpiKey: null });
    const row = (code: string, over: Record<string, unknown>) => ({ typeCode: code, type: type(code), target: 10, planned: 5, actual: null, gap: null, achievementPct: null, ...over });
    api.targetsAchievement.mockResolvedValue({
      ...emptyAchievement(),
      items: [
        row('A', { reason: 'NOT_OPEN' }),
        row('B', { reason: 'SCOPE', target: null }),
        row('C', { reason: 'PARTIAL', actual: 3 }),
        row('D', { reason: 'BUILDING' }),
        row('E', { actual: 4, gap: 6, achievementPct: 40 }),
      ],
    });
    show();
    const why = await screen.findAllByTestId('achievement-not-known');
    expect(why.map((x) => x.textContent)).toEqual([`—${t('p11.target.notOpen')}`, `—${t('insights.hiddenOnly')}`, `—${t('insights.targetPartial')}`, `—${t('insights.buildingValue')}`]);
  });

  it('km and minutes in words; an actual below its target is never rounded up to it (P11-B191)', async () => {
    grant('target.record.view');
    const type = (code: string, unit: string) => ({ code, labels: { en: code }, unit, aggregation: 'SUM', kpiKey: null });
    const row = (code: string, unit: string, target: number, actual: number, gap: number, achievementPct: number) => ({ typeCode: code, type: type(code, unit), target, planned: null, actual, gap, achievementPct });
    api.targetsAchievement.mockResolvedValue({
      ...emptyAchievement(),
      items: [
        row('KM', 'DISTANCE', 120, 119.996, 0.004, 99.996),
        row('MIN', 'DURATION', 480, 455.5, 24.5, 94.9),
        row('PCT', 'PERCENT', 100, 99.996, 0.004, 99.996),
        row('MONEY', 'CURRENCY', 1000, 999.6, 0.4, 99.96),
        row('DONE', 'DISTANCE', 120, 120.006, -0.006, 100.005),
      ],
    });
    show();
    await screen.findByText('119.99 km');
    const cells = (code: string) => within(screen.getByText(code).closest('tr')!).getAllByRole('cell').map((c) => c.textContent);
    expect(cells('KM')).toEqual(expect.arrayContaining(['120 km', '119.99 km', '0.01 km', '99.99%']));
    expect(cells('MIN')).toEqual(expect.arrayContaining(['480 min', '455.5 min', '24.5 min']));
    expect(cells('PCT')).toEqual(expect.arrayContaining(['100%', '99.99%', '0.01%']));
    // no currency known here: the plain number
    expect(cells('MONEY')).toEqual(expect.arrayContaining(['1,000', '999.6', '0.4']));
    // money is written without decimals: a missed amount is cut, never "₹1,000"
    expect(moneyFormatter('en-IN', 'INR', 'down').format(999.6)).toBe('₹999');
    expect(moneyFormatter('en-IN', 'INR', 'up').format(0.4)).toBe('₹1');
    expect(moneyFormatter('en-IN', 'INR').format(999.6)).toBe('₹1,000');
    // reached: rounded as always
    expect(cells('DONE')).toEqual(expect.arrayContaining(['120.01 km', '100.01%']));
  });
});
