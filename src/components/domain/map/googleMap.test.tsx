import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { googleMapsKey, googleMapsUrl, resetGoogleMaps, startGoogleMaps, useMapSimulated } from '@/lib/googleMaps';
import { SimulatedMap } from '../SimulatedMap';
import { circleRing } from './GoogleMap';
import type { MapBounds } from './types';

type P = { lat: number; lng: number };
type Handler = (e: { latLng: { lat(): number; lng(): number } | null }) => void;
const ll = (p: P) => ({ latLng: { lat: () => p.lat, lng: () => p.lng } });

/** A small stand-in for google.maps: remembers shapes and views; 1 degree = 1000 px. */
function fakeGoogle({ draws = true, throws = false } = {}) {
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
      constructor() { if (throws) throw new Error('no map'); maps.push(this.rec); }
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
      setMap(m: unknown) { if (!draws) return; if (m) { document.body.appendChild(this.pane); this.onAdd(); this.draw(); } else { this.onRemove(); this.pane.remove(); } }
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
    expect([...new URL(googleMapsUrl('k', 'cb')).searchParams.keys()].sort()).toEqual(['auth_referrer_policy', 'callback', 'key', 'loading', 'v']);
    // page addresses carry record ids
    expect(new URL(googleMapsUrl('k', 'cb')).searchParams.get('auth_referrer_policy')).toBe('origin');
    expect(new URL(googleMapsUrl('k', 'cb', 'IN')).searchParams.get('region')).toBe('IN');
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
    vi.useFakeTimers();
    const g = fakeGoogle();
    const onMapClick = vi.fn();
    const onArea = vi.fn();
    const onBounds = vi.fn();
    render(<SimulatedMap onMapClick={onMapClick} onBounds={onBounds} polygons={[{ id: 'p', points: [A, B, { lat: 18.5, lng: 73.9 }], onClick: onArea }]} clusters={[{ id: 'k', pos: A, count: 1200 }]} />);
    act(() => g.maps[0].on.click(ll(B)));
    act(() => g.shapes.find((s) => s.type === 'area' && s.map)!.on.click(ll(A)));
    act(() => g.maps[0].on.idle({ latLng: null }));
    act(() => void vi.advanceTimersByTime(200));
    act(() => g.maps[0].on.idle({ latLng: null }));
    act(() => void vi.advanceTimersByTime(200));
    expect(onBounds).toHaveBeenCalledTimes(1);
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

  it('a zoom by double click or keyboard stays when the next position arrives', () => {
    const g = fakeGoogle();
    const at = (d: number) => [{ id: 'u', pos: { lat: A.lat + d, lng: A.lng } }, { id: 'w', pos: B }];
    const { rerender } = render(<SimulatedMap seed="live" markers={at(0)} />);
    const m = g.maps[0];
    act(() => m.on.zoom_changed({ latLng: null })); // our own fit
    act(() => m.on.idle({ latLng: null }));
    rerender(<SimulatedMap seed="live" markers={at(0.0001)} />);
    expect(m.fits).toHaveLength(2); // nobody touched the map: it follows
    act(() => m.on.idle({ latLng: null }));
    m.seen = [{ lat: 18.519, lng: 73.849 }, { lat: 18.521, lng: 73.851 }];
    act(() => m.on.zoom_changed({ latLng: null }));
    rerender(<SimulatedMap seed="live" markers={at(0.0002)} />);
    expect(m.fits).toHaveLength(2);
  });

  it('does not pull the map back from an empty street', () => {
    const g = fakeGoogle();
    const { rerender } = render(<SimulatedMap seed="live" markers={[{ id: 'u', pos: A }]} />);
    act(() => g.maps[0].on.dragstart({ latLng: null }));
    g.maps[0].seen = [{ lat: 18.6, lng: 73.9 }, { lat: 18.61, lng: 73.91 }];
    rerender(<SimulatedMap seed="live" markers={[{ id: 'u', pos: { lat: A.lat + 0.0001, lng: A.lng } }]} />);
    expect(g.maps[0].fits).toHaveLength(1);
  });

  it('the first point set on an empty map does not move it', () => {
    const g = fakeGoogle();
    resetGoogleMaps('ready');
    const { rerender } = render(<SimulatedMap onMapClick={() => {}} />);
    const m = g.maps[0];
    act(() => {
      m.on.dragstart({ latLng: null });
      m.seen = [{ lat: 18.4, lng: 73.7 }, { lat: 18.6, lng: 73.95 }];
      m.on.idle({ latLng: null });
      m.on.click(ll(A));
    });
    rerender(<SimulatedMap onMapClick={() => {}} markers={[{ id: 'v0', pos: A }]} />);
    expect(m.fits).toHaveLength(0);
  });

  it('a first fit slower than a second does not count as the person moving the map', () => {
    vi.useFakeTimers();
    const g = fakeGoogle();
    resetGoogleMaps('ready');
    const { rerender } = render(<SimulatedMap seed="live" markers={[{ id: 'u', pos: A }]} />);
    const m = g.maps[0];
    act(() => void vi.advanceTimersByTime(3000));
    act(() => {
      m.on.zoom_changed({ latLng: null });
      m.on.center_changed({ latLng: null });
      m.on.idle({ latLng: null });
    });
    rerender(<SimulatedMap seed="live" markers={[{ id: 'u', pos: A }, { id: 'far', pos: { lat: 19.5, lng: 75 } }]} />);
    expect(m.fits).toHaveLength(2);
  });

  it('names are text, never markup', () => {
    fakeGoogle();
    resetGoogleMaps('ready');
    const x = '<img src=x onerror=alert(1)>';
    render(<SimulatedMap showLabels markers={[{ id: 'u', pos: A, title: x, label: x, text: x, onClick() {} }]} polygons={[{ id: 'p', points: [A, B], label: x }]} circles={[{ id: 'c', center: A, radiusM: 5, label: x }]} clusters={[{ id: 'k', pos: A, count: 5, title: x }]} />);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getAllByText(x).length).toBeGreaterThan(2);
  });

  it('rebuilds only the shape that changed', () => {
    const g = fakeGoogle();
    const areas = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, points: [A, B, { lat: 18.5 + i / 1000, lng: 73.9 }] }));
    const { rerender, unmount } = render(<SimulatedMap polygons={areas} paths={[{ id: 'r', points: [A, B] }]} />);
    rerender(<SimulatedMap polygons={areas} paths={[{ id: 'r', points: [B, A] }]} />);
    expect(g.shapes).toHaveLength(22);
    expect(g.shapes.filter((s) => s.map)).toHaveLength(21);
    unmount();
    expect(g.shapes.filter((s) => s.map)).toHaveLength(0);
  });

  it('many markers are no tab stops', () => {
    fakeGoogle();
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, pos: A, title: `n${i}`, onClick() {} }));
    const { rerender } = render(<SimulatedMap markers={many(200)} />);
    expect(document.querySelectorAll('[data-marker][tabindex="-1"]')).toHaveLength(0);
    rerender(<SimulatedMap markers={many(201)} />);
    expect(document.querySelectorAll('[data-marker][tabindex="-1"]')).toHaveLength(201);
  });
});

