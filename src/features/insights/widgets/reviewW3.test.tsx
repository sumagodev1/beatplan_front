import { expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Link } from 'react-router';
import { fireEvent } from '@testing-library/react';
import { FigureFilters, useFigureFilters } from './FigureFilters';
import { PeopleBreakdown } from './PeopleBreakdown';
import type { FilterOptions, FilterOptionsQuery, KpiFilters } from '../types';
const A = { id: 'a', code: null, name: 'Node A' };
const B = { id: 'b', code: null, name: 'Node B' };
const opt = async (q: FilterOptionsQuery): Promise<FilterOptions> => ({
  available: true,
  items: q.kind !== 'NODE' ? [] : q.ids ? [A, B].filter((o) => q.ids!.includes(o.id)) : [A, B],
  page: 1,
  hasMore: false,
});
function S({ on }: { on: (f: KpiFilters) => void }) {
  const ff = useFigureFilters();
  if (ff.ready) on(ff.filters);
  return (
    <>
      <FigureFilters testId="ff" codes={['a']} state={ff} fetchOptions={opt} />
      <Link to="/o?nodeId=b">tob</Link>
      <Link to="/o?nodeId=gone">togone</Link>
      <Link to="/o">none</Link>
    </>
  );
}
it('N1 link to another choice, to none, to one that is gone, and back again: always checked first', async () => {
  const on = vi.fn();
  render(
    <MemoryRouter initialEntries={['/o?nodeId=a']}>
      <S on={on} />
    </MemoryRouter>,
  );
  await waitFor(() => expect(on).toHaveBeenLastCalledWith({ nodeId: 'a' }));
  fireEvent.click(screen.getByText('tob'));
  await waitFor(() => expect(on).toHaveBeenLastCalledWith({ nodeId: 'b' }));
  fireEvent.click(screen.getByText('none'));
  await waitFor(() => expect(on).toHaveBeenLastCalledWith({}));
  for (let i = 0; i < 2; i++) {
    fireEvent.click(screen.getByText('togone'));
    expect(await screen.findByTestId('ff-nodeId-gone')).toBeInTheDocument();
    await waitFor(() => expect(on).toHaveBeenLastCalledWith({}));
    fireEvent.click(screen.getByText('tob'));
    await waitFor(() => expect(on).toHaveBeenLastCalledWith({ nodeId: 'b' }));
  }
  expect(on.mock.calls.some(([f]) => f.nodeId === 'gone')).toBe(false);
});
it('Q1 a search of more than 80 characters is not sent as it is (server: OUT_OF_RANGE)', async () => {
  const f = vi.fn(async (_: { q?: string }) => new Promise<never>(() => undefined));
  render(<PeopleBreakdown codes={['a']} period={{ preset: 'THIS_WEEK' }} title="T" testId="pb" q={'x'.repeat(90)} fetchBreakdown={f} />);
  await waitFor(() => expect(f).toHaveBeenCalled());
  expect(f.mock.calls[0]![0].q!.length).toBeLessThanOrEqual(80);
});
