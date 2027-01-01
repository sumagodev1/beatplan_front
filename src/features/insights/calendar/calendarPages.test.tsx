/**
 * Phase 11 W7: the calendar and the map screens from B9's answers — counts never read as 0 when the
 * server has none, whose days off they are, a node with other calendars said so, layers left out named, a day's items
 * and people, a choice from the URL checked first; on the map a completed visit at the customer's place is said to be
 * there, objects without a position are listed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { ApiError } from '@/api';
import type { MapMarker } from '@/components/domain/SimulatedMap';
import type { CalendarAnswer, CalendarDayAnswer, MapAnswer } from './types';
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

describe('CalendarPage', () => {
  it('my calendar: counts as sent, "—" with the reason when none, my own days off, the layers left out named', async () => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01');
    await screen.findByTestId('cal-grid');
    expect(calls.calendar).toHaveBeenCalledWith(expect.objectContaining({ mine: true, from: '2026-12-28', to: '2027-02-07' }));
    const half = within(screen.getByTestId('cal-day-2027-01-04').parentElement!).getByText('0.5');
    expect(half).toBeInTheDocument();
    const later = screen.getByTestId('cal-day-2027-01-20').parentElement!;
    expect(later.querySelectorAll('[data-state="NO_BASE"]')).toHaveLength(2);
    expect(within(later).queryByText('0')).toBeNull();
    expect(screen.getByTestId('cal-day-2027-01-10')).toHaveTextContent('Weekly off');
    expect(screen.getByTestId('cal-day-2027-01-26')).toHaveTextContent('Republic Day');
    const notes = screen.getByTestId('cal-notes');
    expect(within(notes).getByText('Days off are from Asha Rao’s own calendar.')).toBeInTheDocument();
    expect(notes.querySelector('[data-note="omitted"]')).toHaveTextContent('Not shown: Tasks (no permission).');
    expect(notes.querySelector('[data-note="mixed"]')).toBeNull();
  });

  it('a day of one person lists its items with links; the day is kept in the URL', async () => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01');
    fireEvent.click(await screen.findByTestId('cal-day-2027-01-05'));
    const panel = await screen.findByTestId('cal-day-completed_visits');
    expect(within(panel).getByRole('link', { name: 'Sharma Stores' })).toHaveAttribute('href', '/me/visits/v1');
    expect(within(panel).getByText('Gupta Traders')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('day=2027-01-05');
  });

  it('the organization: the first node in view by default, the standard calendar and other calendars said, a day by people', async () => {
    calls.calendar.mockResolvedValue(calendarOf({}, false));
    const day: CalendarDayAnswer = {
      date: '2027-01-05',
      layer: 'completed_visits',
      node: NODE,
      rows: [{ user: { id: 'u1', code: 'E1', name: 'Asha Rao' }, count: '2' }],
      total: { count: '2' },
      pagination: { page: 1, pageSize: 25, total: 1 },
    };
    calls.day.mockResolvedValue(day);
    show(<CalendarPage scope="ORG" />, '/org/calendar?month=2027-01');
    await screen.findByTestId('cal-grid');
    expect(calls.calendar).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'n1' }));
    const notes = screen.getByTestId('cal-notes');
    expect(notes.querySelector('[data-note="basis"]')).toHaveTextContent('Days off shown are the organization’s standard calendar.');
    expect(notes.querySelector('[data-note="mixed"]')).toHaveTextContent('Some people in North have another calendar or a local holiday');
    fireEvent.click(screen.getByTestId('cal-day-2027-01-05'));
    const panel = await screen.findByTestId('cal-day-completed_visits');
    expect(await within(panel).findByText('Asha Rao')).toBeInTheDocument();
    expect(calls.day).toHaveBeenCalledWith(expect.objectContaining({ date: '2027-01-05', nodeId: 'n1', layer: 'completed_visits', page: 1 }));
  });

  it('a person from the URL that is no longer offered is removed first; the calendar is never asked for them', async () => {
    calls.calendar.mockResolvedValue(calendarOf({}, false));
    show(<CalendarPage scope="TEAM" />, '/mgr/calendar?month=2027-01&userId=gone');
    expect(await screen.findByTestId('cal-person-gone')).toBeInTheDocument();
    await screen.findByTestId('cal-grid');
    expect(calls.calendar.mock.calls.some(([q]) => q.userId === 'gone')).toBe(false);
  });

  it('week view from the organization’s first weekday, day view with its panel; the view and date are in the address', async () => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?view=week&date=2027-01-06');
    await screen.findByTestId('cal-grid');
    expect(calls.calendar).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2027-01-04', to: '2027-01-10' }));
    expect(screen.getByTestId('cal-month')).toHaveTextContent('04');
    fireEvent.click(screen.getByLabelText('Next week'));
    await waitFor(() => expect(calls.calendar).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2027-01-11', to: '2027-01-17' })));
    fireEvent.click(within(screen.getByTestId('cal-view')).getByRole('radio', { name: 'Day' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('view=day'));
    // the day of the week view is kept: 6 January one week on is 13 January
    await waitFor(() => expect(calls.calendar).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2027-01-13', to: '2027-01-13' })));
    expect(await screen.findByTestId('cal-day-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('cal-grid')).toBeNull();
  });

  it('no layer chosen: says so and asks nothing; an error can be retried', async () => {
    show(<CalendarPage scope="MINE" />, '/me/calendar?layers=none');
    expect(await screen.findByText('Nothing selected')).toBeInTheDocument();
    expect(calls.calendar).not.toHaveBeenCalled();
    cleanup();
    calls.calendar.mockRejectedValueOnce(new Error('down')).mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01');
    fireEvent.click(await screen.findByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByTestId('cal-grid')).toBeInTheDocument();
  });
});

describe('too much at once (429 TOO_MANY_RUNNING, P11-K81)', () => {
  const tooMany = (scope: string) => new ApiError({ code: 'RATE_LIMITED', message: 'Too many cards are being calculated. Please wait a moment', status: 429, details: { reason: 'TOO_MANY_RUNNING', scope, max: 4, retryAfterSeconds: 1 } });
  const MINE = 'You have several figures being calculated at the same time. Try again in a moment.';
  const SERVER = 'Many figures are being calculated right now. Try again in a moment.';
  const again = (words: string) => {
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/429|RATE_LIMITED|TOO_MANY/);
    fireEvent.click(screen.getByRole('button', { name: /try again|retry/i }));
  };

  it('the calendar says so calmly and asks again on the button only', async () => {
    calls.calendar.mockRejectedValueOnce(tooMany('PERSON')).mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?month=2027-01');
    await screen.findByText(MINE);
    expect(calls.calendar).toHaveBeenCalledTimes(1);
    again(MINE);
    await screen.findByTestId('cal-grid');
    expect(screen.queryByText(MINE)).toBeNull();
    expect(calls.calendar).toHaveBeenCalledTimes(2);
  });

  it('the map too, in the words for a full server', async () => {
    calls.map.mockRejectedValueOnce(tooMany('SERVER')).mockResolvedValue({ date: '2027-01-06', bbox: null, omitted: [], layers: [{ layer: 'customers', total: 0, points: [], withoutPosition: { count: 0, items: [] } }] });
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByText(SERVER);
    again(SERVER);
    await screen.findByTestId('map');
    expect(screen.queryByText(SERVER)).toBeNull();
    expect(calls.map).toHaveBeenCalledTimes(2);
  });
});

describe('MapPage', () => {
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

  it('a visit at the customer’s place is said to be there, never as where the person was; layers left out named; without a position listed', async () => {
    calls.map.mockResolvedValue(answer);
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByTestId('map');
    expect(calls.map).toHaveBeenCalledWith(expect.objectContaining({ date: '2027-01-06', layers: ['customers', 'visits_completed', 'visits_pending'] }));
    const notes = screen.getByTestId('map-notes');
    expect(notes.querySelector('[data-note="atCustomer"]')).toHaveTextContent('That dot is not where the person was.');
    expect(notes.querySelector('[data-note="omitted"]')).toHaveTextContent('Geofences (no permission)');
    const titles = (calls.markers as MapMarker[]).map((m) => m.title);
    expect(titles).toContain('Sharma Stores · Completed · shown at the customer’s place');
    expect(titles).toContain('Gupta Traders · Completed · where the check-in was made');
    expect(within(screen.getByTestId('map-without')).getByRole('link', { name: 'No Pin Traders' })).toHaveAttribute('href', '/org/customers/c2');
  });

  it('another day: the points of the old day go at once, before the new answer is there (review: date and place belong together)', async () => {
    let release: (a: MapAnswer) => void = () => {};
    calls.map.mockResolvedValueOnce(answer).mockImplementationOnce(() => new Promise<MapAnswer>((r) => (release = r)));
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByTestId('map');
    fireEvent.change(screen.getByTestId('map-date'), { target: { value: '2027-01-07' } });
    await waitFor(() => expect(calls.map).toHaveBeenLastCalledWith(expect.objectContaining({ date: '2027-01-07' })));
    expect(screen.queryByTestId('map')).toBeNull();
    expect(screen.queryByTestId('map-without')).toBeNull();
    release({ ...answer, date: '2027-01-07' });
    expect(await screen.findByTestId('map')).toBeTruthy();
  });

  it('more than the map draws: said, with zoom in; beats without stops because customers are not open: said why', async () => {
    calls.map.mockResolvedValue({
      ...answer,
      omitted: [],
      layers: [
        { layer: 'territories', total: 2400, truncated: true, shapes: [], withoutPosition: { count: 0, items: [] } },
        { layer: 'beats', total: 0, stopsHidden: true, paths: [], withoutPosition: { count: 1, items: [{ id: 'b1', title: 'Monday beat', link: { kind: 'BEAT', id: 'b1' } }] } },
      ],
    } satisfies MapAnswer);
    show(<MapPage scope="ORG" />, '/org/map?layers=territories,beats');
    await screen.findByTestId('map');
    expect(screen.getByTestId('map-notes').querySelector('[data-note="truncated"]')).toHaveTextContent('Too many to draw here: Territories.');
    expect(screen.getByTestId('map-without-beats-why')).toHaveTextContent('you may not see');
  });

  it('an address with a date and no view is the day; Today keeps the day view; the view shown again adds nothing', async () => {
    calls.calendar.mockResolvedValue(calendarOf());
    show(<CalendarPage scope="MINE" />, '/me/calendar?date=2027-01-06');
    await screen.findByTestId('cal-day-panel');
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('view=day'));
    const asked = calls.calendar.mock.calls.length;
    fireEvent.click(within(screen.getByTestId('cal-view')).getByRole('radio', { name: 'Day' }));
    expect(calls.calendar.mock.calls.length).toBe(asked);
    expect(screen.getByTestId('where')).toHaveTextContent('view=day');
  });

  it('"Show this area" belongs to its choice: another unit shows everything again', async () => {
    calls.map.mockResolvedValue(answer);
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByTestId('map');
    expect(calls.map).toHaveBeenLastCalledWith(expect.not.objectContaining({ bbox: expect.anything() }));
    expect(screen.getByTestId('map-list')).toHaveTextContent('Sharma Stores');
  });

  it('a layer switched on is kept in the URL and asked for', async () => {
    calls.map.mockResolvedValue(answer);
    show(<MapPage scope="TEAM" />, '/mgr/map');
    await screen.findByTestId('map');
    fireEvent.click(screen.getByTestId('map-layer-beats'));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('layers=customers%2Cvisits_completed%2Cvisits_pending%2Cbeats'));
    await waitFor(() => expect(calls.map).toHaveBeenLastCalledWith(expect.objectContaining({ layers: ['customers', 'visits_completed', 'visits_pending', 'beats'] })));
  });
});