describe('a map that cannot be drawn', () => {
  it('falls back after 10 seconds on screen when parts of the script do not come', () => {
    vi.useFakeTimers();
    fakeGoogle({ draws: false });
    resetGoogleMaps('ready');
    const size = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 0, height: 0 } as DOMRect);
    render(<SimulatedMap />);
    act(() => void vi.advanceTimersByTime(60_000)); // in a closed panel: not counted
    expect(screen.getByTestId('google-map')).toBeInTheDocument();
    size.mockReturnValue({ width: 400, height: 300, left: 0, top: 0 } as DOMRect);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(screen.getByText(/Google Maps could not be loaded/)).toBeInTheDocument();
  });

  it('falls back when Google throws', () => {
    fakeGoogle({ throws: true });
    resetGoogleMaps('ready');
    render(<><p>rest of the page</p><SimulatedMap /></>);
    expect(screen.getByText(/Google Maps could not be loaded/)).toBeInTheDocument();
    expect(screen.getByText('rest of the page')).toBeInTheDocument();
  });

  it('a map below the visible part is not counted as failed until it is scrolled to', () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 400, height: 300, left: 0, top: 900 } as DOMRect);
    let see: (inView: boolean) => void = () => {};
    vi.stubGlobal('IntersectionObserver', class { constructor(f: (e: { isIntersecting: boolean }[]) => void) { see = (isIntersecting) => f([{ isIntersecting }]); } observe() {} disconnect() {} });
    fakeGoogle({ draws: false });
    resetGoogleMaps('ready');
    render(<SimulatedMap />);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByTestId('google-map')).toBeInTheDocument();
    see(true);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
  });

  it('tries again with the next map after a network failure, never after a refused key', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_KEY', 'test-key');
    const script = () => document.querySelector('script[src*="maps.googleapis.com"]');
    render(<SimulatedMap />);
    act(() => void fireEvent.error(script()!));
    expect(screen.getByText(/Google Maps could not be loaded/)).toBeInTheDocument();
    cleanup();
    render(<SimulatedMap />);
    expect(screen.getByText('Loading the map…')).toBeInTheDocument();
    expect(script()).not.toBeNull();
    act(() => (window as unknown as { gm_authFailure: () => void }).gm_authFailure());
    cleanup();
    render(<SimulatedMap />);
    expect(screen.getByText(/Google Maps could not be loaded/)).toBeInTheDocument();
  });
});

describe('the area shown, for screens that ask by area', () => {
  const all = Array.from({ length: 21 }, (_, i) => ({ lat: 18.5 + i / 100, lng: 73.8 + i / 100 }));
  function Page({ asked }: { asked: MapBounds[] }) {
    const [b, setB] = useState<MapBounds | null>(null);
    const rows = all.filter((p) => !b || (p.lat <= b.north && p.lat >= b.south && p.lng <= b.east && p.lng >= b.west));
    return <SimulatedMap onBounds={(x) => { asked.push(x); setB(x); }} markers={rows.map((p) => ({ id: `${p.lat}`, pos: p }))} />;
  }

  it('simulated: one question for a zoom, and the area does not shrink by itself', () => {
    vi.useFakeTimers();
    resetGoogleMaps('off');
    const asked: MapBounds[] = [];
    render(<Page asked={asked} />);
    act(() => void vi.advanceTimersByTime(2000));
    expect(asked).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    fireEvent.click(screen.getByLabelText('Zoom in'));
    act(() => void vi.advanceTimersByTime(2000));
    expect(asked).toHaveLength(2);
    expect((asked[0].north - asked[0].south) / (asked[1].north - asked[1].south)).toBeCloseTo(1.96, 2);
  });

  it('google: fewer rows do not move the map', () => {
    vi.useFakeTimers();
    const g = fakeGoogle();
    resetGoogleMaps('ready');
    const asked: MapBounds[] = [];
    render(<Page asked={asked} />);
    const m = g.maps[0];
    m.seen = [{ lat: 18.545, lng: 73.845 }, { lat: 18.575, lng: 73.875 }];
    act(() => m.on.idle({ latLng: null }));
    act(() => void vi.advanceTimersByTime(2000));
    expect(asked).toHaveLength(1);
    expect(document.querySelectorAll('[data-marker]').length).toBeLessThan(21);
    expect(m.fits).toHaveLength(1);
  });
});
