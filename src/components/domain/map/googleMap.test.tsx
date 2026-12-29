import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { googleMapsKey, googleMapsUrl, resetGoogleMaps, startGoogleMaps, useMapSimulated } from '@/lib/googleMaps';
import { SimulatedMap } from '../SimulatedMap';
import { circleRing } from './GoogleMap';

type P = { lat: number; lng: number };
type Handler = (e: { latLng: { lat(): number; lng(): number } | null }) => void;
const ll = (p: P) => ({ latLng: { lat: () => p.lat, lng: () => p.lng } });

/** A small stand-in for google.maps: remembers shapes and views; 1 degree = 1000 px. */
function fakeGoogle() {
  const shapes: { type: string; o: Record<string, unknown>; on: Record<string, Handler>; map: unknown }[] = [];
  const maps: { on: Record<string, Handler>; fits: P[][]; seen: P[] }[] = [];
  class Shape {
    rec;
    constructor(type: string, o: Record<string, unknown>) {
      this.rec = { type, o, on: {} as Record<string, Handler>, map: o.map };
      shapes.push(this.rec);
    }
    setMap(m: unknown) { this.rec.map = m; }
    addListener(n: string, f: Handler) { this.rec.on[n] = f; return { remove() {} }; }
  }
  class Bounds {
    pts: P[] = [];
    extend(p: P) { this.pts.push(p); return this; }
  }
  const api = {
    Map: class {
      rec = { on: {} as Record<string, Handler>, fits: [] as P[][], seen: [] as P[] };
      constructor() { maps.push(this.rec); }
      fitBounds(b: Bounds) { this.rec.fits.push(b.pts); this.rec.seen = b.pts; }
      getBounds() {
        const s = this.rec.seen;
        const lat = s.map((p) => p.lat), lng = s.map((p) => p.lng);
        const j = { north: Math.max(...lat), south: Math.min(...lat), east: Math.max(...lng), west: Math.min(...lng) };
        return s.length ? { contains: (p: P) => p.lat <= j.north && p.lat >= j.south && p.lng <= j.east && p.lng >= j.west, toJSON: () => j } : undefined;
      }
      getZoom() { return 12; }
      setZoom() {}
      addListener(n: string, f: Handler) { this.rec.on[n] = f; return { remove() {} }; }
    },
    LatLng: class { constructor(private a: number, private b: number) {} lat() { return this.a; } lng() { return this.b; } },
    LatLngBounds: Bounds,
    Point: class { constructor(public x: number, public y: number) {} },
    Polyline: class extends Shape { constructor(o: Record<string, unknown>) { super('line', o); } },
    Polygon: class extends Shape { constructor(o: Record<string, unknown>) { super('area', o); } },
    OverlayView: class {
      onAdd() {} draw() {} onRemove() {}
      pane = document.createElement('div');
      setMap(m: unknown) { if (m) { document.body.appendChild(this.pane); this.onAdd(); this.draw(); } else { this.onRemove(); this.pane.remove(); } }
      getPanes() { return { overlayMouseTarget: this.pane }; }
      getProjection() { return { fromLatLngToDivPixel: (p: { lat(): number; lng(): number }) => ({ x: p.lng() * 1000, y: -p.lat() * 1000 }), fromContainerPixelToLatLng: (p: { x: number; y: number }) => ll({ lat: -p.y / 1000, lng: p.x / 1000 }).latLng }; }
    },
  };
  (window as unknown as { google?: unknown }).google = { maps: api };
  return { shapes, maps };
}

const A = { lat: 18.52, lng: 73.85 };
const B = { lat: 18.53, lng: 73.86 };

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  resetGoogleMaps();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete (window as unknown as { google?: unknown }).google;
  resetGoogleMaps();
});

describe('choosing the map', () => {
  it('asks nothing from Google without a key', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_KEY', '');
    render(<SimulatedMap markers={[{ id: 'a', pos: A }]} />);
    expect(screen.getByText(/Simulated map · no Google Maps key/)).toBeInTheDocument();
    expect(document.querySelector('script[src*="google"]')).toBeNull();
  });

  it('loads the script once for several maps and then draws on Google Maps', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_KEY', 'test-key');
    fakeGoogle();
    render(<><SimulatedMap /><SimulatedMap /></>);
    expect(screen.getAllByText('Loading the map…')).toHaveLength(2);
    expect(document.querySelectorAll('script[src*="maps.googleapis.com"]')).toHaveLength(1);
    act(() => (window as unknown as { __beatplanMapsReady: () => void }).__beatplanMapsReady());
    expect(screen.getAllByTestId('google-map')).toHaveLength(2);
    expect(screen.queryByText(/Simulated map/)).toBeNull();
  });

  it('falls back with a notice when Google refuses the key, also after it was ready', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_KEY', 'test-key');
    fakeGoogle();
    render(<SimulatedMap />);
    act(() => (window as unknown as { __beatplanMapsReady: () => void }).__beatplanMapsReady());
    act(() => (window as unknown as { gm_authFailure: () => void }).gm_authFailure());
    expect(screen.getByText(/Google Maps could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByTestId('google-map')).toBeNull();
  });

  it('falls back when the script fails or does not answer', () => {
    vi.useFakeTimers();
    vi.stubEnv('VITE_GOOGLE_MAPS_KEY', 'test-key');
    render(<SimulatedMap />);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(screen.getByText(/Google Maps could not be loaded/)).toBeInTheDocument();
    act(() => resetGoogleMaps());
    act(() => startGoogleMaps('k'));
    act(() => void fireEvent.error(document.querySelector('script[src*="maps.googleapis.com"]')!));
    expect(screen.getByText(/Google Maps could not be loaded/)).toBeInTheDocument();
  });

  it('sends only the key and loading options in the address', () => {
    expect([...new URL(googleMapsUrl('k', 'cb')).searchParams.keys()].sort()).toEqual(['callback', 'key', 'loading', 'v']);
    expect(googleMapsKey({ VITE_GOOGLE_MAPS_KEY: ' k ' })).toBe('k');
  });
});

