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
  expect((calls.paths as MapPath[]).map((x) => x.dashed)).toEqual([true, false]);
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
