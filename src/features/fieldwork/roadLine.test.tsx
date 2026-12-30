/** Google's line on the day timeline: only on a Google map, only for a finished day, and never a reason for a missing one. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { addDays, orgDayOf } from '@/lib/time';
import { resetGoogleMaps } from '@/lib/googleMaps';
import type { MapPath } from '@/components/domain/SimulatedMap';

const calls = vi.hoisted(() => ({ road: vi.fn(), timeline: vi.fn(), paths: [] as unknown[] }));
vi.mock('@/features/maps/api', () => ({ mapsApi: { roadPath: calls.road } }));
vi.mock('./api', async (orig) => ({ ...(await orig<object>()), trackingApi: { timeline: calls.timeline } }));
vi.mock('@/features/orgcore/ui', async (orig) => ({ ...(await orig<object>()), PersonSelect: () => null }));
vi.mock('@/components/domain/SimulatedMap', async (orig) => ({
  ...(await orig<object>()),
  SimulatedMap: ({ paths, legend }: { paths: MapPath[]; legend: React.ReactNode }) => {
    calls.paths = paths;
    return <div data-testid="map">{legend}</div>;
  },
}));
const { TimelinePanel } = await import('./Tracking');

const yesterday = addDays(orgDayOf(), -1);
const p = (i: number) => ({ lat: 20 + i / 1000, lng: 73 });
const day = (date: string) => ({
  userId: 'u',
  userName: 'R',
  date,
  attendance: null,
  points: [0, 1, 2].map((i) => ({ t: `${date}T05:0${i}:00.000Z`, ...p(i), acc: 5, mock: false })),
  stops: [],
  visits: [],
  geofenceEvents: [],
  distanceKm: 1,
  rawCount: 3,
  filteredCount: 3,
  dropped: { lowAccuracy: 0, mock: 0, jump: 0 },
  accuracyLimitM: 50 as number | null,
  gaps: [],
});
async function open(date = yesterday) {
  render(
    <MemoryRouter>
      <TimelinePanel userId="u" onUser={() => undefined} />
    </MemoryRouter>,
  );
  await screen.findByTestId('map');
  if (date !== orgDayOf()) {
    fireEvent.change(screen.getByTestId('p9-trk-date'), { target: { value: date } });
    await vi.waitFor(() => expect(calls.timeline).toHaveBeenLastCalledWith({ userId: 'u', date }));
  }
}
beforeEach(() => {
  vi.resetAllMocks();
  calls.timeline.mockImplementation(({ date }: { date: string }) => Promise.resolve(day(date)));
  resetGoogleMaps('ready');
});
afterEach(() => {
  cleanup();
  resetGoogleMaps();
});

it('draws the road solid and the recorded part dashed, and says that a sample line is one', async () => {
  calls.road.mockResolvedValue({
    status: 'READY',
    simulated: true,
    segments: [
      { kind: 'RECORDED', points: [p(0), p(1)] },
      { kind: 'ROAD', points: [p(1), p(2)] },
    ],
  });
  await open();
  expect(await screen.findByText('Sample line, not from Google')).toBeInTheDocument();
  // the recorded track stays, thin, under the line on roads
  expect((calls.paths as MapPath[]).map((x) => [x.id, x.width, !!x.dashed])).toEqual([
    ['path', 1, false],
    ['road-0', 3, true],
    ['road-1', 3, false],
  ]);
  expect(screen.getByText('On roads')).toBeInTheDocument();
});

it('an unavailable line says nothing at all; the recorded path stays', async () => {
  calls.road.mockResolvedValue({ status: 'UNAVAILABLE', simulated: false, segments: [] });
  await open();
  await vi.waitFor(() => expect(calls.road).toHaveBeenCalledWith({ userId: 'u', date: yesterday }));
  expect(screen.queryByTestId('road-line')).toBeNull();
  expect(calls.paths).toHaveLength(1);
});

it('a waiting line is asked again by hand only', async () => {
  calls.road.mockResolvedValue({ status: 'PENDING', simulated: false, segments: [] });
  await open();
  fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
  await vi.waitFor(() => expect(calls.road).toHaveBeenCalledTimes(2));
});

it('asks nothing for today or on the simulated map', async () => {
  await open(orgDayOf());
  expect(calls.road).not.toHaveBeenCalled();
  cleanup();
  resetGoogleMaps('off');
  await open();
  expect(calls.road).not.toHaveBeenCalled();
});

// from the web review of 2026-12-29
const pick = (date: string) => fireEvent.change(screen.getByTestId('p9-trk-date'), { target: { value: date } });
const before = addDays(yesterday, -1);
const line = {
  status: 'READY',
  simulated: false,
  segments: [
    {
      kind: 'ROAD',
      points: [
        { lat: 1, lng: 1 },
        { lat: 2, lng: 2 },
      ],
    },
  ],
};
const ids = () => (calls.paths as MapPath[]).map((x) => x.id);
it('the line of the first day is not drawn on the next day while its answer is on the way', async () => {
  calls.road.mockResolvedValueOnce(line).mockReturnValue(new Promise(() => undefined));
  await open();
  await vi.waitFor(() => expect(ids()).toEqual(['path', 'road-0']));
  pick(before);
  await vi.waitFor(() => expect(calls.road).toHaveBeenLastCalledWith({ userId: 'u', date: before }));
  await new Promise((r) => setTimeout(r, 50));
  expect(ids()).toEqual(['path']);
});
it('the same for good when the second request fails', async () => {
  calls.road.mockResolvedValueOnce(line).mockRejectedValue(new Error('x'));
  await open();
  await vi.waitFor(() => expect(ids()).toEqual(['path', 'road-0']));
  pick(before);
  await vi.waitFor(() => expect(calls.road).toHaveBeenLastCalledWith({ userId: 'u', date: before }));
  await new Promise((r) => setTimeout(r, 50));
  expect(ids()).toEqual(['path']);
});
it('another person', async () => {
  calls.timeline.mockImplementation(({ userId, date }: { userId: string; date: string }) => Promise.resolve({ ...day(date), userId }));
  calls.road.mockResolvedValueOnce(line).mockReturnValue(new Promise(() => undefined));
  const ui = (u: string) => (
    <MemoryRouter>
      <TimelinePanel userId={u} onUser={() => undefined} />
    </MemoryRouter>
  );
  const { rerender } = render(ui('u'));
  await screen.findByTestId('map');
  pick(yesterday);
  await vi.waitFor(() => expect(ids()).toEqual(['path', 'road-0']));
  rerender(ui('v'));
  await vi.waitFor(() => expect(calls.road).toHaveBeenLastCalledWith({ userId: 'v', date: yesterday }));
  await new Promise((r) => setTimeout(r, 50));
  expect(ids()).toEqual(['path']);
});

// P11-MAP7: Google Roads goes in switched off. An organization without Roads gets UNAVAILABLE for every day (server
// roads.service, also when a key is set): nothing of it may reach the map, the legend or the words under it.
it('Roads switched off: the map shows the recorded path only, with no word, badge, legend entry or button of Roads', async () => {
  calls.road.mockResolvedValue({ status: 'UNAVAILABLE', simulated: false, segments: [] });
  await open();
  await vi.waitFor(() => expect(calls.road).toHaveBeenCalled());
  await vi.waitFor(() => expect(ids()).toEqual(['path']));
  expect(screen.queryByTestId('road-line')).toBeNull();
  for (const text of ['On roads', 'As recorded', 'Sample line, not from Google', 'Check again', /line on roads/i]) expect(screen.queryByText(text)).toBeNull();
  expect(screen.getByText('Path')).toBeInTheDocument();
});
it('Roads switched off in the sample data: the sample organization has Roads off and its answer is UNAVAILABLE', async () => {
  const mock = await vi.importActual<typeof import('@/features/maps/mock')>('@/features/maps/mock');
  mock.resetMockMaps();
  expect(mock.tenant('ten_nova').roadsEnabled).toBe(false);
  expect(mock.roadPath()).toEqual({ status: 'UNAVAILABLE', segments: [], simulated: false });
});

it('no locations on the day: the old reasons; locations that arrived but none used: why, from the server (139192a)', async () => {
  calls.road.mockResolvedValue({ status: 'UNAVAILABLE' });
  const empty = (rawCount: number, dropped = { lowAccuracy: 0, mock: 0, jump: 0 }, accuracyLimitM: number | null = null) => ({
    ...day(orgDayOf()),
    points: [],
    distanceKm: 0,
    rawCount,
    filteredCount: 0,
    dropped,
    accuracyLimitM,
  });
  const show = async (answer: ReturnType<typeof empty>, text: string) => {
    calls.timeline.mockResolvedValue(answer);
    const view = render(
      <MemoryRouter>
        <TimelinePanel userId="u" onUser={() => undefined} />
      </MemoryRouter>,
    );
    expect(await screen.findByText(text)).toBeInTheDocument();
    return view;
  };
  (await show(empty(0), 'The person did not check in, did not give consent, or the phone was offline.')).unmount();
  // seen with a real phone: checked in, consent given, online, 3 points all at 100 m against a 50 m limit
  const v = await show(
    empty(3, { lowAccuracy: 3, mock: 0, jump: 0 }, 50),
    '3 locations arrived from the phone on this day, but all were less accurate than the limit of 50 m, so the route could not use them.',
  );
  expect(screen.queryByText(/did not check in/)).toBeNull();
  v.unmount();
  // an older day: accuracy was the reason, but the limit is not known — no limit named
  const o = await show(empty(3, { lowAccuracy: 3, mock: 0, jump: 0 }, null), '3 locations arrived from the phone on this day, but none of them could be used for the route.');
  expect(screen.getByText('Left out of the route: 3 not accurate enough.')).toBeInTheDocument();
  expect(screen.queryByText(/limit of/)).toBeNull();
  o.unmount();
  // several reasons: each counted, no limit named
  await show(empty(4, { lowAccuracy: 2, mock: 1, jump: 1 }, 50), '4 locations arrived from the phone on this day, but none of them could be used for the route.');
  // the list follows the language's own list format (en: "a, b, and c")
  expect(screen.getByText(/^Left out of the route: 2 not accurate enough, 1 from a fake-location app,? and 1 impossible jump\.$/)).toBeInTheDocument();
});

it('a route with some positions left out says how many and why under the tiles', async () => {
  calls.road.mockResolvedValue({ status: 'UNAVAILABLE' });
  calls.timeline.mockResolvedValue({ ...day(orgDayOf()), rawCount: 5, dropped: { lowAccuracy: 0, mock: 2, jump: 0 } });
  render(
    <MemoryRouter>
      <TimelinePanel userId="u" onUser={() => undefined} />
    </MemoryRouter>,
  );
  expect(await screen.findByTestId('p9-trk-dropped')).toHaveTextContent('Left out of the route: 2 from a fake-location app.');
});
