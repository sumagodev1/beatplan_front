/** Phase 11 W1: the period picker (organization week start and day) and the one filter picker of §8.2b (v2.1). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { tenantAuth } from '@/auth';
import { FilterPicker, type FetchFilterOptions } from './FilterPicker';
import { PeriodPicker } from './PeriodPicker';
import type { FilterOptions, FilterOptionsQuery, Period } from './types';

afterEach(() => vi.useRealTimers());

describe('PeriodPicker', () => {
  it('offers the eight presets and names the days of the choice on the organization calendar', () => {
    const onChange = vi.fn();
    render(<PeriodPicker value={{ preset: 'THIS_WEEK' }} onChange={onChange} today="2027-01-11" weekStart={7} />);
    const select = screen.getByLabelText('Period') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['TODAY', 'YESTERDAY', 'THIS_WEEK', 'LAST_WEEK', 'THIS_MONTH', 'LAST_MONTH', 'LAST_7_DAYS', 'LAST_30_DAYS', 'CUSTOM']);
    // week starting Sunday: 10 to 16 January
    expect(screen.getByTestId('period-hint').textContent).toMatch(/10.*Jan.*2027.*16.*Jan.*2027/);
    fireEvent.change(select, { target: { value: 'LAST_7_DAYS' } });
    expect(onChange).toHaveBeenLastCalledWith({ preset: 'LAST_7_DAYS' });
  });

  it('free dates start from the days of the current choice; a "From" after "To" waits as a draft until the other date fits', () => {
    function Host() {
      const [p, setP] = useState<Period>({ preset: 'LAST_WEEK' });
      return (
        <>
          <PeriodPicker value={p} onChange={setP} today="2027-01-11" weekStart={1} />
          <output data-testid="value">{JSON.stringify(p)}</output>
        </>
      );
    }
    render(<Host />);
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'CUSTOM' } });
    expect(screen.getByTestId('value').textContent).toBe('{"from":"2027-01-04","to":"2027-01-10"}');
    const from = screen.getByTestId('period-from');
    fireEvent.focus(from);
    fireEvent.change(from, { target: { value: '2027-01-20' } });
    fireEvent.blur(from);
    expect(screen.getByTestId('value').textContent).toBe('{"from":"2027-01-04","to":"2027-01-10"}');
    expect(screen.getByTestId('period-order')).toHaveTextContent('“To” is before “From”');
    const to = screen.getByTestId('period-to');
    fireEvent.focus(to);
    fireEvent.change(to, { target: { value: '2027-01-24' } });
    fireEvent.blur(to);
    expect(screen.getByTestId('value').textContent).toBe('{"from":"2027-01-20","to":"2027-01-24"}');
    expect(screen.queryByTestId('period-order')).toBeNull();
  });

  it('takes the organization date format and week start from /auth/me', () => {
    const user = {
      user: { id: 'u', name: 'U' },
      tenant: {
        id: 't',
        name: 'T',
        orgCode: 'DEMO',
        status: 'ACTIVE',
        formats: { timezone: 'Asia/Kolkata', dateFormat: 'YYYY-MM-DD', timeFormat: 'HH:mm', currency: 'INR', locale: 'en', language: 'en', distanceUnit: 'KM', weekStart: 7 },
      },
      channels: ['WEB'],
      roles: [],
      permissions: [],
      dataScope: 'ORG',
      authzVersion: 1,
    };
    tenantAuth.store.setState({ status: 'authenticated', user } as never);
    try {
      render(<PeriodPicker value={{ preset: 'THIS_WEEK' }} onChange={() => {}} today="2027-01-11" />);
      expect(screen.getByTestId('period-hint')).toHaveTextContent('2027-01-10 – 2027-01-16');
    } finally {
      tenantAuth.store.setState({ status: 'anonymous', user: null });
    }
  });

  it('a screen may offer fewer presets', () => {
    render(<PeriodPicker value={{ preset: 'TODAY' }} onChange={() => {}} today="2027-01-11" presets={['TODAY', 'THIS_WEEK', 'THIS_MONTH']} />);
    expect([...(screen.getByLabelText('Period') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['TODAY', 'THIS_WEEK', 'THIS_MONTH', 'CUSTOM']);
  });
});

const people = Array.from({ length: 25 }, (_, i) => ({ id: `u${i + 1}`, code: `E${String(i + 1).padStart(3, '0')}`, name: `Person ${String(i + 1).padStart(2, '0')}`, path: 'North' }));

/** A fake of GET /insights/filter-options with the rules of §8.2b. */
function fakeServer(opts: { available?: boolean; offered?: typeof people } = {}) {
  const offered = opts.offered ?? people;
  const calls: FilterOptionsQuery[] = [];
  const fetchOptions: FetchFilterOptions = async (q) => {
    calls.push(q);
    if (opts.available === false) return { available: false, items: [], page: 1, hasMore: false };
    if (q.ids) return { available: true, items: offered.filter((o) => q.ids!.includes(o.id)), page: 1, hasMore: false };
    const hits = offered.filter((o) => !q.q || o.name.toLowerCase().includes(q.q.toLowerCase()) || o.code.toLowerCase().includes(q.q.toLowerCase()));
    const page = q.page ?? 1;
    const size = q.pageSize ?? 20;
    return { available: true, items: hits.slice((page - 1) * size, page * size), page, hasMore: hits.length > page * size } satisfies FilterOptions;
  };
  return { fetchOptions, calls };
}

