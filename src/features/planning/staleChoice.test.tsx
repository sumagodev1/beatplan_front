/**
 * Publishing the plans of a day cannot be taken back, and a shared-out target is seen by others: the button always acts
 * on the day and the period chosen now, never on the answer of the choice before (as M1 of the review of 0809a84).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router';
import { t } from '@/i18n';
import { addDays, orgDayOf } from '@/lib/time';

const m = vi.hoisted(() => ({ periods: vi.fn(), plans: vi.fn(), publish: vi.fn(), targets: vi.fn(), target: vi.fn(), allocate: vi.fn() }));
vi.mock('./api', async (o) => ({
  ...(await o<object>()),
  periodsApi: { list: m.periods },
  plansApi: { list: m.plans },
  dailyApi: { publish: m.publish },
  targetsApi: { list: m.targets, get: m.target, allocate: m.allocate },
}));
vi.mock('./ui', async (o) => ({ ...(await o<object>()), useP8: () => ({ planView: true, planPublish: true, targetView: true, targetAllocate: true }) }));
vi.mock('@/features/studio/hooks', async (o) => ({ ...(await o<object>()), useMaster: () => ({ options: [], data: [], loading: false, error: null, reload: () => undefined }) }));
vi.mock('@/features/orgcore/ui', async (o) => ({ ...(await o<object>()), TerritorySelect: () => null }));
import DailyPublishPage from './DailyPublish';
import TargetsPage from './Targets';

const pageOf = (rows: object[]) => ({ rows, total: rows.length, page: 1, pageSize: 50, hasMore: false });
const never = () => new Promise(() => undefined);
const held = () => {
  let come: (v: unknown) => void = () => undefined;
  const answer = new Promise((r) => (come = r));
  return { answer, come: (v: unknown) => act(async () => come(v)) };
};
const today = orgDayOf();
const tomorrow = addDays(today, 1);

beforeEach(() => {
  vi.resetAllMocks();
});

describe('publishing the plans of a day', () => {
  const plan = (id: string, owner: string) => ({ id, ownerName: owner, title: owner, status: 'DRAFT', statusLabels: { en: 'Draft' }, statusCategory: 'OPEN', itemCount: 2, visitCount: 0, publishedAt: null, pendingApproval: false, parentPlanId: null });
  const show = async () => {
    m.periods.mockImplementation(async (q: { containing: string }) => [{ id: `day-${q.containing}` }]);
    m.plans.mockImplementation(async (q: { periodId: string }) => pageOf(q.periodId === `day-${today}` ? [plan('p1', 'Asha')] : [plan('p2', 'Ravi')]));
    m.publish.mockResolvedValue({ plans: 1, visits: 2, planIds: ['p2'] });
    render(
      <MemoryRouter initialEntries={['/org/beat-plans/daily']}>
        <DailyPublishPage />
      </MemoryRouter>,
    );
    await screen.findByText('Asha');
    fireEvent.click(screen.getByLabelText(t('table.selectRow')));
    expect(screen.getByTestId('p8-daily-publish')).toBeEnabled();
  };
  const chooseTomorrow = () => {
    const box = screen.getByTestId('p8-daily-date');
    const input = box.matches('input') ? box : box.querySelector('input')!;
    fireEvent.change(input, { target: { value: tomorrow } });
    fireEvent.blur(input);
  };

  it('another day loads: nothing of the day before, no button, and its picked plans are not picked any more', async () => {
    await show();
    const plans = held();
    m.plans.mockImplementation(() => plans.answer);
    chooseTomorrow();
    await waitFor(() => expect(m.plans).toHaveBeenLastCalledWith(expect.objectContaining({ periodId: `day-${tomorrow}` })));
    expect(screen.queryByText('Asha')).toBeNull();
    expect(screen.getByTestId('p8-daily-publish')).toBeDisabled();
    expect(screen.getByTestId('p8-daily-publish-all')).toBeDisabled();

    await plans.come(pageOf([plan('p1', 'Asha'), plan('p2', 'Ravi')]));
    await screen.findByText('Ravi');
    // The same plan id in the new list would show a pick that stayed.
    for (const box of screen.getAllByLabelText(t('table.selectRow'))) expect(box).not.toBeChecked();
    expect(screen.getByTestId('p8-daily-publish')).toBeDisabled();
    fireEvent.click(within(screen.getByText('Ravi').closest('tr')!).getByLabelText(t('table.selectRow')));
    fireEvent.click(screen.getByTestId('p8-daily-publish'));
    fireEvent.click(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(m.publish.mock.calls.map((c) => c[0])).toEqual([{ date: tomorrow, planIds: ['p2'] }]));
  });

  it('the period of the other day is on its way or fails: no button', async () => {
    await show();
    m.periods.mockImplementation(never);
    chooseTomorrow();
    await waitFor(() => expect(m.periods).toHaveBeenLastCalledWith(expect.objectContaining({ containing: tomorrow })));
    expect(screen.queryByText('Asha')).toBeNull();
    expect(screen.getByTestId('p8-daily-publish')).toBeDisabled();
    expect(screen.getByTestId('p8-daily-publish-all')).toBeDisabled();
  });
});

describe('sharing out a target', () => {
  const month = (id: string, start: string) => ({ id, kind: 'MONTH', startDate: start, endDate: addDays(start, 27), parentId: null, status: 'OPEN', label: id, version: 1 });
  const [A, B] = [month('A', addDays(today, -5)), month('B', addDays(today, 40))];
  const type = { code: 'sales', labels: { en: 'Sales' }, unit: 'COUNT', aggregation: 'SUM', kpiKey: null };
  const row = (id: string, node: string) => ({
    id, periodId: 'x', periodKind: 'MONTH', nodeId: `n-${id}`, nodeName: node, typeCode: 'sales', type, value: 100, allocated: 0, remaining: 100, status: 'DRAFT',
    statusLabels: { en: 'Draft' }, statusCategory: 'OPEN', viewerScope: 'TARGET', actions: [], notes: null, approvalRequestId: null, publishedAt: null, version: 1,
  });
  const detail = (id: string, node: string, child: string) => ({
    ...row(id, node), periodStart: A.startDate, periodEnd: A.endDate, allocations: [], myShare: null,
    achievement: { typeCode: 'sales', type, target: 100, planned: null, actual: null, gap: null, achievementPct: null },
    allocatable: [{ kind: 'NODE', nodeId: `c-${id}`, userId: null, name: child, levelKey: null, allocationId: null, value: null }],
  });

  it('another month loads: the target of the month before cannot be shared out; then the new one is', async () => {
    m.periods.mockResolvedValue([A, B]);
    m.targets.mockImplementation(async () => pageOf([row('tA', 'North')]));
    m.target.mockImplementation(async (id: string) => (id === 'tA' ? detail('tA', 'North', 'Pune') : detail('tB', 'South', 'Goa')));
    m.allocate.mockResolvedValue({});
    render(
      // Its guard for unsaved shares needs a data router.
      <RouterProvider router={createMemoryRouter([{ path: '/org/targets', element: <TargetsPage /> }], { initialEntries: ['/org/targets?period=A'] })} />,
    );
    fireEvent.change(await screen.findByLabelText(t('p8.targets.allocateOf', { name: 'Pune' })), { target: { value: '60' } });

    const list = held();
    m.targets.mockImplementation(() => list.answer);
    const box = screen.getByTestId('p8-targets-period');
    fireEvent.change(box.matches('select') ? box : box.querySelector('select')!, { target: { value: 'B' } });
    // The shares typed for the month before are not saved: the page asks first.
    fireEvent.click(await screen.findByTestId('unsaved-leave'));
    await waitFor(() => expect(m.targets).toHaveBeenLastCalledWith(expect.objectContaining({ periodId: 'B' })));
    expect(screen.queryByTestId('p8-target-list')).toBeNull();
    expect(screen.queryByTestId('p8-target-save')).toBeNull();
    expect(screen.queryByTestId('p8-target-focus')).toBeNull();

    await list.come(pageOf([row('tB', 'South')]));
    const goa = await screen.findByLabelText(t('p8.targets.allocateOf', { name: 'Goa' }));
    expect(goa).toHaveValue(null);
    fireEvent.change(goa, { target: { value: '40' } });
    fireEvent.click(screen.getByTestId('p8-target-save'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: t('p8.targets.saveSplit') }));
    await waitFor(() => expect(m.allocate).toHaveBeenCalledTimes(1));
    expect(m.allocate.mock.calls[0]!.slice(0, 2)).toEqual(['tB', { version: 1, parentAllocationId: null, allocations: [{ nodeId: 'c-tB', value: 40 }], reason: undefined }]);
  });
});
