/**
 * Review of 1dfd6cb: a manager without a figures key never sees their own figures under the team heading; a ranking says
 * who it leaves out; a breakdown pages through the server's pages and starts on page 1 for a new question; a trend over
 * half a year goes by month with a fitting title; the period picker keeps the server's limits.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PeopleBreakdown } from './PeopleBreakdown';
import { Ranking } from './Ranking';
import { VisitTrend } from './VisitTrend';
import { PeriodPicker } from '../PeriodPicker';
import type { KpiBreakdown, KpiBreakdownRequest, KpiValues, KpiValuesRequest } from '../types';

const perms = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/hooks', async (orig) => ({
  ...(await orig<object>()),
  usePerms: () => ({ has: (k: string) => perms.held.has(k), any: (...k: string[]) => k.some((x) => perms.held.has(x)), all: (...k: string[]) => k.every((x) => perms.held.has(x)) }),
}));

const head = {
  subject: { kind: 'ORG' },
  period: { from: '2027-01-04', to: '2027-01-10', kind: 'WEEK', running: false, closed: false },
  currency: 'INR',
  generatedAt: '2027-01-12T00:00:00Z',
  asOf: '2027-01-12T00:00:00Z',
  omitted: [],
};
const val = (value: string, extra = {}) => ({ code: 'a', label: 'A', unit: 'COUNT', direction: 'UP', value, definitionVersion: 1, ...extra });
const answer = (page: number, rows: number, total: number, extra = {}) =>
  ({
    ...head,
    ...extra,
    columns: [{ code: 'a', label: 'A', unit: 'COUNT', direction: 'UP' }],
    rows: Array.from({ length: rows }, (_, i) => ({ key: { kind: 'USER', id: `u${page}-${i}`, code: null, name: `P${page}-${i}` }, values: [val('1')] })),
    totals: [val(`${total}`)],
    pagination: { page, pageSize: 100, total },
  }) as unknown as KpiBreakdown;

afterEach(() => {
  cleanup();
  perms.held.clear();
});

describe('team dashboard', () => {
  it('portal access without dashboard.team.view or dashboard.org.view: "Team dashboard not available", no figures asked', async () => {
    perms.held = new Set(['portal.manager.access']);
    const { default: ManagerDashboard } = await import('@/portals/manager/Dashboard');
    render(
      <MemoryRouter initialEntries={['/mgr']}>
        <ManagerDashboard />
      </MemoryRouter>,
    );
    expect(screen.getByText('Team dashboard not available')).toBeInTheDocument();
    expect(screen.queryByTestId('board')).toBeNull();
    expect(screen.queryByTestId('board-choice')).toBeNull();
  });
});

describe('PeopleBreakdown paging', () => {
  it('130 people: "1–100 of 130", the next page asked, back to page 1 when the search changes', async () => {
    const f = vi.fn(async (r: KpiBreakdownRequest) => answer(r.page ?? 1, (r.page ?? 1) === 1 ? 100 : 30, 130));
    const { rerender } = render(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" fetchBreakdown={f} />);
    expect(await screen.findAllByTestId('pb-row')).toHaveLength(100);
    expect(screen.getByText('1–100 of 130')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(screen.getAllByTestId('pb-row')).toHaveLength(30));
    expect(f).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    rerender(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" q="P" fetchBreakdown={f} />);
    await waitFor(() => expect(f).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, q: 'P' })));
  });

  it('while the next page loads, the rows and the pager stay (the focus stays on the pager)', async () => {
    let release: (() => void) | null = null;
    const f = vi.fn(async (r: KpiBreakdownRequest) => {
      if ((r.page ?? 1) > 1) await new Promise<void>((done) => (release = done));
      return answer(r.page ?? 1, (r.page ?? 1) === 1 ? 100 : 30, 130);
    });
    render(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" fetchBreakdown={f} />);
    await screen.findAllByTestId('pb-row');
    const next = screen.getByRole('button', { name: /next/i });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    expect(screen.getAllByTestId('pb-row')).toHaveLength(100);
    expect(document.activeElement).toBe(next);
    release!();
    await waitFor(() => expect(screen.getAllByTestId('pb-row')).toHaveLength(30));
  });

  it('Performance has no figure above the table, so its sentence names none', async () => {
    render(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" figureAbove={false} fetchBreakdown={async () => answer(1, 2, 2)} />);
    expect(await screen.findByTestId('pb-outside')).toHaveTextContent('The total adds the rows that match; work outside these rows is not in it.');
    expect(screen.getByTestId('pb-outside')).not.toHaveTextContent('figure above');
  });
});

describe('Ranking', () => {
  it('people left out of the list are said below it; a GPS value that leaves people out says so beside it', async () => {
    const a = answer(1, 2, 2, { hiddenPeople: true });
    a.rows[0]!.values[0] = val('5', { hiddenPeople: true }) as never;
    render(<Ranking code="a" period={{ preset: 'THIS_WEEK' }} length={5} title="R" testId="rk" fetchBreakdown={async () => a} />);
    expect(await screen.findByTestId('rk-hidden')).toHaveTextContent('The team’s figure includes work of people you can’t see here');
    expect(screen.getByTestId('rk-gps-0')).toHaveTextContent('Without people you can’t see here');
    expect(screen.queryByTestId('rk-gps-1')).toBeNull();
  });
});

describe('VisitTrend steps', () => {
  const run = async (period: { from: string; to: string }) => {
    const f = vi.fn(
      async (r: KpiValuesRequest) => ({ ...head, items: [{ ...val('3'), trend: [{ from: '2027-01-01', to: r.bucket === 'DAY' ? '2027-01-01' : '2027-01-03', value: '3' }] }] }) as unknown as KpiValues,
    );
    render(<VisitTrend codes={['a']} period={period} oneDay={false} title={(b) => `per ${b}`} testId="vt" fetchValues={f} />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    return f.mock.calls[0]![0].bucket;
  };
  it('92 days by day, 120 by week, 300 by month; the title follows the step', async () => {
    expect(await run({ from: '2027-01-01', to: '2027-04-02' })).toBe('DAY');
    cleanup();
    expect(await run({ from: '2027-01-01', to: '2027-04-30' })).toBe('WEEK');
    expect(await screen.findByText('per WEEK')).toBeInTheDocument();
    cleanup();
    expect(await run({ from: '2027-01-01', to: '2027-10-27' })).toBe('MONTH');
  });
  it('more than a year: nothing asked, the card says why', async () => {
    const f = vi.fn();
    render(<VisitTrend codes={['a']} period={{ from: '2026-01-01', to: '2027-04-30' }} oneDay={false} title="V" testId="vt" fetchValues={f} />);
    expect(screen.getByText('A trend covers at most a year. Choose a shorter period.')).toBeInTheDocument();
    expect(f).not.toHaveBeenCalled();
  });
});

describe('PeriodPicker', () => {
  it('a draft belongs to its period: a period changed from outside (Back) drops it', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<PeriodPicker value={{ from: '2027-01-01', to: '2027-01-31' }} onChange={onChange} today="2027-02-01" weekStart={1} />);
    const from = screen.getByTestId('period-from');
    fireEvent.change(from, { target: { value: '2025-12-01' } });
    fireEvent.blur(from);
    expect(await screen.findByTestId('period-too-long')).toBeInTheDocument();
    rerender(<PeriodPicker value={{ from: '2027-01-05', to: '2027-01-11' }} onChange={onChange} today="2027-02-01" weekStart={1} />);
    expect(screen.queryByTestId('period-too-long')).toBeNull();
    expect(screen.getByTestId('period-from')).toHaveValue('2027-01-05');
  });

  it('free dates over 366 days are not taken and the picker says why', async () => {
    const onChange = vi.fn();
    render(<PeriodPicker value={{ from: '2027-01-01', to: '2027-01-31' }} onChange={onChange} today="2027-02-01" weekStart={1} />);
    const from = screen.getByTestId('period-from');
    fireEvent.change(from, { target: { value: '2025-12-01' } });
    fireEvent.blur(from);
    expect(await screen.findByTestId('period-too-long')).toHaveTextContent('A period can be at most 366 days');
    expect(onChange).not.toHaveBeenCalled();
  });
});
