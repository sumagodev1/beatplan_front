/**
 * Phase 11 W2 (§3.3 filters, §8.2b): the dashboard filters are kept in the URL, offered for the screen's figures, and a
 * choice from the URL is checked before any card asks for figures — a choice no longer offered is removed and said so.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { FigureFilters, useFigureFilters } from './FigureFilters';
import type { FilterOptions, FilterOptionsQuery, KpiFilters } from '../types';

const NORTH = { id: 'n1', code: 'NORTH', name: 'North' };
const ASHA = { id: 'u1', code: 'E1', name: 'Asha Rao', path: 'North' };

function server(opts: { territory?: boolean } = {}) {
  return vi.fn(async (q: FilterOptionsQuery): Promise<FilterOptions> => {
    const all = q.kind === 'NODE' ? [NORTH] : q.kind === 'EMPLOYEE' ? [ASHA] : [];
    const available = q.kind !== 'TERRITORY_NODE' || !!opts.territory;
    const items = !available ? [] : q.ids ? all.filter((o) => q.ids!.includes(o.id)) : all;
    return { available, items, page: q.page ?? 1, hasMore: false };
  });
}

function Screen({ fetchOptions, onFigures }: { fetchOptions: ReturnType<typeof server>; onFigures: (f: KpiFilters) => void }) {
  const ff = useFigureFilters();
  const where = useLocation();
  if (ff.ready) onFigures(ff.filters);
  return (
    <>
      <FigureFilters testId="ff" codes={['completed_visits', 'visit_adherence_pct', 'completed_visits']} state={ff} fetchOptions={fetchOptions} />
      <output data-testid="search">{where.search}</output>
    </>
  );
}

const show = (at: string, fetchOptions = server()) => {
  const onFigures = vi.fn();
  render(
    <MemoryRouter initialEntries={[at]}>
      <Screen fetchOptions={fetchOptions} onFigures={onFigures} />
    </MemoryRouter>,
  );
  return { onFigures, fetchOptions };
};

describe('FigureFilters', () => {
  it('asks the options for the screen’s figures (each code once); a kind the scope never opens has no picker', async () => {
    const { fetchOptions, onFigures } = show('/org');
    expect(await screen.findByTestId('ff-nodeId-filter')).toBeInTheDocument();
    expect(await screen.findByTestId('ff-userId-filter')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('ff-territoryNodeId-filter')).toBeNull());
    expect(fetchOptions.mock.calls.every(([q]) => q.for === 'KPI' && q.key === 'completed_visits,visit_adherence_pct')).toBe(true);
    // nothing chosen in the URL: the figures are asked at once, without filters
    expect(onFigures).toHaveBeenCalledWith({});
  });

  it('a choice from the URL is checked first, then the figures are asked with it', async () => {
    const { onFigures, fetchOptions } = show('/org?nodeId=n1');
    await waitFor(() => expect(onFigures).toHaveBeenCalledWith({ nodeId: 'n1' }));
    expect(onFigures.mock.calls.every(([f]) => f.nodeId === 'n1')).toBe(true);
    expect(fetchOptions).toHaveBeenCalledWith(expect.objectContaining({ kind: 'NODE', ids: ['n1'] }));
  });

  it('a choice the server no longer offers is removed from the URL and said so; no figures are asked for it', async () => {
    const { onFigures } = show('/org?userId=gone&period=THIS_MONTH');
    expect(await screen.findByTestId('ff-userId-gone')).toHaveTextContent('This filter is no longer available');
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?period=THIS_MONTH'));
    expect(onFigures.mock.calls.some(([f]) => f.userId === 'gone')).toBe(false);
    expect(onFigures).toHaveBeenCalledWith({});
  });

  it('picking an option puts it in the URL next to the period', async () => {
    show('/org?period=THIS_MONTH');
    const input = await screen.findByTestId('ff-userId-input');
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /Asha Rao/ }));
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?period=THIS_MONTH&userId=u1'));
  });
});
