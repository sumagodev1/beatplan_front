/**
 * Review of the map guide (aa09): whoever is offered it finds every part of it on the page — the map opens with the
 * layers the person may see (key and module), and a key that draws nothing (gps.live.view) offers no guide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import type { MapMarker } from '@/components/domain/SimulatedMap';
import type { MapAnswer } from './types';
import type { FilterOptions, FilterOptionsQuery } from '../types';

const calls = vi.hoisted(() => ({ calendar: vi.fn(), day: vi.fn(), map: vi.fn(), options: vi.fn(), markers: [] as unknown[], keys: [] as string[] }));
vi.mock('@/hooks', async (orig) => ({ ...(await orig<object>()), usePerms: () => perms }));
vi.mock('./api', async (orig) => ({ ...(await orig<object>()), calendarApi: { calendar: calls.calendar, day: calls.day, map: calls.map } }));
vi.mock('../api', async (orig) => ({ ...(await orig<object>()), insightsApi: { filterOptions: calls.options } }));
vi.mock('@/components/domain/SimulatedMap', async (orig) => ({
  ...(await orig<object>()),
  SimulatedMap: ({ markers, legend }: { markers: MapMarker[]; legend: React.ReactNode }) => {
    calls.markers = markers;
    return <div data-testid="map">{legend}</div>;
  },
}));

const perms = { has: (k: string) => calls.keys.includes(k) };
const { MapPage } = await import('./MapPage');

const NODE = { id: 'n1', code: 'N', name: 'North' };
const options = (q: FilterOptionsQuery): FilterOptions => {
  const all = q.kind === 'NODE' ? [NODE] : q.kind === 'EMPLOYEE' ? [{ id: 'u1', code: 'E1', name: 'Asha Rao' }] : [];
  return { available: q.kind === 'NODE' || q.kind === 'EMPLOYEE', items: q.ids ? all.filter((o) => q.ids!.includes(o.id)) : all, page: 1, hasMore: false };
};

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

const { guidesFor } = await import('@/features/guide/logic');
const { GUIDES } = await import('@/features/guide/guides');
const KEY: Record<string, string> = { customers: 'customer.record.view', visits_planned: 'plan.record.view', visits_completed: 'visit.record.view', visits_pending: 'plan.record.view', territories: 'territory.node.view', beats: 'beat.record.view', geofences: 'geofence.record.view' };
/** The server's rule: a layer only with its key. */
const mapFor = (keys: string[]) => (q: { layers: string[]; date: string }) => {
  const open = q.layers.filter((l) => keys.includes(KEY[l]!));
  return Promise.resolve({ date: q.date, bbox: null, layers: open.map((layer) => ({ layer, total: 0, points: [], withoutPosition: { count: 0, items: [] } })), omitted: q.layers.filter((l) => !open.includes(l)).map((layer) => ({ layer, reason: 'PERMISSION' })) } as unknown as MapAnswer);
};
const MENU = new Set(['/org/map', '/mgr/map']);
beforeEach(() => {
  calls.options.mockImplementation(async (q: FilterOptionsQuery) => options(q));
});
afterEach(() => cleanup());
describe('map guide: whoever gets it finds every part', () => {
  it.each([['customer.record.view'], ['visit.record.view'], ['plan.record.view'], ['territory.node.view'], ['beat.record.view'], ['geofence.record.view'], ['gps.live.view']])('only %s', async (key) => {
    const guide = guidesFor('ORG', (p) => p === key, MENU).find((g) => g.id === 'map');
    if (!guide) return expect(key).toBe('gps.live.view'); // not offered: nothing to find
    calls.keys = [key];
    calls.map.mockImplementation(mapFor([key]));
    show(<MapPage scope="ORG" />, '/org/map');
    await waitFor(() => expect(calls.map).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByTestId('map-list') ?? screen.queryByText('Nothing on this map is open to you')).toBeTruthy());
    const missing = guide.steps.filter((s) => !s.targets.some((x) => document.querySelector(x))).map((s) => s.key);
    expect(missing).toEqual([]);
  });
  it('the guides exist', () => expect(GUIDES.ORG.some((g) => g.id === 'map')).toBe(true));
});