it('says "simulated" only when the map is', () => {
  const Badge = () => <i>{useMapSimulated() ? 'simulated' : 'real'}</i>;
  resetGoogleMaps('off');
  render(<Badge />);
  expect(screen.getByText('simulated')).toBeInTheDocument();
  act(() => resetGoogleMaps('ready'));
  expect(screen.getByText('real')).toBeInTheDocument();
  act(() => resetGoogleMaps('failed'));
  expect(screen.getByText('simulated')).toBeInTheDocument();
});

describe('drawing on Google Maps', () => {
  beforeEach(() => resetGoogleMaps('ready'));

  it('draws the route as a line and people as buttons with their name', () => {
    const g = fakeGoogle();
    const onClick = vi.fn();
    render(<SimulatedMap markers={[{ id: 'u', pos: A, title: '<b>Rahul</b>', onClick }]} paths={[{ id: 'r', points: [A, B] }]} />);
    const line = g.shapes.find((s) => s.type === 'line' && s.map)!;
    expect(line.o.path).toEqual([A, B]);
    fireEvent.click(screen.getByRole('button', { name: '<b>Rahul</b>' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '<b>Rahul</b>' }).querySelector('b')).toBeNull();
  });

  it('draws a dashed ring for a dashed circle and removes old shapes', () => {
    const g = fakeGoogle();
    const { rerender } = render(<SimulatedMap circles={[{ id: 'c', center: A, radiusM: 100, dashed: true }]} />);
    expect(g.shapes.filter((s) => s.map).map((s) => s.type)).toEqual(['area', 'line']);
    rerender(<SimulatedMap circles={[]} />);
    expect(g.shapes.filter((s) => s.map)).toHaveLength(0);
    expect(circleRing(A, 111.32, 4)[1].lat - A.lat).toBeCloseTo(0.001, 6);
  });

  it('keeps the view after the person moved it, until nothing is in view or the subject changes', () => {
    const g = fakeGoogle();
    const { rerender } = render(<SimulatedMap seed="p1" markers={[{ id: 'u', pos: A }]} />);
    const m = g.maps[0];
    expect(m.fits).toHaveLength(1);
    act(() => m.on.dragstart({ latLng: null }));
    rerender(<SimulatedMap seed="p1" markers={[{ id: 'u', pos: { lat: A.lat + 0.001, lng: A.lng } }]} />);
    expect(m.fits).toHaveLength(1);
    rerender(<SimulatedMap seed="p1" markers={[{ id: 'u', pos: { lat: 19.9, lng: 75 } }]} />);
    expect(m.fits).toHaveLength(2);
    act(() => m.on.dragstart({ latLng: null }));
    rerender(<SimulatedMap seed="p2" markers={[{ id: 'u', pos: { lat: 19.9, lng: 75 } }]} />);
    expect(m.fits).toHaveLength(3);
  });

  it('reports clicks on the map and on an area, clusters and the visible part', () => {
    const g = fakeGoogle();
    const onMapClick = vi.fn();
    const onArea = vi.fn();
    const onBounds = vi.fn();
    render(<SimulatedMap onMapClick={onMapClick} onBounds={onBounds} polygons={[{ id: 'p', points: [A, B, { lat: 18.5, lng: 73.9 }], onClick: onArea }]} clusters={[{ id: 'k', pos: A, count: 1200 }]} />);
    act(() => g.maps[0].on.click(ll(B)));
    act(() => g.shapes.find((s) => s.type === 'area' && s.map)!.on.click(ll(A)));
    act(() => g.maps[0].on.idle({ latLng: null }));
    expect(onMapClick.mock.calls).toEqual([[B], [A]]);
    expect(onArea).toHaveBeenCalledTimes(1);
    expect(onBounds.mock.calls[0][0].north).toBeGreaterThan(18.5);
    expect(screen.getByText('1k')).toBeInTheDocument();
  });

  it('drags a corner without a click on the map', () => {
    fakeGoogle();
    const onDrag = vi.fn();
    render(<SimulatedMap markers={[{ id: 'v', pos: A, draggable: true, onDrag }]} />);
    const el = document.querySelector('[data-marker="v"]')!;
    fireEvent.pointerMove(el, { clientX: 5, clientY: 5 });
    expect(onDrag).not.toHaveBeenCalled();
    fireEvent.pointerDown(el);
    fireEvent.pointerMove(el, { clientX: 73_000, clientY: -18_000 });
    fireEvent.pointerUp(el);
    expect(onDrag).toHaveBeenCalledTimes(1);
  });
});
