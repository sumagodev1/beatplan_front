/**
 * Phase 11 W7: the calendar and the map screens from B9's answers — counts never read as 0 when the
 * server has none, whose days off they are, a node with other calendars said so, layers left out named, a day's items
 * and people, a choice from the URL checked first; on the map a completed visit at the customer's place is said to be
 * there, objects without a position are listed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { MapMarker } from '@/components/domain/SimulatedMap';
import type { CalendarAnswer, CalendarDayAnswer, MapAnswer } from './types';
import type { FilterOptions, FilterOptionsQuery } from '../types';

const calls = vi.hoisted(() => ({ calendar: vi.fn(), day: vi.fn(), map: vi.fn(), options: vi.fn(), markers: [] as unknown[], fits: [] as unknown[] }));
vi.mock('./api', async (orig) => ({ ...(await orig<object>()), calendarApi: { calendar: calls.calendar, day: calls.day, map: calls.map } }));
vi.mock('../api', async (orig) => ({ ...(await orig<object>()), insightsApi: { filterOptions: calls.options } }));
vi.mock('@/components/domain/SimulatedMap', async (orig) => ({
  ...(await orig<object>()),
  SimulatedMap: ({ markers, legend, fit }: { markers: MapMarker[]; legend: React.ReactNode; fit?: unknown }) => {
    calls.fits.push(fit);
    calls.markers = markers;
    return <div data-testid="map">{legend}</div>;
  },
}));

const { CalendarPage } = await import('./CalendarPage');
const { MapPage } = await import('./MapPage');

const NODE = { id: 'n1', code: 'N', name: 'North' };
const options = (q: FilterOptionsQuery): FilterOptions => {
  const all = q.kind === 'NODE' ? [NODE] : q.kind === 'EMPLOYEE' ? [{ id: 'u1', code: 'E1', name: 'Asha Rao' }] : [];
  return { available: q.kind === 'NODE' || q.kind === 'EMPLOYEE', items: q.ids ? all.filter((o) => q.ids!.includes(o.id)) : all, page: 1, hasMore: false };
};

function calendarOf(over: Partial<CalendarAnswer> = {}, person = true): CalendarAnswer {
  const from = '2027-01-04';
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(Date.UTC(2027, 0, 4 + i)).toISOString().slice(0, 10);
    return {
      date: d,
      off:
        d === '2027-01-10'
          ? [{ kind: 'WEEKLY_OFF' as const, name: null, half: false, optional: false }]
          : d === '2027-01-26'
            ? [{ kind: 'HOLIDAY' as const, name: 'Republic Day', half: false, optional: false }]
            : [],
      cells: [
        {
          layer: 'completed_visits' as const,
          ...(d <= '2027-01-06'
            ? {
                count: d === '2027-01-05' ? '2' : '0',
                ...(person
                  ? {
                      items:
                        d === '2027-01-05'
                          ? [
                              { id: 'v1', title: 'Sharma Stores', time: '2027-01-05T05:00:00Z', state: 'COMPLETED', stateLabel: 'Completed', link: { kind: 'VISIT' as const, id: 'v1', date: d } },
                              { id: 'v2', title: 'Gupta Traders', time: null, state: 'COMPLETED', stateLabel: 'Completed', link: { kind: 'VISIT' as const, id: 'v2', date: d } },
                            ]
                          : [],
                    }
                  : {}),
              }
            : { count: null, reason: 'NO_BASE' as const }),
        },
        { layer: 'leave' as const, ...(d <= '2027-01-06' ? { count: d === '2027-01-04' ? '0.5' : '0' } : { count: null, reason: 'NO_BASE' as const }) },
      ],
    };
  });
  return {
    subject: person ? { kind: 'ME', id: 'me', code: null, name: 'Asha Rao' } : { kind: 'NODE', id: 'n1', code: 'N', name: 'North' },
    from,
    to: days.at(-1)!.date,
    today: '2027-01-06',
    weekStart: 1,
    layers: ['completed_visits', 'leave'],
    omitted: [{ layer: 'tasks', reason: 'PERMISSION' }],
    asOf: '2027-01-06T04:00:00Z',
    calendarBasis: person ? 'PERSON' : 'ORG_DEFAULT',
    mixed: !person,
    days,
    ...over,
  };
}

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.search}</output>;
}
const show = (el: React.ReactNode, at: string) =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              {el}
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  calls.options.mockImplementation(async (q: FilterOptionsQuery) => options(q));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const people = (names: string[], page = 1, total = names.length): CalendarDayAnswer => ({
  date: '2027-01-05',
  layer: 'completed_visits',
  node: NODE,
  rows: names.map((n, i) => ({ user: { id: n + i, code: null, name: n }, count: '1' })),
  total: { count: '1' },
  pagination: { page, pageSize: 25, total },
});
describe('calendar', () => {
  it('says that leave is counted up to today and where approved leave on later days is (design review)', async () => {
    calls.calendar.mockResolvedValue(calendarOf({}, true));
    show(<CalendarPage scope="MINE" />, '/me/calendar?view=week&date=2027-01-06&day=2027-01-08');
    const said = 'Leave is counted up to today. Approved leave on later days is on the page “Leave”.';
    expect(within(await screen.findByTestId('cal-notes')).getByText(said)).toBeTruthy();
    expect(within(await screen.findByTestId('cal-day-leave')).getByText(said)).toBeTruthy();
  });

  it('says nothing about later leave while only past days are shown', async () => {
    const a = calendarOf({}, true);
    calls.calendar.mockResolvedValue({ ...a, days: a.days.filter((d) => d.date <= a.today) });
    show(<CalendarPage scope="MINE" />, '/me/calendar?view=week&date=2027-01-06');
    expect((await screen.findByTestId('cal-notes')).textContent).not.toContain('Leave is counted');
  });

  it.each([
    ['control: page 1', ''],
    ['page 2 of the day before', '&p_completed_visits=2'],
  ])('C1 another day opens with its people (%s)', async (_n, extra) => {
    calls.calendar.mockResolvedValue(calendarOf({}, false));
    calls.day.mockImplementation(async (q: { date: string; page: number }) => (q.date === '2027-01-05' ? people(['Bina'], q.page, 30) : q.page === 1 ? people(['Asha Rao']) : people([], q.page, 1)));
    show(<CalendarPage scope="ORG" />, '/org/calendar?month=2027-01&day=2027-01-05' + extra);
    await within(await screen.findByTestId('cal-day-completed_visits')).findByText('Bina');
    fireEvent.click(screen.getByTestId('cal-day-2027-01-04'));
    await waitFor(() => expect(calls.day).toHaveBeenCalledWith(expect.objectContaining({ date: '2027-01-04' })));
    await waitFor(() => expect(screen.queryAllByText('Bina')).toHaveLength(0));
    expect(await within(screen.getByTestId('cal-day-completed_visits')).findByText('Asha Rao', {}, { timeout: 1000 })).toBeInTheDocument();
  });
  it.each([
    ['control: visit', 'Sharma Stores', 'VISIT'],
    ['attendance as the server sends it (title empty)', '', 'ATTENDANCE'],
  ])('C2 every link of a day has a name (%s)', async (_n, title, kind) => {
    const a = calendarOf();
    const d = a.days.find((x) => x.date === '2027-01-05')!;
    d.cells = [
      {
        layer: kind === 'VISIT' ? 'completed_visits' : 'attendance',
        count: '1',
        items: [{ id: 'x', title, time: null, state: 'PRESENT', stateLabel: 'Present', link: { kind: kind as 'VISIT', id: 'x', date: d.date } }],
      },
    ];
    calls.calendar.mockResolvedValue(a);
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01&day=2027-01-05');
    const link = await within(await screen.findByTestId('cal-day-panel')).findByRole('link');
    expect(link.textContent).not.toBe('');
  });
  it('C3 the holiday is in what a screen reader hears', async () => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01&day=2027-01-26');
    await screen.findByTestId('cal-grid');
    expect(screen.getByTestId('cal-day-2027-01-26')).toHaveTextContent('Republic Day'); // control: to the eye
    const heard =
      [...document.querySelectorAll('button')].some((b) => /Republic Day/.test(b.getAttribute('aria-label') ?? b.textContent ?? '')) ||
      /Republic Day/.test(screen.getByTestId('cal-day-panel').textContent ?? '');
    expect(heard).toBe(true);
  });
  it.each([
    ['control: one of two', 'completed_visits,leave', '1'],
    ['the last one', 'leave', '0'],
  ])('C4 a layer switched off stays off (%s)', async (_n, layers, _x) => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01&layers=' + layers);
    await screen.findByTestId('cal-grid');
    fireEvent.click(screen.getByTestId('cal-layer-leave'));
    await waitFor(() => expect(screen.getByTestId('cal-layer-leave')).not.toBeChecked(), { timeout: 800 });
  });
  it('C5 the list of units fails once: the organization calendar is not silently my own', async () => {
    calls.calendar.mockResolvedValue(calendarOf());
    calls.options.mockImplementation(async (q: FilterOptionsQuery) => {
      if (q.pageSize === 1) throw new Error('down');
      return options(q);
    });
    show(<CalendarPage scope="ORG" />, '/org/calendar?month=2027-01');
    await new Promise((r) => setTimeout(r, 300));
    expect(calls.calendar.mock.calls.some(([q]) => q.mine)).toBe(false);
  });
  it.each(['2027-01', '2027-13'])('C6 month %s in the address does not break the page', async (m) => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=' + m);
    expect(await screen.findByTestId('cal-month')).toBeInTheDocument();
  });
  it('C7 "moved on" / "missed" can be seen', async () => {
    const a = calendarOf();
    a.days.find((x) => x.date === '2027-01-05')!.cells = [{ layer: 'pending_visits', count: '3', missed: '2', items: [] }];
    calls.calendar.mockResolvedValue(a);
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01&day=2027-01-05');
    await screen.findByTestId('cal-day-panel');
    expect(screen.getAllByText('2 of them missed').some((e) => !e.className.includes('sr-only'))).toBe(true);
  });
});
const mapOf = (lat: number, name: string): MapAnswer => ({
  date: '2027-01-06',
  bbox: null,
  omitted: [],
  layers: [{ layer: 'customers', total: 1, points: [{ id: name, lat, lng: 73, title: name, link: { kind: 'CUSTOMER', id: name } }], withoutPosition: { count: 0, items: [] } }],
});
describe('map', () => {
  it('M1 the objects on the map are also in a list beside it (§7.2)', async () => {
    calls.map.mockResolvedValue(mapOf(20, 'Sharma Stores'));
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByTestId('map');
    expect(screen.queryByRole('link', { name: /Sharma Stores/ })).not.toBeNull();
  });
  it('M2 another unit: the map is fitted to its objects', async () => {
    calls.map.mockImplementation(async (q: { nodeId?: string }) => {
      await new Promise((r) => setTimeout(r, 20));
      return q.nodeId ? mapOf(28, 'Delhi') : mapOf(20, 'Nashik');
    });
    calls.fits = [];
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByTestId('map');
    await waitFor(() => expect(calls.fits.at(-1)).toEqual([{ lat: 20, lng: 73 }])); // control: the first one
    const i = screen.getByTestId('map-node-input');
    fireEvent.focus(i);
    fireEvent.mouseDown(await screen.findByText('North'));
    await waitFor(() => expect((calls.markers as MapMarker[])[0]?.title).toContain('Delhi'));
    expect(calls.fits.at(-1)).toEqual([{ lat: 28, lng: 73 }]);
  });
});
