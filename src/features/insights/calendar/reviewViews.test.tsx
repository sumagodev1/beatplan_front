/**
 * Phase 11 W7 (review of dba0fde, reviewer's spec): month, week and day views keep the place when the view changes,
 * a week across the end of the year, the organization's first weekday, an address without a view, an impossible date,
 * arrows and Enter in the view choice, focus kept after a step and on an opened day.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import type { MapMarker } from '@/components/domain/SimulatedMap';
import type { CalendarAnswer } from './types';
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

const real = (q: { from: string; to: string }): CalendarAnswer => {
  const days: CalendarAnswer['days'] = [];
  for (let d = q.from; d <= q.to; d = new Date(Date.parse(d + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10))
    days.push({
      date: d,
      off: d === '2027-01-01' ? [{ kind: 'HOLIDAY', name: 'New Year', half: false, optional: false }] : [],
      cells: [
        { layer: 'completed_visits', count: '1', items: [{ id: 'v' + d, title: 'Shop ' + d, time: null, state: 'COMPLETED', stateLabel: 'Completed', link: { kind: 'VISIT', id: 'v' + d, date: d } }] },
      ],
    } as never);
  return { ...calendarOf(), from: q.from, to: q.to, days };
};
const where = () => new URLSearchParams(screen.getByTestId('where').textContent ?? '');
const go = async (name: string) => {
  fireEvent.click(within(screen.getByTestId('cal-view')).getByRole('radio', { name }));
  await waitFor(() => expect(where().get('view')).toBe(name.toLowerCase()));
  await screen.findByTestId(name === 'Day' ? 'cal-day-panel' : 'cal-grid');
};
const last = () => calls.calendar.mock.lastCall![0] as { from: string; to: string };
const narrow = (on: boolean) => {
  window.matchMedia = ((q: string) => ({ matches: on && q.includes('639'), media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;
};
const NOW = new Date('2027-01-06T06:00:00Z');
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  calls.calendar.mockImplementation(async (q: { from: string; to: string }) => real(q));
  narrow(false);
});
afterEach(() => {
  vi.useRealTimers();
});

it('D1 a week across the end of the month and the year', async () => {
  show(<CalendarPage scope="MINE" />, '/me/calendar?view=week&date=2026-12-30');
  await screen.findByTestId('cal-grid');
  expect(last()).toMatchObject({ from: '2026-12-28', to: '2027-01-03' });
  expect(screen.getByTestId('cal-day-2027-01-01').getAttribute('aria-label')).toContain('New Year');
  fireEvent.click(screen.getByTestId('cal-next'));
  await waitFor(() => expect(last()).toMatchObject({ from: '2027-01-04', to: '2027-01-10' }));
  fireEvent.click(screen.getByTestId('cal-prev'));
  await waitFor(() => expect(last().from).toBe('2026-12-28'));
  fireEvent.click(screen.getByTestId('cal-prev'));
  await waitFor(() => expect(last().from).toBe('2026-12-21'));
});
it.each([
  ['a day in this week (control)', '2027-01-06', '2027-01-06'],
  ['a day in another week', '2027-01-14', '2027-01-14'],
  ['2 January', '2027-01-02', '2027-01-02'],
])('D2 day, week, day: the same day (%s)', async (_n, d, want) => {
  show(<CalendarPage scope="MINE" />, '/me/calendar?view=day&date=' + d);
  await screen.findByTestId('cal-day-panel');
  await go('Week');
  await go('Day');
  expect(where().get('date')).toBe(want);
});
it('D3 month with an open day, week, month: same month and same day', async () => {
  show(<CalendarPage scope="MINE" />, '/me/calendar?view=month&month=2027-01&day=2027-01-02');
  await screen.findByTestId('cal-grid');
  await go('Week');
  expect(last().from).toBe('2026-12-28');
  await go('Month');
  expect(where().get('month')).toBe('2027-01');
});
it.each([
  ['February, today 6 January (control)', '2027-02', 'NONE'],
  ['January looked at on 30 December', '2027-01', '2026-12-30T06:00:00Z'],
])('D4 month to day stays in the month (%s)', async (_n, m, now) => {
  if (now !== 'NONE') vi.setSystemTime(new Date(now));
  show(<CalendarPage scope="MINE" />, '/me/calendar?view=month&month=' + m);
  await screen.findByTestId('cal-grid');
  await go('Day');
  expect(where().get('date')!.slice(0, 7)).toBe(m);
});
it('D5 an address with a month and an open day opens there on a small screen too', async () => {
  narrow(true);
  show(<CalendarPage scope="MINE" />, '/me/calendar?month=2026-11&day=2026-11-05');
  await screen.findByTestId('cal-day-panel');
  expect([last().from <= '2026-11-05', last().to >= '2026-11-05']).toEqual([true, true]);
});
it('D6 small screen, stepped to another day, opened on a wide one: the same day', async () => {
  narrow(true);
  const r = show(<CalendarPage scope="MINE" />, '/me/calendar');
  await screen.findByTestId('cal-day-panel');
  for (let i = 0; i < 40; i++) fireEvent.click(screen.getByTestId('cal-next'));
  const at = screen.getByTestId('where').textContent!;
  const d = new URLSearchParams(at).get('date')!;
  r.unmount();
  narrow(false);
  show(<CalendarPage scope="MINE" />, '/me/calendar' + at);
  await screen.findByTestId('cal-grid').catch(() => null);
  expect(last().from <= d && last().to >= d).toBe(true);
});
it('D7 week starts by the organization', async () => {
  const { tenantAuth } = await import('@/auth');
  tenantAuth.store.setState({
    status: 'authenticated',
    user: {
      user: { id: 'u', name: 'U' },
      tenant: {
        id: 't',
        name: 'T',
        orgCode: 'D',
        status: 'ACTIVE',
        formats: { timezone: 'Asia/Kolkata', dateFormat: 'YYYY-MM-DD', timeFormat: 'HH:mm', currency: 'INR', locale: 'en', language: 'en', distanceUnit: 'KM', weekStart: 7 },
      },
      channels: ['WEB'],
      roles: [],
      permissions: [],
      dataScope: 'ORG',
      authzVersion: 1,
    },
  } as never);
  try {
    show(<CalendarPage scope="MINE" />, '/me/calendar?view=week&date=2027-01-02');
    await screen.findByTestId('cal-grid');
    expect(last()).toMatchObject({ from: '2026-12-27', to: '2027-01-02' });
    expect(screen.getAllByRole('columnheader')[0]).toHaveTextContent('Sun');
  } finally {
    tenantAuth.store.setState({ status: 'anonymous', user: null } as never);
  }
});
it.each(['week', 'day', 'month'])('D8 the impossible date 2027-02-31 does not break the page (%s)', async (v) => {
  show(<CalendarPage scope="MINE" />, `/me/calendar?view=${v}&date=2027-02-31`);
  await screen.findByTestId('cal-next');
  await waitFor(() => expect(calls.calendar).toHaveBeenCalled());
  expect(last().from).not.toBe('2027-02-31');
});
it('D9 keyboard: arrows move in the view choice; focus stays on the arrow after a step', async () => {
  show(<CalendarPage scope="MINE" />, '/me/calendar?view=week&date=2027-01-06');
  await screen.findByTestId('cal-grid');
  const next = screen.getByTestId('cal-next');
  next.focus();
  fireEvent.click(next);
  await screen.findByTestId('cal-grid');
  expect(document.activeElement).toBe(next);
  const w = within(screen.getByTestId('cal-view')).getByRole('radio', { name: 'Week' });
  w.focus();
  // arrows move the focus only; Enter (a click on the focused button) chooses
  fireEvent.keyDown(w, { key: 'ArrowRight' });
  expect(where().get('view')).toBe('week');
  expect(document.activeElement).toBe(within(screen.getByTestId('cal-view')).getByRole('radio', { name: 'Day' }));
  fireEvent.click(document.activeElement!);
  expect(where().get('view')).toBe('day');
});
it('D10 focus stays on a day that was opened', async () => {
  show(<CalendarPage scope="MINE" />, '/me/calendar?view=week&date=2027-01-06');
  const b = await screen.findByTestId('cal-day-2027-01-07');
  b.focus();
  fireEvent.click(b);
  await screen.findByTestId('cal-day-panel');
  expect((document.activeElement as HTMLElement).dataset.testid).toBe('cal-day-2027-01-07');
});
void MapPage;
