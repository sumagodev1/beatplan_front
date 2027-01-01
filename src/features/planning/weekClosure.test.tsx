/**
 * Closing a week cannot be taken back (review M1 of 0809a84): the button and the dialog always belong to the week
 * chosen now, a week closed by somebody else is loaded again, and a lost answer says what is known.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ApiError } from '@/api';
import { t } from '@/i18n';
import { addDays, orgDayOf } from '@/lib/time';
import { platformErrorView } from '@/features/platform/errors';

const m = vi.hoisted(() => ({ list: vi.fn(), summary: vi.fn(), close: vi.fn(), closures: vi.fn(), node: null as null | ((id: string, name: string) => void) }));
vi.mock('./api', async (o) => ({ ...(await o<object>()), periodsApi: { list: m.list }, closureApi: { summary: m.summary, close: m.close, list: m.closures } }));
vi.mock('./ui', async (o) => ({ ...(await o<object>()), useP8: () => ({ planView: true, periodClose: true, exceptionView: true }) }));
vi.mock('@/features/orgcore/ui', async (o) => ({
  ...(await o<object>()),
  TerritorySelect: ({ onChange }: { onChange: (id: string, name: string) => void }) => {
    m.node = onChange;
    return null;
  },
}));
import WeekClosurePage from './WeekClosure';

const today = orgDayOf();
const week = (id: string, ago: number) => ({ id, kind: 'WEEK', startDate: addDays(today, -ago - 6), endDate: addDays(today, -ago), parentId: null, status: 'OPEN', label: id, version: 1 });
const [A, B] = [week('A', 8), week('B', 1)];
const fig = { employees: 1, planned: 10, plannedToDate: 10, completed: 5, missed: 1, pending: 1, carriedForward: 0, rescheduled: 0, reassigned: 0, unplanned: 0, sales: 0, collection: 0 };
const sum = (w: typeof A, over: object = {}) => ({
  periodId: w.id,
  periodStart: w.startDate,
  periodEnd: w.endDate,
  periodLabel: w.id,
  frozen: false,
  closure: null,
  totals: fig,
  nodes: [],
  employees: [{ ...fig, userId: 'u', userName: 'Asha' }],
  total: 1,
  page: 1,
  pageSize: 25,
  ...over,
});
const closed = {
  frozen: true,
  closure: { id: 'c', periodId: 'A', status: 'DONE', startedAt: '2026-12-20T10:00:00Z', finishedAt: '2026-12-20T10:00:00Z', pendingFlagged: 0, carriedForward: 0, plansCompleted: 0, timings: {}, totals: {}, employees: 1 },
};
const show = async () => {
  render(
    <MemoryRouter initialEntries={['/org/week-closure?period=A']}>
      <WeekClosurePage />
    </MemoryRouter>,
  );
  await screen.findByTestId('p8-close-week');
};
const choose = (id: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value: id } });
const conflict = (reason: string) => new ApiError({ code: 'CONFLICT', status: 409, message: 'x', details: { reason } });
const never = () => new Promise(() => undefined);

beforeEach(() => {
  vi.resetAllMocks();
  m.list.mockResolvedValue([A, B]);
  m.summary.mockImplementation(async (q: { periodId: string }) => sum(q.periodId === 'A' ? A : B));
  m.close.mockResolvedValue({ pendingFlagged: 0, carriedForward: 0, plansCompleted: 0 });
});

describe('the button belongs to the week chosen now', () => {
  it('says before closing where the open work goes: a day that is past or off, and work that stays (server: carryForwardBulk)', async () => {
    await show();
    fireEvent.click(screen.getByTestId('p8-close-week'));
    const line = (await screen.findByText(/Open missed \(1\) and pending \(1\) work/)).textContent!;
    expect(line).toContain('same weekday of the week after');
    expect(line).toContain('If that day is past or a day off, it moves to the next working day, today at the earliest.');
    expect(line).toMatch(/Work of inactive people or customers, and work that waits for an approval, stays open\.$/);
  });

  it('another week is chosen and loads: no figures and no button of the week before, then its own', async () => {
    await show();
    let come: () => void = () => undefined;
    m.summary.mockImplementation(() => new Promise((r) => (come = () => r(sum(B)))));
    choose('B');
    expect(screen.queryByTestId('p8-close-week')).toBeNull();
    expect(screen.queryByTestId('p8-close-table')).toBeNull();
    await act(async () => come());
    fireEvent.click(screen.getByTestId('p8-close-week'));
    fireEvent.click(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(m.close.mock.calls.map((c) => c[0])).toEqual([{ periodId: 'B' }]));
  });

  it('the other week cannot be loaded: the error, no button', async () => {
    await show();
    m.summary.mockRejectedValue(new ApiError({ code: 'INTERNAL_ERROR', status: 500, message: 'x' }));
    choose('B');
    await screen.findByTestId('error-state');
    expect(screen.queryByTestId('p8-close-week')).toBeNull();
    expect(screen.queryByTestId('p8-close-table')).toBeNull();
  });

  it('another level is chosen and loads: no button with the figures of the level before', async () => {
    await show();
    m.summary.mockImplementation(never);
    act(() => m.node!('n1', 'North'));
    expect(screen.queryByTestId('p8-close-week')).toBeNull();
    expect(m.summary).toHaveBeenLastCalledWith(expect.objectContaining({ periodId: 'A', nodeId: 'n1' }));
  });

  it('the next page of the people: the list and the keyboard focus stay until it is here', async () => {
    m.summary.mockResolvedValue(sum(A, { total: 60, hasMore: true }));
    await show();
    const next = screen.getByRole('button', { name: t('p.pager.next') });
    next.focus();
    m.summary.mockImplementation(never);
    fireEvent.click(next);
    await waitFor(() => expect(m.summary).toHaveBeenLastCalledWith(expect.objectContaining({ periodId: 'A', page: 2 })));
    expect(document.activeElement).toBe(next);
    expect(screen.getByTestId('p8-close-week')).toBeInTheDocument();
  });

  it('an answer for another week than asked is never shown', async () => {
    m.summary.mockResolvedValue(sum(B));
    render(
      <MemoryRouter initialEntries={['/org/week-closure?period=A']}>
        <WeekClosurePage />
      </MemoryRouter>,
    );
    await waitFor(() => expect(m.summary).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByTestId('p8-close-week')).toBeNull();
  });

  it('the open dialog keeps its week while the page changes behind it', async () => {
    await show();
    fireEvent.click(screen.getByTestId('p8-close-week'));
    const before = screen.getByRole('dialog').textContent;
    choose('B');
    await waitFor(() => expect(m.summary).toHaveBeenLastCalledWith(expect.objectContaining({ periodId: 'B' })));
    await act(async () => undefined);
    expect(screen.getByRole('dialog').textContent).toBe(before);
    fireEvent.click(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(m.close.mock.calls.map((c) => c[0])).toEqual([{ periodId: 'A' }]));
  });
});

describe('somebody else, or a lost answer', () => {
  it('already closed: said, loaded again, and the dialog cannot be sent again', async () => {
    m.close.mockRejectedValue(conflict('ALREADY_CLOSED'));
    await show();
    m.summary.mockResolvedValue(sum(A, closed));
    fireEvent.click(screen.getByTestId('p8-close-week'));
    fireEvent.click(await screen.findByTestId('action-confirm'));
    expect(await screen.findByText(/already closed/)).toBeTruthy();
    await screen.findByTestId('p8-close-frozen');
    expect(screen.getByTestId('action-confirm')).toBeDisabled();
    expect(screen.queryByTestId('p8-close-week')).toBeNull();
  });

  it('being closed right now: its own words, loaded again', async () => {
    expect(platformErrorView(conflict('IN_PROGRESS')).message).toMatch(/closing this week right now/);
    m.close.mockRejectedValue(conflict('IN_PROGRESS'));
    await show();
    const n = m.summary.mock.calls.length;
    fireEvent.click(screen.getByTestId('p8-close-week'));
    fireEvent.click(await screen.findByTestId('action-confirm'));
    await waitFor(() => expect(m.summary.mock.calls.length).toBeGreaterThan(n));
  });

  it('no answer in time: it may have worked, the page loads again, the second try has the same key', async () => {
    m.close.mockRejectedValue(new ApiError({ code: 'TIMEOUT', message: 'x' }));
    await show();
    const n = m.summary.mock.calls.length;
    fireEvent.click(screen.getByTestId('p8-close-week'));
    fireEvent.click(await screen.findByTestId('action-confirm'));
    expect(await screen.findByTestId('p8-close-unclear')).toHaveTextContent(/may be closed already/);
    expect(screen.queryByTestId('action-error')).toBeNull();
    await waitFor(() => expect(m.summary.mock.calls.length).toBeGreaterThan(n));
    m.summary.mockResolvedValue(sum(A, closed));
    fireEvent.click(screen.getByTestId('action-confirm'));
    await waitFor(() => expect(screen.getByTestId('p8-close-unclear')).toHaveTextContent('No answer came in time, but the week is closed.'));
    expect(m.close.mock.calls[1]![1]).toBe(m.close.mock.calls[0]![1]);
    expect(screen.getByTestId('action-confirm')).toBeDisabled();
  });
});

it('a closed week never says how much was due so far', async () => {
  m.summary.mockResolvedValue(sum(A, { ...closed, totals: { ...fig, plannedToDate: 8 } }));
  render(
    <MemoryRouter initialEntries={['/org/week-closure?period=A']}>
      <WeekClosurePage />
    </MemoryRouter>,
  );
  await screen.findByTestId('p8-close-frozen');
  expect(screen.queryByTestId('week-planned-to-date')).toBeNull();
});
