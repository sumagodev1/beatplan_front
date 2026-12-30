/**
 * Phase 11 W7, review of 06f01fc (aa09, MM1–MM3 taken from the reviewer's specs): an answer belongs to its question
 * (map day, calendar subject), no raw status code, no guessed reason, no impossible date, an opened day is announced,
 * long lists come 100 rows at a time, nothing is a link without text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { MapMarker } from '@/components/domain/SimulatedMap';
import type { CalendarAnswer, MapAnswer } from './types';
import type { FilterOptions, FilterOptionsQuery } from '../types';

const calls = vi.hoisted(() => ({ calendar: vi.fn(), day: vi.fn(), map: vi.fn(), options: vi.fn(), markers: [] as unknown[] }));
vi.mock('./api', async (orig) => ({ ...(await orig<object>()), calendarApi: { calendar: calls.calendar, day: calls.day, map: calls.map } }));
vi.mock('../api', async (orig) => ({ ...(await orig<object>()), insightsApi: { filterOptions: calls.options } }));
vi.mock('@/components/domain/SimulatedMap', async (orig) => ({
  ...(await orig<object>()),
  SimulatedMap: ({ markers, legend }: { markers: MapMarker[]; legend: React.ReactNode }) => {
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

function Go() {
  const n = useNavigate();
  return <input data-testid="go" onChange={(e) => n(e.target.value)} />;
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
              <Go />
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

describe('W7 review: answers, words and lists', () => {
  const answer: MapAnswer = {
    date: '2027-01-06',
    bbox: null,
    omitted: [{ layer: 'geofences', reason: 'PERMISSION' }],
    layers: [
      {
        layer: 'customers',
        total: 1,
        points: [{ id: 'c1', lat: 19.99, lng: 73.78, title: 'Sharma Stores', link: { kind: 'CUSTOMER', id: 'c1' } }],
        withoutPosition: { count: 1, items: [{ id: 'c2', title: 'No Pin Traders', link: { kind: 'CUSTOMER', id: 'c2' } }] },
      },
      {
        layer: 'visits_completed',
        total: 2,
        points: [
          { id: 'v1', lat: 19.99, lng: 73.78, title: 'Sharma Stores', stateLabel: 'Completed', at: 'CUSTOMER', link: { kind: 'VISIT', id: 'v1' } },
          { id: 'v2', lat: 19.98, lng: 73.77, title: 'Gupta Traders', stateLabel: 'Completed', at: 'CHECK_IN', link: { kind: 'VISIT', id: 'v2' } },
        ],
        withoutPosition: { count: 0, items: [] },
      },
    ],
  };

  const never = () => new Promise<never>(() => undefined);
  const go = (to: string) => fireEvent.change(screen.getByTestId('go'), { target: { value: to } });
  const loadingSaid = () => screen.queryAllByRole('status').some((x) => x.textContent);
  it('MM1 another day while the answer is under way: the old dots are not shown as that day', async () => {
    calls.map.mockResolvedValueOnce(answer).mockImplementation(never);
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByTestId('map');
    go('/org/map?date=2027-01-05');
    await waitFor(() => expect(calls.map).toHaveBeenLastCalledWith(expect.objectContaining({ date: '2027-01-05' })));
    expect((document.getElementById('map-date') as HTMLInputElement).value).toBe('2027-01-05');
    expect(!screen.queryByTestId('map') || loadingSaid()).toBe(true);
  });
  it('MM2 a customer without a position: the status code is not shown raw', async () => {
    const a = structuredClone(answer);
    a.layers[0].withoutPosition.items[0].state = 'ACTIVE';
    calls.map.mockResolvedValue(a);
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    expect(await screen.findByTestId('map-without')).not.toHaveTextContent('ACTIVE');
  });
  it('MM3 the calendar of a person is not left standing while the next subject is looked up', async () => {
    calls.calendar.mockResolvedValue({ ...calendarOf(), subject: { kind: 'USER', id: 'u1', code: 'E1', name: 'Asha Rao' } });
    show(<CalendarPage scope="ORG" />, '/org/calendar?month=2027-01&view=month&userId=u1');
    await screen.findByTestId('cal-grid');
    calls.options.mockImplementation(async (q: FilterOptionsQuery) => (q.kind === 'NODE' && q.pageSize === 1 ? never() : options(q)));
    go('/org/calendar?month=2027-01&view=month');
    await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('userId'));
    // the same render that drops the person drops their month: no wait for an answer that never comes
    expect(screen.queryByTestId('cal-grid')).toBeNull();
    expect(calls.calendar).toHaveBeenCalledTimes(1);
  });

  it('a count without a reason says "not available", not "nothing to count yet"', async () => {
    const c = calendarOf();
    c.days[5].cells[0] = { layer: 'completed_visits', count: null };
    calls.calendar.mockResolvedValue(c);
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01&view=month');
    const cell = await screen.findByTestId(`cal-day-${c.days[5].date}`);
    const line = cell.closest('td')!.querySelector('[data-layer="completed_visits"]')!;
    expect(line).toHaveTextContent('This figure is not available here');
    expect(line.getAttribute('data-state')).toBe('NONE');
  });
  it('opening a day is said by a live region, the focus stays on the day; a day from the address says nothing', async () => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01&view=month&day=2027-01-04');
    await screen.findByTestId('cal-day-region');
    expect(screen.getByTestId('cal-said').textContent).toBe('');
    const b = screen.getByTestId('cal-day-2027-01-05');
    b.focus();
    fireEvent.click(b);
    // the day's name in the person's language (as the panel's title), then the sentence
    await waitFor(() => expect(screen.getByTestId('cal-said')).toHaveTextContent(/opened below the calendar/));
    const name = screen.getByTestId('cal-day-region').getAttribute('aria-label')!;
    expect(name).toMatch(/January/);
    expect(screen.getByTestId('cal-said').textContent).toBe(`${name} opened below the calendar.`);
    expect(screen.getByTestId('cal-said')).toHaveAttribute('role', 'status');
    expect(document.activeElement).toBe(b);
  });
  it('an item without a title is named by its layer; a state without a text is not shown', async () => {
    const c = calendarOf();
    c.days[1].cells[0].items = [{ id: 'v9', title: ' ', time: null, state: 'SOMETHING_NEW', link: { kind: 'VISIT', id: 'v9', date: '2027-01-05' } }];
    calls.calendar.mockResolvedValue(c);
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01&view=month&day=2027-01-05');
    const list = await screen.findByTestId('cal-day-completed_visits');
    expect(within(list).getByRole('link')).toHaveAccessibleName('Completed visits');
    expect(list).not.toHaveTextContent('SOMETHING_NEW');
  });
  it('an impossible date in the address is not asked for', async () => {
    calls.map.mockResolvedValue(answer);
    show(<MapPage scope="ORG" />, '/org/map?date=2027-02-31');
    await screen.findByTestId('map');
    expect(calls.map).not.toHaveBeenCalledWith(expect.objectContaining({ date: '2027-02-31' }));
    expect((document.getElementById('map-date') as HTMLInputElement).value).not.toBe('2027-02-31');
  });
  it('a long layer is listed 100 rows at a time', async () => {
    const a = structuredClone(answer);
    a.layers[0].total = 150;
    a.layers[0].points = Array.from({ length: 150 }, (_, i) => ({ id: `c${i}`, lat: 19 + i / 1000, lng: 73, title: `Shop ${i}`, link: { kind: 'CUSTOMER' as const, id: `c${i}` } }));
    calls.map.mockResolvedValue(a);
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    const list = await screen.findByTestId('map-list-customers');
    expect(within(list).getAllByRole('link')).toHaveLength(100);
    fireEvent.click(within(list).getByTestId('map-list-customers-more'));
    expect(within(list).getAllByRole('link')).toHaveLength(150);
    expect(within(list).queryByTestId('map-list-customers-more')).toBeNull();
  });
});