function Host({ server, initial = null, onChecked }: { server: ReturnType<typeof fakeServer>; initial?: string | null; onChecked?: (r: string) => void }) {
  const [v, setV] = useState<string | null>(initial);
  return (
    <>
      <FilterPicker id="emp" label="Employee" for="KPI" filterKey="visits_done" kind="EMPLOYEE" value={v} onChange={setV} fetchOptions={server.fetchOptions} onChecked={onChecked} />
      <output data-testid="value">{v ?? 'none'}</output>
    </>
  );
}

describe('FilterPicker (§8.2b)', () => {
  it('available: false → the picker is left out', async () => {
    const server = fakeServer({ available: false });
    const { container } = render(<Host server={server} />);
    await waitFor(() => expect(server.calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(container.querySelector('[data-testid="emp-filter"]')).toBeNull());
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(server.calls[0]).toMatchObject({ for: 'KPI', key: 'visits_done', kind: 'EMPLOYEE', page: 1, pageSize: 20 });
  });

  it('a choice from the address is named by ids and kept', async () => {
    const server = fakeServer();
    const onChecked = vi.fn();
    render(<Host server={server} initial="u3" onChecked={onChecked} />);
    await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('Person 03'));
    expect(server.calls.some((c) => c.ids?.join() === 'u3')).toBe(true);
    // reported in the effect after the name is drawn, not in the same step
    await waitFor(() => expect(onChecked).toHaveBeenCalledWith('kept'));
    expect(screen.getByTestId('value')).toHaveTextContent('u3');
  });

  it('a choice that is no longer offered is removed and said, then reported once', async () => {
    const server = fakeServer({ offered: people.slice(0, 5) });
    const onChecked = vi.fn();
    render(<Host server={server} initial="u9" onChecked={onChecked} />);
    await waitFor(() => expect(screen.getByTestId('value')).toHaveTextContent('none'));
    expect(screen.getByTestId('emp-gone')).toHaveTextContent('This filter is no longer available');
    expect(onChecked).toHaveBeenCalledTimes(1);
    expect(onChecked).toHaveBeenCalledWith('removed');
  });

  it('a choice under a picker that is not available is removed too', async () => {
    const server = fakeServer({ available: false });
    render(<Host server={server} initial="u1" />);
    await waitFor(() => expect(screen.getByTestId('value')).toHaveTextContent('none'));
    expect(screen.getByTestId('emp-gone')).toHaveTextContent('This filter is no longer available');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('no choice → checked at once', async () => {
    const onChecked = vi.fn();
    render(<Host server={fakeServer()} onChecked={onChecked} />);
    await waitFor(() => expect(onChecked).toHaveBeenCalledWith('none'));
  });

  it('lists 20, shows more, searches code and name, picks and clears', async () => {
    const server = fakeServer();
    render(<Host server={server} />);
    const box = screen.getByRole('combobox');
    fireEvent.focus(box);
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(21)); // "All" + 20
    expect(screen.getAllByRole('option')[1]).toHaveTextContent('Person 01E001North');
    fireEvent.mouseDown(screen.getByTestId('emp-more'));
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(26));
    expect(server.calls.at(-1)).toMatchObject({ page: 2 });

    vi.useFakeTimers();
    fireEvent.change(box, { target: { value: 'E024' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    vi.useRealTimers();
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    expect(server.calls.at(-1)).toMatchObject({ q: 'E024', page: 1 });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByTestId('value')).toHaveTextContent('u24');
    expect(box).toHaveValue('Person 24');

    fireEvent.click(screen.getByRole('button', { name: 'Clear Employee' }));
    expect(screen.getByTestId('value')).toHaveTextContent('none');
  });

  it('says when nothing matches, marks inactive options and shows a load error', async () => {
    const inactive = [{ id: 'x1', code: null, name: 'Former Person', inactive: true as const }];
    const fetchOptions: FetchFilterOptions = async (q) => (q.q ? { available: true, items: [], page: 1, hasMore: false } : { available: true, items: inactive, page: 1, hasMore: false });
    const { unmount } = render(<FilterPicker id="emp" label="Employee" for="KPI" kind="EMPLOYEE" includeInactive value={null} onChange={() => {}} fetchOptions={fetchOptions} />);
    fireEvent.focus(screen.getByRole('combobox'));
    await waitFor(() => expect(screen.getAllByRole('option')[1]).toHaveTextContent('Former PersonInactive'));
    unmount();
    const failing: FetchFilterOptions = async () => {
      throw new Error('offline');
    };
    render(<FilterPicker id="emp" label="Employee" for="KPI" kind="EMPLOYEE" value={null} onChange={() => {}} fetchOptions={failing} />);
    fireEvent.focus(screen.getByRole('combobox'));
    await waitFor(() => expect(screen.getByTestId('emp-status')).toHaveTextContent('The list could not be loaded.'));
  });
});
