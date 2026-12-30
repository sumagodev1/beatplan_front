import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { ApiError } from '@/api';
import { FigureFilters, useFigureFilters } from './FigureFilters';
import { PeopleBreakdown } from './PeopleBreakdown';
import { Ranking } from './Ranking';
import { VisitTrend } from './VisitTrend';
import type { FilterOptions, FilterOptionsQuery, KpiFilters } from '../types';

const NORTH = { id: 'n1', code: 'NORTH', name: 'North' };
type Opt = (q: FilterOptionsQuery) => Promise<FilterOptions>;
function Screen({ fetchOptions, onFigures }: { fetchOptions: Opt; onFigures: (f: KpiFilters) => void }) {
  const ff = useFigureFilters();
  const where = useLocation();
  if (ff.ready) onFigures(ff.filters);
  return (
    <>
      <FigureFilters testId="ff" codes={['a']} state={ff} fetchOptions={fetchOptions} />
      {!ff.ready && <p data-testid="waiting">waiting</p>}
      <output data-testid="search">{where.search}</output>
    </>
  );
}
const page = (at: string, f: Opt) => {
  const onFigures = vi.fn();
  render(
    <MemoryRouter initialEntries={[at]}>
      <Screen fetchOptions={f} onFigures={onFigures} />
    </MemoryRouter>,
  );
  return onFigures;
};
const list = (q: FilterOptionsQuery): FilterOptions => ({
  available: true,
  items: q.ids ? (q.kind === 'NODE' ? [NORTH].filter((o) => q.ids!.includes(o.id)) : []) : q.kind === 'NODE' ? [NORTH] : [],
  page: 1,
  hasMore: false,
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('filters', () => {
  it('F1 a hand-typed id (server: 400, ids must be uuids) does not leave the page waiting for good', async () => {
    const f = page('/org?nodeId=abc', async (q) => {
      if (q.ids) throw new ApiError({ code: 'VALIDATION_FAILED', message: 'x', status: 400, details: [{ path: 'ids.0', code: 'INVALID' }] });
      return list(q);
    });
    await waitFor(() => expect(f).toHaveBeenCalledWith({}), { timeout: 1500 });
  });
  it('F2 the check fails once (network): the page says so and offers Retry', async () => {
    page('/org?nodeId=n1', async (q) => {
      if (q.ids) throw new ApiError({ code: 'NETWORK_ERROR', message: 'x', status: 0 });
      return list(q);
    });
    await sleep(600);
    expect(screen.queryByRole('button', { name: /retry|try again/i })).not.toBeNull();
  });
  it('F3 two choices no longer offered: both leave the URL and figures are asked', async () => {
    const f = page('/org?nodeId=x1&userId=x2&period=THIS_MONTH', async (q) => list(q));
    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe('?period=THIS_MONTH'), { timeout: 1500 });
    await waitFor(() => expect(f).toHaveBeenCalledWith({}));
    expect(f.mock.calls.every(([x]) => !x.nodeId && !x.userId)).toBe(true);
  });
  it('F4 no surface key (403 on the options): no dead pickers', async () => {
    page('/mgr', async () => {
      throw new ApiError({ code: 'FORBIDDEN', message: 'x', status: 403 });
    });
    await sleep(500);
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
  });
});

const head = {
  subject: { kind: 'ORG' },
  period: { from: '2027-01-04', to: '2027-01-10', kind: 'WEEK', running: false, closed: false },
  currency: 'INR',
  generatedAt: '2027-01-12T00:00:00Z',
  asOf: '2027-01-12T00:00:00Z',
  omitted: [],
};
const val = (value: string) => ({ code: 'a', label: 'A', unit: 'COUNT', direction: 'UP', value, definitionVersion: 1 });
const people = (n: number, total: number, extra = {}) => ({
  ...head,
  ...extra,
  columns: [{ code: 'a', label: 'A', unit: 'COUNT', direction: 'UP' }],
  rows: Array.from({ length: n }, (_, i) => ({ key: { kind: 'USER', id: `u${i}`, code: null, name: `P${i}` }, values: [val('1.00')] })),
  totals: [val(`${total}.00`)],
  pagination: { page: 1, pageSize: 100, total },
});
beforeEach(() => vi.clearAllMocks());
describe('lists and trend', () => {
  it('L1 130 people, 100 on the page: the rest can be reached or is at least said', async () => {
    const f = vi.fn(async () => people(100, 130) as never);
    render(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" fetchBreakdown={f} />);
    expect(await screen.findAllByTestId('pb-row')).toHaveLength(100);
    const buttons = screen.queryAllByRole('button', { name: /more|next|page/i });
    if (buttons.length) fireEvent.click(buttons[0]);
    expect(buttons.length > 0 || /100 of 130/.test(document.body.textContent ?? '')).toBe(true);
  });
  it('L2 ranking: people left out of the list are said below it (§8.2a hiddenPeople)', async () => {
    render(<Ranking code="a" period={{ preset: 'THIS_WEEK' }} length={5} title="R" testId="rk" fetchBreakdown={async () => people(3, 3, { hiddenPeople: true }) as never} />);
    await screen.findAllByTestId('rk-row');
    expect(document.body.textContent).toMatch(/work of people you can’t see here, for example because they have moved to another team/);
  });
  it('T1 a range of 120 days: the trend does not ask by DAY (server: OUT_OF_RANGE over 92)', async () => {
    const f = vi.fn(async (_: { bucket?: string }) => ({ ...head, items: [] }) as never);
    render(<VisitTrend codes={['a']} period={{ from: '2027-01-01', to: '2027-04-30' }} oneDay={false} title="V" testId="vt" fetchValues={f} />);
    await waitFor(() => expect(f).toHaveBeenCalled());
    expect(f.mock.calls.map(([r]) => r.bucket)).not.toContain('DAY');
  });
});
