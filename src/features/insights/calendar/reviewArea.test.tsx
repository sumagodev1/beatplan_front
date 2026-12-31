/**
 * Phase 11 W7, review of df99cf3 (aa09, MM5–MM7 taken from the reviewer's specs): "Show this area" keeps the map where
 * the person put it; the next page of a day's people keeps the pager (and the focus); an error of an earlier choice is
 * not shown under the new one. The real (simulated) map is drawn here, not a stand-in.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { CalendarAnswer, MapAnswer } from './types';
import type { FilterOptions, FilterOptionsQuery } from '../types';

const calls = vi.hoisted(() => ({ calendar: vi.fn(), day: vi.fn(), map: vi.fn(), options: vi.fn(), markers: [] as unknown[] }));
vi.mock('./api', async (orig) => ({ ...(await orig<object>()), calendarApi: { calendar: calls.calendar, day: calls.day, map: calls.map } }));
vi.mock('../api', async (orig) => ({ ...(await orig<object>()), insightsApi: { filterOptions: calls.options } }));
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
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

describe('W7 review of df99cf3: area, pages, errors', () => {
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

  const mapSvg = () => screen.getByTestId('map-view').querySelector('svg[viewBox^="0 0"][preserveAspectRatio]')!;
  const shownAt = () => mapSvg().querySelector('g[transform]')?.getAttribute('transform');
  it('MM5 "Show this area" keeps the zoom: the map stays where the person put it, and the same area is asked again', async () => {
    calls.map.mockImplementation(async (q: { bbox?: number[] }) => ({ ...answer, bbox: q.bbox ?? null }));
    show(<MapPage scope="ORG" />, '/org/map?date=2027-01-06');
    await screen.findByTestId('map-view');
    const first = shownAt();
    for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: /zoom in/i }));
    await waitFor(() => expect(shownAt()).not.toBe(first));
    const zoomed = shownAt();
    const view = screen.getByTestId('map-view');
    // the map reports the area in view a moment after the zoom; until then the button has no area to ask for
    await waitFor(() => {
      fireEvent.click(screen.getByTestId('map-area'));
      expect(calls.map).toHaveBeenCalledTimes(2);
    });
    expect(calls.map).toHaveBeenLastCalledWith(expect.objectContaining({ bbox: expect.any(Array) }));
    // the same map all along (never unmounted), and the answer of the area arrived
    await waitFor(() => expect(screen.getByTestId('map-notes')).toHaveTextContent('Only the area you chose is shown'));
    expect(screen.getByTestId('map-view')).toBe(view);
    expect({ at: shownAt(), wasFirst: shownAt() === first }).toEqual({ at: zoomed, wasFirst: false });
  });
  it("MM6 the next page of a day's people: the focus stays in the page buttons", async () => {
    calls.calendar.mockResolvedValue(calendarOf({}, false));
    calls.day.mockImplementation(async (q: { page: number; layer: string }) => ({
      date: '2027-01-05',
      layer: q.layer,
      hiddenPeople: false,
      rows: Array.from({ length: 25 }, (_, i) => ({ user: { id: `p${q.page}-${i}`, code: null, name: `Person ${q.page}-${i}`, inactive: false }, count: '1' })),
      pagination: { page: q.page, pageSize: 25, total: 75 },
    }));
    show(<CalendarPage scope="ORG" />, '/org/calendar?month=2027-01&view=month&nodeId=n1&day=2027-01-05');
    const next = async () => (await within(await screen.findByTestId('cal-day-completed_visits')).findAllByRole('button')).at(-1)!;
    await screen.findAllByText('Person 1-0');
    const b = await next();
    b.focus();
    fireEvent.click(b);
    await screen.findAllByText('Person 2-0');
    expect(document.activeElement?.tagName).toBe('BUTTON');
  });
  it('MM7 an error of the old choice is not shown under the new one', async () => {
    calls.calendar.mockRejectedValue(new Error('zz old error'));
    show(<CalendarPage scope="ORG" />, '/org/calendar?month=2027-01&view=month&userId=u1');
    await waitFor(() => expect(calls.calendar).toHaveBeenCalled());
    const retry = () => screen.queryAllByRole('alert').length;
    await waitFor(() => expect(retry()).toBeGreaterThan(0));
    calls.options.mockImplementation(async (q: FilterOptionsQuery) => (q.kind === 'NODE' && q.pageSize === 1 ? new Promise<never>(() => undefined) : options(q)));
    fireEvent.change(screen.getByTestId('go'), { target: { value: '/org/calendar?month=2027-01&view=month' } });
    await waitFor(() => expect(screen.getByTestId('where')).not.toHaveTextContent('userId'));
    // the same render that drops the person drops their error
    expect(retry()).toBe(0);
  });

  it('quick clicks on "next" of a day\'s people never ask past the last page', async () => {
    calls.calendar.mockResolvedValue(calendarOf({}, false));
    const later: ((v: unknown) => void)[] = [];
    calls.day.mockImplementation(
      (q: { page: number; layer: string }) =>
        new Promise((resolve) => {
          const answer = {
            date: '2027-01-05',
            layer: q.layer,
            hiddenPeople: false,
            rows: Array.from({ length: 25 }, (_, i) => ({ user: { id: `p${q.page}-${i}`, code: null, name: `Person ${q.page}-${i}`, inactive: false }, count: '1' })),
            pagination: { page: q.page, pageSize: 25, total: 50 },
          };
          if (q.page === 1) resolve(answer);
          else later.push(() => resolve(answer));
        }),
    );
    show(<CalendarPage scope="ORG" />, '/org/calendar?month=2027-01&view=month&nodeId=n1&day=2027-01-05');
    await screen.findAllByText('Person 1-0');
    const cell = screen.getByTestId('cal-day-completed_visits');
    fireEvent.click(within(cell).getByRole('button', { name: /Next/ }));
    await waitFor(() => expect(calls.day).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
    // page 2 of 2 is loading: "next" is no longer offered
    const next = within(cell).queryByRole('button', { name: /Next/ });
    expect(next === null || next.hasAttribute('disabled')).toBe(true);
    expect(calls.day.mock.calls.every(([q]) => (q as { page: number }).page <= 2)).toBe(true);
  });
});
